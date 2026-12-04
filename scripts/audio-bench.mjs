// Makes the audio import's bench (tests/js/fixtures/audio-bench/, #1204): each
// piece below is played a little unevenly, recorded with Score's own sounds in
// a headless browser, and heard by Basic Pitch; its notes, and what was heard,
// are kept. Run again only to add a piece, or after the model changes: what is
// made of the notes heard is measured from the files kept.
//
//   soli serve . --port 5099      (in another terminal)
//   node scripts/audio-bench.mjs http://localhost:5099 [piece…]
//
// It needs chromium, and the model in public/models/basic-pitch/ (its README).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const root = new URL("../", import.meta.url);
const web = new URL("public/eui-score/", root);
const models = new URL("public/models/basic-pitch/", root);
const OUT = new URL("tests/js/fixtures/audio-bench/", root);

/** Each piece's source, and the staves asked for. */
const PIECES = {
  "satb-chorale": ["scores/voice/satb-chorale.ly", "satb"],
  "voice-and-piano": ["scores/voice/voice-and-piano.ly", "melody-piano"],
  "string-quartet": ["scores/ensembles/string-quartet.ly", "quartet"],
  "wind-quintet": ["scores/ensembles/wind-quintet.ly", "winds"],
  "jazz-trio": ["scores/ensembles/jazz-trio.ly", "voices-3"],
  "minuet-in-g": ["scores/piano/minuet-in-g.ly", "piano"],
  waltz: ["scores/piano/waltz.ly", "piano"],
  "fur-elise": ["scores/piano/fur-elise.ly", "piano"],
  band: ["tests/js/fixtures/audio-bench/band.ly", "band"],
  ballad: ["tests/js/fixtures/audio-bench/ballad.ly", "band"],
};
// What Basic Pitch is less sure of than this is nothing: kept, it is most of the file.
const FAINT = 32;

const [url, ...asked] = process.argv.slice(2);
if (!url || asked.some((name) => !PIECES[name])) {
  console.error("usage: node scripts/audio-bench.mjs <url of Score> [piece…]");
  process.exit(1);
}
const engine = await import(new URL("eui_score_web.js", web).href);
await engine.default({ module_or_path: readFileSync(new URL("eui_score_web_bg.wasm", web)) });
const { parseMidi } = await import(new URL("midi-import.js", web).href);
const A = await import(new URL("audio-import.js", web).href);
const D = await import(new URL("audio-drums.js", web).href);

/** Numbers from 0 to 1, the same for a same name. */
function dice(name) {
  let seed = [...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) & 0x7fffffff, 7);
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  return () => Math.sqrt(-2 * Math.log(next() + 1e-9)) * Math.cos(2 * Math.PI * next());
}

/** `name` as a person plays it: its notes in beats and seconds, its metre and tempo, and its MIDI file. */
function played(name) {
  const bell = dice(name);
  const { division, tracks } = parseMidi(engine.midi(readFileSync(new URL(PIECES[name][0], root), "utf8")));
  const events = tracks.flatMap((t) => t.events);
  const metas = (type) => events.filter((e) => e.kind === "meta" && e.type === type);
  const tempos = metas(0x51).map((e) => [e.tick, ((e.data[0] << 16) | (e.data[1] << 8) | e.data[2]) / 1e6]).sort((a, b) => a[0] - b[0]);
  if (!tempos.length) tempos.push([0, 0.6]);
  const beatAt = (tick) => tempos.filter((t) => t[0] <= tick).at(-1)?.[1] ?? tempos[0][1];
  // The seconds at each sixteenth of a beat: the tempo sways by some 8 %.
  const step = division / 16;
  const last = Math.max(...events.map((e) => e.tick));
  const clock = [0.5];
  for (let k = 0; k * step < last + division * 2; k++) clock.push(clock[k] + (beatAt(k * step) / 16) * (1 + 0.06 * Math.sin((2 * Math.PI * k) / 144) + 0.025 * Math.sin((2 * Math.PI * k) / 64)));
  const seconds = (tick) => {
    const k = Math.floor(tick / step);
    return clock[k] + (clock[k + 1] - clock[k]) * (tick / step - k);
  };
  const notes = [];
  const bytes = tracks.map(({ events: list }, track) => {
    const out = [];
    const open = {};
    for (const e of list) {
      if (e.kind === "program") out.push([0, [0xc0 | e.channel, e.program]]);
      if (e.kind === "on" && e.velocity > 0) (open[`${e.channel}/${e.key}`] ??= []).push(e);
      else if (e.kind === "on" || e.kind === "off") {
        const on = open[`${e.channel}/${e.key}`]?.shift();
        if (!on) continue;
        const start = Math.max(0, seconds(on.tick) + bell() * 0.012);
        const end = Math.max(start + 0.05, seconds(e.tick) + bell() * 0.015);
        notes.push({ track, channel: on.channel, key: on.key, beat: on.tick / division, beats: (e.tick - on.tick) / division, start });
        const loud = Math.max(30, Math.min(120, Math.round(on.velocity + bell() * 6)));
        out.push([start, [0x90 | on.channel, on.key, loud]], [end, [0x80 | on.channel, on.key, 0]]);
      }
    }
    return out;
  });
  const metre = metas(0x58)[0];
  return { notes, metre: metre ? [metre.data[0], 2 ** metre.data[1]] : [4, 4], bpm: 60 / tempos[0][1], midi: midiFile(bytes.filter((t) => t.length)) };
}

/** A MIDI file of `tracks`, each a list of [seconds, bytes], at 1,920 ticks a second. */
function midiFile(tracks) {
  const length = (n) => {
    const out = [n & 127];
    while ((n >>= 7)) out.unshift((n & 127) | 128);
    return out;
  };
  const word = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const body = tracks.flatMap((events) => {
    const timed = events.map(([at, data]) => [Math.round(at * 1920), data]).sort((a, b) => a[0] - b[0] || (a[1][0] >> 4) - (b[1][0] >> 4));
    const out = [];
    let before = 0;
    for (const [tick, data] of timed) {
      out.push(...length(tick - before), ...data);
      before = tick;
    }
    out.push(0, 255, 47, 0);
    return [77, 84, 114, 107, ...word(out.length), ...out];
  });
  // 960 ticks a quarter, at the 120 a MIDI file has when it says none.
  return Uint8Array.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, tracks.length >> 8, tracks.length & 255, 3, 192, ...body]);
}

/** Score's player in a headless browser: `record(midi)` answers its sound, at 22,050 Hz. */
async function player(profile) {
  const chrome = spawn(process.env.CHROME ?? "chromium", ["--headless=new", "--disable-extensions", "--no-first-run", `--user-data-dir=${profile}`, "--remote-debugging-port=9388", "about:blank"], { stdio: "ignore" });
  const rest = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let page = null;
  for (let i = 0; i < 60 && !page; i++) {
    await rest(250);
    page = await fetch("http://127.0.0.1:9388/json").then((r) => r.json()).then((list) => list.find((t) => t.type === "page")).catch(() => null);
  }
  if (!page) {
    chrome.kill();
    throw new Error("the browser did not start");
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  const waiting = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
  };
  const call = (method, params) => new Promise((resolve) => {
    waiting.set(++id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  await call("Page.navigate", { url: `${url}/playground` });
  await rest(5000);
  const record = async (midi) => {
    const expression = `(async () => {
      const P = await import([...document.querySelectorAll("link[rel=modulepreload]")].map((l) => l.href).find((h) => h.includes("/player.js")) ?? "/eui-score/player.js");
      const sound = await P.renderAudio(Uint8Array.from(atob("${Buffer.from(midi).toString("base64")}"), (c) => c.charCodeAt(0)));
      const I = await import("/eui-score/audio-import.js");
      const pcm = I.resampleMono([0, 1].map((c) => sound.getChannelData(Math.min(c, sound.numberOfChannels - 1))), sound.sampleRate);
      const bytes = new Uint8Array(pcm.buffer);
      let text = "";
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    })()`;
    const { result } = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "not recorded");
    const bytes = Buffer.from(result.result.value, "base64");
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  return { record, close: () => new Promise((resolve) => (chrome.once("exit", resolve), chrome.kill())) };
}

/** What Basic Pitch hears in `pcm`: the notes' and the onsets' likelihoods, as bytes, frame by frame. */
async function heard(pcm, { ort, session }) {
  const notes = [];
  const onsets = [];
  for (const window of A.audioWindows(pcm)) {
    const results = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", window, [1, A.AUDIO_N_SAMPLES, 1]) });
    for (const name of session.outputNames) {
      const tensor = results[name];
      if (tensor.dims[2] !== A.NUM_PITCHES) continue;
      (name.endsWith(":2") ? onsets : notes).push({ data: new Float32Array(tensor.data), nFrames: tensor.dims[1] });
    }
  }
  const [frames, attacks] = [A.unwrapOutput(notes, pcm.length), A.unwrapOutput(onsets, pcm.length)];
  const bytes = Buffer.alloc(frames.length * 176);
  const put = (row, at) => row.forEach((v, i) => {
    const byte = Math.round(Math.min(1, v) * 255);
    bytes[at + i] = byte < FAINT ? 0 : byte;
  });
  frames.forEach((row, i) => {
    put(row, i * 176);
    put(attacks[i], i * 176 + 88);
  });
  return bytes;
}

const ort = await import(new URL("ort.wasm.min.mjs", models).href);
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = models.href;
const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(new URL("nmp.onnx", models))), { executionProviders: ["wasm"] });
const profile = mkdtempSync(join(tmpdir(), "audio-bench-"));
const { record, close } = await player(profile);
try {
  for (const name of asked.length ? asked : Object.keys(PIECES)) {
    const { notes, metre, bpm, midi } = played(name);
    const pcm = await record(midi);
    const { measure, hits } = D.findDrums(await D.splitSpectrum(pcm), { force: true });
    const kit = D.hasKit(measure);
    const round = (v) => Number(v.toFixed(4));
    const about = {
      name, layout: PIECES[name][1], metre, bpm, kit,
      truth: notes.filter((n) => n.channel !== 9).map((n) => [n.track, n.key, round(n.beat), round(n.beats), round(n.start)]),
      hits: kit ? hits.map((h) => [h.key, round(h.startSec), h.velocity]) : [],
    };
    const text = Buffer.from(JSON.stringify(about));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(text.length);
    const file = gzipSync(Buffer.concat([size, text, await heard(pcm, { ort, session })]), { level: 9 });
    writeFileSync(new URL(`${name}.gz`, OUT), file);
    console.log(name, `${about.truth.length} notes`, kit ? `${about.hits.length} strikes` : "no drums", `${(pcm.length / A.AUDIO_SAMPLE_RATE).toFixed(1)} s`, `${Math.round(file.length / 1024)} KB`);
  }
} finally {
  await close();
  rmSync(profile, { recursive: true, force: true });
}
