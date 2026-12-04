// The rhythm found in notes heard (public/eui-score/audio-rhythm.js): beats
// that follow a drifting tempo, the metre, grids chosen beat by beat, lengths
// as they would be written.
//
//   node --test tests/js/audio_rhythm.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const R = await import("../../public/eui-score/audio-rhythm.js");
const M = await import("../../public/eui-score/score-model.js");
const QUARTER = M.WHOLE / 4;

/** Notes `[beat, length, key]` at `bpm`, its tempo swaying by `sway`. */
function play(list, bpm, sway = 0) {
  const at = (beat) => {
    let sec = 0.4;
    for (let k = 0; k < beat * 16; k++) sec += (60 / bpm / 16) * (1 + sway * Math.sin(k / 110)) * Math.min(1, beat * 16 - k);
    return sec;
  };
  return list.map(([beat, length, key, velocity = 90]) => ({ key, startSec: at(beat), endSec: at(beat + length * 0.9), velocity }));
}

/** `bars` bars of `n` beats: a low long note on the first, a chord on the others, the tune in eighths. */
const dance = (n, bars) => Array.from({ length: bars }, (_, b) => {
  const root = [48, 43, 41, 43][b % 4];
  return [[b * n, 1, root, 100], ...Array.from({ length: n - 1 }, (_, k) => [[b * n + k + 1, 0.9, 60, 60], [b * n + k + 1, 0.9, 64, 60]]).flat(), [b * n, 0.5, 72], [b * n + 0.5, 0.5, 74], [b * n + 1, 1, 76]];
}).flat();

test("a waltz is heard in three, a march in four", () => {
  const waltz = R.findRhythm(play(dance(3, 12), 140));
  assert.deepEqual(waltz.time, [3, 4]);
  assert.equal(waltz.pickup, 0);
  assert.ok(Math.abs(waltz.bpm - 140) <= 3, `140, heard ${waltz.bpm}`);
  const march = R.findRhythm(play(dance(4, 10), 108));
  assert.deepEqual(march.time, [4, 4]);
  assert.ok(Math.abs(march.bpm - 108) <= 3, `108, heard ${march.bpm}`);
});

test("a metre and a tempo said are kept, whatever is heard", () => {
  const notes = play(dance(3, 12), 140);
  assert.deepEqual(R.findRhythm(notes, [], { time: [4, 4] }).time, [4, 4]);
  assert.equal(R.findRhythm(notes, [], { bpm: 70 }).bpm, 70);
  const compound = R.findRhythm(notes, [], { time: [6, 8] });
  assert.equal(compound.compound, true);
  assert.equal(compound.unit, (3 * M.WHOLE) / 8);
});

test("the beats follow a tempo that sways: every note on its own beat", () => {
  const list = dance(4, 10);
  const notes = play(list, 100, 0.07);
  const rhythm = R.findRhythm(notes);
  const { notes: placed } = R.placeNotes(notes, rhythm);
  const off = placed.map((n, i) => n.t0 / QUARTER - list[i][0]);
  const shift = off[0];
  const wrong = off.filter((v) => Math.abs(v - shift) > 0.01).length;
  assert.equal(wrong, 0, `${wrong} of ${placed.length} notes off their beat`);
});

test("a beat in three is found among plain ones, and only there", () => {
  const list = [];
  for (let b = 0; b < 24; b++) {
    if (b % 4 === 2) for (const k of [0, 1, 2]) list.push([b + k / 3, 1 / 3, 72 + k]);
    else list.push([b, 0.5, 60], [b + 0.5, 0.5, 62]);
  }
  const rhythm = R.findRhythm(play(list, 96), [], { bpm: 96, time: [4, 4] });
  const { notes, threes } = R.placeNotes(play(list, 96), rhythm);
  assert.equal(threes.size, 6);
  for (const n of notes.filter((x) => x.key === 73)) assert.equal(n.t0 % QUARTER, QUARTER / 3);
  for (const n of notes.filter((x) => x.key === 62)) assert.equal(n.t0 % QUARTER, QUARTER / 2);
});

test("a note let go a little early lasts to the next one; a true rest stays", () => {
  const rhythm = { beats: Array.from({ length: 12 }, (_, k) => k * 0.5), unit: QUARTER, compound: false };
  const { notes } = R.placeNotes([
    { key: 60, startSec: 0, endSec: 0.4, velocity: 90 },
    { key: 62, startSec: 0.5, endSec: 0.95, velocity: 90 },
    { key: 64, startSec: 3, endSec: 3.5, velocity: 90 },
  ], rhythm);
  const out = R.settleLengths(notes, rhythm);
  assert.deepEqual(out.map((n) => [n.t0 / QUARTER, n.t1 / QUARTER]), [[0, 1], [1, 2], [6, 7]]);
});

test("too little music to find a beat in is still placed", () => {
  for (const notes of [[], play([[0, 1, 60]], 100), play([[0, 1, 60], [1, 1, 62]], 100)]) {
    const rhythm = R.findRhythm(notes);
    assert.ok(rhythm.beats.length >= 2 && Number.isFinite(rhythm.bpm), JSON.stringify(rhythm));
    assert.ok(R.placeNotes(notes, rhythm).notes.every((n) => Number.isFinite(n.t0)));
  }
});

test("a tempo said is the quarter's, whatever the beat: 2/2 and 3/8 fall on their own beats", () => {
  for (const [time, beat] of [[[2, 2], 1.2], [[3, 8], 0.3], [[4, 4], 0.6]]) {
    const { beats, bpm } = R.findRhythm(play(dance(4, 10), 100), [], { bpm: 100, time });
    const gaps = beats.slice(1).map((b, k) => b - beats[k]).sort((a, b) => a - b);
    const gap = gaps[gaps.length >> 1];
    assert.ok(Math.abs(gap - beat) < beat * 0.06, `${time.join("/")}: beats ${gap.toFixed(3)} s apart, not ${beat}`);
    assert.equal(bpm, 100);
  }
});

test("a short note alone is a sixteenth, not an eighth", () => {
  const rhythm = { beats: Array.from({ length: 12 }, (_, k) => k * 0.5), unit: QUARTER, compound: false };
  const { notes } = R.placeNotes([
    { key: 60, startSec: 0, endSec: 0.1, velocity: 90 },
    { key: 62, startSec: 2, endSec: 2.25, velocity: 90 },
    { key: 64, startSec: 4, endSec: 4.5, velocity: 90 },
  ], rhythm);
  const out = R.settleLengths(notes, rhythm);
  assert.deepEqual(out.map((n) => (n.t1 - n.t0) / QUARTER), [0.25, 0.5, 1]);
});

test("a note goes on to the next within a beat unless clearly cut short; over a longer gap, what is silent is a rest", () => {
  const rhythm = { unit: 480, beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((t) => t), compound: false };
  const lengths = (pairs) => R.settleLengths(pairs.map(([t0, lasts, key = 60]) => ({ key, velocity: 80, t0: t0 * 480, b1: t0 + lasts, startSec: 0, endSec: 0 })), rhythm)
    .map((n) => (n.t1 - n.t0) / 480);
  // Heard for 40 % of its beat: still the whole beat, the end is what a listener loses.
  assert.deepEqual(lengths([[0, 0.4], [1, 0.9]])[0], 1);
  // For a quarter of it: cut short.
  assert.ok(lengths([[0, 0.25], [1, 0.9]])[0] < 1);
  // Two beats of four: a half note and its rest, not a whole one.
  assert.equal(lengths([[0, 2.2], [4, 1]])[0], 2);
  assert.equal(lengths([[0, 3.1], [4, 1]])[0], 4);
  assert.equal(lengths([[0, 3], [3.25, 1]])[0], 3.25);
});

/** `bars` bars of four: chords every `chord` beats, a tune whose starts are `starts`. */
const slow = (bars, chord, starts) => Array.from({ length: bars }, (_, b) => {
  const root = [[48, 52, 55], [53, 57, 60], [55, 59, 62], [48, 52, 55]][b % 4];
  return [
    ...Array.from({ length: 4 / chord }, (_, q) => root.map((key) => [b * 4 + q * chord, chord, key, 75])).flat(),
    ...starts.map((p, i) => [b * 4 + p, (starts[i + 1] ?? 4) - p, 72 + ((i * 5 + b) % 9)]),
  ];
}).flat();

test("slow music in four is not read twice as fast, nor in two", () => {
  for (const [bpm, chord, starts] of [[56, 4, [0, 1, 1.5, 2, 3]], [60, 2, [0, 0.5, 1, 2, 2.5, 3]], [66, 2, [0, 1, 2, 3]]]) {
    const r = R.findRhythm(play(slow(8, chord, starts), bpm));
    assert.ok(Math.abs(r.bpm - bpm) <= 2, `${bpm}, heard ${r.bpm}`);
    assert.deepEqual(r.time, [4, 4]);
  }
});

test("a polka is in two; two slow beats, dotted or not, are told apart", () => {
  const polka = Array.from({ length: 10 }, (_, b) => [[b * 2, 1, 43, 100], [b * 2, 1, 60], [b * 2 + 1, 1, 64, 60], [b * 2, 0.5, 72], [b * 2 + 0.5, 0.5, 74]]).flat();
  assert.deepEqual(R.findRhythm(play(polka, 120)).time, [2, 4]);
  // Every second beat a little heavier: two to a bar of quick beats, four of slow ones.
  const beats = Array.from({ length: 24 }, (_, k) => (k % 2 ? 1 : 2) + 0.4 * Math.sin(k * 7));
  assert.equal(R.findMetre(beats).bar, 2);
  assert.equal(R.findMetre(beats, 0, { slow: true }).bar, 4);
});

test("a note after the beat that lasts does not make the next beat's harmony", () => {
  const list = Array.from({ length: 10 }, (_, b) => {
    const root = [[60, 64, 67], [65, 69, 72], [67, 71, 74], [60, 64, 67]][b % 4];
    return [...[0, 1, 2].flatMap((q) => root.map((key) => [b * 3 + q, 1, key, 70])), [b * 3 + 1.5, 1.9, 73, 110], [b * 3 + 1.5, 1.9, 78, 110]];
  }).flat();
  assert.deepEqual(R.findRhythm(play(list, 110)).time, [3, 4]);
});

test("music that ends on a long note starts its bars where that note falls; cut short, it says nothing", () => {
  const beats = (heavy) => Array.from({ length: 24 }, (_, k) => (k % 4 === 2 ? heavy : 1) + 0.4 * Math.sin(k * 7));
  // Bars that hardly start anywhere give way to the end; those that clearly do, do not.
  assert.equal(R.findMetre(beats(1.1), 4).first, 2);
  assert.equal(R.findMetre(beats(1.1), 4, { last: 20 }).first, 0);
  assert.equal(R.findMetre(beats(1.5), 4, { last: 20 }).first, 2);
  // How many beats a bar has is not said by how the music ends.
  const three = Array.from({ length: 24 }, (_, k) => (k % 3 ? 1 : 1.3) + 0.5 * Math.sin(k * 7));
  assert.equal(R.findMetre(three).bar, 3);
  assert.equal(R.findMetre(three, 0, { last: 20 }).bar, 3);
  // An even tune, then a last note on beat `at` that lasts `length`.
  const start = (at, length, step) => {
    const tune = Array.from({ length: Math.floor(at) }, (_, i) => [i, 1, 60 + ((i * step) % 12), 80]);
    const r = R.findRhythm(play([...tune, [at, length, 67, 80]], 100), [], { time: [4, 4], bpm: 100 });
    return r.pickup / r.unit;
  };
  for (const at of [20, 21, 22, 23]) assert.equal(start(at, 3, 7), at % 4, `a long last note on beat ${at}`);
  // Under two beats long, or between two beats, it is no end.
  assert.equal(start(20, 1.5, 7), 2);
  assert.equal(start(22.5, 3, 5), 1);
});

test("where the bass changes note: low and held notes only, a note again or an octave away no change (#1244)", () => {
  const n = (key, startSec, endSec = startSec + 1) => ({ key, startSec, endSec, velocity: 80 });
  const low = R.lowStarts([
    n(47, 0), n(35, 0.02), n(47, 1), n(59, 1.5), n(45, 2), n(43, 3, 3.1), n(43, 4), n(40, 6), n(52, 6.5),
  ]);
  // B (and its octave), B again, a high B, A, a short G, G, E, an E3.
  assert.deepEqual(low, [0, 2, 4, 6]);
  assert.deepEqual(R.lowStarts([n(60, 0), n(64, 1)]), []);
});

test("a beat under which the bass waits more than a bar costs; a bass that moves, or too little of it, does not", () => {
  const everyBar = [0, 2, 4, 6, 8, 10];
  assert.equal(R.bassCost(everyBar, 0.5), 0, "a change every four beats of 0.5 s");
  assert.ok(Math.abs(R.bassCost(everyBar, 0.25) - 1) < 1e-9, "every eight beats of 0.25 s: the beat is an eighth");
  assert.ok(R.bassCost(everyBar, 0.125) > R.bassCost(everyBar, 0.25));
  assert.equal(R.bassCost([0, 4, 8, 12], 0.25), 0, "four changes say nothing");
  // A walking bass, a change every beat, never.
  assert.equal(R.bassCost(Array.from({ length: 32 }, (_, k) => k * 0.6), 0.3), 0);
});

test("a walking bass in quarters keeps its tempo, the bass's pace notwithstanding", () => {
  const beat = 60 / 132;
  const notes = Array.from({ length: 48 }, (_, k) => ({ key: [36, 40, 43, 45][k % 4], startSec: 0.5 + k * beat, endSec: 0.5 + (k + 0.9) * beat, velocity: 90 }));
  assert.ok(Math.abs(R.findRhythm(notes).bpm - 132) <= 2);
});
