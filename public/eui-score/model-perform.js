// What is played into the score: recording, the piano roll, quantizing,
// swing written into the notes, silence kept.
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
    WHOLE, barAt, barStart, isDrums, keyOf, midiKey, pitchOfKey, sortPitches, starts, ticksOf, tiedNotes,
  },
  {
    barLength, barsOf, drumKey, drumPitch, newId, nextBarLine, rests,
  },
  {
    copy, laneOfVoice, staffLanes, staffNumber, toLilyPond, voiceOf,
  },
  {
    shortList,
  },
  {
    quantize,
  },
  {
    eventAt, isScaled, refuseScaled, write,
  },
  {
    addVoice, paste,
  },
  {
    clipText, drumByKey, insertBars, tupletAt,
  },
] = await Promise.all([
  import(`./words.js${V}`),
  /** @type {Promise<typeof import("./model-music.js")>} */ (import(`./model-music.js${V}`)),
  /** @type {Promise<typeof import("./model-score.js")>} */ (import(`./model-score.js${V}`)),
  /** @type {Promise<typeof import("./model-write.js")>} */ (import(`./model-write.js${V}`)),
  /** @type {Promise<typeof import("./model-read.js")>} */ (import(`./model-read.js${V}`)),
  /** @type {Promise<typeof import("./model-play.js")>} */ (import(`./model-play.js${V}`)),
  /** @type {Promise<typeof import("./model-layout.js")>} */ (import(`./model-layout.js${V}`)),
  /** @type {Promise<typeof import("./model-staves.js")>} */ (import(`./model-staves.js${V}`)),
  /** @type {Promise<typeof import("./model-edit.js")>} */ (import(`./model-edit.js${V}`)),
]);

// ---- Recording ------------------------------------------------------------------
//
// Keys played live, as { key, t0, t1 } in ticks, written into a lane: their
// starts and ends moved to the nearest step of the grid, keys sounding
// together as a chord, a note held on over the next one's start tied to it.

/**
 * The grids a recording is fitted to, in ticks: the finest step it keeps. A
 * triplet grid writes as triplets the beats where a note starts or stops
 * off the beat, the others as they are.
 */
export const RECORDING_GRIDS = {
  quarter: WHOLE / 4,
  eighth: WHOLE / 8,
  "eighth-triplet": WHOLE / 12,
  sixteenth: WHOLE / 16,
  "sixteenth-triplet": WHOLE / 24,
  "thirty-second": WHOLE / 32,
};

/** A triplet grid's beat (three of its steps), or 0 for a plain grid. */
function tripletBeat(grid) {
  return Math.round(WHOLE / grid) % 3 === 0 ? 3 * grid : 0;
}

/** How far past its end the music goes on while recording or looping: the bars played after the last one. */
export const RECORDING_MORE_BARS = 32;

/**
 * The score as it plays while recorded into or looped: RECORDING_MORE_BARS
 * more bars, so the music (and its metronome) goes on past the last note, an
 * empty score's too. A staff of its own, last, holds one short note at their
 * very end, which makes them last: its channel (the last of `channels`) is
 * the player's to mute.
 */
export function padded(score) {
  const out = structuredClone(score);
  const end = barsOf(out);
  insertBars(out, end, RECORDING_MORE_BARS);
  const total = barStart(out, end + RECORDING_MORE_BARS);
  out.staves.push({ name: "", short: "", instrument: "", clef: "treble", padding: true, events: rests(out, 0, total) });
  write(out, out.staves.length - 1, total - WHOLE / 16, WHOLE / 16, { rest: false, pitches: [{ d: 28, alter: 0 }] });
  return out;
}

/** The dynamic a key struck at `velocity` (1–127) reads as. */
export function dynamicOfVelocity(velocity) {
  if (velocity < 32) return "pp";
  if (velocity < 48) return "p";
  if (velocity < 64) return "mp";
  if (velocity < 80) return "mf";
  if (velocity < 100) return "f";
  return "ff";
}

/**
 * The keys played (`{ key, t0, t1, velocity? }`) written over lane `s` from
 * `from` to `to` (ticks, bar lines): what was there replaced, the rest of it
 * left as it was. Keys sounding together are a chord, a key held on into the
 * next is tied to it; on a drum staff each key is its General MIDI drum, and
 * keys no drum answers to are left out. With `dynamics`, the dynamic of how
 * hard the keys were struck is marked where it changes and holds for two
 * notes at least. Answers how many notes were written.
 */
export function writeRecording(score, s, from, to, played, grid, { dynamics = false } = {}) {
  refuseScaled(score, s);
  if (to <= from) return 0;
  const drums = isDrums(score, s);
  const notes = quantize(played, grid)
    .filter((n) => n.t1 > from && n.t0 < to && (!drums || drumByKey(n.key)))
    .map((n) => ({ ...n, t0: Math.max(from, n.t0), t1: Math.min(to, n.t1) }));
  write(score, s, from, to - from, { rest: true });
  // The beats written as triplets: those where something starts or stops off the beat.
  const beat = tripletBeat(grid);
  const triplets = new Set();
  if (beat) {
    for (const t of notes.flatMap((n) => [n.t0, n.t1])) if (t > from && t < to && (t - from) % beat) triplets.add(t - ((t - from) % beat));
  }
  const inTriplet = (t) => [...triplets].some((u) => t >= u && t < u + beat);
  const sounding = (a, b) => [...new Set(notes.filter((n) => n.t0 <= a && n.t1 >= b).map((n) => n.key))].sort((x, y) => x - y);
  const pitches = (keys, at) => sortPitches(keys.map((key) => (drums ? drumPitch(drumByKey(key)) : pitchOfKey(key, keyOf(score, s, at)))));
  // Where anything starts or stops, and the triplets' edges: between two of them, one chord.
  const edges = [...new Set([from, to, ...notes.flatMap((n) => [n.t0, n.t1]), ...[...triplets].flatMap((u) => [u, u + beat])])].sort((x, y) => x - y);
  const spans = [];
  for (let k = 0; k + 1 < edges.length; k++) {
    const [a, b] = [edges[k], edges[k + 1]];
    if (inTriplet(a)) continue;
    const keys = sounding(a, b);
    // Struck again here: a key starting at `a` is a new note, not the held one.
    const struck = notes.some((n) => n.t0 === a);
    const last = spans[spans.length - 1];
    if (last && last.b === a && !struck && last.keys.join() === keys.join()) last.b = b;
    else spans.push({ a, b, keys });
  }
  for (const span of spans) {
    if (span.keys.length) write(score, s, span.a, span.b - span.a, { rest: false, pitches: pitches(span.keys, span.a) });
  }
  for (const u of [...triplets].sort((x, y) => x - y)) {
    const i = tupletAt(score, s, u, beat, 3);
    for (let k = 0; k < 3; k++) {
      const keys = sounding(u + k * grid, u + (k + 1) * grid);
      if (keys.length) Object.assign(score.staves[s].events[i + k], { rest: false, pitches: pitches(keys, u) });
    }
  }
  const staff = score.staves[s];
  const at = starts(staff);
  const keysOf = (ev) => ev.pitches.map((p) => (p.drum ? drumKey(p.drum) : midiKey(p.d, p.alter)));
  // The ties last, as writing cuts any tie into what it writes: a key held
  // on from one note into the next, not struck again there, ties them.
  if (!drums) {
    for (let i = 0; i + 1 < staff.events.length; i++) {
      const [ev, next, t] = [staff.events[i], staff.events[i + 1], at[i + 1]];
      if (t <= from || t >= to || ev.rest || next.rest) continue;
      if (notes.some((n) => n.t0 < t && n.t1 > t && keysOf(ev).includes(n.key) && keysOf(next).includes(n.key))) ev.tie = true;
    }
  }
  if (dynamics) markDynamics(staff, at, notes);
  return notes.length;
}

/** The dynamics of how hard the keys were struck, where the level changes and holds for two notes (or starts). */
function markDynamics(staff, at, notes) {
  const times = [...new Set(notes.map((n) => n.t0))].sort((x, y) => x - y);
  const levels = times.map((t) => {
    const struck = notes.filter((n) => n.t0 === t);
    return dynamicOfVelocity(struck.reduce((sum, n) => sum + (n.velocity ?? 80), 0) / struck.length);
  });
  let current = null;
  levels.forEach((level, k) => {
    if (level === current) return;
    if (current !== null && levels[k + 1] !== level) return;
    const i = at.indexOf(times[k]);
    if (i < 0 || staff.events[i].rest) return;
    staff.events[i].dynamic = level;
    current = level;
  });
}

// ---- Notes moved on the piano roll --------------------------------------------

/**
 * Lane `s`'s note `i` (and the notes tied to it) moved `shift` ticks in time,
 * its head on MIDI key `key` (every head with null) moved `semitones`, and
 * lasting `length` ticks (null: as long as it did). What was under its new
 * place is written over, where it was is left as rests, ties across bar
 * lines follow. Answers the index of its first event.
 */
export function moveNote(score, s, i, { key = null, semitones = 0, shift = 0, length = null } = {}) {
  if (shift || length != null) refuseScaled(score, s);
  const staff = score.staves[s];
  const ev = staff?.events[i];
  if (!ev || ev.rest) throw new Error(tr("no note there"));
  const [a, b] = tiedNotes(staff, i);
  if (staff.events.slice(a, b + 1).some((x) => x.tuplet)) throw new Error(tr("a tuplet's notes cannot be moved yet"));
  const at = starts(staff);
  const t0 = at[a];
  const was = at[b] + ticksOf(staff.events[b]) - t0;
  const t = t0 + shift;
  const ticks = length ?? was;
  if (t < 0 || ticks <= 0) throw new Error(tr("that is as far as it goes"));
  const drums = isDrums(score, s);
  const fifths = keyOf(score, s, t);
  const keyOfPitch = (p) => (p.drum ? drumKey(p.drum) : midiKey(p.d, p.alter));
  const moved = ev.pitches.map((p) => {
    const k = keyOfPitch(p);
    if (!semitones || (key != null && k !== key)) return { ...p };
    if (k + semitones < 21 || k + semitones > 108) throw new Error(tr("that is as far as it goes"));
    if (!drums) return pitchOfKey(k + semitones, fifths);
    const name = drumByKey(k + semitones);
    if (!name) throw new Error(tr("no drum on that key"));
    return drumPitch(name);
  });
  // Two heads on one key are one.
  const pitches = sortPitches(moved.filter((p, n) => moved.findIndex((q) => keyOfPitch(q) === keyOfPitch(p)) === n));
  // A scaled note (\\scaleDurations) keeps its place and its length: its pitch only changes.
  if (isScaled(score, s)) {
    for (let k = a; k <= b; k++) staff.events[k].pitches = structuredClone(pitches);
    return a;
  }
  const { base, dots, tuplet, id, ...content } = structuredClone(ev);
  write(score, s, t0, was, { rest: true });
  write(score, s, t, ticks, { ...content, rest: false, pitches, tie: false });
  return eventAt(staff, t);
}

// A section is bars a…b of several lanes at once: what the MIDI view copies.
// Each part keeps its staff's place among the staves copied, counted from the
// first (`offset`), and its voice: pasted, it goes to that voice of the staff
// as far below — made when the staff has no such voice yet. A section of one
// lane goes to the lane it is pasted on, whichever voice that is.

/** Bars `a`…`b` of `lanes`, for a clipboard: `{ bars, parts: [{ offset, voice, pieces }] }`. */
export function copySection(score, lanes, a, b) {
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  if (!lanes.length) throw new Error(tr("choose a staff to copy"));
  const t0 = barStart(score, from);
  const t1 = barStart(score, to + 1);
  const first = Math.min(...lanes.map((s) => staffNumber(score, s)));
  const parts = [...lanes].sort((x, y) => x - y).map((s) => {
    const staff = score.staves[s];
    const at = starts(staff);
    const inside = staff.events.map((_, i) => i).filter((i) => at[i] >= t0 && at[i] < t1);
    return { offset: staffNumber(score, s) - first, voice: voiceOf(score, s), pieces: inside.length ? copy(score, s, inside[0], inside[inside.length - 1]) : [] };
  });
  return { bars: to - from + 1, parts };
}

/**
 * The events of `lanes` that start from `t0` to `t1` (ticks, both kept),
 * copied as a section that begins at `t0` rather than at a bar line (#1038):
 * each part `at` ticks after it, as far as its first note was. `bars` counts
 * the bars it touches.
 */
export function copySpan(score, lanes, t0, t1) {
  const [from, to] = [Math.min(t0, t1), Math.max(t0, t1)];
  if (!lanes.length) throw new Error(tr("choose a staff to copy"));
  const first = Math.min(...lanes.map((s) => staffNumber(score, s)));
  const parts = [...lanes].sort((x, y) => x - y).map((s) => {
    const staff = score.staves[s];
    const at = starts(staff);
    const inside = staff.events.map((_, i) => i).filter((i) => at[i] >= from && at[i] <= to);
    return {
      offset: staffNumber(score, s) - first,
      voice: voiceOf(score, s),
      at: inside.length ? at[inside[0]] - from : 0,
      pieces: inside.length ? copy(score, s, inside[0], inside[inside.length - 1]) : [],
    };
  });
  return { bars: barAt(score, to) - barAt(score, from) + 1, span: true, parts };
}

/** The lane part `part` of `section` goes to when pasted on lane `lane`: −1 when the score has no staff there, null when its voice is still to be made. */
function partLane(score, lane, section, part) {
  if (section.parts.length === 1) return lane;
  const staff = staffLanes(score)[staffNumber(score, lane) + part.offset];
  if (staff == null) return -1;
  const own = laneOfVoice(score, staff, part.voice ?? 1);
  return own >= 0 ? own : null;
}

/** The lanes a section pasted on lane `lane` went to, those it found. */
export function sectionLanes(score, lane, section) {
  return section.parts.map((part) => partLane(score, lane, section, part)).filter((s) => s != null && s >= 0);
}

/**
 * A section written over the bars from `bar` on, each part on its staff and
 * voice (see above): answers how many parts found no staff there.
 */
export function pasteSection(score, lane, bar, section) {
  return pasteSectionAt(score, lane, barStart(score, bar), section);
}

/** A section written from time `t` (ticks) on, each part `at` ticks after it (a copySpan's, #1038): answers how many parts found no staff. */
export function pasteSectionAt(score, lane, t, section) {
  refuseScaled(score, lane);
  let skipped = 0;
  for (const part of section.parts) {
    // Lanes after the staff move as voices are made: each part's place is found again
    // (the staff pasted on itself only grows after its own voices, `lane` stays).
    let s = partLane(score, lane, section, part);
    if (s === -1) {
      skipped++;
      continue;
    }
    if (s === null) {
      // A voice of rests the staff lacks is not made for nothing.
      if (part.pieces.every((p) => p.content.rest)) continue;
      s = addVoice(score, staffLanes(score)[staffNumber(score, lane) + part.offset], part.voice);
    }
    paste(score, s, t + (part.at ?? 0), part.pieces);
  }
  return skipped;
}

/** A section put in before bar `bar`, as new bars: answers how many parts found no lane. */
export function insertSection(score, lane, bar, section) {
  insertBars(score, bar, section.bars);
  return pasteSection(score, lane, bar, section);
}

/** A section as LilyPond, for another program: a staff per part. */
export function sectionText(section) {
  const staves = section.parts.map((part) => `\\new Staff { ${clipText(part.pieces)} }`);
  return staves.length === 1 ? staves[0] : `<< ${staves.join(" ")} >>`;
}

// ---- Quantizing what the score holds -----------------------------------------------------
//
// The score is notation: every note already sits on some grid. Quantizing
// moves notes that sit on a finer one (a recording fitted to thirty-seconds,
// swing written out as dotted rhythms) to a coarser grid: a note's start goes
// to the nearest step of the grid, counted from its bar line, or part of the
// way (`strength`, 0 to 1); its end with it (as long as it was), or to the
// grid too (`ends`). Notes landing together make a chord; a note reaching the
// next one's start is cut there. Their articulations, dynamics and words go
// with them. On a triplet grid, or over a tuplet, the notes are rewritten as
// a recording is: the pitches and the rhythm kept, not what is written on them.

/** The finest step a partial quantize lands on: a sixty-fourth. */
const FINE = WHOLE / 64;

/**
 * Lane `s`'s notes starting from `from` to `to` (ticks) quantized to `grid`
 * (ticks; RECORDING_GRIDS lists them). Answers how many notes moved.
 * @param {Record<string, any>} score
 * @param {number} s
 * @param {number} from
 * @param {number} to
 * @param {{ grid?: number, strength?: number, ends?: boolean }} [options]
 */
export function quantizeLane(score, s, from, to, { grid, strength = 1, ends = false } = {}) {
  refuseScaled(score, s);
  const staff = score.staves[s];
  if (!staff) throw new Error(tr("no such staff"));
  if (!(grid > 0)) throw new Error(tr("choose a grid"));
  const amount = Math.max(0, Math.min(1, Number(strength)));
  const at = starts(staff);
  const near = (t, step) => {
    const bar = barStart(score, barAt(score, t));
    return bar + Math.round((t - bar) / step) * step;
  };
  const triplet = Boolean(tripletBeat(grid));
  // Part of the way lands on a sixty-fourth; a triplet grid always all the way.
  const moved = (t) => (amount < 1 && !triplet ? near(t + (near(t, grid) - t) * amount, FINE) : near(t, grid));
  const inRange = (i) => at[i] >= from && at[i] < to;
  const tuplets = staff.events.some((ev, i) => inRange(i) && ev.tuplet);
  if (triplet || tuplets) {
    const played = notesOf(score, s, from, to);
    if (!played.length) return 0;
    const step = amount < 1 && !triplet ? FINE : grid;
    const notes = played.map((n) => {
      const t0 = moved(n.t0);
      return { ...n, t0, t1: Math.max(t0 + step, ends ? moved(n.t1) : t0 + (n.t1 - n.t0)) };
    });
    const end = Math.max(to, ...notes.map((n) => n.t1));
    writeRecording(score, s, from, nextBarLine(score, end - 1), notes, step);
    return new Set(played.filter((n, k) => n.t0 !== notes[k].t0 || n.t1 !== notes[k].t1).map((n) => n.t0)).size;
  }
  const items = [];
  for (let i = 0; i < staff.events.length; i++) {
    const ev = staff.events[i];
    if (ev.rest || !inRange(i)) continue;
    const [a, b] = tiedNotes(staff, i);
    if (a !== i) continue;
    const { base, dots, tuplet, id, tie, ...content } = structuredClone(ev);
    items.push({ t0: at[a], t1: at[b] + ticksOf(staff.events[b]), content });
  }
  if (!items.length) return 0;
  const end = Math.max(to, ...items.map((n) => n.t1));
  let count = 0;
  const placed = [];
  for (const n of items) {
    const t0 = Math.max(from, Math.min(end - FINE, moved(n.t0)));
    let t1 = ends ? moved(n.t1) : t0 + (n.t1 - n.t0);
    if (t1 <= t0) t1 = t0 + (ends ? grid : n.t1 - n.t0);
    if (t0 !== n.t0 || t1 !== n.t1) count++;
    const same = placed.find((p) => p.t0 === t0);
    if (same) {
      // Landing together: one chord.
      for (const p of n.content.pitches) if (!same.content.pitches.some((q) => q.d === p.d && q.alter === p.alter && q.drum === p.drum)) same.content.pitches.push(p);
      same.content.pitches = sortPitches(same.content.pitches);
      same.t1 = Math.max(same.t1, t1);
    } else placed.push({ t0, t1, content: n.content });
  }
  placed.sort((x, y) => x.t0 - y.t0);
  placed.forEach((n, k) => {
    // A note reaching the next one's start stops there.
    if (placed[k + 1]) n.t1 = Math.min(n.t1, placed[k + 1].t0);
  });
  write(score, s, from, end - from, { rest: true });
  for (const n of placed) write(score, s, n.t0, n.t1 - n.t0, { ...n.content, rest: false, tie: false });
  return count;
}

/** Lane `s`'s notes starting from `from` to `to`, as keys played: [{ key, t0, t1 }], a tied note once. */
function notesOf(score, s, from, to) {
  const staff = score.staves[s];
  const at = starts(staff);
  const out = [];
  staff.events.forEach((ev, i) => {
    if (ev.rest || at[i] < from || at[i] >= to) return;
    const [a, b] = tiedNotes(staff, i);
    if (a !== i) return;
    const t1 = at[b] + ticksOf(staff.events[b]);
    for (const p of ev.pitches) out.push({ key: p.drum ? drumKey(p.drum) : midiKey(p.d, p.alter), t0: at[i], t1 });
  });
  return out;
}

// ---- Swing, written into the notes ------------------------------------------------------

/**
 * Each pair of even eighths (`unit` 8) or sixteenths (16) on lane `s`, on
 * the beat, from `from` to `to`, written swung: "dotted" a dotted note and
 * the short one, "triplet" a triplet of the long and the short. Notes and
 * rests alike; a pair already uneven, or in a tuplet, is left. Answers how
 * many pairs.
 */
export function writeSwing(score, s, from, to, { unit = 8, feel = "triplet" } = {}) {
  refuseScaled(score, s);
  const staff = score.staves[s];
  if (!staff) throw new Error(tr("no such staff"));
  if (unit !== 8 && unit !== 16) throw new Error(tr("swing is of eighths or sixteenths"));
  const step = WHOLE / unit;
  const at = starts(staff);
  let count = 0;
  for (let i = 0; i + 1 < staff.events.length; i++) {
    const [a, b] = [staff.events[i], staff.events[i + 1]];
    const t = at[i];
    if (t < from || t >= to) continue;
    const bar = barAt(score, t);
    const into = t - barStart(score, bar);
    if (into % (2 * step) || into + 2 * step > barLength(score, bar)) continue;
    if ([a, b].some((ev) => ev.base !== unit || ev.dots || ev.tuplet || ev.graces?.length)) continue;
    if (feel === "dotted") {
      a.dots = 1;
      b.base = unit * 2;
    } else {
      const id = newId();
      a.base = unit / 2;
      a.tuplet = { id, n: 3, d: 2 };
      b.tuplet = { id, n: 3, d: 2 };
    }
    count++;
    i++;
  }
  return count;
}

// ---- Nothing is lost in silence (#1039) --------------------------------------------------
//
// The engraver says every sign it reads in a text (`reading`, wasm/src/reading.rs).
// Asked for the text as it was opened and for the text the model writes back
// from it, the difference is what the model does not keep: said before the
// first rewrite (`lost`), whatever the engraver learns after this model.

/**
 * What a sign's word is called when the page says the editor does not keep it.
 * @type {[RegExp, (m: RegExpExecArray) => string][]}
 */
const SIGN_NAMES = [
  [/^(?:grace[^:]*: )*script (\w+)/, (m) => `\\${m[1]}`],
  [/^(?:staff )?set (\S+)/, (m) => m[1]],
  [/^(?:grace[^:]*: )+/, () => tr("grace notes")],
  [/^words /, () => tr("words over or under a note")],
  [/^(?:lyric|verse)/, () => tr("words under the notes")],
  [/^pitches/, () => tr("notes")],
  [/^(?:voice|spacer)/, () => tr("voices as they are written")],
  [/^a whole bar's rest/, () => tr("a whole bar's rest")],
  [/^(?:Bar|repeat)/, () => tr("a bar line")],
  [/^group/, () => tr("a group of staves' name")],
  [/^span stem/, () => "\\crossStaff"],
  [/^follow/, () => "\\showStaffSwitch"],
  [/^arpeggio/, () => tr("an arpeggio's style")],
  [/^tremolo/, () => tr("a tremolo")],
  [/^pedal/, () => tr("a pedal")],
  [/^(?:tab|string)/, () => tr("a tablature's strings")],
  [/^(?:names|sound|tuning|transposition|placed|staff)/, () => tr("a staff's settings")],
  [/^(?:header|paper|spacing|part paper)/, () => tr("the page's settings")],
  [/^(?:clef|key|time|tempo|Tempo|ottava|under ottava|Mark|Break|Partial|Compress|Cadenza|Movement)/, () => tr("a clef, a key, a metre or a mark")],
];

/** A sign as it is compared: what the model writes another way without changing what is drawn is one sign. */
function signKey(word) {
  if (/^Bar \.\|:/.test(word) || word.startsWith("RepeatStart")) return "repeat start";
  if (/^Bar :\|\./.test(word) || word.startsWith("RepeatEnd")) return "repeat end";
  return word;
}

/** A staff's signs as they are compared: without its last bar line, which the model always writes as the final one. */
function comparedSigns(signs) {
  const list = signs.map(signKey);
  // (Grace notes are beamed as they come: a beam written by hand over them says nothing more.)
  for (let k = list.length - 1; k >= 0; k--) if (/^grace [^:]*: beam (on|off)$/.test(list[k])) list.splice(k, 1);
  const last = list.findLastIndex((w) => w.startsWith("Bar "));
  if (last >= 0) list.splice(last, 1);
  return list;
}

function signCounts(list) {
  const counts = new Map();
  for (const word of list) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

/**
 * The signs the engraver read in a text (`read`, its `reading`) and not in
 * the text written back from the model (`written`): `[{ where, sign, times
 * }]`, `where` "piece" or a staff's number from 1. Empty when nothing is lost.
 */
export function signsLost(read, written) {
  const gone = [];
  const compare = (a, b, where) => {
    const have = signCounts(b);
    for (const [sign, n] of signCounts(a)) if ((have.get(sign) ?? 0) < n) gone.push({ where, sign, times: n - (have.get(sign) ?? 0) });
  };
  // A staff alone is a group of one with no name: nothing drawn.
  const piece = (r) => (r.piece ?? []).filter((w) => !w.startsWith("group Group { kind: None"));
  // A line or a page broken is the piece's, whichever staff says it — and every staff may: counted once.
  const isBreak = (w) => w.startsWith("Break ");
  const breaks = (r) => {
    const most = new Map();
    for (const staff of r.staves ?? []) for (const [w, n] of signCounts(staff.signs.filter(isBreak))) most.set(w, Math.max(most.get(w) ?? 0, n));
    return [...most].flatMap(([w, n]) => Array(n).fill(w));
  };
  compare([...piece(read), ...breaks(read)], [...piece(written), ...breaks(written)], "piece");
  (read.staves ?? []).forEach((staff, k) => compare(comparedSigns(staff.signs.filter((w) => !isBreak(w))), comparedSigns((written.staves?.[k]?.signs ?? []).filter((w) => !isBreak(w))), k + 1));
  return gone;
}

/** What `signsLost` found, as the page names it: a few words each, the same thing said once. */
export function namesOfLost(gone) {
  const names = new Set();
  for (const { sign } of gone) {
    let name = sign.split(" ")[0];
    for (const [re, say] of SIGN_NAMES) {
      const m = re.exec(sign);
      if (m) {
        name = say(m);
        break;
      }
    }
    names.add(name);
  }
  return shortList([...names]);
}

/**
 * What the model does not keep of `source`, beside what `fromParsed` said:
 * the engraver's `reading` (a function of a text, answering JSON) of the
 * text and of the text written back, compared. `[name…]`, for `lost`.
 */
export function unkept(score, source, reading) {
  if (!score || !source || typeof reading !== "function") return [];
  let written;
  try {
    written = JSON.parse(reading(toLilyPond(score).source));
  } catch {
    return [tr("what the engraver does not read back from the score editor")];
  }
  try {
    return namesOfLost(signsLost(JSON.parse(reading(source)), written));
  } catch {
    return [];
  }
}
