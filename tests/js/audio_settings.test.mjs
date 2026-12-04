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
  assert.deepEqual(A.optionsOf({}), { separate: false, layout: "auto", key: null, time: null, bpm: 0, grid: "auto", drums: "auto" });
  assert.deepEqual(A.optionsOf({ layout: "band", key: "-3", time: "6/8", bpm: "90", grid: "eighth", drums: "none" }), { separate: false, layout: "band", key: -3, time: [6, 8], bpm: 90, grid: "eighth", drums: "none" });
  // The voice heard apart (#1245): a ticked box.
  assert.equal(A.optionsOf({ separate: "on" }).separate, true);
  assert.equal(A.optionsOf({ key: "0" }).key, 0, "C major is a key said");
  assert.equal(A.tempoTimes(141, 0.5), 71);
  assert.equal(A.tempoTimes(50, 0.5), null);
  assert.equal(A.tempoTimes(130, 2), null);
});

test("what was heard, told: the notes, and the strikes, unsure when they are not written, none when drums are refused", () => {
  const notesOnly = entry();
  notesOnly.analysis.hits = [];
  const text = A.heardText(notesOnly);
  assert.match(text, /^tempo found 120, metre found 4\/4\nNOTES/);
  assert.match(text, /\n0\.00 0\.45 C5 80\n/);
  assert.equal(text.split("\n").length, 2 + 64);
  assert.doesNotMatch(text, /DRUM/);
  const written = A.heardText(entry({ analysis: analysis(true) }));
  assert.match(written, /\nDRUM STRIKES[^\n]*\n0\.00 kick\n0\.50 snare/);
  assert.doesNotMatch(written, /POSSIBLE/);
  // No kit found (#1244): the strikes go all the same, for a request that names drums, said to be unsure.
  const unsure = A.heardText(entry());
  assert.match(unsure, /\nPOSSIBLE DRUM STRIKES \(start what; no drum kit was found[^\n]*\n0\.00 kick\n0\.50 snare/);
  assert.doesNotMatch(A.heardText(entry({ analysis: analysis(true), choices: { drums: "none" } })), /DRUM/);
  assert.doesNotMatch(A.heardText(entry({ choices: { drums: "none" } })), /DRUM/);
  assert.match(A.heardText(entry({ choices: { drums: "force" } })), /\nDRUM STRIKES/);
});

test("what was heard of a separated recording: the notes heard in the voice say so (#1245)", () => {
  const apart = entry();
  apart.analysis = { ...apart.analysis, separated: true, notes: [{ key: 69, startSec: 1, endSec: 1.5, velocity: 90, sung: true }, { key: 45, startSec: 1, endSec: 3, velocity: 80 }] };
  const text = A.heardText(apart);
  assert.match(text, /\nNOTES \(start end pitch confidence; "voice": heard in the voice, separated from the rest\)\n1\.00 1\.50 A4 90 voice\n1\.00 3\.00 A2 80\n/);
  assert.doesNotMatch(A.heardText(entry()), /voice/);
});

test("what was heard of a long recording: its beginning, within the assistant's limit, and said so", () => {
  const long = entry({ analysis: analysis(true) });
  const text = A.heardText(long, 900);
  assert.ok(text.length <= 900, `${text.length}`);
  assert.match(text, /\(what comes after \d+ s is left out\)$/);
  assert.match(text, /0\.00 0\.45 C5 80/);
  assert.match(text, /DRUM STRIKES/);
  assert.doesNotMatch(text, /\n7\.50 /);
});

test("the limit is the assistant's own", async () => {
  const assistant = await readFile(new URL("app/services/score_assistant.sl", root), "utf8");
  const said = Number(assistant.match(/SCORE_ASSISTANT_HEARD_LIMIT = (\d+)/)[1]);
  const many = entry();
  many.analysis.notes = Array.from({ length: 6000 }, (_, i) => ({ key: 60, startSec: i, endSec: i + 0.9, velocity: 80 }));
  assert.ok(A.heardText(many).length <= said);
});
