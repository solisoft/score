// The side of the ties (#1128): over, under or as the voice wants, from the
// selected notes on — written \tieUp / \tieDown / \tieNeutral as LilyPond
// writes them, kept through a reading, the notes after keeping the side
// they had. Träumerei's first bar is the case: the upper voice's low F tied
// over, the lower voice's C–A chord under, until the chord's ties are
// turned over.
//
//   node --test tests/js/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { score_json, source_spans, svg } from "../../public/eui-score/eui_score_web.js";
const M = await import("../../public/eui-score/score-model.js");

await init({ module_or_path: readFileSync(new URL("../../public/eui-score/eui_score_web_bg.wasm", import.meta.url)) });

/** A source as the editor reads it: with where each note is written, so what it keeps as written stays. */
function read(src) {
  const parsed = JSON.parse(score_json(src));
  parsed.spans = JSON.parse(source_spans(src));
  const result = M.fromParsed(parsed, src);
  assert.ok(result.score, `reads: ${result.unsupported}`);
  return result.score;
}

const body = (score) => M.toLilyPond(score).source.replace(/\\bar "\|\."/, "").trim();
const lane = (src) => read(src);

test("ties turned under from a note: \\tieDown before it, the side it had back after it", () => {
  const score = lane(String.raw`\new Staff { c'2~ c'2 d'2~ d'2 e'2~ e'2 }`);
  M.setTie(score, 0, 2, 3, -1);
  const out = body(score);
  assert.match(out, /c'2~ c'2 \| \\tieDown d'2~ d'2 \| \\tieNeutral e'2~ e'2/, out);
  assert.equal(M.tieAt(score, 0, 2), -1);
  assert.equal(M.tieAt(score, 0, 4), 0);
  // Read back, it says the same.
  assert.equal(body(read(M.toLilyPond(score).source)), out);
});

test("turned again, the command is replaced, not added to; back to the voice's side, nothing is written", () => {
  const score = lane(String.raw`\new Staff { c'2~ c'2 d'2~ d'2 }`);
  M.setTie(score, 0, 2, 3, 1);
  assert.match(body(score), /\\tieUp d'2~ d'2/);
  M.setTie(score, 0, 2, 3, -1);
  assert.doesNotMatch(body(score), /tieUp/);
  assert.match(body(score), /\\tieDown d'2~ d'2/);
  M.setTie(score, 0, 2, 3, 0);
  assert.doesNotMatch(body(score), /\\tie(Up|Down|Neutral)/, body(score));
});

test("a side already in force from before is not written again", () => {
  const score = lane(String.raw`\new Staff { \tieDown c'2~ c'2 d'2~ d'2 }`);
  M.setTie(score, 0, 2, 3, -1);
  assert.equal((body(score).match(/\\tieDown/g) ?? []).length, 1, body(score));
});

test("the other commands before a note stay where they are", () => {
  const score = lane(String.raw`\new Staff { \slurUp c'2~ c'2 }`);
  M.setTie(score, 0, 0, 1, 1);
  const out = body(score);
  assert.match(out, /\\slurUp/);
  assert.match(out, /\\tieUp/);
});

test("refused: a side that is not over, under or the voice's", () => {
  const score = lane(String.raw`\new Staff { c'2~ c'2 }`);
  assert.throws(() => M.setTie(score, 0, 0, 1, 2), /over, under, or as the voice wants/);
  assert.doesNotMatch(body(score), /\\tie(Up|Down)/, "nothing written");
});

test("Träumerei's first bar: the chord's ties turned over arch the way the low F's does", () => {
  const src = String.raw`\new Staff << \clef bass \time 4/4
    \new Voice { \voiceOne f,1~ | f,4 d'2 c'8 bes }
    \new Voice { \voiceTwo f,4 <c a>2.~ | <c a>4 f2. } >>`;
  const score = read(src);
  const chordLane = score.staves.findIndex((st) => st.events.some((ev) => ev.pitches?.length === 2));
  const chord = score.staves[chordLane].events.findIndex((ev) => ev.pitches?.length === 2 && ev.tie);
  M.setTie(score, chordLane, chord, chord, 1);
  const written = M.toLilyPond(score).source;
  assert.match(written, /\\tieUp <c a>2\.~/, written);
  // The engraver reads the side it is given.
  const drawn = svg(written, 900, 12, "{}");
  assert.ok(drawn.includes("<svg"), "engraved");
});

test("turned under then back to the voice's side, no command is left anywhere", () => {
  const score = lane(String.raw`\new Staff { c'2 d'2~ | d'2 e'2 }`);
  M.setTie(score, 0, 1, 1, -1);
  assert.match(body(score), /\\tieDown d'2~/);
  M.setTie(score, 0, 1, 1, 0);
  assert.doesNotMatch(body(score), /\\tie(Up|Down|Neutral)/, body(score));
});
