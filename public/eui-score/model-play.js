// The score as it is heard: its repeats played out and its D.S. and D.C.
// taken (`playedSource`, which eui-score.js asks for to write a MIDI file),
// its passes and tempo, its channels.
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
    WHOLE, barAt, barStart, notated, starts, ticksOf, upperOf,
  },
  {
    M_TICKS, barLength, lengthOf, tempoMarks,
  },
  {
    isPlain, metaLaneKeys, playOrder, speedAt, staffLanes, toLilyPond, voiceOf,
  },
  {
    fromParsed,
  },
] = await Promise.all([
  /** @type {Promise<typeof import("./model-music.js")>} */ (import(`./model-music.js${V}`)),
  /** @type {Promise<typeof import("./model-score.js")>} */ (import(`./model-score.js${V}`)),
  /** @type {Promise<typeof import("./model-write.js")>} */ (import(`./model-write.js${V}`)),
  /** @type {Promise<typeof import("./model-read.js")>} */ (import(`./model-read.js${V}`)),
]);

/** The notes moved to `grid` (ticks): a note shorter than a step lasts a step. */
export function quantize(notes, grid) {
  return notes.map((n) => {
    const t0 = Math.round(n.t0 / grid) * grid;
    const t1 = Math.max(t0 + grid, Math.round(n.t1 / grid) * grid);
    return { ...n, t0, t1 };
  });
}

/**
 * The LilyPond a MIDI file is written from: `source` with every repeat
 * played out and its D.S. and D.C. taken, when this model reads it —
 * `parse` is eui-score's `score_json`. A source with neither, or one the
 * model cannot read, is played as it is written: the engraver's own MIDI
 * plays a repeat once, then each of its endings.
 */
export function playedSource(source, parse) {
  if (!/\\(repeat|jump)\b/.test(source)) return source;
  let read;
  try {
    read = fromParsed(JSON.parse(parse(source)), source);
  } catch {
    return source;
  }
  return read.score ? toLilyPond(read.score, { unfold: true }).source : source;
}

/** How long the music breathes after a fermata, in seconds: eui-score's FERMATA_BREATH_SECONDS (#977). */
export const FERMATA_BREATH_SECONDS = 2;

/**
 * Each fermata shape's hold as eui-score's MIDI plays it: `extra` is the
 * fraction of the note's written value held past its written end, `breath`
 * the silence in seconds before the next beat.
 */
export const FERMATA_SHAPES = {
  veryshortfermata: { extra: 1 / 8, breath: 0.5 },
  shortfermata: { extra: 1 / 4, breath: 1 },
  henzeshortfermata: { extra: 1 / 4, breath: 1 },
  fermata: { extra: 1 / 2, breath: FERMATA_BREATH_SECONDS },
  longfermata: { extra: 3 / 4, breath: 3 },
  henzelongfermata: { extra: 3 / 4, breath: 3 },
  verylongfermata: { extra: 1, breath: 4 },
};

/**
 * Where bar `b`'s fermatas hold, as eui-score's MIDI holds them (#977):
 * - Several fermatas starting on the same beat (e.g. a melody dotted quarter
 *   over a sustained dotted-half chord, both marked `\fermata`) are one
 *   musical fermata: they hold once, at the shortest note's end.
 * - When fermatas from different beats end together, the longest duration and
 *   widest shape hold.
 * Returns [{ at, ticks }]: `at` ticks into the bar, `ticks` the whole wait.
 */
function holdsIn(score, b, fermatas = fermataNotes(score), marks = tempoMarks(score)) {
  const from = barStart(score, b);
  const to = from + barLength(score, b);
  const byStart = new Map();
  for (const { at, ticks, extra, breath } of fermatas.get(b) ?? []) {
    if (at < from || at >= to) continue;
    const prev = byStart.get(at);
    byStart.set(at, {
      ticks: prev ? Math.min(prev.ticks, ticks) : ticks,
      extra: Math.max(prev?.extra ?? 0, extra),
      breath: Math.max(prev?.breath ?? 0, breath),
    });
  }
  if (!byStart.size) return [];
  const byEnd = new Map();
  for (const [at, { ticks, extra, breath }] of byStart) {
    const end = at + ticks - from;
    const prev = byEnd.get(end);
    byEnd.set(end, {
      ticks: Math.max(prev?.ticks ?? 0, ticks),
      extra: Math.max(prev?.extra ?? 0, extra),
      breath: Math.max(prev?.breath ?? 0, breath),
    });
  }
  const speed = speedAt(score, b, marks);
  return [...byEnd]
    .map(([at, { ticks, extra, breath }]) => ({ at, ticks: Math.floor(ticks * extra) + breathTicks(speed, breath) }))
    .sort((x, y) => x.at - y.at);
}

/** `seconds` (default FERMATA_BREATH_SECONDS) in ticks at `bpm` beats of `base` (4 a quarter) a minute. */
export function breathTicks({ bpm, base }, seconds = FERMATA_BREATH_SECONDS) {
  if (!(bpm > 0) || !(base > 0)) return 0;
  return Math.round((seconds * bpm) / 60 * (WHOLE / base));
}

/**
 * The notes under a fermata, by the bars they may start in: Map bar → [{ at,
 * ticks, extra, breath }], staff by staff, in order. Read once for every pass
 * (#689): each note is listed beside the bar it starts in and the bars either
 * side of it, which holdsIn narrows to the bar's own.
 */
function fermataNotes(score) {
  const out = new Map();
  for (const staff of score.staves) {
    const at = starts(staff);
    staff.events.forEach((ev, k) => {
      if (ev.rest || !ev.arts?.length) return;
      const shape = ev.arts.map((a) => FERMATA_SHAPES[a]).find(Boolean);
      if (!shape) return;
      const note = { at: at[k], ticks: ticksOf(ev), extra: shape.extra, breath: shape.breath };
      const bar = barAt(score, at[k]);
      for (const b of [bar - 1, bar, bar + 1]) {
        if (!out.has(b)) out.set(b, []);
        out.get(b).push(note);
      }
    });
  }
  return out;
}

/** Seconds from a pass's start to `into` ticks into its bar, the fermatas before it held. */
export function intoPass(p, into) {
  if (p.curve) {
    // A glide through the bar: each fermata held at the speed where it is.
    const held = p.holds.filter((h) => h.at <= into).reduce((sum, h) => sum + holdSeconds(p, h), 0);
    return curveTime(p.curve, 0, into) + held;
  }
  const held = p.holds.filter((h) => h.at <= into).reduce((sum, h) => sum + h.ticks, 0);
  return ((into + held) / M_TICKS(p.base)) * (60 / p.bpm);
}

/** A fermata's hold in pass `p`, in seconds: at the speed where it is held. */
const holdSeconds = (p, h) => (p.curve ? (h.ticks * 240) / WHOLE / curveSpeed(p.curve, h.at) : (h.ticks / M_TICKS(p.base)) * (60 / p.bpm));

/** Pass `p`'s length as played, in ticks: its bar's, and its fermatas' holds — as the MIDI file has it. */
export function passTicks(score, p) {
  return barLength(score, p.bar) + p.holds.reduce((sum, h) => sum + h.ticks, 0);
}

/**
 * Seconds from pass `p`'s start to `u` ticks into it as played: a fermata's
 * hold counted where the MIDI holds it, after the held note's written end.
 */
export function passSeconds(p, u) {
  let held = 0;
  for (const h of [...p.holds].sort((a, b) => a.at - b.at)) {
    const from = h.at + held;
    if (u < from) break;
    if (u < from + h.ticks) return intoPass(p, h.at) - holdSeconds(p, h) + ((u - from) / h.ticks) * holdSeconds(p, h);
    held += h.ticks;
  }
  return intoPass(p, u - held);
}

/** A gliding bar's clock line: [{ sec, q }] every sixteenth, `q` the quarters into it. */
function stepsOf(p, length) {
  const out = [];
  for (let x = 0; ; x = Math.min(length, x + WHOLE / 16)) {
    out.push({ sec: p.start + intoPass(p, x), q: x / (WHOLE / 4) });
    if (x >= length) return out;
  }
}

/** Every pass through a bar, in the order they sound: [{ bar, start, end, bpm, base, holds }], in seconds. */
export function playback(score) {
  let sec = 0;
  // A rit. or an accel. on the way: the bars it touches glide (`curve`), and give their clock's steps.
  const ramps = tempoRamps(score);
  const curves = new Map();
  // Read once, not again for every bar (#689).
  const marks = tempoMarks(score);
  const fermatas = fermataNotes(score);
  return playOrder(score).map((bar) => {
    const { bpm, base } = speedAt(score, bar, marks);
    const start = sec;
    const pass = { bar, start, end: 0, bpm, base, holds: holdsIn(score, bar, fermatas, marks) };
    if (ramps.length) {
      if (!curves.has(bar)) curves.set(bar, curveOf(score, ramps, bar));
      if (curves.get(bar)) pass.curve = curves.get(bar);
    }
    const length = barLength(score, bar);
    sec += intoPass(pass, length);
    pass.end = sec;
    if (pass.curve) pass.steps = stepsOf(pass, length);
    return pass;
  });
}

/** When time `t` (ticks) sounds, in seconds, on each pass through its bar. */
export function playedAt(score, passes, t) {
  const bar = barAt(score, t);
  const into = t - barStart(score, bar);
  return passesThrough(passes, bar).map((p) => p.start + intoPass(p, into));
}

// The passes by their bar, for each playback read: asked for every note, a
// filter of every pass made lighting a long score's notes take seconds (#689).
const passesByBar = new WeakMap();

/** The passes of `passes` through bar `bar`, in order. */
export function passesThrough(passes, bar) {
  let known = passesByBar.get(passes);
  if (!known || known.length !== passes.length) {
    known = { length: passes.length, bars: new Map() };
    for (const p of passes) {
      if (!known.bars.has(p.bar)) known.bars.set(p.bar, []);
      known.bars.get(p.bar).push(p);
    }
    passesByBar.set(passes, known);
  }
  return known.bars.get(bar) ?? [];
}

/**
 * When lane `s`'s note `i` (starting at `t`, ticks) is heard, on each pass
 * through its bar: after its grace notes, which take their time from it —
 * as long as they are written, half the note at most, as eui-score plays them.
 */
export function heardAt(score, passes, s, i, t = starts(score.staves[s])[i]) {
  const ev = score.staves[s].events[i];
  const graces = (ev.graces ?? []).reduce((sum, g) => sum + notated(g.base, g.dots), 0);
  const stolen = graces > 0 ? Math.max(1, Math.min(graces, Math.floor(ticksOf(ev) / 2))) : 0;
  return playedAt(score, passes, t).map((sec, k) => {
    const p = passesThrough(passes, barAt(score, t))[k];
    return sec + (stolen / M_TICKS(p.base)) * (60 / p.bpm);
  });
}

// ---- MIDI channels (#389) -------------------------------------------------------------
//
// eui-score numbers a staff's channel by its place (the tenth skipped, kept
// for the drums) and stops at the sixteenth: past fifteen staves, the last
// ones play on one channel, in the instrument of the last heard. `channels`
// plans them so that they do not: as eui-score numbers them when nothing
// collides; else each pitched staff a channel of its own while fifteen are
// enough; else staves of the same instrument and the same mixer settings
// (and no curves of their own) sharing one, and past fifteen of those a
// second MIDI port (a third…), sixteen channels more each, the drums' tenth
// left out there too. `channel` is the synthesizer's: port × 16 + the
// channel written in the file. channels.js rewrites the engraver's MIDI so.

/** The channels a port gives pitched staves: all but the drums' tenth. */
export const PITCHED_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];

/** The channel eui-score itself gives the `k`th staff. */
export function engineChannel(drums, k) {
  return drums ? 9 : k < 9 ? k : Math.min(15, k + 1);
}

/** A value as text, its keys sorted: two settings alike read alike. */
const canonical = (x) =>
  Array.isArray(x)
    ? `[${x.map(canonical).join(",")}]`
    : x && typeof x === "object"
      ? `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(",")}}`
      : JSON.stringify(x ?? null);

/** What two pitched staves must have alike to share a channel: the instrument, the mixer's settings, no curves, no keyswitch, no synthesizer or own SoundFont (#391). */
function sharingKey(score, lane) {
  const alike = [];
  for (const [, lanes] of metaLaneKeys()) {
    if (lanes.channel === "none") continue;
    const map = lanes.of(score.meta);
    const value = isPlain(map) ? map[lane] : undefined;
    // Curves, keyswitches and program changes (#670), a synthesizer, an own SoundFont (#391): the whole channel's.
    if (lanes.channel === "own") {
      if (value && (!isPlain(value) || Object.keys(value).length)) return `lane ${lane}`;
    } else alike.push(canonical(value ?? {}));
  }
  return `${score.staves[lane].instrument ?? ""}|${alike.join("|")}`;
}

/** The synthesizer channel of the `n`th pitched slot: port after port, the tenth left out. */
const slot = (n) => 16 * Math.floor(n / 15) + PITCHED_CHANNELS[n % 15];

/**
 * Each staff and its MIDI channel: [{ lane, name, channel, port }] — `port`
 * the file's MIDI port, `channel` the synthesizer's (port × 16 + the file's).
 * The staff `padded` adds never moves the others: it takes a channel of its
 * own after them.
 */
export function channels(score) {
  const rows = staffLanes(score).map((lane, k) => ({ lane, name: score.staves[lane].name || `Staff ${k + 1}`, channel: engineChannel(score.staves[lane].drums, k) }));
  const real = rows.filter((r) => !score.staves[r.lane].padding);
  const pitched = real.filter((r) => !score.staves[r.lane].drums);
  if (new Set(pitched.map((r) => r.channel)).size !== pitched.length) {
    if (pitched.length <= PITCHED_CHANNELS.length) pitched.forEach((r, n) => (r.channel = slot(n)));
    else {
      const groups = new Map();
      for (const r of pitched) {
        const key = sharingKey(score, r.lane);
        if (!groups.has(key)) groups.set(key, slot(groups.size));
        r.channel = groups.get(key);
      }
    }
  }
  const used = new Set(real.map((r) => r.channel));
  for (const r of rows) {
    if (!score.staves[r.lane].padding) continue;
    if (used.has(r.channel)) {
      let n = 0;
      while (used.has(slot(n))) n++;
      r.channel = slot(n);
    }
    used.add(r.channel);
  }
  return rows.map((r) => ({ ...r, port: Math.floor(r.channel / 16) }));
}

/** Whether lane `s` is on a staff of two parts, `\\partCombine`. */
export function isCombined(score, s) {
  return Boolean(score.staves[upperOf(score, s)]?.combine);
}

/** The part lane `s` is on a \\partCombine staff: 1 or 2; 0 on any other. */
export function partOfLane(score, s) {
  return isCombined(score, s) ? voiceOf(score, s) : 0;
}

// ---- Tempo ramps: rit., rall., accel. played ---------------------------------------------
//
// A rit., a rall. or an accel. — a `\tempo "rit."`, the words over a note
// (`^\markup "accel."`), or a text spanner's (`\startTextSpan`, its left text
// "rit.") — makes the speed glide, from where it stands, to the next tempo
// indication: to its speed when it gives one (`\tempo 4 = 60`), else by
// RAMP_FACTOR. A spanner glides to its end. The words with a speed
// (`\tempo "rit." 4 = 60`) glide to that speed. "a tempo" or "Tempo I" go
// back to the speed before; a glide that ends otherwise holds its speed.

const SLOWER = /\b(rit|ritard|ritardando|rall|rallentando|allarg|allargando|calando|slentando)\b/i;
const FASTER = /\b(accel|accelerando|stringendo|string\.|incalzando)/i;
const BACK = /\b(a\s+tempo|tempo\s+(i|1|primo))\b/i;

/** How far a glide with no speed to reach goes: three quarters as fast, or a quarter faster. */
export const RAMP_FACTOR = { slower: 0.75, faster: 1.25 };

/** "slower", "faster", or null: which way words such as "poco rit." make the speed go. */
export function rampOf(text) {
  if (!text || BACK.test(text)) return null;
  if (SLOWER.test(text)) return "slower";
  if (FASTER.test(text)) return "faster";
  return null;
}

/** A tempo as quarters a minute. */
const qpmOf = ({ bpm, base }) => (bpm * 4) / (base || 4);

/**
 * The stretches where the speed is not the bars' own, in written ticks:
 * [{ t0, t1, q0, q1 }], the speed (quarters a minute) gliding from q0 to q1
 * — the same, for a speed a glide left behind.
 */
export function tempoRamps(score) {
  const end = Math.max(0, ...score.staves.map(lengthOf));
  const begins = [];
  const stops = [];
  for (const c of tempoMarks(score)) {
    const t = barStart(score, c.bar) + c.pos;
    const way = rampOf(c.tempo.text);
    if (way) begins.push({ t, way, target: c.tempo.bpm ? qpmOf(c.tempo) : null, before: Math.max(0, c.pos > 0 ? c.bar : c.bar - 1) });
    else stops.push({ t, qpm: c.tempo.bpm ? qpmOf(c.tempo) : null, back: BACK.test(c.tempo.text ?? "") || Boolean(c.tempo.bpm) });
  }
  for (const staff of score.staves) {
    const at = starts(staff);
    staff.events.forEach((ev, i) => {
      for (const words of ev.texts ?? []) {
        const way = rampOf(words.text);
        if (way) begins.push({ t: at[i], way, target: null });
        else if (BACK.test(words.text)) stops.push({ t: at[i], qpm: null, back: true });
      }
      const way = ev.spanStart != null ? rampOf(ev.spanStart) : null;
      if (!way) return;
      const k = staff.events.findIndex((x, j) => j > i && x.spanEnd);
      begins.push({ t: at[i], way, target: null, until: k < 0 ? end : at[k] });
    });
  }
  const seen = new Set();
  const ramps = begins.sort((a, b) => a.t - b.t).filter((b) => !seen.has(b.t) && seen.add(b.t));
  stops.sort((a, b) => a.t - b.t);
  const step = (b) => qpmOf(speedAt(score, b));
  const out = [];
  let held = null;
  ramps.forEach((r, k) => {
    // A speed a glide left behind holds until the next indication.
    if (held && stops.some((s) => s.t >= held.t0 && s.t <= r.t)) {
      const stop = stops.find((s) => s.t >= held.t0);
      if (stop.t > held.t0) out.push({ t0: held.t0, t1: stop.t, q0: held.q, q1: held.q });
      held = null;
    }
    const stop = stops.find((s) => s.t > r.t);
    const next = ramps[k + 1]?.t ?? Infinity;
    const t1 = Math.min(r.until ?? Infinity, stop?.t ?? Infinity, next, end);
    if (held) out.push({ t0: held.t0, t1: r.t, q0: held.q, q1: held.q });
    const from = held ? held.q : step(r.before ?? barAt(score, r.t));
    held = null;
    if (t1 <= r.t) return;
    const reached = stop && stop.t === t1 && r.until == null ? stop.qpm : null;
    const to = r.target ?? reached ?? from * RAMP_FACTOR[r.way];
    out.push({ t0: r.t, t1, q0: from, q1: to });
    // Arrived without a new speed written there: the glide's speed holds.
    if (!(stop && stop.t === t1 && stop.back) && r.target == null) held = { t0: t1, q: to };
  });
  if (held) {
    const stop = stops.find((s) => s.t >= held.t0);
    const t1 = Math.min(stop?.t ?? end, end);
    if (t1 > held.t0) out.push({ t0: held.t0, t1, q0: held.q, q1: held.q });
  }
  // A speed set inside a bar: from where it stands to the bar's end (the bars after it are its own).
  for (const m of score.midTempos ?? []) {
    if (!m.tempo.bpm) continue;
    const t0 = barStart(score, m.bar) + m.pos;
    const later = (score.midTempos ?? []).filter((x) => x.tempo.bpm && x.bar === m.bar && x.pos > m.pos).map((x) => barStart(score, x.bar) + x.pos);
    const t1 = Math.min(barStart(score, m.bar + 1), ...later, end);
    if (t1 > t0 && !out.some((r) => r.t0 < t1 && r.t1 > t0)) out.push({ t0, t1, q0: qpmOf(m.tempo), q1: qpmOf(m.tempo) });
  }
  return out.sort((x, y) => x.t0 - y.t0);
}

/**
 * Bar `b`'s speed where the ramps touch it, as pieces over the bar: [{ x0,
 * x1, q0, q1 }] in ticks from its start, quarters a minute — null where none does.
 */
function curveOf(score, ramps, b) {
  const from = barStart(score, b);
  const length = barLength(score, b);
  const touching = ramps.filter((r) => r.t0 < from + length && r.t1 > from);
  if (!touching.length) return null;
  const plain = qpmOf(speedAt(score, b));
  const edges = [...new Set([0, length, ...touching.flatMap((r) => [r.t0 - from, r.t1 - from]).filter((x) => x > 0 && x < length)])].sort((x, y) => x - y);
  const pieces = [];
  for (let k = 0; k + 1 < edges.length; k++) {
    const [x0, x1] = [edges[k], edges[k + 1]];
    const r = touching.find((u) => u.t0 - from <= x0 && u.t1 - from >= x1);
    const at = (x) => (r ? r.q0 + ((r.q1 - r.q0) * (x + from - r.t0)) / (r.t1 - r.t0) : plain);
    pieces.push({ x0, x1, q0: at(x0), q1: at(x1) });
  }
  return pieces;
}

/** Seconds from `a` to `b` (ticks into the bar) along a bar's curve. */
function curveTime(curve, a, b) {
  let sec = 0;
  for (const p of curve) {
    const [x0, x1] = [Math.max(a, p.x0), Math.min(b, p.x1)];
    if (x1 <= x0) continue;
    const at = (x) => p.q0 + ((p.q1 - p.q0) * (x - p.x0)) / (p.x1 - p.x0);
    const [qa, qb] = [at(x0), at(x1)];
    // The speed gliding evenly in ticks: the time is its inverse's integral.
    const span = Math.abs(qb - qa) < 1e-9 ? (x1 - x0) / qa : ((x1 - x0) * Math.log(qb / qa)) / (qb - qa);
    sec += (span * 240) / WHOLE;
  }
  return sec;
}

/** A bar's speed (quarters a minute) at `x` ticks into it, along its curve. */
function curveSpeed(curve, x) {
  const p = curve.find((u) => x >= u.x0 && x < u.x1) ?? curve[curve.length - 1];
  return p.q0 + ((p.q1 - p.q0) * (Math.min(x, p.x1) - p.x0)) / (p.x1 - p.x0);
}
