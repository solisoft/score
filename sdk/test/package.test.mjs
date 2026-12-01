// The npm package @solisoft/eui-score (#1104), as a user gets it: built by
// sdk/build.mjs, packed by npm, installed from the tarball into a project of
// its own, and used through its public API in Node — the WebAssembly runs.
//
//   node --test sdk/test/
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build, rewrite, references } from "../build.mjs";

const SDK = join(dirname(fileURLToPath(import.meta.url)), "..");
let project;
let installed;

before(() => {
  build();
  const packed = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", join(SDK, "dist")], { cwd: join(SDK, "dist", "package"), encoding: "utf8" }))[0];
  project = mkdtempSync(join(tmpdir(), "eui-score-sdk-"));
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "consumer", version: "1.0.0", type: "module", private: true }));
  execFileSync("npm", ["install", "--offline", "--no-audit", "--no-fund", join(SDK, "dist", packed.filename)], { cwd: project, stdio: "pipe" });
  installed = join(project, "node_modules", "@solisoft", "eui-score");
});

after(() => {
  if (project) rmSync(project, { recursive: true, force: true });
});

/** Runs `code` as a module of the consumer project; answers what it prints, parsed as JSON. */
function inProject(code) {
  writeFileSync(join(project, "probe.mjs"), code);
  return JSON.parse(execFileSync(process.execPath, ["probe.mjs"], { cwd: project, encoding: "utf8" }));
}

test("the installed package renders LilyPond to SVG in Node, through its own name", () => {
  const out = inProject(`
    import { render } from "@solisoft/eui-score";
    const svg = await render("\\\\relative c' { \\\\time 3/4 g'4( a b) | d2. \\\\bar \\"|.\\" }", { width: 500, staffSpace: 8 });
    console.log(JSON.stringify({ svg }));
  `);
  assert.match(out.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.match(out.svg, /fill="currentColor"/, "the ink follows the CSS colour");
  assert.match(out.svg, /4 notes/, "it engraved the four notes");
  const width = Number(out.svg.match(/ width="([\d.]+)"/)[1]);
  assert.ok(width > 50 && width <= 502, `at most the width asked for (${width})`);
});

test("a source the engraver cannot set is refused, with where", () => {
  const out = inProject(`
    import { render, check } from "@solisoft/eui-score";
    let refused = null;
    try { await render("{ c'4 \\\\nope }"); } catch (error) { refused = String(error?.message ?? error); }
    console.log(JSON.stringify({ refused, checked: await check("{ c'4 \\\\nope }"), fine: await check("{ c'4 }") }));
  `);
  assert.match(out.refused, /^score: .*character/);
  assert.equal(out.checked, out.refused);
  assert.equal(out.fine, "");
});

test("MIDI, PDF and MusicXML import work in Node", () => {
  const xml = `<?xml version="1.0"?><score-partwise version="4.0"><work><work-title>Probe</work-title></work><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;
  const out = inProject(`
    import { toMidi, toPdf, fromMusicXML, render } from "@solisoft/eui-score";
    const midi = await toMidi("\\\\repeat volta 2 { c'4 d' e' f' }");
    const once = await toMidi("\\\\repeat volta 2 { c'4 d' e' f' }", { unfold: false });
    const pdf = await toPdf("{ c'1 }", "Probe");
    const read = await fromMusicXML(${JSON.stringify(xml)});
    const bytes = await fromMusicXML(new TextEncoder().encode(${JSON.stringify(xml)}));
    let notXml = null;
    try { await fromMusicXML("<html></html>"); } catch (error) { notXml = error.message; }
    const svg = await render(read.source);
    console.log(JSON.stringify({ head: String.fromCharCode(...midi.slice(0, 4)), long: midi.length, short: once.length, pdf: pdf.slice(0, 5), source: read.source, same: bytes.source === read.source, notXml, svg: svg.slice(0, 4) }));
  `);
  assert.equal(out.head, "MThd");
  assert.ok(out.long > out.short, `the repeat is played out (${out.long} > ${out.short} bytes)`);
  assert.equal(out.pdf, "%PDF-");
  assert.match(out.source, /title = "Probe"/);
  assert.match(out.source, /c''1/);
  assert.equal(out.same, true, "its bytes read as its text");
  assert.match(out.notXml, /not a MusicXML score/);
  assert.equal(out.svg, "<svg");
});

test("the package carries its licence, the fonts' and the third parties', and says AGPL", () => {
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(manifest.name, "@solisoft/eui-score");
  assert.equal(manifest.license, "AGPL-3.0-or-later");
  assert.equal(manifest.private, undefined, "the package itself is publishable");
  assert.equal(manifest.devDependencies, undefined);
  assert.equal(manifest.dependencies, undefined, "nothing else to install");
  for (const file of ["LICENSE", "LICENSING.md", "LICENSE-Emmentaler.txt", "LICENSE-TeX-Gyre.txt", "THIRD-PARTY-NOTICES.txt", "vendor/SPESSASYNTH_LICENSE", "README.md", "index.d.ts", "node.d.ts", "jsx.d.ts", "eui_score_web_bg.wasm"]) {
    assert.ok(existsSync(join(installed, file)), `${file} is in the package`);
  }
  assert.match(readFileSync(join(installed, "LICENSE"), "utf8"), /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(readFileSync(join(installed, "README.md"), "utf8"), /AGPL-3\.0-or-later/);
  assert.match(readFileSync(join(installed, "README.md"), "utf8"), /commercial licen[cs]e/i);
});

test("no module of the package keeps what a bundler cannot follow", () => {
  const modules = readdirSync(installed, { recursive: true }).filter((f) => f.endsWith(".js"));
  assert.ok(modules.includes("index.js") && modules.includes("node.js") && modules.includes("eui-score.js"));
  for (const file of modules) {
    const code = readFileSync(join(installed, file), "utf8");
    assert.doesNotMatch(code, /import\(`[^`]*\$\{/, `${file}: a computed import`);
    assert.doesNotMatch(code, /^(export )?const [^=]*= await import/m, `${file}: a top-level await`);
  }
});

test("build: the site's versioned, awaited imports become plain static ones", () => {
  const code = [
    "const V = new URL(import.meta.url).search;",
    "const M = await import(`./score-model.js${V}`);",
    "const { tr, language: lang } = await import(`./words.js${V}`);",
    "export const engine = await import(`./eui_score_web.js${V}`);",
    "const url = new URL(`vendor/x.min.js${V}`, import.meta.url);",
    "async function later() { return import(`./player.js${new URL(import.meta.url).search}`); }",
  ].join("\n");
  const out = rewrite(code);
  assert.match(out, /^import \* as M from "\.\/score-model\.js";$/m);
  assert.match(out, /^import \{ tr, language as lang \} from "\.\/words\.js";$/m);
  assert.match(out, /^import \* as engine from "\.\/eui_score_web\.js";\nexport \{ engine \};$/m);
  assert.match(out, /new URL\("vendor\/x\.min\.js", import\.meta\.url\)/);
  assert.match(out, /return import\("\.\/player\.js"\)/);
  assert.deepEqual(references(code).map((r) => r.path).sort(), ["./eui_score_web.js", "./player.js", "./score-model.js", "./words.js", "vendor/x.min.js"]);
  assert.deepEqual(references("import x from 'https://cdn.test/x.js'; const y = import('/abs.js');"), [], "only the package's own files");
});

test("build: a top-level await it cannot rewrite is refused, not shipped", () => {
  assert.throws(() => rewrite("const data = await fetch('x');"), /top-level await/);
  assert.throws(() => rewrite("export const { a } = await import('./a.js');"), /cannot rewrite/);
});
