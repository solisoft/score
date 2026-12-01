// The three examples in a real browser (#1104): each page is served, opened
// in headless Chromium, and must draw its score, answer a real mouse click on
// a note (noteclick → the note marked red), and, with a SoundFont, play.
// Screenshots go to the directory given.
//
//   (cd react && npm run build) && (cd vue && npm run build)
//   node check.mjs <screenshot-dir> [soundfont.sf3]
//   node check.mjs --dev <screenshot-dir>    # React and Vue through Vite's dev server instead
//
// Chromium: SPEC_BROWSER, else /usr/bin/chromium. The servers and the
// browser are stopped at the end, pass or fail.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const dev = process.argv.includes("--dev");
const [shots = join(HERE, "shots"), soundfont = null] = process.argv.slice(2).filter((a) => a !== "--dev");
mkdirSync(shots, { recursive: true });
const children = [];
const profile = mkdtempSync(join(tmpdir(), "eui-score-check-"));

function serve(dir, port) {
  const child = spawn(process.execPath, [join(HERE, "serve.mjs"), dir, String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  return new Promise((resolve) => child.stdout.once("data", () => resolve(`http://127.0.0.1:${port}/`)));
}

/** Vite's dev server for the example in `dir`, on `port`. */
function vite(dir, port) {
  const child = spawn(process.execPath, [join(dir, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: dir, stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  return new Promise((resolve) => {
    let said = "";
    child.stdout.on("data", (chunk) => {
      said += chunk;
      if (/ready in/.test(said)) resolve(`http://127.0.0.1:${port}/`);
    });
  });
}

async function browser() {
  const bin = process.env.SPEC_BROWSER ?? "/usr/bin/chromium";
  const child = spawn(bin, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-extensions", "--lang=en-US", "--no-first-run", "--window-size=900,700", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  children.push(child);
  const ws = await new Promise((resolve, reject) => {
    let said = "";
    child.stderr.on("data", (chunk) => {
      said += chunk;
      const m = said.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) resolve(m[1]);
    });
    child.once("exit", () => reject(new Error(`chromium exited: ${said}`)));
  });
  const port = new URL(ws).port;
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  return pages.find((p) => p.type === "page").webSocketDebuggerUrl;
}

/** A CDP session on one page: `send(method, params)`, and the page's errors. */
async function session(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  let id = 0;
  const waiting = new Map();
  const errors = [];
  socket.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id && waiting.has(msg.id)) {
      const { resolve, reject } = waiting.get(msg.id);
      waiting.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Runtime.enable");
  await send("Page.enable");
  const evaluate = async (expression, gesture = false) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: gesture });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return { send, evaluate, errors, close: () => socket.close() };
}

async function until(page, expression, what, seconds = 20) {
  for (let i = 0; i < seconds * 10; i++) {
    if (await page.evaluate(`(() => { try { return Boolean(${expression}); } catch { return false; } })()`)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`waited ${seconds}s for: ${what}${page.errors.length ? ` (page errors: ${page.errors.join("; ")})` : ""}`);
}

async function screenshot(page, name) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  const file = join(shots, `${name}.png`);
  writeFileSync(file, Buffer.from(data, "base64"));
  return file;
}

/** Opens `url`, waits for the score, clicks a note with the mouse, checks what the page did. */
async function check(page, name, url) {
  await page.send("Page.navigate", { url });
  await until(page, "document.querySelector('score-sheet > svg')", `${name}: the score drawn`);
  // A point over a note: the element says which (noteAt), the click is the mouse's own.
  const point = await page.evaluate(`(() => {
    const sheet = document.querySelector("score-sheet"), box = sheet.querySelector("svg").getBoundingClientRect();
    for (let x = box.left + box.width * 0.3; x < box.right; x += 2)
      for (let y = box.top; y < box.bottom; y += 2) { const note = sheet.noteAt(x, y); if (note && note.kind === "note") return { x, y, text: note.text }; }
    return null;
  })()`);
  if (!point) throw new Error(`${name}: no note found under the pointer`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  }
  await until(page, "document.getElementById('picked').textContent.startsWith('You clicked')", `${name}: the click on ${point.text} heard`);
  const said = await page.evaluate("document.getElementById('picked').textContent");
  if (said !== `You clicked ${point.text}`) throw new Error(`${name}: said "${said}" for ${point.text}`);
  await until(page, "document.querySelector('score-sheet > svg').innerHTML.includes('#d33')", `${name}: the clicked note marked`);
  const cursor = await page.evaluate("getComputedStyle(document.querySelector('score-sheet')).cursor");
  if (cursor !== "pointer") throw new Error(`${name}: the cursor over a note is ${cursor}`);
  if (page.errors.length) throw new Error(`${name}: page errors: ${page.errors.join("; ")}`);
  console.log(`ok ${name}: drawn, clicked ${point.text}, marked → ${await screenshot(page, name)}`);
}

let failed = false;
try {
  const vanilla = await serve(join(HERE, "vanilla"), 5191);
  const react = dev ? await vite(join(HERE, "react"), 5192) : await serve(join(HERE, "react", "dist"), 5192);
  const vue = dev ? await vite(join(HERE, "vue"), 5193) : await serve(join(HERE, "vue", "dist"), 5193);
  const page = await session(await browser());
  await page.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 560, deviceScaleFactor: 1, mobile: false });
  await check(page, "vanilla", vanilla);
  await check(page, dev ? "react-dev" : "react", react);
  await check(page, dev ? "vue-dev" : "vue", vue);

  // Dark mode: the ink follows the page's colour.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await page.send("Page.navigate", { url: vanilla });
  await until(page, "document.querySelector('score-sheet > svg')", "dark: the score drawn");
  const ink = await page.evaluate("getComputedStyle(document.querySelector('score-sheet > svg')).color");
  if (ink !== "rgb(232, 230, 227)") throw new Error(`dark: the ink is ${ink}`);
  console.log(`ok dark: the ink is ${ink} → ${await screenshot(page, "vanilla-dark")}`);
  await page.send("Emulation.setEmulatedMedia", { features: [] });

  // Playback, from a click, with a SoundFont served from another origin.
  if (soundfont) {
    const fonts = await serve(dirname(soundfont), 5194);
    await page.send("Page.navigate", { url: vanilla });
    await until(page, "document.querySelector('score-sheet > svg')", "play: the score drawn");
    const played = await page.evaluate(
      `(async () => {
        const { play } = await import("@solisoft/eui-score");
        const playing = await play(document.querySelector("score-sheet").source, { soundfont: ${JSON.stringify(fonts + basename(soundfont))} });
        await new Promise((r) => setTimeout(r, 1500));
        const at = playing.time;
        playing.stop();
        return { at, duration: playing.duration, playing: playing.playing };
      })()`,
      true,
    );
    if (!(played.at > 0.3 && played.duration > 3 && played.playing === false)) throw new Error(`play: ${JSON.stringify(played)}`);
    console.log(`ok play: ${played.at.toFixed(2)} s of ${played.duration.toFixed(2)} s played, then stopped`);
  }
  // Without one, play() says what it needs.
  const refused = await page.evaluate(`import("@solisoft/eui-score").then(({ play }) => play("{ c'4 }").then(() => "played", (e) => e.message))`);
  if (!/needs a SoundFont/.test(refused)) throw new Error(`play without a SoundFont: ${refused}`);
  console.log("ok play() without a SoundFont is refused");
  page.close();
} catch (error) {
  failed = true;
  console.error(`FAIL ${error.message}`);
} finally {
  for (const child of children) child.kill();
  rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
