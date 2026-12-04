// The rhythm of notes heard in seconds (audio-import.js): where the beats
// fall, the metre, the pickup, and each note's place on the page. No model:
// the onsets say it. The tempo may drift; the beats follow it.
//
//   findBeats(attacks, { bpm })        → { beats, period } the beats, in seconds
//   findRhythm(notes, hits, opts)      → { bpm, time, unit, beats, pickup, compound }
//   placeNotes(notes, rhythm)          → the notes with t0 and t1 in ticks, snapped beat by beat
//
// A note is { key, startSec, endSec, velocity }; a hit a drum's { key, startSec }.
// No DOM: tests/js/audio_rhythm.test.mjs.

const V = new URL(import.meta.url).search;
const M = await import(`./score-model.js${V}`);

/** Frames a second of the onset curve the beats are followed on. */
const FPS = 100;
/** Notes starting within this of one another are one attack, in seconds. */
const TOGETHER = 0.045;
/** The slowest and fastest beats looked for, in beats a minute. */
const SLOWEST = 46;
const FASTEST = 208;

/** The notes' and drums' starts gathered into attacks: `{ t, w }`, the louder, longer and lower the heavier. */
export function attacksOf(notes, hits = []) {
  const points = [
    ...notes.map((n) => ({ t: n.startSec, w: (n.velocity / 100) * (0.35 + Math.min(1, (n.endSec - n.startSec) / 0.5)) * (n.key < 52 ? 1.35 : 1) })),
    ...hits.map((h) => ({ t: h.startSec, w: h.key === 36 ? 1.6 : h.key === 38 ? 1.4 : 0.6 })),
  ].sort((a, b) => a.t - b.t);
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && p.t - last.first <= TOGETHER) {
      last.t = (last.t * last.w + p.t * p.w) / (last.w + p.w);
      last.w += p.w;
    } else out.push({ first: p.t, t: p.t, w: p.w });
  }
  // A chord of six is not six times a note.
  return out.map(({ t, w }) => ({ t, w: Math.sqrt(w) }));
}

/** The attacks as a curve, a soft bump at each. */
function curveOf(attacks, seconds) {
  const curve = new Float64Array(Math.ceil(seconds * FPS) + 1);
  for (const { t, w } of attacks) {
    const at = t * FPS;
    for (let i = Math.max(0, Math.floor(at - 8)); i <= Math.min(curve.length - 1, at + 8); i++) curve[i] += w * Math.exp(-0.5 * ((i - at) / 2.6) ** 2);
  }
  return curve;
}

/** The beats of `period` seconds, more or less, that fall on the most: Ellis's dynamic programming. */
function follow(curve, period) {
  const p = period * FPS;
  const n = curve.length;
  const best = new Float64Array(n);
  const from = new Int32Array(n).fill(-1);
  let sum = 0;
  for (const v of curve) sum += v * v;
  const scale = Math.sqrt(sum / n) || 1;
  const tight = 90;
  for (let i = 0; i < n; i++) {
    let top = 0;
    let at = -1;
    for (let j = Math.max(0, Math.round(i - 1.7 * p)); j <= i - 0.6 * p; j++) {
      const value = best[j] - tight * Math.log((i - j) / p) ** 2;
      if (value > top) {
        top = value;
        at = j;
      }
    }
    best[i] = curve[i] / scale + top;
    from[i] = at;
  }
  let end = n - 1;
  for (let i = Math.max(0, Math.round(n - 1 - p)); i < n; i++) if (best[i] > best[end]) end = i;
  const beats = [];
  for (let i = end; i >= 0; i = from[i]) beats.unshift(i / FPS);
  return beats;
}

/** Each attack's place in its beat, from 0 to 1, with the beat's number. */
function placesOf(attacks, beats) {
  const out = [];
  let k = 0;
  for (const a of attacks) {
    while (k + 2 < beats.length && beats[k + 1] <= a.t) k++;
    const length = beats[k + 1] - beats[k];
    const x = (a.t - beats[k]) / length;
    const beat = k + Math.floor(x);
    out.push({ beat, x: x - Math.floor(x), w: a.w, length });
  }
  return out;
}

// What a place in the beat costs to write, for a beat cut in two or four, and one cut in three.
const PLAIN = [[0, 0], [0.5, 0.45], [0.25, 0.9], [0.75, 0.9], [1, 0]];
const THREE = [[0, 0], [1 / 3, 0.75], [2 / 3, 0.75], [1, 0]];
const SIX = [[0, 0], [1 / 3, 0.35], [2 / 3, 0.35], [1 / 6, 0.95], [0.5, 0.95], [5 / 6, 0.95], [1, 0]];

/** What `x` costs on `places`: how far it is from the nearest, in 30 ms, and that place's price. */
const costOn = (places, x, length) => Math.min(...places.map(([at, price]) => price + Math.min(4, (Math.abs(x - at) * length) / 0.03) ** 1.5 * 0.3));

/** How well `beats` read the attacks: a low cost, and whether the beats are in three. */
function reading(attacks, beats) {
  const places = placesOf(attacks, beats);
  const byBeat = new Map();
  for (const p of places) byBeat.set(p.beat, [...(byBeat.get(p.beat) ?? []), p]);
  const total = (kind, extra = 0) => {
    let cost = 0;
    let weight = 0;
    for (const group of byBeat.values()) for (const p of group) {
      cost += p.w * costOn(kind, p.x, p.length);
      weight += p.w;
    }
    return cost / (weight || 1) + extra;
  };
  const plain = total(PLAIN);
  // A beat in three says itself clearly, or it is noise.
  const three = total(SIX, 0.3);
  // Beats nothing falls on: a tempo too fast.
  const empty = beats.filter((_, k) => !places.some((p) => (p.beat === k && p.x < 0.12) || (p.beat === k - 1 && p.x > 0.88))).length / (beats.length || 1);
  return { plain, three, empty, inThree: three < plain, cost: Math.min(plain, three) + 0.9 * empty };
}

/** A bass waiting longer than this, in beats, says its beats are too fast: the harmony moves once a bar or more. */
const BAR_OF_BASS = 4;

/**
 * Where the bass changes note, in seconds: the starts of the low notes
 * (under E3) that are not the one before again, an octave away or not. Under
 * a slow song in eighths, they say where the bars are when the attacks alone
 * say eighths (#1244).
 */
export function lowStarts(notes) {
  const low = notes.filter((n) => n.key < 52 && n.endSec - n.startSec >= 0.25).sort((a, b) => a.startSec - b.startSec);
  const changes = [];
  let was = -1;
  for (const n of low) {
    if (n.key % 12 === was) continue;
    was = n.key % 12;
    if (changes.length && n.startSec - changes.at(-1) <= TOGETHER * 2) changes[changes.length - 1] = n.startSec;
    else changes.push(n.startSec);
  }
  return changes;
}

/** What the bass's pace costs `period`: nothing while it moves at least once in BAR_OF_BASS beats of it, more the longer it waits. */
export function bassCost(low, period) {
  if (low.length < 5) return 0;
  const gaps = low.slice(1).map((t, k) => t - low[k]).sort((a, b) => a - b);
  const beats = gaps[gaps.length >> 1] / period;
  return Math.max(0, Math.log2(beats / BAR_OF_BASS));
}

/**
 * The beats of the music: the tempo whose beats read the attacks at the
 * least cost, near a walking one when several do, and under which the bass
 * (`low`, lowStarts') does not wait two bars. `bpm` says it instead.
 */
export function findBeats(attacks, { bpm = 0, low = [] } = {}) {
  if (attacks.length < 4) {
    const period = 60 / (bpm || 100);
    const start = attacks[0]?.t ?? 0;
    const end = (attacks.at(-1)?.t ?? 0) + period;
    return { beats: Array.from({ length: Math.ceil((end - start) / period) + 2 }, (_, k) => start + k * period), period, inThree: false };
  }
  const seconds = attacks.at(-1).t + 1;
  const curve = curveOf(attacks, seconds);
  const lagScore = (lag) => {
    let sum = 0;
    for (let i = 0; i + lag < curve.length; i++) sum += curve[i] * curve[i + lag];
    return sum;
  };
  const lags = [];
  for (let lag = Math.floor((60 / FASTEST) * FPS); lag <= Math.ceil((60 / SLOWEST) * FPS); lag++) lags.push({ lag, score: lagScore(lag) * (1 + (lag / FPS) * 0.08) });
  let candidates;
  if (bpm) candidates = [60 / bpm];
  else {
    const peaks = lags.filter((l, i) => i > 0 && i + 1 < lags.length && l.score >= lags[i - 1].score && l.score >= lags[i + 1].score).sort((a, b) => b.score - a.score).slice(0, 7);
    const seeds = peaks.length ? peaks : [{ lag: FPS * 0.6 }];
    candidates = [...new Set(seeds.flatMap(({ lag }) => [lag, lag / 2, lag * 2, lag * 1.5, lag / 1.5, lag * 3, lag / 3].map((l) => Math.round(l * 2) / 2)))]
      .map((lag) => lag / FPS)
      .filter((p) => p >= 60 / FASTEST && p <= 60 / SLOWEST);
  }
  let best = null;
  for (const period of candidates) {
    const beats = follow(curve, period);
    if (beats.length < 3) continue;
    const read = reading(attacks, beats);
    const real = (beats.at(-1) - beats[0]) / (beats.length - 1);
    const felt = Math.log2(60 / real / 92);
    const cost = read.cost + 0.42 * felt * felt + 0.6 * bassCost(low, real);
    if (!best || cost < best.cost) best = { beats, period: real, inThree: read.inThree, cost };
  }
  return best ?? { beats: [attacks[0].t, attacks[0].t + 0.6, attacks[0].t + 1.2], period: 0.6, inThree: false };
}

/** The beats moved onto the attacks they fall on, and carried on at both ends to hold every attack. */
function settle(beats, attacks, period) {
  const near = beats.map((b) => {
    let found = null;
    for (const a of attacks) if (Math.abs(a.t - b) < 0.09 * Math.min(1, period / 0.5) && (found === null || Math.abs(a.t - b) < Math.abs(found - b))) found = a.t;
    return found ?? b;
  });
  const out = near.map((b, k) => (k && b <= near[k - 1] ? beats[k] : b));
  const first = attacks[0]?.t ?? 0;
  const last = attacks.at(-1)?.t ?? 0;
  while (out[0] > first + 0.12 * period) out.unshift(out[0] - period);
  while (out.length > 2 && out[1] <= first + 0.06 * period) out.shift();
  while (out.at(-1) <= last + period) out.push(out.at(-1) + period);
  return out;
}

/** What each beat carries of a bar's first: weight, bass, length, a new harmony, the kick. */
function strengths(notes, hits, beats) {
  const out = [];
  const chroma = beats.map(() => new Float64Array(12));
  const starts = beats.map(() => ({ weight: 0, bass: 0, long: 0, kick: 0, snare: 0 }));
  const at = (t) => {
    let k = 0;
    while (k + 1 < beats.length && beats[k + 1] <= t) k++;
    const near = k + 1 < beats.length && beats[k + 1] - t < 0.15 * (beats[k + 1] - beats[k]) ? k + 1 : k;
    const onBeat = Math.abs(t - beats[near]) < 0.16 * ((beats[near + 1] ?? beats[near] + 0.6) - beats[near]);
    return { k: near, onBeat };
  };
  for (const n of notes) {
    const { k, onBeat } = at(n.startSec);
    const period = (beats.at(-1) - beats[0]) / Math.max(1, beats.length - 1);
    for (let j = k; j < beats.length && beats[j] < n.endSec - 0.1; j++) {
      // A note that comes after the beat is no part of its harmony.
      if (n.startSec <= beats[j] + 0.16 * period) chroma[j][((n.key % 12) + 12) % 12] += n.velocity / 100;
    }
    if (!onBeat) continue;
    const s = starts[k];
    s.weight += n.velocity / 100;
    s.long += Math.min(4, (n.endSec - n.startSec) / period);
    // The lower the note the more it says where the bar starts.
    s.bass = Math.max(s.bass, Math.max(0, (64 - n.key) / 24));
  }
  for (const h of hits) {
    const { k, onBeat } = at(h.startSec);
    if (!onBeat) continue;
    if (h.key === 36) starts[k].kick = 1;
    if (h.key === 38) starts[k].snare = 1;
    if (h.key === 49) starts[k].kick += 1;
  }
  for (let k = 0; k < beats.length; k++) {
    let change = 0;
    if (k) {
      let dot = 0;
      let a = 0;
      let b = 0;
      for (let pc = 0; pc < 12; pc++) {
        dot += chroma[k][pc] * chroma[k - 1][pc];
        a += chroma[k][pc] ** 2;
        b += chroma[k - 1][pc] ** 2;
      }
      change = a && b ? 1 - dot / Math.sqrt(a * b) : 0;
    }
    const s = starts[k];
    out.push(0.5 * Math.sqrt(s.weight) + 0.9 * s.bass + 0.45 * Math.sqrt(s.long) + 0.9 * change + 1.1 * s.kick - 0.9 * s.snare);
  }
  return out;
}

/** How alike beats `lag` apart are, over the piece: a bar's length says itself so. */
function likeness(strength, lag) {
  const n = strength.length - lag;
  if (n < lag) return 0;
  const mean = strength.reduce((a, b) => a + b, 0) / strength.length;
  let dot = 0;
  let a = 0;
  let b = 0;
  for (let k = 0; k < n; k++) {
    const x = strength[k] - mean;
    const y = strength[k + lag] - mean;
    dot += x * y;
    a += x * x;
    b += y * y;
  }
  return a && b ? dot / Math.sqrt(a * b) : 0;
}

/** The beat a long last note begins on, where the music ends; -1 when it has none, cut short or let go. */
function endOf(notes, beats, period) {
  const start = Math.max(...notes.map((n) => n.startSec));
  const length = Math.max(...notes.filter((n) => n.startSec > start - 0.12).map((n) => n.endSec - n.startSec));
  if (!(length >= 2 * period)) return -1;
  const at = beats.reduce((best, b, k) => (Math.abs(b - start) < Math.abs(beats[best] - start) ? k : best), 0);
  return Math.abs(beats[at] - start) < 0.16 * period ? at : -1;
}

/** A beat longer than this, in seconds, is slow. */
const SLOW = 0.75;

/**
 * Beats to a bar (2, 3 or 4) and the first bar's first beat, from what the
 * beats carry. `slow`: the beats are; `last`: the beat the music ends on.
 */
export function findMetre(strength, only = 0, { slow = false, last = -1 } = {}) {
  // The last beats, after the music, say nothing.
  const heard = strength.slice(0, strength.findLastIndex((v) => v > 0) + 1);
  const n = heard.length;
  const mean = heard.reduce((a, b) => a + b, 0) / (n || 1);
  const spread = Math.sqrt(heard.reduce((a, b) => a + (b - mean) ** 2, 0) / (n || 1)) || 1;
  let best = { bar: only || 4, first: 0, score: -Infinity };
  const starts = [];
  for (const bar of only ? [only] : [4, 3, 2]) {
    if (n < bar + 1) continue;
    for (let first = 0; first < bar; first++) {
      const down = heard.filter((_, k) => k % bar === first);
      const others = heard.filter((_, k) => k % bar !== first);
      const gap = down.reduce((a, b) => a + b, 0) / down.length - others.reduce((a, b) => a + b, 0) / (others.length || 1);
      // How sure: as a t-test is, by the share of bars in it; what two bars have alike says it too.
      const sure = (gap / spread) * Math.sqrt((down.length * others.length) / n);
      const alike = bar === 4 ? Math.max(likeness(heard, 4), 0.85 * likeness(heard, 2)) : likeness(heard, bar);
      // Four to a bar is the commonest; two, half of it, only where four does not fit, and hardly ever of slow beats.
      const usual = bar === 4 ? 1.1 : bar === 3 ? 0 : slow ? -1.5 : -0.5;
      const score = sure + 1.6 * alike + usual - 0.25 * first;
      starts.push({ bar, first, score });
      if (score > best.score) best = { bar, first, score };
    }
  }
  // Which beat of the bar is its first: music ends on one. How many beats it has is not said by that.
  if (last < 0) return best;
  const ends = (s) => s.score + (last >= s.first && (last - s.first) % s.bar === 0 ? 1.5 : 0);
  return starts.filter((s) => s.bar === best.bar).reduce((a, b) => (ends(b) > ends(a) ? b : a), best);
}

/**
 * The music's rhythm: `bpm`, `time` (its metre), `beats` in seconds, `unit`
 * the beat's ticks, `pickup` the ticks before the first full bar, `compound`
 * whether the beat is a dotted quarter. `time` and `bpm` said are kept.
 */
export function findRhythm(notes, hits = [], { bpm = 0, time = null } = {}) {
  const attacks = attacksOf(notes, hits);
  const compoundAsked = time ? time[1] === 8 && time[0] % 3 === 0 && time[0] > 3 : null;
  // A tempo said is the quarter's: a half note's beat is slower, an eighth's faster.
  const beatTicks = compoundAsked ? (3 * M.WHOLE) / 8 : time ? M.WHOLE / time[1] : M.WHOLE / 4;
  const found = findBeats(attacks, { bpm: (bpm * (M.WHOLE / 4)) / beatTicks, low: lowStarts(notes) });
  const beats = settle(found.beats, attacks, found.period);
  // A tempo said is the quarter's: its beats are not dotted.
  const compound = compoundAsked ?? (bpm ? false : found.inThree);
  const unit = compound ? (3 * M.WHOLE) / 8 : time ? M.WHOLE / time[1] : M.WHOLE / 4;
  const asked = time ? (compound ? time[0] / 3 : time[0]) : 0;
  const gaps = beats.slice(1).map((b, k) => b - beats[k]).sort((a, b) => a - b);
  const period = gaps[gaps.length >> 1] || 0.6;
  const metre = findMetre(strengths(notes, hits, beats), asked, { slow: !compound && period > SLOW, last: endOf(notes, beats, period) });
  // The quarter's tempo: what the score says at its head.
  const quarter = (60 / period) * (unit / (M.WHOLE / 4));
  return {
    bpm: bpm || Math.max(30, Math.min(240, Math.round(quarter))),
    time: time ?? (compound ? [metre.bar * 3, 8] : [metre.bar, 4]),
    unit,
    beats,
    pickup: metre.first * unit,
    compound,
  };
}

/** A time in seconds as a count of beats, between and past them. */
export function beatOf(sec, beats) {
  let lo = 0;
  let hi = beats.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (beats[mid] <= sec) lo = mid;
    else hi = mid - 1;
  }
  return lo + (sec - beats[lo]) / (beats[lo + 1] - beats[lo]);
}

/**
 * The notes with `t0` and `t1` in ticks. Each beat takes the plainest grid
 * that reads its starts — two, four or three to a beat — and a note lasts to
 * the next one of its part when it nearly does, as it would be written.
 * A beat in three is marked on its notes (`three`, its start in ticks).
 */
export function placeNotes(notes, rhythm, { grid = "auto" } = {}) {
  const { beats, unit, compound } = rhythm;
  const placed = notes.map((n) => ({ ...n, b0: beatOf(n.startSec, beats), b1: beatOf(n.endSec, beats) }));
  const period = (beats.at(-1) - beats[0]) / Math.max(1, beats.length - 1);
  const byBeat = new Map();
  for (const n of placed) {
    const k = Math.floor(n.b0 + 0.08);
    byBeat.set(k, [...(byBeat.get(k) ?? []), n]);
  }
  const kinds = compound
    ? [[[0, 1 / 3, 2 / 3, 1], 0], [[0, 1 / 6, 1 / 3, 0.5, 2 / 3, 5 / 6, 1], 0.28]]
    : grid === "quarter" ? [[[0, 1], 0]]
    : grid === "eighth" ? [[[0, 0.5, 1], 0]]
    : grid === "sixteenth" ? [[[0, 0.25, 0.5, 0.75, 1], 0]]
    : grid === "triplet" ? [[[0, 1 / 3, 2 / 3, 1], 0]]
    : [[[0, 1], 0], [[0, 0.5, 1], 0.1], [[0, 0.25, 0.5, 0.75, 1], 0.28], [[0, 1 / 3, 2 / 3, 1], 0.42]];
  const threes = new Set();
  const snapTo = (points, x) => points.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
  for (const [k, group] of byBeat) {
    let best = null;
    for (const [points, price] of kinds) {
      let error = 0;
      let weight = 0;
      for (const n of group) {
        const w = 0.2 + n.velocity / 100;
        error += w * Math.min(3, (Math.abs(snapTo(points, n.b0 - k) - (n.b0 - k)) * period) / 0.045) ** 2;
        weight += w;
      }
      const cost = error / weight + price;
    if (!best || cost < best.cost) best = { points, cost };
    }
    // Three to a beat only where the beat has an attack on a third of it.
    const three = !compound && best.points.length === 4;
    for (const n of group) n.t0 = Math.round((k + snapTo(best.points, n.b0 - k)) * unit);
    if (three && group.some((n) => n.t0 % unit)) threes.add(k * unit);
  }
  return { notes: placed, threes };
}

/**
 * Whether a note heard for `raw` goes on to the next one of its part, `gap`
 * later. Within a beat it does unless it is clearly cut short: a listener
 * loses the end of a note long before the player lets go. Over a longer gap
 * what is silent is a rest.
 */
function reaches(raw, gap, unit) {
  if (gap <= unit * 1.1) return raw >= gap * 0.35 || gap - raw <= unit * 0.5;
  return raw >= gap * 0.7 || gap - raw <= unit * 0.3;
}

/**
 * The lengths of one part's notes (with `t0`): to the next note when they
 * nearly reach it, else to the nearest value of the grid. One note a key at
 * a time; a chord's notes end together.
 */
export function settleLengths(part, rhythm, { threes = new Set(), chords = true } = {}) {
  const { unit, beats, compound } = rhythm;
  const fine = compound ? unit / 6 : unit / 4;
  const starts = [...new Set(part.map((n) => n.t0))].sort((a, b) => a - b);
  const next = new Map(starts.map((t, i) => [t, starts[i + 1] ?? Infinity]));
  const byStart = new Map();
  for (const n of part) byStart.set(n.t0, [...(byStart.get(n.t0) ?? []), n]);
  const out = [];
  for (const [t0, group] of byStart) {
    const until = next.get(t0);
    const lasting = group.map((n) => (n.b1 ?? beatOf(n.endSec, beats)) * unit - t0).sort((a, b) => a - b);
    const keys = new Map();
    for (const n of group) if (!keys.has(n.key) || keys.get(n.key).velocity < n.velocity) keys.set(n.key, n);
    const shared = lasting[lasting.length >> 1];
    for (const n of keys.values()) {
      const raw = chords ? shared : (n.b1 ?? beatOf(n.endSec, beats)) * unit - t0;
      const gap = until - t0;
      let length;
      if (Number.isFinite(gap) && reaches(raw, gap, unit)) length = gap;
      else {
        // Half a beat (a third, in compound time); half of that for a note that short.
        const half = compound ? unit / 3 : unit / 2;
        const step = raw < half * 0.75 ? half / 2 : half;
        length = Math.max(step, Math.round(raw / step) * step);
        if (Number.isFinite(gap)) length = Math.min(length, gap);
      }
      // Out of a beat in three, an end falls on that beat's thirds or its end.
      const inThree = [...threes].find((u) => t0 >= u && t0 < u + unit);
      if (inThree !== undefined && length !== gap) {
        const third = unit / 3;
        const end = t0 + length <= inThree + unit ? inThree + Math.max(third, Math.round((t0 + length - inThree) / third) * third) : t0 + length;
        length = Math.max(third, end - t0);
      }
      out.push({ ...n, t0, t1: t0 + Math.max(fine, Math.round(length)) });
    }
  }
  return out.sort((a, b) => a.t0 - b.t0 || a.key - b.key);
}
