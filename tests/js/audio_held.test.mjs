// Notes that begin softly, found by what sounds (public/eui-score/
// audio-held.js, #1206): written again when they are held, left alone else.
//
//   node --test tests/js/audio_held.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const H = await import("../../public/eui-score/audio-held.js");
const A = await import("../../public/eui-score/audio-import.js");
const FPS = 86;
const how = { frameOf: (s) => Math.round(s * FPS), frameSeconds: (f) => f / FPS };
const rows = (n) => Array.from({ length: n }, () => new Float32Array(88));

/** Chords, each [keys, seconds], as Basic Pitch hears them: each key late by its own `late` and faint where it starts. */
function heardOf(chords, { begins = 0.3, late = [0, 12, 24, 6], level = 0.7 } = {}) {
  const total = chords.reduce((sum, [, s]) => sum + s, 0);
  const frames = rows(Math.round(total * FPS) + 20);
  const onsets = rows(frames.length);
  const notes = [];
  let at = 0;
  for (const [keys, seconds] of chords) {
    const from = Math.round(at * FPS);
    const to = Math.round((at + seconds) * FPS);
    keys.forEach((key, i) => {
      for (let f = from; f < to; f++) frames[f][key - 21] = level * Math.min(1, (f - from + 1) / 10);
      const start = from + late[i % late.length];
      onsets[start][key - 21] = begins;
      notes.push({ key, startSec: start / FPS, endSec: to / FPS, velocity: 90 });
    });
    at += seconds;
  }
  return { frames, onsets, notes };
}
const CHOIR = [[[48, 60, 64, 67], 1], [[50, 59, 65, 67], 1], [[48, 60, 64, 72], 2], [[43, 59, 62, 71], 1]];
const held = ({ notes, frames, onsets }) => H.heldNotes(notes, frames, onsets, how);

test("a choir's notes start together where the harmony changes, however late each was heard", () => {
  const out = held(heardOf(CHOIR));
  const starts = [...new Set(out.map((n) => n.startSec))].sort((a, b) => a - b);
  assert.equal(starts.length, 4, starts.join(" "));
  [0, 1, 2, 4].forEach((second, i) => assert.ok(Math.abs(starts[i] - second) < 0.1, `${starts[i]} for ${second}`));
  assert.deepEqual(out.filter((n) => n.startSec < 0.5).map((n) => n.key), [48, 60, 64, 67]);
});

test("a key that goes on is one note over the change; begun again clearly, it is two", () => {
  const heard = heardOf(CHOIR);
  const g = held(heard).filter((n) => n.key === 67);
  assert.equal(g.length, 1);
  assert.ok(Math.abs(g[0].endSec - 2) < 0.1, `${g[0].endSec}`);
  heard.onsets[FPS + 2][67 - 21] = 0.9;
  assert.equal(held(heard).filter((n) => n.key === 67).length, 2);
});

test("notes that begin clearly are left as they are: the same list", () => {
  const heard = heardOf(CHOIR, { begins: 0.9 });
  assert.equal(held(heard), heard.notes);
  assert.ok(H.softness(heard.notes, heard.onsets, how.frameOf) > 0.8);
});

test("quick music is left as it is, soft or not", () => {
  const quick = Array.from({ length: 24 }, (_, i) => [[60 + [0, 4, 7, 12][i % 4]], 0.25]);
  const heard = heardOf(quick, { late: [0] });
  assert.ok(H.softness(heard.notes, heard.onsets, how.frameOf) < H.SOFT);
  assert.equal(held(heard), heard.notes);
});

test("what barely sounds is no note; nothing heard is nothing; one chord alone is itself", () => {
  const faint = heardOf(CHOIR);
  for (const row of faint.frames) row[80 - 21] = 0.1;
  assert.ok(held(faint).every((n) => n.key !== 80));
  assert.deepEqual(H.heldNotes([], rows(50), rows(50), how), []);
  const one = heardOf([[[60, 64], 2]]);
  assert.deepEqual(held(one).map((n) => [n.key, Math.round(n.startSec * 10), Math.round(n.endSec)]), [[60, 0, 2], [64, 0, 2]]);
  assert.deepEqual(H.changesOf([]), []);
});

test("a held note lasts within the recording, its loudness a MIDI one", () => {
  const heard = heardOf(CHOIR, { level: 1 });
  for (const n of held(heard)) {
    assert.ok(n.endSec > n.startSec && n.startSec >= 0 && n.endSec <= heard.frames.length / FPS, JSON.stringify(n));
    assert.ok(n.velocity >= 32 && n.velocity <= 120);
  }
});

test("the import hears a choir that way, and a harmonic of a held note is still no note", () => {
  const { frames, onsets } = heardOf(CHOIR);
  for (let f = 4; f < FPS; f++) frames[f][79 - 21] = 0.25;
  const out = A.hearNotes(frames, onsets);
  assert.ok(out.filter((n) => n.startSec < 0.2).length >= 4);
  assert.equal(out.filter((n) => n.key === 79).length, 0);
  assert.deepEqual(out, [...out].sort((a, b) => a.startSec - b.startSec || a.key - b.key));
});
