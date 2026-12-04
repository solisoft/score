// The audio import, measured on pieces whose notes are known (#1204): what it
// makes of them does not go down without being seen. The floors are a little
// under what it made of them when they were written; raise them with a change
// that gains. The table, piece by piece: node tests/js/audio_bench.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PIECES, piece, analysisOf, measure, measureAll, written } from "./audio_bench.mjs";

const { mean, pieces } = measureAll();

/**
 * What each measure must reach over the ten pieces, and the written ties it
 * must not pass. The ballad (#1244) is the hardest: its tempo and bars are
 * those read in eighths when the bass's pace is not heard.
 */
const FLOORS = { heard: 0.8, written: 0.78, voice: 0.84, length: 0.74, metre: 8, tempo: 9, bars: 8 };
const MOST_TIES = 10;

test("ten pieces, each with its notes and what was heard of them", () => {
  assert.equal(PIECES.length, 10);
  for (const name of PIECES) {
    const p = piece(name);
    assert.ok(p.truth.length > 30 && p.frames.length > 500 && p.frames.length === p.onsets.length, name);
    assert.equal(p.kit, name === "band" || name === "ballad", `${name}: drums in the band and the ballad alone`);
  }
});

for (const [key, floor] of Object.entries(FLOORS)) {
  test(`${key}: at least ${floor}`, () => assert.ok(mean[key] >= floor, `${mean[key].toFixed(3)} under ${floor}: node tests/js/audio_bench.mjs`));
}
test(`ties: at most ${MOST_TIES} a piece`, () => assert.ok(mean.ties <= MOST_TIES, mean.ties.toFixed(1)));

test("no piece is written much worse than it was", () => {
  const before = { ballad: 0.46, band: 0.71, "fur-elise": 0.9, "jazz-trio": 0.88, "minuet-in-g": 0.96, "satb-chorale": 0.75, "string-quartet": 0.76, "voice-and-piano": 0.8, waltz: 0.91, "wind-quintet": 0.74 };
  for (const [name, was] of Object.entries(before)) assert.ok(pieces[name].written > was - 0.05, `${name}: ${pieces[name].written.toFixed(3)}, was ${was}`);
});

test("the bench sees what is wrong: notes missed, a semitone off, or late", () => {
  const p = piece("waltz");
  const right = measure(p);
  const semitone = { ...p, truth: p.truth.map((t) => ({ ...t, key: t.key + 1 })) };
  assert.ok(measure(semitone).heard < 0.5);
  const late = { ...p, truth: p.truth.map((t) => ({ ...t, start: t.start + 0.4 })) };
  assert.ok(measure(late).heard < right.heard / 2);
  const half = { ...p, truth: p.truth.flatMap((t) => [t, { ...t, key: t.key + 36 }]) };
  assert.ok(measure(half).heard < right.heard - 0.2 && measure(half).written < right.written - 0.2);
  assert.equal(measure({ ...p, metre: [5, 4], bpm: p.bpm * 2 }).metre, false);
  assert.equal(measure({ ...p, bpm: p.bpm * 2 }).tempo, false);
  assert.equal(right.bars, true);
  assert.equal(measure({ ...p, truth: p.truth.map((t) => ({ ...t, beat: t.beat + 1 })) }).bars, false);
});

test("a written score is read back as its notes, in beats, a staff at a time, drums left out", () => {
  const notes = written("<< \\new Staff { c'4 d'2 e'4 } \\new Staff { \\clef bass c1 } \\new DrumStaff \\drummode { bd4 sn bd sn } >>");
  assert.deepEqual(notes.map((n) => [n.key, n.beat]).sort((a, b) => a[0] - b[0]), [[48, 0], [60, 0], [62, 1], [64, 3]]);
  assert.equal(new Set(notes.map((n) => n.track)).size, 2);
  assert.ok(analysisOf(piece("band")).hits.length > 50);
});
