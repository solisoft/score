// An audio import's listening in a thread of its own (public/eui-score/
// audio-listen.js and audio-worker.js, #1204): started, told, stopped, and
// done in the page when there is no such thread.
//
//   node --test tests/js/audio_listen.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { MessageChannel } from "node:worker_threads";

const { listen } = await import("../../public/eui-score/audio-listen.js");
const { analysePcm, transcribePcm, AUDIO_N_SAMPLES, AUDIO_SAMPLE_RATE } = await import("../../public/eui-score/audio-import.js");

const HEARD = { notes: [], hits: [], kit: false, warnings: [] };
const samples = () => [new Float32Array(1000).fill(0.5), new Float32Array(1000).fill(0.25)];
const inPage = () => assert.fail("listened in the page");

/** A worker that answers with `answer(data, post)`; what it was sent, and whether it was ended, kept. */
function fakeWorker(answer) {
  const worker = { sent: [], ended: 0, onmessage: null, onerror: null };
  worker.postMessage = (data, transfer = []) => {
    worker.sent.push(transfer.length ? structuredClone(data, { transfer }) : data);
    queueMicrotask(() => answer(worker.sent.at(-1), (message) => worker.onmessage({ data: message }), worker));
  };
  worker.terminate = () => worker.ended++;
  return worker;
}
const ready = (then) => (data, post, worker) => (data.channels ? then(data, post, worker) : post({ ready: true }));

test("the worker is told the language, then the samples, handed over; its progress and its answer come back", async () => {
  globalThis.EUI_WORDS = { a: "b" };
  globalThis.EUI_WORDS_LOCALE = "fr";
  const told = [];
  const worker = fakeWorker(ready((data, post) => {
    post({ progress: [0.5, "transcribing"] });
    post({ analysis: HEARD });
  }));
  const channels = samples();
  try {
    const heard = await listen(channels, 48000, { analyse: inPage, makeWorker: () => worker, onProgress: (...a) => told.push(a), layout: "satb" });
    assert.deepEqual(heard, HEARD);
  } finally {
    delete globalThis.EUI_WORDS;
    delete globalThis.EUI_WORDS_LOCALE;
  }
  // And where the modules are: it starts from /isolated/ (#1245), they are not there.
  assert.deepEqual(worker.sent[0], { words: { a: "b" }, locale: "fr", base: new URL("../../public/eui-score/", import.meta.url).href });
  assert.equal(worker.sent[1].channels[1][0], 0.25);
  assert.equal(worker.sent[1].sampleRate, 48000);
  assert.deepEqual(worker.sent[1].opts, { layout: "satb" });
  assert.equal(channels[0].length, 0, "handed over, not copied");
  assert.deepEqual(told, [[0.5, "transcribing"]]);
  assert.equal(worker.ended, 1);
});

test("what goes wrong in the worker is said, and it is ended; nothing is listened to twice", async () => {
  for (const wrong of [(data, post) => post({ error: "This audio file is silent." }), (data, post, worker) => worker.onerror({ message: "This audio file is silent." })]) {
    const worker = fakeWorker(ready(wrong));
    await assert.rejects(listen(samples(), 22050, { analyse: inPage, makeWorker: () => worker }), /is silent/);
    assert.equal(worker.ended, 1);
  }
});

test("stopped while it listens: ended at once, the reason thrown", async () => {
  const stop = new AbortController();
  const worker = fakeWorker(ready(() => stop.abort()));
  await assert.rejects(listen(samples(), 22050, { analyse: inPage, makeWorker: () => worker, signal: stop.signal }), { name: "AbortError" });
  assert.equal(worker.ended, 1);
});

test("stopped before it starts, or while it starts: no samples are sent", async () => {
  await assert.rejects(listen(samples(), 22050, { analyse: inPage, makeWorker: inPage, signal: AbortSignal.abort() }), { name: "AbortError" });
  const stop = new AbortController();
  const worker = fakeWorker(() => stop.abort());
  await assert.rejects(listen(samples(), 22050, { analyse: inPage, makeWorker: () => worker, signal: stop.signal }), { name: "AbortError" });
  assert.equal(worker.sent.length, 1);
  assert.equal(worker.ended, 1);
});

test("no worker to be had: the page listens, with the samples still there", async () => {
  const none = () => {
    throw new Error("no module workers");
  };
  const workers = [none, () => fakeWorker((d, post, worker) => worker.onerror({})), () => fakeWorker((d, post) => post({ missing: "404" }))];
  for (const makeWorker of workers) {
    let given = null;
    const analyse = async (channels, rate, opts) => {
      given = { length: channels[0].length, rate, layout: opts.layout };
      return HEARD;
    };
    assert.deepEqual(await listen(samples(), 22050, { analyse, makeWorker, layout: "piano" }), HEARD);
    assert.deepEqual(given, { length: 1000, rate: 22050, layout: "piano" });
  }
});

test("the page's own listening is stopped between two windows", async () => {
  const stop = new AbortController();
  let runs = 0;
  const frames = new Float32Array(172 * 88);
  const runtime = {
    ort: { Tensor: class {} },
    session: {
      inputNames: ["in"],
      outputNames: ["note:1", "onset:2"],
      run: async () => {
        if (++runs === 2) stop.abort();
        const tensor = { dims: [1, 172, 88], data: frames };
        return { "note:1": tensor, "onset:2": tensor };
      },
    },
  };
  const pcm = new Float32Array(AUDIO_N_SAMPLES * 6).map((_, i) => Math.sin(i / 10));
  await assert.rejects(analysePcm(pcm, AUDIO_SAMPLE_RATE, { runtime, signal: stop.signal }), { name: "AbortError" });
  assert.equal(runs, 2);
});

test("a score is written from whatever listened", async () => {
  const notes = [60, 62, 64, 65].map((key, i) => ({ key, startSec: i * 0.5, endSec: i * 0.5 + 0.45, velocity: 80, struck: 0.9, long: true }));
  const seen = [];
  const result = await transcribePcm(samples(), 22050, { analyse: async (c, rate, opts) => (seen.push([rate, opts.title]), { ...HEARD, notes }), title: "T", layout: "single" });
  assert.deepEqual(seen, [[22050, "T"]]);
  assert.equal(result.noteCount, 4);
  assert.equal(result.analysis.notes, notes);
});

test("the worker itself: ready once its modules are there, then an answer or what went wrong", async () => {
  const { port1, port2 } = new MessageChannel();
  const messages = [];
  let woken = () => {};
  port2.on("message", (m) => (messages.push(m), woken()));
  const next = async () => {
    while (!messages.length) await new Promise((resolve) => (woken = resolve));
    return messages.shift();
  };
  globalThis.self = { postMessage: (m) => port1.postMessage(m), onmessage: null };
  try {
    await import("../../public/eui-score/audio-worker.js");
    globalThis.self.onmessage({ data: { words: { "This audio file is silent.": "Silence." }, locale: "fr" } });
    assert.deepEqual(await next(), { ready: true });
    globalThis.self.onmessage({ data: { channels: [new Float32Array(100)], sampleRate: 22050, opts: {} } });
    assert.deepEqual(await next(), { error: "Silence." }, "in the page's language");
  } finally {
    port1.close();
    delete globalThis.self;
    delete globalThis.EUI_WORDS;
    delete globalThis.EUI_WORDS_LOCALE;
  }
});
