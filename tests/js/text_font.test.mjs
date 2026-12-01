// The words' font (#1028): File ▸ Score properties ▸ Text font sets the
// titles, the lyrics and the words over the music in TeX Gyre Schola (the
// engraver's own), Pagella or Termes — written in \paper as LilyPond 2.24
// names its roman font, read back from the text in that form or LilyPond
// 2.20's, kept through every edit, and drawn and embedded by the engraver.
//
//   node --test tests/js/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { check, pdf, score_json, svg } from "../../public/eui-score/eui_score_web.js";
const M = await import("../../public/eui-score/score-model.js");

await init({ module_or_path: readFileSync(new URL("../../public/eui-score/eui_score_web_bg.wasm", import.meta.url)) });

/** The text's score, as the editor opens it. */
function open(source) {
  const result = M.fromParsed(JSON.parse(score_json(source)), source);
  assert.ok(result.score, `reads: ${result.unsupported}`);
  return result.score;
}

/** The score's text, which the engraver must accept. */
function written(score) {
  const { source } = M.toLilyPond(score);
  assert.equal(check(source), "", source);
  return source;
}

/** A song with a title and words, to see the letters. */
function song() {
  const s = M.fromTemplate("piano", { title: "Le Ménétrier", composer: "Trad.", bars: 2 });
  s.tempo = { base: 4, bpm: 96, text: "Allegretto" };
  return s;
}

/** A drawing, its ids (numbered by the call) aside. */
const drawing = (source) => svg(source, 900, 7, "{}").replace(/\bes\d+-/g, "es-");

/** The fonts a PDF's descriptors name, without their subset tag. */
const fontNames = (doc) => [...doc.matchAll(/\/FontName \/[A-Z]{6}\+(\S+)/g)].map((m) => m[1]).sort();

test("the engraver's own font writes nothing; another is written in \\paper and read back", () => {
  const plain = song();
  const source = written(plain);
  assert.equal(plain.paper?.font ?? null, null);
  assert.doesNotMatch(source, /fonts/);
  for (const font of ["TeX Gyre Pagella", "TeX Gyre Termes"]) {
    const s = song();
    M.setTextFont(s, font);
    const text = written(s);
    assert.match(text, new RegExp(`\\\\paper \\{[^}]*property-defaults\\.fonts\\.serif = "${font}"`));
    assert.equal((text.match(/property-defaults\.fonts/g) ?? []).length, 1);
    const back = open(text);
    assert.equal(back.paper.font, font);
    // Kept through an edit: the text written again says it once.
    back.header.title = "Autre titre";
    const again = written(back);
    assert.equal((again.match(/property-defaults\.fonts\.serif = /g) ?? []).length, 1);
    assert.match(again, new RegExp(font));
  }
  // Schola chosen is the default: nothing written.
  const s = song();
  M.setTextFont(s, "TeX Gyre Pagella");
  M.setTextFont(s, "TeX Gyre Schola");
  assert.equal(s.paper.font, undefined);
  assert.doesNotMatch(written(s), /fonts/);
  M.setTextFont(s, "");
  assert.equal(s.paper.font, undefined);
});

test("a font the menu does not offer is refused, and nothing changes", () => {
  const s = song();
  M.setTextFont(s, "TeX Gyre Termes");
  assert.throws(() => M.setTextFont(s, "Comic Sans MS"), /no such font: Comic Sans MS/);
  assert.equal(s.paper.font, "TeX Gyre Termes");
  assert.deepEqual(M.TEXT_FONTS, ["TeX Gyre Schola", "TeX Gyre Pagella", "TeX Gyre Termes"]);
});

test("LilyPond 2.20's way is read, and written back in 2.24's, once", () => {
  const base = written(song());
  const old = base.replace(/^/, '\\paper { #(define fonts (set-global-fonts #:roman "TeX Gyre Pagella" #:factor (/ staff-height pt 20))) }\n');
  assert.equal(check(old), "");
  const s = open(old);
  assert.equal(s.paper.font, "TeX Gyre Pagella");
  const text = written(s);
  assert.match(text, /property-defaults\.fonts\.serif = "TeX Gyre Pagella"/);
  assert.doesNotMatch(text, /set-global-fonts/);
  const tree = base.replace(/^/, '\\paper { #(define fonts (make-pango-font-tree "TeX Gyre Termes" "Nimbus Sans" "Luxi Mono" (/ staff-height pt 20))) }\n');
  assert.equal(open(tree).paper.font, "TeX Gyre Termes");
  // A font tree naming no roman font is not the model's: kept as written.
  const sans = base.replace(/^/, '\\paper { #(define fonts (set-global-fonts #:sans "Nimbus Sans")) }\n');
  const kept = open(sans);
  assert.equal(kept.paper.font, undefined);
  assert.match(written(kept), /set-global-fonts #:sans "Nimbus Sans"/);
});

test("a name the engraver has not got is kept as written; the engraver warns and sets Schola", () => {
  const text = written(song()).replace(/^/, '\\paper { property-defaults.fonts.serif = "Comic Sans MS" }\n');
  const parsed = JSON.parse(score_json(text));
  assert.ok((parsed.warnings ?? []).some((w) => /"Comic Sans MS" is not one the engraver has/.test(w)), JSON.stringify(parsed.warnings));
  const s = open(text);
  assert.equal(s.paper.font, "Comic Sans MS");
  assert.match(written(s), /property-defaults\.fonts\.serif = "Comic Sans MS"/);
  assert.equal(drawing(text), drawing(written(song())));
});

test("the chosen font is the one drawn and the one the PDF embeds", () => {
  const plain = song();
  const pagella = song();
  M.setTextFont(pagella, "TeX Gyre Pagella");
  assert.notEqual(drawing(written(pagella)), drawing(written(plain)));
  const doc = pdf(written(pagella), "Le Ménétrier");
  assert.match(doc, /^%PDF-1\.5/);
  // Every font in the file, as Type 3 fonts made of the engraver's outlines.
  assert.ok(!/\/BaseFont/.test(doc));
  assert.deepEqual(fontNames(doc), ["EUIMusic", "EUIPagella-Bold", "EUIPagella-Regular"].concat(fontNames(doc).includes("EUIPagella-Italic") ? ["EUIPagella-Italic"] : []).sort());
  assert.ok(fontNames(pdf(written(plain), "x")).includes("EUISchola-Regular"));
});

test("a part keeps the score's font", () => {
  const s = M.fromTemplate("band", { title: "Quatuor", bars: 2 });
  M.setTextFont(s, "TeX Gyre Termes");
  const { source } = M.toLilyPond(M.partOf(s, 0), { written: true });
  assert.match(source, /property-defaults\.fonts\.serif = "TeX Gyre Termes"/);
});
