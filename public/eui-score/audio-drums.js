// The drum kit of a recording, heard without a model: the sound is split in
// what lasts (the notes) and what strikes (Fitzgerald's median filters), and
// the strikes are read band by band — a kick low, a snare in the middle with
// its noise, a hi-hat or a cymbal at the top.
//
//   splitSpectrum(pcm)        → Promise<{ frames, bins, strike, whole }> magnitudes, 22,050 Hz in
//   findDrums(spectrum)       → { present, hits: [{ key, startSec, velocity }] }
//
// Keys are General MIDI's: 36 kick, 38 snare, 42 hi-hat, 46 open hi-hat, 49 crash.
// No DOM: tests/js/audio_drums.test.mjs.

export const RATE = 22050;
export const SIZE = 1024;
export const HOP = 256;
const BINS = SIZE / 2 + 1;
const HZ = RATE / SIZE;
/** Frames a second of the spectrum. */
export const FPS = RATE / HOP;
/** The median filters' lengths, in frames and in bins. */
const LASTING = 17;
const BROAD = 17;

/** An in-place complex FFT of a power-of-two size, its tables made once. */
function makeFft(n) {
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = Float64Array.from({ length: n / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / n));
  const sin = Float64Array.from({ length: n / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / n));
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step];
          const s = -sin[k * step];
          const a = start + k;
          const b = a + half;
          const x = re[b] * c - im[b] * s;
          const y = re[b] * s + im[b] * c;
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
      }
    }
  };
}

/** A running median of `length` (odd) over `values`, kept sorted as it slides. */
function medians(values, length, out) {
  const n = values.length;
  const half = length >> 1;
  const sorted = [];
  const put = (v) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    sorted.splice(lo, 0, v);
  };
  const take = (v) => {
    let lo = 0;
    let hi = sorted.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    sorted.splice(lo, 1);
  };
  for (let i = 0; i < Math.min(n, half); i++) put(values[i]);
  for (let i = 0; i < n; i++) {
    if (i + half < n) put(values[i + half]);
    if (i - half - 1 >= 0) take(values[i - half - 1]);
    out[i] = sorted[sorted.length >> 1];
  }
  return out;
}

/** The magnitudes of `pcm` (22,050 Hz), and the share of them that strikes. `onProgress(0…1)`. */
export async function splitSpectrum(pcm, onProgress = null) {
  const frames = Math.max(1, Math.floor(pcm.length / HOP));
  const fft = makeFft(SIZE);
  const window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const whole = new Float32Array(frames * BINS);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const rest = () => new Promise((resolve) => setTimeout(resolve, 0));
  for (let f = 0; f < frames; f++) {
    const at = f * HOP - SIZE / 2;
    for (let i = 0; i < SIZE; i++) {
      re[i] = (pcm[at + i] ?? 0) * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b < BINS; b++) whole[f * BINS + b] = Math.hypot(re[b], im[b]);
    if (f % 1500 === 1499) {
      onProgress?.((0.3 * f) / frames);
      await rest();
    }
  }
  const lasting = new Float32Array(frames * BINS);
  const line = new Float32Array(frames);
  const answer = new Float32Array(frames);
  for (let b = 0; b < BINS; b++) {
    for (let f = 0; f < frames; f++) line[f] = whole[f * BINS + b];
    medians(line, LASTING, answer);
    for (let f = 0; f < frames; f++) lasting[f * BINS + b] = answer[f];
    if (b % 64 === 63) {
      onProgress?.(0.3 + (0.35 * b) / BINS);
      await rest();
    }
  }
  const strike = new Float32Array(frames * BINS);
  const broad = new Float32Array(BINS);
  for (let f = 0; f < frames; f++) {
    const row = whole.subarray(f * BINS, (f + 1) * BINS);
    medians(row, BROAD, broad);
    for (let b = 0; b < BINS; b++) {
      const h = lasting[f * BINS + b] ** 2;
      const p = broad[b] ** 2;
      strike[f * BINS + b] = row[b] * (p / (p + h + 1e-12));
    }
    if (f % 1500 === 1499) {
      onProgress?.(0.65 + (0.35 * f) / frames);
      await rest();
    }
  }
  return { frames, bins: BINS, strike, whole };
}

/** How much a band rises from one frame to the next, frame by frame. */
function flux({ frames, strike }, low, high) {
  const a = Math.max(1, Math.round(low / HZ));
  const b = Math.min(BINS - 1, Math.round(high / HZ));
  const out = new Float64Array(frames);
  for (let f = 2; f < frames; f++) {
    let sum = 0;
    for (let k = a; k <= b; k++) sum += Math.max(0, strike[f * BINS + k] - strike[(f - 2) * BINS + k]);
    out[f] = sum / (b - a + 1);
  }
  return out;
}

/** A band's level around frame `f`, what strikes only. */
function level({ frames, strike }, f, low, high, length = 5) {
  const a = Math.max(1, Math.round(low / HZ));
  const b = Math.min(BINS - 1, Math.round(high / HZ));
  let sum = 0;
  let count = 0;
  for (let t = Math.max(0, f); t < Math.min(frames, f + length); t++) for (let k = a; k <= b; k++, count++) sum += strike[t * BINS + k] ** 2;
  return Math.sqrt(sum / (count || 1));
}

/** A band's level around frame `f`, all of it: what rings as well. */
function whole({ frames, whole: all }, f, low, high, length) {
  const a = Math.max(1, Math.round(low / HZ));
  const b = Math.min(BINS - 1, Math.round(high / HZ));
  let sum = 0;
  let count = 0;
  for (let t = Math.max(0, f); t < Math.min(frames, f + length); t++) for (let k = a; k <= b; k++, count++) sum += all[t * BINS + k] ** 2;
  return Math.sqrt(sum / (count || 1));
}

/** Where `values` part in two sorts (Otsu), or 0 when they are one. */
function split(values) {
  const sorted = [...values].sort((x, y) => x - y);
  const n = sorted.length;
  if (n < 6) return 0;
  const total = sorted.reduce((x, y) => x + y, 0);
  let best = { gain: 0, at: 0 };
  let sum = 0;
  for (let i = 0; i + 1 < n; i++) {
    sum += sorted[i];
    const low = sum / (i + 1);
    const high = (total - sum) / (n - i - 1);
    const gain = (i + 1) * (n - i - 1) * (high - low) ** 2;
    if (gain > best.gain) best = { gain, at: (sorted[i] + sorted[i + 1]) / 2, low, high };
  }
  return best.high > 1.8 * best.low ? best.at : 0;
}

/** A curve's peaks over `share` of its loud ones, `apart` frames from one another. */
function peaks(curve, share, apart = 6) {
  const loud = [...curve].sort((x, y) => x - y)[Math.floor(curve.length * 0.985)] ?? 0;
  const out = [];
  for (let f = 1; f + 1 < curve.length; f++) {
    if (curve[f] < share * loud || curve[f] < curve[f - 1] || curve[f] < curve[f + 1] || !(curve[f] > 0)) continue;
    const last = out[out.length - 1];
    if (last !== undefined && f - last < apart) {
      if (curve[f] > curve[last]) out[out.length - 1] = f;
    } else out.push(f);
  }
  return { at: out, loud };
}

/** What of the whole sound is noise at the top, where no note's harmonics reach: the kit's mark. */
export function kitMeasure(spectrum) {
  const top = flux(spectrum, 6000, 10500);
  const { at } = peaks(top, 0.3);
  const ratios = at.map((f) => level(spectrum, f, 6000, 10500) / (level(spectrum, f, 200, 4000) + 1e-9)).sort((a, b) => a - b);
  const seconds = spectrum.frames / FPS;
  // How flat the top is as it strikes: noise is, a note's harmonics are not.
  const flat = at.map((f) => {
    const a = Math.round(5000 / HZ);
    const b = Math.round(10500 / HZ);
    let log = 0;
    let sum = 0;
    for (let k = a; k <= b; k++) {
      const v = spectrum.whole[(Math.min(spectrum.frames - 1, f + 1)) * BINS + k] ** 2 + 1e-12;
      log += Math.log(v);
      sum += v;
    }
    const n = b - a + 1;
    return Math.exp(log / n) / (sum / n);
  }).sort((x, y) => x - y);
  // How far the strikes stand over what is there between them: a hiss does not.
  const levels = Float64Array.from({ length: spectrum.frames }, (_, f) => whole(spectrum, f, 6000, 10500, 1)).sort();
  const quiet = levels[Math.floor(levels.length * 0.4)] ?? 0;
  const loud = at.map((f) => whole(spectrum, f, 6000, 10500, 2)).sort((x, y) => x - y);
  const stand = (loud[loud.length >> 1] ?? 0) / (quiet + 1e-9);
  return { stand, strikes: at.length / seconds, ratio: ratios[ratios.length >> 1] ?? 0, flat: flat[flat.length >> 1] ?? 0 };
}

/** Whether a measured recording has a drum kit: noise that strikes often, and is loud next to the notes. */
export function hasKit({ strikes, ratio, flat, stand }) {
  return stand > 1.9 && strikes > 1.5 && ratio > 0.13 && flat > 0.3;
}

/** The peaks of `curve` standing well over their neighbourhood, at least `apart` frames from one another. */
function onsets(curve, { over = 1.6, floor = 0.12, apart = 7, around = 34 } = {}) {
  const n = curve.length;
  const { loud } = peaks(curve, 1);
  const sums = new Float64Array(n + 1);
  for (let f = 0; f < n; f++) sums[f + 1] = sums[f] + curve[f];
  const out = [];
  for (let f = 1; f + 1 < n; f++) {
    if (curve[f] < curve[f - 1] || curve[f] < curve[f + 1]) continue;
    const a = Math.max(0, f - around);
    const b = Math.min(n, f + around);
    const mean = (sums[b] - sums[a]) / (b - a);
    if (curve[f] < over * mean + floor * loud) continue;
    const last = out[out.length - 1];
    if (last !== undefined && f - last < apart) {
      if (curve[f] > curve[last]) out[out.length - 1] = f;
    } else out.push(f);
  }
  return out;
}

/**
 * The drums of a recording: `{ present, hits }`, a hit `{ key, startSec,
 * velocity }`. No kit heard, no hit: a piano's hammers are not drums.
 */
export function findDrums(spectrum, { force = false } = {}) {
  const measure = kitMeasure(spectrum);
  const present = force || hasKit(measure);
  if (!present) return { present, measure, hits: [] };
  const low = flux(spectrum, 35, 110);
  const body = flux(spectrum, 160, 420);
  const noise = flux(spectrum, 1800, 5200);
  const top = flux(spectrum, 6500, 10800);
  const size = (curve) => peaks(curve, 1).loud || 1;
  const [L, B, N, T] = [low, body, noise, top].map(size);
  const near = (curve, f) => Math.max(...[-3, -2, -1, 0, 1, 2, 3].map((d) => curve[f + d] ?? 0));
  const hits = [];
  const add = (key, f, strength) => hits.push({ key, startSec: f / FPS, velocity: Math.max(40, Math.min(120, Math.round(45 + 70 * Math.min(1, strength)))) });
  for (const f of onsets(low, { over: 2, floor: 0.2, apart: 9 })) add(36, f, near(low, f) / L);
  // A snare is loud in the middle, body and noise together; a hat's noise
  // and a kick's click are less of both: the two sorts are told apart here.
  const middles = onsets(noise, { over: 1.8, floor: 0.2, apart: 8 }).map((f) => ({ f, strength: Math.sqrt((near(noise, f) / N) * (near(body, f) / B)) }));
  const cut = split(middles.map((m) => m.strength));
  for (const { f, strength } of middles) if (strength >= cut && strength > 0.22) add(38, f, strength);
  const tops = onsets(top, { over: 1.5, floor: 0.1, apart: 7 });
  const early = tops.map((f) => level(spectrum, f, 6500, 10800, 4));
  const usual = [...early].sort((x, y) => x - y)[early.length >> 1] ?? 0;
  tops.forEach((f, k) => {
    // How long it rings, up to the next strike at the top.
    const until = Math.min(48, (tops[k + 1] ?? Infinity) - f - 3);
    const ring = until >= 8 ? whole(spectrum, f + until - 4, 6500, 10800, 4) / (whole(spectrum, f, 6500, 10800, 4) + 1e-9) : 0;
    const key = until >= 30 && ring > 0.3 && early[k] > 1.3 * usual ? 49 : until >= 14 && until < 48 && ring > 0.5 ? 46 : 42;
    add(key, f, near(top, f) / T);
  });
  return { present, measure, hits: hits.sort((a, b) => a.startSec - b.startSec || a.key - b.key) };
}
