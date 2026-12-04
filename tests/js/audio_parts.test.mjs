// Who plays which note (public/eui-score/audio-parts.js): struck or held,
// voices that keep to their place, the parts a person names.
//
//   node --test tests/js/audio_parts.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const P = await import("../../public/eui-score/audio-parts.js");
const { notesToScore, splitPianoHands } = await import("../../public/eui-score/audio-import.js");
const root = new URL("../../", import.meta.url);
const engine = await import("../../public/eui-score/eui_score_web.js");
await engine.default({ module_or_path: await readFile(new URL("public/eui-score/eui_score_web_bg.wasm", root)) });

const RATE = 22050;
// Four voices, four chords, the inner ones moving.
const M = await import("../../public/eui-score/score-model.js");
const textOf = (score) => M.toLilyPond(score).source;
/** The score read back from its text. */
const parse = (src) => ({ ...JSON.parse(engine.score_json(src)), spans: JSON.parse(engine.source_spans(src)) });
const reread = (score) => M.fromParsed(parse(textOf(score)), textOf(score), { parse }).score;
const CHORALE = [[72, 67, 60, 48], [74, 67, 59, 43], [76, 69, 60, 45], [74, 65, 59, 43], [72, 64, 60, 48], [77, 69, 60, 41], [76, 67, 60, 43], [72, 67, 64, 48]];
const choir = () => CHORALE.flatMap((chord, b) => chord.map((key, voice) => ({ key, voice, startSec: b * 0.6, endSec: b * 0.6 + 0.58, velocity: 80, struck: 0.1, long: true })));

test("a struck note and a held one are told apart by how they sound", () => {
  const pcm = new Float32Array(3 * RATE);
  for (let i = 0; i < RATE; i++) {
    const t = i / RATE;
    pcm[Math.round(0.2 * RATE) + i] += 0.4 * Math.min(1, t * 300) * Math.exp(-5 * t) * Math.sin(2 * Math.PI * 261.63 * t);
    pcm[Math.round(1.5 * RATE) + i] += 0.4 * Math.min(1, t * 5) * Math.sin(2 * Math.PI * 440 * t);
  }
  const [hammer, bow] = P.soundsOf([{ key: 60, startSec: 0.2, endSec: 1.1, velocity: 90 }, { key: 69, startSec: 1.5, endSec: 2.4, velocity: 90 }], pcm);
  assert.ok(hammer.struck > 0.8, `struck ${hammer.struck}`);
  assert.ok(bow.struck < 0.3, `held ${bow.struck}`);
});

test("four voices go on each where it was, the highest first", () => {
  const voices = P.splitVoices(choir(), 4);
  voices.forEach((voice, v) => {
    assert.equal(voice.length, 8);
    assert.deepEqual(voice.map((n) => n.key), CHORALE.map((c) => c[v]));
  });
});

test("a faint note too many moves no voice: it goes with its neighbour, and is left out of a choir's parts", () => {
  const odd = [0, 2, 4, 6].map((b) => ({ key: CHORALE[b][1] + 19, startSec: b * 0.6, endSec: b * 0.6 + 0.3, velocity: 50 }));
  const voices = P.splitVoices([...choir(), ...odd], 4);
  voices.forEach((voice, v) => assert.deepEqual(voice.filter((n) => n.velocity === 80).map((n) => n.key), CHORALE.map((c) => c[v])));
  assert.equal(voices.flat().length, 36, "none lost");
  const { parts } = P.partsOf([...choir(), ...odd], [], "satb", splitPianoHands);
  assert.equal(parts.flatMap((p) => p.notes).length, 32);
  // As loud as the others, it is a note.
  const loud = odd.map((n) => ({ ...n, velocity: 82 }));
  assert.equal(P.partsOf([...choir(), ...loud], [], "satb", splitPianoHands).parts.flatMap((p) => p.notes).length, 36);
});

test("a faint note begun alone stays, and a missed one leaves the other voices where they are", () => {
  const some = choir().filter((n) => !(n.voice === 1 && [2, 5].includes(Math.round(n.startSec / 0.6))));
  some.push({ key: 69, startSec: 5.4, endSec: 5.9, velocity: 40 });
  const { parts } = P.partsOf(some, [], "satb", splitPianoHands);
  assert.equal(parts.flatMap((p) => p.notes).length, 31);
  for (const v of [0, 2, 3]) assert.deepEqual(parts[v].notes.filter((n) => n.velocity === 80).map((n) => n.key), CHORALE.map((c) => c[v]));
});

test("a tune is kept alone: what is set aside goes under it", () => {
  const odd = CHORALE.map((c, b) => ({ key: c[0] + 7, startSec: b * 0.6, endSec: b * 0.6 + 0.3, velocity: 50 }));
  const all = [...choir(), ...odd];
  const [tune] = P.splitVoices(all, 4, null, { tune: true });
  assert.equal(new Set(tune.map((n) => n.startSec)).size, tune.length, "one at a time");
  assert.deepEqual(tune.map((n) => n.key), CHORALE.map((c) => c[0]));
  assert.equal(P.splitVoices(all, 4, null, { tune: true }).flat().length, all.length);
});

test("thick and long music is shared in good time", () => {
  const many = Array.from({ length: 2400 }, (_, i) => ({ key: 40 + ((i * 37) % 45), startSec: Math.floor(i / 8) * 0.12, endSec: Math.floor(i / 8) * 0.12 + 0.3, velocity: 60 + ((i * 13) % 50) }));
  const began = performance.now();
  assert.equal(P.splitVoices(many, 5).flat().length, 2400);
  assert.ok(performance.now() - began < 8000);
});

test("every note goes to one voice, none lost, with more notes than voices too", () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const all = P.splitVoices(choir(), n).flat();
    assert.equal(all.length, 32);
    assert.equal(new Set(all).size, 32);
  }
  assert.deepEqual(P.splitVoices([], 3), [[], [], []]);
});

test("the layout chosen when nobody says: a band by its drums, else a piano or one staff, never made-up parts", () => {
  // Held or struck, however many sound: a formation is never guessed.
  for (const struck of [0.1, 0.5, 0.98]) assert.equal(P.chooseLayout(choir().map((n) => ({ ...n, struck }))).kind, "piano");
  assert.equal(P.chooseLayout(choir(), [{ key: 36, startSec: 0 }]).kind, "band");
  assert.equal(P.chooseLayout(choir().filter((n) => n.voice === 0)).kind, "single");
  // Chords on one side of the split are one staff, as they were before.
  assert.equal(P.chooseLayout(choir().filter((n) => n.voice < 2)).kind, "single");
  assert.equal(P.chooseLayout(choir(), [], 30).kind, "single");
  assert.equal(P.chooseLayout([]).kind, "single");
  const { score } = notesToScore(choir(), { bpm: 100, time: [4, 4] });
  assert.equal(score.staves.length, 2);
});

test("a formation named is written with its staves, and engraved", () => {
  for (const [layout, staves] of [["satb", 4], ["quartet", 4], ["voices-3", 3], ["piano", 2], ["melody-piano", 3], ["single", 1]]) {
    const { score, source } = notesToScore(choir(), { layout, bpm: 100, time: [4, 4] });
    assert.equal(score.staves.length, staves, layout);
    assert.equal(engine.check(source), "", `${layout}: ${source}`);
  }
  const { score } = notesToScore(choir(), { layout: "satb", bpm: 100, time: [4, 4] });
  assert.deepEqual(score.staves.map((s) => s.name), ["Soprano", "Alto", "Tenor", "Bass"]);
  // Sung parts are played by a trumpet, under their own names.
  assert.deepEqual(score.staves.map((s) => s.instrument), ["trumpet", "trumpet", "trumpet", "trumpet"]);
  const voice = (layout, hits = []) => notesToScore(choir(), { layout, hits, bpm: 100, time: [4, 4] }).score.staves[0];
  for (const staff of [voice("melody-piano"), voice("band", [{ key: 36, startSec: 0, velocity: 90 }])]) {
    assert.deepEqual([staff.name, staff.instrument], ["Voice", "trumpet"]);
  }
  // A trumpet in B♭ it is not: written as it sounds, after a save too, and in a voice's range.
  assert.match(textOf(score), /\\transposition c'/);
  for (const st of [score, reread(score)]) {
    for (const staff of st.staves) assert.equal(M.transpositionOf(staff), null, staff.name);
    assert.deepEqual(st.staves.map((_, s) => M.INSTRUMENTS[M.instrumentOf(st, s)].name), ["Soprano", "Alto", "Tenor", "Bass"]);
  }
  assert.equal(M.transpositionOf({ instrument: "trumpet", name: "Trumpet", events: [] }), "d", "a real trumpet still is in B♭");
});

test("a band has its drums on a percussion staff, no note lost to it; no drums, no such staff", () => {
  const hits = Array.from({ length: 16 }, (_, k) => ({ key: k % 2 ? 38 : 36, startSec: k * 0.3, velocity: 100 }));
  const { score, source } = notesToScore(choir(), { hits, bpm: 100, time: [4, 4] });
  const drums = score.staves.filter((s) => s.drums);
  assert.equal(drums.length, 1);
  assert.match(source, /\\drummode/);
  assert.equal(engine.check(source), "");
  assert.ok(score.staves.some((s) => /bass/i.test(s.name)), "a bass staff");
  assert.equal(notesToScore(choir(), { bpm: 100 }).score.staves.filter((s) => s.drums).length, 0);
  // Drums alone are a score too.
  const alone = notesToScore([], { hits, bpm: 100, time: [4, 4] });
  assert.equal(engine.check(alone.source), "");
  assert.ok(alone.score.staves.some((s) => s.drums));
});

test("a band's low notes over its bass go to the guitar, but for a kick's own thump", () => {
  const note = (key, startSec, length = 0.5) => ({ key, startSec, endSec: startSec + length, velocity: 80, struck: 0.9, long: true });
  const notes = [note(33, 0), note(45, 0.02), note(40, 1, 0.1), note(36, 1), note(64, 0), note(71, 1)];
  const { parts } = P.partsOf(notes, [{ key: 36, startSec: 1, velocity: 90 }], "band", (some) => splitPianoHands(some, 60));
  const [guitar, bass] = ["Guitar", "Bass guitar"].map((name) => parts.find((p) => p.name === name).notes.map((n) => n.key));
  assert.deepEqual(bass, [33, 36]);
  assert.ok(guitar.includes(45), "the power chord's fifth");
  assert.ok(!guitar.includes(40), "the thump");
});

test("a first beat in three keeps the trumpet at concert pitch, and the dynamics", () => {
  const list = [];
  for (let b = 0; b < 16; b++) for (let k = 0; k < (b % 4 ? 2 : 3); k++) list.push({ key: 72 + k, startSec: b * 0.6 + (k * 0.6) / (b % 4 ? 2 : 3), endSec: b * 0.6 + ((k + 0.9) * 0.6) / (b % 4 ? 2 : 3), velocity: b < 4 ? 40 : 110, struck: 0.1, long: true });
  const { score, source } = notesToScore([...list, ...list.map((n) => ({ ...n, key: n.key - 12 })), ...list.map((n) => ({ ...n, key: n.key - 17 })), ...list.map((n) => ({ ...n, key: n.key - 24 }))], { layout: "satb", bpm: 100, time: [4, 4] });
  assert.match(source, /\\tuplet 3\/2/);
  for (const staff of score.staves) assert.equal(M.transpositionOf(staff), null, staff.name);
  // The second bar's level starts on a beat in three.
  assert.ok(score.staves[0].events.some((ev) => ev.tuplet && ev.dynamic), "a dynamic on a triplet");
  assert.equal(engine.check(source), "");
});

test("a choir on two staves has two voices on each, and sounds as on four", async () => {
  const { written } = await import("./audio_bench.mjs");
  const two = notesToScore(choir(), { bpm: 100, time: [4, 4], layout: "satb-2" });
  const four = notesToScore(choir(), { bpm: 100, time: [4, 4], layout: "satb" });
  assert.equal(engine.check(two.source), "");
  assert.equal(two.kind, "satb-2");
  assert.equal(two.source.match(/\\new Staff /g).length, 2);
  assert.deepEqual(two.score.staves.map((st) => st.voice ?? 1), [1, 2, 1, 2]);
  const heard = ({ source }) => written(source).map((n) => `${n.key} ${n.beat} ${n.beats}`).sort();
  assert.equal(heard(two).length, 32);
  assert.deepEqual(heard(two), heard(four));
  // Read back, each voice is still its own.
  assert.deepEqual(reread(two.score).staves.map((st) => st.voice ?? 1), [1, 2, 1, 2]);
});

test("a choir on two staves leaves out the staff nobody sings, and keeps the silent voice of the other", async () => {
  const { written } = await import("./audio_bench.mjs");
  const low = choir().filter((n) => n.voice === 3);
  const { score, source } = notesToScore(low, { bpm: 100, time: [4, 4], layout: "satb-2" });
  assert.equal(engine.check(source), "");
  assert.deepEqual(score.staves.map((st) => st.voice ?? 1), [1, 2]);
  assert.match(source, /Tenor, Bass/);
  assert.doesNotMatch(source, /Soprano/);
  assert.equal(written(source).length, 8);
});

test("the dialog offers no layout the import does not know", async () => {
  const page = await readFile(new URL("app/views/shared/_studio.html.slv", root), "utf8");
  const form = page.slice(page.indexOf("<form data-audio-import-form>"));
  const select = form.slice(form.indexOf('<select name="layout">'), form.indexOf("</select>"));
  const layouts = [...select.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(layouts.length >= 10);
  for (const layout of layouts) {
    const { kind, parts } = P.partsOf(choir(), [], layout, (some) => splitPianoHands(some, 60));
    assert.ok(parts.length > 0, layout);
    if (layout !== "auto") assert.ok(layout.startsWith(kind), `${layout} read as ${kind}`);
  }
});

test("a voice heard on its own (#1245) is the Voice staff, whatever is played higher; the rest plays without it", () => {
  const n = (key, startSec, sung = false) => ({ key, startSec, endSec: startSec + 0.45, velocity: 80, ...(sung ? { sung } : {}) });
  // A low tune sung under a high keyboard line: the top line would take the keyboard's.
  const tune = [55, 57, 59, 60].map((key, i) => n(key, i * 0.5, true));
  const keys = [76, 79, 81, 83].map((key, i) => n(key, i * 0.5));
  const bass = [n(40, 0), n(43, 1)];
  const notes = [...tune, ...keys, ...bass];
  const kick = [{ key: 36, startSec: 0, velocity: 90 }];
  const hands = (some) => splitPianoHands(some, 60);
  for (const layout of ["band", "melody-piano"]) {
    const { parts } = P.partsOf(notes, layout === "band" ? kick : [], layout, hands);
    assert.equal(parts[0].name, "Voice", layout);
    assert.deepEqual(parts[0].notes.map((x) => x.key), [55, 57, 59, 60], `${layout}: the tune sung, not the keyboard's`);
    assert.equal(parts[0].clef, "treble_8", `${layout}: a man's tune, an octave below`);
    assert.ok(parts.slice(1).every((p) => p.notes.every((x) => !x.sung)), `${layout}: the voice nowhere else`);
    assert.ok(parts.slice(1).some((p) => p.notes.some((x) => x.key === 83)), `${layout}: the keyboard still played`);
  }
  // Nothing sung apart: the top line, in the treble, as before.
  const { parts } = P.partsOf([...keys, ...bass], kick, "band", hands);
  assert.ok(parts[0].notes.length > 0 && parts[0].notes.every((x) => x.key >= 76));
  assert.equal(parts[0].clef, "treble");
  // Auto: a voice and no drums is a melody with piano; with drums, a band.
  assert.equal(P.chooseLayout(notes, []).kind, "melody-piano");
  assert.equal(P.chooseLayout(notes, kick).kind, "band");
  assert.equal(P.chooseLayout([...keys, ...bass], []).kind === "melody-piano", false);
});

test("a voice sings one note at a time: what starts over a held note leaked into it, unless clearly louder", () => {
  const n = (key, startSec, endSec, velocity) => ({ key, startSec, endSec, velocity, sung: true });
  const sung = [
    n(71, 0, 1, 90),
    n(64, 0.1, 0.5, 92), // over the held B, not much louder: leaked
    n(72, 0.95, 1.5, 80), // after it, but for a slight overlap: sung
    n(76, 1.2, 2, 100), // over the C, clearly louder: sung, the C ends there
    n(60, 1.25, 1.4, 99), // over the E, quieter: leaked
    n(67, 1.9, 2.4, 70), // as the E ends: sung
  ];
  const line = P.oneAtATime(sung);
  assert.deepEqual(line.map((x) => x.key), [71, 72, 76, 67]);
  assert.equal(line[0], sung[0], "the very notes, not copies: the score finds them by themselves");
  assert.deepEqual(P.oneAtATime([]), []);
});
