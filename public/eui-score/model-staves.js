// Staves edited: added, moved, grouped, an ossia, two parts on one staff
// and one voice over two, staves condensed and split (divisi), bars
// written too short or too long, the metre changed anywhere.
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
    CHORD_LINE_NOTES, CLEFS, FIGURE_LINE_NOTES, barStart, fifthsOf, isDrums, isLower, keyOf, refuseDrums,
    refuseRaw, refuseRawBars, sortPitches, staffKeyAt, starts, ticksOf, transposePitch, upperOf,
  },
  {
    INSTRUMENTS, barsOf, changeAt, ensureLength, isOddBar, lengthOf, makeEvent, newId, rests, scoreKeyAt, setChange,
    tempoMarks, timeAt,
  },
  {
    COMBINE_MODES, MARKERS, clampKey, combineModeIn, combineModes, copy, desksKept, isPlain, laneOfVoice, lilyName,
    lyricsVoiceOf, markerAt, moveStaves, oddWriting, quote, repeatEnd, shiftOfTarget, shiftedStaves, sounding,
    staffLanes, staffNumber, timeChanges, transpositionOf, versesOf, voiceLanes, voiceOf, writtenShifts,
  },
  {
    COMBINE_LABELS, deskNames, dropMetaLanes, instrumentOf, shiftMetaLanes, withoutLabels,
  },
  {
    gatherModes, tidyMarkers,
  },
  {
    isCombined,
  },
  {
    SCORE_LISTS, eventAt, heldCommands, movePartBreaks, refuseScaled, sameNote, write,
  },
] = await Promise.all([
  import(`./words.js${V}`),
  /** @type {Promise<typeof import("./model-music.js")>} */ (import(`./model-music.js${V}`)),
  /** @type {Promise<typeof import("./model-score.js")>} */ (import(`./model-score.js${V}`)),
  /** @type {Promise<typeof import("./model-write.js")>} */ (import(`./model-write.js${V}`)),
  /** @type {Promise<typeof import("./model-parts.js")>} */ (import(`./model-parts.js${V}`)),
  /** @type {Promise<typeof import("./model-read.js")>} */ (import(`./model-read.js${V}`)),
  /** @type {Promise<typeof import("./model-play.js")>} */ (import(`./model-play.js${V}`)),
  /** @type {Promise<typeof import("./model-layout.js")>} */ (import(`./model-layout.js${V}`)),
]);

/** The tempo in force in bar `b` (at `pos` ticks into it; Infinity: at its end): { text, base, bpm }, or null. */
export function tempoAt(score, b, pos = 0) {
  let tempo = score.tempo;
  for (const m of tempoMarks(score)) if (m.bar < b || (m.bar === b && m.pos <= pos)) tempo = { ...(tempo ?? {}), ...m.tempo, text: m.tempo.text ?? "" };
  return tempo;
}

/** The clef lane `s` is in at the start of bar `b` (at `pos` ticks into it; Infinity: at its end). */
export function clefAt(score, s, b, pos = 0) {
  const staff = score.staves[upperOf(score, s)];
  let now = { clef: staff.clef, bar: -1, pos: 0 };
  const marks = [...(staff.clefs ?? []).map((c) => ({ ...c, pos: 0 })), ...(staff.midClefs ?? [])];
  for (const m of marks) {
    const before = m.bar < b || (m.bar === b && m.pos <= pos);
    const later = m.bar > now.bar || (m.bar === now.bar && m.pos >= now.pos);
    if (before && later) now = m;
  }
  return now.clef;
}
const STAFF_LISTS = ["clefs", "midClefs", "keys", "times"];

/** Every list of `{ bar, … }` the score keeps beside its changes, with where it lives: [[holder, name]]. */
export function barLists(score) {
  return [...SCORE_LISTS.map((name) => [score, name]), ...score.staves.flatMap((staff) => STAFF_LISTS.map((name) => [staff, name]))].filter(([holder, name]) => holder[name]);
}

export function emptyStaff(score, fields = {}) {
  return { name: "", short: "", instrument: "acoustic grand", clef: "treble", events: rests(score, 0, barStart(score, barsOf(score))), ...fields };
}

// ---- Stems, beams written by hand, enharmonic spelling ------------------------------

/** The lane of `s` whose events `a`…`b` a command changes: refused on a line of chord names; first and last index. */
export function laneRange(score, s, a, b) {
  const staff = score.staves[s];
  if (!staff) throw new Error(tr("no such staff"));
  if (staff.chords || staff.figures) throw new Error(staff.chords ? CHORD_LINE_NOTES() : FIGURE_LINE_NOTES());
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  if (!staff.events[from] || !staff.events[to]) throw new Error(tr("no such note"));
  return [staff, from, to];
}

/** The staff of lane `s` sings to its first voice again: what a staff whose words are all gone does. */
export function lyricsBackToFirst(score, s) {
  const staff = score.staves[upperOf(score, s)];
  delete staff.lyricsVoice;
  delete staff.lyricsName;
}

/** A clipboard written from `t` (ticks) on: answers the index of the last event written. */
export function paste(score, s, t, clip) {
  refuseScaled(score, s);
  const staff = score.staves[s];
  const from = t;
  const end = t + clip.reduce((sum, piece) => sum + piece.ticks, 0);
  // What holds where the paste ends, as it was: it holds there again after it.
  ensureLength(score, end);
  const before = starts(staff);
  const then = Object.fromEntries(Object.keys(MARKERS).map((field) => [field, markerAt(staff, before.findLastIndex((x) => x < end), field)]));
  let last = -1;
  const placed = [];
  for (const piece of clip) {
    const { base, dots, tuplet, ...content } = piece.content;
    for (const field of Object.keys(MARKERS)) delete content[field];
    last = write(score, s, t, piece.ticks, content);
    placed.push([t, piece.content]);
    t += piece.ticks;
  }
  // The markers inside are the clipboard's own; after it, what held there.
  const at = starts(staff);
  staff.events.forEach((ev, k) => {
    if (at[k] >= from && at[k] < end) for (const field of Object.keys(MARKERS)) delete ev[field];
  });
  for (const [time, content] of placed) {
    const ev = staff.events[eventAt(staff, time)];
    for (const field of Object.keys(MARKERS)) if (ev && content[field] != null) ev[field] = content[field];
  }
  const next = staff.events[eventAt(staff, end)];
  for (const field of Object.keys(MARKERS)) {
    if (next && next[field] == null) next[field] = then[field];
    tidyMarkers(staff, field);
  }
  return last;
}

// ---- The score's settings --------------------------------------------------------------

/** The score's key; a staff written in a key of its own (a horn in E♭) moves with it. */
export function setKey(score, fifths) {
  const clamp = (k) => Math.max(-7, Math.min(7, k));
  const to = clamp(fifths);
  for (const s of staffLanes(score)) {
    const staff = score.staves[s];
    // A staff changing key on its own: every key of its moved as far.
    for (const m of staff.keys ?? []) m.key = clamp(m.key + to - score.key);
    if (staff.key == null) continue;
    staff.key = clamp(staff.key + to - score.key);
    if (staff.key === to) delete staff.key;
  }
  score.key = to;
}

// ---- Staves, voices, groups -----------------------------------------------------------
//
// `score.staves` holds lanes of events. A staff is one lane — its first voice,
// with the staff's settings — and, when it has more voices, the lanes right
// after it, in order: { voice: 2, events }, { voice: 3, … }, { voice: 4, … }.
// Voices 1 and 3 have their stems up, 2 and 4 down, as LilyPond sets them;
// a staff with voice 3 has voice 2 too (rests, where it is silent). Every
// edit on events works on a lane; what belongs to the staff — its clef and
// clef changes, its key, its name, its lyrics and its ottavas (the engraver
// reads an \ottava from the first voice only) — lives on its first lane.
// `score.group` brackets every staff; `score.groups` are the groups inside
// it, { kind, first, last } in staves (not lanes), possibly nested.

/** The most voices a staff holds. */
export const MAX_VOICES = 4;

/**
 * Voices 1 and 2 of lane `s`'s staff exchanged over bars `a`…`b` (#417):
 * what voice 1 holds there (notes, rests, marks) goes to voice 2 and the
 * other way round, the stems turning with them. For voices written crossed,
 * the high notes under the low ones. Refused on a staff of one voice, and
 * where a note of either voice crosses the selection's edge.
 */
export function swapVoices(score, s, a, b) {
  const one = laneOfVoice(score, s, 1);
  const two = laneOfVoice(score, s, 2);
  if (two < 0) throw new Error(tr("This staff has one voice: add a second voice to swap them"));
  const t0 = barStart(score, Math.min(a, b));
  const t1 = barStart(score, Math.max(a, b) + 1);
  const span = (lane) => {
    const staff = score.staves[lane];
    const at = starts(staff);
    const i = at.indexOf(t0);
    let j = i;
    while (j >= 0 && j + 1 < staff.events.length && at[j + 1] < t1) j++;
    if (i < 0 || at[j] + ticksOf(staff.events[j]) !== t1) {
      throw new Error(tr("A note of a voice crosses the selection's first or last bar line: select whole bars of both voices"));
    }
    return [i, j];
  };
  const [a1, b1] = span(one);
  const [a2, b2] = span(two);
  const first = copy(score, one, a1, b1);
  const second = copy(score, two, a2, b2);
  paste(score, one, t0, second);
  paste(score, two, t0, first);
}

/** The staff's second voice's lane, or −1. */
export function lowerOf(score, s) {
  return laneOfVoice(score, s, 2);
}

/**
 * Whether chord symbols stand over lane `s`'s staff: a chord written on any
 * of its lanes' notes, or a line of chord names (addChordStaff) right above
 * it. The editor's note palette then opens under the note, not over them.
 */
export function chordsOver(score, s) {
  const u = upperOf(score, s);
  if (!score.staves[u] || score.staves[u].chords) return false;
  const lanes = [u];
  for (let k = u + 1; k < score.staves.length && isLower(score, k); k++) lanes.push(k);
  if (lanes.some((k) => score.staves[k].events.some((ev) => ev.chord))) return true;
  const n = staffLanes(score).indexOf(u);
  const above = n > 0 ? score.staves[staffLanes(score)[n - 1]] : null;
  return Boolean(above?.chords);
}

/** The metre staff `s` is in, in bar `b`. */
function staffTimeAt(score, s, b) {
  const staff = score.staves[upperOf(score, s)];
  let now = staff?.time ?? score.time;
  for (const m of timeChanges(score, s)) if (m.bar <= b) now = m.time;
  return now;
}

/**
 * Voice `voice` (2 to 4) on the staff of lane `s`, rests to begin with, and
 * the voices before it when it has none yet: answers its lane.
 */
export function addVoice(score, s, voice = 2) {
  refuseRaw(score, s);
  if (isCombined(score, s) && voice > 2) throw new Error(COMBINE_VOICES());
  if (isAutoChange(score, s)) throw new Error(AUTO_VOICES());
  const u = upperOf(score, s);
  if (!score.staves[u]) throw new Error(tr("no such staff"));
  if (!Number.isInteger(voice) || voice < 2 || voice > MAX_VOICES) throw new Error(tr("a staff holds {most} voices at most", { most: MAX_VOICES }));
  for (let v = voiceLanes(score, u).length + 1; v <= voice; v++) {
    score.staves.splice(u + v - 1, 0, { voice: v, events: rests(score, 0, lengthOf(score.staves[u])) });
    // The later staves' settings follow them (#683).
    shiftMetaLanes(score.meta, u + v - 1, 1);
  }
  return laneOfVoice(score, u, voice);
}

/**
 * A voice of the staff of lane `s` taken away, its notes with it: `voice`,
 * or the lane's own when it is one, or else the staff's last. A voice after
 * it keeps its number (and its stems), the one taken away left as rests;
 * voices of rests at the end go.
 */
export function removeVoice(score, s, voice = null) {
  refuseRaw(score, s);
  if (isCombined(score, s)) throw new Error(COMBINE_VOICES());
  const lanes = voiceLanes(score, s);
  if (lanes.length < 2) throw new Error(tr("this staff has one voice"));
  const v = voice ?? (isLower(score, s) ? voiceOf(score, s) : lanes.length);
  if (v < 2 || v > lanes.length) throw new Error(tr("this staff has no voice {voice}", { voice: v }));
  const lane = lanes[v - 1];
  score.staves[lane].events = rests(score, 0, lengthOf(score.staves[lanes[0]]));
  // The words sung to it go with it.
  if (lyricsVoiceOf(score, lanes[0]) === v) lyricsBackToFirst(score, lanes[0]);
  for (let k = lanes.length - 1; k >= 1 && !sounding(score.staves[lanes[k]].events); k--) {
    score.staves.splice(lanes[k], 1);
    dropMetaLanes(score.meta, (lane) => lane === lanes[k]);
    shiftMetaLanes(score.meta, lanes[k] + 1, -1);
  }
}

/** The key from bar `b` on (bar 0: the score's key); the key in force already takes the change away. */
export function setKeyAt(score, b, fifths) {
  if (b <= 0) return setKey(score, fifths);
  const to = fifths == null ? null : Math.max(-7, Math.min(7, fifths));
  // A staff changing key on its own changes here too, as far from the score's as it stood.
  for (const s of staffLanes(score)) {
    const staff = score.staves[s];
    if (!staff.keys) continue;
    const was = staffKeyAt(score, s, b - 1, Infinity).key;
    const mine = to == null ? null : Math.max(-7, Math.min(7, to + was - scoreKeyAt(score, b - 1, Infinity)));
    staff.keys = staff.keys.filter((m) => !(m.bar === b && m.pos === 0));
    if (mine != null && mine !== was) staff.keys = [...staff.keys, { bar: b, pos: 0, key: mine }].sort((x, y) => x.bar - y.bar || x.pos - y.pos);
  }
  setChange(score, b, "key", to === scoreKeyAt(score, b - 1, Infinity) ? null : to);
  // A change of key set here is a major key's; none, no mode.
  setChange(score, b, "mode", null);
}

/** A double bar line before bar `b`, or none. */
export function setDoubleBar(score, b, on) {
  if (b <= 0 || b >= barsOf(score)) throw new Error(tr("a double bar goes between two bars"));
  setChange(score, b, "line", on ? "||" : null);
}

/** The tempo from bar `b` on — { text, base, bpm }, bpm 0 for words alone; null takes it away. */
export function setTempoAt(score, b, tempo) {
  const kept = tempo && (tempo.text || tempo.bpm) ? { text: tempo.text ?? "", base: tempo.base || 4, bpm: tempo.bpm || 0 } : null;
  if (b <= 0) score.tempo = kept;
  else setChange(score, b, "tempo", kept);
}

/** Lane `s`'s staff in clef `clef` from bar `b` on; the clef in force already takes the change away. */
export function setClefAt(score, s, b, clef) {
  const staff = score.staves[upperOf(score, s)];
  if (!staff) throw new Error(tr("no such staff"));
  if (staff.tab) throw new Error(tr("a tablature has no clef: its lines are the strings"));
  if (staff.rhythmic) throw new Error(tr("a rhythmic staff has no clef: its one line takes every note"));
  refuseRaw(score, s);
  if (staff.autoChange) throw new Error(AUTO_CLEFS());
  if (clef != null && !CLEFS.includes(clef)) throw new Error(tr("no such clef"));
  if (b <= 0) {
    if (clef) staff.clef = clef;
    return;
  }
  const kept = (staff.clefs ?? []).filter((c) => c.bar !== b);
  staff.clefs = kept;
  if (clef && clef !== clefAt(score, s, b - 1, Infinity)) staff.clefs = [...kept, { bar: b, clef }].sort((x, y) => x.bar - y.bar);
  if (!staff.clefs.length) delete staff.clefs;
}

export function addStaff(score, fields = {}) {
  score.staves.push(emptyStaff(score, fields));
  if (staffLanes(score).length > 1 && score.group === "none" && !(score.groups ?? []).length) score.group = "bracket";
}

/** The staff of lane `s` taken away, all its voices; the groups around it close up. */
export function removeStaff(score, s) {
  if (staffLanes(score).length < 2) throw new Error(tr("a score keeps one staff at least"));
  const u = upperOf(score, s);
  const n = staffNumber(score, u);
  // The notes drawn on it go back to their own staves.
  const id = score.staves[u].id;
  const count = voiceLanes(score, u).length;
  score.staves.splice(u, count);
  // What the meta line keys by lane: the staff's own go, the later lanes' move back.
  dropMetaLanes(score.meta, (lane) => lane >= u && lane < u + count);
  shiftMetaLanes(score.meta, u + count, -count);
  if (id) for (const lane of score.staves) for (const ev of lane.events) if (ev.cross === id) delete ev.cross;
  score.groups = (score.groups ?? [])
    .map((g) => ({ ...g, first: g.first > n ? g.first - 1 : g.first, last: g.last >= n ? g.last - 1 : g.last }))
    .filter((g) => g.last >= g.first);
}

/** Bars of rests added at the end of every staff. */
export function addBars(score, count = 1) {
  ensureLength(score, barStart(score, barsOf(score) + count));
}

/** The last bar taken away when it holds nothing but rests. */
export function removeLastBar(score) {
  refuseRawBars(score);
  const bars = barsOf(score);
  if (bars < 2) throw new Error(tr("a score keeps one bar at least"));
  const from = barStart(score, bars - 1);
  for (const staff of score.staves) {
    const at = starts(staff);
    if (staff.events.some((ev, k) => at[k] >= from && !ev.rest)) throw new Error(tr("the last bar is not empty"));
  }
  if (repeatAt(score, bars - 1)) throw new Error(tr("the last bar is in a repeat: remove the repeat first"));
  for (const staff of score.staves) {
    const at = starts(staff);
    staff.events = staff.events.filter((_, k) => at[k] < from);
  }
  score.changes = (score.changes ?? []).filter((c) => c.bar < bars - 1);
  for (const [holder, name] of barLists(score)) holder[name] = holder[name].filter((m) => m.bar < bars - 1);
  for (const staff of score.staves) ossiasAfterDelete(staff, bars - 1, bars - 1, 1);
}

/**
 * Bars `a`…`b` taken away from every staff, whatever they hold; the bars
 * after them keep their key, metre, tempo and clef, and the repeats after
 * them move back. A repeat the bars are part of is the person's to remove
 * first, as for the last bar.
 */
export function deleteBars(score, a, b) {
  refuseRawBars(score);
  const bars = barsOf(score);
  [a, b] = [Math.min(a, b), Math.max(a, b)];
  if (a < 0 || b >= bars) throw new Error(tr("no such bar"));
  const count = b - a + 1;
  if (count >= bars) throw new Error(tr("a score keeps one bar at least"));
  if ((score.repeats ?? []).some((r) => r.from <= b && repeatEnd(r) >= a)) throw new Error(tr("these bars are in a repeat: remove the repeat first"));
  // What is in force after the bars, before they go.
  const after = { key: scoreKeyAt(score, b, Infinity), time: timeAt(score, b), tempo: tempoAt(score, b, Infinity) };
  const before = a > 0 ? { key: scoreKeyAt(score, a - 1, Infinity), time: timeAt(score, a - 1), tempo: tempoAt(score, a - 1, Infinity) } : { key: score.key, time: score.time, tempo: score.tempo };
  const own = changeAt(score, b + 1) ?? {};
  const clefsAfter = score.staves.map((staff, s) => (staff.voice ? null : clefAt(score, s, b, Infinity)));
  // A staff with keys and metres of its own: what holds after the bars, and before them.
  const ownAfter = score.staves.map((staff, s) => ({ key: staff.keys ? staffKeyAt(score, s, b, Infinity) : null, time: staff.times ? staffTimeAt(score, s, b) : null }));
  const ownBefore = score.staves.map((staff, s) => ({ key: staff.keys ? staffKeyAt(score, s, a - 1, Infinity) : null, time: staff.times ? staffTimeAt(score, s, a - 1) : null }));
  const clefsBefore = score.staves.map((staff, s) => (staff.voice ? null : a > 0 ? clefAt(score, s, a - 1, Infinity) : staff.clef));
  const from = barStart(score, a);
  const to = barStart(score, b + 1);
  for (const staff of score.staves) {
    const at = starts(staff);
    // What holds after the bars (an ottava, the stems, the beaming) holds there still.
    const last = at.findLastIndex((t) => t < to);
    const then = Object.fromEntries(Object.keys(MARKERS).map((field) => [field, markerAt(staff, last, field)]));
    const held = heldCommands(staff.events.filter((_, k) => at[k] >= from && at[k] < to));
    staff.events = staff.events.filter((_, k) => at[k] < from || at[k] >= to);
    const next = staff.events[at.filter((t) => t < from).length];
    // The settings that hold on from the bars taken away go on with the music after them.
    if (next && held.length) next.before = [...held, ...(next.before ?? [])];
    for (const field of Object.keys(MARKERS)) {
      if (next && next[field] == null) next[field] = then[field];
      tidyMarkers(staff, field);
    }
    mend(staff);
  }
  // The pickup gone, the piece starts on a full bar.
  if (a === 0) delete score.pickup;
  // The changes and clefs inside the bars go; those after them move back.
  const shift = (list) => (list ?? []).filter((c) => c.bar < a || c.bar > b).map((c) => (c.bar > b ? { ...c, bar: c.bar - count } : c));
  score.changes = shift(score.changes);
  for (const [holder, name] of barLists(score)) if (holder === score) holder[name] = shift(holder[name]);
  // A break after a bar that goes, goes; those after the bars move back.
  score.breaks = Object.fromEntries(Object.entries(score.breaks ?? {}).filter(([bar]) => Number(bar) < a || Number(bar) > b).map(([bar, kind]) => [Number(bar) > b ? Number(bar) - count : Number(bar), kind]));
  movePartBreaks(score, (bar) => (bar < a ? bar : bar > b ? bar - count : null));
  score.staves.forEach((staff, s) => {
    for (const name of STAFF_LISTS) if (staff[name]) staff[name] = shift(staff[name]);
    ossiasAfterDelete(staff, a, b, count);
    if (staff.voice || b + 1 >= bars) return;
    const [mine, was] = [ownAfter[s], ownBefore[s]];
    if (mine.key) {
      if (a === 0) {
        staff.key = mine.key.key;
        staff.mode = mine.key.mode;
      } else if (mine.key.key !== was.key.key && !staff.keys.some((m) => m.bar === a && m.pos === 0)) staff.keys = [...staff.keys, { bar: a, pos: 0, key: mine.key.key, mode: mine.key.mode }].sort((x, y) => x.bar - y.bar || x.pos - y.pos);
    }
    if (mine.time) {
      if (a === 0) staff.time = mine.time;
      else if (String(mine.time) !== String(was.time) && !staff.times.some((m) => m.bar === a)) staff.times = [...staff.times, { bar: a, time: mine.time }].sort((x, y) => x.bar - y.bar);
    }
    if (a === 0) staff.clef = clefsAfter[s];
    else if (clefsAfter[s] !== clefsBefore[s] && !(staff.clefs ?? []).some((c) => c.bar === a)) staff.clefs = [...(staff.clefs ?? []), { bar: a, clef: clefsAfter[s] }].sort((x, y) => x.bar - y.bar);
    if (staff.clefs && !staff.clefs.length) delete staff.clefs;
  });
  if (b + 1 < bars) {
    if (a === 0) {
      // What changes where the bars end is in force from the start now.
      score.key = own.key ?? after.key;
      score.time = own.time ?? after.time;
      if (own.time) score.timeParts = own.parts ?? null;
      score.tempo = own.tempo ?? after.tempo;
      // Bar 0's own change is the score's setting now; a length of its own stays its own (a pickup's place).
      score.changes = score.changes
        .map((c) => (c.bar === 0 ? Object.fromEntries(Object.entries(c).filter(([field]) => !["key", "mode", "time", "parts", "tempo"].includes(field))) : c))
        .filter((c) => Object.keys(c).length > 1);
    } else {
      if (own.key == null && after.key !== before.key) setChange(score, a, "key", after.key);
      if (!own.time && String(after.time) !== String(before.time)) setChange(score, a, "time", after.time);
      if (!own.tempo && JSON.stringify(after.tempo) !== JSON.stringify(before.tempo)) setChange(score, a, "tempo", after.tempo);
    }
  }
  for (const r of score.repeats ?? []) {
    if (r.from > b) {
      r.from -= count;
      r.to -= count;
    }
  }
}

/**
 * A staff whose events were taken away mended: a tie to a note that is not
 * the same any more undone, a slur's end without its start (or a start
 * without its end) taken away, and a hairpin's end without its start.
 */
function mend(staff) {
  let slur = -1;
  let hairpin = false;
  staff.events.forEach((ev, i) => {
    if (ev.tie && !sameNote(ev, staff.events[i + 1])) ev.tie = false;
    if (ev.slurEnd) {
      if (slur < 0) ev.slurEnd = false;
      slur = -1;
    }
    if (ev.slurStart) {
      if (slur >= 0) staff.events[slur].slurStart = false;
      slur = i;
    }
    if (ev.hairpinEnd && !hairpin) ev.hairpinEnd = false;
    if (ev.hairpinEnd) hairpin = false;
    if (ev.hairpin) hairpin = true;
  });
  if (slur >= 0) staff.events[slur].slurStart = false;
}

/** The repeat bar `b` is in — its body or an ending — or null. */
export function repeatAt(score, b) {
  return (score.repeats ?? []).find((r) => b >= r.from && b <= r.to + r.endings.reduce((x, y) => x + y, 0)) ?? null;
}

// ---- Transposing instruments and parts ------------------------------------------------------
//
// A score keeps its notes as they sound (concert pitch): that is what is
// played, saved and edited. A clarinet in B♭, a horn in F, a saxophone read
// their parts written higher; the score shows them so on request (written
// pitch) and always in a part. Which way a staff is written follows from its
// instrument — its sound, and its name ("Clarinet in A", "Trumpet in C") —
// so the LilyPond text needs nothing more to say it.

/**
 * A title as a downloaded file's name, before its extension: its letters and
 * digits (accents kept), each run of anything else one dash, in lower case;
 * "score" when nothing is left. Score#file_name (app/models/score.sl) names
 * the server's files the same way: both are held to tests/fixtures/file_names.json (#1099).
 */
export function fileNameOf(title) {
  return String(title ?? "").trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase() || "score";
}

/** The `\\transposition` that writes notes as `\\transpose c <target>` does ("d" → "bes"): what an instrument change writes. */
export function transpositionFor(target) {
  const shift = shiftOfTarget(target);
  if (!shift) return "c'";
  return lilyName(transposePitch({ d: 7, alter: 0 }, -shift.steps, -shift.semitones));
}

/** Whether a staff of `score` is written apart from how it sounds, anywhere: what View ▸ Written pitch changes. */
export function writtenApart(score) {
  return shiftedStaves(score, writtenShifts).length > 0;
}

/** How far lane `s`'s notes are written from how they sound at time `t`: { steps, semitones }, or null. */
export function writtenShiftAt(score, s, t = 0) {
  const u = upperOf(score, s);
  if (!score.staves[u] || isDrums(score, u)) return null;
  return writtenShifts(score, u).at(t);
}

/** The key lane `s` is read in at `t`: as it sounds, or — `written` — as its player reads it. */
export function shownKeyOf(score, s, t = 0, written = false) {
  const key = keyOf(score, s, t);
  const shift = written ? writtenShiftAt(score, s, t) : null;
  return shift ? clampKey(key + fifthsOf(shift.steps, shift.semitones)) : key;
}

const keyFields = (staff) => JSON.stringify([staff.key ?? null, staff.mode ?? null, staff.keys ?? null]);

/**
 * Runs `fn(score)` on the score turned to written pitch — each transposing
 * staff's notes and keys as its player reads them — then turns it back to
 * concert pitch. What `fn` wrote at written pitch is stored as it sounds.
 * Answers what `fn` answers.
 */
export function asWritten(score, fn) {
  const moved = shiftedStaves(score, writtenShifts);
  if (!moved.length) return fn(score);
  const was = moved.map(({ staff }) => ({ key: staff.key, mode: staff.mode, keys: staff.keys }));
  moveStaves(score, moved, 1);
  const shown = moved.map(({ staff }) => keyFields(staff));
  try {
    return fn(score);
  } finally {
    const untouched = moved.map(({ staff }, k) => keyFields(staff) === shown[k]);
    moveStaves(score, moved, -1);
    // Keys `fn` left as they were are given back as they were written.
    moved.forEach(({ staff }, k) => {
      if (!untouched[k]) return;
      for (const field of ["key", "mode", "keys"]) {
        if (was[k][field] === undefined) delete staff[field];
        else staff[field] = was[k][field];
      }
    });
  }
}

// ---- An instrument changed in the middle of a staff (#1023) ---------------------------------
//
// The player puts the flute down for the piccolo: from a note on, the staff
// is named for the piccolo on the systems after it, plays its sound and, for
// a transposing instrument, is written as it reads (\transposition). The
// commands are kept on that note (`ev.before`) as the text writes them;
// LilyPond's custom writes "To Picc." in the rests before and "Piccolo"
// over the first note after.

/** The commands an instrument change writes before its note. */
const CHANGE_COMMANDS = /^\\set (?:Staff\.)?(instrumentName|shortInstrumentName|midiInstrument) = "((?:\\.|[^"\\])*)"$|^\\transposition /;

/** What a `\\set Staff.x = "…"` kept before a note says: { name, value }, or null. */
function changeSetting(text) {
  const m = CHANGE_COMMANDS.exec(text);
  return m?.[1] ? { name: m[1], value: m[2].replace(/\\(.)/g, "$1") } : null;
}

/**
 * The instrument lane `s`'s staff is played on at time `t`: an index of
 * INSTRUMENTS — the last change made before it (its name, else its
 * sound), else the staff's own.
 */
export function instrumentAt(score, s, t = 0) {
  const u = upperOf(score, s);
  const staff = score.staves[u];
  const times = starts(staff);
  let name = null;
  let sound = null;
  staff.events.forEach((ev, i) => {
    if (times[i] > t + 1e-6) return;
    for (const text of ev.before ?? []) {
      const set = changeSetting(text);
      if (set?.name === "instrumentName") [name, sound] = [set.value, null];
      if (set?.name === "midiInstrument") sound = set.value;
    }
  });
  const byName = name == null ? -1 : INSTRUMENTS.findIndex((it) => it.name === name);
  if (byName >= 0) return byName;
  const bySound = sound == null ? -1 : INSTRUMENTS.findIndex((it) => it.sound === sound);
  return bySound >= 0 ? bySound : instrumentOf(score, u);
}

/**
 * The staff of lane `s` changes to INSTRUMENTS[k] at time `t` (where a note
 * or a rest of its first voice starts): its names and its sound from there,
 * its \\transposition when it is written apart from how it sounds (or when
 * the instrument before was), `words.name` over the first note from there
 * and `words.to` ("To Picc.") on the first of the rests before that note.
 * Chosen again at the same place, the change before is replaced — its
 * words too, among `words.known` (all an instrument change may write).
 * Answers { index, was }: the note or rest the change is written on, and
 * the name of the instrument played before.
 */
export function changeInstrument(score, s, t, k, words = {}) {
  refuseRaw(score, s);
  refuseDrums(score, s);
  const u = upperOf(score, s);
  const it = INSTRUMENTS[k];
  if (!it) throw new Error(tr("no such instrument"));
  if (it.drums) throw new Error(tr("A drum kit is a staff of its own: add one with Insert ▸ A staff"));
  if (t <= 0) throw new Error(tr("The staff's first instrument is its own: change it in the staff's properties"));
  const staff = score.staves[u];
  const i = starts(staff).findIndex((at) => Math.abs(at - t) < 1e-6);
  if (i < 0) throw new Error(tr("An instrument changes where a note or a rest of the staff starts"));
  const ev = staff.events[i];
  const was = INSTRUMENTS[instrumentAt(score, u, t - 1)];
  const shiftBefore = writtenShiftAt(score, u, t - 1);
  // A change made at this place before: replaced, and its words with it.
  const again = (ev.before ?? []).some((text) => CHANGE_COMMANDS.test(text));
  ev.before = (ev.before ?? []).filter((text) => !CHANGE_COMMANDS.test(text));
  const target = transpositionOf({ instrument: it.sound, name: it.name });
  const commands = [`\\set Staff.instrumentName = ${quote(it.name)}`, `\\set Staff.shortInstrumentName = ${quote(it.short)}`, `\\set Staff.midiInstrument = ${quote(it.sound)}`];
  if (target || shiftBefore) commands.push(`\\transposition ${transpositionFor(target)}`);
  ev.before = [...commands, ...ev.before];
  // The name over the first note from here; "To …" on the first of the rests before it.
  const entry = staff.events.findIndex((x, j) => j >= i && !x.rest);
  const named = entry >= 0 ? entry : i;
  let first = named;
  while (first > 0 && staff.events[first - 1].rest) first--;
  const known = new Set(again ? words.known ?? [] : []);
  const unsaid = (x) => !(known.has(x.text) && !x.italic && !x.bold);
  for (const j of new Set([first, named])) staff.events[j].texts = staff.events[j].texts.filter(unsaid);
  if (words.name) staff.events[named].texts.push({ text: words.name, dir: -1, italic: false });
  if (words.to && first < named) staff.events[first].texts.push({ text: words.to, dir: -1, italic: false });
  return { index: i, was: was?.name ?? null };
}

/** The ossias over bars `a`…`b` taken away (they go with their bars); those after move back by `count`. */
function ossiasAfterDelete(staff, a, b, count) {
  if (!staff.ossias) return;
  staff.ossias = staff.ossias.filter((o) => o.bar + o.bars - 1 < a || o.bar > b).map((o) => (o.bar > b ? { ...o, bar: o.bar - count } : o));
  if (!staff.ossias.length) delete staff.ossias;
}

/** Whether lane `s` is one voice spread over a piano's two staves, `\\autoChange`. */
export function isAutoChange(score, s) {
  return Boolean(score.staves[upperOf(score, s)]?.autoChange);
}

// ---- Two staves condensed on one, and split again; divisi (#1021) ---------------------------
//
// On a conductor's score two desks of an instrument share a staff:
// `condenseStaves` sets a staff and the one below it as the two parts of a
// \partCombine — their music in two variables named after them, `\partCombine
// \fluteI \fluteII` — and `splitStaves` gives each its staff back. The
// lanes stay where they are (the lower staff's lane is part II's), so what
// the settings line keeps by lane — the mixer, each part's own layout —
// stays with its notes, and comes back with the staff. What the lower staff
// was called and sounded like is kept under `desks` (META_KEYS): the
// condensed staff sounds as its first desk does. The engraver prints "a2",
// "Solo" and "Solo II" itself; `setCombineMode` says, over a passage, how
// the two are set. `divisi` splits a passage of a plain staff in two voices,
// "div." over its first note and "unis." after it.

/** A name as a LilyPond variable: its letters, its numbers in Roman numerals ("Flute 1" → fluteI). */
function variableName(name, desk) {
  const roman = (n) => ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"][n] ?? "X";
  const words = String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\d+/g, (n) => ` ${roman(Number(n))} `).split(/[^A-Za-z]+/).filter(Boolean);
  const numbered = /^[IVX]+$/.test(words.at(-1) ?? "") && words.length > 1;
  const base = words.slice(0, numbered ? -1 : undefined).map((word, k) => (k ? word[0].toUpperCase() : word[0].toLowerCase()) + word.slice(1)).join("") || "part";
  return base + (numbered ? words.at(-1) : roman(desk));
}

/** What two staves are called together: "Flute 1" and "Flute 2" → "Flute 1.2"; else both names. */
function condensedName(a, b) {
  const numbered = (name) => /^(.*\S)\s+(\d+|[IVX]+)$/.exec(name);
  const [x, y] = [numbered(a), numbered(b)];
  if (x && y && x[1] === y[1]) return `${x[1]} ${x[2]}.${y[2]}`;
  if (a === b) return a ? `${a} 1.2` : "";
  return a && b ? `${a} / ${b}` : a || b;
}

/** What a staff says beside its name, its sound and its notes: its clef, key, metre and all that must be alike to share a staff. */
function staffSettings(staff) {
  const { name, short, instrument, events, voice, combine, ...settings } = staff;
  return settings;
}

/**
 * The staff of lane `s` and the staff below it condensed on one: the two
 * parts of a \\partCombine, the upper staff part I. Refused, and said, when
 * they cannot share a staff: another clef, key, metre or transposition,
 * bars that differ, words, a second voice. `words`: what the staff prints
 * over part I alone, part II alone and both as one (`one`, `two`, `both`),
 * in the page's language: "1.", "2.", "a2" if not said. Answers the staff's lane.
 */
export function condenseStaves(score, s, words = {}) {
  const u = upperOf(score, s);
  const staves = staffLanes(score);
  const n = staves.indexOf(u);
  const v = staves[n + 1];
  if (!score.staves[u] || n < 0) throw new Error(tr("no such staff"));
  if (v == null) throw new Error(tr("No staff below this one to condense it with"));
  const [one, two] = [score.staves[u], score.staves[v]];
  if (isCombined(score, u) || isCombined(score, v)) throw new Error(tr("A staff holds two parts at most: one of these holds two already"));
  for (const lane of [u, v]) {
    refuseRaw(score, lane);
    const staff = score.staves[lane];
    if (staff.autoChange || staff.drums || staff.tab || staff.chords || staff.figures || staff.ossias?.length) throw new Error(tr("Only two staves of notes condense on one: not a drum staff, a tablature, a line of chords or figures, a piano's two staves, a staff under an ossia"));
    if (voiceLanes(score, lane).length > 1) throw new Error(tr("A staff with a second voice cannot be condensed: each staff must hold one voice"));
    if (versesOf(staff) > 0) throw new Error(COMBINE_WORDS());
    if (staff.id || staff.events.some((ev) => ev.cross)) throw new Error(COMBINE_CROSS());
    if (staff.events.some((ev) => ev.cue)) throw new Error(tr("A staff with cue notes cannot be condensed"));
  }
  const clefs = (staff) => JSON.stringify([staff.clef, staff.clefs ?? []]);
  if (clefs(one) !== clefs(two)) throw new Error(tr("These staves are in different clefs: two parts on one staff read the same clef"));
  const keys = (staff) => JSON.stringify([staff.key ?? null, staff.mode ?? null, staff.keys ?? null]);
  if (keys(one) !== keys(two)) throw new Error(tr("These staves are in different keys: two parts on one staff read the same key"));
  if (transpositionOf(one) !== transpositionOf(two)) throw new Error(tr("These instruments are not written in the same transposition: they cannot share a staff"));
  const metres = (staff) => JSON.stringify([staff.time ?? null, staff.times ?? null, staff.shownTime ?? null]);
  if (metres(one) !== metres(two) || Math.abs(lengthOf(one) - lengthOf(two)) > 1e-6) throw new Error(tr("These staves do not have the same bars: two parts on one staff keep the same metre and the same length"));
  if (JSON.stringify(staffSettings(one)) !== JSON.stringify(staffSettings(two))) throw new Error(tr("These staves are not set alike (their size, their lines, what their \\with says): make them alike before condensing them"));
  // A group must hold both or neither: the staff they share is in one place.
  const inside = (g, k) => k >= g.first && k <= g.last;
  if ((score.groups ?? []).some((g) => inside(g, n) !== inside(g, n + 1))) throw new Error(tr("These staves are in different groups: put them in the same group before condensing them"));
  // The variables their music is written in, named after them, and no other's name.
  const taken = new Set(score.staves.flatMap((staff) => staff.combine?.names ?? []).filter(Boolean));
  for (const text of score.defs ?? []) taken.add(/^([A-Za-z_]+)/.exec(text)?.[1]);
  const names = [variableName(one.name, 1), variableName(two.name, 2)];
  if (names[0] === names[1]) names[1] = variableName("", 2);
  names.forEach((name, k) => {
    while (taken.has(names[k]) || names.indexOf(names[k]) !== k) names[k] += "x";
    taken.add(names[k]);
  });
  // What each desk was, for its part and for Split.
  score.meta = { ...(score.meta ?? {}) };
  score.meta.desks = { ...(isPlain(score.meta.desks) ? score.meta.desks : {}), [u]: { names: [one.name || "", two.name || ""], shorts: [one.short || "", two.short || ""], instruments: [one.instrument || "", two.instrument || ""] } };
  one.combine = { names };
  // What it prints over a part alone and both as one, after what its \\with says already.
  const labels = [words.one ?? "1.", words.two ?? "2.", words.both ?? "a2"].map((text, k) => `${COMBINE_LABELS[k]} = ${quote(text)}`).join(" ");
  one.withMore = [withoutLabels(one.withMore), labels].filter(Boolean).join(" ");
  one.name = condensedName(one.name || "", two.name || "");
  one.short = condensedName(one.short || "", two.short || "");
  score.staves[v] = { voice: 2, events: two.events };
  score.groups = (score.groups ?? []).map((g) => ({ ...g, first: g.first > n ? g.first - 1 : g.first, last: g.last > n ? g.last - 1 : g.last }));
  return u;
}

/**
 * The staff of two parts of lane `s` (\\partCombine) split in two staves,
 * part I above part II, each with every note and rest of its part: what
 * `condenseStaves` did undone — their names and sounds as they were — or,
 * for a staff written so, each named after it. Answers the two lanes.
 */
export function splitStaves(score, s) {
  refuseRaw(score, s);
  const u = upperOf(score, s);
  if (!isCombined(score, u)) throw new Error(tr("This staff holds one part: only a staff of two parts splits into two staves"));
  const v = laneOfVoice(score, u, 2);
  const one = score.staves[u];
  const n = staffNumber(score, u);
  const kept = desksKept(score.meta?.desks?.[String(u)]) ?? {};
  const names = deskNames(score, u);
  const shorts = kept.shorts ?? (one.short ? [`${one.short} 1`, `${one.short} 2`] : ["", ""]);
  const instruments = kept.instruments ?? [one.instrument, one.instrument];
  // A staff of one part prints no "1.", "2." or "a2": its \\with as it was before condensing.
  const more = withoutLabels(one.withMore);
  if (more) one.withMore = more;
  else delete one.withMore;
  const settings = structuredClone(staffSettings(one));
  // How the two were set together is said no more; the rest is each staff's as it was.
  const plain = (events) => events.map((ev) => {
    const { combineMode, ...rest } = ev;
    return rest;
  });
  score.staves[v] = { name: names[1], short: shorts[1], instrument: instruments[1] || one.instrument, ...settings, events: plain(score.staves[v].events) };
  delete one.combine;
  Object.assign(one, { name: names[0], short: shorts[0], instrument: instruments[0] || one.instrument, events: plain(one.events) });
  if (isPlain(score.meta?.desks)) {
    const { [String(u)]: gone, ...others } = score.meta.desks;
    score.meta = { ...score.meta, desks: others };
    if (!Object.keys(others).length) delete score.meta.desks;
  }
  score.groups = (score.groups ?? []).map((g) => ({ ...g, first: g.first > n ? g.first + 1 : g.first, last: g.last >= n ? g.last + 1 : g.last }));
  return [u, v];
}

/**
 * Bars `a`…`b` of lane `s`'s staff divided in two (divisi): its first
 * voice keeps the upper notes of each chord and a second voice takes the
 * lower ones — a note alone is played by both — "div." over the first note
 * and "unis." over the first one after the bars. `words`: those two, as the
 * page's language writes them. Refused where a second voice plays already.
 */
export function divisi(score, s, a, b, words = {}) {
  const u = upperOf(score, s);
  const staff = score.staves[u];
  if (!staff) throw new Error(tr("no such staff"));
  refuseRaw(score, u);
  if (isCombined(score, u)) throw new Error(tr("This staff holds two parts already: set them apart over the selection instead (Format ▸ Two parts: apart)"));
  if (staff.autoChange || staff.drums || staff.tab || staff.chords || staff.figures) throw new Error(tr("A divisi is written on a staff of notes"));
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  if (from < 0 || to >= barsOf(score)) throw new Error(tr("no such bar"));
  const t0 = barStart(score, from);
  const t1 = barStart(score, to + 1);
  const span = (lane) => {
    const at = starts(score.staves[lane]);
    const i = at.findIndex((t) => Math.abs(t - t0) < 1e-6);
    let j = at.findIndex((t) => t >= t1 - 1e-6);
    if (j < 0) j = at.length;
    const whole = i >= 0 && j > i && Math.abs((at[j] ?? lengthOf(score.staves[lane])) - t1) < 1e-6;
    if (!whole) throw new Error(tr("A note crosses the selection's first or last bar line: select whole bars"));
    return [i, j];
  };
  const [i, j] = span(u);
  const played = staff.events.slice(i, j);
  if (!played.some((ev) => !ev.rest)) throw new Error(tr("These bars hold no note to divide"));
  const had = voiceLanes(score, u).length;
  if (had > 1) {
    const [i2, j2] = span(u + 1);
    if (sounding(score.staves[u + 1].events.slice(i2, j2))) throw new Error(tr("A second voice plays in these bars already"));
  } else addVoice(score, u, 2);
  const lower = score.staves[u + 1];
  const [i2, j2] = span(u + 1);
  // The second voice: the bars' rhythm, the lower notes; what is said once for the staff stays with the first.
  const tuplets = new Map();
  const second = played.map((ev) => {
    const low = ev.pitches.length > 1 ? sortPitches(ev.pitches).slice(0, Math.floor(ev.pitches.length / 2)) : ev.pitches;
    const copy = makeEvent({ rest: ev.rest, pitches: structuredClone(low), base: ev.base, dots: ev.dots, tie: ev.tie, slurStart: ev.slurStart, slurEnd: ev.slurEnd, arts: [...ev.arts], ...(ev.scale ? { scale: [...ev.scale] } : {}) });
    if (ev.tuplet) {
      if (!tuplets.has(ev.tuplet.id)) tuplets.set(ev.tuplet.id, newId());
      copy.tuplet = { ...structuredClone(ev.tuplet), id: tuplets.get(ev.tuplet.id) };
    }
    return copy;
  });
  lower.events.splice(i2, j2 - i2, ...second);
  for (const ev of played) {
    if (ev.pitches.length < 2) continue;
    const gone = sortPitches(ev.pitches).slice(0, Math.floor(ev.pitches.length / 2)).map((p) => p.d);
    ev.pitches = sortPitches(ev.pitches).slice(Math.floor(ev.pitches.length / 2));
    for (const field of ["fingers", "forced", "cautionary", "harmonics"]) {
      if (ev[field]) ev[field] = ev[field].filter((x) => !gone.includes(typeof x === "object" ? x.head : x));
    }
  }
  const say = (ev, text) => {
    if (ev && !ev.texts.some((t) => t.text === text)) ev.texts = [...ev.texts, { text, dir: -1 }];
  };
  const [div, unis] = [words.div ?? "div.", words.unis ?? "unis."];
  // After bars divided already, the division goes on: their "unis." goes, and no second "div." is said.
  const first = played.find((ev) => !ev.rest);
  if (first.texts.some((t) => t.text === unis)) first.texts = first.texts.filter((t) => t.text !== unis);
  else say(first, div);
  // Before bars divided already, the same: they have their "div.", which goes.
  const next = staff.events.slice(j).find((ev) => !ev.rest);
  const after = lower.events[i2 + second.length];
  if (after && !after.rest && next?.texts.some((t) => t.text === div)) next.texts = next.texts.filter((t) => t.text !== div);
  else say(next, unis);
  return u + 1;
}

const COMBINE_VOICES = () => tr("A \\partCombine staff holds its two parts, part I and part II: no other voice");
const AUTO_VOICES = () => tr("\\autoChange spreads one voice over the piano's two staves: it holds no other voice");
const AUTO_CLEFS = () => tr("\\autoChange keeps its staves' clefs, treble over bass");
export const AUTO_CROSS = () => tr("\\autoChange sends its notes from one staff to the other itself");
export const COMBINE_CROSS = () => tr("The parts of \\partCombine stay on their staff");
export const COMBINE_WORDS = () => tr("Words go under a staff of one part: not under \\partCombine or \\autoChange");

/** How the two parts are set at event `i` of lane `s`, a \\partCombine staff's: a COMBINE_MODES name. */
export function combineModeAt(score, s, i) {
  if (!isCombined(score, s)) return "automatic";
  const [one, two] = [1, 2].map((voice) => score.staves[laneOfVoice(score, s, voice)]);
  return combineModeIn(combineModes(one.events, two.events), starts(score.staves[s])[i] ?? 0);
}

/**
 * The two parts of lane `s`'s staff set as `mode` says (COMBINE_MODES) over
 * events `a`…`b` of that lane — two voices, one note marked "a2", one part
 * alone marked "Solo", or as the notes ask — and as they were after them.
 * Part I says it, from its first note in the selection.
 */
export function setCombineMode(score, s, a, b, mode) {
  if (!COMBINE_MODES[mode]) throw new Error(tr("two parts on a staff are set as the notes ask, apart, as a chord, a2, or one of them solo"));
  if (!isCombined(score, s)) throw new Error(tr("This staff holds one part: condense it with the staff below first (Format ▸ Condense with the staff below)"));
  const [lane, from, to] = laneRange(score, s, a, b);
  const [one, two] = [1, 2].map((voice) => score.staves[laneOfVoice(score, s, voice)]);
  gatherModes(one, two);
  const t0 = starts(lane)[from];
  const t1 = starts(lane)[to] + ticksOf(lane.events[to]);
  const at = starts(one);
  const first = at.findIndex((t) => t >= t0 - 1e-6);
  if (first < 0 || at[first] >= t1 - 1e-6) throw new Error(tr("Part I starts no note in the selection: select from a note of part I on"));
  let next = at.findIndex((t) => t >= t1 - 1e-6);
  if (next < 0) next = one.events.length;
  const after = markerAt(one, next, "combineMode");
  for (let k = first; k < next; k++) delete one.events[k].combineMode;
  one.events[first].combineMode = mode;
  if (one.events[next] && one.events[next].combineMode == null) one.events[next].combineMode = after;
  tidyMarkers(one, "combineMode");
}

/** The item drawn for item `k` of `toLilyPond`: itself, or the one a note drawn once for both parts stands for. */
export function drawnItem(items, k) {
  const it = items[k];
  return it?.hidden && it.partner != null ? it.partner : k;
}

/**
 * How bar `b` of its own length is written, when it is one a \\time or a
 * \\partial made: { kind: "time", pos, time } — the \\time where it was, in
 * the first staff, the next bar's metre; or { kind: "partial", pos, ticks };
 * null for a cadenza or a bar a bar line ends.
 */
export function oddBarWriting(score, b) {
  return isOddBar(score, b) ? oddWriting(score, b) : null;
}
