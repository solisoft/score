// Builds the npm package @solisoft/eui-score (#1104) into sdk/dist/package/,
// from the site's own browser modules (public/eui-score/) and the SDK's
// entry points (sdk/src/): no bundler, node only.
//
//   node sdk/build.mjs          # → sdk/dist/package/
//   node sdk/build.mjs --pack   # … and sdk/dist/solisoft-eui-score-<version>.tgz (npm pack),
//                               #   copied to sdk/dist/solisoft-eui-score.tgz for the examples
//
// The files are not listed here: they are found by following the imports of
// the entry points (static `import … from`, `import(…)` and
// `new URL(…, import.meta.url)`), so the package follows the site's modules
// however they are split. A module is taken from sdk/src/ when it is there,
// else from public/eui-score/.
//
// Each module is copied as it is, but for what a bundler (Vite, webpack,
// esbuild) cannot follow, rewritten:
//   - the site's cache-busting suffix (`./x.js${V}`) goes: the package's
//     version is the cache key;
//   - a top-level `const X = await import("./x.js")` becomes a static
//     `import * as X from "./x.js"`: same module, no top-level await, which
//     most bundlers' default targets refuse.

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, copyFileSync, readdirSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const SDK = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SDK, "..");
const SITE = join(ROOT, "public", "eui-score");
const SRC = join(SDK, "src");
const DIST = join(SDK, "dist");
const OUT = join(DIST, "package");

/** The entry points: the browser's (index.js), Node's (node.js), and their hand-written types. */
const ENTRIES = ["index.js", "node.js"];
const TYPES = ["index.d.ts", "node.d.ts", "jsx.d.ts"];
/** Licence texts that travel with the files of a directory the package ships. */
const LICENCE = /^(LICEN[CS]E|COPYING|NOTICE|THIRD-PARTY)|_LICEN[CS]E$|LICEN[CS]E-/i;

// A specifier in a template literal may end in `${…}` (the version suffix): captured apart, then dropped.
const STR = "(?:\"([^\"]+)\"|'([^']+)'|`([^`$]+)(\\$\\{[^}]*\\})?`)";
const STATIC = new RegExp(`^\\s*(?:import|export)\\s[^;]*?\\sfrom\\s*${STR}`, "gm");
const BARE_IMPORT = new RegExp(`^\\s*import\\s*${STR}`, "gm");
const DYNAMIC = new RegExp(`\\bimport\\(\\s*${STR}\\s*\\)`, "g");
const ASSET = new RegExp(`\\bnew URL\\(\\s*${STR}\\s*,\\s*import\\.meta\\.url\\s*\\)`, "g");
const TOP_AWAIT_IMPORT = new RegExp(`^(export )?const (\\{[^}]*\\}|[A-Za-z_$][\\w$]*) = await import\\(\\s*${STR}\\s*\\);[ \\t]*$`, "gm");

// The groups of STR, from its first: the specifier, whichever quotes it is in.
const spec = (groups) => groups[0] ?? groups[1] ?? groups[2];
const isRelative = (s) => !/^[a-z][a-z0-9+.-]*:/i.test(s) && !s.startsWith("/");

// The model's modules (#1101) fetch their imports together:
//   const [A, { x, y }] = await Promise.all([import(`./a.js${V}`), import(`./b.js${V}`)]);
// rewritten as one static import per binding, in order.
const TOP_AWAIT_ALL = /^const \[([\s\S]*?)\] = await Promise\.all\(\[([\s\S]*?)\]\);[ \t]*$/gm;

/** `[A, { x, y: z }]`'s bindings, split at the commas outside braces. */
function bindingsOf(list) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of list) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function staticImport(binding, from) {
  if (!binding.startsWith("{")) return `import * as ${binding} from ${from};`;
  const names = binding.slice(1, -1).split(",").map((n) => n.trim()).filter(Boolean).map((n) => n.replace(/\s*:\s*/, " as "));
  return `import { ${names.join(", ")} } from ${from};`;
}

/** `code` with its specifiers made plain, and its top-level awaited imports made static. */
export function rewrite(code) {
  let out = code.replace(TOP_AWAIT_ALL, (whole, list, calls) => {
    const bindings = bindingsOf(list.replace(/\/\*[\s\S]*?\*\//g, ""));
    const froms = [...calls.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(DYNAMIC)].map((m) => JSON.stringify(spec(m.slice(1))));
    if (bindings.length !== froms.length) throw new Error(`build: ${bindings.length} bindings for ${froms.length} imports in: ${whole.slice(0, 80)}`);
    return bindings.map((b, k) => staticImport(b, froms[k])).join("\n");
  });
  out = out.replace(TOP_AWAIT_IMPORT, (...m) => {
    const [, exported, binding] = m;
    const from = JSON.stringify(spec(m.slice(3)));
    if (binding.startsWith("{")) {
      const names = binding.slice(1, -1).split(",").map((n) => n.trim()).filter(Boolean).map((n) => n.replace(/\s*:\s*/, " as "));
      if (exported) throw new Error(`build: cannot rewrite "export const {…} = await import(…)" (${from})`);
      return `import { ${names.join(", ")} } from ${from};`;
    }
    return exported ? `import * as ${binding} from ${from};\nexport { ${binding} };` : `import * as ${binding} from ${from};`;
  });
  out = out.replace(DYNAMIC, (...m) => `import(${JSON.stringify(spec(m.slice(1)))})`);
  out = out.replace(ASSET, (...m) => `new URL(${JSON.stringify(spec(m.slice(1)))}, import.meta.url)`);
  const left = out.split("\n").find((line) => /^(export\s+)?(const|let|var)\s[^=]*=\s*await\s/.test(line) || /^await\s/.test(line));
  if (left) throw new Error(`build: a top-level await is left, which bundlers refuse: ${left.trim()}`);
  return out;
}

/** The relative files `code` loads: modules, and assets (by `new URL`). */
export function references(code) {
  const found = [];
  for (const re of [STATIC, BARE_IMPORT, DYNAMIC]) for (const m of code.matchAll(re)) found.push({ path: spec(m.slice(1)), code: true });
  for (const m of code.matchAll(ASSET)) found.push({ path: spec(m.slice(1)), code: /\.m?js$/.test(spec(m.slice(1))) });
  return found.filter((f) => isRelative(f.path));
}

function sourceOf(rel) {
  for (const base of [SRC, SITE]) {
    const file = join(base, rel);
    if (existsSync(file)) return file;
  }
  return null;
}

/** Copies the import graph of the entry points into `out`; answers the files written, and the assets left behind. */
export function copyGraph(out = OUT) {
  const queue = [...ENTRIES];
  const seen = new Set();
  const skipped = [];
  while (queue.length) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    seen.add(rel);
    const from = sourceOf(rel);
    if (!from) throw new Error(`build: ${rel} is imported but found neither in sdk/src/ nor in public/eui-score/`);
    const to = join(out, rel);
    mkdirSync(dirname(to), { recursive: true });
    if (!rel.endsWith(".js")) {
      copyFileSync(from, to);
      continue;
    }
    const code = readFileSync(from, "utf8");
    writeFileSync(to, rewrite(code));
    for (const ref of references(code)) {
      const target = normalize(join(dirname(rel), ref.path.split("?")[0]));
      if (target.startsWith("..")) {
        // Outside the package (the site's sounds): the SDK asks for them by option instead.
        if (ref.code) throw new Error(`build: ${rel} imports ${ref.path}, outside the package`);
        skipped.push(`${rel} → ${ref.path}`);
        continue;
      }
      queue.push(target.split(sep).join("/"));
    }
  }
  // Licences of every directory a file was taken from.
  const dirs = new Set([...seen].map((rel) => dirname(rel)));
  for (const dir of dirs) {
    for (const base of [SITE]) {
      const at = join(base, dir);
      if (!existsSync(at)) continue;
      for (const name of readdirSync(at)) {
        if (!LICENCE.test(name)) continue;
        mkdirSync(join(out, dir), { recursive: true });
        copyFileSync(join(at, name), join(out, dir, name));
        seen.add(join(dir, name));
      }
    }
  }
  return { files: [...seen].sort(), skipped };
}

function manifest() {
  const dev = JSON.parse(readFileSync(join(SDK, "package.json"), "utf8"));
  // sdk/package.json is private, its scripts and devDependencies the workspace's: the package gets the rest.
  const { private: _private, scripts, devDependencies, ...published } = dev;
  const wasm = readFileSync(join(SITE, "wasm.version"), "utf8").trim();
  return {
    ...published,
    type: "module",
    main: "./index.js",
    types: "./index.d.ts",
    exports: {
      ".": {
        node: { types: "./node.d.ts", default: "./node.js" },
        types: "./index.d.ts",
        default: "./index.js",
      },
      "./jsx": { types: "./jsx.d.ts" },
      "./eui_score_web_bg.wasm": "./eui_score_web_bg.wasm",
      "./package.json": "./package.json",
    },
    // The browser entry defines the <score-sheet> element as it loads.
    sideEffects: ["./index.js", "./eui-score.js"],
    euiScore: { engraver: wasm },
  };
}

export function build() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const { files, skipped } = copyGraph(OUT);
  for (const name of TYPES) copyFileSync(join(SRC, name), join(OUT, name));
  copyFileSync(join(SDK, "README.md"), join(OUT, "README.md"));
  for (const name of ["LICENSE", "LICENSING.md"]) copyFileSync(join(ROOT, name), join(OUT, name));
  writeFileSync(join(OUT, "package.json"), `${JSON.stringify(manifest(), null, 2)}\n`);
  return { files, skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { files, skipped } = build();
  console.log(`sdk/dist/package: ${files.length} files from the import graph`);
  for (const s of skipped) console.log(`  not shipped (outside the package): ${s}`);
  if (process.argv.includes("--pack")) {
    const name = execFileSync("npm", ["pack", "--pack-destination", DIST, "--json"], { cwd: OUT, encoding: "utf8" });
    const [info] = JSON.parse(name);
    console.log(`${relative(ROOT, join(DIST, info.filename))}: ${info.size} bytes packed, ${info.unpackedSize} unpacked, ${info.entryCount} files`);
    // Under a name of no version too: what the examples install.
    copyFileSync(join(DIST, info.filename), join(DIST, "solisoft-eui-score.tgz"));
  }
}
