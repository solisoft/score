// Which instrument plays which note of a recording (audio-import.js), without
// a model: what is struck dies away, what is bowed, blown or sung swells and
// holds; and a voice goes on near where it was, under the one above it.
//
//   soundsOf(notes, pcm)             → each note's { rise, decay, bright }, in dB, and struck (0…1)
//   splitVoices(notes, n, targets)   → n lists of notes, the highest voice first
//   chooseLayout(notes, hits, split) → { kind, voices } when nobody says who plays
//   partsOf(notes, hits, layout)     → [{ name, short, instrument, clef, notes, drums?, brace? }]
//
// A note is { key, startSec, endSec, velocity }. No DOM: tests/js/audio_parts.test.mjs.

const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);

const RATE = 22050;
const WINDOW = 1024;
const HANN = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));

/** How much of `hz` sounds at `sec`: one line of a Fourier transform. */
function lineAt(pcm, sec, hz) {
  if (hz > RATE / 2 - 100) return 0;
  const start = Math.round(sec * RATE) - WINDOW / 2;
  const turn = (2 * Math.PI * hz) / RATE;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  let x = 1;
  let y = 0;
  let re = 0;
  let im = 0;
  for (let i = 0; i < WINDOW; i++) {
    const v = (pcm[start + i] ?? 0) * HANN[i];
    re += v * x;
    im += v * y;
    const next = x * c - y * s;
    y = x * s + y * c;
    x = next;
  }
  return Math.hypot(re, im) / WINDOW;
}

const decibels = (power) => 10 * Math.log10(power + 1e-10);

/**
 * The notes with how they sound: `rise`, how far under its top a note starts;
 * `decay`, how far under it ends; `bright`, where its harmonics weigh; and
 * `struck`, near 1 for a piano's or a guitar's note, near 0 for a held one.
 * A harmonic another note sounds at the same time is left out.
 */
export function soundsOf(notes, pcm) {
  return notes.map((n) => {
    const length = n.endSec - n.startSec;
    const hz = 440 * 2 ** ((n.key - 69) / 12);
    const others = notes.filter((m) => m !== n && m.startSec < n.endSec && m.endSec > n.startSec);
    const clean = [1, 2, 3, 4].filter((h) => {
      const key = n.key + 12 * Math.log2(h);
      return !others.some((m) => [1, 2, 3, 4].some((k) => Math.abs(m.key + 12 * Math.log2(k) - key) < 0.6));
    });
    const used = clean.length ? clean : [1];
    const power = (at) => used.reduce((sum, h) => sum + lineAt(pcm, at, hz * h) ** 2, 0);
    const times = [0.03, 0.07, 0.12, 0.18, 0.25, 0.33, 0.42, 0.55].filter((t) => t < Math.max(0.13, length * 0.95));
    const levels = times.map((t) => decibels(power(n.startSec + t)));
    const top = Math.max(...levels);
    const rise = levels[0] - top;
    const decay = levels.at(-1) - top;
    const spectrum = [1, 2, 3, 4, 5, 6].map((h) => lineAt(pcm, n.startSec + Math.min(0.2, length / 2), hz * h));
    const total = spectrum.reduce((a, b) => a + b, 0) || 1;
    const bright = spectrum.reduce((sum, v, i) => sum + (i + 1) * v, 0) / total;
    // Per second, so that a short note is not taken for a held one.
    const fall = decay / Math.max(0.15, times.at(-1) - times[levels.indexOf(top)]);
    const lean = 0.55 * (rise + 3.2) + 0.16 * (-fall - 9);
    return { ...n, rise, decay, bright, struck: 1 / (1 + Math.exp(-lean)), long: length >= 0.22 };
  });
}

/** The share of the notes that is struck, the longer ones counted. */
export function struckShare(notes) {
  const heard = notes.filter((n) => n.long !== false);
  if (!heard.length) return 1;
  return heard.reduce((sum, n) => sum + (n.struck ?? 1), 0) / heard.length;
}

/** How many notes sound at once, as shares of the time anything does: [0, one, two, …]. */
export function polyphony(notes) {
  const edges = notes.flatMap((n) => [[n.startSec, 1], [Math.max(n.startSec + 0.05, n.endSec - 0.06), -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const time = [];
  let count = 0;
  let last = edges[0]?.[0] ?? 0;
  for (const [t, d] of edges) {
    if (count > 0) time[count] = (time[count] ?? 0) + (t - last);
    count += d;
    last = t;
  }
  const total = time.reduce((a, b) => a + (b ?? 0), 0) || 1;
  return Array.from(time, (v) => (v ?? 0) / total);
}

/** Notes begun within this of one another are begun together, in seconds. */
const TOGETHER = 0.05;
/** A note this much under the loudness of the middle one is faint. */
const FAINT = 8;

/** Notes begun together, in order. */
function clusters(notes) {
  const out = [];
  for (const n of [...notes].sort((a, b) => a.startSec - b.startSec || b.key - a.key)) {
    const last = out[out.length - 1];
    if (last && n.startSec - last.at <= TOGETHER) last.notes.push(n);
    else out.push({ at: n.startSec, notes: [n] });
  }
  for (const c of out) c.notes.sort((a, b) => b.key - a.key);
  return out;
}

/** Every way to choose `k` of `n` voices, in order. */
function choices(n, k) {
  if (k === 0) return [[]];
  if (k > n) return [];
  const out = [];
  const walk = (from, chosen) => {
    if (chosen.length === k) {
      out.push(chosen);
      return;
    }
    for (let v = from; v < n; v++) walk(v + 1, [...chosen, v]);
  };
  walk(0, []);
  return out;
}

/** How many readings are kept as it goes. */
const BEAM = 48;
/** What it costs to leave a note that is as loud as the others to no voice of its own. */
const ODD = 22;

/**
 * The ways to share `m` notes, the highest first, among `n` voices, in order:
 * each a list of [note, voice]. A note may be left out, one more than there
 * must be; of many more notes than voices, only the highest are looked at.
 */
function sharings(m, n) {
  const most = Math.min(m, n);
  if (m > n + 3) return [Array.from({ length: n }, (_, i) => [i, i])];
  const out = [];
  for (const k of [most, most - 1]) {
    if (k < 1) continue;
    for (const some of choices(m, k)) for (const voices of choices(n, k)) out.push(some.map((i, j) => [i, voices[j]]));
  }
  return out;
}

/**
 * The notes shared among `n` voices, the highest first. A voice leaps little,
 * sounds one note at a time, and keeps its place among the others; `targets`
 * are the keys each is at home on (else spread over the notes' own range).
 * A note too many, a faint one above all, goes with its neighbour's voice and
 * moves no other — but for `tune`, the highest voice kept alone. The best of many readings kept as it goes (a beam).
 */
export function splitVoices(notes, n, targets = null, { tune = false } = {}) {
  if (n <= 1) return [[...notes]];
  const keys = notes.map((x) => x.key).sort((a, b) => b - a);
  // At home: where the fullest chords have it, or an even share of the keys.
  const full = clusters(notes).filter((c) => new Set(c.notes.map((x) => x.key)).size === n);
  const home = targets ?? Array.from({ length: n }, (_, v) => {
    if (full.length >= 4) return full.reduce((sum, c) => sum + c.notes[Math.min(v, c.notes.length - 1)].key, 0) / full.length;
    return keys[Math.min(keys.length - 1, Math.floor(((v + 0.5) / n) * keys.length))] ?? 60;
  });
  const sorted = notes.map((x) => x.velocity ?? 80).sort((a, b) => a - b);
  const usual = sorted[sorted.length >> 1] ?? 80;
  const ways = new Map();
  let beam = [{ cost: 0, last: home.map((key) => ({ key, end: -9 })), given: null }];
  for (const c of clusters(notes)) {
    const group = c.notes;
    if (!ways.has(group.length)) ways.set(group.length, sharings(group.length, n));
    // A note no voice takes is an odd one, a harmonic as a rule: the fainter, the likelier.
    const aside = group.map((x) => Math.max(1, ODD - 0.4 * Math.max(0, usual - (x.velocity ?? 80))));
    const asideAll = aside.reduce((a, b) => a + b, 0);
    let next = [];
    // What the reading that would be kept last costs: past it, a way is not looked at further.
    let most = Infinity;
    const keep = () => {
      next.sort((a, b) => a.cost - b.cost);
      next = next.slice(0, BEAM);
      if (next.length === BEAM) most = next[BEAM - 1].cost;
    };
    for (const state of beam) {
      for (const way of ways.get(group.length)) {
        let cost = state.cost + asideAll;
        for (const [i] of way) cost -= aside[i];
        const last = state.last.slice();
        for (const [i, v] of way) {
          if (cost >= most) break;
          const note = group[i];
          const before = state.last[v];
          const gap = note.startSec - before.end;
          const leap = Math.abs(note.key - before.key);
          cost += Math.min(14, leap) * (gap > 2 ? 0.35 : 0.75) + 0.3 * Math.abs(note.key - home[v]);
          // Far over or under its home, it is another's note.
          cost += 1.5 * Math.max(0, Math.abs(note.key - home[v]) - 14);
          // One note at a time: what still sounds is cut, at a price.
          if (gap < -0.12) cost += 5 + 8 * Math.min(1, -gap);
          last[v] = { key: note.key, end: Math.max(note.endSec, note.startSec + 0.08) };
        }
        // Voices do not cross while they both sound.
        for (let v = 0; v + 1 < n; v++) if (last[v].key < last[v + 1].key && last[v].end > c.at && last[v + 1].end > c.at) cost += 3;
        if (cost >= most) continue;
        next.push({ cost, last, given: { way, group, before: state.given } });
        if (next.length >= 8 * BEAM) keep();
      }
    }
    keep();
    beam = next;
  }
  const out = Array.from({ length: n }, () => []);
  for (let g = beam[0].given; g; g = g.before) {
    const { way, group } = g;
    group.forEach((note, i) => {
      // One set aside is written with the voice nearest it, as a chord's.
      const own = way.find(([k]) => k === i) ?? way.reduce((near, w) => (Math.abs(group[w[0]].key - note.key) < Math.abs(group[near[0]].key - note.key) ? w : near));
      const set = !way.some(([k]) => k === i);
      out[set && tune ? Math.max(1, own[1]) : own[1]].push(note);
    });
  }
  return out.map((voice) => voice.sort((a, b) => a.startSec - b.startSec || a.key - b.key));
}

/**
 * The voices without what they do not sing: of two notes begun together in one
 * voice, the fainter, when it is faint among all the notes, is a harmonic.
 */
function withoutFaint(voices) {
  const sorted = voices.flat().map((n) => n.velocity ?? 80).sort((a, b) => a - b);
  const faint = (sorted[sorted.length >> 1] ?? 80) - FAINT;
  return voices.map((voice) => voice.filter((n) => (n.velocity ?? 80) >= faint
    || !voice.some((m) => m !== n && Math.abs(m.startSec - n.startSec) <= TOGETHER && (m.velocity ?? 80) > (n.velocity ?? 80))));
}

/** The lowest line: of the notes under `under`, the one a bass would play at each moment. */
export function bassLine(notes, under = 52) {
  const line = [];
  for (const c of clusters(notes.filter((n) => n.key < under))) {
    const lowest = c.notes.at(-1);
    const last = line[line.length - 1];
    // An octave over a bass note still sounding is its harmonic, or the other hand's.
    if (last && lowest.startSec < last.endSec - 0.1 && lowest.key > last.key + 7) continue;
    line.push(lowest);
  }
  return line;
}

/**
 * What a recording is written as when nobody says who plays: "band" (a drum
 * kit was heard), "piano" when it goes both well under and well over
 * `splitPoint`, else "single". Voices are not guessed: on real recordings the
 * guess was wrong more often than right, and a piano is the easier draft to
 * correct. A formation is the person's to name.
 */
export function chooseLayout(notes, hits = [], splitPoint = 60) {
  if (hits.length) return { kind: "band", voices: 1 };
  // A voice heard on its own (#1245): it sings over what is played.
  if (notes.some((n) => n.sung)) return { kind: "melody-piano", voices: 1 };
  if (polyphony(notes).slice(2).reduce((a, b) => a + (b ?? 0), 0) < 0.12) return { kind: "single", voices: 1 };
  const wide = notes.some((n) => n.key < splitPoint - 4) && notes.some((n) => n.key >= splitPoint + 4);
  return { kind: wide ? "piano" : "single", voices: 1 };
}

// What plays a sung part: a trumpet, at concert pitch (audio-import.js writes it so).
export const SUNG = "trumpet";

// The formations a person may name, the highest part first: their names, sounds, clefs and the keys at their home.
export const FORMATIONS = {
  satb: [["Soprano", "S.", SUNG, "treble", 70], ["Alto", "A.", SUNG, "treble", 64], ["Tenor", "T.", SUNG, "treble_8", 58], ["Bass", "B.", SUNG, "bass", 50]],
  quartet: [["Violin I", "Vl. I", "violin", "treble", 76], ["Violin II", "Vl. II", "violin", "treble", 69], ["Viola", "Va.", "viola", "alto", 62], ["Cello", "Vc.", "cello", "bass", 50]],
  winds: [["Flute", "Fl.", "flute", "treble", 79], ["Oboe", "Ob.", "oboe", "treble", 72], ["Clarinet", "Cl.", "clarinet", "treble", 66], ["Horn", "Hn.", "french horn", "treble", 60], ["Bassoon", "Bsn.", "bassoon", "bass", 50]],
};

const clefOf = (notes) => {
  const mean = notes.reduce((sum, n) => sum + n.key, 0) / (notes.length || 1);
  return mean < 57 ? "bass" : "treble";
};

/** Voice `i`'s staff of `n`, when nobody said who plays. */
const numbered = (notes, i, held) => ({ name: tr("Part {number}", { number: i + 1 }), short: `${i + 1}.`, instrument: held ? "string ensemble 1" : "acoustic grand", clef: clefOf(notes), notes });

/**
 * The notes of a voice heard on its own (`sung`, #1245), as one line, and the
 * others; without any, `otherwise(notes)` shares them.
 */
function voiceApart(notes, otherwise) {
  const sung = notes.filter((n) => n.sung);
  if (!sung.length) return otherwise(notes);
  return [oneAtATime(sung), notes.filter((n) => !n.sung)];
}

/** Two notes of a voice overlapping by more than this, in seconds, are not both sung. */
const SUNG_OVERLAP = 0.12;
/** How much louder a note must be than the one it starts over to be sung in its place. */
const SUNG_LOUDER = 1.15;

/**
 * A voice's notes one at a time (#1245): what starts over a note still sung
 * is what leaked from the band into it, unless clearly louder, which then
 * ends that note (its written length is the staff's to settle). The notes
 * kept are the ones given, not copies. On the bench's sung ballad, 0.74 of
 * its tune found becomes 0.82.
 */
export function oneAtATime(notes) {
  const out = [];
  let sounding = -Infinity;
  for (const n of [...notes].sort((a, b) => a.startSec - b.startSec || b.velocity - a.velocity)) {
    const last = out.at(-1);
    if (last && sounding - n.startSec > SUNG_OVERLAP && n.velocity <= last.velocity * SUNG_LOUDER) continue;
    out.push(n);
    sounding = n.endSec;
  }
  return out;
}

/** A voice heard on its own's clef: a man's, low, in the treble's octave below. */
const voiceClef = (notes) => (notes.length && notes.reduce((sum, n) => sum + n.key, 0) / notes.length < 60 ? "treble_8" : "treble");

/** The piano's two staves, in a brace. */
function pianoOf(notes, splitHands, names = ["", ""]) {
  const { right, left } = splitHands(notes);
  return [
    { name: names[0], short: names[1], instrument: "acoustic grand", clef: "treble", notes: right, brace: true },
    { name: "", short: "", instrument: "acoustic grand", clef: "bass", notes: left },
  ];
}

/**
 * The parts of `notes` and `hits` laid out as `layout` says: a formation's
 * name, "satb-2" (a choir on two staves, two voices each), "piano", "melody-piano", "band", "single", "voices-2"…"voices-5", or
 * "auto" (`chooseLayout`). `splitHands` shares a piano's notes at `splitPoint`.
 * Answers `{ kind, parts }`; an empty part is left out.
 */
export function partsOf(notes, hits, layout, splitHands, splitPoint = 60) {
  const found = layout === "auto" ? chooseLayout(notes, hits, splitPoint) : { kind: layout, voices: Number(layout.match(/^voices-(\d)$/)?.[1] ?? 1) };
  const kind = found.kind.startsWith("voices") ? "voices" : found.kind;
  const drums = hits.length ? [{ name: "Drum kit", short: "Dr.", instrument: "", clef: "percussion", drums: true, notes: hits }] : [];
  const held = struckShare(notes) < 0.6;
  let parts;
  if (kind === "satb-2") {
    const [soprano, alto, tenor, bass] = withoutFaint(splitVoices(notes, 4, FORMATIONS.satb.map((p) => p[4])));
    const staff = (name, short, clef, upper, lower) => (upper.length || lower.length
      ? [{ name, short, instrument: SUNG, clef, sung: true, notes: upper, shared: true }, { name, short, instrument: SUNG, clef, sung: true, notes: lower, voice: 2 }]
      : []);
    parts = [...staff("Soprano, Alto", "S. A.", "treble", soprano, alto), ...staff("Tenor, Bass", "T. B.", "bass", tenor, bass)];
  } else if (FORMATIONS[kind]) {
    const people = FORMATIONS[kind];
    parts = withoutFaint(splitVoices(notes, people.length, people.map((p) => p[4]))).map((voice, i) => ({ name: people[i][0], short: people[i][1], instrument: people[i][2], clef: people[i][3], sung: people[i][2] === SUNG, notes: voice }));
  } else if (kind === "voices") {
    parts = withoutFaint(splitVoices(notes, Math.max(2, Math.min(5, found.voices)))).map((voice, i) => numbered(voice, i, held));
  } else if (kind === "melody-piano") {
    const [melody, rest] = voiceApart(notes, (some) => {
      const [top, ...others] = splitVoices(some, 4, null, { tune: true });
      return [top, others.flat()];
    });
    const clef = notes.some((n) => n.sung) ? voiceClef(melody) : "treble";
    parts = [{ name: "Voice", short: "V.", instrument: SUNG, clef, sung: true, notes: melody }, ...pianoOf(rest, splitHands, ["Piano", "Pno."])];
  } else if (kind === "band") {
    const [melody, played] = voiceApart(notes, (some) => [null, some]);
    const bass = bassLine(played, 52);
    const low = new Set(bass);
    // What is low and not the bass's is the guitar's, but for a short one on a kick: the kick's own thump.
    const kicks = hits.filter((h) => h.key === 36);
    const thump = (n) => n.key < 48 && n.endSec - n.startSec < 0.2 && kicks.some((h) => Math.abs(h.startSec - n.startSec) < 0.05);
    const under = played.filter((n) => !low.has(n) && n.key < 48 && !thump(n));
    const rest = played.filter((n) => !low.has(n) && n.key >= 48);
    // The tune is the top line of what is played, unless the voice was heard on its own.
    const [top, ...others] = melody ? [melody, rest] : splitVoices(rest, 3, null, { tune: true });
    parts = [
      { name: "Voice", short: "V.", instrument: SUNG, clef: melody ? voiceClef(top) : "treble", sung: true, notes: top },
      { name: "Guitar", short: "Gtr.", instrument: "acoustic guitar (steel)", clef: "treble_8", notes: [...others.flat(), ...under] },
      { name: "Bass guitar", short: "B.Gtr.", instrument: "electric bass (finger)", clef: "bass_8", notes: bass },
    ];
  } else if (kind === "single") {
    parts = [{ name: "", short: "", instrument: "acoustic grand", clef: clefOf(notes), notes }];
  } else {
    parts = pianoOf(notes, splitHands);
  }
  const all = [...parts, ...drums];
  return { kind, parts: all.filter((p, i) => p.notes.length || p.brace || all[i - 1]?.brace || p.shared || p.voice) };
}
