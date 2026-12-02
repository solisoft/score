// Drums heard in a recording (public/eui-score/audio-drums.js), on sounds
// made here: a kick, a snare, a hi-hat — and what must never be taken for one.
//
//   node --test tests/js/audio_drums.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const D = await import("../../public/eui-score/audio-drums.js");
const RATE = D.RATE;
let seed = 11;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 1073741824) - 1;

function add(pcm, at, seconds, fn) {
  const a = Math.round(at * RATE);
  for (let i = 0; i < seconds * RATE && a + i < pcm.length; i++) pcm[a + i] += fn(i / RATE);
}
const kick = (pcm, at) => add(pcm, at, 0.2, (t) => 0.9 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * (52 * t + 1.6 * (1 - Math.exp(-t * 60)))));
const snare = (pcm, at) => add(pcm, at, 0.18, (t) => Math.exp(-t * 22) * (0.4 * noise() + 0.45 * Math.sin(2 * Math.PI * 215 * t)));
let before = 0;
const hat = (pcm, at) => add(pcm, at, 0.06, (t) => {
  const v = noise();
  const high = v - before;
  before = v;
  return 0.22 * Math.exp(-t * 75) * high;
});
const piano = (pcm, at, key) => add(pcm, at, 0.6, (t) => {
  const hz = 440 * 2 ** ((key - 69) / 12);
  return 0.25 * Math.min(1, t * 400) * Math.exp(-t * 5) * [1, 2, 3, 4].reduce((s, h) => s + Math.sin(2 * Math.PI * hz * h * t) / h, 0);
});

test("a rock beat: kick on 1 and 3, snare on 2 and 4, hats between", async () => {
  const pcm = new Float32Array(10 * RATE);
  const beat = 0.5;
  for (let b = 0; b < 16; b++) {
    (b % 2 ? snare : kick)(pcm, 0.5 + b * beat);
    hat(pcm, 0.5 + b * beat);
    hat(pcm, 0.5 + (b + 0.5) * beat);
  }
  const { present, hits } = D.findDrums(await D.splitSpectrum(pcm));
  assert.equal(present, true);
  const near = (key, at) => hits.some((h) => h.key === key && Math.abs(h.startSec - at) < 0.06);
  let kicks = 0;
  let snares = 0;
  for (let b = 0; b < 16; b++) {
    if (b % 2 === 0 && near(36, 0.5 + b * beat)) kicks++;
    if (b % 2 === 1 && near(38, 0.5 + b * beat)) snares++;
  }
  assert.ok(kicks >= 7, `${kicks} of 8 kicks`);
  assert.ok(snares >= 7, `${snares} of 8 snares`);
  assert.ok(hits.filter((h) => h.key === 36).length <= 10, "no kick made up");
});

test("a piano's hammers are not drums, nor is silence, nor a held noise", async () => {
  const played = new Float32Array(8 * RATE);
  for (let k = 0; k < 14; k++) for (const key of [60, 64, 67]) piano(played, 0.3 + k * 0.5, key + (k % 3));
  assert.deepEqual(D.findDrums(await D.splitSpectrum(played)).hits, []);
  assert.deepEqual(D.findDrums(await D.splitSpectrum(new Float32Array(2 * RATE))).hits, []);
  const hiss = Float32Array.from({ length: 4 * RATE }, () => 0.1 * noise());
  const heard = D.findDrums(await D.splitSpectrum(hiss));
  assert.equal(heard.present, false, JSON.stringify(heard.measure));
});
