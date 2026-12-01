// A header's title written and read (#468): never the subtitle's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { headerField, withHeaderField } from "../../public/eui-score/header-fields.js";

const scherzo = '\\header {\n  subtitle = "Scherzo"\n  title = "Tonnerre et Éclairs"\n}\n{ c\'4 }';

test("the title after a subtitle is the title", () => {
  assert.equal(headerField(scherzo, "title"), "Tonnerre et Éclairs");
  assert.equal(headerField(scherzo, "subtitle"), "Scherzo");
  assert.equal(headerField('\\header { subtitle = "Scherzo" }', "title"), null);
  assert.equal(headerField("", "title"), null);
  assert.equal(headerField(undefined, "title"), null);
});

test("a new title goes in place of the title, the subtitle kept", () => {
  assert.equal(withHeaderField(scherzo, "title", "Orage"), scherzo.replace("Tonnerre et Éclairs", "Orage"));
  assert.equal(withHeaderField('\\header{title="A"}', "title", 'B "q" \\'), '\\header{title="B q "}');
});

test("no title: first in the header, or a header of its own; a commented header is none", () => {
  assert.equal(withHeaderField('\\header { subtitle = "S" }\n{ c }', "title", "T"), '\\header { title = "T" subtitle = "S" }\n{ c }');
  assert.equal(withHeaderField("{ c }", "title", "T"), '\\header { title = "T" }\n{ c }');
  assert.equal(withHeaderField('% \\header { title = "x" }\n{ c }', "title", "T"), '\\header { title = "T" }\n% \\header { title = "x" }\n{ c }');
});

test("a long score is read at once", () => {
  const music = "c'4 d' e' f'^\"x\" % a comment\n".repeat(40000);
  const started = Date.now();
  assert.equal(headerField(`\\header { subtitle = "S" title = "Long" }\n{ ${music} }`, "title"), "Long");
  assert.equal(headerField(`{ ${music} }`, "title"), null);
  assert.ok(Date.now() - started < 2000);
});
