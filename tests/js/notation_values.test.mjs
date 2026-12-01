// What the engraver learns with #1029: the breve, three tuplets one inside
// another, and staves whose bar lines part under \enablePolymeter. The
// editor opens such a score as engraved and keeps its text as written (it
// does not edit these yet: the page says so). Its answers come from the
// engraver branch that adds them (eui notation-1029), saved in
// fixtures/engine_1029.json, as engine_features.test.mjs does: the model
// reads them as the page will once the engraver is re-pinned.
//
//   node --test tests/js/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const M = await import("../../public/eui-score/score-model.js");

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/engine_1029.json", import.meta.url), "utf8"));

/** What the page makes of fixture `name`. */
function read(name) {
  const { src, parsed } = fixtures[name];
  return M.fromParsed(structuredClone(parsed), src, { spans: parsed.spans });
}

/** The events of staff `s` the engraver read, notes and rests. */
function timed(name, s = 0) {
  return fixtures[name].parsed.staves[s].events.filter((ev) => ev.k === "Note" || ev.k === "Rest");
}

test("each score is engraved: the engraver drew it", () => {
  for (const [name, fx] of Object.entries(fixtures)) assert.ok(fx.drawn > 3, `${name}: ${fx.drawn} glyphs`);
});

test("a breve: opened as engraved, its text kept, the editor saying what it does not edit", () => {
  for (const name of ["breve", "breveRest"]) {
    const result = read(name);
    assert.equal(result.score, undefined, `${name}: not rewritten`);
    assert.deepEqual(result.unsupported, ["breves"], name);
  }
  // Its length in the editor's ticks: two wholes.
  assert.equal(timed("breve")[0].ticks, 2 * M.WHOLE);
  assert.equal(timed("breve").find((ev) => ev.dots === 1).ticks, 3 * M.WHOLE);
});

test("three tuplets one inside another: opened as engraved, its text kept", () => {
  const result = read("threeDeep");
  assert.equal(result.score, undefined);
  assert.deepEqual(result.unsupported, ["three tuplets one inside another"]);
  // The bar is whole in the editor's ticks, a note three deep a fraction of one.
  const ev = timed("threeDeep");
  assert.equal(ev.reduce((sum, e) => sum + e.ticks, 0), M.WHOLE);
  assert.ok(!Number.isInteger(ev[0].ticks));
});

test("staves whose bar lines part: opened as engraved, its text kept", () => {
  const result = read("polymeter");
  assert.equal(result.score, undefined);
  assert.deepEqual(result.unsupported, ["staves whose bars last differently"]);
});

test("what the editor edits reads as before: the engraver's ticks come in the editor's", () => {
  // The engraver counts three times as many ticks a whole since #1029; the
  // events it hands the editor are in the editor's own (score-model WHOLE).
  const triplet = timed("triplets");
  assert.deepEqual(triplet.map((ev) => ev.ticks), [M.notated(8) * 2 / 3, M.notated(8) * 2 / 3, M.notated(8) * 2 / 3, M.notated(4), M.notated(2)]);
  for (const name of ["triplets", "twoDeep"]) {
    const result = read(name);
    assert.ok(result.score, `${name}: ${result.unsupported}`);
    const { source } = M.toLilyPond(result.score);
    assert.match(source, /\\tuplet 3\/2/, name);
  }
  const two = read("twoDeep").score.staves[0].events;
  assert.equal(two.reduce((sum, ev) => sum + M.ticksOf(ev), 0), M.WHOLE);
});
