// Edits on the notes: one event, ottava lines, stems and beams, notes on
// the other staff, fingerings, graces and tremolos, ranges, the score's
// settings, signs moved by hand, sharing and refusals.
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
    language, tr,
  },
  {
    ARPEGGIO_STYLES, ARTICULATION_FAMILIES, BREATHS, DEFAULT_BPM, FERMATAS, GRACES, PEDALS, SCRIPTS, TREMOLOS,
    TREMOLO_PAIRS, WHOLE, barAt, barStart, followHeads, isChords, isFigures, isLower, keyOf, midiKey, moveGraceTo,
    movePitch, nearestPitch, notated, noteOf, reachable, refuseDrums, refuseRaw, refuseRawBars, setPitches, sortPitches,
    staffKeyAt, starts, ticksOf, tupletGroup, upperOf,
  },
  {
    DRUMS, INSTRUMENTS, MORE_DRUMS, M_TICKS, barLength, barsOf, changeAt, cloneEvent, isOddBar, laneRests,
    lengthOf, makeEvent, newId, rests, setChange, spellDuration, tempoMarks, timeAt,
  },
  {
    JUMPS, META_KEYS, SHAPE_NOTES, TWEAKS, chordmodeOf, commandAt, crossOf, eventText, figuresOf, handBeams,
    isReviewId, lyricsLane, lyricsVoiceOf, markerAt, metaLines, readMetaLines, repeatEnd, skipBlank, staffLanes,
    staffNumber, tremoloPairAt, tweakAt, versesOf, voiceLanes, voiceOf,
  },
  {
    shiftMetaLanes,
  },
  {
    fromParsed, passedOverAll, putSyllable, shortList, staffId, tidyMarkers,
  },
  {
    heardAt, intoPass, isCombined, passesThrough, playedAt,
  },
  {
    SCALED_METRE, cut, eventAt, isScaled, movePartBreaks, pitchedNote, refuseScaled, sameNote, tidy, tupletBounds,
    write,
  },
  {
    AUTO_CROSS, COMBINE_CROSS, COMBINE_WORDS, barLists, isAutoChange, laneRange, lyricsBackToFirst, repeatAt,
    tempoAt,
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
  /** @type {Promise<typeof import("./model-staves.js")>} */ (import(`./model-staves.js${V}`)),
]);

/** A pickup's length in ticks from its value as \\partial writes it: "4", "8.", "8*3"; 0 for "" (none). */
export function pickupOf(text) {
  const value = String(text ?? "").trim();
  if (!value) return 0;
  const match = /^(1|2|4|8|16|32|64|128)(\.*)(?:\*(\d+))?$/.exec(value);
  if (!match) throw new Error(tr("a pickup is a duration, like 4, 8. or 8*3"));
  return notated(Number(match[1]), match[2].length) * Number(match[3] ?? 1);
}

/**
 * The first bar made a pickup `ticks` long (0: a full bar again). The bars
 * after it keep their music and their numbers in the score; a pickup is
 * the end of a bar, so a shorter one loses the start of the first bar,
 * which must be rests, and a longer one gets rests before its music.
 */
export function setPickup(score, ticks) {
  refuseRawBars(score);
  if (score.staves.some((_, s) => isScaled(score, s))) throw new Error(SCALED_METRE());
  const full = (WHOLE * score.time[0]) / score.time[1];
  if (!Number.isInteger(ticks) || ticks < 0 || ticks % (WHOLE / 128) !== 0) throw new Error(tr("a pickup is a whole number of 128ths"));
  if (ticks >= full) throw new Error(tr("a pickup is shorter than a bar of {metre}", { metre: `${score.time[0]}/${score.time[1]}` }));
  const was = barLength(score, 0);
  const now = ticks || full;
  if (now === was) return;
  const work = structuredClone(score);
  work.pickup = ticks || 0;
  if (!work.pickup) delete work.pickup;
  for (const staff of work.staves) {
    if (now < was) {
      const from = cut(score, staff, was - now);
      const at = starts(staff);
      if (from !== was - now || staff.events.some((ev, k) => at[k] < from && (!ev.rest || ev.tuplet))) throw new Error(tr("the first bar's start holds notes: a shorter pickup would lose them"));
      staff.events = staff.events.filter((_, k) => at[k] >= from);
    } else {
      staff.events.unshift(...rests(work, 0, now - was));
    }
    tidy(work, staff);
  }
  if (!work.pickup) delete score.pickup;
  Object.assign(score, work);
}

/** When `t` sounds, in seconds, with the tempo changes on the way (100 a quarter when none is set). */
export function secondsAt(score, t) {
  const marks = [{ at: 0, tempo: score.tempo }, ...tempoMarks(score).filter((m) => m.tempo.bpm).map((m) => ({ at: barStart(score, m.bar) + m.pos, tempo: tempoAt(score, m.bar, m.pos) }))];
  let sec = 0;
  let bpm = score.tempo?.bpm || DEFAULT_BPM;
  let base = score.tempo?.base || 4;
  let from = 0;
  for (const m of marks.slice(1)) {
    if (m.at >= t) break;
    sec += ((m.at - from) / M_TICKS(base)) * (60 / bpm);
    from = m.at;
    bpm = m.tempo.bpm || bpm;
    base = m.tempo.base || base;
  }
  return sec + ((t - from) / M_TICKS(base)) * (60 / bpm);
}

/** The time (ticks) sounding at `sec`: secondsAt backwards. */
export function ticksAtSeconds(score, sec) {
  let lo = 0;
  let hi = Math.max(WHOLE, ...score.staves.map(lengthOf));
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (secondsAt(score, mid) < sec) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** A new score: one staff of four empty bars. */
export function newScore(fields = {}) {
  const score = { header: { title: "Untitled", composer: "" }, key: 0, time: [4, 4], tempo: null, group: "none", staves: [], repeats: [], ...fields };
  score.staves.push({ name: "", short: "", instrument: "acoustic grand", clef: "treble", events: rests(score, 0, barStart(score, 4)) });
  return score;
}

// The scores "New" starts from: their staves, by instrument name (a
// staff's own name when it differs), and how the staves are grouped.
// A piano is two staves in a brace, the piano's name on the brace;
// `about` says what the template holds when its staves' names do not.
const PIANO = [{ instrument: "Piano", clef: "treble", piano: true }, { instrument: "Piano", clef: "bass", piano: true }];
export const TEMPLATES = [
  { id: "blank", name: "Blank", about: "One empty staff", staves: [{ instrument: "Piano", clef: "treble", unnamed: true }], group: "none" },
  { id: "piano", name: "Piano", about: "Two staves in a brace", staves: PIANO, group: "none" },
  { id: "voice-piano", name: "Voice and piano", staves: [{ instrument: "Voice" }, ...PIANO], group: "none" },
  { id: "lead-sheet", name: "Lead sheet", about: "A melody, for chord symbols and lyrics", staves: [{ instrument: "Voice", name: "Melody", short: "", unnamed: true }], group: "none" },
  { id: "satb", name: "Choir (SATB)", staves: [{ instrument: "Soprano" }, { instrument: "Alto" }, { instrument: "Tenor" }, { instrument: "Bass" }], group: "choir" },
  { id: "satb-piano", name: "Choir and piano", staves: [{ instrument: "Soprano" }, { instrument: "Alto" }, { instrument: "Tenor" }, { instrument: "Bass" }, ...PIANO], group: "none", choir: [0, 3] },
  { id: "string-quartet", name: "String quartet", staves: [{ instrument: "Violin", name: "Violin I", short: "Vl. I" }, { instrument: "Violin", name: "Violin II", short: "Vl. II" }, { instrument: "Viola" }, { instrument: "Cello" }], group: "bracket" },
  { id: "wind-quintet", name: "Wind quintet", staves: [{ instrument: "Flute" }, { instrument: "Oboe" }, { instrument: "Clarinet in B♭" }, { instrument: "Horn in F" }, { instrument: "Bassoon" }], group: "bracket" },
  { id: "guitar", name: "Guitar", about: "Treble clef an octave down", staves: [{ instrument: "Guitar" }], group: "none" },
  { id: "band", name: "Rock band", staves: [{ instrument: "Voice" }, { instrument: "Electric guitar" }, { instrument: "Bass guitar" }, { instrument: "Drum kit" }], group: "bracket" },
  { id: "drums", name: "Drum kit", about: "One drum staff, General MIDI kit", staves: [{ instrument: "Drum kit" }], group: "none" },
];

/**
 * A new score from template `id`, with its settings: title, composer,
 * key (fifths), time ([n, d]), bpm (0 for none), bars, and a pickup (ticks,
 * 0 for none): a short bar before the `bars` full ones.
 */
export function fromTemplate(id, { title = "Untitled", composer = "", key = 0, time = [4, 4], bpm = 0, bars = 8, pickup = 0 } = {}) {
  const template = TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error(tr("no such template"));
  if (!Number.isInteger(bars) || bars < 1 || bars > 500) throw new Error(tr("a score has 1 to 500 bars"));
  if (!Number.isInteger(key) || key < -7 || key > 7) throw new Error(tr("no such key"));
  // A drum kit alone has no key.
  const drumsOnly = template.staves.every((spec) => spec.instrument === "Drum kit");
  const score = { header: { title: title || "Untitled", composer }, key: drumsOnly ? 0 : key, time, tempo: bpm > 0 ? { text: "", base: 4, bpm } : null, group: template.group, groups: [], staves: [], repeats: [], changes: [] };
  if (pickup) {
    if (!Number.isInteger(pickup) || pickup < 0 || pickup >= (WHOLE * time[0]) / time[1]) throw new Error(tr("a pickup is shorter than a bar of {metre}", { metre: `${time[0]}/${time[1]}` }));
    score.pickup = pickup;
  }
  const length = barStart(score, pickup ? bars + 1 : bars);
  template.staves.forEach((spec) => {
    const it = INSTRUMENTS.find((x) => x.name === spec.instrument);
    const named = !spec.unnamed && !spec.piano && template.staves.length > 1;
    const staff = { name: named ? spec.name ?? it.name : "", short: named ? spec.short ?? it.short : "", instrument: it.drums ? "" : it.sound, clef: spec.clef ?? it.clef ?? "treble", events: rests(score, 0, length) };
    if (it.drums) staff.drums = true;
    score.staves.push(staff);
  });
  const first = template.staves.findIndex((spec) => spec.piano);
  if (first >= 0) {
    const name = template.staves.length > 2 ? "Piano" : "";
    score.groups.push({ kind: "brace", first, last: first + 1, name, short: name ? "Pno." : "" });
  }
  if (template.choir) score.groups.push({ kind: "choir", first: template.choir[0], last: template.choir[1], name: "", short: "" });
  return score;
}

/** Event `i` given pitch `p` (a key played): a rest becomes that note, `add` adds it to the chord, else it replaces head `head` (the lowest). */
export function setPitch(score, s, i, p, add = false, head = -1) {
  refuseDrums(score, s);
  const ev = noteOf(score, s, i);
  if (!reachable(p)) throw new Error(tr("that is as far as it goes"));
  if (ev.rest) {
    Object.assign(ev, { rest: false, pitches: [{ ...p }] });
    return;
  }
  if (add) {
    if (!ev.pitches.some((q) => midiKey(q.d, q.alter) === midiKey(p.d, p.alter))) setPitches(score, s, i, sortPitches([...ev.pitches, p]));
    return;
  }
  const k = head >= 0 && head < ev.pitches.length ? head : 0;
  const now = ev.pitches.map((q, j) => (j === k ? p : q));
  followHeads(ev, ev.pitches, now);
  setPitches(score, s, i, sortPitches(now));
}

export function setAlter(score, s, i, alter, head = -1) {
  refuseDrums(score, s);
  const ev = noteOf(score, s, i);
  if (ev.rest) throw new Error(tr("select a note"));
  setPitches(score, s, i, ev.pitches.map((p, k) => (head < 0 || k === head ? { d: p.d, alter: Math.max(-2, Math.min(2, alter)) } : p)));
}

/** A note — or one head of a chord — taken away; a note becomes a rest of its length. */
export function remove(score, s, i, head = -1) {
  const ev = noteOf(score, s, i);
  if (ev.rest) return;
  if (head >= 0 && ev.pitches.length > 1) {
    // Its fingering goes with it.
    if (ev.fingers) ev.fingers = ev.fingers.filter((f) => f.head !== ev.pitches[head].d);
    if (ev.fingers?.length === 0) delete ev.fingers;
    ev.pitches = ev.pitches.filter((_, k) => k !== head);
    return;
  }
  Object.assign(ev, { rest: true, pitches: [], tie: false, slurStart: false, slurEnd: false, arts: [], lyric: null, graces: [], grace: null, arpeggio: false, gliss: false, tremolo: 0 });
  delete ev.arpStyle;
  delete ev.tremPair;
  // A rest takes no fingering, and no phrasing slur starts or ends on it; no accidental, no tie let ring.
  delete ev.fingers;
  delete ev.afterGraces;
  delete ev.afterAt;
  delete ev.phraseStart;
  delete ev.phraseDir;
  delete ev.slurDir;
  delete ev.phraseEnd;
  delete ev.forced;
  delete ev.cautionary;
  delete ev.harmonics;
  delete ev.lv;
  delete ev.repeatTie;
  delete ev.cross;
  delete ev.fret;
  delete ev.fretBelow;
  const prev = score.staves[s].events[i - 1];
  if (prev && prev.tie) prev.tie = false;
  tidy(score, score.staves[s]);
}

/** Event `i` written with another value: shorter leaves a rest, longer writes over what follows. */
export function setDuration(score, s, i, base, dots) {
  refuseScaled(score, s);
  const staff = score.staves[s];
  const ev = noteOf(score, s, i);
  if (ev.tuplet) throw new Error(tr("the notes of a tuplet keep their value: remove the tuplet first"));
  const t = starts(staff)[i];
  const { id, base: _b, dots: _d, ...content } = ev;
  return write(score, s, t, notated(base, dots), content);
}

/** A tie from event `i` to the next note, or none. */
export function toggleTie(score, s, i) {
  const ev = noteOf(score, s, i);
  if (ev.rest) throw new Error(tr("only a note is tied"));
  const next = score.staves[s].events[i + 1];
  if (!ev.tie && (!next || next.rest)) throw new Error(tr("a tie goes to the next note"));
  // A tie joins the same pitches: the next note takes this one's.
  if (!ev.tie) next.pitches = ev.pitches.map((p) => ({ ...p }));
  ev.tie = !ev.tie;
}

/** A line from event `a` to event `b` over the fields `start` and `end` (a slur's, a phrasing slur's); see toggleSlur. */
function toggleLine(events, a, b, start, end, name) {
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  if (from === to) {
    const ev = events[from];
    if (ev[start] || ev[end]) {
      // On a note a slur starts or ends at: the slur goes, both its ends.
      const open = ev[start] ? from : events.slice(0, from).findLastIndex((e) => e[start]);
      const close = ev[end] ? from : events.findIndex((e, k) => k > from && e[end]);
      if (open >= 0) events[open][start] = false;
      if (close >= 0) events[close][end] = false;
      return;
    }
    // One note: slurred to the next one, as MuseScore does.
    const next = events.findIndex((e, k) => k > from && !e.rest);
    if (ev.rest || next < 0) throw new Error(name === "slur" ? tr("a slur goes from a note to a later note") : tr("a phrasing slur goes from a note to a later note"));
    ev[start] = true;
    events[next][end] = true;
    return;
  }
  if (events[from].rest || events[to].rest) throw new Error(name === "slur" ? tr("a slur goes from a note to a note") : tr("a phrasing slur goes from a note to a note"));
  events[from][start] = !events[from][start];
  events[to][end] = events[from][start];
}

/** A slur from event `a` to event `b`; on one note, takes away the slurs it starts or ends. */
export function toggleSlur(score, s, a, b) {
  const events = score.staves[s].events;
  toggleLine(events, a, b, "slurStart", "slurEnd", "slur");
  for (const ev of events) if (!ev.slurStart) delete ev.slurDir;
}

/**
 * The slur from event `a` to event `b` over the notes (`dir` 1) or under
 * them (-1), written `^(` or `_(` (#467). A slur already starting on the
 * first note turns to that side, or back to the engraver's choice when it
 * is there already; with none, one is drawn, as toggleSlur draws it.
 */
export function setSlurSide(score, s, a, b, dir) {
  const events = score.staves[s].events;
  const from = Math.min(a, b);
  // On one note, the slur it is in: the one started on it or before it.
  const open = events[from].slurStart ? from : a === b ? events.slice(0, from + 1).findLastIndex((e) => e.slurStart) : -1;
  const closes = open >= 0 && events.some((e, k) => k >= open && e.slurEnd && (a === b ? k >= from : true));
  if (open >= 0 && closes) {
    if (events[open].slurDir === dir) delete events[open].slurDir;
    else events[open].slurDir = dir;
    return;
  }
  toggleLine(events, a, b, "slurStart", "slurEnd", "slur");
  events[from].slurDir = dir;
}

/** A phrasing slur, `\(` … `\)`, from event `a` to event `b`: as toggleSlur, beside the slurs. */
export function togglePhrase(score, s, a, b) {
  const events = score.staves[s].events;
  toggleLine(events, a, b, "phraseStart", "phraseEnd", "phrasing slur");
  // Kept only where there is one: an event without carries no field.
  for (const ev of events) {
    if (!ev.phraseStart) delete ev.phraseStart;
    if (!ev.phraseEnd) delete ev.phraseEnd;
  }
}

// ---- Ottava lines -----------------------------------------------------------------
//
// `\ottava #n` stands before the event it starts on, as `ev.ottava` (n: 1
// 8va, 2 15ma, -1 8vb, -2 15mb, 0 the end of one). The notes keep the pitch
// they sound: an ottava changes where they are drawn, never what is played —
// LilyPond's own reading, and eui-score's MIDI.

export const OTTAVAS = [-2, -1, 0, 1, 2];

/** The ottava in force at event `i` of a lane: 0 when none. */
export function ottavaAt(staff, i) {
  return markerAt(staff, i, "ottava");
}

function tidyOttavas(staff) {
  tidyMarkers(staff, "ottava");
}

/** Where an ottava may go: on the first voice of a staff of notes. */
function ottavaLane(score, s) {
  if (!score.staves[s]) throw new Error(tr("no such staff"));
  refuseDrums(score, s);
  if (isLower(score, s)) throw new Error(tr("an ottava goes on the staff's first voice"));
  return score.staves[s];
}

/**
 * Events `a` to `b` under an ottava of `value` (see OTTAVAS), what follows
 * them as it was; when they are all under it already, taken out of it.
 */
export function setOttava(score, s, a, b, value) {
  if (!OTTAVAS.includes(value)) throw new Error(tr("an ottava is 8va, 15ma, 8vb or 15mb"));
  const staff = ottavaLane(score, s);
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  if (!staff.events[from] || !staff.events[to]) throw new Error(tr("no such note"));
  const after = ottavaAt(staff, to);
  const under = staff.events.slice(from, to + 1).every((_, k) => ottavaAt(staff, from + k) === value);
  for (let k = from; k <= to; k++) delete staff.events[k].ottava;
  staff.events[from].ottava = under ? 0 : value;
  const next = staff.events[to + 1];
  if (next && next.ottava == null) next.ottava = after;
  tidyOttavas(staff);
}

/** The ottava in force at event `i` ended there: the notes from it on drawn where they sound. */
export function endOttava(score, s, i) {
  const staff = ottavaLane(score, s);
  if (!staff.events[i]) throw new Error(tr("no such note"));
  if (ottavaAt(staff, i) === 0) throw new Error(tr("no ottava line here to end"));
  staff.events[i].ottava = 0;
  tidyOttavas(staff);
}

/**
 * The stems of events `a`…`b`: `dir` 1 up (\stemUp), -1 down (\stemDown), 0
 * as the voice or the engraver wants (\stemNeutral). What follows keeps the
 * stems it had.
 */
export function setStem(score, s, a, b, dir) {
  if (![-1, 0, 1].includes(dir)) throw new Error(tr("a stem goes up, down, or as the voice wants"));
  const [staff, from, to] = laneRange(score, s, a, b);
  const after = markerAt(staff, to, "stemDir");
  for (let k = from; k <= to; k++) delete staff.events[k].stemDir;
  staff.events[from].stemDir = dir;
  const next = staff.events[to + 1];
  if (next && next.stemDir == null) next.stemDir = after;
  tidyMarkers(staff, "stemDir");
}

/** The stem direction in force at event `i` of lane `s`: 1 up, -1 down, 0 the voice's. */
export function stemAt(score, s, i) {
  return markerAt(score.staves[s], i, "stemDir");
}

// ---- The side of the ties (#1128) ------------------------------------------------------------
//
// A tie arches the way its voice wants — over for a first voice, under for a
// second — unless \tieUp or \tieDown says otherwise, until \tieNeutral.
// The model keeps those three as the text writes them, among the commands
// before a note (`ev.before`); turning ties edits them there, as \stemUp
// turns stems.

const TIE_SIDES = ["\\tieDown", "\\tieNeutral", "\\tieUp"];
const tieSideOf = (command) => TIE_SIDES.indexOf(command) - 1;

/** The side of the ties in force at event `i` of lane `s`: 1 over, -1 under, 0 the voice's. */
export function tieAt(score, s, i) {
  const events = score.staves[s].events;
  for (let k = Math.min(i, events.length - 1); k >= 0; k--) {
    const said = (events[k].before ?? []).filter((c) => TIE_SIDES.includes(c));
    if (said.length) return tieSideOf(said[said.length - 1]);
  }
  return 0;
}

/** `ev.before` without its tie sides, the field dropped once empty. */
function dropTieSides(ev) {
  if (!ev?.before) return;
  ev.before = ev.before.filter((c) => !TIE_SIDES.includes(c));
  if (!ev.before.length) delete ev.before;
}

/** `command` written before event `ev`, after what is there already. */
function sayBefore(ev, command) {
  ev.before = [...(ev.before ?? []), command];
}

/**
 * The ties of events `a`…`b`: `dir` 1 over (\tieUp), -1 under (\tieDown),
 * 0 as the voice wants (\tieNeutral). What follows keeps the side it had.
 */
export function setTie(score, s, a, b, dir) {
  if (![-1, 0, 1].includes(dir)) throw new Error(tr("a tie goes over, under, or as the voice wants"));
  const [staff, from, to] = laneRange(score, s, a, b);
  const after = tieAt(score, s, to);
  const before = from > 0 ? tieAt(score, s, from - 1) : 0;
  for (let k = from; k <= to; k++) dropTieSides(staff.events[k]);
  if (dir !== before) sayBefore(staff.events[from], TIE_SIDES[dir + 1]);
  const next = staff.events[to + 1];
  if (next && !(next.before ?? []).some((c) => TIE_SIDES.includes(c)) && after !== dir) {
    sayBefore(next, TIE_SIDES[after + 1]);
  }
  tidyTieSides(staff);
}

/** A side written where it is in force already says nothing: taken away. */
function tidyTieSides(staff) {
  let side = 0;
  for (const ev of staff.events) {
    const said = (ev.before ?? []).filter((c) => TIE_SIDES.includes(c));
    if (!said.length) continue;
    const now = tieSideOf(said[said.length - 1]);
    dropTieSides(ev);
    if (now !== side) sayBefore(ev, TIE_SIDES[now + 1]);
    side = now;
  }
}

/** The beam written by hand event `i` is under, as `[first, last]`, or null. */
export function handBeamAt(score, s, i) {
  const staff = score.staves[s];
  const marks = handBeams(score, staff);
  let open = -1;
  for (let k = 0; k < marks.length; k++) {
    if (marks[k] === "[") open = k;
    if (marks[k] === "]" && open >= 0) {
      if (i >= open && i <= k) return [open, k];
      open = -1;
    }
  }
  return null;
}

/**
 * Events `a`…`b` under one beam written by hand (`[ ]`): the beams by hand
 * inside them joined; the same beam again takes it away. Its notes are an
 * eighth or shorter, in one bar and one tuplet, its ends notes.
 */
export function toggleBeam(score, s, a, b) {
  const [staff, a0, b0] = laneRange(score, s, a, b);
  const same = handBeamAt(score, s, a0);
  if (same && same[0] === a0 && same[1] === b0) {
    delete staff.events[a0].beamStart;
    delete staff.events[b0].beamEnd;
    return;
  }
  // The hand beams it reaches into are joined into it.
  const from = Math.min(a0, handBeamAt(score, s, a0)?.[0] ?? a0);
  const to = Math.max(b0, handBeamAt(score, s, b0)?.[1] ?? b0);
  if (from === to) throw new Error(tr("a beam joins two notes or more: select them"));
  const events = staff.events.slice(from, to + 1);
  const at = starts(staff);
  if (staff.events[from].rest || staff.events[to].rest) throw new Error(tr("a beam starts and ends on a note"));
  if (events.some((ev) => !ev.rest && ev.base < 8)) throw new Error(tr("only eighths and shorter notes are beamed"));
  if (barAt(score, at[from]) !== barAt(score, at[to])) throw new Error(tr("a beam stays in its bar"));
  if (events.some((ev) => tupletGroup(ev) !== tupletGroup(events[0]))) throw new Error(tr("a beam stays in its tuplet"));
  for (const ev of events) {
    delete ev.beamStart;
    delete ev.beamEnd;
  }
  staff.events[from].beamStart = true;
  staff.events[to].beamEnd = true;
}

/**
 * The beam written by hand broken before note `i`: what is before it one
 * beam, what is from it on another — a part of one note left unbeamed.
 */
export function breakBeam(score, s, i) {
  const [staff] = laneRange(score, s, i, i);
  const beam = handBeamAt(score, s, i);
  if (!beam) throw new Error(tr("this note's beam is the engraver's own: select the notes and beam them by hand (Alt+B) to break it"));
  if (beam[0] === i) throw new Error(tr("the beam starts on this note: select a note inside it"));
  const [first, last] = beam;
  delete staff.events[first].beamStart;
  delete staff.events[last].beamEnd;
  const notes = (a, b) => staff.events.slice(a, b + 1).filter((ev) => !ev.rest).length;
  // Before it: up to the last note before it.
  let end = i - 1;
  while (end > first && staff.events[end].rest) end--;
  if (notes(first, end) > 1) {
    staff.events[first].beamStart = true;
    staff.events[end].beamEnd = true;
  }
  let start = i;
  while (start < last && staff.events[start].rest) start++;
  if (notes(start, last) > 1) {
    staff.events[start].beamStart = true;
    staff.events[last].beamEnd = true;
  }
}

/** The spellings of a pitch, the same key on the piano: C♯ and D♭, E, F♭ and D𝄪 — its own first. */
export function spellings(p) {
  const key = midiKey(p.d, p.alter);
  const out = [{ ...p }];
  for (const d of [p.d + 1, p.d - 1, p.d + 2, p.d - 2]) {
    const alter = key - midiKey(d, 0);
    if (Math.abs(alter) <= 2) out.push({ d, alter });
  }
  // The plainest first after its own: fewer sharps or flats.
  return [out[0], ...out.slice(1).sort((x, y) => Math.abs(x.alter) - Math.abs(y.alter) || x.d - y.d)];
}

/** A pitch spelled the next way: C♯ is D♭, D♭ C♯; E is F♭, then D𝄪, then E. */
export function respell(p) {
  const all = spellings(p);
  return all[1] ?? all[0];
}

/** Notes `a`…`b` of lane `s` spelled the other way (cis ↔ des) — head `head` of a chord, or every head — with the notes tied to them. */
export function enharmonic(score, s, a, b, head = -1) {
  const [staff, from, to] = laneRange(score, s, a, b);
  refuseDrums(score, s);
  let done = 0;
  for (let i = from; i <= to; i++) {
    const ev = staff.events[i];
    if (ev.rest || (i > from && staff.events[i - 1].tie && sameNote(staff.events[i - 1], ev))) continue;
    const now = ev.pitches.map((p, k) => (head < 0 || from !== to || k === head ? respell(p) : p));
    followHeads(ev, ev.pitches, now);
    setPitches(score, s, i, sortPitches(now));
    done++;
  }
  if (!done) throw new Error(tr("select the notes to spell the other way"));
}

/**
 * The notes `a`…`b` of lane `s` drawn on the staff above (`dir` −1) or below
 * (1); when they are all there already, back on their own staff. Rests stay.
 */
export function setCross(score, s, a, b, dir) {
  refuseDrums(score, s);
  if (isAutoChange(score, s)) throw new Error(AUTO_CROSS());
  if (isCombined(score, s)) throw new Error(COMBINE_CROSS());
  const lanes = staffLanes(score);
  const other = lanes[staffNumber(score, s) + Math.sign(dir)];
  if (other == null) throw new Error(dir < 0 ? tr("there is no staff above to draw the notes on") : tr("there is no staff below to draw the notes on"));
  if (score.staves[other].drums) throw new Error(tr("notes are not drawn on a drum staff"));
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  const notes = score.staves[s].events.slice(from, to + 1).filter((ev) => !ev.rest);
  if (!notes.length) throw new Error(tr("select the notes to draw on the other staff"));
  const id = staffId(score, other);
  staffId(score, upperOf(score, s));
  const back = notes.every((ev) => crossOf(score, s, ev) === id);
  for (const ev of notes) {
    if (back) delete ev.cross;
    else ev.cross = id;
  }
}

// ---- Fingerings and string numbers ------------------------------------------------
//
// `ev.fingers`: `{ text, dir, head, circled }` each — `dir` -1 above (^), 1
// below (_), 0 where the engraver puts it (-); `head` the diatonic number of
// the chord's note it is written on, or null for the whole note; `circled` a
// string's number (`\3`), drawn in a circle.

/** Finger `text` (1–5) — or, `circled`, string `text` (1–6) — on note `i`, on head `head` of a chord; the same again takes it away. */
export function setFingering(score, s, i, text, { head = -1, circled = false } = {}) {
  const ev = pitchedNote(score, s, i);
  const figure = String(text);
  if (!(circled ? /^[1-6]$/ : /^[1-5]$/).test(figure)) throw new Error(circled ? tr("a string is 1 to 6") : tr("a finger is 1 to 5"));
  const d = head >= 0 && ev.pitches.length > 1 ? ev.pitches[head]?.d ?? null : null;
  const fingers = ev.fingers ?? [];
  const same = (f) => Boolean(f.circled) === circled && (f.head ?? null) === d;
  const had = fingers.filter(same);
  const kept = fingers.filter((f) => !same(f));
  if (!(had.length === 1 && had[0].text === figure)) kept.push({ text: figure, dir: had[0]?.dir ?? 0, head: d, circled });
  if (kept.length) ev.fingers = kept;
  else delete ev.fingers;
}

/** Note `i`'s fingerings and string numbers taken away. */
export function removeFingerings(score, s, i) {
  delete noteOf(score, s, i).fingers;
}

export function setDynamic(score, s, i, dynamic) {
  const ev = noteOf(score, s, i);
  ev.dynamic = ev.dynamic === dynamic ? null : dynamic;
}

/**
 * A hairpin opening at `a` and closing at `b` ("<" or ">"); on one event, toggles its start.
 * Over several events it spans all of them: a hairpin that started or ended between them is
 * taken away, or the new one would stop at that end (at the barline, when it is a bar's first
 * note). The first event keeps an end it carries — it closes the hairpin before — and the last
 * a start — it opens the one after.
 */
export function setHairpin(score, s, a, b, kind) {
  const events = score.staves[s].events;
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  const ev = events[from];
  // A hairpin set by hand is drawn as a wedge.
  delete ev.hairpinWords;
  if (ev.hairpin === kind && from === to) {
    ev.hairpin = null;
    return;
  }
  ev.hairpin = kind;
  if (to === from) return;
  for (const inside of events.slice(from + 1, to)) {
    inside.hairpin = null;
    inside.hairpinEnd = false;
    delete inside.hairpinWords;
  }
  events[to].hairpinEnd = true;
}

export function toggleArticulation(score, s, i, name) {
  const ev = noteOf(score, s, i);
  if (!SCRIPTS[name]) throw new Error(tr("no such articulation"));
  if (ev.rest && !FERMATAS.includes(name)) throw new Error(tr("select a note"));
  // One fermata on a note: another takes its place.
  if (FERMATAS.includes(name) && !ev.arts.includes(name)) for (const other of FERMATAS.filter((f) => ev.arts.includes(f))) toggleArticulation(score, s, i, other);
  ev.arts = ev.arts.includes(name) ? ev.arts.filter((a) => a !== name) : [...ev.arts, name];
  if (ev.artDirs?.[name] != null && !ev.arts.includes(name)) {
    delete ev.artDirs[name];
    if (!Object.keys(ev.artDirs).length) delete ev.artDirs;
  }
  // Its \\tweak goes with it.
  if (!ev.arts.includes(name) && ev.tweaks) {
    ev.tweaks = ev.tweaks.filter((x) => x.on !== `art:${name}`);
    if (!ev.tweaks.length) delete ev.tweaks;
  }
}

/** A breath mark (`kind`: "breathe" or "caesura") after event `i`; the same again takes it away. */
export function toggleBreath(score, s, i, kind = "breathe") {
  if (!BREATHS.includes(kind)) throw new Error(tr("a breath mark is breathe or caesura"));
  const ev = noteOf(score, s, i);
  if (ev.breath === kind) delete ev.breath;
  else ev.breath = kind;
}

/**
 * Note `i`'s accidental printed whatever the key and the bar say — `kind`
 * "forced" (cis!) or "cautionary" (cis?, in parentheses) — on head `head`
 * of a chord, or every head; again takes it away.
 */
export function toggleReminder(score, s, i, kind, head = -1) {
  if (!["forced", "cautionary"].includes(kind)) throw new Error(tr("an accidental is forced or cautionary"));
  const ev = pitchedNote(score, s, i);
  const heads = (head >= 0 && ev.pitches[head] ? [ev.pitches[head]] : ev.pitches).map((p) => p.d);
  const other = kind === "forced" ? "cautionary" : "forced";
  const on = heads.every((d) => (ev[kind] ?? []).includes(d));
  ev[kind] = on ? (ev[kind] ?? []).filter((d) => !heads.includes(d)) : [...new Set([...(ev[kind] ?? []), ...heads])];
  ev[other] = (ev[other] ?? []).filter((d) => !heads.includes(d));
  for (const field of [kind, other]) if (!ev[field].length) delete ev[field];
}

/** The pitch a step above `p` (`by` steps, down when negative), as the key at event `i` spells it. */
function stepFrom(score, s, i, p, by) {
  const q = movePitch(p, "step", by, keyOf(score, s, starts(score.staves[s])[i]));
  if (!reachable(q)) throw new Error(tr("that is as far as it goes"));
  return q;
}

/**
 * Grace notes of `kind` (see GRACES) before note `i`: a note without any
 * gets one, a step above its top note; a note with grace notes of that kind
 * loses them; of another kind, they change kind.
 */
export function setGrace(score, s, i, kind) {
  if (!GRACES.includes(kind)) throw new Error(tr("no such grace note"));
  const ev = pitchedNote(score, s, i);
  if (ev.tuplet) throw new Error(tr("a note in a tuplet takes no grace note"));
  if (ev.graces.length && ev.grace === kind) {
    Object.assign(ev, { graces: [], grace: null });
    return;
  }
  if (!ev.graces.length) {
    const top = ev.pitches[ev.pitches.length - 1];
    ev.graces = [{ pitches: [stepFrom(score, s, i, top, 1)], base: kind === "grace" ? 16 : 8, dots: 0 }];
  }
  ev.grace = kind;
}

/** One more grace note before note `i`, a step above the last one: two or more are sixteenths. */
export function addGrace(score, s, i) {
  const ev = pitchedNote(score, s, i);
  if (!ev.graces.length) return setGrace(score, s, i, "acciaccatura");
  if (ev.graces.length >= 8) throw new Error(tr("eight grace notes at most"));
  const last = ev.graces[ev.graces.length - 1];
  const p = stepFrom(score, s, i, last.pitches[last.pitches.length - 1], 1);
  // A tie goes from the last grace note into the note: the one added after it ends it (#1102).
  const untied = ev.graces.map(({ tie, ...g }) => g);
  ev.graces = [...untied, { pitches: [p], base: 16, dots: 0 }].map((g) => ({ ...g, base: Math.max(g.base, 16) }));
}

/** Grace note `k` before note `i` (the last when `k` is null), and the note: refused when there is none. */
function graceOf(score, s, i, k) {
  const ev = pitchedNote(score, s, i);
  if (!ev.graces.length) throw new Error(tr("this note has no grace note"));
  const at = k == null ? ev.graces.length - 1 : k;
  const g = ev.graces[at];
  if (!g) throw new Error(tr("no such grace note"));
  return { ev, g, at };
}

/** Grace note `k` before note `i` (the last by default) moved by `by` steps (or semitones with `how` "semitone", octaves with "octave"). */
export function moveGrace(score, s, i, how, by, k = null) {
  const { g } = graceOf(score, s, i, k);
  const moved = g.pitches.map((p) => movePitch(p, how, by, keyOf(score, s, starts(score.staves[s])[i])));
  if (!moved.every(reachable)) throw new Error(tr("that is as far as it goes"));
  moveGraceTo(g, moved);
  g.pitches = sortPitches(g.pitches);
}

// ---- One grace note at a time (#1129) ----------------------------------------------------------
//
// A grace note selected on its own takes what a note takes: a letter, an
// accidental, a value, Delete; one more after it. `k` counts them from the
// first before the note.

/** Grace note `k` before note `i` given step `step` (C = 0 … B = 6), near where it was, in the key. */
export function graceLetter(score, s, i, k, step) {
  const { g } = graceOf(score, s, i, k);
  const top = g.pitches[g.pitches.length - 1];
  const p = nearestPitch(step, top.d, keyOf(score, s, starts(score.staves[s])[i]));
  if (!reachable(p)) throw new Error(tr("that is as far as it goes"));
  moveGraceTo(g, sortPitches([...g.pitches.slice(0, -1).filter((q) => q.d !== p.d), p]));
}

/** Grace note `k` before note `i` given the accidental `alter` (−2 … 2), on all its heads. */
export function setGraceAlter(score, s, i, k, alter) {
  if (![-2, -1, 0, 1, 2].includes(alter)) throw new Error(tr("no such accidental"));
  const { g } = graceOf(score, s, i, k);
  g.pitches = g.pitches.map((p) => ({ ...p, alter }));
}

/** Grace note `k` before note `i` given the value `base` (8, 16 or 32: an eighth, a sixteenth, a thirty-second). */
export function setGraceValue(score, s, i, k, base) {
  if (![8, 16, 32].includes(base)) throw new Error(tr("a grace note is an eighth, a sixteenth or a thirty-second"));
  const { g } = graceOf(score, s, i, k);
  g.base = base;
  g.dots = 0;
}

/** Grace note `k` before note `i` taken away; the note keeps the others (none left: no grace note). */
export function removeGrace(score, s, i, k) {
  const { ev, at } = graceOf(score, s, i, k);
  const tiedLast = ev.graces[ev.graces.length - 1].tie && at === ev.graces.length - 1;
  ev.graces = ev.graces.filter((_, j) => j !== at);
  if (!ev.graces.length) {
    ev.grace = null;
    return;
  }
  // The tie into the note goes from the last grace note (#1102): it moves to the one now last.
  if (tiedLast) ev.graces[ev.graces.length - 1].tie = true;
}

/** One more grace note right after grace note `k` before note `i`, a step above it; answers its index. */
export function addGraceAfter(score, s, i, k) {
  const { ev, g, at } = graceOf(score, s, i, k);
  if (ev.graces.length >= 8) throw new Error(tr("eight grace notes at most"));
  const p = stepFrom(score, s, i, g.pitches[g.pitches.length - 1], 1);
  const last = at === ev.graces.length - 1;
  const tie = last && g.tie;
  const added = { pitches: [p], base: 16, dots: 0, ...(tie ? { tie: true } : {}) };
  const graces = ev.graces.map(({ ...one }) => one);
  if (tie) delete graces[at].tie;
  graces.splice(at + 1, 0, added);
  ev.graces = graces.map((one) => ({ ...one, base: Math.max(one.base, 16) }));
  return at + 1;
}

/** The tie from the last grace note into note `i`, on or off (#1102): only the last one ties into the note. */
export function toggleGraceTie(score, s, i, k) {
  const { ev, g, at } = graceOf(score, s, i, k);
  if (at !== ev.graces.length - 1) throw new Error(tr("only the last grace note ties into the note"));
  if (!g.pitches.some((p) => ev.pitches.some((q) => q.d === p.d && q.alter === p.alter))) {
    throw new Error(tr("a tie joins the same note: the grace note and the note differ"));
  }
  if (g.tie) delete g.tie;
  else g.tie = true;
}

/**
 * Finger `text` (1–5) on grace note `k` before note `i` (the last by default) — on its
 * top note when it is a chord; the same again takes it away.
 */
export function setGraceFingering(score, s, i, text, k = null) {
  const figure = String(text);
  if (!/^[1-5]$/.test(figure)) throw new Error(tr("a finger is 1 to 5"));
  const { g } = graceOf(score, s, i, k);
  const head = g.pitches.length > 1 ? g.pitches[g.pitches.length - 1].d : null;
  const had = (g.fingers ?? []).find((f) => !f.circled && (f.head ?? null) === head);
  const kept = (g.fingers ?? []).filter((f) => f !== had);
  if (!(had && had.text === figure)) kept.push({ text: figure, dir: had?.dir ?? 0, head, circled: false });
  if (kept.length) g.fingers = kept;
  else delete g.fingers;
}

/** Note `i`'s grace notes taken away. */
export function removeGraces(score, s, i) {
  const ev = noteOf(score, s, i);
  if (!ev.graces.length) throw new Error(tr("this note has no grace note"));
  Object.assign(ev, { graces: [], grace: null });
}

/**
 * A chord rolled — its notes played from the lowest up, a wavy line before
 * it — or not. `style` draws it another way (#1039): "bracket" (a bracket:
 * the chord played together), "parenthesis" (a curve), "up" or "down" (the
 * wavy line with an arrow; a down arrow rolls from the highest note). The
 * same style again takes the arpeggio away; another one changes it.
 */
export function toggleArpeggio(score, s, i, style = null) {
  if (style != null && !ARPEGGIO_STYLES[style]) throw new Error(tr("an arpeggio is a wavy line, a bracket, a parenthesis or an arrow up or down"));
  const ev = pitchedNote(score, s, i);
  if (ev.pitches.length < 2 && !ev.arpeggio) throw new Error(tr("an arpeggio rolls a chord: add notes to it first"));
  const same = ev.arpeggio && (ev.arpStyle ?? null) === style;
  ev.arpeggio = !same;
  if (style && !same) ev.arpStyle = style;
  else delete ev.arpStyle;
}

/** How note `i`'s arpeggio is drawn: "wave", "bracket", "parenthesis", "up", "down" — or null with none. */
export function arpeggioAt(score, s, i) {
  const ev = score.staves[s]?.events[i];
  return ev?.arpeggio && !ev.rest ? ev.arpStyle ?? "wave" : null;
}

/** The strokes of the tremolo between note `i` and the next (or the one before and it), or 0. */
export function tremoloPairOf(score, s, i) {
  const staff = score.staves[s];
  if (!staff) return 0;
  if (tremoloPairAt(staff, i)) return staff.events[i].tremPair;
  return tremoloPairAt(staff, i - 1) ? staff.events[i - 1].tremPair : 0;
}

/**
 * A tremolo between note `i` and the next note, in strokes of `value` (8,
 * 16 or 32): the two alternate for as long as they last together, each
 * drawn as long as the two (#1039). The same again takes it away. The two
 * are notes of the same value, with no dot, in one bar.
 */
export function setTremoloPair(score, s, i, value) {
  if (!TREMOLO_PAIRS.includes(value)) throw new Error(tr("a tremolo is in eighths, sixteenths or thirty-seconds"));
  const staff = score.staves[s];
  const first = tremoloPairAt(staff, i) ? i : tremoloPairAt(staff, i - 1) ? i - 1 : -1;
  if (first >= 0) {
    const was = staff.events[first].tremPair;
    delete staff.events[first].tremPair;
    delete staff.events[first + 1].tremPair;
    if (was === value) return;
    i = first;
  }
  const a = pitchedNote(score, s, i);
  const b = staff.events[i + 1];
  if (!b || b.rest) throw new Error(tr("a tremolo between two notes wants a note after this one"));
  if (a.base !== b.base || a.dots || b.dots || a.tuplet || b.tuplet || a.scale || b.scale) throw new Error(tr("a tremolo between two notes wants two notes of the same value, with no dot and outside a tuplet"));
  if (a.base < 2) throw new Error(tr("a tremolo between two notes lasts a whole note at most: two half notes"));
  if (value <= a.base) throw new Error(tr("a tremolo's strokes are shorter than the note: 1/{value} on a 1/{base} is not one", { value, base: a.base }));
  if (a.graces.length || b.graces.length || a.afterGraces?.length || b.afterGraces?.length) throw new Error(tr("a tremolo between two notes takes no grace note"));
  const at = starts(staff)[i];
  if (barAt(score, at) !== barAt(score, at + ticksOf(a))) throw new Error(tr("a tremolo between two notes stays in its bar"));
  a.tremolo = 0;
  b.tremolo = 0;
  a.tie = false;
  a.tremPair = value;
  b.tremPair = "end";
}

/** A glissando from note `i` to the next note, or none. */
export function toggleGlissando(score, s, i) {
  const ev = pitchedNote(score, s, i);
  const next = score.staves[s].events[i + 1];
  if (!ev.gliss && (!next || next.rest)) throw new Error(tr("a glissando goes to the next note"));
  ev.gliss = !ev.gliss;
}

/** Note `i` repeated in strokes of `value` (8, 16, 32) — or not, given its own value again. */
export function setTremolo(score, s, i, value) {
  if (!TREMOLOS.includes(value)) throw new Error(tr("a tremolo is in eighths, sixteenths or thirty-seconds"));
  const ev = pitchedNote(score, s, i);
  if (ev.tremolo === value) {
    ev.tremolo = 0;
    return;
  }
  if (value <= ev.base) throw new Error(tr("a tremolo's strokes are shorter than the note: 1/{value} on a 1/{base} is not one", { value, base: ev.base }));
  ev.tremolo = value;
}

export function setChordSymbol(score, s, i, text) {
  const ev = noteOf(score, s, i);
  const symbol = text.trim();
  if (isChords(score, s)) {
    // On a line of chord names: a chord it can write, or N.C.; the source's spelling goes.
    const none = /^n\.?c\.?$/i.test(symbol);
    if (symbol && !none) chordmodeOf(symbol);
    delete ev.chordmode;
    ev.chord = none ? "N.C." : symbol;
    return;
  }
  ev.chord = symbol;
}

/** The most verses a score's lyrics may have: a line under the staff each. */
export const MAX_VERSES = 6;

/**
 * Event `i`'s syllable of verse `verse` (1 the first); empty text takes it
 * away. Words go under the voice the staff sings to; a staff with no words
 * yet sings to the voice of the first syllable written, any of its four.
 */
export function setLyric(score, s, i, text, hyphen = false, extend = false, verse = 1) {
  if (!Number.isInteger(verse) || verse < 1 || verse > MAX_VERSES) throw new Error(tr("a verse is 1 to {most}", { most: MAX_VERSES }));
  const ev = noteOf(score, s, i);
  if (ev.rest) throw new Error(tr("a syllable goes under a note"));
  if (isCombined(score, s) || isAutoChange(score, s)) throw new Error(COMBINE_WORDS());
  const voice = voiceOf(score, s);
  const sung = lyricsVoiceOf(score, s);
  if (voice !== sung) {
    const lane = lyricsLane(score, s);
    if (lane >= 0 && versesOf(score.staves[lane]) > 0) throw new Error(tr("this staff's words go with voice {voice}: a staff sings all its verses to one voice", { voice: sung }));
    if (!text.trim()) return;
    const staff = score.staves[upperOf(score, s)];
    delete staff.lyricsName;
    if (voice === 1) delete staff.lyricsVoice;
    else staff.lyricsVoice = voice;
  }
  putSyllable(ev, verse, text.trim() ? { text: text.trim(), hyphen, extend } : null);
  if (voice > 1 && versesOf(score.staves[s]) === 0) lyricsBackToFirst(score, s);
}

/**
 * Event `i` turned into a tuplet of `n` notes in its time — 3 a triplet, 5,
 * 6, 7 — each `d`× shorter than its value (2 for a triplet, 4 for 5–7). The
 * first keeps the note, the others are rests to write into.
 */
export function makeTuplet(score, s, i, n) {
  refuseScaled(score, s);
  const staff = score.staves[s];
  const ev = noteOf(score, s, i);
  if (ev.tuplet) throw new Error(tr("already in a tuplet"));
  if (ev.dots) throw new Error(tr("a dotted value cannot be split into a tuplet"));
  if (ev.graces.length) throw new Error(tr("a tuplet's notes take no grace notes: take them away first"));
  const d = n === 3 ? 2 : 4;
  const base = ev.base * d;
  if (base > 32) throw new Error(tr("too short to split"));
  const tuplet = { id: newId(), n, d };
  const group = Array.from({ length: n }, (_, k) =>
    k === 0 ? cloneEvent(ev, { base, dots: 0, tuplet, tie: false, tremolo: ev.tremolo > base ? ev.tremolo : 0 }) : makeEvent({ base, dots: 0, tuplet }),
  );
  staff.events.splice(i, 1, ...group);
}

/**
 * A tuplet of `n` written at `t`, in the time of `value` ticks (a written
 * value: the input's duration) — what Ctrl+3 does while notes are being
 * written. Answers the index of its first note.
 */
export function tupletAt(score, s, t, value, n) {
  const i = write(score, s, t, value, { rest: true }, { tidyUp: false });
  makeTuplet(score, s, i, n);
  tidy(score, score.staves[s]);
  return eventAt(score.staves[s], t);
}

/** The tuplet event `i` is in, made one plain value again: its first note, or a rest. */
export function removeTuplet(score, s, i) {
  refuseScaled(score, s);
  const staff = score.staves[s];
  const [a, b] = tupletBounds(staff, i);
  if (!staff.events[i].tuplet) throw new Error(tr("not in a tuplet"));
  const t = starts(staff)[a];
  const ticks = staff.events.slice(a, b + 1).reduce((sum, ev) => sum + ticksOf(ev), 0);
  const first = staff.events[a];
  const values = spellDuration(ticks);
  staff.events.splice(a, b - a + 1, ...values.map((v, k) => cloneEvent(first, { base: v.base, dots: v.dots, tuplet: null, tie: !first.rest && k < values.length - 1 })));
  return eventAt(staff, t);
}

/**
 * What the editor says when the engraver cannot draw an edit: in plain words,
 * with the engraver's reason once its internals (the "score:" prefix, the
 * character it stopped at) are taken out.
 */
export function plainRefusal(message) {
  const reason = String(message ?? "")
    .replace(/^\s*score:\s*/i, "")
    .replace(/\s*\(at character \d+\)\s*$/i, "")
    .trim();
  return reason ? tr("That change would make a score the page cannot draw, so it was not made: {reason}.", { reason }) : tr("That change would make a score the page cannot draw, so it was not made.");
}

/** A clipboard as LilyPond, for another program or another page: its notes in absolute pitches. */
export function clipText(clip) {
  return clip.map((piece) => eventText(makeEvent(piece.content))).join(" ");
}

/**
 * A clipboard from LilyPond text another program copied, read by eui-score's
 * parser (`parse`, which is `score_json`): the notes of its first staff, as
 * long as the text says — not the rests that fill its last bar. Throws when
 * the text is not music.
 */
export function clipFromText(text, parse) {
  const source = text.includes("{") ? text : `{ ${text} }`;
  const parsed = JSON.parse(parse(source));
  const lane = parsed.staves[0];
  if (!lane) throw new Error(tr("the clipboard holds no notes"));
  if (lane.events.some((ev) => ev.tuplet)) throw new Error(tr("The clipboard holds tuplets (triplets and the like), which cannot be pasted yet."));
  const length = lane.events.reduce((sum, ev) => sum + (ev.ticks ?? 0), 0);
  const { score } = fromParsed(parsed);
  if (!score || !length) throw new Error(tr("the clipboard holds no notes"));
  const staff = score.staves[0];
  const at = starts(staff);
  return staff.events
    .filter((_, k) => at[k] < length)
    .map((ev) => ({ content: { ...structuredClone(ev), id: undefined }, ticks: ticksOf(ev) }));
}

/** Staff `s` in a key of its own; the score's key takes it back to the score's. */
export function setStaffKey(score, s, fifths) {
  const staff = score.staves[upperOf(score, s)];
  if (!staff) throw new Error(tr("no such staff"));
  refuseRaw(score, s);
  const to = Math.max(-7, Math.min(7, fifths));
  if (to === score.key) delete staff.key;
  else staff.key = to;
}

/** The server keeps a score's text up to a million characters (Score.bounds_refusal, app/models/score.sl). */
export const SOURCE_LIMIT = 1000000;

/** The Review's remarks set aside (#1022): a Set of "lane/rule:tick". */
export function reviewIgnored(score) {
  const kept = META_KEYS.review.clean(score.meta?.review) ?? {};
  return new Set(Object.entries(kept).flatMap(([lane, ids]) => ids.map((id) => `${lane}/${id}`)));
}

/** The Review's remark `id` ("rule:tick") on lane `lane` set aside (`on`), or shown again. */
export function setReviewIgnored(score, lane, id, on) {
  if (!score.staves[lane]) throw new Error(tr("no such staff"));
  if (!isReviewId(id)) throw new Error(tr("no such remark"));
  const review = { ...(META_KEYS.review.clean(score.meta?.review) ?? {}) };
  const ids = new Set(review[lane] ?? []);
  if (on) ids.add(id);
  else ids.delete(id);
  if (ids.size) review[lane] = [...ids].sort();
  else delete review[lane];
  score.meta = { ...(score.meta ?? {}) };
  if (Object.keys(review).length) score.meta.review = review;
  else delete score.meta.review;
}

/**
 * `score.meta` and `score.metaKept` read from `text` (a line that does not
 * read is kept, word for word, to be written back): answers what
 * readMetaLines read.
 */
export function attachMeta(score, text) {
  const read = readMetaLines(text);
  score.meta = read.meta;
  if (read.kept.length) score.metaKept = read.kept;
  else delete score.metaKept;
  return read;
}

/**
 * What to say of a text's settings lines when it is opened, or "": a line
 * that does not read (kept as it is), lines merged, settings left out.
 */
export function metaNotice(read) {
  const said = [];
  if (read.kept.length) said.push(tr("This score's hidden settings line (%% eui-score) cannot be read: it is kept as it is, and what it holds (mixer, velocities, curves…) is not applied. Fix it in the text below, or take it away."));
  if (read.lines > 1) said.push(tr("{n} settings lines (%% eui-score) were found: they are merged into one, the later one winning where they differ.", { n: read.lines }));
  if (read.dropped.length) said.push(tr("Hidden settings that do not read are left out: {what}.", { what: read.dropped.join(", ") }));
  return said.join(" ");
}

/**
 * How long the text is against what the server keeps: a sentence when it
 * comes near (nine tenths) or goes past, naming what the settings line
 * takes of it (long automation recordings), or "".
 */
export function sizeWarning(text) {
  const size = (text ?? "").length;
  if (size < SOURCE_LIMIT * 0.9) return "";
  const meta = metaLines(text).reduce((sum, line) => sum + (line.end - line.start), 0);
  const number = (n) => n.toLocaleString(language() === "fr" ? "fr-FR" : "en-US");
  const vars = { size: number(size), limit: number(SOURCE_LIMIT), meta: number(meta) };
  if (size > SOURCE_LIMIT) return tr("Too long to be saved: this score's text has {size} characters, {limit} at most. Its hidden settings (curves, velocities…) take {meta} of them.", vars);
  return tr("Nearly too long to be saved: this score's text has {size} characters, {limit} at most. Its hidden settings (curves, velocities…) take {meta} of them.", vars);
}

/** What staff `s` writes at the start of bar `b` for what changes there. */
// ---- Marks, and the jumps they make -------------------------------------------------
//
// A bar's `mark` stands over its first bar line: a rehearsal letter
// (`\mark \default`, lettered A, B… as the marks come), a segno or a coda.
// Its `jump` is written at its end (`\\jump`, `\\fine`), in italics, against
// its last bar line: D.S. and D.C.
// send the music back, Fine ends it there the second time, To Coda jumps
// to the coda the second time. Both are the first staff's to write.

export const MARKS = ["letter", "segno", "coda"];

/** Bar `b`'s mark: "letter", "segno", "coda", or null to take it away. */
export function setMark(score, b, mark) {
  if (b < 0 || b >= barsOf(score)) throw new Error(tr("no such bar"));
  if (mark != null && !MARKS.includes(mark)) throw new Error(tr("no such mark"));
  setChange(score, b, "mark", changeAt(score, b)?.mark === mark ? null : mark);
}

/** The jump at the end of bar `b` (a key of JUMPS), or null to take it away. */
export function setJump(score, b, jump) {
  if (b < 0 || b >= barsOf(score)) throw new Error(tr("no such bar"));
  if (jump != null && !JUMPS[jump]) throw new Error(tr("no such jump"));
  if (jump?.startsWith("ds") && !(score.changes ?? []).some((c) => c.mark === "segno" && c.bar <= b)) throw new Error(tr("a D.S. goes back to a segno: put one on an earlier bar first"));
  setChange(score, b, "jump", changeAt(score, b)?.jump === jump ? null : jump);
}

/** The sustain pedal at event `i`: "on" pressed, "off" let go, "change" both, toggled; null takes it away. */
export function setPedal(score, s, i, how) {
  const ev = noteOf(score, s, i);
  const want = { on: [true, false], off: [false, true], change: [true, true] }[how] ?? [false, false];
  const same = ev.pedalOn === want[0] && ev.pedalOff === want[1];
  [ev.pedalOn, ev.pedalOff] = same ? [false, false] : want;
}

/**
 * Another pedal at event `i` (#1039) — `pedal` "sostenuto" (\\sostenutoOn,
 * \\sostenutoOff) or "corda" (\\unaCorda, \\treCorde) — `how` "on" pressed,
 * "off" let go, "change" both, toggled; null takes it away.
 */
export function setOtherPedal(score, s, i, pedal, how) {
  const fields = PEDALS[pedal];
  if (!fields) throw new Error(tr("no such pedal"));
  const ev = noteOf(score, s, i);
  const want = { on: [true, false], off: [false, true], change: [true, true] }[how] ?? [false, false];
  const same = Boolean(ev[fields.on]) === want[0] && Boolean(ev[fields.off]) === want[1];
  const [on, off] = same ? [false, false] : want;
  if (on) ev[fields.on] = true;
  else delete ev[fields.on];
  if (off) ev[fields.off] = true;
  else delete ev[fields.off];
}

/** Event `i`'s words of `style`: "staff" text above it, upright, or "expression" below, in italics; empty takes them away. */
export function setText(score, s, i, style, text) {
  const ev = noteOf(score, s, i);
  const italic = style === "expression";
  const kept = ev.texts.filter((t) => Boolean(t.italic) !== italic);
  const was = ev.texts.find((t) => Boolean(t.italic) === italic);
  const words = String(text ?? "").trim();
  // Bold words stay bold when they are changed.
  ev.texts = words ? [...kept, { text: words, dir: italic ? 1 : -1, italic, ...(was?.bold ? { bold: true } : {}) }] : kept;
}

/** Event `i`'s words of `style`, as setText writes them; "" when it has none. */
export function textOf(ev, style) {
  return ev.texts.find((t) => Boolean(t.italic) === (style === "expression"))?.text ?? "";
}

/** Bars `a`…`b` repeated; the same bars again take the repeat away. */
export function toggleRepeat(score, a, b) {
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  score.repeats ??= [];
  const same = score.repeats.findIndex((r) => r.from === from && r.to === to);
  if (same >= 0) {
    score.repeats.splice(same, 1);
    return;
  }
  if (score.repeats.some((r) => from <= r.to + r.endings.reduce((x, y) => x + y, 0) && to >= r.from)) {
    throw new Error(tr("those bars are already in a repeat: remove it first"));
  }
  if (to >= barsOf(score)) throw new Error(tr("no such bars"));
  score.repeats.push({ from, to, endings: [] });
  score.repeats.sort((x, y) => x.from - y.from);
}

/** The repeat around bar `b` taken away; its bars and notes stay. */
export function removeRepeat(score, b) {
  const r = repeatAt(score, b);
  if (!r) throw new Error(tr("there is no repeat there"));
  score.repeats.splice(score.repeats.indexOf(r), 1);
}

/**
 * Endings for a repeat. Bars `a`…`b`, the last bars of a repeat, become its
 * first ending, and as many empty bars after them its second. On a repeat
 * that has its endings, an empty ending more is added after the last.
 */
export function addEndings(score, a, b) {
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  const r = repeatAt(score, from);
  if (!r) throw new Error(tr("select the bars of a repeat — its last ones become its first ending"));
  if (r.endings.length) {
    const last = r.endings[r.endings.length - 1];
    const at = r.to + r.endings.reduce((x, y) => x + y, 0) + 1;
    insertBars(score, at, last);
    r.endings.push(last);
    return;
  }
  if (to !== r.to) throw new Error(tr("the first ending is the repeat's last bars: select up to its end"));
  if (from <= r.from) throw new Error(tr("leave a bar before the first ending"));
  const len = to - from + 1;
  r.to = from - 1;
  insertBars(score, to + 1, len);
  r.endings = [len, len];
}

/**
 * Repeat `i` given new bounds — what dragging its edges does: a body from
 * `from` to `to`, and each ending's length. Refused when it would leave the
 * score, overlap another repeat, or leave a part with no bar.
 */
export function setRepeat(score, i, next) {
  const r = score.repeats?.[i];
  if (!r) throw new Error(tr("there is no such repeat"));
  const candidate = { from: next.from ?? r.from, to: next.to ?? r.to, endings: [...(next.endings ?? r.endings)], ...(r.times ? { times: r.times } : {}) };
  if (candidate.from < 0 || candidate.to < candidate.from) throw new Error(tr("a repeat keeps one bar at least"));
  if (candidate.endings.some((n) => !Number.isInteger(n) || n < 1)) throw new Error(tr("an ending keeps one bar at least"));
  if (candidate.endings.length === 1) throw new Error(tr("a repeat has two endings at least, or none"));
  if (repeatEnd(candidate) >= barsOf(score)) throw new Error(tr("the repeat would run past the last bar"));
  const others = score.repeats.filter((_, k) => k !== i);
  if (others.some((o) => candidate.from <= repeatEnd(o) && repeatEnd(candidate) >= o.from)) throw new Error(tr("the repeat would run into another one"));
  score.repeats[i] = candidate;
}

/**
 * Bars `a`…`b` made the next ending of the repeat before them: right after
 * its last part, they are its next ending; the last bars of a repeat with no
 * endings become its first ending ("1."), its body ending before them.
 */
export function endingFromBars(score, a, b) {
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  const len = to - from + 1;
  const repeats = score.repeats ?? [];
  // Right after a repeat's endings: one more.
  const next = repeats.findIndex((r) => r.endings.length && repeatEnd(r) + 1 === from);
  if (next >= 0) {
    const count = repeats[next].endings.length;
    setRepeat(score, next, { endings: [...repeats[next].endings, len] });
    return count;
  }
  // Otherwise the bars become the first ending, and as many bars after them the
  // second: one ending alone would be the last time through, with no repeat sign.
  const plain = repeats.findIndex((r) => !r.endings.length && (repeatEnd(r) + 1 === from || (from > r.from && to === r.to)));
  if (plain < 0) throw new Error(tr("select the bars right after a repeat, or its last bars: they become its first ending"));
  const r = repeats[plain];
  const body = from > r.to ? r.to : from - 1;
  const taken = repeats.some((o) => o !== r && o.from <= to + len && repeatEnd(o) > to);
  if (taken || to + len >= barsOf(score)) insertBars(score, to + 1, len);
  setRepeat(score, plain, { to: body, endings: [len, len] });
  return 1;
}

/** `count` bars of rests put in every staff before bar `at`; the repeats after it move along. */
export function insertBars(score, at, count) {
  refuseRawBars(score);
  if (at === 0 && score.pickup > 0) throw new Error(tr("the pickup starts the piece: bars go after it"));
  const t = barStart(score, at);
  if (score.staves.some((staff) => t > lengthOf(staff))) throw new Error(tr("no such bar"));
  // What changes from bar `at` moves along: the new bars keep the metre before them.
  for (const c of score.changes ?? []) if (c.bar >= at) c.bar += count;
  for (const [holder, name] of barLists(score)) for (const m of holder[name]) if (m.bar >= at) m.bar += count;
  const ticks = barStart(score, at + count) - t;
  // An ossia the bars go into grows by them, spacers where they go; one after them moves along.
  for (const staff of score.staves) {
    for (const o of staff.ossias ?? []) {
      if (o.bar >= at) o.bar += count;
      else if (at < o.bar + o.bars) {
        const into = t - barStart(score, o.bar);
        const k = starts({ events: o.events }).indexOf(into);
        if (k >= 0) o.events.splice(k, 0, ...rests(score, t, ticks, true));
        o.bars += count;
      }
    }
  }
  for (const staff of score.staves) {
    const i = t === lengthOf(staff) ? staff.events.length : eventAt(staff, t);
    if (i < 0) throw new Error(tr("bars must start at a bar line"));
    staff.events.splice(i, 0, ...laneRests(score, staff, t, ticks));
  }
  for (const r of score.repeats ?? []) {
    if (r.from >= at) r.from += count;
    if (r.to >= at) r.to += count;
  }
  // A break stays after its bar: those from bar `at` on move along.
  score.breaks = Object.fromEntries(Object.entries(score.breaks ?? {}).map(([bar, kind]) => [Number(bar) >= at ? Number(bar) + count : Number(bar), kind]));
  movePartBreaks(score, (bar) => (bar >= at ? bar + count : bar));
}

// ---- Sharing ----------------------------------------------------------------------------------
//
// A score travels in a link: its text, deflated, in base64url, after `#s=`.
// The part after # never reaches the server, so the score is in the link
// and nowhere else.

/** The text as a link's code. */
export async function shareCode(text) {
  const bytes = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * What a link may unfold to (#688): a score the server would keep, with
 * room for accents in UTF-8. A few kilobytes of link can inflate to
 * gigabytes; past this, reading stops.
 */
export const SHARE_LIMIT = 2 * SOURCE_LIMIT;

/** The text a link's code holds; throws on a code that is not one, or that unfolds past `limit` bytes. */
export async function fromShareCode(code, { limit = SHARE_LIMIT } = {}) {
  const binary = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new Error(`share link: more than ${limit} bytes`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
}

// ---- Refusals ---------------------------------------------------------------------------------

/**
 * Where an engraver's refusal of `text` points, as a place a person can go
 * to: `{ at, line, message }` — `at` an index into the JavaScript string,
 * the message saying "line N" — or null when it names no place.
 *
 * The engraver counts characters (Unicode scalar values), and for a block
 * never closed it names the block it was reading; the one left open is
 * found here, the innermost — most often the one just typed.
 */
export function refusalPlace(message, text) {
  let at = null;
  const said = /\(at character (\d+)\)/.exec(message);
  if (said) at = Array.from(text).slice(0, Number(said[1])).join("").length;
  const open = /'\{' that is never closed/.test(message) ? ["{", "}"] : /<< that is never closed/.test(message) ? ["<<", ">>"] : null;
  if (open) at = unclosed(text, open[0], open[1]) ?? at;
  if (at == null) return null;
  const line = text.slice(0, at).split("\n").length;
  const plain = message.replace(/\s*\(at character \d+\)/, "").replace(/^score:\s*/, "").replace(/^./, (c) => c.toUpperCase());
  return { at, line, message: tr("{message}, line {line}", { message: plain, line }) };
}

/**
 * The `open` never closed by `close` in a LilyPond text, past strings and
 * comments; null when all are closed. A `close` first on its line closes
 * the `open` of the line indented as much — as the editor writes it, and as
 * people do — so a block left open inside it is the one named, not the
 * staff around it. Otherwise the innermost left open.
 */
function unclosed(text, open, close) {
  const stack = [];
  const skipped = [];
  const indentAt = (i) => {
    const start = text.lastIndexOf("\n", i - 1) + 1;
    return /^[ \t]*/.exec(text.slice(start))[0].length;
  };
  const firstOnLine = (i) => /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", i - 1) + 1, i));
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      i++;
    } else if (c === "%" && text[i + 1] === "{") {
      const end = text.indexOf("%}", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "%") {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end + 1;
    } else if (text.startsWith(open, i)) {
      stack.push({ at: i, indent: indentAt(i) });
      i += open.length;
    } else if (text.startsWith(close, i)) {
      let k = stack.length - 1;
      if (firstOnLine(i)) {
        const indent = indentAt(i);
        while (k >= 0 && stack[k].indent !== indent) k--;
        if (k < 0) k = stack.length - 1;
      }
      skipped.push(...stack.splice(k + 1).map((b) => b.at));
      stack.pop();
      i += close.length;
    } else i++;
  }
  if (skipped.length) return skipped[skipped.length - 1];
  return stack.length ? stack[stack.length - 1].at : null;
}

/** The drum General MIDI key `key` plays, by name, or null. */
export function drumByKey(key) {
  return (DRUMS.find((x) => x.key === key) ?? MORE_DRUMS.find((x) => x.key === key))?.name ?? null;
}

/** Whether lane `s` is a tablature's (\\new TabStaff): its notes are drawn as frets, it has no clef. */
export function isTab(score, s) {
  return Boolean(score.staves[upperOf(score, s)]?.tab);
}

/** The time of the beat after `t` (ticks): a quarter in 4/4, an eighth in 6/8. */
export function nextBeat(score, t) {
  const b = barAt(score, t);
  const beat = WHOLE / timeAt(score, b)[1];
  const from = barStart(score, b);
  return from + (Math.floor((t - from) / beat + 1e-9) + 1) * beat;
}

/** Whether an item of `toLilyPond` is drawn: a spacer is not, nor a beat of a line of chord names with no chord. */
export function isDrawn(score, item) {
  // A note of what is kept as written (an ossia's): drawn unless a spacer.
  if (item.kept) return !item.spacer;
  // A part's note drawn once for both parts, an \\autoChange's rest where its note is.
  if (item.hidden) return false;
  const ev = score.staves[item.staff]?.events[item.index];
  const line = score.staves[item.staff];
  return Boolean(ev) && !ev.spacer && !(line.chords && !ev.chord) && !(line.figures && !ev.figureRaw && !/[^_ ]/.test(ev.figure ?? ""));
}

/** The line of chord names right over the staff of lane `s` (or that lane itself when it is one), or −1. */
export function chordLineOver(score, s) {
  if (isChords(score, s)) return upperOf(score, s);
  const lanes = staffLanes(score);
  const above = lanes[staffNumber(score, s) - 1];
  return above != null && score.staves[above].chords ? above : -1;
}

/**
 * The chord from `t` (ticks) on lane `s`, a line of chord names: the line is
 * cut there, the chord before it holding up to it, this one up to the next.
 * Empty text takes it away; "N.C." is no chord, said.
 */
export function setChordAt(score, s, t, text) {
  const staff = score.staves[s];
  if (!staff?.chords) throw new Error(tr("not a line of chord names"));
  if (t < 0 || t >= lengthOf(staff)) throw new Error(tr("no beat there"));
  const symbol = String(text ?? "").trim();
  if (symbol && !/^n\.?c\.?$/i.test(symbol)) chordmodeOf(symbol);
  if (cut(score, staff, t) !== t) throw new Error(tr("a chord does not start inside a tuplet"));
  setChordSymbol(score, s, eventAt(staff, t), symbol);
  tidy(score, staff);
}

/** The figured bass right under the staff of lane `s` (or that lane itself when it is one), or −1. */
export function figureLineUnder(score, s) {
  if (isFigures(score, s)) return upperOf(score, s);
  const lanes = staffLanes(score);
  const below = lanes[staffNumber(score, s) + 1];
  return below != null && score.staves[below].figures ? below : -1;
}

/** The figures from `t` on lane `s`, a figured bass, the line cut there; empty text takes them away. */
export function setFigureAt(score, s, t, text) {
  const staff = score.staves[s];
  if (!staff?.figures) throw new Error(tr("not a figured bass"));
  if (t < 0 || t >= lengthOf(staff)) throw new Error(tr("no beat there"));
  const figure = String(text ?? "").trim() ? figuresOf(text) : "";
  if (cut(score, staff, t) !== t) throw new Error(tr("figures do not start inside a tuplet"));
  const ev = staff.events[eventAt(staff, t)];
  delete ev.figureRaw;
  if (figure) ev.figure = figure;
  else delete ev.figure;
  tidy(score, staff);
}

/** A figured bass under the staff of lane `s`, empty: answers its lane. */
export function addFigureStaff(score, s = 0) {
  const u = upperOf(score, s);
  if (!score.staves[u]) throw new Error(tr("no such staff"));
  if (score.staves[u].figures || score.staves[u].chords) throw new Error(tr("a figured bass goes under a staff of music"));
  if (figureLineUnder(score, u) >= 0) throw new Error(tr("this staff has a figured bass already"));
  const at = u + voiceLanes(score, u).length;
  const n = staffNumber(score, u) + 1;
  score.staves.splice(at, 0, { name: "", short: "", instrument: "", clef: "bass", figures: true, events: rests(score, 0, lengthOf(score.staves[u])) });
  score.groups = (score.groups ?? []).map((g) => ({ ...g, first: g.first >= n ? g.first + 1 : g.first, last: g.last >= n ? g.last + 1 : g.last }));
  shiftMetaLanes(score.meta, at, 1);
  return at;
}

/**
 * Until when lane `s`'s note `i` is struck again, on each pass through its
 * bar: when it is heard (heardAt), or — for a note whose MIDI plays more than
 * its one stroke, grace notes after it (\\afterGrace) or an ornament — its
 * end, every stroke of those being the note's (#415). eui-score plays every
 * ornament written out (a trill, a mordent, a turn…), not a trill alone: a
 * fugue's \\prall was heard and not lit (#1085).
 */
export function heardUntil(score, passes, s, i, t = starts(score.staves[s])[i]) {
  const ev = score.staves[s].events[i];
  const heard = heardAt(score, passes, s, i, t);
  const ornamented = ev.arts.some((a) => ARTICULATION_FAMILIES.ornaments.includes(a));
  if (ev.rest || !(ev.afterGraces?.length || ornamented)) return heard;
  return heard.map((sec, k) => {
    const p = passesThrough(passes, barAt(score, t))[k];
    return playedAt(score, passes, t)[k] + (ticksOf(ev) / M_TICKS(p.base)) * (60 / p.bpm);
  });
}

/**
 * Which of `times` (when notes start, [{ sec }], in order) has started last at
 * `sec` — within 10 ms ahead — or −1 before the first; `from`, the one found
 * the frame before. The music mostly moves on a little, so the search starts
 * there; after a jump back (a seek, the loop) it halves the list. Asked every
 * frame while the music plays: never a walk from the first note (#689).
 */
export function litAt(times, sec, from = -1) {
  const started = (k) => times[k].sec <= sec + 0.01;
  let k = from >= 0 && from < times.length && started(from) ? from : -1;
  if (k < 0 && from >= 0 && times.length && started(0)) {
    // Gone back: the last that has started, halving.
    let [lo, hi] = [0, Math.min(from, times.length - 1)];
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (started(mid)) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  for (let steps = 0; k + 1 < times.length && started(k + 1); steps++) {
    // Gone far ahead (a seek): halving the rest is quicker than walking it.
    if (steps === 8) {
      let [lo, hi] = [k + 1, times.length - 1];
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (started(mid)) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    }
    k++;
  }
  return k;
}

/** The pass sounding at `sec`, or the last one when the music is over; null for an empty score. */
export function passAt(passes, sec) {
  let k = 0;
  while (k + 1 < passes.length && passes[k + 1].start <= sec + 1e-6) k++;
  return passes[k] ?? null;
}

/**
 * The time (ticks) sounding at `sec` of the playback `passes`: the bar of the
 * pass then sounding, so far through it as that pass is — a repeat played
 * again gives its bars again.
 */
export function tickAtPlayed(score, passes, sec) {
  const p = passAt(passes, sec);
  if (!p) return 0;
  const length = barLength(score, p.bar);
  let into = p.end > p.start ? ((sec - p.start) / (p.end - p.start)) * length : 0;
  if (p.curve) {
    // A gliding bar: where its time reaches `sec`.
    let [lo, hi] = [0, length];
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (p.start + intoPass(p, mid) < sec) lo = mid;
      else hi = mid;
    }
    into = lo;
  }
  return barStart(score, p.bar) + Math.max(0, Math.min(length, into));
}

/**
 * The metronome's beats, every repeat played out: [{ sec, down }], `down`
 * on each bar's first. `subdivide` (8 or 16) adds the eighths or sixteenths
 * between the beats, as { sec, down: false, sub: true }, where they are
 * shorter than the beat.
 */
export function beats(score, passes, { subdivide = 0 } = {}) {
  const out = [];
  for (const p of passes) {
    const [num, den] = timeAt(score, p.bar);
    // A pickup is the end of a bar: its beats are the bar's last ones. A bar
    // of its own length (a cadenza, a bar cut short) counts its beats from its start.
    const length = barLength(score, p.bar);
    const odd = isOddBar(score, p.bar);
    const missing = odd ? 0 : (WHOLE * num) / den - length;
    const parts = subdivide > den && subdivide % den === 0 ? subdivide / den : 1;
    const count = odd ? Math.ceil(length / (WHOLE / den) - 1e-9) : num;
    for (let k = 0; k < count; k++) {
      for (let j = 0; j < parts; j++) {
        const into = (k * WHOLE) / den + (j * WHOLE) / (den * parts) - missing;
        if (into < 0 || into > length - 1e-6) continue;
        const sec = p.start + intoPass(p, into);
        out.push(j ? { sec, down: false, sub: true } : { sec, down: k === 0 });
      }
    }
  }
  return out;
}
/** The shape notes a switch at `text` (a kept command) sets: its family ("aikenHeads"…), or null. */
function shapeNotesIn(text) {
  const name = String(text).slice(1).replace(/Minor$/, "");
  return String(text).startsWith("\\") && SHAPE_NOTES.includes(name) ? name : null;
}

/** The shape notes lane `s`'s staff is written in from its first note: "aikenHeads", "sacredHarpHeads"… or "" for the usual heads. */
export function shapeNotesOf(score, s) {
  const first = score.staves[upperOf(score, s)]?.events[0];
  return (first?.before ?? []).map(shapeNotesIn).find(Boolean) ?? "";
}

/**
 * Lane `s`'s staff in shape notes (#1039) — `name` one of SHAPE_NOTES, each
 * degree of the key its own head — or in the usual heads (""). The set
 * for a minor key is taken when the staff's key is minor. Said before the
 * staff's first note; the switches written further on are taken away.
 */
export function setShapeNotes(score, s, name) {
  if (name && !SHAPE_NOTES.includes(name)) throw new Error(tr("no such note heads"));
  const upper = upperOf(score, s);
  const staff = score.staves[upper];
  if (!staff || staff.drums || staff.tab || staff.chords || staff.figures) throw new Error(tr("shape notes are for a staff of notes"));
  for (const lane of voiceLanes(score, upper)) {
    for (const ev of score.staves[lane].events) {
      if (!ev.before) continue;
      ev.before = ev.before.filter((text) => !shapeNotesIn(text));
      if (!ev.before.length) delete ev.before;
    }
  }
  if (!name || !staff.events.length) return;
  const minor = staffKeyAt(score, upper, 0).mode === "minor";
  staff.events[0].before = [`\\${name}${minor ? "Minor" : ""}`, ...(staff.events[0].before ?? [])];
}

// ---- Signs moved and reshaped by hand (#1020) -----------------------------------------------
//
// A sign dragged on the score is moved as LilyPond moves it: `-\\tweak
// DynamicText.extra-offset #'(x . y)` before it, in staff spaces, x to the
// right and y up, from where the engraver put it. A curve's four control
// points are moved each by its own offset, `-\\shape #'((dx . dy) …)` (a
// list of such lists when a line break parts the curve), and a hairpin's
// ends are drawn in, `-\\tweak Hairpin.shorten-pair #'(left . right)`. They
// are kept in the note's `tweaks`, with what was written there already (a
// colour): each with its own `-` and its grob named, which is how the
// engraver reads several before one sign, the \\shape last, next to its curve.

/** The grob a sign is drawn as, by what `ev.tweaks` calls it. */
const SIGN_GROBS = { dynamic: "DynamicText", hairpin: "Hairpin", slur: "Slur", phrase: "PhrasingSlur", tie: "Tie", art: "Script", finger: "Fingering", text: "TextScript" };
/** What the editor sets of a sign by hand. */
const SIGN_SET = ["extra-offset", "shorten-pair", "shape"];
/** A sign is placed to a tenth of a staff space. */
export const SIGN_STEP = 0.1;
/** How far a sign goes from its place, in staff spaces: a slip of the hand does not send it off the page. */
export const SIGN_REACH = 40;

/** The grob of the sign `on`, or null for what is not one. */
export const signGrob = (on) => SIGN_GROBS[String(on).split(":")[0]] ?? null;

/** `n` to a tenth, within reach, never -0. */
function tenth(n) {
  const r = Math.round(Math.max(-SIGN_REACH, Math.min(SIGN_REACH, Number(n) || 0)) * 10) / 10;
  return r === 0 ? 0 : r;
}

/** The commands of a tweak's text one by one: [{ prop, text }], `prop` "extra-offset", "shape", "color"… */
function tweakParts(text) {
  const parts = [];
  let k = skipBlank(text, 0);
  while (k < text.length) {
    if ("-^_".includes(text[k])) k = skipBlank(text, k + 1);
    const command = TWEAKS.includes(commandAt(text, k)) ? tweakAt(text, k) : null;
    // What does not read is kept whole, as it is.
    if (!command) {
      parts.push({ prop: "", text: text.slice(k).trim() });
      break;
    }
    const prop = command.text.startsWith("\\shape") ? "shape" : /^\\tweak\s+(?:[A-Za-z]+\.)*(?:#')?([A-Za-z][A-Za-z-]*)/.exec(command.text)?.[1] ?? "";
    parts.push({ prop, text: command.text });
    k = skipBlank(text, command.end);
  }
  return parts;
}

/** Every (x . y) of a Scheme value, as numbers. */
const pairsIn = (text) => [...text.matchAll(/\(\s*(-?\d*\.?\d+)\s+\.\s+(-?\d*\.?\d+)\s*\)/g)].map((m) => [Number(m[1]), Number(m[2])]);

/** Whether the note has the sign `on` to move: its dynamic, that articulation, those words… */
export function hasSign(ev, on) {
  if (!ev || !signGrob(on)) return false;
  const [kind, ...rest] = String(on).split(":");
  const name = rest.join(":");
  if (kind === "dynamic") return Boolean(ev.dynamic);
  if (kind === "hairpin") return Boolean(ev.hairpin);
  if (kind === "slur") return Boolean(ev.slurStart);
  if (kind === "phrase") return Boolean(ev.phraseStart) && !ev.rest;
  if (kind === "tie") return Boolean(ev.tie) && !ev.rest;
  if (kind === "art") return Boolean(SCRIPTS[name]) && (ev.arts ?? []).includes(name);
  if (kind === "finger") {
    if (ev.rest) return false;
    const onHead = (f) => ev.pitches.length > 1 && ev.pitches.some((p) => p.d === f.head);
    return (ev.fingers ?? []).some((f) => f.text === name && !f.circled && !onHead(f));
  }
  return ev.chord === name || (ev.texts ?? []).some((t) => t.text === name);
}

/**
 * How the sign `on` of a note is set by hand: `{ offset: [x, y], shorten:
 * [left, right], shape: [[[dx, dy] × 4] a piece] }` — zeros and an empty
 * list where nothing is set.
 */
export function signTweak(ev, on) {
  const out = { offset: [0, 0], shorten: [0, 0], shape: [] };
  const entry = (ev?.tweaks ?? []).find((x) => x.on === on);
  for (const part of entry ? tweakParts(entry.text) : []) {
    const pairs = pairsIn(part.text);
    if (part.prop === "extra-offset" && pairs.length === 1) out.offset = pairs[0];
    else if (part.prop === "shorten-pair" && pairs.length === 1) out.shorten = pairs[0];
    else if (part.prop === "shape" && pairs.length && pairs.length % 4 === 0) out.shape = Array.from({ length: pairs.length / 4 }, (_, k) => pairs.slice(4 * k, 4 * k + 4));
  }
  return out;
}

/** Whether the sign `on` of a note is moved, reshaped or shortened by hand. */
export function signIsSet(ev, on) {
  const set = signTweak(ev, on);
  return [...set.offset, ...set.shorten, ...set.shape.flat(2)].some((n) => n !== 0);
}

/**
 * The sign `on` of the note `i` of staff `s` set by hand: `offset` [x, y]
 * (staff spaces, y up), `shorten` [left, right] (a hairpin's ends drawn in),
 * `shape` (a curve's pieces, four [dx, dy] each) — each to a tenth of a
 * space; what is left out stays as it is, and zeros take the setting away.
 * What else is written before the sign (a colour) stays. Refused for a sign
 * the note has not, or a setting the sign does not take.
 * @param {Record<string, any>} score
 * @param {number} s
 * @param {number} i
 * @param {string} on
 * @param {{ offset?: number[], shorten?: number[], shape?: number[][][] }} [settings]
 */
export function setSignTweak(score, s, i, on, { offset, shorten, shape } = {}) {
  const ev = score.staves[s]?.events[i];
  const grob = signGrob(on);
  if (!hasSign(ev, on)) throw new Error(tr("That sign is no longer on its note."));
  const curve = ["Slur", "PhrasingSlur", "Tie"].includes(grob);
  if (shape && !curve) throw new Error(tr("Only a slur, a phrasing slur or a tie is reshaped."));
  if (shorten && grob !== "Hairpin") throw new Error(tr("Only a hairpin's ends are moved."));
  const now = signTweak(ev, on);
  const next = {
    offset: (offset ?? now.offset).map(tenth),
    shorten: (shorten ?? now.shorten).map(tenth),
    shape: (shape ?? now.shape).map((piece) => [0, 1, 2, 3].map((k) => [tenth(piece?.[k]?.[0]), tenth(piece?.[k]?.[1])])),
  };
  // Pieces left as the engraver draws them, after the last one reshaped, are not written.
  while (next.shape.length && next.shape.at(-1).flat().every((n) => n === 0)) next.shape.pop();
  /** @param {number[]} xy */
  const pair = ([x, y]) => `#'(${x} . ${y})`;
  const pieces = next.shape.map((piece) => `(${piece.map(([x, y]) => `(${x} . ${y})`).join(" ")})`);
  const written = [];
  if (next.offset.some((n) => n !== 0)) written.push(`\\tweak ${grob}.extra-offset ${pair(next.offset)}`);
  if (next.shorten.some((n) => n !== 0)) written.push(`\\tweak ${grob}.shorten-pair ${pair(next.shorten)}`);
  // The \\shape last: the engraver reads it right before its curve.
  if (pieces.length) written.push(`\\shape #'${pieces.length === 1 ? pieces[0] : `(${pieces.join(" ")})`}`);
  const entry = (ev.tweaks ?? []).find((x) => x.on === on);
  // What was written there already, its grob named: it no longer stands right before its sign.
  const kept = (entry ? tweakParts(entry.text) : []).filter((part) => !SIGN_SET.includes(part.prop))
    .map((part) => (written.length ? part.text.replace(/^\\tweak\s+(?:#')?(?=[a-z][A-Za-z-]*(?:\s|$))/, `\\tweak ${grob}.`) : part.text));
  const text = [...kept, ...written].join(" -");
  const others = (ev.tweaks ?? []).filter((x) => x.on !== on);
  ev.tweaks = text ? [...others, { on, lead: entry?.lead ?? "-", text }] : others;
  if (!ev.tweaks.length) delete ev.tweaks;
}

/** The sign `on` back where the engraver puts it, as it draws it: its offset, its shape and its ends let go. */
export function resetSign(score, s, i, on) {
  const grob = signGrob(on);
  setSignTweak(score, s, i, on, { offset: [0, 0], ...(grob === "Hairpin" ? { shorten: [0, 0] } : {}), ...(["Slur", "PhrasingSlur", "Tie"].includes(grob) ? { shape: [] } : {}) });
}

/**
 * What the engraver's warnings (Parsed.warnings) name as passed over — a
 * layout setting (`\\override Stem.direction`), a `\\layout` block, a header
 * field no title prints — each once: what a rewrite leaves out. A movement
 * the engraver could not set is not a setting (see MOVEMENTS).
 */
export function passedOver(warnings) {
  return shortList(passedOverAll(warnings));
}
