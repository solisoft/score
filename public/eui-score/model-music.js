// The score model's music: note values and their ticks, pitches, keys,
// clefs, intervals and transposing — what every other part counts in.
//
// One of the modules score-model.js gathers (#1101): a module only imports
// the ones under it, in this order — music, score, write, parts, read, play
// (what score-model-lite.js gathers for a page that reads and plays a
// score), then layout, staves, edit, perform (the editor's). The modules
// were cut out of one file by section, each declaration kept beside what
// uses it lowest down; no DOM in any of them.

const V = new URL(import.meta.url).search;
const {
  tr,
} = await import(`./words.js${V}`);

/** Ticks in a whole note, as eui-score counts them: a dotted 128th, and any of them in a triplet, quintuplet, sextuplet or septuplet — or a triplet in a triplet — is a whole number. */
export const WHOLE = 80640;

/** A quarter's speed when the source sets none: 100, on Play, in a saved MIDI file and in the embed alike. */
export const DEFAULT_BPM = 100;

export const NAMES = ["c", "d", "e", "f", "g", "a", "b"];
export const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const SHARPS = [3, 0, 4, 1, 5, 2, 6];
// Every clef eui-score draws, by LilyPond's name: its sign, the line it
// sits on (half spaces from the middle line) and its octaves (-2 to 2).
const CLEF_BASES = {
  treble: ["G", -2], french: ["G", -4], soprano: ["C", -4], mezzosoprano: ["C", -2], alto: ["C", 0], tenor: ["C", 2],
  baritone: ["C", 4], varbaritone: ["F", 0], bass: ["F", 2], subbass: ["F", 4],
};
const OCTAVE_MARKS = { "-2": "_15", "-1": "_8", 1: "^8", 2: "^15" };
export const CLEF_SHAPES = Object.fromEntries([
  ...Object.entries(CLEF_BASES).flatMap(([name, [sign, line]]) => [-2, -1, 0, 1, 2].map((oct) => [name + (OCTAVE_MARKS[oct] ?? ""), [sign, line, oct]])),
  ["percussion", ["Percussion", 0, 0]],
]);
/** The clefs a staff may be in. */
export const CLEFS = Object.keys(CLEF_SHAPES);

/** Clef `clef` as MusicXML writes it: its sign, its line (1 the bottom one) and its octaves. */
export function clefShape(clef) {
  const [sign, line, octave] = CLEF_SHAPES[clef] ?? CLEF_SHAPES.treble;
  return sign === "Percussion" ? ["percussion", 0, 0] : [sign, 3 + line / 2, octave];
}

/** The `d` of clef `clef`'s middle line (c' is 7); a treble clef's for one it does not know. */
export function clefMiddle(clef) {
  const [sign, line, octave] = CLEF_SHAPES[clef] ?? CLEF_SHAPES.treble;
  if (sign === "Percussion") return 7;
  return { G: 11, C: 7, F: 3 }[sign] - line + 7 * octave;
}
export const SCRIPTS = {
  staccato: "-.", accent: "->", tenuto: "--", marcato: "-^", staccatissimo: "-!", portato: "-_", fermata: "\\fermata",
  trill: "\\trill", prall: "\\prall", mordent: "\\mordent", turn: "\\turn",
  // Bowings, a harmonic's circle and the espressivo (Soli 2.28.5).
  upbow: "\\upbow", downbow: "\\downbow", flageolet: "\\flageolet", espressivo: "\\espressivo",
  // A brass mute's: open (o) and stopped (+). Read and written back; on a drum, the hi-hat's.
  open: "\\open", stopped: "\\stopped",
  // A segno or a coda over a note (LilyPond 2.24, #433).
  segno: "\\segno", coda: "\\coda", varcoda: "\\varcoda",
  // The rest of LilyPond's script.ly, which the engraver draws (#1026, #1039) — each written by its name.
  ...Object.fromEntries(
    [
      "veryshortfermata", "shortfermata", "longfermata", "verylongfermata", "henzeshortfermata", "henzelongfermata",
      "reverseturn", "prallprall", "prallmordent", "upprall", "downprall", "upmordent", "downmordent", "lineprall", "prallup", "pralldown", "haydnturn", "slashturn",
      "snappizzicato", "halfopen", "halfopenvertical", "thumb", "lheel", "rheel", "ltoe", "rtoe",
      "signumcongruentiae", "accentus", "circulus", "ictus", "semicirculus",
    ].map((name) => [name, `\\${name}`]),
  ),
};
/**
 * The articulations by what they are, as the tools lay them out (#1039):
 * each family in the order a musician looks for them.
 */
export const ARTICULATION_FAMILIES = {
  articulations: ["staccato", "staccatissimo", "tenuto", "portato", "accent", "marcato", "espressivo"],
  fermatas: ["fermata", "veryshortfermata", "shortfermata", "longfermata", "verylongfermata", "henzeshortfermata", "henzelongfermata"],
  ornaments: ["trill", "prall", "prallprall", "mordent", "prallmordent", "upprall", "downprall", "upmordent", "downmordent", "lineprall", "prallup", "pralldown", "turn", "reverseturn", "haydnturn", "slashturn"],
  instruments: ["upbow", "downbow", "flageolet", "snappizzicato", "thumb", "halfopen", "halfopenvertical", "lheel", "rheel", "ltoe", "rtoe"],
  marks: ["segno", "coda", "varcoda"],
  ancient: ["signumcongruentiae", "accentus", "circulus", "ictus", "semicirculus"],
};
/** The fermatas: the one sign a rest takes too. */
export const FERMATAS = ARTICULATION_FAMILIES.fermatas;
/** How an arpeggio is drawn, beside the wavy line: the command that says so, and the engraver's name for it. */
export const ARPEGGIO_STYLES = { bracket: "arpeggioBracket", parenthesis: "arpeggioParenthesis", up: "arpeggioArrowUp", down: "arpeggioArrowDown" };
export const ARPEGGIO_READ = { Bracket: "bracket", Paren: "parenthesis", ArrowUp: "up", ArrowDown: "down" };
/**
 * The other pedals of a piano (#1039), each by its name: the fields that
 * say it is pressed and let go with a note, the commands, the engraver's
 * controller. The sustain pedal is `pedalOn` / `pedalOff` (see setPedal).
 */
export const PEDALS = {
  sostenuto: { on: "sostOn", off: "sostOff", press: "sostenutoOn", release: "sostenutoOff", controller: 66 },
  corda: { on: "cordaOn", off: "cordaOff", press: "unaCorda", release: "treCorde", controller: 67 },
};
/** Whether a note or rest presses or lets go of a pedal. */
export function pedalled(ev) {
  return Boolean(ev.pedalOn || ev.pedalOff || ev.sostOn || ev.sostOff || ev.cordaOn || ev.cordaOff);
}
/** An event's signs of the other pedals and of a two-note tremolo, taken off (a copy cut in pieces, a note made a rest). */
export function dropPedals(ev) {
  for (const field of ["sostOn", "sostOff", "cordaOn", "cordaOff"]) delete ev[field];
}
/** The strokes of a tremolo between two notes: sixteenths, thirty-seconds, or eighths. */
export const TREMOLO_PAIRS = [16, 32, 8];
/** The articulations whose sign (-- -^ -_) the engraver does not read after a \\tweak: written by name there. */
export const NAMED_AFTER_TWEAK = ["tenuto", "marcato", "portato"];
/** A breath mark after a note or rest: `\\breathe` (a comma) or `\\caesura` (//). */
export const BREATHS = ["breathe", "caesura"];
/** A crescendo or diminuendo written as words with a dashed line: `\\cresc`, `\\dim`, `\\decresc`. */
export const HAIRPIN_WORDS = ["cresc", "dim", "decresc"];
/** The kinds of grace notes: slashed and slurred, slurred, plain, slashed. */
export const GRACES = ["acciaccatura", "appoggiatura", "grace", "slashedGrace"];
/** A tremolo's strokes: the note repeated in eighths, sixteenths or thirty-seconds. */
export const TREMOLOS = [8, 16, 32];
export const DYNAMICS = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sf", "sfz", "fp", "rfz"];
/** The articulations the tools offer: every one the model keeps but a brass mute's. */
export const ARTICULATIONS = Object.keys(SCRIPTS).filter((name) => !["open", "stopped"].includes(name));
/** Values, longest first, with their dots, a written duration may take. */
export const VALUES = [1, 2, 4, 8, 16, 32, 64, 128].flatMap((base) => [2, 1, 0].map((dots) => ({ base, dots, ticks: notated(base, dots) }))).sort((a, b) => b.ticks - a.ticks);

// ---- Durations ------------------------------------------------------------

/** The ticks of a written value: `base` 1 (whole) … 128, with `dots`. */
/** The dots after `dots` as the dot tool goes round: 0 → 1 → 2 → 0 (#469). */
export function nextDots(dots) {
  return ((dots ?? 0) + 1) % 3;
}

/** How a value's dots are said: "", " dotted", " double-dotted". */
export function dotsWord(dots) {
  return dots >= 2 ? " double-dotted" : dots === 1 ? " dotted" : "";
}

export function notated(base, dots = 0) {
  let ticks = WHOLE / base;
  let add = ticks;
  for (let i = 0; i < dots; i++) {
    add /= 2;
    ticks += add;
  }
  return ticks;
}

/** The ticks an event lasts: its written value, scaled by its tuplet (and the tuplet around that one). */
export function ticksOf(ev) {
  // \\scaleDurations n/d (#408): the written value lasts n/d of itself.
  const written = notated(ev.base, ev.dots) * (ev.scale ? ev.scale[0] / ev.scale[1] : 1);
  if (!ev.tuplet) return written;
  const outer = ev.tuplet.outer;
  return (written * ev.tuplet.d * (outer ? outer.d : 1)) / (ev.tuplet.n * (outer ? outer.n : 1));
}

// A tuplet in a tuplet (a triplet in a quintuplet): the inner one is the
// event's `tuplet`, the one around it its `tuplet.outer`; an event of the
// outer one only has it as its `tuplet`. Edits treat the outer one whole.

/** The id of the outermost tuplet an event is in, or null. */
export function tupletGroup(ev) {
  return ev?.tuplet ? ev.tuplet.outer?.id ?? ev.tuplet.id : null;
}

// ---- Bars --------------------------------------------------------------------------
//
// Bars may change metre: `score.changes` lists, by bar (1 and on), what
// changes at its start — { bar, key, time, tempo }, each field optional — and
// a staff's `clefs` its own changes of clef, { bar, clef }. Bar 0's are the
// score's and the staff's own settings. Every bar line is found here.

/**
 * Where each metre starts: [{ bar, start, len, time }], the first at bar 0.
 * A pickup (`score.pickup`, in ticks) makes bar 0 that short, as LilyPond's
 * \\partial does: the full bars start after it, at bar 1. `odd` marks a bar
 * of its own length.
 * @returns {{ bar: number, start: number, len: number, time: number[], odd?: boolean }[]}
 */
export function metres(score) {
  const full = (WHOLE * score.time[0]) / score.time[1];
  const pickup = score.pickup > 0 && score.pickup < full ? score.pickup : 0;
  /** @type {ReturnType<typeof metres>} */
  const out = pickup ? [{ bar: 0, start: 0, len: pickup, time: score.time }, { bar: 1, start: pickup, len: full, time: score.time }] : [{ bar: 0, start: 0, len: full, time: score.time }];
  for (const c of score.changes ?? []) {
    if (!c.time && !c.len) continue;
    let prev = out[out.length - 1];
    // A change where the bar after one of its own length starts: in its place.
    if (prev.bar === c.bar && out.length > 1) {
      out.pop();
      prev = out[out.length - 1];
    }
    const start = prev.start + (c.bar - prev.bar) * prev.len;
    const time = c.time ?? prev.time;
    const len = (WHOLE * time[0]) / time[1];
    if (c.bar === 0 && c.len) {
      // The first bar its own length: a pickup's place, its own start.
      out.splice(0, out.length, { bar: 0, start: 0, len: c.len, time, odd: true }, { bar: 1, start: c.len, len, time });
    } else if (c.len) {
      // A bar of its own length (a cadenza, a bar a bar line cut short), then the metre again.
      out.push({ bar: c.bar, start, len: c.len, time, odd: true }, { bar: c.bar + 1, start: start + c.len, len, time });
    } else out.push({ bar: c.bar, start, len, time });
  }
  return out;
}

export function metreOfBar(score, b) {
  const all = metres(score);
  let k = all.length - 1;
  while (k > 0 && all[k].bar > b) k--;
  return all[k];
}

/** Where bar `b` starts, in ticks. */
export function barStart(score, b) {
  const m = metreOfBar(score, b);
  return m.start + (b - m.bar) * m.len;
}

/** The bar a time (ticks) is in. */
export function barAt(score, t) {
  const all = metres(score);
  let k = all.length - 1;
  while (k > 0 && all[k].start > t + 1e-6) k--;
  return all[k].bar + Math.floor((t - all[k].start) / all[k].len + 1e-9);
}

// ---- Pitches --------------------------------------------------------------

/** The alteration the key gives each step, C to B. */
export function keyAlters(fifths) {
  const out = [0, 0, 0, 0, 0, 0, 0];
  if (fifths > 0) SHARPS.slice(0, fifths).forEach((s) => (out[s] = 1));
  if (fifths < 0) [...SHARPS].reverse().slice(0, -fifths).forEach((s) => (out[s] = -1));
  return out;
}

const mod7 = (d) => ((d % 7) + 7) % 7;

/** A pitch in LilyPond, absolute: `d` counts steps from c,,, (c' is 7). */
export function spellPitch(d, alter) {
  const step = mod7(d);
  const name = NAMES[step];
  const suffix = { 1: "is", 2: "isis", "-1": step === 2 || step === 5 ? "s" : "es", "-2": step === 2 || step === 5 ? "ses" : "eses" }[alter] ?? "";
  const marks = Math.floor(d / 7);
  return name + suffix + (marks > 0 ? "'".repeat(marks) : ",".repeat(-marks));
}

/** As people read it: "F♯5". */
export function pitchName(d, alter) {
  return NAMES[mod7(d)].toUpperCase() + ({ "-2": "𝄫", "-1": "♭", 1: "♯", 2: "𝄪" }[alter] ?? "") + (Math.floor(d / 7) + 3);
}

export function midiKey(d, alter) {
  return 12 * (Math.floor(d / 7) + 4) + NATURAL[mod7(d)] + alter;
}

/** A MIDI key spelled with the key's alteration if one sounds it, else natural, else sharp going up and flat going down. */
function spellKey(fifths, key, way) {
  const pc = ((key % 12) + 12) % 12;
  const choices = [keyAlters(fifths), [0, 0, 0, 0, 0, 0, 0], Array(7).fill(way), Array(7).fill(-way)];
  for (const choice of choices) {
    for (let step = 0; step < 7; step++) {
      if ((((NATURAL[step] + choice[step] - pc) % 12) + 12) % 12 === 0) {
        const alter = choice[step];
        const octave = Math.floor((key - NATURAL[step] - alter) / 12) - 1;
        return { d: (octave - 3) * 7 + step, alter };
      }
    }
  }
  return { d: 0, alter: 0 };
}

/** A MIDI key as a pitch: spelled as key `fifths` spells it, else natural, else sharp in a sharp key and flat in a flat one. */
export function pitchOfKey(key, fifths) {
  return spellKey(fifths, key, fifths < 0 ? -1 : 1);
}

/** A pitch moved: `how` is "step" (in the key), "semitone" or "octave". */
export function movePitch(p, how, by, fifths) {
  if (how === "octave") return { d: p.d + 7 * Math.sign(by), alter: p.alter };
  if (how === "semitone") return spellKey(fifths, midiKey(p.d, p.alter) + Math.sign(by), Math.sign(by));
  const d = p.d + Math.sign(by);
  return { d, alter: keyAlters(fifths)[mod7(d)] };
}

// ---- Transposing ------------------------------------------------------------------------------

/** The intervals the editor transposes by: how many letters, how many semitones. */
export const INTERVALS = [
  { name: "minor second", steps: 1, semitones: 1 },
  { name: "major second", steps: 1, semitones: 2 },
  { name: "minor third", steps: 2, semitones: 3 },
  { name: "major third", steps: 2, semitones: 4 },
  { name: "perfect fourth", steps: 3, semitones: 5 },
  { name: "augmented fourth", steps: 3, semitones: 6 },
  { name: "perfect fifth", steps: 4, semitones: 7 },
  { name: "minor sixth", steps: 5, semitones: 8 },
  { name: "major sixth", steps: 5, semitones: 9 },
  { name: "minor seventh", steps: 6, semitones: 10 },
  { name: "major seventh", steps: 6, semitones: 11 },
  { name: "octave", steps: 7, semitones: 12 },
];

const mod12 = (n) => ((n % 12) + 12) % 12;

/** A pitch moved by `steps` letters and `semitones`; respelled only past a double sharp or flat. */
export function transposePitch(p, steps, semitones) {
  const d = p.d + steps;
  const key = midiKey(p.d, p.alter) + semitones;
  const alter = key - midiKey(d, 0);
  if (alter >= -2 && alter <= 2) return { d, alter };
  return spellKey(0, key, Math.sign(semitones) || 1);
}

/** How far round the circle of fifths an interval moves a key: the nearest way. */
export function fifthsOf(steps, semitones) {
  for (const f of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
    if (mod7(f * 4) === mod7(steps) && mod12(f * 7) === mod12(semitones)) return f;
  }
  return 0;
}

/**
 * Transposes by `steps` letters and `semitones` (negative: down) — lane `s`'s
 * events `a`…`b`, or, with no `s`, the whole score with its keys and its
 * chord symbols. A key pushed past seven sharps or flats is read as its
 * enharmonic twin (D♯ major as E♭), and the notes are spelled to match it.
 */
export function transpose(score, { steps, semitones, s = null, a = 0, b = Infinity }) {
  if (s == null) refuseRawBars(score);
  else refuseRaw(score, s);
  if (s == null) {
    let f = fifthsOf(steps, semitones);
    const to = score.key + f;
    if (Math.abs(to) > 7) {
      // The twin twelve fifths round is one letter over: up a letter when it
      // takes sharps away, down one when it takes flats away.
      const twin = f - 12 * Math.sign(to);
      steps += Math.sign(to);
      f = twin;
    }
    const clamp = (k) => Math.max(-7, Math.min(7, k));
    score.key = clamp(score.key + f);
    for (const staff of score.staves) if (staff.key != null) staff.key = clamp(staff.key + f);
    for (const staff of score.staves) for (const m of staff.keys ?? []) m.key = clamp(m.key + f);
    for (const c of score.changes ?? []) if (c.key != null) c.key = clamp(c.key + f);
    for (const m of score.midKeys ?? []) m.key = clamp(m.key + f);
  }
  if (s != null) refuseDrums(score, s);
  // An ossia goes with the whole score.
  if (s == null) for (const staff of score.staves) for (const o of staff.ossias ?? []) for (const ev of o.events) if (!ev.rest) ev.pitches = ev.pitches.map((p) => transposePitch(p, steps, semitones));
  const lanes = (s == null ? score.staves.map((_, k) => k) : [s]).filter((lane) => !isDrums(score, lane));
  for (const lane of lanes) {
    const events = score.staves[lane].events;
    events.forEach((ev, i) => {
      if (s != null && (i < a || i > b)) return;
      if (!ev.rest) {
        const moved = ev.pitches.map((p) => transposePitch(p, steps, semitones));
        followHeads(ev, ev.pitches, moved);
        ev.pitches = moved;
      }
      for (const g of [...ev.graces, ...(ev.afterGraces ?? [])]) moveGraceTo(g, g.pitches.map((p) => transposePitch(p, steps, semitones)));
      if (s == null && ev.chord && ev.chord !== "N.C.") ev.chord = transposeChord(ev.chord, steps, semitones);
      if (s == null && ev.chordmode && ev.chordmode !== "r") ev.chordmode = transposeChordmode(ev.chordmode, steps, semitones);
    });
  }
}

// A chord symbol: a root, a quality, a sixth to a thirteenth (or 6/9), then
// any alterations and additions, bare or in brackets, and a bass. C, Am7,
// Cmaj7, C7b9, Cm7b5, C7#11, C(add9), Cm(maj7), C7(b9,#11), Csus4, C7sus4,
// Cdim7, Cø7, C6/9, C/E, Bb13/Ab. A plain word ("Do", "Bad") is not one.
const CHORD_STEP = String.raw`(?:sus[24]?|add\d{1,2}|maj\d{1,2}|omit\d|alt|[#♯b♭+-]\d{1,2})`;
const CHORD_BRACKETED = String.raw`\((?:${CHORD_STEP}|\d{1,2})(?:[,\s]+(?:${CHORD_STEP}|\d{1,2}))*\)`;
const CHORD_SYMBOL = new RegExp(
  String.raw`^[A-G][#b♯♭]?(?:maj|min|m|M|dim|aug|sus|add|°|ø|Δ|\+|-)?(?:6\/9|\d{1,2})?(?:${CHORD_STEP}|${CHORD_BRACKETED})*(?:\/[A-G][#b♯♭]?)?$`,
);

/** Whether `text` reads as a chord symbol (see CHORD_SYMBOL). */
export function isChordSymbol(text) {
  return CHORD_SYMBOL.test(String(text).trim());
}

/** A chord symbol's root and bass moved: "F#m7/C#" up a major second is "G#m7/D#"; "C7b9" keeps its "7b9". */
export function transposeChord(text, steps, semitones) {
  const letter = (name, sign) => {
    const p = transposePitch({ d: 7 + "CDEFGAB".indexOf(name), alter: { "#": 1, "♯": 1, b: -1, "♭": -1 }[sign] ?? 0 }, steps, semitones);
    return "CDEFGAB"[mod7(p.d)] + ({ 1: "#", 2: "##", "-1": "b", "-2": "bb" }[p.alter] ?? "");
  };
  return text.replace(/^([A-G])([#♯b♭]?)/, (_, name, sign) => letter(name, sign)).replace(/\/([A-G])([#♯b♭]?)/, (_, name, sign) => "/" + letter(name, sign));
}

/** The pitch of step `step` (0 = C … 6 = B) nearest `near`, as the key alters it. */
export function nearestPitch(step, near, fifths) {
  const base = near - mod7(near) + step;
  const d = [base - 7, base, base + 7].reduce((best, x) => (Math.abs(x - near) < Math.abs(best - near) ? x : best));
  return { d, alter: keyAlters(fifths)[mod7(d)] };
}

export const sortPitches = (pitches) => [...pitches].sort((a, b) => a.d - b.d || a.alter - b.alter);
export const reachable = (p) => p.d >= -7 && p.d <= 42 && midiKey(p.d, p.alter) >= 21 && midiKey(p.d, p.alter) <= 108;

/** Each event's start in ticks. */
export function starts(staff) {
  let t = 0;
  return staff.events.map((ev) => {
    const at = t;
    t += ticksOf(ev);
    return at;
  });
}

// ---- Edits on one event ---------------------------------------------------------

export function noteOf(score, s, i) {
  refuseRaw(score, s);
  const ev = score.staves[s]?.events[i];
  if (!ev) throw new Error(tr("no such note"));
  return ev;
}

/** The notes tied to event `i`, before and after it, with it: first and last index. */
export function tiedNotes(staff, i) {
  let a = i;
  let b = i;
  while (a > 0 && staff.events[a - 1].tie && !staff.events[a - 1].rest) a--;
  while (b < staff.events.length - 1 && staff.events[b].tie && !staff.events[b + 1].rest) b++;
  return [a, b];
}

/** Event `i` given `pitches`, and every note tied to it with it: a tie joins the same pitches. */
export function setPitches(score, s, i, pitches) {
  const staff = score.staves[s];
  const [a, b] = tiedNotes(staff, i);
  for (let k = a; k <= b; k++) staff.events[k].pitches = pitches.map((p) => ({ ...p }));
}

/** The pitch of the last note before event `i`, for a letter to land near. */
export function previousPitch(score, s, i) {
  const events = score.staves[s].events;
  for (let k = i - 1; k >= 0; k--) if (!events[k].rest) return events[k].pitches[0].d;
  // The staff's middle line.
  return clefMiddle(score.staves[upperOf(score, s)].clef);
}

/** Event `i` moved by step, semitone or octave — one head `head` of a chord, or all. */
export function move(score, s, i, how, by, head = -1) {
  refuseDrums(score, s);
  const ev = noteOf(score, s, i);
  if (ev.rest) throw new Error(tr("select a note"));
  const moved = ev.pitches.map((p, k) => (head < 0 || k === head ? movePitch(p, how, by, keyOf(score, s, starts(score.staves[s])[i])) : p));
  if (!moved.every(reachable)) throw new Error(tr("that is as far as it goes"));
  followHeads(ev, ev.pitches, moved);
  setPitches(score, s, i, sortPitches(moved));
}

/** Event `i` given step `step` (C = 0 … B = 6) near where it was; a rest becomes that note. `add` adds it above a chord. */
export function letter(score, s, i, step, add = false, head = -1) {
  refuseDrums(score, s);
  const ev = noteOf(score, s, i);
  if (ev.rest) {
    const p = nearestPitch(step, previousPitch(score, s, i), keyOf(score, s, starts(score.staves[s])[i]));
    Object.assign(ev, { rest: false, pitches: [p] });
    return;
  }
  if (add) {
    const top = Math.max(...ev.pitches.map((p) => p.d));
    let d = top - mod7(top) + step;
    if (d <= top) d += 7;
    const p = { d, alter: keyAlters(keyOf(score, s, starts(score.staves[s])[i]))[mod7(d)] };
    if (!reachable(p)) throw new Error(tr("that is as far as it goes"));
    if (!ev.pitches.some((q) => q.d === p.d)) setPitches(score, s, i, sortPitches([...ev.pitches, p]));
    return;
  }
  const k = head >= 0 && head < ev.pitches.length ? head : 0;
  const p = nearestPitch(step, ev.pitches[k].d, keyOf(score, s, starts(score.staves[s])[i]));
  const now = ev.pitches.map((q, j) => (j === k ? p : q));
  followHeads(ev, ev.pitches, now);
  setPitches(score, s, i, sortPitches(now));
}

/** A chord's fingerings follow its notes, moved from `was` to `now` head by head. */
export function followHeads(ev, was, now) {
  // A reminder accidental stays on its note (cis! moved to d is d!).
  for (const field of ["forced", "cautionary", "harmonics"]) {
    if (!ev[field]) continue;
    ev[field] = ev[field].map((d) => {
      const k = was.findIndex((p) => p.d === d);
      return k >= 0 && now[k] ? now[k].d : d;
    });
  }
  if (!ev.fingers) return;
  ev.fingers = ev.fingers.map((f) => {
    const k = f.head == null ? -1 : was.findIndex((p) => p.d === f.head);
    return k >= 0 && now[k] ? { ...f, head: now[k].d } : f;
  });
}

/** A grace note given the pitches `now` (head by head): its fingerings follow their notes. */
export function moveGraceTo(g, now) {
  if (g.fingers) g.fingers = g.fingers.map((f) => (f.head == null ? f : { ...f, head: now[g.pitches.findIndex((p) => p.d === f.head)]?.d ?? f.head }));
  g.pitches = now;
}

/** Whether lane `s` is a staff's second, third or fourth voice. */
export function isLower(score, s) {
  return (score.staves[s]?.voice ?? 1) >= 2;
}

/** The staff's first lane, for any of its lanes. */
export function upperOf(score, s) {
  let u = s;
  while (u > 0 && isLower(score, u)) u--;
  return u;
}

// A staff's key goes with the score's, moved as far as its own (a horn in
// E♭: `staff.key`), unless it changes key apart from the others: then
// `staff.keys` lists its own changes, { bar, pos, key, mode }, and the
// score's are not its (its first key: `staff.key`, its mode `staff.mode`).

/**
 * The changes of key staff `s` writes after its start, in order:
 * [{ bar, pos, key, mode }], `key` the staff's own fifths.
 */
export function keyChanges(score, s) {
  const staff = score.staves[upperOf(score, s)];
  if (staff?.keys) return [...staff.keys].sort((x, y) => x.bar - y.bar || x.pos - y.pos);
  const own = staff?.key == null ? 0 : staff.key - score.key;
  const clamp = (k) => Math.max(-7, Math.min(7, k + own));
  return [
    ...(score.changes ?? []).filter((c) => c.key != null).map((c) => ({ bar: c.bar, pos: 0, key: clamp(c.key), ...(c.mode ? { mode: c.mode } : {}) })),
    ...(score.midKeys ?? []).map((m) => ({ bar: m.bar, pos: m.pos, key: clamp(m.key), ...(m.mode ? { mode: m.mode } : {}) })),
  ].sort((x, y) => x.bar - y.bar || x.pos - y.pos);
}

/** Staff `s`'s key and mode in force at `pos` ticks into bar `b` (Infinity: at its end). */
export function staffKeyAt(score, s, b, pos = 0) {
  const staff = score.staves[upperOf(score, s)];
  let now = { key: staff?.key ?? score.key, mode: (staff?.keys ? staff.mode : null) ?? score.mode ?? "major" };
  for (const m of keyChanges(score, s)) if (m.bar < b || (m.bar === b && m.pos <= pos)) now = { key: m.key, mode: m.mode ?? "major" };
  return now;
}

/** The key lane `s` is written in at time `t`: the score's then, moved as far as the staff's own — or the staff's own. */
export function keyOf(score, s, t = 0) {
  const b = barAt(score, t);
  return staffKeyAt(score, s, b, t - barStart(score, b)).key;
}

/** Whether lane `s` is a drum staff's. */
export function isDrums(score, s) {
  return Boolean(score.staves[upperOf(score, s)]?.drums);
}

export function refuseDrums(score, s) {
  if (isDrums(score, s)) throw new Error(tr("A drum staff has drums, not pitches: the drum buttons write and change them"));
  if (isChords(score, s)) throw new Error(CHORD_LINE_NOTES());
  if (isFigures(score, s)) throw new Error(FIGURE_LINE_NOTES());
}

// ---- Lines of chord names ---------------------------------------------------------
//
// `\new ChordNames \chordmode { c2:m7 f:7 }`: a staff of its own (`staff.chords`)
// whose events are rests that last as long as a chord holds, each its symbol
// (`ev.chord`, "Cm7"), "N.C." (written `r`), or none (`s`). `ev.chordmode`
// keeps a chord as the source wrote it (`c:m7`), written back as it was
// until the chord is changed. The music's metre, pickup and repeats are the
// other staves': the line follows them.

export const CHORD_LINE_NOTES = () => tr("A line of chord names holds chord symbols, not notes: select a beat and type one (K)");

/** Whether lane `s` is a line of chord names. */
export function isChords(score, s) {
  return Boolean(score.staves[upperOf(score, s)]?.chords);
}

/** A \chordmode chord moved by `steps` letters and `semitones`: its root and its bass, the rest as written. */
export function transposeChordmode(written, steps, semitones) {
  const move = (letter, suffix) => {
    const alter = { is: 1, isis: 2, es: -1, s: -1, eses: -2, ses: -2 }[suffix] ?? 0;
    const p = transposePitch({ d: "cdefgab".indexOf(letter), alter }, steps, semitones);
    return spellPitch(mod7(p.d), p.alter);
  };
  return written.replace(/^([a-g])((?:is|es|s)*)/, (_, l, s) => move(l, s)).replace(/\/([a-g])((?:is|es|s)*)/, (_, l, s) => `/${move(l, s)}`);
}

// ---- A figured bass -------------------------------------------------------------------
//
// `\new FiguredBass \figuremode { <6 4>4 <7+> s2 }`: a line under the bass,
// a lane of its own (`staff.figures`) whose events are rests as long as a
// figure holds, each its figures as written between < > (`ev.figure`, "6 4").

export const FIGURE_LINE_NOTES = () => tr("A figured bass holds figures, not notes: select a beat and type them");

/** Whether lane `s` is a figured bass. */
export function isFigures(score, s) {
  return Boolean(score.staves[upperOf(score, s)]?.figures);
}

/** Whether lane `s` belongs to a staff kept as written. */
export function isRaw(score, s) {
  const staff = score.staves[upperOf(score, s)];
  return Boolean(staff?.raw != null || staff?.rawPart);
}

/** An edit on a staff kept as written: refused, said. */
export function refuseRaw(score, s) {
  if (isRaw(score, s)) throw new Error(RAW_REFUSAL());
}

/** An edit that would change every staff's bars, with a staff kept as written: refused, said. */
export function refuseRawBars(score) {
  if (score.staves.some((staff) => staff.raw != null || staff.rawPart)) throw new Error(RAW_BARS_REFUSAL());
}

const RAW_REFUSAL = () => tr("This staff is kept as LilyPond wrote it (a \\partCombine or \\autoChange the score editor cannot take apart: \\partCombineUp, voices inside a part, music beside it on its staff): edit its notes in the text below");
export const RAW_BARS_REFUSAL = () => tr("A staff is kept as LilyPond wrote it (a \\partCombine or \\autoChange the score editor cannot take apart: \\partCombineUp, voices inside a part, music beside it on its staff): put bars in or take them away in the text below");
