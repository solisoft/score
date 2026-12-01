// Rules the server (Soli) and the editor (JS) both hold, held together here
// (#1099): a change on one side that the other does not follow fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const M = await import("../../public/eui-score/score-model.js");

const root = new URL("../../", import.meta.url);

test("parity: a title names its files as the server names them (tests/fixtures/file_names.json)", () => {
  const cases = JSON.parse(readFileSync(new URL("tests/fixtures/file_names.json", root), "utf8"));
  for (const [title, name] of cases) assert.equal(M.fileNameOf(title), name, JSON.stringify(title));
});

test("parity: the sounds written apart from how they sound are Score.transposing?'s (app/models/score.sl)", () => {
  const sl = readFileSync(new URL("app/models/score.sl", root), "utf8");
  const block = /const SCORE_TRANSPOSING_SOUNDS = \[([^\]]*)\]/.exec(sl);
  assert.ok(block, "SCORE_TRANSPOSING_SOUNDS in app/models/score.sl");
  const server = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  const editor = M.PROGRAMS.filter((sound) => M.transpositionOf({ instrument: sound, name: "" }) !== null).sort();
  assert.deepEqual(editor, server);
});

test("parity: a source's paper is named as the read page names it (tests/fixtures/paper_labels.json)", () => {
  const cases = JSON.parse(readFileSync(new URL("tests/fixtures/paper_labels.json", root), "utf8"));
  for (const [source, label] of cases) assert.equal(M.paperLabel(source), label, source);
});

test("parity: a header's fields are read as the server reads them (tests/fixtures/header_fields.json, #468)", async () => {
  const { headerField } = await import("../../public/eui-score/header-fields.js");
  const cases = JSON.parse(readFileSync(new URL("tests/fixtures/header_fields.json", root), "utf8"));
  for (const [why, source, field, value] of cases) assert.equal(headerField(source, field), value, why);
});
