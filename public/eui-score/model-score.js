// The score model's shape: a score of staves of events, its bars and
// where they start, its staves' lanes and voices, its instruments and drums.
//
// One of the modules score-model.js gathers (#1101): a module only imports
// the ones under it, in this order — music, score, write, parts, read, play
// (what score-model-lite.js gathers for a page that reads and plays a
// score), then layout, staves, edit, perform (the editor's). The modules
// were cut out of one file by section, each declaration kept beside what
// uses it lowest down; no DOM in any of them.

const V = new URL(import.meta.url).search;
const [
  {
    tr,
  },
  {
    RAW_BARS_REFUSAL, VALUES, WHOLE, barAt, barStart, dropPedals, metreOfBar, pedalled, ticksOf,
  },
] = await Promise.all([
  import(`./words.js${V}`),
  /** @type {Promise<typeof import("./model-music.js")>} */ (import(`./model-music.js${V}`)),
]);

/** Whether bar `b` is one of its own length: a cadenza, or a bar a bar line ends before its metre does. */
export function isOddBar(score, b) {
  return Boolean(changeAt(score, b)?.len);
}

/** Bar `b`'s length in ticks (bar 0's by default). */
export function barLength(score, b = 0) {
  return metreOfBar(score, b).len;
}

/** The first bar line after `t`. */
export function nextBarLine(score, t) {
  return barStart(score, barAt(score, t) + 1);
}

export function isBarLine(score, t) {
  return Math.abs(barStart(score, barAt(score, t)) - t) < 1e-6;
}

/** Bar `b`'s number as the page shows it: 1 and on, or 0 and on after a pickup (its bar 0). */
export function barNumber(score, b) {
  return score.pickup > 0 ? b : b + 1;
}

/** A pickup's length as \\partial writes it: one value ("4."), or a count of the longest that divides it ("8*3"). */
export function pickupText(ticks) {
  const one = VALUES.find((v) => v.ticks === ticks);
  if (one) return `${one.base}${".".repeat(one.dots)}`;
  const base = [1, 2, 4, 8, 16, 32, 64, 128].find((b) => ticks % (WHOLE / b) === 0);
  if (!base) throw new Error(tr("a pickup is a whole number of 128ths"));
  return `${base}*${ticks / (WHOLE / base)}`;
}

/** The metre bar `b` is in. */
export function timeAt(score, b) {
  return metreOfBar(score, b).time;
}

/** What changes at the start of bar `b`, or null. */
export function changeAt(score, b) {
  return (score.changes ?? []).find((c) => c.bar === b) ?? null;
}

// A key's mode, and how far round the circle of fifths its signature is
// from its tonic's major key: \\key d \\dorian has C major's signature.
export const MODES = { major: 0, minor: -3, ionian: 0, aeolian: -3, dorian: -2, phrygian: -4, lydian: 1, mixolydian: -1, locrian: -5 };

/** A key as \\key writes it: its tonic, for `fifths` (the signature) in `mode`, then the mode — "d \\dorian". */
export function keyText(fifths, mode = "major") {
  const name = MODES[mode] == null ? "major" : mode;
  const tonic = fifths - MODES[name];
  const letter = "fcgdaeb"[(((tonic + 1) % 7) + 7) % 7];
  const accidentals = Math.floor((tonic + 1) / 7);
  return `${letter}${accidentals > 0 ? "is".repeat(accidentals) : "es".repeat(-accidentals)} \\${name}`;
}

// A key or a clef may change inside a bar: `score.midKeys` lists the score's,
// { bar, pos, key, mode }, and a staff's `midClefs` its own, { bar, pos, clef }
// — `pos` in ticks from the bar's start. Each is written before the note or
// rest that starts there (or the first after it), and holds until the next.

/** The score's key and mode in force at `pos` ticks into bar `b` (Infinity: at its end). */
function keyAtPlace(score, b, pos = 0) {
  let now = { key: score.key, mode: score.mode ?? "major", bar: -1, pos: 0 };
  const marks = [
    ...(score.changes ?? []).filter((c) => c.key != null).map((c) => ({ bar: c.bar, pos: 0, key: c.key, mode: c.mode ?? "major" })),
    ...(score.midKeys ?? []).map((m) => ({ ...m, mode: m.mode ?? "major" })),
  ];
  for (const m of marks) {
    const before = m.bar < b || (m.bar === b && m.pos <= pos);
    const later = m.bar > now.bar || (m.bar === now.bar && m.pos >= now.pos);
    if (before && later) now = m;
  }
  return now;
}

/** The mode in force in bar `b`: the score's, as its changes of key leave it. */
export function modeAt(score, b, pos = 0) {
  return keyAtPlace(score, b, pos).mode;
}

/** The score's key in bar `b` (at `pos` ticks into it), as its changes leave it. */
export function scoreKeyAt(score, b, pos = 0) {
  return keyAtPlace(score, b, pos).key;
}

/**
 * The score's tempo indications after its start, in order: [{ bar, pos, tempo }],
 * those at bar lines (`score.changes`) and those inside bars (`score.midTempos`).
 */
export function tempoMarks(score) {
  const marks = [...(score.changes ?? []).filter((c) => c.tempo).map((c) => ({ bar: c.bar, pos: 0, tempo: c.tempo })), ...(score.midTempos ?? [])];
  return marks.sort((x, y) => x.bar - y.bar || x.pos - y.pos);
}

/** Field `field` of bar `b`'s change set to `value`; null takes it away. */
export function setChange(score, b, field, value) {
  score.changes ??= [];
  let c = changeAt(score, b);
  if (!c) {
    if (value == null) return;
    c = { bar: b };
    score.changes.push(c);
    score.changes.sort((x, y) => x.bar - y.bar);
  }
  if (value == null) delete c[field];
  else c[field] = value;
  if (Object.keys(c).length === 1) score.changes.splice(score.changes.indexOf(c), 1);
}

export const M_TICKS = (base) => WHOLE / base;

/** `ticks` as written values, longest first; [] when it cannot be written. */
export function spellDuration(ticks) {
  const out = [];
  let left = ticks;
  while (left > 0) {
    const value = VALUES.find((v) => v.ticks <= left);
    if (!value) return [];
    out.push({ base: value.base, dots: value.dots });
    left -= value.ticks;
  }
  return out;
}

// ---- The score --------------------------------------------------------------

export let ids = 1;
export function newId() {
  return ids++;
}

/**
 * A note, chord or rest of a staff: the fields every event has, and the
 * others (a stem's direction, a scale, a spacer…) only where they are set.
 * @typedef {{ id: number, rest: boolean, pitches: any[], base: number, dots: number, tuplet: any, tie: boolean } & Record<string, any>} ScoreEvent
 */

/**
 * A rest or note with nothing on it.
 * @param {Record<string, any>} [fields]
 * @returns {ScoreEvent}
 */
export function makeEvent(fields = {}) {
  return {
    id: newId(), rest: true, pitches: [], base: 4, dots: 0, tuplet: null, tie: false, slurStart: false, slurEnd: false,
    dynamic: null, hairpin: null, hairpinEnd: false, arts: [], chord: "", texts: [], lyric: null,
    graces: [], grace: null, arpeggio: false, gliss: false, tremolo: 0, pedalOn: false, pedalOff: false, verses: [], ...fields,
  };
}

export function cloneEvent(ev, fields = {}) {
  return makeEvent({ ...structuredClone({ ...ev, id: undefined }), ...fields, id: newId() });
}

/** Rests filling `ticks` from `at`, cut at the bar lines; `spacer`: rests that are not drawn (`s`). */
export function rests(score, at, ticks, spacer = false) {
  const out = [];
  let t = at;
  const end = at + ticks;
  while (t < end - 1e-6) {
    const piece = Math.min(end, nextBarLine(score, t)) - t;
    for (const v of spellDuration(piece)) out.push(makeEvent({ base: v.base, dots: v.dots, ...(spacer ? { spacer: true } : {}) }));
    t += piece;
  }
  return out;
}

/** Rests filling `ticks` from `at` in `lane`: drawn at its scale when every event of it is scaled alike (\\scaleDurations). */
export function laneRests(score, lane, at, ticks) {
  const scale = scaleOf(lane);
  if (!scale) return rests(score, at, ticks);
  const [n, d] = scale;
  if ((ticks * d) % n) return rests(score, at, ticks);
  const out = [];
  let t = at;
  const end = at + ticks;
  while (t < end - 1e-6) {
    const piece = Math.min(end, nextBarLine(score, t)) - t;
    for (const v of spellDuration((piece * d) / n)) out.push(makeEvent({ base: v.base, dots: v.dots, scale: [n, d] }));
    t += piece;
  }
  return out;
}

/** The scale every event of `lane` is drawn at, [n, d], when they share one; else null. */
function scaleOf(lane) {
  const first = lane.events[0]?.scale;
  return first && lane.events.every((ev) => ev.scale && ev.scale[0] === first[0] && ev.scale[1] === first[1]) ? first : null;
}

export function lengthOf(staff) {
  return staff.events.reduce((sum, ev) => sum + ticksOf(ev), 0);
}

export function barsOf(score) {
  const first = score.staves[0];
  return first ? barAt(score, lengthOf(first)) : 4;
}

/**
 * An event's content laid over `ticks` from `at`, as tied pieces cut at bar
 * lines. `role` says which part of the event this is: "whole", its "head"
 * (a tail follows, so it ends tied) or its "tail". What belongs to a note's
 * start — slur start, dynamic, articulations, chord symbol, words, syllable —
 * stays on the first piece of a whole or a head; what belongs to its end
 * on the last piece of a whole or a tail.
 */
export function pieces(score, ev, at, ticks, role) {
  const out = [];
  let t = at;
  const end = at + ticks;
  while (t < end - 1e-6) {
    const piece = Math.min(end, nextBarLine(score, t)) - t;
    for (const v of spellDuration(piece)) out.push(cloneEvent(ev, { base: v.base, dots: v.dots, tuplet: null }));
    t += piece;
  }
  const keepsStart = role !== "tail";
  const keepsEnd = role !== "head";
  out.forEach((p, k) => {
    const last = k === out.length - 1;
    p.tie = !p.rest && (last ? (role === "head" ? true : Boolean(ev.tie)) : true);
    if (!(k === 0 && keepsStart)) {
      delete p.beamStart;
      // An ottava starts, a fingering stands, a phrase begins on the first piece only;
      // so do a switch of stems or beaming, a text span, a reminder accidental, a tie repeated.
      delete p.ottava;
      delete p.fingers;
      delete p.phraseStart;
      delete p.phraseDir;
      delete p.stemDir;
      delete p.noAutoBeam;
      delete p.combineMode;
      delete p.spanStart;
      delete p.forced;
      delete p.cautionary;
      delete p.harmonics;
      delete p.repeatTie;
      delete p.hairpinWords;
      // A chord of a line of chord names is named once, where it starts; so is a figure, a chord diagram.
      delete p.chordmode;
      delete p.artDirs;
      delete p.before;
      delete p.figure;
      delete p.figureRaw;
      delete p.fret;
      delete p.fretBelow;
    }
    if (!(last && keepsEnd)) {
      delete p.beamEnd;
      delete p.phraseEnd;
      // A breath is taken, a tie let ring, a text span ended after the last piece; \\afterGrace's notes follow it.
      delete p.breath;
      delete p.afterGraces;
      delete p.afterAt;
      delete p.lv;
      delete p.spanEnd;
    }
    if (!(k === 0 && keepsStart)) delete p.slurDir;
    if (!(k === 0 && keepsStart)) Object.assign(p, { slurStart: false, dynamic: null, hairpin: null, arts: [], chord: "", texts: [], lyric: null, verses: [], graces: [], grace: null, arpeggio: false, pedalOn: false, pedalOff: false });
    if (!(k === 0 && keepsStart)) dropPedals(p);
    if (!(k === 0 && keepsStart)) delete p.arpStyle;
    // A note cut in pieces is no longer one of a tremolo's two.
    if (out.length > 1) delete p.tremPair;
    if (!(last && keepsEnd)) Object.assign(p, { slurEnd: false, hairpinEnd: false, gliss: false });
    // A tremolo's strokes are shorter than the note they repeat.
    if (p.tremolo && p.tremolo <= p.base) p.tremolo = 0;
  });
  return out;
}

/** Every staff made `ticks` long at least, in whole bars of rests. */
export function ensureLength(score, ticks) {
  const want = ticks > 0 ? nextBarLine(score, ticks - 1) : 0;
  if (score.staves.some((staff) => (staff.raw != null || staff.rawPart) && lengthOf(staff) < want)) throw new Error(RAW_BARS_REFUSAL());
  for (const staff of score.staves) {
    const have = lengthOf(staff);
    if (have < want) staff.events.push(...laneRests(score, staff, have, want - have));
  }
}

/** A rest with nothing on it (a spacer may be one): what tidy merges, and a bar of rest gathers. */
export function isBareRest(ev) {
  const marked = ev.before?.length || ev.cue || ev.ottava != null || ev.stemDir != null || ev.noAutoBeam != null || ev.combineMode != null || ev.breath || ev.spanStart != null || ev.spanEnd || ev.cross != null || ev.figure || ev.figureRaw || ev.fret;
  return ev.rest && !ev.tuplet && !ev.scale && !ev.dynamic && !ev.hairpin && !ev.hairpinEnd && !ev.texts.length && !ev.chord && !ev.arts.length && !ev.graces?.length && !pedalled(ev) && !ev.beamStart && !ev.beamEnd && !marked;
}

// ---- Instruments ------------------------------------------------------------------------------
//
// What the editor offers for a staff: its name, its short name, its clef,
// and the General MIDI sound it plays (LilyPond's midiInstrument, which
// eui-score turns into a program). A null clef keeps the staff's own: a
// keyboard's two staves are not in the same clef.

// An instrument's notes, as MIDI keys at written pitch (a transposing one's as its player reads them, see
// transpositionOf; a guitar's and a tenor's as their octave clef shows them): `range`, lowest and highest
// that a professional player gets out of it, and `comfortable`, where it is written for without a second
// thought — the range itself when none is given. From the usual orchestration tables (Adler, Blatter);
// the score's Review (#1022) says a note outside them. Strings, Voice and the drum kit have none.
/**
 * An instrument the editor offers (#1100: the shape the type check reads).
 * @typedef {{ family: string, name: string, short: string, sound: string, clef: string | null, range?: number[], comfortable?: number[], drums?: boolean }} Instrument
 */
/** @returns {Instrument} */
const preset = (family, name, short, sound, clef, range = null, comfortable = range) => ({ family, name, short, sound, clef, ...(range ? { range, comfortable } : {}) });

/** @type {Instrument[]} */
export const INSTRUMENTS = [
  preset("Keyboards", "Piano", "Pno.", "acoustic grand", null, [21, 108]),
  preset("Keyboards", "Electric piano", "E.Pno.", "electric piano 1", null, [28, 100]),
  preset("Keyboards", "Harpsichord", "Hpsd.", "harpsichord", null, [29, 89]),
  preset("Keyboards", "Organ", "Org.", "church organ", null, [36, 96]),
  preset("Keyboards", "Accordion", "Acc.", "accordion", null, [41, 93]),
  preset("Keyboards", "Celesta", "Cel.", "celesta", null, [60, 108]),
  preset("Strings", "Violin", "Vl.", "violin", "treble", [55, 100], [55, 88]),
  preset("Strings", "Viola", "Va.", "viola", "alto", [48, 91], [48, 76]),
  preset("Strings", "Cello", "Vc.", "cello", "bass", [36, 84], [36, 69]),
  preset("Strings", "Double bass", "Cb.", "contrabass", "bass", [36, 79], [40, 67]),
  preset("Strings", "Strings", "Str.", "string ensemble 1", null),
  preset("Strings", "Harp", "Hp.", "orchestral harp", null, [24, 103]),
  preset("Woodwinds", "Piccolo", "Picc.", "piccolo", "treble", [62, 96], [64, 91]),
  preset("Woodwinds", "Flute", "Fl.", "flute", "treble", [59, 98], [60, 93]),
  preset("Woodwinds", "Recorder", "Rec.", "recorder", "treble", [60, 86], [60, 84]),
  preset("Woodwinds", "Oboe", "Ob.", "oboe", "treble", [58, 93], [60, 88]),
  preset("Woodwinds", "English horn", "E.H.", "english horn", "treble", [59, 91], [60, 84]),
  preset("Woodwinds", "Clarinet in B♭", "Cl.", "clarinet", "treble", [52, 96], [52, 88]),
  preset("Woodwinds", "Clarinet in A", "Cl. A", "clarinet", "treble", [52, 96], [52, 88]),
  preset("Woodwinds", "Bassoon", "Bsn.", "bassoon", "bass", [34, 76], [34, 72]),
  preset("Woodwinds", "Soprano sax", "S.Sax.", "soprano sax", "treble", [58, 96], [58, 90]),
  preset("Woodwinds", "Alto sax", "A.Sax.", "alto sax", "treble", [58, 96], [58, 90]),
  preset("Woodwinds", "Tenor sax", "T.Sax.", "tenor sax", "treble", [58, 96], [58, 90]),
  preset("Woodwinds", "Baritone sax", "B.Sax.", "baritone sax", "treble", [58, 96], [58, 90]),
  preset("Brass", "Trumpet in B♭", "Tpt.", "trumpet", "treble", [54, 89], [55, 79]),
  preset("Brass", "Trumpet in C", "Tpt. C", "trumpet", "treble", [54, 89], [55, 79]),
  preset("Brass", "Horn in F", "Hn.", "french horn", "treble", [41, 84], [48, 79]),
  preset("Brass", "Trombone", "Tbn.", "trombone", "bass", [34, 77], [40, 72]),
  preset("Brass", "Tuba", "Tba.", "tuba", "bass", [26, 65], [31, 58]),
  preset("Guitars", "Guitar", "Gtr.", "acoustic guitar (nylon)", "treble_8", [40, 83], [40, 76]),
  preset("Guitars", "Steel-string guitar", "Gtr.", "acoustic guitar (steel)", "treble_8", [40, 83], [40, 76]),
  preset("Guitars", "Electric guitar", "E.Gtr.", "electric guitar (clean)", "treble_8", [40, 86], [40, 79]),
  preset("Guitars", "Bass guitar", "B.Gtr.", "electric bass (finger)", "bass_8", [23, 67], [28, 55]),
  preset("Guitars", "Banjo", "Bjo.", "banjo", "treble_8", [48, 81], [50, 74]),
  preset("Voices", "Voice", "V.", "choir aahs", "treble"),
  preset("Voices", "Soprano", "S.", "choir aahs", "treble", [59, 84], [60, 79]),
  preset("Voices", "Alto", "A.", "choir aahs", "treble", [53, 77], [55, 72]),
  preset("Voices", "Tenor", "T.", "choir aahs", "treble_8", [47, 72], [48, 67]),
  preset("Voices", "Bass", "B.", "choir aahs", "bass", [38, 65], [41, 62]),
  { family: "Percussion", name: "Drum kit", short: "Dr.", sound: "", clef: "percussion", drums: true },
  preset("Percussion", "Timpani", "Timp.", "timpani", "bass", [38, 60], [40, 57]),
  preset("Percussion", "Glockenspiel", "Glk.", "glockenspiel", "treble", [55, 84]),
  preset("Percussion", "Xylophone", "Xyl.", "xylophone", "treble", [53, 96], [60, 96]),
  preset("Percussion", "Marimba", "Mar.", "marimba", "treble", [36, 96], [45, 96]),
  preset("Percussion", "Vibraphone", "Vib.", "vibraphone", "treble", [53, 89]),
  preset("Percussion", "Tubular bells", "T.B.", "tubular bells", "treble", [60, 77]),
];

// ---- Drums ------------------------------------------------------------------------------------
//
// A drum staff (`\new DrumStaff \drummode`) holds strokes, not pitches: each
// head is a drum, drawn where eui-score draws it (`d`, as a pitch would be on
// a percussion staff) and played on General MIDI's drum channel (`key`).

/** The drums the palette offers, by \drummode's names. */
export const DRUMS = [
  { name: "bd", label: "Kick", d: 4, key: 36 },
  { name: "sn", label: "Snare", d: 8, key: 38 },
  { name: "ss", label: "Side stick", d: 8, key: 37 },
  { name: "hh", label: "Hi-hat", d: 10, key: 42 },
  { name: "hho", label: "Open hi-hat", d: 10, key: 46 },
  { name: "hhp", label: "Pedal hi-hat", d: 2, key: 44 },
  { name: "cymc", label: "Crash", d: 12, key: 49 },
  { name: "cymr", label: "Ride", d: 12, key: 51 },
  { name: "rb", label: "Ride bell", d: 12, key: 53 },
  { name: "tomh", label: "High tom", d: 11, key: 50 },
  { name: "tommh", label: "Mid tom", d: 9, key: 48 },
  { name: "tomml", label: "Low-mid tom", d: 7, key: 47 },
  { name: "toml", label: "Low tom", d: 6, key: 45 },
  { name: "tomfh", label: "Floor tom", d: 5, key: 43 },
  { name: "tomfl", label: "Low floor tom", d: 3, key: 41 },
  { name: "hc", label: "Hand clap", d: 8, key: 39 },
  { name: "cb", label: "Cowbell", d: 12, key: 56 },
  { name: "tamb", label: "Tambourine", d: 12, key: 54 },
];

// The other drums \drummode names, read and written back but not offered.
export const MORE_DRUMS = [
  { name: "bda", d: 4, key: 35 }, { name: "sne", d: 8, key: 40 }, { name: "cymcb", d: 12, key: 57 },
  { name: "cymrb", d: 12, key: 59 }, { name: "cymch", d: 12, key: 52 }, { name: "cyms", d: 12, key: 55 },
  { name: "vibs", d: 11, key: 58 },
  // A closed hi-hat (+ over it) and a half-open one: the hi-hat's keys, told apart by their sign.
  { name: "hhc", d: 10, key: 42 }, { name: "hhho", d: 10, key: 46 },
];

/** Drum `name` as a head: where it is drawn, and its name. */
export function drumPitch(name) {
  const drum = DRUMS.find((x) => x.name === name) ?? MORE_DRUMS.find((x) => x.name === name);
  if (!drum) throw new Error(tr("no drum called {name}", { name }));
  return { d: drum.d, alter: 0, drum: drum.name };
}

/** A drum's General MIDI key. */
export function drumKey(name) {
  return (DRUMS.find((x) => x.name === name) ?? MORE_DRUMS.find((x) => x.name === name))?.key ?? 38;
}
