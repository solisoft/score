// A recording split in four before it is heard (#1245): the voice, the drums,
// the bass and the rest, each heard on its own, so that a sung tune is not
// lost in the band, nor the band in it. Meta's HT-Demucs (MIT), exported to
// ONNX by StemSplit (htdemucs_fp16weights.onnx, 166 MB), run on ONNX Runtime
// Web in the browser, self-hosted under /models/demucs/: fetched the first
// time it is asked for, then kept by the browser. Nothing leaves it.
//
//   windowsOf(total)                      → the windows' starts, a quarter of each over the next
//   fadeOf(length, overlap)               → a window's weight: rising, flat, falling
//   toStereo(channels, sampleRate)        → [left, right] at 44,100 Hz
//   separate(channels, sampleRate, opts)  → Promise<{ drums, bass, other, vocals }>, mono at 44,100 Hz
//   loadDemucs(baseUrl, onProgress)       → Promise<{ ort, session }>
//   threadsFor(scope)                     → how many threads ONNX Runtime may take here
//
// No DOM: tests/js/audio_separate.test.mjs, with a model of its own making.

const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);

/** HT-Demucs's fixed geometry: 7.8 s of 44.1 kHz stereo in, four stems of it out. */
export const SEP_RATE = 44100;
export const SEP_WINDOW = 343980;
export const SEP_OVERLAP = SEP_WINDOW / 4;
export const STEMS = ["drums", "bass", "other", "vocals"];

/** Where the model lives (deploy/demucs.sh), next to ONNX Runtime Web's. */
export const DEMUCS_URL = "/models/demucs/htdemucs_fp16weights.onnx";
export const DEMUCS_BYTES = 165612636;
const CACHE = "eui-score-models";

/** The starts of the windows over `total` samples, each a quarter over the next. */
export function windowsOf(total) {
  const stride = SEP_WINDOW - SEP_OVERLAP;
  const count = Math.max(1, Math.ceil(total / stride));
  return Array.from({ length: count }, (_, i) => i * stride);
}

/** A window's weight, `length` long: up over `overlap`, flat, down over `overlap` (infer.py's). */
export function fadeOf(length = SEP_WINDOW, overlap = SEP_OVERLAP) {
  const weight = new Float32Array(length).fill(1);
  for (let i = 0; i < overlap; i++) {
    const up = overlap > 1 ? i / (overlap - 1) : 1;
    weight[i] = Math.min(weight[i], up);
    weight[length - 1 - i] = Math.min(weight[length - 1 - i], up);
  }
  return weight;
}

/** `channels` (one or more) at `sampleRate` as two at 44.1 kHz: a mono one twice, more than two folded to two. */
export function toStereo(channels, sampleRate) {
  const list = Array.isArray(channels) ? channels : [channels];
  const pair = list.length >= 2 ? [list[0], list[1]] : [list[0], list[0]];
  if (sampleRate === SEP_RATE) return pair;
  const ratio = sampleRate / SEP_RATE;
  const length = Math.max(1, Math.round(pair[0].length / ratio));
  return pair.map((source) => {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const at = i * ratio;
      const k = Math.floor(at);
      const a = source[k] ?? 0;
      const b = source[Math.min(k + 1, source.length - 1)] ?? a;
      out[i] = a + (b - a) * (at - k);
    }
    return out;
  });
}

/**
 * The four stems of `channels`, each mono at 44.1 kHz and as long as the
 * recording: `opts.session` (an ONNX Runtime session of the model, `mix` in,
 * `stems` out) run window by window, the windows faded into one another.
 * `opts.onProgress(part)` from 0 to 1; stopped when `opts.signal` is aborted.
 */
export async function separate(channels, sampleRate, { ort, session, onProgress = () => {}, signal } = {}) {
  const [left, right] = toStereo(channels, sampleRate);
  const total = left.length;
  const out = Object.fromEntries(STEMS.map((name) => [name, new Float32Array(total)]));
  const weight = new Float32Array(total);
  const fade = fadeOf();
  const starts = windowsOf(total);
  const mix = new Float32Array(2 * SEP_WINDOW);
  for (let w = 0; w < starts.length; w++) {
    onProgress(w / starts.length);
    signal?.throwIfAborted?.();
    const start = starts[w];
    const length = Math.min(SEP_WINDOW, total - start);
    mix.fill(0);
    mix.set(left.subarray(start, start + length), 0);
    mix.set(right.subarray(start, start + length), SEP_WINDOW);
    const result = await session.run({ mix: new ort.Tensor("float32", mix, [1, 2, SEP_WINDOW]) });
    const stems = result.stems.data;
    for (let s = 0; s < STEMS.length; s++) {
      const into = out[STEMS[s]];
      const l = s * 2 * SEP_WINDOW;
      const r = l + SEP_WINDOW;
      for (let i = 0; i < length; i++) into[start + i] += ((stems[l + i] + stems[r + i]) / 2) * fade[i];
    }
    for (let i = 0; i < length; i++) weight[start + i] += fade[i];
    // Let the page breathe between windows.
    if (typeof globalThis.setTimeout === "function") await new Promise((resolve) => setTimeout(resolve, 0));
  }
  for (const name of STEMS) {
    const into = out[name];
    for (let i = 0; i < total; i++) into[i] /= Math.max(weight[i], 1e-8);
  }
  onProgress(1);
  return out;
}

/** How many threads ONNX Runtime may take in `scope`: several where the page is cross-origin isolated (#1245), else one. */
export function threadsFor(scope = globalThis) {
  if (!scope.crossOriginIsolated) return 1;
  return Math.max(1, Math.min(8, Math.floor((scope.navigator?.hardwareConcurrency ?? 2) / 2)));
}

let cached = null;

/** The model's bytes, from the browser's cache when it was fetched before; `onProgress(part)` as they come. */
async function modelBytes(url, onProgress) {
  const store = typeof caches !== "undefined" ? await caches.open(CACHE).catch(() => null) : null;
  const kept = await store?.match(url);
  if (kept) return new Uint8Array(await kept.arrayBuffer());
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const size = Number(response.headers.get("Content-Length")) || DEMUCS_BYTES;
  const bytes = new Uint8Array(size);
  let at = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes.set(value, at);
    at += value.length;
    onProgress(Math.min(1, at / size));
  }
  const whole = at === size ? bytes : bytes.slice(0, at);
  await store?.put(url, new Response(whole, { headers: { "Content-Type": "application/octet-stream" } })).catch(() => {});
  return whole;
}

/**
 * ONNX Runtime and a session of the separating model, made once. `ort` is
 * audio-import.js's (one runtime, its threads set once). `onProgress(part, phase)`:
 * "downloading" as the model comes, then "starting".
 */
export async function loadDemucs(ort, { url = DEMUCS_URL, onProgress = () => {} } = {}) {
  if (cached?.url === url) return cached;
  let bytes;
  try {
    bytes = await modelBytes(url, (part) => onProgress(part, "downloading"));
  } catch (error) {
    throw new Error(tr("The voice separator could not be loaded ({detail}).", { detail: error?.message ?? url }));
  }
  onProgress(1, "starting");
  // The graph as it is: ONNX Runtime 1.21's optimisations abort on it.
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "disabled" });
  cached = { ort, session, url };
  return cached;
}
