// A song written down by Score's transcriber (#1259), made a score: its MIDI
// (MuScriptor's, with the key the transcriber heard) read as any MIDI file
// is (midi-import.js), then dressed as a person would write it down:
//
// - each staff named as its instrument is in the page's language;
// - a voice sung low (a man's) on a treble clef with an 8 below;
// - the chords, always named on a line of their own (\new ChordNames):
//   found from what the guitar plays, or with no guitar from the band's
//   other instruments of harmony, half a bar at a time (a bar in a metre of
//   three); over a guitar, also drawn on the fretboard over its first note
//   of each (\fret-diagram). Both as the editor writes and edits them.
//
//   INSTRUMENTS                         → MuScriptor's instruments and their names
//   chordOf(weights, lowest)            → { root, quality } or null: the chord pitch classes weigh
//   chordsOf(midi, { tracks, bass })    → [{ chord, ticks }] the chords `tracks` play, segment by segment
//   chordMode(chords, division, flats)  → the chords as \chordmode writes them
//   shapeOf(chord)                      → its guitar shape, as the editor's diagrams take it
//   feelOfSong(midi)                    → { grid, swing, warp, humanize }: how the song was played
//   scoreOfSong(bytes, { title })       → { source, warnings, feel }
//
// The rhythm (#1266): the transcriber sends where each note truly starts, its
// beats the file's quarters. Written straight on sixteenths; on eighth
// triplets when the starts sit on thirds of the beat; swung eighths written
// even and played swung, as a musician writes them. How far the starts stray
// from their places is kept too, as the score's humanize: played, not written.
//
// No DOM: tests/js/transcribed.test.mjs.

const V = new URL(import.meta.url).search;
const I = await import(`./midi-import.js${V}`);
const M = await import(`./score-model.js${V}`);
const { tr } = await import(`./words.js${V}`);

/** MuScriptor's instruments, as its MIDI names their tracks, each with its name on the page. */
export const INSTRUMENTS = {
  "acoustic piano": () => tr("Piano"),
  "electric piano": () => tr("Electric piano"),
  "chromatic percussion": () => tr("Mallets"),
  organ: () => tr("Organ"),
  "acoustic guitar": () => tr("Acoustic guitar"),
  "clean electric guitar": () => tr("Electric guitar"),
  "distorted electric guitar": () => tr("Distorted guitar"),
  "acoustic bass": () => tr("Double bass"),
  "electric bass": () => tr("Bass"),
  violin: () => tr("Violin"),
  viola: () => tr("Viola"),
  cello: () => tr("Cello"),
  contrabass: () => tr("Double bass"),
  "orchestral harp": () => tr("Harp"),
  timpani: () => tr("Timpani"),
  "string ensemble": () => tr("Strings"),
  "synth strings": () => tr("Synth strings"),
  voice: () => tr("Voice"),
  trumpet: () => tr("Trumpet"),
  trombone: () => tr("Trombone"),
  tuba: () => tr("Tuba"),
  "french horn": () => tr("Horn"),
  "brass section": () => tr("Brass"),
  "soprano and alto sax": () => tr("Alto sax"),
  "tenor sax": () => tr("Tenor sax"),
  "baritone sax": () => tr("Baritone sax"),
  oboe: () => tr("Oboe"),
  "english horn": () => tr("English horn"),
  bassoon: () => tr("Bassoon"),
  clarinet: () => tr("Clarinet"),
  flutes: () => tr("Flute"),
  "synth lead": () => tr("Synth lead"),
  "synth pad": () => tr("Synth pad"),
  drums: () => tr("Drums"),
};

/** The chords told apart, each its intervals above the root and the name \chordmode gives it. */
const QUALITIES = [
  { name: "", steps: [0, 4, 7] },
  { name: "m", steps: [0, 3, 7] },
  { name: "7", steps: [0, 4, 7, 10] },
  { name: "m7", steps: [0, 3, 7, 10] },
  { name: "maj7", steps: [0, 4, 7, 11] },
  { name: "sus4", steps: [0, 5, 7] },
  { name: "sus2", steps: [0, 2, 7] },
  { name: "dim", steps: [0, 3, 6] },
];
const SHARPS = ["c", "cis", "d", "dis", "e", "f", "fis", "g", "gis", "a", "ais", "b"];
const FLATS = ["c", "des", "d", "ees", "e", "f", "ges", "g", "aes", "a", "bes", "b"];

/**
 * The chord that pitch classes weighing `weights` (twelve numbers) sound,
 * with `lowest` (a pitch class, or -1) the bass: what fits most of the weight
 * and leaves least out, a four-note chord only when its fourth note is
 * there. null when too little sounds to say.
 */
export function chordOf(weights, lowest = -1) {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0) return null;
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const quality of QUALITIES) {
      const tones = quality.steps.map((step) => (root + step) % 12);
      const inside = tones.reduce((sum, pc) => sum + weights[pc], 0);
      // Every note of the chord must sound, its root and its third or fourth above all.
      if (tones.some((pc) => weights[pc] <= total * 0.02)) continue;
      const fit = inside / total - (quality.steps.length > 3 ? 0.06 : 0) + (lowest === root ? 0.12 : 0);
      if (!best || fit > best.fit) best = { root, quality: quality.name, fit };
    }
  }
  return best && best.fit >= 0.55 ? { root: best.root, quality: best.quality } : null;
}

/** The ticks a note sounds within [from, to). */
const overlap = (note, from, to) => Math.max(0, Math.min(note.t1, to) - Math.max(note.t0, from));

/** A track's notes: { key, t0, t1 } in ticks, from its "on" and "off" events. */
function notesOf(track) {
  const open = new Map();
  const notes = [];
  for (const event of track.events) {
    if (event.kind === "on" && event.velocity > 0) open.set(event.key, event.tick);
    else if ((event.kind === "off" || event.kind === "on") && open.has(event.key)) {
      notes.push({ key: event.key, t0: open.get(event.key), t1: event.tick });
      open.delete(event.key);
    }
  }
  return notes;
}

// ---- The rhythm ------------------------------------------------------------------------

const STRAIGHT = { grid: "sixteenth", swing: null, warp: null, humanize: null };
// Fewer starts than this say nothing of a feel.
const FEW_STARTS = 8;
// Another reading must fit the starts this much better than straight sixteenths to be taken.
const CLEARLY = 0.6;
// The swing read: the long eighth's share of the pair, between these.
const SWING = [0.56, 0.78];
// Starts that stray less than this (ms) are as good as on their places; more is taken as this.
const HUMAN = [6, 25];

/** How far `t` (in beats) is from the nearest step of `step` beats: after it (> 0) or before. */
function signedOff(t, step) {
  const steps = t / step;
  return (steps - Math.round(steps)) * step;
}

/** How far `t` (in beats) is from the nearest step of `step` beats. */
function offGrid(t, step) {
  return Math.abs(signedOff(t, step));
}

const mean = (xs) => xs.reduce((sum, x) => sum + x, 0) / Math.max(1, xs.length);

/** The beat's moment `t` with its eighths made even, the long one lasting `ratio` of the beat. */
function evened(t, ratio) {
  const beat = Math.floor(t);
  const p = t - beat;
  return beat + (p < ratio ? (p * 0.5) / ratio : 0.5 + ((p - ratio) * 0.5) / (1 - ratio));
}

/**
 * How the song in `midi` (parseMidi's) was played, from its notes' starts:
 * { grid, swing, warp, humanize }. `grid` the one to write it on
 * (RECORDING_GRIDS), `swing` and `humanize` the score's meta (feel.js),
 * `warp` the file ticks' move that makes swung eighths even, or null.
 */
export function feelOfSong(midi) {
  const division = midi.division;
  const starts = midi.tracks.flatMap((track) => notesOf(track).map((n) => n.t0 / division));
  if (starts.length < FEW_STARTS) return STRAIGHT;
  const phases = starts.map((t) => t - Math.floor(t));
  const straight = mean(starts.map((t) => offGrid(t, 1 / 4)));
  const triplets = mean(starts.map((t) => offGrid(t, 1 / 3)));
  // The off-beats: the starts past the beat's middle; their median, the long eighth's share.
  const late = phases.filter((p) => p > 0.4 && p < 0.85).sort((a, b) => a - b);
  const ratio = late.length ? late[Math.floor(late.length / 2)] : 0.5;
  const swung = ratio >= SWING[0] && ratio <= SWING[1] ? mean(starts.map((t) => offGrid(evened(t, ratio), 1 / 4))) : Infinity;
  // Swung eighths are long-short pairs: few starts on the beat's first third, where a triplet has one.
  const near = (at) => phases.filter((p) => Math.abs(p - at) < 0.06).length;
  const pairs = near(1 / 3) < 0.2 * Math.max(1, near(2 / 3));
  let feel = STRAIGHT;
  // Each start's place on the grid it is written on, after the evening of a swing.
  let placed = starts.map((t) => signedOff(t, 1 / 4));
  if (swung < CLEARLY * straight && pairs) {
    const amount = Math.round(ratio * 100);
    feel = { ...STRAIGHT, swing: { amount, unit: 8 }, warp: (tick) => Math.round(evened(tick / division, ratio) * division) };
    placed = starts.map((t) => signedOff(evened(t, ratio), 1 / 4));
  } else if (triplets < CLEARLY * straight) {
    feel = { ...STRAIGHT, grid: "eighth-triplet" };
    placed = starts.map((t) => signedOff(t, 1 / 3));
  }
  // How far the starts stray, one from another, in ms at the song's tempo: their spread around
  // where they lean (the transcriber hears every start a little early or late alike: not played so).
  const lean = mean(placed);
  const spread = Math.sqrt(mean(placed.map((d) => (d - lean) ** 2)));
  const strayed = Math.round(spread * (60000 / tempoOf(midi)));
  if (strayed < HUMAN[0]) return feel;
  return { ...feel, humanize: { time: Math.min(HUMAN[1], strayed), velocity: 0, seed: 1 } };
}

/** The file's first tempo, a quarter a minute (120 when it sets none). */
function tempoOf(midi) {
  for (const track of midi.tracks) {
    const set = track.events.find((e) => e.kind === "meta" && e.type === 0x51 && e.data.length >= 3);
    if (set) return 60e6 / ((set.data[0] << 16) | (set.data[1] << 8) | set.data[2]);
  }
  return 120;
}

/** A track's name (its 0x03 meta event), lower case. */
function trackName(track) {
  const meta = track.events.find((e) => e.kind === "meta" && e.type === 0x03);
  return meta ? new TextDecoder().decode(meta.data).trim().toLowerCase() : "";
}

/** The metre the file sets first, [beats, unit]; 4/4 when it sets none. */
function metreOf(midi) {
  for (const track of midi.tracks) {
    const meta = track.events.find((e) => e.kind === "meta" && e.type === 0x58);
    if (meta && meta.data.length >= 2) return [meta.data[0], 2 ** meta.data[1]];
  }
  return [4, 4];
}

/**
 * The chords the tracks `tracks` play (their indexes in `midi`), with the
 * bass's track (`bass`, or -1) to tell their roots: one per half bar (per bar
 * in a metre of three), the same chord in both halves of a bar written once.
 */
export function chordsOf(midi, { tracks, bass = -1 }) {
  const guitar = tracks.flatMap((track) => notesOf(midi.tracks[track]));
  const low = bass >= 0 ? notesOf(midi.tracks[bass]) : [];
  const [beats, unit] = metreOf(midi);
  const beat = (midi.division * 4) / unit;
  const half = beats % 2 === 0 && beats > 2 ? beats / 2 : beats;
  const segment = half * beat;
  const end = Math.max(0, ...guitar.map((n) => n.t1));
  const chords = [];
  for (let from = 0; from < end; from += segment) {
    const to = from + segment;
    const weights = new Array(12).fill(0);
    for (const note of guitar) weights[note.key % 12] += overlap(note, from, to);
    const sounding = [...low, ...guitar].filter((n) => overlap(n, from, to) > segment / 8);
    const lowest = sounding.length ? sounding.reduce((a, b) => (b.key < a.key ? b : a)).key % 12 : -1;
    chords.push({ chord: chordOf(weights, lowest), ticks: segment });
  }
  // Both halves of a bar alike: one chord for the bar.
  const bars = beats / half;
  const merged = [];
  chords.forEach((item, k) => {
    const last = merged[merged.length - 1];
    const sameBar = bars === 2 && k % 2 === 1;
    if (sameBar && last && JSON.stringify(last.chord) === JSON.stringify(item.chord)) last.ticks += item.ticks;
    else merged.push({ ...item });
  });
  return merged;
}

/** LilyPond's duration for `ticks` (`division` to a quarter): whole, half, quarter, dotted or not. */
function durationOf(ticks, division) {
  const quarters = ticks / division;
  const table = { 4: "1", 3: "2.", 2: "2", 1.5: "4.", 1: "4", 6: "1.", 0.5: "8" };
  return table[quarters] ?? `4*${quarters}`;
}

/** `chords` (chordsOf) as \chordmode writes them: "f1 c2 d:m2 r1". */
export function chordMode(chords, division, flats = false) {
  const names = flats ? FLATS : SHARPS;
  return chords
    .map(({ chord, ticks }) => {
      const length = durationOf(ticks, division);
      if (!chord) return `r${length}`;
      return `${names[chord.root]}${length}${chord.quality ? `:${chord.quality}` : ""}`;
    })
    .join(" ");
}

/** Open shapes, low E first, where a guitarist plays one: "root:quality". */
const OPEN = {
  "0:": "x32010", "0:7": "x32310", "0:maj7": "x32000",
  "2:": "xx0232", "2:m": "xx0231", "2:7": "xx0212", "2:m7": "xx0211", "2:maj7": "xx0222", "2:sus4": "xx0233", "2:sus2": "xx0230",
  "4:": "022100", "4:m": "022000", "4:7": "020100", "4:m7": "020000", "4:sus4": "022200",
  "5:maj7": "xx3210",
  "7:": "320003", "7:7": "320001", "7:maj7": "320002",
  "9:": "x02220", "9:m": "x02210", "9:7": "x02020", "9:m7": "x02010", "9:maj7": "x02120", "9:sus4": "x02230", "9:sus2": "x02200",
  "11:7": "x21202",
};
/** Barre shapes, above the barre's fret: E's moved up the low E string, A's up the A string (null: not played). */
const E_SHAPES = { "": [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], 7: [0, 2, 0, 1, 0, 0], m7: [0, 2, 0, 0, 0, 0], sus4: [0, 2, 2, 2, 0, 0] };
const A_SHAPES = {
  "": [null, 0, 2, 2, 2, 0],
  m: [null, 0, 2, 2, 1, 0],
  7: [null, 0, 2, 0, 2, 0],
  m7: [null, 0, 2, 0, 1, 0],
  maj7: [null, 0, 2, 1, 2, 0],
  sus4: [null, 0, 2, 2, 3, 0],
  sus2: [null, 0, 2, 2, 0, 0],
  dim: [null, 0, 1, 2, 1, null],
};

/** `chord`'s guitar shape, in the editor's form ("x;3;2;o;1;o;", a barre after "|": from string, to string, fret); null for none. */
export function shapeOf(chord) {
  if (!chord) return null;
  const open = OPEN[`${chord.root}:${chord.quality}`];
  if (open) return [...open].map((f) => (f === "0" ? "o" : f)).join(";") + ";";
  const choices = [
    E_SHAPES[chord.quality] && { fret: (chord.root - 4 + 12) % 12 || 12, shape: E_SHAPES[chord.quality], from: 6 },
    A_SHAPES[chord.quality] && { fret: (chord.root - 9 + 12) % 12 || 12, shape: A_SHAPES[chord.quality], from: 5 },
  ].filter(Boolean);
  if (!choices.length) return null;
  const { fret, shape, from } = choices.reduce((a, b) => (b.fret < a.fret ? b : a));
  const to = shape[5] == null ? 2 : 1;
  return `${shape.map((f) => (f == null ? "x" : String(fret + f))).join(";")};|${from}-${to}-${fret}`;
}

/**
 * Each chord's diagram over the first note the guitar (lane `s`) strikes in
 * its stretch, when the chord changes; `chords` from chordsOf, `scale` the
 * model's ticks to a MIDI tick.
 */
function drawChords(score, s, chords, scale) {
  const staff = score.staves[s];
  const at = M.starts(staff);
  let from = 0;
  let last = null;
  for (const { chord, ticks } of chords) {
    const t0 = from * scale;
    const t1 = (from + ticks) * scale;
    from += ticks;
    const shape = shapeOf(chord);
    if (!shape || shape === last) continue;
    const i = staff.events.findIndex((ev, k) => at[k] >= t0 && at[k] < t1 && !ev.rest && ev.pitches?.length);
    if (i < 0) continue;
    staff.events[i].fret = shape;
    last = shape;
  }
}

/** The tracks the chords are heard from: the guitars, else the band's other instruments of harmony. */
function harmonyOf(names) {
  const indexes = (keep) => names.map((name, k) => (keep(name) ? k : -1)).filter((k) => k >= 0);
  const guitars = indexes((name) => name.includes("guitar"));
  if (guitars.length) return guitars;
  return indexes((name) => name && !["voice", "drums"].includes(name) && !name.includes("bass") && !name.includes("timpani"));
}

/** Where in `source` the staff named `name` starts (its "\new Staff"), or -1. */
function staffAt(source, name) {
  const at = source.indexOf(`instrumentName = ${JSON.stringify(name)}`);
  return at < 0 ? -1 : source.lastIndexOf("\\new Staff", at);
}

/**
 * The song's MIDI `bytes` as a score: { source, warnings, feel }. `title`
 * names it; its rhythm written as it was played (feelOfSong, `feel` without
 * its warp); the staves are named in the page's language, a low voice gets
 * its octave clef, and a guitar its chords, named and drawn over it.
 */
export function scoreOfSong(bytes, { title = "" } = {}) {
  const midi = I.parseMidi(bytes);
  const feel = feelOfSong(midi);
  const read = I.fromMidi(bytes, { title, grid: feel.grid, warp: feel.warp });
  const score = read.score;
  // Played as it was: swung, and the starts a little off their places.
  const playedAs = Object.fromEntries(["swing", "humanize"].filter((name) => feel[name]).map((name) => [name, feel[name]]));
  if (Object.keys(playedAs).length) score.meta = { ...(score.meta ?? {}), ...playedAs };
  const names = midi.tracks.map(trackName);
  // One instrument heard: the file's one staff goes unnamed; it takes its track's name,
  // so it is found (a guitar gets its diagrams) and named in the page's language.
  const played = names.filter((_, k) => notesOf(midi.tracks[k]).length > 0);
  if (score.staves.length === 1 && !score.staves[0].name && played.length === 1) score.staves[0].name = played[0];
  const harmony = harmonyOf(names);
  const bass = names.findIndex((name) => name.includes("bass"));
  const chords = harmony.length ? chordsOf(midi, { tracks: harmony, bass }) : [];
  const said = chords.some((item) => item.chord);
  // Over the guitar (the first, if more), its diagrams too; the chords' line over the top staff else.
  const guitar = names[harmony[0]]?.includes("guitar") ? names[harmony[0]] : null;
  const lane = guitar ? score.staves.findIndex((staff) => String(staff.name ?? "").toLowerCase() === guitar) : -1;
  if (said && lane >= 0) drawChords(score, lane, chords, M.WHOLE / 4 / midi.division);
  for (const staff of score.staves) {
    const heard = String(staff.name ?? "").toLowerCase();
    const named = INSTRUMENTS[heard];
    if (heard === "voice" && staff.clef === "treble") {
      // A man's voice is written an octave up, on a treble clef with an 8 below.
      const track = midi.tracks[names.indexOf("voice")];
      const notes = track ? notesOf(track) : [];
      const average = notes.reduce((sum, n) => sum + n.key, 0) / Math.max(1, notes.length);
      if (notes.length && average < 62) staff.clef = "treble_8";
    }
    if (named) staff.name = named();
  }
  let source = M.toLilyPond(score).source;
  if (said) {
    const at = lane >= 0 ? staffAt(source, score.staves[lane].name) : source.search(/\\new (Staff|PianoStaff|GrandStaff|DrumStaff)/);
    const line = `\\new ChordNames \\chordmode { ${chordMode(chords, midi.division, score.key < 0)} }`;
    // One staff alone stands bare: the two side by side in << >>.
    const together = source.lastIndexOf("<<", at) >= 0;
    if (at >= 0 && together) source = `${source.slice(0, at)}${line}\n  ${source.slice(at)}`;
    else if (at >= 0) source = `${source.slice(0, at)}<<\n  ${line}\n  ${source.slice(at).trimEnd()}\n>>\n`;
  }
  return { source, warnings: read.warnings, feel: { grid: feel.grid, swing: feel.swing, humanize: feel.humanize } };
}
