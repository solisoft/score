// Polyphonic audio import (public/eui-score/audio-import.js): DSP prep,
// Basic Pitch windowing & note decoding, tempo/key/piano-hand inference,
// LilyPond generation, and a real end-to-end Basic Pitch ONNX run when the
// model files are present (deploy/basic-pitch.sh).
//
//   node --test tests/js/audio_import.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import {
  AUDIO_N_SAMPLES,
  AUDIO_SAMPLE_RATE,
  ANNOTATIONS_FPS,
  HALF_OVERLAP_FRAMES,
  MIDI_OFFSET,
  NUM_PITCHES,
  isAudio,
  resampleMono,
  audioWindows,
  unwrapOutput,
  framesToNotes,
  estimateBpm,
  estimateKey,
  frameSeconds,
  splitPianoHands,
  notesToScore,
  transcribePcm,
} from "../../public/eui-score/audio-import.js";

const root = new URL("../../", import.meta.url);
const wasmUrl = new URL("public/eui-score/eui_score_web_bg.wasm", root);
const engine = await import("../../public/eui-score/eui_score_web.js");
await engine.default({ module_or_path: await readFile(wasmUrl) });

test("isAudio recognises browser audio extensions and refuses scores and MIDI", () => {
  for (const name of ["piano.mp3", "take.WAV", "idea.m4a", "band.flac", "clip.ogg", "voice.opus", "song.aac", "rec.webm"]) {
    assert.equal(isAudio(name), true, name);
  }
  for (const name of ["piece.ly", "piece.mid", "piece.musicxml", "piece.mxl", "photo.png", "", null, undefined]) {
    assert.equal(isAudio(name), false, String(name));
  }
});

test("resampleMono downmixes stereo, resamples to 22,050 Hz, normalises and rejects silence", () => {
  const sr = 44100;
  const left = new Float32Array(sr);
  const right = new Float32Array(sr);
  for (let i = 0; i < sr; i++) {
    left[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / sr);
    right[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / sr);
  }
  const out = resampleMono([left, right], sr);
  assert.equal(out.length, AUDIO_SAMPLE_RATE);
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  assert.ok(peak > 0.9 && peak <= 1.0, `peak normalised: ${peak}`);

  const silent = resampleMono(new Float32Array(2048), 44100);
  assert.equal(silent.length, 0);
});

test("audioWindows and unwrapOutput preserve frame count across overlapping windows", () => {
  const seconds = 3.5;
  const pcm = new Float32Array(Math.round(seconds * AUDIO_SAMPLE_RATE));
  pcm.fill(0.1);
  const windows = audioWindows(pcm);
  assert.ok(windows.length >= 2);
  for (const w of windows) assert.equal(w.length, AUDIO_N_SAMPLES);

  const nFrames = 172;
  const fake = windows.map((_, wi) => {
    const data = new Float32Array(nFrames * NUM_PITCHES);
    for (let f = 0; f < nFrames; f++) data[f * NUM_PITCHES + 39] = wi + 1;
    return { data, nFrames };
  });
  const stitched = unwrapOutput(fake, pcm.length);
  const expected = Math.floor((pcm.length / AUDIO_SAMPLE_RATE) * ANNOTATIONS_FPS);
  assert.equal(stitched.length, expected);
  assert.equal(stitched[0][39], 1);
  assert.equal(stitched[nFrames - 2 * HALF_OVERLAP_FRAMES][39], 2);
});

test("framesToNotes decodes polyphonic chords, splits repeated onsets and filters short glitches", () => {
  const totalFrames = 120;
  const frames = Array.from({ length: totalFrames }, () => new Float32Array(NUM_PITCHES));
  const onsets = Array.from({ length: totalFrames }, () => new Float32Array(NUM_PITCHES));

  // Chord C4 (60) + E4 (64) + G4 (67) from frame 10..40, then re-struck C4 at 55..85.
  for (const midi of [60, 64, 67]) {
    const p = midi - MIDI_OFFSET;
    onsets[10][p] = 0.9;
    for (let f = 10; f < 40; f++) frames[f][p] = 0.85;
  }
  onsets[55][60 - MIDI_OFFSET] = 0.88;
  for (let f = 55; f < 85; f++) frames[f][60 - MIDI_OFFSET] = 0.8;

  // Short 3-frame glitch on A5 (81): must be dropped (< minNoteLenFrames).
  onsets[20][81 - MIDI_OFFSET] = 0.95;
  for (let f = 20; f < 23; f++) frames[f][81 - MIDI_OFFSET] = 0.9;

  // Sustained legato note D4 (62) with no onset peak: recovered by melodiaTrick.
  for (let f = 90; f < 112; f++) frames[f][62 - MIDI_OFFSET] = 0.72;

  const notes = framesToNotes(frames, onsets);
  const keys = notes.map((n) => n.key);
  assert.deepEqual(keys.slice(0, 3), [60, 64, 67]);
  assert.ok(keys.includes(62), "legato note recovered by melodia trick");
  assert.ok(!keys.includes(81), "short glitch filtered");
  assert.equal(notes.filter((n) => n.key === 60).length, 2, "repeated C4 split into two notes");
});

test("estimateBpm recovers quarter-note tempo from regular attacks", () => {
  const make = (bpm, count = 16) =>
    Array.from({ length: count }, (_, i) => ({
      key: 60 + (i % 5),
      startSec: (i * 60) / bpm,
      endSec: ((i + 0.8) * 60) / bpm,
      velocity: 90,
    }));
  const bpm120 = estimateBpm(make(120));
  assert.ok(Math.abs(bpm120 - 120) <= 2, `expected ~120, got ${bpm120}`);
  const bpm88 = estimateBpm(make(88));
  assert.ok(Math.abs(bpm88 - 88) <= 2, `expected ~88, got ${bpm88}`);
  assert.equal(estimateBpm([]), 100);
});

test("estimateKey detects major key signatures in fifths", () => {
  const fromKeys = (keys) => keys.map((key, i) => ({ key, startSec: i * 0.5, endSec: i * 0.5 + 0.45, velocity: 90 }));
  // C major: C, E, G, C, F, G, C
  assert.equal(estimateKey(fromKeys([60, 64, 67, 72, 65, 67, 60, 60])), 0);
  // G major: G, B, D, G, F#, G
  assert.equal(estimateKey(fromKeys([67, 71, 74, 67, 66, 67, 62, 67])), 1);
  // F major: F, A, C, Bb, A, G, F
  assert.equal(estimateKey(fromKeys([65, 69, 72, 70, 69, 67, 65, 65])), -1);
});

test("estimateKey signs a minor key as its relative major", () => {
  const fromKeys = (keys) => keys.map((key, i) => ({ key, startSec: i * 0.5, endSec: i * 0.5 + 0.45, velocity: 90 }));
  // B minor, its leading note sharp: two sharps, not the six F sharp major would have.
  assert.equal(estimateKey(fromKeys([59, 62, 66, 71, 64, 67, 70, 66, 59, 62, 61, 59, 66, 59])), 2);
  // G minor: two flats, as B flat major.
  assert.equal(estimateKey(fromKeys([55, 58, 62, 67, 63, 60, 66, 62, 55, 58, 57, 55, 62, 55])), -2);
});

test("a window's notes are timed as they sound, however long the recording", () => {
  // Every 43,844-sample window after the first starts 36,164 samples later, and keeps 142 frames.
  const kept = 172 - 2 * HALF_OVERLAP_FRAMES;
  for (const w of [0, 1, 10, 182]) {
    const real = (w * 36164) / AUDIO_SAMPLE_RATE;
    assert.ok(Math.abs(frameSeconds(w * kept) - real) < 0.002, `window ${w}: ${frameSeconds(w * kept)} s, really ${real}`);
  }
  // Uncorrected, five minutes in, a note would be written a second and a half late.
  assert.ok((182 * kept) / ANNOTATIONS_FPS - frameSeconds(182 * kept) > 1.5);

  const frames = Array.from({ length: 1500 }, () => new Float32Array(NUM_PITCHES));
  const onsets = Array.from({ length: 1500 }, () => new Float32Array(NUM_PITCHES));
  onsets[1420][39] = 0.9;
  for (let f = 1420; f < 1450; f++) frames[f][39] = 0.9;
  const [note] = framesToNotes(frames, onsets);
  assert.equal(note.startSec, frameSeconds(1420));
});

test("every grid the import dialog offers is one the score can be fitted to", async () => {
  const { RECORDING_GRIDS } = await import("../../public/eui-score/score-model.js");
  const page = await readFile(new URL("app/views/shared/_studio.html.slv", root), "utf8");
  const form = page.slice(page.indexOf("<form data-audio-import-form>"));
  const select = form.slice(form.indexOf('<select name="grid">'), form.indexOf("</select>", form.indexOf('<select name="grid">')));
  const grids = [...select.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(grids, ["auto", "eighth", "sixteenth", "eighth-triplet"]);
  for (const grid of grids.slice(1)) assert.ok(RECORDING_GRIDS[grid], `${grid} is a grid`);

  const thirds = Array.from({ length: 12 }, (_, i) => ({ key: 60 + (i % 5), startSec: i / 6, endSec: (i + 1) / 6, velocity: 90 }));
  const { source } = notesToScore(thirds, { bpm: 120, layout: "single", grid: "eighth-triplet" });
  assert.match(source, /\\tuplet 3\/2/);
  assert.equal(engine.check(source), "");
});

test("splitPianoHands keeps compact chords intact and splits wide piano textures", () => {
  const wide = [
    { key: 48, startSec: 0, endSec: 0.5 },
    { key: 55, startSec: 0, endSec: 0.5 },
    { key: 64, startSec: 0, endSec: 0.5 },
    { key: 72, startSec: 0, endSec: 0.5 },
  ];
  const { right, left } = splitPianoHands(wide, 60);
  assert.deepEqual(left.map((n) => n.key), [48, 55]);
  assert.deepEqual(right.map((n) => n.key), [64, 72]);

  // Compact triad B3-D4-G4 (span 8 semitones, centre 63 >= 60): stays together in right hand.
  const compact = [
    { key: 59, startSec: 0, endSec: 0.5 },
    { key: 62, startSec: 0, endSec: 0.5 },
    { key: 67, startSec: 0, endSec: 0.5 },
  ];
  const splitCompact = splitPianoHands(compact, 60);
  assert.equal(splitCompact.left.length, 0);
  assert.deepEqual(splitCompact.right.map((n) => n.key), [59, 62, 67]);
});

test("notesToScore builds valid LilyPond that eui-score engraves cleanly", () => {
  assert.throws(() => notesToScore([]), /No notes/);

  // Wide piano texture: automatically produces a two-staff piano brace.
  const pianoNotes = [
    { key: 48, startSec: 0.0, endSec: 0.5, velocity: 85 },
    { key: 60, startSec: 0.0, endSec: 0.5, velocity: 90 },
    { key: 64, startSec: 0.0, endSec: 0.5, velocity: 90 },
    { key: 67, startSec: 0.0, endSec: 0.5, velocity: 90 },
    { key: 43, startSec: 0.5, endSec: 1.0, velocity: 85 },
    { key: 59, startSec: 0.5, endSec: 1.0, velocity: 88 },
    { key: 62, startSec: 0.5, endSec: 1.0, velocity: 88 },
    { key: 67, startSec: 0.5, endSec: 1.0, velocity: 88 },
  ];
  const piano = notesToScore(pianoNotes, { title: "Piano Sketch", bpm: 120, layout: "auto" });
  assert.equal(piano.score.staves.length, 2);
  assert.equal(piano.score.groups[0].kind, "brace");
  assert.equal(engine.check(piano.source), "", `eui-score accepts piano source:\n${piano.source}`);

  // Single-staff melody mode.
  const melody = notesToScore(
    [
      { key: 64, startSec: 0.0, endSec: 0.5, velocity: 80 },
      { key: 67, startSec: 0.5, endSec: 1.0, velocity: 85 },
      { key: 72, startSec: 1.0, endSec: 2.0, velocity: 90 },
    ],
    { title: "Melody", bpm: 120, layout: "single" },
  );
  assert.equal(melody.score.staves.length, 1);
  assert.equal(engine.check(melody.source), "", `eui-score accepts melody source:\n${melody.source}`);
});

test("end-to-end Basic Pitch ONNX transcribes a synthesised polyphonic chord into engravable LilyPond", async (t) => {
  const modelDir = new URL("public/models/basic-pitch/", root);
  const modelPath = new URL("nmp.onnx", modelDir);
  const ortPath = new URL("ort.wasm.min.mjs", modelDir);
  if (!existsSync(modelPath) || !existsSync(ortPath)) {
    t.skip("Basic Pitch assets not fetched (run deploy/basic-pitch.sh)");
    return;
  }

  const ort = await import(ortPath.href);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = pathToFileURL(modelDir.pathname).href;
  const session = await ort.InferenceSession.create(new Uint8Array(await readFile(modelPath)), {
    executionProviders: ["wasm"],
  });

  // Synthesise a 2.5 s 44.1 kHz C major triad (C4, E4, G4) with harmonics.
  const sr = 44100;
  const pcm = new Float32Array(Math.round(2.5 * sr));
  const freqs = [261.63, 329.63, 392.0];
  for (let i = Math.round(0.2 * sr); i < Math.round(1.6 * sr); i++) {
    const sec = i / sr;
    const rel = i - Math.round(0.2 * sr);
    const env = Math.min(1, rel / 440) * Math.exp(-rel / 36000);
    let sample = 0;
    for (const f of freqs) sample += Math.sin(2 * Math.PI * f * sec) + 0.35 * Math.sin(4 * Math.PI * f * sec);
    pcm[i] = (sample / (freqs.length * 1.4)) * env;
  }

  const stages = [];
  const result = await transcribePcm(pcm, sr, {
    title: "Synth Chord",
    bpm: 120,
    layout: "single",
    runtime: { ort, session },
    onProgress: (_, stage) => stages.push(stage),
  });

  assert.ok(result.noteCount >= 3, `expected at least 3 chord notes, got ${result.noteCount}`);
  assert.ok(stages.includes("transcribing") && stages.includes("done"));
  assert.equal(engine.check(result.source), "", `Basic Pitch output engraves cleanly:\n${result.source}`);
  // Must contain C, E and G pitch letters in the generated LilyPond.
  assert.match(result.source, /\bc['’]*/);
  assert.match(result.source, /\be['’]*/);
  assert.match(result.source, /\bg['’]*/);
});
