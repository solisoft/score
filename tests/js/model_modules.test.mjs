// The editor's model cut into modules (#1101): score-model.js gathers them
// all, score-model-lite.js the ones a page that only reads and plays a
// score needs, and the browser modules' import graph the pages preload
// (config/eui_modules.json) is the modules' own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { eagerImports, written, OUT } from "../../scripts/module-graph.mjs";

const M = await import("../../public/eui-score/score-model.js");
const L = await import("../../public/eui-score/score-model-lite.js");

const root = new URL("../../", import.meta.url);
const DIR = new URL("public/eui-score/", root);
const source = (name) => readFileSync(new URL(name, DIR), "utf8");
/** The model's modules, lowest first, as score-model.js gathers them. */
const LAYERS = eagerImports(source("score-model.js"));

test("score-model.js gathers the model's ten modules; the lite one the first six", () => {
  assert.deepEqual(LAYERS, [
    "model-music.js", "model-score.js", "model-write.js", "model-parts.js", "model-read.js",
    "model-play.js", "model-layout.js", "model-staves.js", "model-edit.js", "model-perform.js",
  ]);
  assert.deepEqual(eagerImports(source("score-model-lite.js")), LAYERS.slice(0, 6));
});

test("a model module imports only the ones under it: no cycle, and the lite ones never an editing one", () => {
  LAYERS.forEach((name, k) => {
    for (const imported of eagerImports(source(name))) {
      if (imported === "words.js") continue;
      const at = LAYERS.indexOf(imported);
      assert.ok(at >= 0 && at < k, `${name} imports ${imported}`);
    }
  });
});

test("the lite model is the full one's: the same functions, not copies", () => {
  const names = Object.keys(L);
  assert.ok(names.length > 30, "the lite model exports what Play and the read page use");
  for (const name of names) assert.equal(L[name], M[name], name);
  // What eui-score.js's MIDI and Play need, and nothing that edits.
  for (const name of ["playedSource", "fromParsed", "toLilyPond", "playback", "channels", "readMeta", "partOf"]) {
    assert.equal(typeof L[name], "function", name);
  }
  for (const name of ["setPitch", "insertBars", "quantizeLane"]) {
    assert.equal(typeof M[name], "function", `${name} is the model's`);
    assert.equal(L[name], undefined, `${name} is not the lite model's`);
  }
});

test("every module that imports the lite model only asks it for what it has", () => {
  const users = readdirSync(DIR).filter((name) => name.endsWith(".js") && source(name).includes("./score-model-lite.js${"));
  assert.ok(users.includes("heard.js") && users.includes("piano-roll.js"), users.join());
  for (const name of users) {
    const asked = new Set([...source(name).matchAll(/\bM\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
    for (const wanted of asked) assert.ok(wanted in L, `${name} uses M.${wanted}, which score-model-lite.js does not export`);
  }
});

test("config/eui_modules.json is the modules' import graph as they are (node scripts/module-graph.mjs)", () => {
  assert.equal(readFileSync(OUT, "utf8"), written(), "run node scripts/module-graph.mjs");
});

test("eager imports: those awaited at the top, not those a function makes later", () => {
  const code = [
    "const V = new URL(import.meta.url).search;",
    "const { tr } = await import(`./words.js${V}`);",
    "export const X = /** @type {any} */ (await import(`./x.js${V}`));",
    "const [{ a }, b] = await Promise.all([",
    "  import(`./a.js${V}`),",
    "  /** @type {any} */ (import(`./b.js${V}`)),",
    "]);",
    "const later = () => import(`./later.js${V}`);",
    "function load() { return import(`./inner.js${V}`); }",
    "const s = `${\"{\"}`; const re = /[\"{]/; // import(`./comment.js`)",
    "const engine = await import(`./eui_score_web.js${V}`);",
    "const notAwaited = import(`./lazy.js${V}`);",
    "const after = await import(`./after.js${V}`);",
  ].join("\n");
  assert.deepEqual(eagerImports(code), ["words.js", "x.js", "a.js", "b.js", "after.js"]);
});

test("no spec or script imports the model statically beside the modules that import it", () => {
  // node hands a module that imports the model while a static import of it
  // is still loading its gathered names before they are set (#1101).
  const places = ["tests/js/", "scripts/"];
  for (const dir of places) {
    for (const name of readdirSync(new URL(dir, root)).filter((file) => /\.m?js$/.test(file))) {
      const code = readFileSync(new URL(dir + name, root), "utf8");
      assert.ok(!/^import [^\n]*from "[^"]*\/(score-model[^"/]*|model-[a-z]+)\.js"/m.test(code), `${dir}${name}`);
    }
  }
});
