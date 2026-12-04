// Polyphonic audio (.mp3, .wav, .ogg, .m4a, .flac…) read as a score, in the
// browser: Spotify's Basic Pitch (nmp.onnx, Apache-2.0) run on ONNX Runtime Web
// (WASM, single-threaded, MIT), self-hosted under /models/basic-pitch/.
// Nothing leaves the browser; fetched only the first time an audio file is
// opened.
//
//   isAudio(name)                       → whether a file's name is an audio one
//   resampleMono(channels, sampleRate)  → Float32Array at 22,050 Hz, normalised
//   framesToNotes(frames, onsets, opts) → [{ key, startSec, endSec, velocity }]
//   estimateBpm(notes)                  → estimated quarter-note BPM (60–180), from the attacks alone
//   estimateKey(notes)                  → estimated key signature in fifths (−5..+6)
//   cleanNotes(notes, onsets)           → the notes, pieces joined, harmonics left out
//   hearNotes(frames, onsets, opts)     → framesToNotes, cleaned; held notes found otherwise (audio-held.js)
//   notesToScore(notes, opts)           → { source, score, warnings, bpm, key, time, kind, noteCount }
//   analysePcm(pcm, sampleRate, opts)   → Promise<{ notes, hits, kit, warnings }>, what is heard
//   scoreOf(analysis, opts)             → its score, as notesToScore's, with no listening
//   transcribePcm(pcm, sampleRate, opts)→ Promise<score result, and its analysis>
//   fromAudioFile(file, opts)           → Promise<score result> (browser Web Audio)
//
// No DOM here: tests/js/audio_import.test.mjs tests both the pure DSP / music
// pipeline and live ONNX inference in Node.

const V = new URL(import.meta.url).search;
const M = await import(`./score-model.js${V}`);
const { tr } = await import(`./words.js${V}`);
const R = await import(`./audio-rhythm.js${V}`);
const D = await import(`./audio-drums.js${V}`);
const P = await import(`./audio-parts.js${V}`);
const H = await import(`./audio-held.js${V}`);

/** Basic Pitch's fixed model geometry (Spotify ICASSP 2022, nmp.onnx). */
export const AUDIO_SAMPLE_RATE = 22050;
export const FFT_HOP = 256;
export const ANNOTATIONS_FPS = AUDIO_SAMPLE_RATE / FFT_HOP;
export const AUDIO_N_SAMPLES = 43844;
export const N_OVERLAPPING_FRAMES = 30;
export const OVERLAP_LEN = N_OVERLAPPING_FRAMES * FFT_HOP;
export const HOP_SIZE = AUDIO_N_SAMPLES - OVERLAP_LEN;
export const HALF_OVERLAP_FRAMES = Math.floor(N_OVERLAPPING_FRAMES / 2);
export const MIDI_OFFSET = 21;
export const NUM_PITCHES = 88;

/** Five minutes of audio at most, matching the editor's bar cap. */
export const MAX_AUDIO_SECONDS = 300;
export const MAX_BARS = 500;

// A window's 172 frames last a little longer than its samples: each one
// after the first starts this much earlier than its frames, counted on, say.
const FRAMES_A_WINDOW = 172;
const KEPT_FRAMES = FRAMES_A_WINDOW - N_OVERLAPPING_FRAMES;
const WINDOW_DRIFT = (FRAMES_A_WINDOW - AUDIO_N_SAMPLES / FFT_HOP) / ANNOTATIONS_FPS;

/** Frame `f` of the stitched output, in seconds of the recording. */
export function frameSeconds(f) {
  return Math.max(0, f / ANNOTATIONS_FPS - WINDOW_DRIFT * Math.floor(f / KEPT_FRAMES));
}

/** Where the self-hosted ONNX Runtime Web and Basic Pitch model live. */
export const MODEL_BASE_URL = "/models/basic-pitch/";

// Krumhansl-Schmuckler major key profile (C, C#, D, ..., B).
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
// The same for a minor key.
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
// Pitch class (0=C .. 11=B) to circle-of-fifths signature (−5=Db .. +6=F#).
const PC_TO_FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];

/** Whether a file's name is an audio file the browser can decode. */
export function isAudio(name) {
  return /\.(mp3|wav|wave|flac|ogg|oga|opus|m4a|aac|webm)$/i.test(name ?? "");
}

// ---- Audio preparation & windowing ------------------------------------------------

/**
 * Downmixes `channels` (one Float32Array or an array of Float32Arrays) to mono,
 * resamples to 22,050 Hz, and peak-normalises quiet recordings. Returns an
 * empty Float32Array on silence.
 */
export function resampleMono(channels, sampleRate) {
  const list = Array.isArray(channels) ? channels : [channels];
  if (!list.length || !list[0]?.length || !(sampleRate > 0)) return new Float32Array(0);
  const srcLen = list[0].length;
  const mono = new Float32Array(srcLen);
  const scale = 1 / list.length;
  for (let c = 0; c < list.length; c++) {
    const ch = list[c];
    for (let i = 0; i < srcLen; i++) mono[i] += ch[i] * scale;
  }

  let out;
  if (sampleRate === AUDIO_SAMPLE_RATE) {
    out = mono;
  } else {
    const ratio = sampleRate / AUDIO_SAMPLE_RATE;
    const dstLen = Math.max(1, Math.round(srcLen / ratio));
    out = new Float32Array(dstLen);
    for (let i = 0; i < dstLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = mono[idx] ?? 0;
      const b = mono[Math.min(idx + 1, srcLen - 1)] ?? a;
      out[i] = a + (b - a) * frac;
    }
  }

  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
  }
  if (peak < 1e-5) return new Float32Array(0);
  if (peak < 0.9 || peak > 1.0) {
    const gain = 0.95 / peak;
    for (let i = 0; i < out.length; i++) out[i] *= gain;
  }
  return out;
}

/**
 * Splits mono 22,050 Hz `samples` into overlapping 43,844-sample windows,
 * matching Spotify Basic Pitch's `window_audio_file`.
 */
export function audioWindows(samples) {
  const pad = Math.floor(OVERLAP_LEN / 2);
  const padded = new Float32Array(pad + samples.length);
  padded.set(samples, pad);

  const windows = [];
  for (let start = 0; start < padded.length; start += HOP_SIZE) {
    const win = new Float32Array(AUDIO_N_SAMPLES);
    const slice = padded.subarray(start, Math.min(start + AUDIO_N_SAMPLES, padded.length));
    win.set(slice, 0);
    windows.push(win);
  }
  return windows;
}

/**
 * Stitches per-window `[frames, 88]` model outputs back into one contiguous
 * array of frames, trimming the overlapping edges identically to Basic Pitch.
 */
export function unwrapOutput(windowOutputs, audioOriginalLength) {
  if (!windowOutputs.length) return [];
  const raw = [];
  for (const { data, nFrames } of windowOutputs) {
    const start = HALF_OVERLAP_FRAMES;
    const end = Math.max(start, nFrames - HALF_OVERLAP_FRAMES);
    for (let f = start; f < end; f++) {
      raw.push(data.subarray(f * NUM_PITCHES, (f + 1) * NUM_PITCHES));
    }
  }
  const nOlap = Math.floor(0.5 * N_OVERLAPPING_FRAMES);
  const expected = Math.max(0, Math.floor((audioOriginalLength / AUDIO_SAMPLE_RATE) * ANNOTATIONS_FPS));
  const kept = Math.min(raw.length, expected > 0 ? expected : raw.length);
  // First window had HALF_OVERLAP_FRAMES of leading zero-padding already trimmed.
  void nOlap;
  return raw.slice(0, kept);
}

// ---- Polyphonic note decoding -----------------------------------------------------

/**
 * Converts Basic Pitch frame & onset posteriorgrams (`Float32Array[88]` per
 * frame) into polyphonic note events `{ key, startSec, endSec, velocity }`.
 * Faithful port of Basic Pitch's `output_to_notes_polyphonic`.
 */
export function framesToNotes(
  frames,
  onsets,
  {
    onsetThreshold = 0.5,
    frameThreshold = 0.3,
    minNoteLenFrames = 11,
    minMidi = 21,
    maxMidi = 108,
    melodiaTrick = true,
    energyTolerance = 11,
  } = {},
) {
  const nFrames = Math.min(frames.length, onsets.length);
  if (nFrames === 0) return [];

  // Copy frame activations so we can erase claimed notes cleanly.
  const remaining = frames.slice(0, nFrames).map((row) => new Float32Array(row));
  const minIdx = Math.max(0, minMidi - MIDI_OFFSET);
  const maxIdx = Math.min(NUM_PITCHES - 1, maxMidi - MIDI_OFFSET);

  // Zero out pitches outside the requested MIDI range.
  for (let f = 0; f < nFrames; f++) {
    for (let p = 0; p < minIdx; p++) remaining[f][p] = 0;
    for (let p = maxIdx + 1; p < NUM_PITCHES; p++) remaining[f][p] = 0;
  }

  // 1. Collect onset local maxima (in time) above onsetThreshold, latest first.
  const onsetPeaks = [];
  for (let f = 1; f < nFrames - 1; f++) {
    const prev = onsets[f - 1];
    const curr = onsets[f];
    const next = onsets[f + 1];
    for (let p = minIdx; p <= maxIdx; p++) {
      const v = curr[p];
      if (v >= onsetThreshold && v >= prev[p] && v >= next[p]) {
        onsetPeaks.push({ f, p, v });
      }
    }
  }
  // Process from the end backwards (as Basic Pitch does) so later onsets clip earlier sustains.
  onsetPeaks.sort((a, b) => b.f - a.f || b.v - a.v);

  const notes = [];
  const claim = (startF, endF, p, peakAmp) => {
    for (let f = startF; f < endF; f++) {
      remaining[f][p] = 0;
      if (p > 0) remaining[f][p - 1] = 0;
      if (p + 1 < NUM_PITCHES) remaining[f][p + 1] = 0;
    }
    if (endF - startF < minNoteLenFrames) return;
    notes.push({
      key: MIDI_OFFSET + p,
      startSec: frameSeconds(startF),
      endSec: frameSeconds(endF),
      velocity: Math.max(32, Math.min(120, Math.round(35 + Math.min(1, peakAmp) * 85))),
    });
  };

  for (const { f: startF, p } of onsetPeaks) {
    if (startF >= nFrames - 1) continue;
    let i = startF + 1;
    let below = 0;
    let peakAmp = remaining[startF][p];
    while (i < nFrames && below < energyTolerance) {
      const e = remaining[i][p];
      if (e > peakAmp) peakAmp = e;
      if (e < frameThreshold) below++;
      else below = 0;
      i++;
    }
    const endF = Math.max(startF + 1, i - below);
    claim(startF, endF, p, peakAmp);
  }

  // 2. Melodia trick: pick up sustained notes whose onset was soft or legatissimo.
  if (melodiaTrick) {
    while (true) {
      let bestVal = frameThreshold;
      let bestF = -1;
      let bestP = -1;
      for (let f = 0; f < nFrames; f++) {
        const row = remaining[f];
        for (let p = minIdx; p <= maxIdx; p++) {
          if (row[p] > bestVal) {
            bestVal = row[p];
            bestF = f;
            bestP = p;
          }
        }
      }
      if (bestF < 0) break;

      // Walk forward and backward from the peak.
      let i = bestF + 1;
      let below = 0;
      while (i < nFrames && below < energyTolerance) {
        if (remaining[i][bestP] < frameThreshold) below++;
        else below = 0;
        i++;
      }
      const endF = Math.max(bestF + 1, i - below);

      let j = bestF - 1;
      below = 0;
      while (j >= 0 && below < energyTolerance) {
        if (remaining[j][bestP] < frameThreshold) below++;
        else below = 0;
        j--;
      }
      const startF = Math.min(bestF, j + 1 + below);
      claim(startF, endF, bestP, bestVal);
    }
  }

  notes.sort((a, b) => a.startSec - b.startSec || a.key - b.key);
  return notes;
}

/** The frame at `seconds`, frameSeconds taken back. */
function frameOf(seconds) {
  return Math.round(seconds * ANNOTATIONS_FPS * (1 + (WINDOW_DRIFT * ANNOTATIONS_FPS) / KEPT_FRAMES));
}

/**
 * The notes without what is not one: a note cut in pieces (no new onset where
 * it starts again) is one note, and a weak note sounding on another's
 * harmonic, for as long as it does, is that harmonic.
 */
export function cleanNotes(notes, onsets, { gap = 0.2, onset = 0.6, ghost = 0.55 } = {}) {
  const struck = (n) => {
    // Some frames around the note's, to be sure.
    const f = frameOf(n.startSec);
    let most = 0;
    for (let k = f - 4; k <= f + 4; k++) most = Math.max(most, onsets[k]?.[n.key - MIDI_OFFSET] ?? 0);
    return most;
  };
  const byKey = new Map();
  for (const n of notes) byKey.set(n.key, [...(byKey.get(n.key) ?? []), { ...n }]);
  const joined = [];
  for (const list of byKey.values()) {
    list.sort((a, b) => a.startSec - b.startSec);
    let last = null;
    for (const n of list) {
      if (last && n.startSec - last.endSec < gap && struck(n) < onset) {
        last.endSec = Math.max(last.endSec, n.endSec);
        last.velocity = Math.max(last.velocity, n.velocity);
      } else {
        last = n;
        joined.push(n);
      }
    }
  }
  return withoutGhosts(joined, ghost);
}

/** The notes but the weak ones that are another's harmonics, in order. */
function withoutGhosts(notes, ghost = 0.55) {
  const HARMONICS = new Set([12, 19, 24, 28, 31]);
  return notes
    .filter((n) => !notes.some((m) => m !== n && HARMONICS.has(n.key - m.key) && m.startSec < n.startSec + 0.06
      && m.endSec > Math.min(n.endSec, n.startSec + 0.15) && n.velocity - 35 < ghost * (m.velocity - 35)))
    .sort((a, b) => a.startSec - b.startSec || a.key - b.key);
}

/**
 * The notes of what Basic Pitch heard (its `frames` and `onsets`): those of a
 * choir or of slow strings, which begin softly, found by what sounds.
 */
export function hearNotes(frames, onsets, opts = {}) {
  const clear = cleanNotes(framesToNotes(frames, onsets, { onsetThreshold: 0.6, ...opts }), onsets);
  const notes = H.heldNotes(clear, frames, onsets, { frameOf, frameSeconds });
  return notes === clear ? clear : withoutGhosts(notes);
}

// ---- Musical inference (tempo, key, piano hands) ----------------------------------

/**
 * Estimates quarter-note BPM from inter-onset intervals (60–180 BPM), preferring
 * natural musical tempos (72–156 BPM). Defaults to 100 BPM when too sparse.
 */
export function estimateBpm(notes) {
  if (!notes.length) return 100;
  // Cluster simultaneous chord attacks (within 40 ms) into single rhythmic onsets.
  const sorted = [...notes].sort((a, b) => a.startSec - b.startSec);
  const attacks = [];
  for (const note of sorted) {
    const prev = attacks[attacks.length - 1];
    if (prev == null || note.startSec - prev > 0.04) attacks.push(note.startSec);
  }
  if (attacks.length < 3) return 100;

  // Vote across integer BPM candidates 60..180 from adjacent & 2-step IOIs.
  const scores = new Float64Array(181);
  for (let i = 0; i < attacks.length; i++) {
    for (let step = 1; step <= 2 && i + step < attacks.length; step++) {
      const dt = attacks[i + step] - attacks[i];
      if (dt < 0.14 || dt > 2.2) continue;
      const stepWeight = step === 1 ? 1.0 : 0.35;
      for (const [beats, weight] of [
        [1, 1.0],
        [0.5, 0.45],
        [2, 0.45],
      ]) {
        const bpm = (60 * beats) / dt;
        if (bpm < 58 || bpm > 182) continue;
        const center = Math.round(bpm);
        for (let d = -2; d <= 2; d++) {
          const b = center + d;
          if (b >= 60 && b <= 180) scores[b] += stepWeight * weight * Math.exp(-0.5 * d * d);
        }
      }
    }
  }

  // Perceptual prior favouring natural tempos (80–145 BPM) over half/double time.
  let bestBpm = 100;
  let bestScore = 0;
  for (let b = 60; b <= 180; b++) {
    const prior = Math.exp(-0.5 * ((b - 112) / 30) ** 2);
    const s = scores[b] * (0.45 + 0.55 * prior);
    if (s > bestScore) {
      bestScore = s;
      bestBpm = b;
    }
  }
  return bestScore > 0 ? bestBpm : 100;
}

/**
 * Estimates the key signature in fifths (−5..+6), of a major key or a minor
 * one, from pitch-class durations using Krumhansl-Schmuckler correlation.
 */
export function estimateKey(notes) {
  if (!notes.length) return 0;
  const hist = new Float64Array(12);
  let total = 0;
  for (const n of notes) {
    const dur = Math.max(0.05, n.endSec - n.startSec);
    hist[((n.key % 12) + 12) % 12] += dur;
    total += dur;
  }
  if (total === 0) return 0;

  // A minor key is signed as the major one three semitones up.
  let bestPc = 0;
  let bestCorr = -Infinity;
  const meanH = total / 12;
  for (const [profile, up] of [[MAJOR_PROFILE, 0], [MINOR_PROFILE, 3]]) {
    const meanP = profile.reduce((a, b) => a + b, 0) / 12;
    for (let tonic = 0; tonic < 12; tonic++) {
      let num = 0;
      let denH = 0;
      let denP = 0;
      for (let pc = 0; pc < 12; pc++) {
        const h = hist[(tonic + pc) % 12] - meanH;
        const p = profile[pc] - meanP;
        num += h * p;
        denH += h * h;
        denP += p * p;
      }
      const corr = denH > 0 ? num / Math.sqrt(denH * denP) : 0;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestPc = (tonic + up) % 12;
      }
    }
  }
  return PC_TO_FIFTHS[bestPc];
}

/**
 * Splits polyphonic notes into `{ right, left }` piano staves around `splitPoint`
 * (MIDI 60 = C4 by default), keeping tight simultaneous clusters together when
 * their span fits comfortably in one hand.
 */
export function splitPianoHands(notes, splitPoint = 60) {
  const right = [];
  const left = [];
  const sorted = [...notes].sort((a, b) => a.startSec - b.startSec || a.key - b.key);

  let i = 0;
  while (i < sorted.length) {
    let j = i + 1;
    while (j < sorted.length && sorted[j].startSec - sorted[i].startSec <= 0.035) j++;
    const cluster = sorted.slice(i, j);
    const minK = cluster[0].key;
    const maxK = cluster[cluster.length - 1].key;
    // A compact chord (<= an octave) straddling middle C stays in the hand closest to its centre.
    if (cluster.length > 1 && maxK - minK <= 12 && minK >= splitPoint - 5 && maxK <= splitPoint + 7) {
      const mid = (minK + maxK) / 2;
      if (mid >= splitPoint) right.push(...cluster);
      else left.push(...cluster);
    } else {
      for (const note of cluster) {
        if (note.key >= splitPoint) right.push(note);
        else left.push(note);
      }
    }
    i = j;
  }
  return { right, left };
}

/** A drum's hits in ticks, on the sixteenths (or a compound beat's sixths), each lasting to the next. */
function placeHits(hits, rhythm) {
  const step = rhythm.compound ? rhythm.unit / 6 : rhythm.unit / 4;
  const seen = new Set();
  const placed = [];
  for (const h of hits) {
    const t0 = Math.max(0, Math.round((R.beatOf(h.startSec, rhythm.beats) * rhythm.unit) / step) * step);
    if (seen.has(`${h.key}/${t0}`)) continue;
    seen.add(`${h.key}/${t0}`);
    placed.push({ key: h.key, t0, velocity: h.velocity ?? 90 });
  }
  const starts = [...new Set(placed.map((n) => n.t0))].sort((x, y) => x - y);
  const next = new Map(starts.map((t, i) => [t, starts[i + 1] ?? t + rhythm.unit]));
  return placed.map((n) => ({ ...n, t1: Math.min(next.get(n.t0), n.t0 + rhythm.unit) }));
}

/** A staff's dynamics by their times. */
function dynamicsOf(staff) {
  const found = new Map();
  let t = 0;
  for (const ev of staff.events) {
    if (ev.dynamic) found.set(t, ev.dynamic);
    t += M.ticksOf(ev);
  }
  return found;
}

/** Puts back the dynamics of notes written over, where a note starts at their time. */
function keepDynamics(staff, found) {
  let t = 0;
  for (const ev of staff.events) {
    if (!ev.rest && !ev.dynamic && found.has(t)) ev.dynamic = found.get(t);
    t += M.ticksOf(ev);
  }
}

/** A note held over a beat in three's edge, tied: the two were written apart. */
function tieOver(score, s, notes, edges) {
  const events = score.staves[s].events;
  let t = 0;
  for (let i = 0; i + 1 < events.length; i++) {
    t += M.ticksOf(events[i]);
    const [a, b] = [events[i], events[i + 1]];
    if (!edges.has(t) || a.rest || b.rest) continue;
    const keys = (ev) => ev.pitches.map((p) => M.midiKey(p.d, p.alter));
    if (notes.some((n) => n.t0 < t && n.t1 > t && keys(a).includes(n.key) && keys(b).includes(n.key))) a.tie = true;
  }
}

/**
 * Turns the notes heard (`{ key, startSec, endSec, velocity }`, as audio-parts.js
 * `soundsOf` answers them or plain) and the drums' `hits` into an editable score:
 * `{ source, score, warnings, bpm, key, time, kind, noteCount }`. What is not
 * said (`bpm` 0, `time` and `key` null, `grid` and `layout` "auto") is found.
 */
export function notesToScore(
  notes,
  {
    title = "",
    bpm = 0,
    time = null,
    key = null,
    grid = "auto",
    layout = "auto",
    splitPoint = 60,
    hits = [],
    warnings = [],
  } = {},
) {
  if (!notes.length && !hits.length) throw new Error(tr("No notes were heard in this audio file."));

  const list = [...warnings];
  const usedKey = key === null || key === undefined ? estimateKey(notes) : Math.max(-7, Math.min(7, Number(key) || 0));
  const rhythm = R.findRhythm(notes, hits, { bpm: bpm > 0 ? Math.max(30, Math.min(240, Math.round(bpm))) : 0, time });
  const { kind, parts } = P.partsOf(notes, hits, layout, (some) => splitPianoHands(some, splitPoint), splitPoint);

  const score = {
    header: { title: title || "Untitled", composer: "" },
    key: usedKey,
    time: rhythm.time,
    tempo: { text: "", base: 4, bpm: rhythm.bpm },
    group: "none",
    groups: [],
    staves: [],
    repeats: [],
    changes: [],
  };
  if (rhythm.pickup > 0) score.pickup = rhythm.pickup;

  // Where each note falls is found once for all the parts, its length part by part.
  const { notes: placed, threes } = R.placeNotes(notes, rhythm, { grid: grid === "eighth-triplet" ? "triplet" : grid });
  const placeOf = new Map(notes.map((n, i) => [n, placed[i]]));
  const limit = M.barStart(score, MAX_BARS);
  const lanes = parts.map((part) => ({
    ...part,
    played: (part.drums ? placeHits(part.notes, rhythm) : R.settleLengths(part.notes.map((n) => placeOf.get(n)), rhythm, { threes }))
      .map((n) => ({ ...n, t0: Math.max(0, n.t0) }))
      .filter((n) => n.t1 > n.t0),
  }));
  const ends = lanes.flatMap((lane) => lane.played.map((n) => n.t1));
  if (ends.some((t) => t > limit)) list.push(tr("the music after bar {bar}", { bar: MAX_BARS }));
  const total = Math.max(M.barStart(score, 1), Math.min(limit, Math.max(0, ...ends)));

  const alone = lanes.length === 1 || (lanes.length === 2 && lanes[0].brace);
  // The staves' other voices are lanes of their own, after the staff's first.
  lanes.forEach((lane, s) => {
    if (lane.voice) {
      score.staves.push({ voice: lane.voice, events: [] });
      return;
    }
    const drums = lane.drums ? { drums: true } : {};
    const named = alone || lane.brace ? { name: "", short: "" } : { name: lane.name, short: lane.short };
    score.staves.push({ ...named, instrument: lane.instrument, clef: lane.clef, ...drums, events: [] });
    if (lane.brace) score.groups.push({ kind: "brace", first: s, last: s + 1, name: alone ? "" : lane.name, short: alone ? "" : lane.short });
  });
  const staves = lanes.filter((lane) => !lane.voice).length;
  if (!score.groups.length && staves > 1 && ["voices", "satb-2"].includes(kind)) score.groups.push({ kind: "bracket", first: 0, last: staves - 1, name: "", short: "" });
  M.ensureLength(score, total);
  const length = M.lengthOf(score.staves[0]);
  const step = M.RECORDING_GRIDS.sixteenth;
  let count = 0;
  lanes.forEach((lane, s) => {
    const played = lane.played.filter((n) => n.t0 < length);
    count += played.length;
    M.writeRecording(score, s, 0, length, played, rhythm.compound ? M.WHOLE / 16 : step, { dynamics: !lane.drums && !lane.voice });
    if (lane.drums) return;
    // The beats in three, written over: their own grid, the notes around them tied in. Their dynamics stay.
    const edges = new Set();
    const dynamics = dynamicsOf(score.staves[s]);
    for (const u of [...threes].sort((x, y) => x - y)) {
      if (u + rhythm.unit > length || !played.some((n) => n.t0 > u && n.t0 < u + rhythm.unit)) continue;
      const inside = played.filter((n) => n.t1 > u && n.t0 < u + rhythm.unit);
      if (!inside.some((n) => (n.t0 - u) % (rhythm.unit / 4) !== 0 && n.t0 > u)) continue;
      M.writeRecording(score, s, u, u + rhythm.unit, inside, rhythm.unit / 3);
      edges.add(u);
      edges.add(u + rhythm.unit);
    }
    if (edges.size) {
      tieOver(score, s, played, edges);
      keepDynamics(score.staves[s], dynamics);
    }
    // A voice played by a trumpet is not one in B♭: it sounds as written.
    if (lane.sung && !lane.voice) score.staves[s].events[0].before = [...(score.staves[s].events[0].before ?? []), "\\transposition c'"];
  });

  return {
    source: M.toLilyPond(score).source,
    score,
    warnings: list,
    bpm: rhythm.bpm,
    key: usedKey,
    time: rhythm.time,
    kind,
    noteCount: count,
  };
}

// ---- ONNX Runtime Web loader & inference ------------------------------------------

let cachedModel = null;

/**
 * Loads self-hosted ONNX Runtime Web (single-threaded WASM, CSP-safe) and
 * Spotify's Basic Pitch `nmp.onnx` once, caching the session.
 */
export async function loadBasicPitch(baseUrl = MODEL_BASE_URL, onProgress = null) {
  if (cachedModel && cachedModel.baseUrl === baseUrl) return cachedModel;
  onProgress?.(0.05, "loading");

  let ort;
  try {
    ort = await import(`${baseUrl}ort.wasm.min.mjs`);
  } catch (error) {
    throw new Error(tr("The audio transcriber is not installed on this server yet ({detail}).", { detail: error?.message ?? "ort.wasm.min.mjs" }));
  }

  // Several threads where the page is cross-origin isolated (#1245): they
  // start from the runtime's script served from /isolated/, with its headers.
  const { threadsFor } = await import(`./audio-separate.js${V}`);
  ort.env.wasm.numThreads = threadsFor(globalThis);
  ort.env.wasm.wasmPaths = ort.env.wasm.numThreads > 1
    ? { mjs: new URL("/isolated/ort-wasm-simd-threaded.mjs", location.href).href, wasm: new URL(`${baseUrl}ort-wasm-simd-threaded.wasm`, location.href).href }
    : baseUrl;

  let modelBytes;
  try {
    const response = await fetch(`${baseUrl}nmp.onnx`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    modelBytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new Error(tr("The Basic Pitch model could not be loaded ({detail}).", { detail: error?.message ?? "nmp.onnx" }));
  }

  const session = await ort.InferenceSession.create(modelBytes, { executionProviders: ["wasm"] });
  cachedModel = { ort, session, baseUrl };
  return cachedModel;
}

/** Identifies the note-activation and onset tensors from a Basic Pitch run result. */
function pickOutputs(session, results) {
  let noteTensor = null;
  let onsetTensor = null;
  for (const name of session.outputNames) {
    const tensor = results[name];
    if (!tensor || tensor.dims?.[2] !== NUM_PITCHES) continue;
    const low = name.toLowerCase();
    if (low.includes("onset") || name.endsWith(":2")) onsetTensor = tensor;
    else if (low.includes("note") || name.endsWith(":1")) noteTensor = tensor;
    else if (!onsetTensor) onsetTensor = tensor;
    else noteTensor = tensor;
  }
  if (!noteTensor || !onsetTensor) throw new Error(tr("The Basic Pitch model returned an unexpected output."));
  return { noteTensor, onsetTensor };
}

/** The notes Basic Pitch hears in `pcm` (mono, 22,050 Hz), as `hearNotes` cleans them; `told(part)` window by window. */
async function notesIn(pcm, { ort, session }, told, opts = {}) {
  const inputName = session.inputNames[0];
  const windows = audioWindows(pcm);
  const noteWindows = [];
  const onsetWindows = [];
  for (let i = 0; i < windows.length; i++) {
    told(i / Math.max(1, windows.length));
    const feeds = { [inputName]: new ort.Tensor("float32", windows[i], [1, AUDIO_N_SAMPLES, 1]) };
    const results = await session.run(feeds);
    const { noteTensor, onsetTensor } = pickOutputs(session, results);
    noteWindows.push({ data: new Float32Array(noteTensor.data), nFrames: noteTensor.dims[1] });
    onsetWindows.push({ data: new Float32Array(onsetTensor.data), nFrames: onsetTensor.dims[1] });
    // Yield to the browser between windows so progress updates stay smooth.
    if (typeof globalThis.setTimeout === "function") await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const frames = unwrapOutput(noteWindows, pcm.length);
  const onsets = unwrapOutput(onsetWindows, pcm.length);
  return P.soundsOf(hearNotes(frames, onsets, opts), pcm);
}

/** A voice or drums this much quieter than the whole (in RMS) are none: what is heard in them leaked from the rest. */
export const FAINT_VOICE = 0.12;

const rms = (samples) => {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (samples.length || 1));
};

/**
 * Transcribes raw PCM `channels` (Float32Array or Float32Array[]) at `sampleRate`
 * into what is heard in them, using Basic Pitch. `opts.signal`, an AbortSignal,
 * stops it. `opts.separate`: the recording is first split (audio-separate.js,
 * #1245): the voice heard on its own, its notes `sung`, the rest without it,
 * the drums on their own; `opts.separator` is the model's session, made otherwise.
 */
export async function analysePcm(channels, sampleRate, opts = {}) {
  const { baseUrl = MODEL_BASE_URL, runtime = null, signal = null } = opts;
  const warnings = [];
  // Each step told is also where a listening in the page is stopped, when asked.
  const onProgress = (fraction, stage) => {
    signal?.throwIfAborted();
    opts.onProgress?.(fraction, stage);
  };
  if (opts.separate) return analyseApart(channels, sampleRate, { ...opts, onProgress, warnings });

  let pcm = resampleMono(channels, sampleRate);
  if (!pcm.length) throw new Error(tr("This audio file is silent."));

  const maxSamples = MAX_AUDIO_SECONDS * AUDIO_SAMPLE_RATE;
  if (pcm.length > maxSamples) {
    pcm = pcm.subarray(0, maxSamples);
    warnings.push(tr("only the first {minutes} minutes were transcribed", { minutes: Math.round(MAX_AUDIO_SECONDS / 60) }));
  }

  const listener = runtime ?? (await loadBasicPitch(baseUrl, onProgress));
  const notes = await notesIn(pcm, listener, (part) => onProgress(0.1 + 0.65 * part, "transcribing"), opts);
  onProgress(0.75, "drums");
  const spectrum = await D.splitSpectrum(pcm, (part) => onProgress(0.75 + 0.2 * part, "drums"));
  // Every strike that may be a drum's, and whether there is a kit: drums may be asked for after.
  const { measure, hits } = D.findDrums(spectrum, { force: true });
  return { notes, hits, kit: D.hasKit(measure), warnings };
}

/** analysePcm's listening of a recording split first (#1245): `opts` as it has them, its `onProgress` and `warnings` made. */
async function analyseApart(channels, sampleRate, opts) {
  const { baseUrl = MODEL_BASE_URL, runtime = null, signal = null, onProgress, warnings } = opts;
  const list = (Array.isArray(channels) ? channels : [channels]).filter((c) => c?.length);
  if (!list.length || rms(list[0]) < 1e-6) throw new Error(tr("This audio file is silent."));
  const most = Math.ceil(MAX_AUDIO_SECONDS * sampleRate);
  const kept = list[0].length > most ? list.map((c) => c.subarray(0, most)) : list;
  if (kept !== list) warnings.push(tr("only the first {minutes} minutes were transcribed", { minutes: Math.round(MAX_AUDIO_SECONDS / 60) }));

  const listener = runtime ?? (await loadBasicPitch(baseUrl, onProgress));
  const S = await import(`./audio-separate.js${V}`);
  const separator = opts.separator ?? (await S.loadDemucs(listener.ort, {
    url: opts.separatorUrl,
    // Told as the whole listening's share, as every step is.
    onProgress: (part, phase) => onProgress(0.02 + 0.08 * part, phase === "downloading" ? "downloading-separator" : "loading-separator"),
  }));
  const stems = await S.separate(kept, sampleRate, { ort: listener.ort, session: separator.session, signal, onProgress: (part) => onProgress(0.1 + 0.55 * part, "separating") });
  const rest = stems.bass.map((v, i) => v + stems.other[i]);
  const whole = rms(rest.map((v, i) => v + stems.vocals[i] + stems.drums[i]));
  // A stem far quieter than the whole is what leaked into it: made loud, it would be heard as notes.
  const voiced = rms(stems.vocals) >= FAINT_VOICE * whole;
  const drummed = rms(stems.drums) >= FAINT_VOICE * whole;
  const sung = voiced ? await notesIn(resampleMono([stems.vocals], S.SEP_RATE), listener, (part) => onProgress(0.65 + 0.1 * part, "transcribing"), opts) : [];
  // No voice in it: the instruments are heard as they were recorded, which
  // the separation would only blur; the drums alone are still its.
  if (!voiced) warnings.push(tr("no voice was heard on its own"));
  const played = await notesIn(voiced ? resampleMono([rest], S.SEP_RATE) : resampleMono(kept, sampleRate), listener, (part) => onProgress(0.75 + 0.1 * part, "transcribing"), opts);
  const drums = drummed ? resampleMono([stems.drums], S.SEP_RATE) : new Float32Array(0);
  const spectrum = drums.length ? await D.splitSpectrum(drums, (part) => onProgress(0.85 + 0.1 * part, "drums")) : null;
  const { measure, hits } = spectrum ? D.findDrums(spectrum, { force: true }) : { measure: null, hits: [] };
  const notes = [...sung.map((n) => ({ ...n, sung: true })), ...played].sort((a, b) => a.startSec - b.startSec || a.key - b.key);
  return { notes, hits, kit: measure ? D.hasKit(measure) : false, warnings, separated: true };
}

/**
 * The score of what was heard (`analysis`, as analysePcm answers it), written
 * as `opts` say (notesToScore's): again and again, with no listening. `drums`:
 * "auto" (written when there is a kit), "none" or "force".
 */
export function scoreOf(analysis, { drums = "auto", ...opts } = {}) {
  const drummed = drums === "force" || (drums !== "none" && analysis.kit);
  return notesToScore(analysis.notes, { ...opts, hits: drummed ? analysis.hits : [], warnings: analysis.warnings });
}

/**
 * analysePcm, then scoreOf; the score answered with its `analysis`, to write it
 * again otherwise. `opts.analyse` listens in analysePcm's place (audio-listen.js).
 */
export async function transcribePcm(channels, sampleRate, { analyse = analysePcm, ...opts } = {}) {
  const analysis = await analyse(channels, sampleRate, opts);
  opts.onProgress?.(0.96, "quantizing");
  const result = scoreOf(analysis, opts);
  opts.onProgress?.(1, "done");
  return { ...result, analysis };
}

/**
 * Decodes an audio File/Blob in the browser with Web Audio and transcribes it
 * into a Score document: heard in a thread of its own, so that the page does
 * not freeze, and stopped when `opts.signal` is aborted.
 */
export async function fromAudioFile(file, opts = {}) {
  const { onProgress, signal } = opts;
  onProgress?.(0.02, "decoding");
  const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioCtx) throw new Error(tr("This browser cannot decode audio files."));

  const bytes = await file.arrayBuffer();
  const ctx = new AudioCtx();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(bytes);
  } catch {
    throw new Error(tr("This audio file could not be decoded. Try MP3, WAV, OGG or M4A."));
  } finally {
    ctx.close?.().catch(() => {});
  }

  signal?.throwIfAborted();

  // Copies, handed over to the listening: a second more than it hears, so that it says it left some out.
  const channels = [];
  const kept = Math.ceil((MAX_AUDIO_SECONDS + 1) * decoded.sampleRate);
  for (let c = 0; c < decoded.numberOfChannels; c++) channels.push(decoded.getChannelData(c).slice(0, kept));
  const title = opts.title || (file.name ? file.name.replace(/\.[^.]+$/, "") : "");
  const { listen } = await import(`./audio-listen.js${V}`);
  const analyse = (heard, rate, how) => listen(heard, rate, { ...how, analyse: analysePcm });
  return transcribePcm(channels, decoded.sampleRate, { ...opts, title, analyse });
}
