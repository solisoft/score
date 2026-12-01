// The page: paper, staff size, breaks, headers and footers, margins and
// spacing, a part's own layout, chord diagrams.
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
    CHORD_LINE_NOTES, FIGURE_LINE_NOTES, WHOLE, barAt, barStart, isDrums, noteOf, pedalled, refuseDrums,
    refuseRaw, refuseRawBars, sortPitches, starts, ticksOf, tupletGroup, upperOf,
  },
  {
    INSTRUMENTS, barsOf, drumPitch, ensureLength, isBarLine, isBareRest, lengthOf, makeEvent, pieces, rests,
  },
  {
    MARKERS, MAX_SYSTEMS_PER_PAGE, PAGE_LINES, STAFF_SIZES, SYSTEM_SPACINGS, isPlain, markerAt, pageText,
    partLayoutKept, staffLanes, staffNumber,
  },
  {
    paperFrom, shiftMetaLanes,
  },
  {
    FRET_MARK, PAGE_FIELDS, tidyMarkers,
  },
  {
    partOfLane,
  },
] = await Promise.all([
  import(`./words.js${V}`),
  /** @type {Promise<typeof import("./model-music.js")>} */ (import(`./model-music.js${V}`)),
  /** @type {Promise<typeof import("./model-score.js")>} */ (import(`./model-score.js${V}`)),
  /** @type {Promise<typeof import("./model-write.js")>} */ (import(`./model-write.js${V}`)),
  /** @type {Promise<typeof import("./model-parts.js")>} */ (import(`./model-parts.js${V}`)),
  /** @type {Promise<typeof import("./model-read.js")>} */ (import(`./model-read.js${V}`)),
  /** @type {Promise<typeof import("./model-play.js")>} */ (import(`./model-play.js${V}`)),
]);

// What is counted in bars beside `score.changes`: the score's changes inside
// bars, and each staff's own — `{ bar, … }` each, moved with their bars.
export const SCORE_LISTS = ["midKeys", "midTempos", "midMarks"];

/** Whether lane `s` holds notes scaled by \\scaleDurations. */
export function isScaled(score, s) {
  return Boolean(score.staves[s]?.events.some((ev) => ev.scale));
}

export const SCALED_METRE = () => tr("A staff's notes are scaled (\\scaleDurations, a metre beside another): change the metre or the pickup in the text below");
const SCALED_REFUSAL = () => tr("The notes of this staff are scaled (\\scaleDurations, a metre beside another): change their lengths in the text below");

/** An edit that would change the lengths of notes in a scaled lane: refused, said. */
export function refuseScaled(score, s) {
  if (isScaled(score, s)) throw new Error(SCALED_REFUSAL());
}

/** The index of the event that starts at `t`, or −1. */
export function eventAt(staff, t) {
  return starts(staff).indexOf(t);
}

/** The first and last index of the tuplet event `index` is in. */
export function tupletBounds(staff, index) {
  const id = tupletGroup(staff.events[index]);
  if (id == null) return [index, index];
  let a = index;
  let b = index;
  while (a > 0 && tupletGroup(staff.events[a - 1]) === id) a--;
  while (b < staff.events.length - 1 && tupletGroup(staff.events[b + 1]) === id) b++;
  return [a, b];
}

/** Makes `t` an event boundary; the start of the tuplet it falls in when it falls in one. */
export function cut(score, staff, t) {
  const at = starts(staff);
  for (let i = 0; i < staff.events.length; i++) {
    const ev = staff.events[i];
    const end = at[i] + ticksOf(ev);
    if (t <= at[i] || t >= end) continue;
    if (ev.tuplet) return at[tupletBounds(staff, i)[0]];
    const first = pieces(score, ev, at[i], t - at[i], "head");
    const second = pieces(score, ev, t, end - t, "tail");
    staff.events.splice(i, 1, ...first, ...second);
    return t;
  }
  return t;
}

/**
 * Writes `content` (a note or rest, without its duration) over `ticks` from
 * `t` in staff `s`: what was there is replaced, the rest of a cut event kept
 * as a rest, a note longer than its bar tied across. Answers the index of
 * the first event written.
 */
export function write(score, s, t, ticks, content, { tidyUp = true } = {}) {
  const staff = score.staves[s];
  if (!staff) throw new Error(tr("no such staff"));
  refuseRaw(score, s);
  refuseScaled(score, s);
  if ((staff.chords || staff.figures) && content.rest === false) throw new Error(staff.chords ? CHORD_LINE_NOTES() : FIGURE_LINE_NOTES());
  if (!Number.isInteger(t) || t < 0 || !Number.isInteger(ticks) || ticks <= 0) throw new Error(tr("nothing to write there"));
  ensureLength(score, t + ticks);
  const from = cut(score, staff, t);
  cut(score, staff, t + ticks);
  // From the event at `from`, every event up to `t + ticks` — a tuplet in
  // the way is replaced whole, so the span may end past it.
  const at = starts(staff);
  const a = at.indexOf(from);
  let b = a;
  let to = from;
  while (b < staff.events.length && to < t + ticks) {
    to = at[b] + ticksOf(staff.events[b]);
    b++;
  }
  const note = makeEvent({ ...content, tuplet: null });
  const fill = [...rests(score, from, t - from), ...pieces(score, note, t, ticks, "whole"), ...rests(score, t + ticks, to - (t + ticks))];
  // The ottava lines, the stems and the beaming over what is written over: as they were before it and after it.
  const replaced = staff.events.slice(a, b);
  // A setting that holds on (\\override …) stays where the music goes on: on what is written first.
  const held = heldCommands(replaced);
  const then = Object.fromEntries(Object.keys(MARKERS).map((field) => [field, markerAt(staff, b - 1, field)]));
  const lastMarkers = Object.fromEntries(Object.keys(MARKERS).map((field) => [field, replaced.findLast((ev) => ev[field] != null)?.[field]]));
  staff.events.splice(a, b - a, ...fill);
  if (held.length) fill[0].before = [...held, ...(fill[0].before ?? [])];
  const next = staff.events[a + fill.length];
  for (const field of Object.keys(MARKERS)) {
    if (fill[0][field] == null && lastMarkers[field] != null) fill[0][field] = lastMarkers[field];
    if (next && next[field] == null && markerAt(staff, a + fill.length - 1, field) !== then[field]) next[field] = then[field];
    tidyMarkers(staff, field);
  }
  // A note cut before `from` was tied to its tail, which is gone now.
  const before = staff.events[a - 1];
  const after = staff.events[a];
  if (before?.tie && !sameNote(before, after)) before.tie = false;
  if (tidyUp) tidy(score, staff);
  return eventAt(staff, t);
}

export const sameNote = (a, b) => Boolean(a && b && !a.rest && !b.rest && a.pitches.length === b.pitches.length && a.pitches.every((p, k) => p.d === b.pitches[k].d && p.alter === b.pitches[k].alter));

/** Rests side by side in a bar, with nothing on them, written as few as can be. */
export function tidy(score, staff) {
  const at = starts(staff);
  const out = [];
  let run = null;
  const flush = () => {
    if (!run) return;
    out.push(...rests(score, run.start, run.ticks, run.spacer));
    run = null;
  };
  staff.events.forEach((ev, i) => {
    const plain = isBareRest(ev);
    // Spacers run with spacers, drawn rests with drawn rests.
    const sameBar = run && barAt(score, at[i]) === barAt(score, run.start) && run.spacer === Boolean(ev.spacer);
    if (plain && sameBar) {
      run.ticks += ticksOf(ev);
      run.events.push(ev);
      return;
    }
    flush();
    if (plain) run = { start: at[i], ticks: ticksOf(ev), events: [ev], spacer: Boolean(ev.spacer) };
    else out.push(ev);
  });
  flush();
  staff.events = out;
}

// ---- Grace notes, arpeggios, glissandi, tremolos ---------------------------------

/** The note `i`, refused when it is a rest or on a drum staff. */
export function pitchedNote(score, s, i) {
  refuseDrums(score, s);
  const ev = noteOf(score, s, i);
  if (ev.rest) throw new Error(tr("select a note"));
  return ev;
}

/** A new time signature for the whole piece's first metre. */
export function setTime(score, num, den) {
  setTimeAt(score, 0, num, den);
}

/**
 * Metre `num`/`den` from bar `b` on, up to the next change of metre: the
 * music there is laid out again in bars of the new metre, ties across the
 * new bar lines. What else is counted in bars (repeats, the other changes,
 * clefs) keeps its place in time, and must fall on a bar line still.
 */
export function setTimeAt(score, b, num, den) {
  // Worked on a copy: a refusal halfway leaves the score as it was.
  const work = structuredClone(score);
  retime(work, b, num, den);
  Object.assign(score, work);
}

function retime(score, b, num, den) {
  refuseRawBars(score);
  if (score.staves.some((_, s) => isScaled(score, s))) throw new Error(SCALED_METRE());
  const bars = barsOf(score);
  if (b < 0 || b >= bars) throw new Error(tr("no such bar"));
  if (![1, 2, 4, 8, 16].includes(den) || !Number.isInteger(num) || num < 1 || num > 32) throw new Error(tr("no such metre"));
  const len = (WHOLE * num) / den;
  if (score.staves.some((staff) => staff.times?.length)) throw new Error(tr("a staff changes metre on its own: change its metres in the text"));
  if (score.staves.some((staff) => (staff.ossias ?? []).some((o) => o.bar + o.bars > b))) throw new Error(tr("an ossia stands over those bars: change the metre in the text"));
  // A bar of its own length counts as itself, whatever the metre: those after it are not laid out again.
  if ((score.changes ?? []).some((c) => c.len && c.bar >= b)) throw new Error(tr("a cadenza or a bar cut short comes later: the metre changes from the bar after it"));
  const old = { time: score.time, changes: structuredClone(score.changes ?? []), pickup: score.pickup };
  // A pickup stays as long as it is, before the full bars of the first metre.
  const pickup = score.pickup > 0 ? score.pickup : 0;
  if (b === 0 && pickup >= len) throw new Error(tr("the pickup is not shorter than a bar of {metre}: change it first", { metre: `${num}/${den}` }));
  const from = barStart(old, b);
  const next = old.changes.find((c) => c.bar > b && c.time);
  const total = lengthOf(score.staves[0]);
  const to = next ? barStart(old, next.bar) : total;
  // What is laid out in full bars: after the pickup, when the first metre changes.
  const inBars = to - from - (b === 0 ? pickup : 0);
  if (next && inBars % len !== 0) throw new Error(tr("the bars up to the next change of metre would not make whole bars of {metre}", { metre: `${num}/${den}` }));
  const grown = (next ? inBars : Math.ceil(inBars / len) * len) - inBars;
  for (const staff of score.staves) {
    const at = starts(staff);
    if (staff.events.some((ev, k) => ev.tuplet && at[k] >= from && at[k] < to)) throw new Error(tr("move or remove the tuplets in those bars before changing the metre"));
  }
  // Everything counted in bars, as times.
  const tick = (bar) => barStart(old, bar);
  const marks = old.changes.filter((c) => c.bar !== b).map((c) => ({ ...c, at: tick(c.bar) }));
  // A metre set from the menu is a plain one: an added-up one's parts go.
  const { parts: _parts, ...own } = old.changes.find((c) => c.bar === b) ?? {};
  marks.push({ ...own, bar: b, at: from, time: [num, den] });
  marks.sort((x, y) => x.at - y.at);
  const repeats = (score.repeats ?? []).map((r) => ({ from: tick(r.from), to: tick(r.to + 1), ends: r.endings.map((_, k) => tick(r.to + 1 + r.endings.slice(0, k + 1).reduce((x, y) => x + y, 0))), times: r.times }));
  const clefs = score.staves.map((staff) => (staff.clefs ?? []).map((c) => ({ ...c, at: tick(c.bar) })));
  // The changes inside bars keep their time: they may fall anywhere.
  const midClefs = score.staves.map((staff) => (staff.midClefs ?? []).map((c) => ({ ...c, at: tick(c.bar) + c.pos })));
  const ownKeys = score.staves.map((staff) => staff.keys?.map((m) => ({ ...m, at: tick(m.bar) + m.pos })));
  const mids = Object.fromEntries(SCORE_LISTS.map((name) => [name, (score[name] ?? []).map((m) => ({ ...m, at: tick(m.bar) + m.pos }))]));
  // The new bars: each mark's bar counted in the new metres.
  // The bars laid out again stay where they were; what is after them moves by what they grew.
  const shift = (t) => (t > from && t >= to ? t + grown : t);
  // After a pickup, the full bars are counted from bar 1, where it ends.
  let seg = { bar: pickup ? 1 : 0, at: pickup, len: b === 0 ? len : (WHOLE * score.time[0]) / score.time[1] };
  const changes = [];
  for (const m of marks) {
    const at = shift(m.at);
    const rel = (at - seg.at) / seg.len;
    if (at > 0 && !Number.isInteger(rel)) throw new Error(tr("the changes of key, tempo or clef there would fall inside bars: move them first"));
    const bar = at === 0 ? 0 : seg.bar + rel;
    const { at: _, ...change } = m;
    change.bar = bar;
    if (bar === 0) {
      score.time = change.time ?? score.time;
    } else {
      // A metre that is the one in force already is no change.
      if (change.time && change.time[0] === (seg.time ?? score.time)[0] && change.time[1] === (seg.time ?? score.time)[1] && String(change.parts ?? []) === String(seg.parts ?? [])) delete change.time;
      if (!change.time) delete change.parts;
      if (Object.keys(change).length > 1) changes.push(change);
    }
    if (m.time) seg = bar === 0 && pickup ? { bar: 1, at: pickup, len: (WHOLE * m.time[0]) / m.time[1], time: m.time, parts: m.parts } : { bar, at, len: (WHOLE * m.time[0]) / m.time[1], time: m.time, parts: m.parts };
    // A bar of its own length before the bars laid out again: the metre goes on after it.
    if (m.len) seg = { ...seg, bar: bar + 1, at: at + m.len };
  }
  if (b === 0) {
    score.time = [num, den];
    for (const s2 of staffLanes(score)) delete score.staves[s2].time;
  }
  score.changes = changes;
  const barOf = (t) => {
    const at = shift(t);
    if (!isBarLine(score, at)) throw new Error(tr("the repeats would fall inside bars: remove them before changing the metre"));
    return barAt(score, at);
  };
  const moved = repeats.map((r) => {
    const f = barOf(r.from);
    const t = barOf(r.to) - 1;
    let last = t + 1;
    const endings = r.ends.map((e) => {
      const end = barOf(e);
      const n = end - last;
      last = end;
      return n;
    });
    return { from: f, to: t, endings, ...(r.times ? { times: r.times } : {}) };
  });
  clefs.forEach((list, k) => {
    if (!list.length) return;
    score.staves[k].clefs = list.map((c) => {
      const at = shift(c.at);
      if (!isBarLine(score, at)) throw new Error(tr("the changes of key, tempo or clef there would fall inside bars: move them first"));
      return { bar: barAt(score, at), clef: c.clef };
    });
  });
  const placed = (m) => {
    const at = shift(m.at);
    const bar = barAt(score, at);
    const { at: _, ...rest } = m;
    return { ...rest, bar, pos: at - barStart(score, bar) };
  };
  midClefs.forEach((list, k) => {
    if (list.length) score.staves[k].midClefs = list.map(placed);
  });
  ownKeys.forEach((list, k) => {
    if (list) score.staves[k].keys = list.map(placed);
  });
  for (const name of SCORE_LISTS) if (mids[name].length) score[name] = mids[name].map(placed);
  // The music of those bars, laid out again.
  for (const [k, staff] of score.staves.entries()) {
    const at = starts(staff);
    const before = staff.events.filter((_, i) => at[i] < from);
    const inside = staff.events.map((ev, i) => ({ ev, t: at[i] })).filter(({ t }) => t >= from && t < to);
    const after = staff.events.filter((_, i) => at[i] >= to);
    staff.events = [...before, ...rests(score, from, to - from + grown), ...after];
    for (const { ev, t } of inside) {
      if (ev.rest && !ev.dynamic && !ev.texts.length && !ev.chord && !ev.hairpin && !ev.hairpinEnd && !pedalled(ev) && !ev.before?.length) continue;
      const { id, base, dots, ...content } = ev;
      write(score, k, t, ticksOf(ev), content);
    }
  }
  ensureLength(score, Math.max(...score.staves.map(lengthOf)));
  score.repeats = moved;
}

/**
 * What a word the engraver drew on event `ev` is to the editor (#434), from
 * the view's `words` entry: "lyric", "fret" (a chord diagram), "chord" (its
 * chord symbol), "expression" (in italics) or "text" (staff text); null for
 * a sign drawn as words.
 */
export function wordKind(word, ev) {
  if (word.kind === "lyric") return "lyric";
  const text = word.words?.text ?? "";
  if (text.startsWith(FRET_MARK)) return "fret";
  // A sign drawn as words (a pedal's "Ped."), or nothing to type: not a word the editor opens.
  if (!text.trim()) return null;
  if (ev?.chord && text === ev.chord) return "chord";
  return word.words?.italic ? "expression" : "text";
}

/** A shape typed as "x32010", "x;3;2;0;1;0" or "x 3 2 0 1 0", low E first: its spec. */
export function fretSpec(text) {
  // A barre after a bar: "x;3;2;o;1;o;|6-1-1", or as fretText writes it, "133211 | barre 6-1-1".
  const [shapePart, barrePart] = String(text ?? "").split("|");
  const barre = /^\s*(?:barre\s*)?([1-6])-([1-6])-(\d{1,2})\s*$/i.exec(barrePart ?? "");
  if (barrePart != null && !barre) throw new Error(tr("“{text}” is not a barre: from string, to string, fret, as 6-1-1", { text: barrePart.trim() }));
  if (barre) return `${fretSpec(shapePart)}|${barre[1]}-${barre[2]}-${barre[3]}`;
  const typed = String(text ?? "").trim().toLowerCase();
  const items = /^[xo0-9]{6}$/.test(typed) ? [...typed] : typed.split(/[;\s,]+/).filter(Boolean);
  const ok = items.length === 6 && items.every((f) => /^(x|o|\d{1,2})$/.test(f) && (!/^\d+$/.test(f) || Number(f) <= 24));
  if (!ok) throw new Error(tr("“{text}” is not a guitar chord: six strings from the low E, x not played, 0 open, as x32010 for C", { text: String(text ?? "").trim() }));
  return items.map((f) => (f === "0" ? "o" : f)).join(";") + ";";
}

/** A spec as people type it: "x32010" when every fret is one digit. */
export function fretText(spec) {
  const [frets, barre] = String(spec ?? "").split("|");
  const items = frets.split(";").filter(Boolean).map((f) => (f === "o" ? "0" : f));
  const typed = items.every((f) => f.length === 1) ? items.join("") : items.join(" ");
  return barre ? `${typed} | barre ${barre}` : typed;
}

/** A chord diagram over note `i` (a shape, see fretSpec); empty takes it away. */
export function setFretDiagram(score, s, i, text) {
  const ev = pitchedNote(score, s, i);
  if (!String(text ?? "").trim()) {
    delete ev.fret;
    delete ev.fretBelow;
    return;
  }
  ev.fret = fretSpec(text);
}

/** A line of chord names over the staff of lane `s`, empty: answers its lane. */
export function addChordStaff(score, s = 0) {
  const u = upperOf(score, s);
  if (!score.staves[u]) throw new Error(tr("no such staff"));
  if (score.staves[u].chords) throw new Error(tr("this is a line of chord names already"));
  const n = staffNumber(score, u);
  score.staves.splice(u, 0, { name: "", short: "", instrument: "", clef: "treble", chords: true, events: rests(score, 0, lengthOf(score.staves[u])) });
  score.groups = (score.groups ?? []).map((g) => ({ ...g, first: g.first >= n ? g.first + 1 : g.first, last: g.last >= n ? g.last + 1 : g.last }));
  shiftMetaLanes(score.meta, u, 1);
  return u;
}

/** Lane `s`'s event `i` struck on drum `name` — instead of what it was, or `add`ed to it. */
export function drumHit(score, s, i, name, add = false) {
  if (!isDrums(score, s)) throw new Error(tr("Drums go on a drum staff: add one with + Staff, Drum kit"));
  const ev = noteOf(score, s, i);
  const p = drumPitch(name);
  if (ev.rest || !add) {
    Object.assign(ev, { rest: false, pitches: [p] });
    return;
  }
  if (!ev.pitches.some((q) => q.drum === name)) ev.pitches = sortPitches([...ev.pitches, p]);
}

/** The General MIDI programs by LilyPond's names, in program order: what midiInstrument may say. */
export const PROGRAMS = [
  "acoustic grand", "bright acoustic", "electric grand", "honky-tonk", "electric piano 1",
  "electric piano 2", "harpsichord", "clav", "celesta", "glockenspiel", "music box", "vibraphone",
  "marimba", "xylophone", "tubular bells", "dulcimer", "drawbar organ", "percussive organ", "rock organ",
  "church organ", "reed organ", "accordion", "harmonica", "concertina", "acoustic guitar (nylon)",
  "acoustic guitar (steel)", "electric guitar (jazz)", "electric guitar (clean)",
  "electric guitar (muted)", "overdriven guitar", "distorted guitar", "guitar harmonics",
  "acoustic bass", "electric bass (finger)", "electric bass (pick)", "fretless bass", "slap bass 1",
  "slap bass 2", "synth bass 1", "synth bass 2", "violin", "viola", "cello", "contrabass",
  "tremolo strings", "pizzicato strings", "orchestral harp", "timpani", "string ensemble 1",
  "string ensemble 2", "synthstrings 1", "synthstrings 2", "choir aahs", "voice oohs", "synth voice",
  "orchestra hit", "trumpet", "trombone", "tuba", "muted trumpet", "french horn", "brass section",
  "synthbrass 1", "synthbrass 2", "soprano sax", "alto sax", "tenor sax", "baritone sax", "oboe",
  "english horn", "bassoon", "clarinet", "piccolo", "flute", "recorder", "pan flute", "blown bottle",
  "shakuhachi", "whistle", "ocarina", "lead 1 (square)", "lead 2 (sawtooth)", "lead 3 (calliope)",
  "lead 4 (chiff)", "lead 5 (charang)", "lead 6 (voice)", "lead 7 (fifths)", "lead 8 (bass+lead)",
  "pad 1 (new age)", "pad 2 (warm)", "pad 3 (polysynth)", "pad 4 (choir)", "pad 5 (bowed)",
  "pad 6 (metallic)", "pad 7 (halo)", "pad 8 (sweep)", "fx 1 (rain)", "fx 2 (soundtrack)",
  "fx 3 (crystal)", "fx 4 (atmosphere)", "fx 5 (brightness)", "fx 6 (goblins)", "fx 7 (echoes)",
  "fx 8 (sci-fi)", "sitar", "banjo", "shamisen", "koto", "kalimba", "bagpipe", "fiddle", "shanai",
  "tinkle bell", "agogo", "steel drums", "woodblock", "taiko drum", "melodic tom", "synth drum",
  "reverse cymbal", "guitar fret noise", "breath noise", "seashore", "bird tweet", "telephone ring",
  "helicopter", "applause", "gunshot",
];

/** A sound's General MIDI program; the piano for a name it does not know, as eui-score plays it. */
export function programOf(sound) {
  return Math.max(0, PROGRAMS.indexOf(sound || "acoustic grand"));
}

/**
 * Lane `s` made instrument `k` of INSTRUMENTS: its sound, its clef (unless
 * the instrument keeps the staff's), and its names — unless the person named
 * the staff themselves, which an instrument's name never replaces.
 */
export function setInstrument(score, s, k) {
  const it = INSTRUMENTS[k];
  if (!it) throw new Error(tr("no such instrument"));
  const staff = score.staves[upperOf(score, s)];
  if (Boolean(it.drums) !== Boolean(staff.drums)) {
    throw new Error(it.drums ? tr("A staff of notes does not become a drum kit: add a drum staff with + Staff") : tr("A drum staff stays a drum staff: add a staff for this instrument with + Staff"));
  }
  if (!staff.name || INSTRUMENTS.some((x) => x.name === staff.name)) {
    staff.name = it.name;
    staff.short = it.short;
  }
  staff.instrument = it.sound;
  if (it.clef) staff.clef = it.clef;
}

// ---- The page: paper, staff size, line and page breaks --------------------------------------
//
// What \\paper and #(set-global-staff-size …) say, kept as read and written
// back: `score.paper` {size, staffSize, left, right, top, bottom, indent} (mm,
// points), each null for LilyPond's default, and `evenPages`: true to spread
// the lines evenly over the pages, false to fill each in turn, null for the
// default (filled); `score.breaks` bar → "line" or
// "page", the break after that bar.

export const PAPER_SIZES = ["a4", "letter", "a3", "a5", "legal", "tabloid"];

/** At most `count` systems on a page of the PDF; null, "" or 0 for as many as fit. */
export function setSystemsPerPage(score, count) {
  const n = count == null || count === "" ? 0 : Number(count);
  if (!Number.isInteger(n) || n < 0 || n > MAX_SYSTEMS_PER_PAGE) throw new Error(tr("systems a page: 1 to {most}, or as many as fit", { most: MAX_SYSTEMS_PER_PAGE }));
  score.paper = { ...(score.paper ?? paperFrom(null)), systemsPerPage: n || null };
}

/**
 * A header or footer (`which`: oddHeader, evenHeader, oddFooter, evenFooter)
 * from what the page settings say: "left | centre | right", "left | right",
 * or one item, centred; {title}, {composer}, {page}… filled in. Empty: none
 * (an even page then takes the odd page's). A text starting \\markup is kept
 * as it is written.
 */
export function setPageLine(score, which, text) {
  if (!PAGE_LINES.some(([key]) => key === which)) throw new Error(tr("no such header or footer: {which}", { which }));
  const said = String(text ?? "").trim();
  if (said.length > 300) throw new Error(tr("a header or a footer is at most 300 characters"));
  let line = null;
  if (said.startsWith("\\markup")) line = { raw: said };
  else if (said) {
    const cells = said.split("|").map((cell) => cell.trim());
    if (cells.length > 3) throw new Error(tr("a header or a footer has three places at most: left | centre | right"));
    for (const cell of cells) {
      for (const [, name] of cell.matchAll(/\{([^{}]*)\}/g)) {
        if (!PAGE_FIELDS.includes(name)) throw new Error(tr("{field} is not a field a page prints: {fields}", { field: `{${name}}`, fields: PAGE_FIELDS.map((f) => `{${f}}`).join(", ") }));
      }
    }
    line = { cells };
  }
  const marks = { ...(score.paper?.marks ?? {}) };
  if (line) marks[which] = line;
  else delete marks[which];
  score.paper = { ...(score.paper ?? paperFrom(null)), marks: Object.keys(marks).length ? marks : null };
}

/** A line as the page settings show it: "left | centre | right", one item alone, or its \\markup. */
export function pageLineText(line) {
  if (!line) return "";
  if (line.raw) return line.raw;
  return line.cells.length === 1 ? line.cells[0] : line.cells.join(" | ");
}

/** The paper (A4 by default, "letter", "a3landscape"…) and the staff size, in points (20 by default). */
export function setPaper(score, { size, staffSize }) {
  const name = String(size ?? "a4").toLowerCase();
  if (!PAPER_SIZES.includes(name.replace(/landscape$/, ""))) throw new Error(tr("no such paper: {size}", { size }));
  const pt = staffSize == null || staffSize === "" ? 20 : Number(staffSize);
  if (!(pt >= STAFF_SIZES[0] && pt <= STAFF_SIZES[1])) throw new Error(tr("a staff size is 11 to 26 points"));
  score.paper = { ...(score.paper ?? paperFrom(null)), size: name === "a4" ? null : name, staffSize: pt === 20 ? null : pt };
}

// ---- Margins and spacing (#1025) ------------------------------------------------------------
//
// File ▸ Score properties ▸ Margins and spacing: the page's four margins and
// the first system's indent (millimetres, `score.paper`: written left-margin
// = 12\mm …), and three spaces, in staff spaces — between systems and from
// the titles to the music (\paper's system-system-spacing.basic-distance and
// markup-system-spacing.basic-distance, kept in `score.paper.more`), between
// the staves of a system (a \layout block of its own in `score.layout`,
// VerticalAxisGroup.staff-staff-spacing, which a staff group's own spacing
// gives way to). Each null for the engraver's default.

/** The fields, in the dialog's order: [field, unit, least, most, the engraver's default]. */
export const PAGE_SPACING = [
  ["top", "mm", 0, 60, 5],
  ["bottom", "mm", 0, 60, 12],
  ["left", "mm", 0, 60, 10],
  ["right", "mm", 0, 60, 10],
  ["indent", "mm", 0, 80, 15],
  ["systems", "space", SYSTEM_SPACINGS[0], SYSTEM_SPACINGS[1], 10],
  ["staves", "space", 4, 40, 9],
  ["title", "space", 0, 40, 5],
];
/** The paper's width and height, in millimetres, portrait. */
const PAPER_MM = { a4: [210, 297], letter: [215.9, 279.4], a3: [297, 420], a5: [148, 210], legal: [215.9, 355.6], tabloid: [279.4, 431.8] };
/** What the margins leave the music at least, across and down the page, in millimetres. */
const MUSIC_ROOM = [80, 100];
/** The \\paper settings the spaces between systems and from the titles are, by field. */
const PAPER_SPACINGS = { systems: "system-system-spacing", title: "markup-system-spacing" };
/** The \\layout block the space between the staves of a system is written in, and how it reads back. */
const staffSpacingBlock = (n) => `\\layout { \\context { \\Staff \\override VerticalAxisGroup.staff-staff-spacing = #'((basic-distance . ${n}) (minimum-distance . ${Math.min(n, 8)}) (padding . 1) (stretchability . 5)) } }`;
const STAFF_SPACING_RE = /^\\layout \{ \\context \{ \\Staff \\override VerticalAxisGroup\.staff-staff-spacing = #'\(\(basic-distance \. (\d+(?:\.\d+)?)\) \(minimum-distance \. \d+(?:\.\d+)?\) \(padding \. 1\) \(stretchability \. 5\)\) \} \}$/;

/** The basic distance \\paper's `name` sets in `more` (its key alone, or its whole alist): the last said, or null. */
function paperSpacing(more, name) {
  let found = null;
  for (const said of more ?? []) {
    const key = new RegExp(`^${name}\\.basic-distance\\s*=\\s*#?(-?\\d+(?:\\.\\d+)?)$`).exec(said);
    const alist = new RegExp(`^${name}\\s*=\\s*#'\\(.*\\(basic-distance\\s*\\.\\s*(-?\\d+(?:\\.\\d+)?)\\)`).exec(said);
    if (key || alist) found = Number((key ?? alist)[1]);
  }
  return found;
}

/** The page's margins and spacing: {top, bottom, left, right, indent (mm), systems, staves, title (staff spaces)}, null where the default holds. */
export function pageSpacing(score) {
  const p = score.paper ?? {};
  const staves = (score.layout ?? []).map((block) => STAFF_SPACING_RE.exec(block)).filter(Boolean).at(-1);
  return {
    top: p.top ?? null, bottom: p.bottom ?? null, left: p.left ?? null, right: p.right ?? null, indent: p.indent ?? null,
    systems: paperSpacing(p.more, PAPER_SPACINGS.systems),
    staves: staves ? Number(staves[1]) : null,
    title: paperSpacing(p.more, PAPER_SPACINGS.title),
  };
}

/** What a field is called, in a refusal. */
function spacingName(field) {
  return {
    top: tr("The top margin"), bottom: tr("The bottom margin"), left: tr("The left margin"), right: tr("The right margin"),
    indent: tr("The first system's indent"), systems: tr("The space between systems"),
    staves: tr("The space between the staves of a system"), title: tr("The space between the title and the music"),
  }[field];
}

/** A field's value from what the dialog says: a number in its range (a comma for the decimal point too), or null — empty — for the default. */
/** @param {any[]} spec a row of PAGE_SPACING */
function spacingValue([field, unit, least, most], value) {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(String(value).trim().replace(",", "."));
  const vars = { what: spacingName(field), least, most };
  if (!Number.isFinite(n)) throw new Error(unit === "mm" ? tr("{what}: a number of millimetres, or empty for the default", vars) : tr("{what}: a number of staff spaces, or empty for the default", vars));
  if (n < least || n > most) throw new Error(unit === "mm" ? tr("{what} is {least} to {most} mm", vars) : tr("{what} is {least} to {most} staff spaces", vars));
  return Math.round(n * 10) / 10;
}

/**
 * The page's margins and spacing set from `values` (fields of PAGE_SPACING;
 * each a number, a text the dialog holds, or null or "" for the default); a
 * field left out stays as it is. All are checked before any is set: a value
 * out of its range, or margins that leave the music too little of the page,
 * are refused, and nothing changes.
 */
export function setPageSpacing(score, values) {
  const next = pageSpacing(score);
  for (const spec of PAGE_SPACING) if (spec[0] in (values ?? {})) next[spec[0]] = spacingValue(spec, values[spec[0]]);
  const usual = Object.fromEntries(PAGE_SPACING.map((spec) => [spec[0], spec[4]]));
  const mm = (field) => next[field] ?? usual[field];
  const name = String(score.paper?.size ?? "a4");
  const [w, h] = PAPER_MM[name.replace(/landscape$/, "")] ?? PAPER_MM.a4;
  const [width, height] = name.endsWith("landscape") ? [h, w] : [w, h];
  const across = Math.round((width - mm("left") - mm("right") - mm("indent")) * 10) / 10;
  if (across < MUSIC_ROOM[0]) throw new Error(tr("The margins and the indent leave the music {width} mm across the page: keep at least {least} mm", { width: across, least: MUSIC_ROOM[0] }));
  const down = Math.round((height - mm("top") - mm("bottom")) * 10) / 10;
  if (down < MUSIC_ROOM[1]) throw new Error(tr("The top and bottom margins leave the music {height} mm down the page: keep at least {least} mm", { height: down, least: MUSIC_ROOM[1] }));
  const paper = { ...(score.paper ?? paperFrom(null)) };
  for (const field of ["top", "bottom", "left", "right", "indent"]) paper[field] = next[field];
  let more = paper.more ?? [];
  for (const [field, setting] of Object.entries(PAPER_SPACINGS)) {
    more = more.filter((said) => !new RegExp(`^${setting}\\.basic-distance\\b`).test(said));
    // A whole alist written in the text keeps its other keys; its distance is the one set after it.
    if (next[field] != null && paperSpacing(more, setting) !== next[field]) more.push(`${setting}.basic-distance = #${next[field]}`);
  }
  if (more.length) paper.more = more;
  else delete paper.more;
  score.paper = paper;
  const layout = (score.layout ?? []).filter((block) => !STAFF_SPACING_RE.test(block));
  if (next.staves != null) layout.push(staffSpacingBlock(next.staves));
  if (layout.length) score.layout = layout;
  else delete score.layout;
}

const PAPER_NAMES = { a4: "A4", letter: "Letter", a3: "A3", a5: "A5", a6: "A6", b4: "B4", b5: "B5", legal: "Legal", tabloid: "Tabloid", "11x17": "11×17" };

/**
 * The paper a source's PDF is printed on, as a menu names it: "A4" when its
 * \\paper sets none, "Letter", "A3 landscape"… Read from the text, so a
 * source the model cannot hold is named too. The read page's PDF button says
 * the same (ScoreSvg.paper_label, app/services/score_svg.sl).
 */
export function paperLabel(source) {
  const m = /set-paper-size\s+"([a-z0-9]+?)(landscape)?"(\s+'landscape)?/i.exec(String(source ?? ""));
  if (!m) return "A4";
  // A size it does not know: as written, in lower case, as the read page writes it (#1099).
  const name = PAPER_NAMES[m[1].toLowerCase()] ?? m[1].toLowerCase();
  return m[2] || m[3] ? `${name} landscape` : name;
}

/**
 * An engraving cut for printing: one SVG per band of `svg`, cut across at
 * each y of `cuts` (in the drawing's own units), each a copy of the whole
 * drawing that shows only its band. Their ids are made their own, so no copy
 * points into another. The read page cuts the server's engraving the same
 * way (public/js/score.js, printBands): a change here goes there too.
 */
export function printBands(svg, cuts) {
  const head = /^<svg\b[^>]*>/.exec(svg ?? "");
  const box = head && /viewBox="(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)"/.exec(head[0]);
  if (!box) return [svg ?? ""];
  const [x, y, w, h] = box.slice(1).map(Number);
  const inside = (cuts ?? []).filter((c) => c > y && c < y + h).sort((a, b) => a - b);
  const edges = [y, ...inside, y + h];
  const prefix = /<title id="([^"]+)-t"/.exec(svg)?.[1];
  const ids = prefix ? new RegExp(`(["#\\s])${prefix.replace(/[^\w]/g, "\\$&")}-`, "g") : null;
  const round = (n) => Math.round(n * 10) / 10;
  return edges.slice(1).map((end, k) => {
    const top = round(edges[k]);
    const tall = round(end - edges[k]);
    const own = head[0].replace(/viewBox="[^"]*"/, `viewBox="${x} ${top} ${w} ${tall}"`).replace(/\sheight="[^"]*"/, ` height="${tall}"`);
    const one = own + svg.slice(head[0].length);
    return ids ? one.replace(ids, `$1${prefix}-p${k}-`) : one;
  });
}

/** Whether the PDF spreads the lines evenly over its pages (true) or fills each in turn (false, the default). */
export function setEvenPages(score, even) {
  score.paper = { ...(score.paper ?? paperFrom(null)), evenPages: even ? true : null };
}

/** The break after bar `bar`: "line", "page", or none (null) — the line goes on. */
export function setBreak(score, bar, kind) {
  if (!Number.isInteger(bar) || bar < 0 || bar >= barsOf(score) - 1) throw new Error(tr("a break goes after a bar, before the last one ends"));
  if (kind != null && kind !== "line" && kind !== "page") throw new Error(tr("a break is a line's or a page's"));
  score.breaks = { ...(score.breaks ?? {}) };
  if (kind == null) delete score.breaks[bar];
  else score.breaks[bar] = kind;
}

// ---- A part's own layout (#1018) ---------------------------------------------------------------
//
// A part is laid out apart from the score: its own line and page breaks,
// staff size, systems a page, spreading and space between systems, kept on
// the settings line under `parts`, by its staff's lane (META_KEYS), so the
// score's own layout is not touched. partOf lays the part out with them;
// what a part does not set is the score's, but for the breaks, which are
// the part's alone.

/**
 * The lane a part's layout is kept under: its staff's first, which must be
 * one of the score's — or, for the second desk of a staff of two parts
 * (\\partCombine, #1021), that part's own lane: each desk is laid out apart,
 * and keeps its layout when the staff is split in two.
 */
function partLayoutLane(score, lane) {
  const n = Number(lane);
  if (!Number.isInteger(n) || !score.staves[n] || partKeyLane(score, n) !== n) throw new Error(tr("no such staff"));
  return String(n);
}

/** The lane the part of lane `lane` is kept under: part II's own on a staff of two parts, else its staff's first. */
function partKeyLane(score, lane) {
  return partOfLane(score, lane) === 2 ? lane : upperOf(score, lane);
}

/** The part of lane `lane`'s own layout put down (`layout`); empty, it goes, and the key with the last one. */
function putPartLayout(score, lane, layout) {
  const parts = { ...(isPlain(score.meta?.parts) ? score.meta.parts : {}) };
  if (Object.keys(layout).length) parts[lane] = layout;
  else delete parts[lane];
  score.meta = { ...(score.meta ?? {}) };
  if (Object.keys(parts).length) score.meta.parts = parts;
  else delete score.meta.parts;
}

/** Each part's own breaks moved with the bars: `move(bar)` answers a break's new bar, or null when it goes. */
export function movePartBreaks(score, move) {
  const parts = score.meta?.parts;
  if (!isPlain(parts)) return;
  for (const [lane, layout] of Object.entries(parts)) {
    if (!isPlain(layout?.breaks)) continue;
    const breaks = Object.fromEntries(Object.entries(layout.breaks).map(([bar, kind]) => [move(Number(bar)), kind]).filter(([bar]) => bar != null));
    const { breaks: was, ...rest } = layout;
    putPartLayout(score, lane, Object.keys(breaks).length ? { ...rest, breaks } : rest);
  }
}

/**
 * The layout of the part of staff `lane`, as its dialog shows it: `breaks`
 * (bar → "line" or "page"), `staffSize`, `systemsPerPage`, `evenPages`,
 * `systemSpacing` — each null where the part follows the score.
 */
export function partLayout(score, lane) {
  const own = partLayoutKept(score.meta?.parts?.[String(partKeyLane(score, lane))]) ?? {};
  return {
    breaks: { ...(own.breaks ?? {}) },
    staffSize: own.staffSize ?? null,
    systemsPerPage: own.systemsPerPage ?? null,
    evenPages: own.evenPages ?? null,
    systemSpacing: own.systemSpacing ?? null,
  };
}

/** In the part of staff `lane` alone, the break after bar `bar`: "line", "page", or none (null). */
export function setPartBreak(score, lane, bar, kind) {
  const key = partLayoutLane(score, lane);
  if (!Number.isInteger(bar) || bar < 0 || bar >= barsOf(score) - 1) throw new Error(tr("a break goes after a bar, before the last one ends"));
  if (kind != null && kind !== "line" && kind !== "page") throw new Error(tr("a break is a line's or a page's"));
  const { breaks: was, ...rest } = partLayoutKept(score.meta?.parts?.[key]) ?? {};
  const breaks = { ...(was ?? {}) };
  if (kind == null) delete breaks[bar];
  else breaks[bar] = kind;
  putPartLayout(score, key, Object.keys(breaks).length ? { ...rest, breaks } : rest);
}

/**
 * The page of the part of staff `lane` alone — of `staffSize` (points),
 * `systemsPerPage`, `evenPages` (true or false) and `systemSpacing` (staff
 * spaces), those named in `set`: null or "" gives one back to the score.
 */
export function setPartLayout(score, lane, set) {
  const key = partLayoutLane(score, lane);
  const layout = { ...(partLayoutKept(score.meta?.parts?.[key]) ?? {}) };
  const blank = (value) => value == null || value === "";
  const put = (name, value) => {
    if (value == null) delete layout[name];
    else layout[name] = value;
  };
  if ("staffSize" in set) {
    const pt = blank(set.staffSize) ? null : Number(set.staffSize);
    if (pt != null && !(pt >= STAFF_SIZES[0] && pt <= STAFF_SIZES[1])) throw new Error(tr("a staff size is 11 to 26 points"));
    put("staffSize", pt);
  }
  if ("systemsPerPage" in set) {
    const n = blank(set.systemsPerPage) ? 0 : Number(set.systemsPerPage);
    if (!Number.isInteger(n) || n < 0 || n > MAX_SYSTEMS_PER_PAGE) throw new Error(tr("systems a page: 1 to {most}, or as many as fit", { most: MAX_SYSTEMS_PER_PAGE }));
    put("systemsPerPage", n || null);
  }
  if ("evenPages" in set) {
    if (set.evenPages != null && typeof set.evenPages !== "boolean") throw new Error(tr("spreading the lines is on or off"));
    put("evenPages", set.evenPages ?? null);
  }
  if ("systemSpacing" in set) {
    const space = blank(set.systemSpacing) ? null : Number(set.systemSpacing);
    if (space != null && !(space >= SYSTEM_SPACINGS[0] && space <= SYSTEM_SPACINGS[1])) {
      throw new Error(tr("the space between systems is {least} to {most} staff spaces", { least: SYSTEM_SPACINGS[0], most: SYSTEM_SPACINGS[1] }));
    }
    put("systemSpacing", space);
  }
  putPartLayout(score, key, layout);
}

/** The part of staff `lane` laid out as the score is again: its own breaks and page gone. */
export function resetPartLayout(score, lane) {
  putPartLayout(score, partLayoutLane(score, lane), {});
}

/** What goes before the music: the staff size, then \\paper. */
/** The page as the score's text sets it (\\paper, the staff size, \\layout): what MusicXML carries for this editor (#415). */
export function pageSettings(score) {
  return pageText(score);
}

/** A metre written "3/4" or "2+3/8": its [num, den], and its parts when added up (else null). */
export function metreOf(text) {
  const match = /^(\d+(?:\+\d+)*)\/(\d+)$/.exec(String(text).trim());
  if (!match) throw new Error(tr("a metre is like 3/4, or 2+3/8"));
  const parts = match[1].split("+").map(Number);
  return { time: [parts.reduce((a, b) => a + b, 0), Number(match[2])], parts: parts.length > 1 ? parts : null };
}

/** The score's metre from text: "3/4", or an added-up one, "2+3/8" (its parts kept). */
export function setMetre(score, text) {
  const { time, parts } = metreOf(text);
  setTime(score, time[0], time[1]);
  score.timeParts = parts;
}

/** Whether a kept command holds on after its note: not \once, not a \tweak of that note. */
const holdsOn = (text) => !/^\\(once|tweak|single|deadNote|xNote)\b/.test(text);

/** The kept commands of `events` that hold on, in order. */
export function heldCommands(events) {
  return events.flatMap((ev) => (ev.before ?? []).filter(holdsOn));
}
