// The recording split in four before it is heard (public/eui-score/audio-separate.js,
// #1245): the windows, their fades, the stereo at 44.1 kHz, and the stems put
// back together, with a model of the test's own making: each stem a share of
// what it is given, so that what comes out is known whatever the windows.
//
//   node --test tests/js/audio_separate.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const S = await import("../../public/eui-score/audio-separate.js");

/** A model whose stems are 0.1, 0.2, 0.3 and 0.4 of the left channel, and of the right twice over. */
const SHARES = [0.1, 0.2, 0.3, 0.4];
function fakeModel() {
  const seen = [];
  const ort = { Tensor: class { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } } };
  const session = {
    run: async ({ mix }) => {
      seen.push(mix.dims);
      const n = S.SEP_WINDOW;
      const data = new Float32Array(4 * 2 * n);
      SHARES.forEach((share, s) => {
        for (let i = 0; i < n; i++) {
          data[s * 2 * n + i] = share * mix.data[i];
          data[s * 2 * n + n + i] = 2 * share * mix.data[n + i];
        }
      });
      return { stems: { data, dims: [1, 4, 2, n] } };
    },
  };
  return { ort, session, seen };
}

test("the model's geometry: 7.8 s of 44.1 kHz, a quarter of each window over the next, its stems in order", () => {
  assert.equal(S.SEP_WINDOW, Math.round(7.8 * 44100));
  assert.equal(S.SEP_OVERLAP * 4, S.SEP_WINDOW);
  assert.deepEqual(S.STEMS, ["drums", "bass", "other", "vocals"]);
});

test("windows: one at least, each a quarter over the next, the last reaching the end", () => {
  const stride = S.SEP_WINDOW - S.SEP_OVERLAP;
  assert.deepEqual(S.windowsOf(10), [0]);
  assert.deepEqual(S.windowsOf(0), [0]);
  assert.deepEqual(S.windowsOf(stride), [0]);
  assert.deepEqual(S.windowsOf(stride + 1), [0, stride]);
  const total = 60 * 44100;
  const starts = S.windowsOf(total);
  assert.ok(starts.at(-1) + S.SEP_WINDOW >= total);
  assert.ok(starts.at(-1) < total);
});

test("a window's fade rises, holds and falls, and two faded windows add up to the sound", () => {
  const fade = S.fadeOf(100, 25);
  assert.equal(fade[0], 0);
  assert.equal(fade[24], 1);
  assert.equal(fade[50], 1);
  assert.equal(fade[99], 0);
  assert.ok(fade[10] > 0 && fade[10] < 1 && fade[89] > 0 && fade[89] < 1);
});

test("stereo at 44.1 kHz: a mono recording twice, a third channel dropped, another rate resampled", () => {
  const mono = Float32Array.from([0, 1, 0, -1]);
  const [l, r] = S.toStereo([mono], 44100);
  assert.equal(l, mono);
  assert.equal(r, mono);
  const three = [mono, mono.map((v) => v / 2), mono.map(() => 9)];
  assert.deepEqual(S.toStereo(three, 44100).map((c) => [...c]), [[0, 1, 0, -1], [0, 0.5, 0, -0.5]]);
  const half = S.toStereo([Float32Array.from([0, 2, 4, 6])], 22050);
  assert.equal(half[0].length, 8);
  assert.deepEqual([...half[0]].slice(0, 6), [0, 1, 2, 3, 4, 5]);
});

test("the stems put back together: each its share of the sound, mono, whole, across the windows' seams", async () => {
  const total = Math.round(2.5 * S.SEP_WINDOW);
  const left = Float32Array.from({ length: total }, (_, i) => Math.sin(i / 50));
  const right = Float32Array.from({ length: total }, (_, i) => Math.cos(i / 70));
  const { ort, session, seen } = fakeModel();
  const told = [];
  const stems = await S.separate([left, right], 44100, { ort, session, onProgress: (part) => told.push(part) });
  assert.equal(seen.length, S.windowsOf(total).length);
  assert.ok(seen.every((dims) => dims.join() === `1,2,${S.SEP_WINDOW}`));
  assert.deepEqual(told.at(-1), 1);
  assert.ok(told.every((part, i) => i === 0 || part >= told[i - 1]));
  // At the start (no fade before), inside a seam, and at the very end.
  for (const i of [5, S.SEP_WINDOW - 1000, S.SEP_WINDOW - S.SEP_OVERLAP + 7, total - 1]) {
    SHARES.forEach((share, s) => {
      const want = (share * left[i] + 2 * share * right[i]) / 2;
      assert.ok(Math.abs(stems[S.STEMS[s]][i] - want) < 1e-5, `${S.STEMS[s]} at ${i}: ${stems[S.STEMS[s]][i]} for ${want}`);
    });
  }
  assert.ok(Object.values(stems).every((stem) => stem.length === total));
});

test("stopped when asked, between windows", async () => {
  const { ort, session, seen } = fakeModel();
  const stop = new AbortController();
  const total = 3 * S.SEP_WINDOW;
  const sound = new Float32Array(total);
  await assert.rejects(S.separate([sound], 44100, { ort, session, signal: stop.signal, onProgress: (part) => part > 0 && stop.abort() }));
  assert.equal(seen.length, 1, "one window, then stopped");
});

test("threads: several only where the page is cross-origin isolated, half the cores up to eight", () => {
  assert.equal(S.threadsFor({ crossOriginIsolated: false, navigator: { hardwareConcurrency: 16 } }), 1);
  assert.equal(S.threadsFor({}), 1);
  assert.equal(S.threadsFor({ crossOriginIsolated: true, navigator: { hardwareConcurrency: 16 } }), 8);
  assert.equal(S.threadsFor({ crossOriginIsolated: true, navigator: { hardwareConcurrency: 6 } }), 3);
  assert.equal(S.threadsFor({ crossOriginIsolated: true, navigator: { hardwareConcurrency: 1 } }), 1);
});

// ---- The listening of a separated recording (audio-import.js analysePcm, separate) ----
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const I = await import("../../public/eui-score/audio-import.js");
const root = new URL("../../", import.meta.url);

/** A separator that hears the left channel as the voice, the right as the rest: no drums, no bass. */
function leftIsTheVoice() {
  const ort = { Tensor: class { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } } };
  const session = {
    run: async ({ mix }) => {
      const n = S.SEP_WINDOW;
      const data = new Float32Array(4 * 2 * n);
      const put = (stem, from) => { data.set(mix.data.subarray(from, from + n), stem * 2 * n); data.set(mix.data.subarray(from, from + n), stem * 2 * n + n); };
      put(2, n);
      put(3, 0);
      return { stems: { data } };
    },
  };
  return { ort, session };
}

/** 3 s at 44.1 kHz: three A4s on the left, sung, `loud` loud; a held A2 on the right. */
function song(loud = 0.5) {
  const rate = 44100;
  const left = new Float32Array(3 * rate);
  const right = new Float32Array(3 * rate);
  for (const [from, to] of [[0.3, 0.8], [1.0, 1.5], [1.7, 2.2]]) {
    for (let i = Math.round(from * rate); i < Math.round(to * rate); i++) left[i] = loud * Math.sin((2 * Math.PI * 440 * i) / rate) * Math.min(1, (i - from * rate) / 400);
  }
  for (let i = Math.round(0.2 * rate); i < Math.round(2.6 * rate); i++) right[i] = 0.5 * Math.sin((2 * Math.PI * 110 * i) / rate) * Math.min(1, (i - 0.2 * rate) / 400);
  return [left, right];
}

async function basicPitch(t) {
  const modelDir = new URL("public/models/basic-pitch/", root);
  if (!existsSync(new URL("nmp.onnx", modelDir))) {
    t.skip("Basic Pitch assets not fetched (run deploy/basic-pitch.sh)");
    return null;
  }
  const ort = await import(new URL("ort.wasm.min.mjs", modelDir).href);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = pathToFileURL(modelDir.pathname).href;
  const session = await ort.InferenceSession.create(new Uint8Array(await readFile(new URL("nmp.onnx", modelDir))), { executionProviders: ["wasm"] });
  return { ort, session };
}

test("separated, the voice is heard on its own, its notes sung; the rest without it", async (t) => {
  const runtime = await basicPitch(t);
  if (!runtime) return;
  const stages = [];
  const analysis = await I.analysePcm(song(), 44100, { runtime, separate: true, separator: leftIsTheVoice(), onProgress: (_, stage) => stages.push(stage) });
  assert.equal(analysis.separated, true);
  const sung = analysis.notes.filter((n) => n.sung);
  const played = analysis.notes.filter((n) => !n.sung);
  assert.ok(sung.filter((n) => n.key === 69).length >= 3, `three A4s sung: ${sung.map((n) => n.key)}`);
  assert.ok(sung.every((n) => n.key > 57), "no A2 in the voice");
  assert.ok(played.some((n) => n.key === 45) && played.every((n) => n.key !== 69), `the rest, without the voice: ${played.map((n) => n.key)}`);
  assert.deepEqual(analysis.hits, [], "no drums, none heard");
  assert.equal(analysis.kit, false);
  assert.ok(stages.includes("separating") && stages.includes("transcribing"));
  assert.deepEqual(analysis.warnings, []);
  // Written: the Voice staff sings it, the piano plays the rest.
  const result = I.scoreOf(analysis, { title: "Sung", bpm: 60 });
  assert.equal(result.kind, "melody-piano");
  assert.match(result.source, /instrumentName = "Voice"[^]*a'/);
});

test("separated, a voice too faint to be one is not: the recording heard as it is, and said", async (t) => {
  const runtime = await basicPitch(t);
  if (!runtime) return;
  const analysis = await I.analysePcm(song(0.004), 44100, { runtime, separate: true, separator: leftIsTheVoice() });
  assert.equal(analysis.notes.filter((n) => n.sung).length, 0);
  assert.ok(analysis.notes.some((n) => n.key === 45), "the instruments heard all the same");
  assert.deepEqual(analysis.warnings, ["no voice was heard on its own"]);
});

test("separated, silence is still silence", async (t) => {
  const runtime = await basicPitch(t);
  if (!runtime) return;
  await assert.rejects(I.analysePcm([new Float32Array(44100)], 44100, { runtime, separate: true, separator: leftIsTheVoice() }), /silent/);
});
