// The browser modules' import graph (#1101): for each module of
// public/eui-score/, the modules it imports as it loads — at its top, awaited
// (`await import(…)`, one at a time or in a `Promise.all`), not those a
// function imports when it is called (MusicXML, the library, …). The pages
// name a module's whole graph in `<link rel="modulepreload">` tags
// (ScoreAssets.preloads), so the browser fetches it at once instead of one
// round trip per level. The WebAssembly binding (eui_score_web.js) is left
// out: it is asked for at the engraver's own version, preloaded apart.
//
// Written to config/eui_modules.json; run again after a module's imports
// change (tests/js/module_graph.test.mjs fails until it is):
//
//   node scripts/module-graph.mjs
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const DIR = new URL("public/eui-score/", root);
export const OUT = new URL("config/eui_modules.json", root);
const SKIP = new Set(["eui_score_web.js", "mic-worklet.js"]);

/**
 * The modules `code` imports as it loads, in order: an `import(\`./name.js`
 * outside any function body, in a top-level statement that awaits it.
 * @param {string} code
 * @returns {string[]}
 */
export function eagerImports(code) {
  const found = [];
  let depth = 0; // braces: a function's body, a block, an object
  let nest = 0; // parentheses and brackets, for where a statement ends
  let awaited = false; // the statement awaits something before this point
  let arrow = false; // ... or makes a function that would import later
  /** @type {number[]} */
  const templates = []; // brace depths at which a template literal's `${` opened
  let i = 0;
  let last = ""; // the last significant character, to tell a regular expression from a division
  const n = code.length;
  const word = (at) => /[A-Za-z0-9_$]/.test(code[at] ?? "");
  while (i < n) {
    const c = code[i];
    if (c === "/" && code[i + 1] === "/") {
      i = code.indexOf("\n", i);
      if (i < 0) break;
      continue;
    }
    if (c === "/" && code[i + 1] === "*") {
      i = code.indexOf("*/", i + 2) + 2;
      if (i < 2) break;
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < n && code[i] !== c) i += code[i] === "\\" ? 2 : 1;
      i++;
      last = "a";
      continue;
    }
    if (c === "`" || (c === "}" && templates.length && templates[templates.length - 1] === depth)) {
      if (c === "}") templates.pop();
      i++;
      // a template's text, up to its end or its next `${`
      while (i < n && code[i] !== "`" && !(code[i] === "$" && code[i + 1] === "{")) i += code[i] === "\\" ? 2 : 1;
      if (code[i] === "$") {
        templates.push(depth);
        i += 2;
        last = "{";
      } else {
        i++;
        last = "a";
      }
      continue;
    }
    if (c === "/" && (last === "" || "(,=:[!&|?{};+-*%<>~^".includes(last) || /\b(return|typeof|of|in|case|do|else|void)$/.test(code.slice(Math.max(0, i - 8), i).trimEnd()))) {
      // a regular expression: up to its closing slash, past its classes
      i++;
      let cls = false;
      while (i < n && (cls || code[i] !== "/")) {
        if (code[i] === "\\") i++;
        else if (code[i] === "[") cls = true;
        else if (code[i] === "]") cls = false;
        i++;
      }
      i++;
      while (word(i)) i++;
      last = "a";
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "(" || c === "[") nest++;
    else if (c === ")" || c === "]") nest--;
    else if (c === ";" && depth === 0 && nest === 0) {
      awaited = false;
      arrow = false;
    } else if (c === "=" && code[i + 1] === ">" && depth === 0) arrow = true;
    else if (depth === 0 && !word(i - 1) && code.startsWith("await", i) && !word(i + 5)) awaited = true;
    else if (depth === 0 && !word(i - 1) && code.startsWith("import(`./", i) && awaited && !arrow) {
      const name = /^import\(`\.\/([A-Za-z0-9_-]+\.js)/.exec(code.slice(i, i + 80));
      if (name && !SKIP.has(name[1]) && !found.includes(name[1])) found.push(name[1]);
    }
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return found;
}

/** Every module's eager imports: { "name.js": ["imported.js", …] }, names sorted. */
export function graph() {
  const names = readdirSync(DIR).filter((name) => name.endsWith(".js") && !SKIP.has(name)).sort();
  return Object.fromEntries(names.map((name) => [name, eagerImports(readFileSync(new URL(name, DIR), "utf8"))]));
}

/** The graph as config/eui_modules.json holds it. */
export function written() {
  return JSON.stringify(graph(), null, 1) + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(OUT, written());
  console.log(`${Object.keys(graph()).length} modules → config/eui_modules.json`);
}
