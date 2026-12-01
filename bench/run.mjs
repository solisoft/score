// The benchmark behind score.solisoft.net/benchmark (#1105): Score's
// engraver (eui-score) against VexFlow and OpenSheetMusicDisplay, the same
// four pieces, in headless Chromium on this machine.
//
//   cd bench && npm ci && node to-musicxml.mjs   # the corpus, as LilyPond and MusicXML
//   node run.mjs                                  # timings, bytes, memory → results/
//   node run.mjs --captures                       # the renders, side by side → results/captures/
//
// Options: --runs N (cold page loads per engine, piece and network; 7),
// --reps N (warm engravings after each cold one; 10), --chrome PATH
// (else $CHROME_PATH, else /usr/bin/chromium).
//
// Every cold run is a new browser context (an empty cache), the page served
// gzipped from a local server, once on loopback and once with the network
// held to 10 Mbit/s and 40 ms of latency. The engines take turns run by run,
// so that the machine's own noise falls on all of them alike.
import http from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { extname, join, normalize } from "node:path";
import os from "node:os";
import puppeteer from "puppeteer-core";
import { CORPUS } from "./corpus.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const RUNS = Number(opt("runs", 7));
const REPS = Number(opt("reps", 10));
const CHROME = opt("chrome", process.env.CHROME_PATH ?? "/usr/bin/chromium");
const CAPTURES = args.includes("--captures");
const SUMMARIZE = args.includes("--summarize");
const WIDTH = 1000;
const CROP = 640;
const SPACE = 8;
export const ENGINES = ["eui", "osmd", "vexflow"];
const NETWORKS = {
  loopback: null,
  "10mbit": { offline: false, latency: 40, downloadThroughput: (10e6 / 8), uploadThroughput: (5e6 / 8) },
};

const ROOT = new URL("../", import.meta.url).pathname;
const SERVED = ["/bench/harness/", "/bench/corpus/", "/bench/node_modules/vexflow/build/", "/bench/node_modules/opensheetmusicdisplay/build/", "/public/eui-score/"];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".ly": "text/plain", ".musicxml": "application/xml" };
const gzipped = new Map();

function serve() {
  const server = http.createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!SERVED.some((p) => path.startsWith(p))) {
      res.writeHead(404).end();
      return;
    }
    try {
      if (!gzipped.has(path)) gzipped.set(path, gzipSync(await readFile(join(ROOT, path)), { level: 6 }));
      // Cross-origin isolated, so that the page may measure its own memory.
      res.writeHead(200, {
        "content-type": TYPES[extname(path)] ?? "application/octet-stream",
        "content-encoding": "gzip",
        "cache-control": "no-store",
        "cross-origin-opener-policy": "same-origin",
        "cross-origin-embedder-policy": "require-corp",
      });
      res.end(gzipped.get(path));
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i - Math.floor(i));
};
const stats = (xs) => ({ median: median(xs), p25: quantile(xs, 0.25), p75: quantile(xs, 0.75), min: Math.min(...xs), max: Math.max(...xs), n: xs.length });

/** One cold page load: engine loaded, piece engraved once; then `reps` warm engravings. */
async function coldRun(browser, base, engine, piece, network, reps) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: WIDTH + 40, height: 900 });
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");
  if (network) await cdp.send("Network.emulateNetworkConditions", network);
  const bytes = { transfer: 0, decoded: 0, requests: 0 };
  const urls = new Map();
  // What came over the network: a data: URL (VexFlow's fonts, inside its
  // script) is reported as a request too, and is not counted.
  cdp.on("Network.requestWillBeSent", (e) => urls.set(e.requestId, e.request.url));
  const counted = (id) => !String(urls.get(id) ?? "").startsWith("data:");
  cdp.on("Network.dataReceived", (e) => {
    if (counted(e.requestId)) bytes.decoded += e.dataLength;
  });
  cdp.on("Network.loadingFinished", (e) => {
    if (!counted(e.requestId)) return;
    bytes.transfer += e.encodedDataLength;
    bytes.requests += 1;
  });
  const url = `${base}/bench/harness/${engine}.html?piece=${piece}&width=${WIDTH}&space=${SPACE}`;
  await page.goto(url, { waitUntil: "load", timeout: 120000 });
  await page.waitForFunction(() => window.__first, { timeout: 120000, polling: 50 });
  const first = await page.evaluate(() => window.__first);
  if (first.error) throw new Error(`${engine} / ${piece}: ${first.error}`);
  // Memory after the first engraving: JS heap, DOM and WebAssembly, after a GC.
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  const memory = await page.evaluate(async () => {
    const m = await performance.measureUserAgentSpecificMemory();
    const by = {};
    for (const b of m.breakdown) for (const t of b.types) by[t] = (by[t] ?? 0) + b.bytes;
    return { total: m.bytes, by, wasm: window.benchExtraBytes() };
  });
  let warm = [];
  if (reps > 0) warm = await page.evaluate((n) => window.benchWarm(n), reps);
  await context.close();
  return { engine, piece, network: network ? "10mbit" : "loopback", ...first, bytes, memory, warm };
}

async function capture(browser, base, engine, piece) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: WIDTH, height: 900, deviceScaleFactor: 1 });
  await page.goto(`${base}/bench/harness/${engine}.html?piece=${piece}&width=${WIDTH}&space=${SPACE}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__first, { polling: 50, timeout: 120000 });
  const first = await page.evaluate(() => window.__first);
  if (first.error) {
    await context.close();
    return [`failed: ${first.error}`];
  }
  const out = await page.$("#out");
  await out.screenshot({ path: new URL(`results/captures/${piece}-${engine}.png`, import.meta.url).pathname });
  // The page's capture: the top of the render (title and first lines), as WebP.
  const box = await out.boundingBox();
  await page.screenshot({
    path: new URL(`../public/benchmark/${piece}-${engine}.webp`, import.meta.url).pathname,
    type: "webp",
    quality: 82,
    clip: { x: box.x, y: box.y, width: WIDTH, height: Math.min(box.height, CROP) },
  });
  await context.close();
  return first.warnings ?? [];
}

async function machine(browser, loadBefore) {
  const cpus = os.cpus();
  return {
    date: new Date().toISOString(),
    cpu: `${cpus[0]?.model ?? "?"} (${cpus.length} threads)`,
    memory: `${Math.round(os.totalmem() / 2 ** 30)} GiB`,
    os: `${os.type()} ${os.release()}`,
    load: `${loadBefore} before, ${os.loadavg()[0].toFixed(1)} after (1-minute load average)`,
    browser: `${await browser.version()} (headless)`,
    node: process.version,
    runs: RUNS,
    reps: REPS,
    width: WIDTH,
    staffSpace: SPACE,
  };
}

async function versions() {
  const size = async (path) => {
    const bytes = await readFile(new URL(path, import.meta.url));
    return { bytes: bytes.length, gzip: gzipSync(bytes, { level: 6 }).length };
  };
  const pkg = async (name) => JSON.parse(await readFile(new URL(`node_modules/${name}/package.json`, import.meta.url), "utf8"));
  const eui = (await readFile(new URL("../public/eui-score/wasm.version", import.meta.url), "utf8")).trim();
  return {
    eui: { version: eui, licence: "MIT; glyphs SIL OFL 1.1, letters GUST", files: [await size("../public/eui-score/eui_score_web.js"), await size("../public/eui-score/eui_score_web_bg.wasm")] },
    osmd: { version: (await pkg("opensheetmusicdisplay")).version, licence: (await pkg("opensheetmusicdisplay")).license, files: [await size("node_modules/opensheetmusicdisplay/build/opensheetmusicdisplay.min.js")] },
    vexflow: { version: (await pkg("vexflow")).version, licence: (await pkg("vexflow")).license, files: [await size("node_modules/vexflow/build/cjs/vexflow-bravura.js")] },
  };
}


/** The summary, from the raw runs: per piece, engine and network, medians and spreads. */
async function summarize() {
  const runs = JSON.parse(await readFile(new URL("results/raw/runs.json", import.meta.url), "utf8"));
  const summary = { machine: JSON.parse(await readFile(new URL("results/raw/machine.json", import.meta.url), "utf8")), versions: await versions(), pieces: CORPUS, results: [] };
  for (const piece of CORPUS) {
    for (const engine of ENGINES) {
      const row = { piece: piece.id, engine };
      for (const net of Object.keys(NETWORKS)) {
        const mine = runs.filter((x) => x.piece === piece.id && x.engine === engine && x.network === net);
        const blank = runs.filter((x) => x.piece === piece.id && x.engine === "blank" && x.network === net);
        const blankMem = median(blank.map((x) => x.memory.total));
        row[net] = {
          paintedAt: stats(mine.map((x) => x.paintedAt)),
          loadedAt: stats(mine.map((x) => x.loadedAt)),
          firstEngraveMs: stats(mine.map((x) => x.firstEngraveMs)),
          transferBytes: median(mine.map((x) => x.bytes.transfer - median(blank.map((b) => b.bytes.transfer)))),
          decodedBytes: median(mine.map((x) => x.bytes.decoded - median(blank.map((b) => b.bytes.decoded)))),
        };
        if (net === "loopback") {
          row.warmMs = stats(mine.flatMap((x) => x.warm));
          row.memoryBytes = stats(mine.map((x) => x.memory.total - blankMem));
          row.wasmBytes = median(mine.map((x) => x.memory.wasm));
        }
      }
      summary.results.push(row);
    }
  }
  await writeFile(new URL("results/summary.json", import.meta.url), JSON.stringify(summary, null, 2));
  await writeFile(new URL("../public/benchmark/results.json", import.meta.url), JSON.stringify(summary, null, 1));
  await writeFile(new URL("../public/benchmark/runs.json", import.meta.url), JSON.stringify(runs));
  return summary;
}

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-first-run", "--disable-extensions", "--enable-blink-features=ForceEagerMeasureMemory", "--lang=en-US"],
});
try {
  if (CAPTURES) {
    await mkdir(new URL("results/captures/", import.meta.url), { recursive: true });
    const notes = {};
    for (const piece of CORPUS) for (const engine of ENGINES) {
      notes[`${piece.id}/${engine}`] = await capture(browser, base, engine, piece.id);
      console.log(`captured ${piece.id} / ${engine}`);
    }
    await writeFile(new URL("results/captures/warnings.json", import.meta.url), JSON.stringify(notes, null, 2));
  } else if (SUMMARIZE) {
    await summarize();
  } else {
    const loadBefore = os.loadavg()[0].toFixed(1);
    await mkdir(new URL("results/raw/", import.meta.url), { recursive: true });
    // One page per engine and piece to warm the server's cache and the disk.
    for (const piece of CORPUS) for (const engine of ["blank", ...ENGINES]) await coldRun(browser, base, engine, piece.id, null, 0);
    const runs = [];
    for (let r = 0; r < RUNS; r++) {
      for (const [net, conditions] of Object.entries(NETWORKS)) {
        for (const piece of CORPUS) {
          for (const engine of ["blank", ...ENGINES]) {
            const run = await coldRun(browser, base, engine, piece.id, conditions, net === "loopback" && engine !== "blank" ? REPS : 0);
            runs.push(run);
          }
        }
      }
      console.log(`run ${r + 1}/${RUNS} done`);
    }
    await writeFile(new URL("results/raw/runs.json", import.meta.url), JSON.stringify(runs, null, 1));
    await writeFile(new URL("results/raw/machine.json", import.meta.url), JSON.stringify(await machine(browser, loadBefore), null, 1));
    const summary = await summarize();
    console.log(JSON.stringify(summary.results.map((r) => ({ piece: r.piece, engine: r.engine, ttfr: r.loopback.paintedAt.median.toFixed(0), ttfr10: r["10mbit"].paintedAt.median.toFixed(0), warm: r.warmMs.median.toFixed(1), kB: (r.loopback.transferBytes / 1024).toFixed(0), memMB: (r.memoryBytes.median / 2 ** 20).toFixed(1) }))));
  }
} finally {
  await browser.close();
  server.close();
}
