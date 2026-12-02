// An audio import's settings changed without listening again
// (public/eui-score/audio-settings.js and audio-import.js scoreOf, #1213).
//
//   node --test tests/js/audio_settings.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const A = await import("../../public/eui-score/audio-settings.js");
const { scoreOf } = await import("../../public/eui-score/audio-import.js");
const root = new URL("../../", import.meta.url);
const engine = await import("../../public/eui-score/eui_score_web.js");
await engine.default({ module_or_path: await readFile(new URL("public/eui-score/eui_score_web_bg.wasm", root)) });

const CHORDS = [[72, 67, 60, 48], [74, 67, 59, 43], [76, 69, 60, 45], [74, 65, 59, 43]];
const analysis = (kit = false) => ({
  notes: Array.from({ length: 16 }, (_, b) => CHORDS[b % 4].map((key) => ({ key, startSec: b * 0.5, endSec: b * 0.5 + 0.45, velocity: 80, struck: 0.9, long: true }))).flat(),
  hits: Array.from({ length: 16 }, (_, b) => ({ key: b % 2 ? 38 : 36, startSec: b * 0.5, velocity: 100 })),
  kit,
  warnings: [],
});
const entry = (more = {}) => ({ file: "a.mp3", title: "a", analysis: analysis(), choices: { layout: "satb" }, found: { bpm: 120, time: [4, 4], kind: "satb" }, path: null, source: "{ c'4 }\n{ d'4 }", ...more });
function memory() {
  const held = new Map();
  return { getItem: (k) => held.get(k) ?? null, setItem: (k, v) => held.set(k, v), removeItem: (k) => held.delete(k), held };
}
const drums = (score) => score.staves.filter((s) => s.drums).length;

test("the same analysis is written again and again, the same each time", () => {
  const heard = analysis();
  const before = structuredClone(heard);
  const first = scoreOf(heard, { layout: "piano", bpm: 120, time: [4, 4] });
  scoreOf(heard, { layout: "satb", bpm: 60, time: [3, 4], drums: "force" });
  assert.deepEqual(heard, before, "nothing written in it");
  assert.equal(scoreOf(heard, { layout: "piano", bpm: 120, time: [4, 4] }).source, first.source);
});

test("what was heard, kept and found again, writes the same score", () => {
  const storage = memory();
  assert.equal(A.keep(storage, entry({ path: "/playground" })), true);
  const again = A.kept(storage, { path: "/playground", source: null });
  assert.equal(scoreOf(again.analysis, { layout: "satb", bpm: 120 }).source, scoreOf(analysis(), { layout: "satb", bpm: 120 }).source);
  assert.deepEqual(again.choices, { layout: "satb" });
});

test("half and twice the tempo, another metre, other staves: each is what was asked, and engraves", () => {
  const heard = analysis();
  for (const bpm of [60, 120, 240]) {
    const { score, source } = scoreOf(heard, { bpm, time: [4, 4], layout: "piano" });
    assert.equal(score.tempo.bpm, bpm);
    assert.equal(engine.check(source), "");
  }
  // Half the tempo, half the beats: the music is written in half the length.
  const bars = (bpm) => scoreOf(heard, { bpm, time: [4, 4], layout: "piano" }).source.split("|").length;
  assert.ok(bars(60) < bars(120) && bars(120) < bars(240), `${bars(60)} ${bars(120)} ${bars(240)}`);
  assert.deepEqual(scoreOf(heard, { time: [3, 4] }).time, [3, 4]);
  assert.equal(scoreOf(heard, { layout: "voices-3" }).score.staves.length, 3);
});

test("drums: written when there is a kit, never when refused, always when asked", () => {
  assert.equal(drums(scoreOf(analysis(false)).score), 0);
  assert.equal(drums(scoreOf(analysis(true)).score), 1);
  assert.equal(drums(scoreOf(analysis(true), { drums: "none" }).score), 0);
  assert.equal(drums(scoreOf(analysis(false), { drums: "force" }).score), 1);
  // Refused, the strikes do not make a band either.
  assert.equal(scoreOf(analysis(true), { drums: "none" }).kind, "piano");
});

test("an import is only its own score's: its page, or its text where it has no page yet", () => {
  const storage = memory();
  A.keep(storage, entry({ path: "/app/scores/1" }));
  assert.equal(A.kept(storage, { path: "/app/scores/2", source: "{ c'4 }\n{ d'4 }" }), null);
  A.keep(storage, entry());
  assert.equal(A.kept(storage, { path: "/app/scores/3", source: "{ e'4 }" }), null);
  assert.equal(A.kept(storage, { path: "/app/scores/3", source: null }), null);
  // A form sends its line ends as CRLF: the text is the same.
  assert.equal(A.kept(storage, { path: "/app/scores/3", source: "{ c'4 }\r\n{ d'4 }\r\n" }).path, "/app/scores/3");
  A.forget(storage);
  assert.equal(A.kept(storage, { path: "/app/scores/3", source: "{ c'4 }\n{ d'4 }" }), null);
});

test("no storage, no room, or something else there: nothing kept, nothing thrown", () => {
  const full = { ...memory(), setItem: () => { throw new Error("QuotaExceededError"); } };
  assert.equal(A.keep(full, entry()), false);
  assert.equal(A.keep(null, entry()), false);
  assert.equal(A.kept(null, { path: "/", source: "" }), null);
  const odd = memory();
  for (const text of ["", "{", "null", "[]", '{"version":0}', '{"version":1,"analysis":{"notes":3}}']) {
    odd.setItem("eui-score:audio-import", text);
    assert.equal(A.kept(odd, { path: "/playground", source: "x" }), null, text);
  }
});

test("the dialog's fields as notesToScore takes them", () => {
  assert.deepEqual(A.optionsOf({}), { layout: "auto", key: null, time: null, bpm: 0, grid: "auto", drums: "auto" });
  assert.deepEqual(A.optionsOf({ layout: "band", key: "-3", time: "6/8", bpm: "90", grid: "eighth", drums: "none" }), { layout: "band", key: -3, time: [6, 8], bpm: 90, grid: "eighth", drums: "none" });
  assert.equal(A.optionsOf({ key: "0" }).key, 0, "C major is a key said");
  assert.equal(A.tempoTimes(141, 0.5), 71);
  assert.equal(A.tempoTimes(50, 0.5), null);
  assert.equal(A.tempoTimes(130, 2), null);
});
