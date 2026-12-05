// A song sent to Score's transcriber (#1259, public/eui-score/audio-send.js):
// its sound as one 16-bit stereo WAV, cut in pieces below the body cap, its
// loudness drawn in bars, the time each effort takes; and sending it, the
// song described, then its pieces in order, a refusal said in the site's
// words, a song too long refused before anything is sent.
//
//   node --test tests/js/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as S from "../../public/eui-score/audio-send.js";

const at = (bytes, from, n) => String.fromCharCode(...bytes.subarray(from, from + n));

test("audio send: a 16-bit stereo WAV, its samples clipped and interleaved", () => {
  const wav = S.wavOf(new Float32Array([0, 1, -1, 2]), new Float32Array([0.5, -0.5, 0, NaN]), 22050);
  const view = new DataView(wav.buffer);
  assert.equal(at(wav, 0, 4), "RIFF");
  assert.equal(at(wav, 8, 8), "WAVEfmt ");
  assert.equal(view.getUint16(22, true), 2, "stereo");
  assert.equal(view.getUint32(24, true), 22050);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 16, "four frames of four bytes");
  assert.equal(wav.length, 44 + 16);
  const samples = Array.from({ length: 8 }, (_, k) => view.getInt16(44 + k * 2, true));
  assert.deepEqual(samples, [0, 16384, 32767, -16384, -32768, 0, 32767, 0]);
});

test("audio send: pieces of the size asked at most, in order, the whole kept", () => {
  const bytes = Uint8Array.from({ length: 25 }, (_, k) => k);
  const parts = S.partsOf(bytes, 10);
  assert.deepEqual(parts.map((p) => p.length), [10, 10, 5]);
  assert.deepEqual([...parts[2]], [20, 21, 22, 23, 24]);
  assert.deepEqual(S.partsOf(bytes, 25).length, 1);
  // Ten minutes, the longest, fit the pieces the site takes (AUDIO_TRANSCRIPTION_MAX_PARTS).
  assert.ok(Math.ceil((44 + S.MAX_SECONDS * S.SEND_RATE * 4) / S.PART_BYTES) <= 9);
});

test("audio send: the loudness in bars from 0 to 100, the loudest 100; silence all 0", () => {
  const left = Float32Array.from({ length: 800 }, (_, k) => (k < 400 ? 0.1 : 0.4));
  const peaks = S.peaksOf(left, left, 4);
  assert.deepEqual(peaks, [25, 25, 100, 100]);
  assert.equal(S.peaksOf(left, left).length, S.PEAKS);
  assert.deepEqual(S.peaksOf(new Float32Array(10), new Float32Array(10), 2), [0, 0]);
});

test("audio send: the finer the effort, the longer it takes", () => {
  assert.ok(S.estimate(60, "fast") < S.estimate(60, "careful"));
  assert.ok(S.estimate(60, "careful") < S.estimate(60, "finest"));
  assert.equal(S.estimate(60, "loud"), S.estimate(60, "fast"));
});

/** A decoded sound of `seconds` at 22,050 Hz, one channel. */
const sound = (seconds) => {
  const data = new Float32Array(Math.round(seconds * 22050)).fill(0.25);
  return { sampleRate: 22050, length: data.length, numberOfChannels: 1, getChannelData: () => data };
};

test("audio send: the song described, then its pieces in order; its page answered", async () => {
  const asked = [];
  const fetchFn = async (url, options) => {
    asked.push({ url, options });
    if (url === "/app/transcriptions") return new Response(JSON.stringify({ id: "s1", url: "/app/transcriptions/s1" }), { status: 201 });
    return new Response(JSON.stringify({ state: "sending" }), { status: 201 });
  };
  const said = [];
  const file = new Blob(["any bytes"]);
  file.name = "Knock.mp3";
  const song = await S.sendSong(file, "careful", { decode: async () => sound(80), fetchFn, onProgress: (part, stage) => said.push(stage) });
  assert.deepEqual(song, { id: "s1", url: "/app/transcriptions/s1" });
  const described = JSON.parse(asked[0].options.body);
  assert.equal(described.title, "Knock.mp3");
  assert.equal(described.effort, "careful");
  assert.equal(described.duration, 80);
  assert.equal(described.parts, 2, "80 s of stereo: two pieces");
  assert.equal(described.peaks.length, S.PEAKS);
  assert.deepEqual(asked.slice(1).map((a) => [a.url, a.options.body.get("index")]), [
    ["/app/transcriptions/s1/parts", "0"],
    ["/app/transcriptions/s1/parts", "1"],
  ]);
  const first = asked[1].options.body.get("sound");
  assert.equal(first.size, S.PART_BYTES);
  assert.equal(at(new Uint8Array(await first.arrayBuffer()), 0, 4), "RIFF");
  assert.deepEqual([...new Set(said)], ["decoding", "sending"]);
});

test("audio send: a refusal in the site's words; a song too long refused before anything is sent", async () => {
  const asked = [];
  const refusing = async (url) => {
    asked.push(url);
    return new Response(JSON.stringify({ error: "That transcription is not open to your account." }), { status: 422 });
  };
  await assert.rejects(S.sendSong(new Blob(["x"]), "finest", { decode: async () => sound(2), fetchFn: refusing }), /not open to your account/);
  assert.deepEqual(asked, ["/app/transcriptions"], "no piece sent after a refusal");
  asked.length = 0;
  const long = { sampleRate: 22050, length: 22050 * 601, numberOfChannels: 1, getChannelData: () => new Float32Array(0) };
  await assert.rejects(S.sendSong(new Blob(["x"]), "fast", { decode: async () => long, fetchFn: refusing }), /MAX_SECONDS:600/);
  assert.deepEqual(asked, []);
  const failing = async () => new Response("Bad gateway", { status: 502 });
  await assert.rejects(S.sendSong(new Blob(["x"]), "fast", { decode: async () => sound(1), fetchFn: failing }), /HTTP 502/);
});
