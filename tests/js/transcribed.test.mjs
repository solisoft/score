// A song written down by the transcriber made a score (#1259,
// public/eui-score/transcribed.js): its MIDI read as a MIDI file is, its
// staves named in the page's language, a low voice on its octave clef, its
// chords always named (from the guitar, or the other instruments of
// harmony), and over a guitar drawn on the fretboard; notes that say no
// chord get none. The engraver must take what comes out, and the editor's
// model read all of it: the score is to be corrected in the editor.
//
//   node --test tests/js/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { check, score_json } from "../../public/eui-score/eui_score_web.js";
import * as T from "../../public/eui-score/transcribed.js";
import * as I from "../../public/eui-score/midi-import.js";
const M = await import("../../public/eui-score/score-model.js");

await init({ module_or_path: readFileSync(new URL("../../public/eui-score/eui_score_web_bg.wasm", import.meta.url)) });

// ---- Writing a MIDI file, as the transcriber does ---------------------------------

const DIVISION = 480;
const varLength = (n) => {
  const out = [n & 127];
  while ((n >>= 7)) out.unshift((n & 127) | 128);
  return out;
};
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const text = (s) => [...s].map((c) => c.charCodeAt(0));
function track(events) {
  const body = [];
  let now = 0;
  for (const [tick, ...data] of [...events].sort((a, b) => a[0] - b[0])) {
    body.push(...varLength(tick - now), ...data);
    now = tick;
  }
  body.push(0, 0xff, 0x2f, 0);
  return [...text("MTrk"), ...u32(body.length), ...body];
}
const file = (tracks) => new Uint8Array([...text("MThd"), ...u32(6), 0, 1, 0, tracks.length, DIVISION >> 8, DIVISION & 255, ...tracks.flat()]);
const name = (s) => [0xff, 0x03, s.length, ...text(s)];
/** Keys sounding together from `at` for `quarters`, on `channel`. */
const chord = (channel, keys, at, quarters) =>
  keys.flatMap((key) => [
    [at * DIVISION, 0x90 | channel, key, 90],
    [(at + quarters) * DIVISION - 1, 0x80 | channel, key, 0],
  ]);
const conductor = track([[0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20], [0, 0xff, 0x58, 4, 4, 2, 24, 8]]);

/** A song: a guitar strumming C, then A minor, then G7, then F; a bass; a low voice. */
function song({ guitar = "acoustic guitar", voiceKeys = [50, 52, 53, 55] } = {}) {
  const strums = [
    [48, 52, 55, 60, 64],
    [45, 52, 57, 60, 64],
    [43, 47, 50, 53, 55, 59],
    [41, 48, 53, 57, 60],
  ];
  const guitarTrack = track([[0, ...name(guitar)], [0, 0xc0, 25], ...strums.flatMap((keys, bar) => [0, 1, 2, 3].flatMap((beat) => chord(0, keys, bar * 4 + beat, 1)))]);
  const bass = track([[0, ...name("electric bass")], [0, 0xc1, 33], ...[36, 33, 31, 29].flatMap((key, bar) => chord(1, [key], bar * 4, 4))]);
  const voice = track([[0, ...name("voice")], [0, 0xc2, 52], ...voiceKeys.flatMap((key, bar) => chord(2, [key], bar * 4, 2))]);
  return file([conductor, guitarTrack, bass, voice]);
}

/** The source engraved, and read whole by the editor's model (nothing it would only keep as text). */
function editable(source) {
  assert.equal(check(source), "", source);
  const read = M.fromParsed(JSON.parse(score_json(source)));
  assert.ok(read.score, `the editor reads it (${(read.unsupported ?? []).join(", ")})\n${source}`);
  return read.score;
}

// ---- The chords -----------------------------------------------------------------------

test("transcribed: chords told from the pitch classes that sound, the bass naming the root", () => {
  const weights = (pcs) => Array.from({ length: 12 }, (_, pc) => (pcs.includes(pc) ? 1 : 0));
  assert.deepEqual(T.chordOf(weights([0, 4, 7])), { root: 0, quality: "" });
  assert.deepEqual(T.chordOf(weights([9, 0, 4])), { root: 9, quality: "m" });
  assert.deepEqual(T.chordOf(weights([7, 11, 2, 5]), 7), { root: 7, quality: "7" });
  // The same notes, two chords: the bass tells which.
  assert.deepEqual(T.chordOf(weights([2, 7, 9]), 7), { root: 7, quality: "sus2" });
  assert.deepEqual(T.chordOf(weights([2, 7, 9]), 2), { root: 2, quality: "sus4" });
  assert.equal(T.chordOf(weights([])), null, "nothing sounds: no chord");
  assert.equal(T.chordOf(weights([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])), null, "a cluster: no chord said");
});

test("transcribed: a guitar's shapes, open where one is played, else a barre on the E or the A string", () => {
  assert.equal(T.shapeOf({ root: 0, quality: "" }), "x;3;2;o;1;o;");
  assert.equal(T.shapeOf({ root: 9, quality: "m" }), "x;o;2;2;1;o;");
  assert.equal(T.shapeOf({ root: 5, quality: "" }), "1;3;3;2;1;1;|6-1-1", "F: E's shape, a barre at 1");
  assert.equal(T.shapeOf({ root: 10, quality: "" }), "x;1;3;3;3;1;|5-1-1", "Bb: A's shape, lower than E's");
  assert.equal(T.shapeOf({ root: 11, quality: "dim" }), "x;2;3;4;3;x;|5-2-2");
  assert.equal(T.shapeOf({ root: 6, quality: "m" }), "2;4;4;2;2;2;|6-1-2");
  assert.equal(T.shapeOf(null), null);
  // Every chord told apart has a shape on every root, which the editor takes.
  for (const quality of ["", "m", "7", "m7", "maj7", "sus4", "sus2", "dim"]) {
    for (let root = 0; root < 12; root++) {
      const shape = T.shapeOf({ root, quality });
      assert.ok(shape, `${root}:${quality}`);
      assert.equal(M.fretSpec(shape.split("|")[0]) + (shape.includes("|") ? `|${shape.split("|")[1]}` : ""), shape, `${root}:${quality}`);
    }
  }
});

test("transcribed: chordMode writes chordmode, a rest where no chord is said, flats in a flat key", () => {
  const chords = [
    { chord: { root: 10, quality: "" }, ticks: DIVISION * 4 },
    { chord: null, ticks: DIVISION * 2 },
    { chord: { root: 3, quality: "m7" }, ticks: DIVISION * 2 },
  ];
  assert.equal(T.chordMode(chords, DIVISION), "ais1 r2 dis2:m7");
  assert.equal(T.chordMode(chords, DIVISION, true), "bes1 r2 ees2:m7");
});

// ---- The score ------------------------------------------------------------------------

test("transcribed: the song a score the editor reads whole, its chords named and drawn over the guitar, a low voice on treble_8", () => {
  globalThis.EUI_WORDS = undefined;
  const { source } = T.scoreOfSong(song(), { title: "Knock" });
  const score = editable(source);
  assert.match(source, /\\new ChordNames \\chordmode \{ c1 a1:m g1:7 f1 \}/);
  assert.doesNotMatch(source, /FretBoards/);
  // The chords' line right over the guitar's staff.
  assert.ok(score.staves[0].chords);
  assert.equal(score.staves[1].name, "Acoustic guitar");
  // A diagram over the guitar's first note of each chord: four, in order.
  const drawn = score.staves[1].events.filter((ev) => ev.fret).map((ev) => ev.fret);
  assert.deepEqual(drawn, ["x;3;2;o;1;o;", "x;o;2;2;1;o;", "3;2;o;o;o;1;", "1;3;3;2;1;1;|6-1-1"]);
  assert.match(source, /instrumentName = "Voice"[^\n]*\n\s*\\clef "treble_8"/);
  assert.match(source, /instrumentName = "Bass"/);
});

test("transcribed: the staves named in the page's language; a high voice keeps its treble clef", () => {
  globalThis.EUI_WORDS = { "Electric guitar": "Guitare électrique", Voice: "Voix", Bass: "Basse" };
  try {
    const { source } = T.scoreOfSong(song({ guitar: "clean electric guitar", voiceKeys: [67, 69, 71, 72] }), { title: "Knock" });
    assert.equal(check(source), "", source);
    assert.match(source, /instrumentName = "Guitare électrique"/);
    assert.match(source, /instrumentName = "Voix"[^\n]*\n\s*\\clef "?treble"? /);
    assert.match(source, /instrumentName = "Basse"/);
    assert.match(source, /\\fret-diagram/);
  } finally {
    globalThis.EUI_WORDS = undefined;
  }
});

test("transcribed: a guitar alone, its one staff named, its chords named and drawn over it", () => {
  globalThis.EUI_WORDS = undefined;
  const strums = [[48, 52, 55, 60, 64], [45, 52, 57, 60, 64]];
  const alone = file([conductor, track([[0, ...name("acoustic guitar")], [0, 0xc0, 25], ...strums.flatMap((keys, bar) => chord(0, keys, bar * 4, 4))])]);
  const { source } = T.scoreOfSong(alone, { title: "Solo" });
  const score = editable(source);
  assert.match(source, /\\new ChordNames \\chordmode \{ c1 a1:m \}/);
  const guitar = score.staves.find((staff) => staff.name === "Acoustic guitar");
  assert.ok(guitar, source);
  assert.deepEqual(guitar.events.filter((ev) => ev.fret).map((ev) => ev.fret), ["x;3;2;o;1;o;", "x;o;2;2;1;o;"]);
});

test("transcribed: no guitar, the chords still named from the piano, over the top staff, no diagram", () => {
  const piano = track([[0, ...name("acoustic piano")], ...chord(0, [48, 60, 64, 67], 0, 4), ...chord(0, [43, 59, 62, 65, 67], 4, 4)]);
  const voice = track([[0, ...name("voice")], ...chord(1, [72], 0, 8)]);
  const { source } = T.scoreOfSong(file([conductor, voice, piano]), { title: "Ballad" });
  const score = editable(source);
  assert.match(source, /\\new ChordNames \\chordmode \{ c1 g1:7 \}/);
  assert.ok(score.staves[0].chords, "the chords' line first");
  assert.doesNotMatch(source, /fret-diagram/);
  // A piano alone, on one staff: still named.
  const alone = T.scoreOfSong(file([conductor, piano]), { title: "Solo" }).source;
  editable(alone);
  assert.match(alone, /\\new ChordNames \\chordmode \{ c1 g1:7 \}/);
});

test("transcribed: a voice alone, or notes that say no chord: no chords' line", () => {
  const voiceOnly = file([conductor, track([[0, ...name("voice")], ...chord(0, [60], 0, 4)])]);
  const plain = T.scoreOfSong(voiceOnly, { title: "Alone" }).source;
  editable(plain);
  assert.doesNotMatch(plain, /ChordNames|fret-diagram/);
  const cluster = file([conductor, track([[0, ...name("acoustic guitar")], ...chord(0, [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71], 0, 4)])]);
  assert.doesNotMatch(T.scoreOfSong(cluster).source, /ChordNames|fret-diagram/);
});

// ---- The rhythm (#1266) ----------------------------------------------------------------

/** A piano playing, every beat for four bars, a note at each of `phases` (parts of the beat), each start off by up to `stray` of a beat. */
function played(phases, stray = 0) {
  const events = [[0, ...name("acoustic piano")], [0, 0xc0, 0]];
  const offs = [0.6, -1, 0.2, 1, -0.4, -0.8, 0.9, -0.1];
  let n = 0;
  for (let beat = 0; beat < 16; beat++) {
    phases.forEach((p, k) => {
      const t0 = Math.max(0, Math.round((beat + p + offs[n++ % offs.length] * stray) * DIVISION));
      const t1 = Math.round((beat + (phases[k + 1] ?? 1)) * DIVISION) - 10;
      events.push([t0, 0x90, 60 + k, 90], [Math.max(t0 + 5, t1), 0x80, 60 + k, 0]);
    });
  }
  return file([conductor, track(events)]);
}

const feelOf = (bytes) => T.feelOfSong(I.parseMidi(bytes));

test("transcribed: straight eighths played a little loose stay straight, the looseness kept as humanize", () => {
  const exact = feelOf(played([0, 0.5]));
  assert.deepEqual({ ...exact, warp: null }, { grid: "sixteenth", swing: null, warp: null, humanize: null });
  const loose = T.scoreOfSong(played([0, 0.5], 0.04), { title: "Loose" });
  assert.equal(loose.feel.grid, "sixteenth");
  assert.equal(loose.feel.swing, null);
  // 0.04 of a beat at 120 is 20 ms at most: on average some 12 ms off.
  assert.ok(loose.feel.humanize.time >= 6 && loose.feel.humanize.time <= 25, JSON.stringify(loose.feel));
  assert.match(loose.source, /c'8 cis'8 c'8 cis'8/);
  assert.equal((editable(loose.source), M.readMeta(loose.source)).humanize.time, loose.feel.humanize.time);
  // Sixteenths, and a dotted rhythm (long-short, but a three-to-one): not swing.
  assert.equal(feelOf(played([0, 0.25, 0.5, 0.75], 0.02)).swing, null);
  assert.equal(feelOf(played([0, 0.75], 0.02)).swing, null);
});

test("transcribed: swung eighths written even and played swung, at the swing heard", () => {
  const swung = T.scoreOfSong(played([0, 0.66], 0.03), { title: "Swung" });
  assert.equal(swung.feel.grid, "sixteenth");
  assert.equal(swung.feel.swing.unit, 8);
  assert.ok(Math.abs(swung.feel.swing.amount - 66) <= 2, JSON.stringify(swung.feel));
  // Even eighths on the page, not a dotted eighth and a sixteenth.
  assert.match(swung.source, /c'8 cis'8 c'8 cis'8/);
  assert.doesNotMatch(swung.source, /c'8\. cis'16/);
  assert.deepEqual((editable(swung.source), M.readMeta(swung.source)).swing, swung.feel.swing);
  // A lighter swing is heard too.
  const light = feelOf(played([0, 0.6], 0.02)).swing.amount;
  assert.ok(light >= 58 && light <= 62, String(light));
});

test("transcribed: triplets written as triplets, also from a file already fitted to them", () => {
  for (const stray of [0, 0.03]) {
    const read = T.scoreOfSong(played([0, 1 / 3, 2 / 3], stray), { title: "Three" });
    assert.equal(read.feel.grid, "eighth-triplet");
    assert.equal(read.feel.swing, null);
    assert.match(read.source, /\\tuplet 3\/2 \{ c'8 cis'8 d'8 \}/);
    editable(read.source);
  }
});

test("transcribed: too few notes say no feel: straight, nothing added", () => {
  const few = file([conductor, track([[0, ...name("acoustic piano")], [0, 0xc0, 0], ...chord(0, [60], 0, 1), ...chord(0, [62], 1.66, 1)])]);
  const read = T.scoreOfSong(few, { title: "Few" });
  assert.deepEqual(read.feel, { grid: "sixteenth", swing: null, humanize: null });
  assert.doesNotMatch(read.source, /eui-score \{/);
});
