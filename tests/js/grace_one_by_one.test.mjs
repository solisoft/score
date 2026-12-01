// Grace notes edited one at a time (#1129): a letter, an accidental, a
// value, a step, Delete, one more after it, a finger, the tie into the
// note — each on the grace note chosen, the others left as they were. And
// the editor's view gives each grace note its own place to click.
//
//   node --test tests/js/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { editor_view, score_json, source_spans } from "../../public/eui-score/eui_score_web.js";
const M = await import("../../public/eui-score/score-model.js");

await init({ module_or_path: readFileSync(new URL("../../public/eui-score/eui_score_web_bg.wasm", import.meta.url)) });

function read(src) {
  const parsed = JSON.parse(score_json(src));
  parsed.spans = JSON.parse(source_spans(src));
  const result = M.fromParsed(parsed, src);
  assert.ok(result.score, `reads: ${result.unsupported}`);
  return result.score;
}

const body = (score) => M.toLilyPond(score).source;
const SRC = String.raw`{ \grace { e'16 f' g' } c''2 d''2 }`;
const note = (score) => score.staves[0].events[0];

test("a letter changes the grace note chosen, not the others", () => {
  const score = read(SRC);
  M.graceLetter(score, 0, 0, 1, 0); // the second, f', becomes a C
  assert.deepEqual(note(score).graces.map((g) => g.pitches[0].d), [9, 7, 11]);
  assert.match(body(score), /\\grace \{ e'16 c'16 g'16 \}/);
});

test("a step, a semitone, an octave move one grace note", () => {
  const score = read(SRC);
  M.moveGrace(score, 0, 0, "step", 1, 0);
  M.moveGrace(score, 0, 0, "octave", 1, 2);
  assert.match(body(score), /\\grace \{ f'16 f'16 g''16 \}/);
});

test("an accidental and a value on one grace note", () => {
  const score = read(SRC);
  M.setGraceAlter(score, 0, 0, 2, -1);
  M.setGraceValue(score, 0, 0, 0, 32);
  assert.match(body(score), /\\grace \{ e'32 f'16 ges'16 \}/, body(score));
});

test("Delete takes one away; the last one gone, the note has none", () => {
  const score = read(SRC);
  M.removeGrace(score, 0, 0, 1);
  assert.match(body(score), /\\grace \{ e'16 g'16 \}/);
  M.removeGrace(score, 0, 0, 0);
  M.removeGrace(score, 0, 0, 0);
  assert.equal(note(score).graces.length, 0);
  assert.equal(note(score).grace, null);
  assert.doesNotMatch(body(score), /grace/);
});

test("one more right after the one chosen, a step above it", () => {
  const score = read(SRC);
  const k = M.addGraceAfter(score, 0, 0, 0);
  assert.equal(k, 1);
  assert.deepEqual(note(score).graces.map((g) => g.pitches[0].d), [9, 10, 10, 11]);
});

test("the tie into the note goes from the last grace note only, onto the same note", () => {
  const score = read(String.raw`{ \grace { g'16 c'' } c''2 d''2 }`);
  assert.throws(() => M.toggleGraceTie(score, 0, 0, 0), /only the last grace note/);
  M.toggleGraceTie(score, 0, 0, 1);
  assert.match(body(score), /c''16~ \}/, body(score));
  // Taken away, the last grace note ties no more; the one added after it is the last now.
  M.toggleGraceTie(score, 0, 0, 1);
  assert.doesNotMatch(body(score), /~ \}/);
  const other = read(String.raw`{ \grace { g'16 e'' } c''2 d''2 }`);
  assert.throws(() => M.toggleGraceTie(other, 0, 0, 1), /the same note/);
});

test("removing the tied last grace note moves the tie to the one now last", () => {
  const score = read(String.raw`{ \grace { c''16 c''~ } c''2 d''2 }`);
  M.removeGrace(score, 0, 0, 1);
  assert.equal(note(score).graces[0].tie, true);
});

test("a finger on the grace note chosen", () => {
  const score = read(SRC);
  M.setGraceFingering(score, 0, 0, "3", 0);
  assert.equal(note(score).graces[0].fingers[0].text, "3");
  assert.equal(note(score).graces[2].fingers, undefined);
});

test("refused: a grace note that is not there, and no grace note at all", () => {
  const score = read(SRC);
  assert.throws(() => M.graceLetter(score, 0, 0, 5, 0), /no such grace note/);
  assert.throws(() => M.setGraceValue(score, 0, 0, 0, 4), /an eighth, a sixteenth or a thirty-second/);
  assert.throws(() => M.removeGrace(score, 0, 1, 0), /no grace note/);
  assert.equal(body(score), body(read(SRC)), "nothing changed");
});

test("the editor's view gives each grace note a box, left of its note, in order", () => {
  const view = JSON.parse(editor_view(SRC, 900, 9, -1, -1));
  const it = view.items.find((i) => i.graces?.length);
  assert.equal(it.graces.length, 3);
  const xs = it.graces.map((g) => g.box[0]);
  assert.ok(xs[0] < xs[1] && xs[1] < xs[2], `in order: ${xs}`);
  assert.ok(xs[2] < it.heads[0].box[0], "before the note's head");
  // Each box higher as the grace note rises: e', f', g'.
  const ys = it.graces.map((g) => g.box[1]);
  assert.ok(ys[0] > ys[1] && ys[1] > ys[2], `rising: ${ys}`);
});
