// A song sent to Score's transcriber (#1259): MuScriptor, on a machine of
// its own, writes it down as notes, the band and the voice apart, while its
// page shows them coming (app/transcriptions/show). Its sound leaves the
// browser as one WAV (16-bit, stereo, 22,050 Hz), cut in pieces below the
// server's body cap; the transcriber puts them back together, and the site
// lets them go once the song is written down.
//
//   SEND_RATE, PART_BYTES, MAX_SECONDS, PEAKS
//   stereoAt(buffer, rate)          → Promise<[left, right]> at `rate`
//   wavOf(left, right, rate)        → Uint8Array, a 16-bit stereo WAV
//   partsOf(bytes, size)            → Uint8Array[] of `size` bytes at most
//   peaksOf(left, right, count)     → integers from 0 to 100, the song's loudness
//   estimate(seconds, effort)       → seconds the transcriber may take
//   sendSong(file, effort, opts)    → Promise<{ id, url }>
//
// No DOM but fetch: tests/js/audio_send.test.mjs.

export const SEND_RATE = 22050;
export const PART_BYTES = 6000000;
export const MAX_SECONDS = 600;
export const PEAKS = 600;
/** Seconds of work a second of song costs on the transcriber (rocky-build2, Dec 2026), and a start. */
const PACE = { fast: 1.7, careful: 2.0, finest: 18 };
const START = 20;

/** The decoded `buffer`'s first two channels (one, twice) at `rate`. */
export async function stereoAt(buffer, rate = SEND_RATE) {
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  let source = buffer;
  if (buffer.sampleRate !== rate && Offline) {
    const length = Math.max(1, Math.ceil((buffer.length * rate) / buffer.sampleRate));
    const ctx = new Offline(Math.min(2, buffer.numberOfChannels), length, rate);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    node.start();
    source = await ctx.startRendering();
  }
  const left = source.getChannelData(0);
  return [left, source.numberOfChannels > 1 ? source.getChannelData(1) : left];
}

/** `left` and `right` at `rate` as a 16-bit stereo WAV. */
export function wavOf(left, right, rate = SEND_RATE) {
  const frames = Math.min(left.length, right.length);
  const bytes = new Uint8Array(44 + frames * 4);
  const view = new DataView(bytes.buffer);
  const text = (at, word) => [...word].forEach((c, k) => view.setUint8(at + k, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + frames * 4, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, frames * 4, true);
  const sample = (x) => {
    const v = Math.max(-1, Math.min(1, x || 0));
    return v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
  };
  for (let i = 0; i < frames; i++) {
    view.setInt16(44 + i * 4, sample(left[i]), true);
    view.setInt16(46 + i * 4, sample(right[i]), true);
  }
  return bytes;
}

/** `bytes` cut in pieces of `size` bytes at most, in order. */
export function partsOf(bytes, size = PART_BYTES) {
  const parts = [];
  for (let at = 0; at < bytes.length; at += size) parts.push(bytes.subarray(at, Math.min(at + size, bytes.length)));
  return parts;
}

/** The song's loudness in `count` bars, each the loudest of its stretch, from 0 to 100 (the loudest bar 100). */
export function peaksOf(left, right, count = PEAKS) {
  const frames = Math.min(left.length, right.length);
  const bars = Math.max(1, Math.min(count, frames));
  const loud = new Float32Array(bars);
  for (let b = 0; b < bars; b++) {
    const from = Math.floor((b * frames) / bars);
    const to = Math.max(from + 1, Math.floor(((b + 1) * frames) / bars));
    let most = 0;
    for (let i = from; i < to; i += 4) most = Math.max(most, Math.abs(left[i] || 0), Math.abs(right[i] || 0));
    loud[b] = most;
  }
  const top = Math.max(...loud, 1e-9);
  return Array.from(loud, (v) => Math.round((100 * v) / top));
}

/** About how long the transcriber takes over a song of `seconds` at `effort`. */
export function estimate(seconds, effort = "fast") {
  return Math.round(START + seconds * (PACE[effort] ?? PACE.fast));
}

/** The page's CSRF token (the app's forms carry one). */
function csrf() {
  return globalThis.document?.querySelector?.('input[name="_csrf_token"]')?.value ?? "";
}

/** A refusal from the site, in its words (the JSON {error}) or its status. */
async function refused(response) {
  const said = await response.json().catch(() => null);
  return new Error(said?.error ?? `HTTP ${response.status}`);
}

/**
 * `file` (any sound the browser decodes) sent to be written down at `effort`:
 * decoded, its song described (title, length, loudness), then its sound in
 * pieces. `onProgress(part, stage)`: "decoding", then "sending" from 0 to 1.
 * Answers where its page is.
 */
export async function sendSong(file, effort, { decode, onProgress = () => {}, signal, fetchFn = globalThis.fetch } = {}) {
  onProgress(0, "decoding");
  const buffer = await decode(await file.arrayBuffer());
  const seconds = buffer.length / buffer.sampleRate;
  if (seconds > MAX_SECONDS) throw new Error(`MAX_SECONDS:${MAX_SECONDS}`);
  const [left, right] = await stereoAt(buffer);
  signal?.throwIfAborted?.();
  const parts = partsOf(wavOf(left, right));
  const headers = { "Content-Type": "application/json", "X-CSRF-Token": csrf() };
  const created = await fetchFn("/app/transcriptions", {
    method: "POST",
    headers,
    credentials: "same-origin",
    signal,
    body: JSON.stringify({ title: file.name, effort, duration: seconds, parts: parts.length, peaks: peaksOf(left, right) }),
  });
  if (!created.ok) throw await refused(created);
  const song = await created.json();
  for (let index = 0; index < parts.length; index++) {
    onProgress(index / parts.length, "sending");
    const form = new FormData();
    form.append("index", String(index));
    form.append("sound", new Blob([parts[index]], { type: "audio/wav" }), `part-${index}.wav`);
    const sent = await fetchFn(`/app/transcriptions/${song.id}/parts`, {
      method: "POST",
      headers: { "X-CSRF-Token": csrf() },
      credentials: "same-origin",
      signal,
      body: form,
    });
    if (!sent.ok) throw await refused(sent);
  }
  onProgress(1, "sending");
  return song;
}
