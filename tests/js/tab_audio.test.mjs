// The sound of another tab (public/eui-score/tab-audio.js, #1243): what the
// browser is asked, what is said when it refuses, and the recording kept
// from its first sound to its last.
//
//   node --test tests/js/tab_audio.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const T = await import("../../public/eui-score/tab-audio.js");
const { MAX_AUDIO_SECONDS } = await import("../../public/eui-score/audio-import.js");

const RATE = 1000;
const silent = (n) => new Float32Array(n);
const loud = (n, v = 0.5) => new Float32Array(n).fill(v);

/** A track that can be stopped, and says so. */
const track = () => ({ stopped: false, stop() { this.stopped = true; } });
const streamOf = (audio, video = [track()]) => ({
  getAudioTracks: () => audio,
  getTracks: () => [...audio, ...video],
});

test("the longest recording is the audio import's", () => {
  assert.equal(T.MAX_SECONDS, MAX_AUDIO_SECONDS);
});

test("kept from the first sound to the last, with a margin each side, across blocks", () => {
  // 0.5 s of silence, a sound from 0.5 s to 1.2 s, 0.8 s of silence.
  const blocks = [silent(300), silent(200), loud(400), loud(300), silent(800)];
  const range = T.sounding(blocks, RATE);
  assert.deepEqual(range, { from: 500 - 100, to: 1200 + 100 });
  const kept = T.joined(blocks, range.from, range.to);
  assert.equal(kept.length, 900);
  assert.equal(kept[99], 0, "the margin before is silence");
  assert.equal(kept[100], 0.5, "the sound starts after it");
  assert.equal(kept[799], 0.5, "and ends");
  assert.equal(kept[800], 0, "the margin after");
});

test("a sound at the very start or end keeps no margin it has no room for", () => {
  const blocks = [loud(50), silent(500), loud(10, -0.2)];
  assert.deepEqual(T.sounding(blocks, RATE), { from: 0, to: 560 });
});

test("silence, or a hiss under the gate, is no sound", () => {
  assert.equal(T.sounding([silent(1000)], RATE), null);
  assert.equal(T.sounding([loud(1000, T.GATE / 2), loud(10, -T.GATE / 2)], RATE), null);
  assert.equal(T.sounding([], RATE), null);
  // Just over the gate, a sound.
  assert.deepEqual(T.sounding([silent(500), loud(1, T.GATE * 1.1)], RATE), { from: 400, to: 501 });
});

test("joined: one array from several blocks, a range past the end left as it is", () => {
  const blocks = [Float32Array.from([1, 2, 3]), Float32Array.from([4, 5]), Float32Array.from([6])];
  assert.deepEqual([...T.joined(blocks, 1, 5)], [2, 3, 4, 5]);
  assert.deepEqual([...T.joined(blocks, 0, 6)], [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...T.joined(blocks, 4, 4)], []);
});

test("the browser is asked for a tab with its sound, raw and still heard", async () => {
  let asked;
  const audio = [track()];
  const stream = streamOf(audio);
  const got = await T.openTab({ getDisplayMedia: async (options) => ((asked = options), stream) });
  assert.equal(got, stream);
  assert.equal(asked.video, true, "a picture must be asked for too");
  assert.equal(asked.audio.echoCancellation, false);
  assert.equal(asked.audio.noiseSuppression, false);
  assert.equal(asked.audio.autoGainControl, false);
  assert.equal(asked.audio.suppressLocalAudioPlayback, false, "the person still hears the tab");
  assert.equal(asked.selfBrowserSurface, "exclude", "not Score's own tab");
  assert.equal(audio[0].stopped, false);
});

test("a tab shared without its sound is let go, and said", async () => {
  const video = [track()];
  await assert.rejects(T.openTab({ getDisplayMedia: async () => streamOf([], video) }), /without its sound/);
  assert.equal(video[0].stopped, true, "the sharing stops");
});

test("no way to share a tab here, or sharing refused: said in words", async () => {
  await assert.rejects(T.openTab({}), /cannot share the sound of a tab/);
  await assert.rejects(T.openTab(undefined), /cannot share the sound of a tab/);
  const refused = Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
  await assert.rejects(T.openTab({ getDisplayMedia: async () => { throw refused; } }), /No tab was shared/);
  const busy = Object.assign(new Error("x"), { name: "NotReadableError" });
  await assert.rejects(T.openTab({ getDisplayMedia: async () => { throw busy; } }), /try again/);
  assert.match(T.tabRefusal(new Error("odd")), /could not be shared: odd/);
  assert.match(T.tabRefusal({}), /could not be shared\.$/);
});
