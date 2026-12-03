// The audio import's bench (#1204): nine short pieces whose notes are known,
// played by Score's own sounds a little unevenly (scripts/audio-bench.mjs),
// and what Basic Pitch heard in them, kept in fixtures/audio-bench/. The model
// and the sounds are not needed to measure what is made of it: notes, parts,
// rhythm, and the written score. What is measured are Score's own sounds, not
// real recordings: a change that gains here is still to be heard on those.
//
//   node tests/js/audio_bench.mjs        the table
import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const web = new URL("../../public/eui-score/", import.meta.url);
const DIR = new URL("fixtures/audio-bench/", import.meta.url);
const A = await import(new URL("audio-import.js", web).href);
const { findRhythm } = await import(new URL("audio-rhythm.js", web).href);
const { parseMidi } = await import(new URL("midi-import.js", web).href);
const engine = await import(new URL("eui_score_web.js", web).href);
await engine.default({ module_or_path: readFileSync(new URL("eui_score_web_bg.wasm", web)) });

/** The pieces kept, by name. */
export const PIECES = readdirSync(DIR).filter((name) => name.endsWith(".gz")).map((name) => name.replace(".gz", "")).sort();

/** A piece: its notes, its `layout`, metre and tempo, and what was heard (`frames`, `onsets`, `hits`). */
export function piece(name) {
  const bytes = gunzipSync(readFileSync(new URL(`${name}.gz`, DIR)));
  const start = 4 + bytes.readUInt32LE(0);
  const about = JSON.parse(bytes.subarray(4, start).toString());
  const count = (bytes.length - start) / 176;
  const row = (at) => Float32Array.from(bytes.subarray(at, at + 88), (v) => v / 255);
  return {
    ...about,
    truth: about.truth.map(([track, key, beat, beats, start]) => ({ track, key, beat, beats, start })),
    hits: about.hits.map(([key, startSec, velocity]) => ({ key, startSec, velocity })),
    frames: Array.from({ length: count }, (_, i) => row(start + i * 176)),
    onsets: Array.from({ length: count }, (_, i) => row(start + i * 176 + 88)),
  };
}

/** What the import hears in `p`, as analysePcm answers it (without what only the sound tells). */
export function analysisOf(p) {
  return { notes: A.hearNotes(p.frames, p.onsets), hits: p.hits, kit: p.kit, warnings: [] };
}

/** How many of `truth` are in `found`, each once, within `far` of one another by `at`. */
function matched(found, truth, far, at) {
  const used = new Set();
  const pairs = [];
  for (const n of found) {
    let best = -1;
    let least = far;
    truth.forEach((t, i) => {
      if (t.key !== n.key || used.has(i)) return;
      const d = Math.abs(at(n, t));
      if (d <= least) [least, best] = [d, i];
    });
    if (best >= 0) {
      used.add(best);
      pairs.push([n, truth[best]]);
    }
  }
  return pairs;
}
const f1 = (pairs, a, b) => (2 * pairs.length) / (a.length + b.length || 1);

/** A written score's notes, in beats, by staff; its drums left out. */
export function written(source) {
  const { division, tracks } = parseMidi(engine.midi(source));
  return tracks.flatMap(({ events }, track) => {
    const open = new Map();
    const notes = [];
    for (const e of events) {
      if (e.channel === 9 || (e.kind !== "on" && e.kind !== "off")) continue;
      if (e.kind === "on" && e.velocity > 0) open.set(e.key, [...(open.get(e.key) ?? []), e.tick]);
      else {
        const from = open.get(e.key)?.shift();
        if (from !== undefined) notes.push({ track, key: e.key, beat: from / division, beats: (e.tick - from) / division });
      }
    }
    return notes;
  });
}

// A tempo read twice as fast, or a pickup read otherwise, writes the same music: both are looked for.
const SCALES = [1, 0.5, 2, 2 / 3, 1.5, 0.75, 4 / 3];

/**
 * How well the bar lines found fall on the true ones, in seconds: 1 when
 * all do. A beat's time is read between the starts of the notes around it.
 */
export function barLines(p, rhythm) {
  const starts = new Map();
  for (const t of p.truth) starts.set(t.beat, Math.min(starts.get(t.beat) ?? Infinity, t.start));
  const known = [...starts].sort((a, b) => a[0] - b[0]);
  const bar = (p.metre[0] * 4) / p.metre[1];
  const truth = [];
  for (let beat = Math.ceil(known[0][0] / bar) * bar; beat <= known.at(-1)[0] + 0.01; beat += bar) {
    let i = 0;
    while (i + 2 < known.length && known[i + 1][0] <= beat) i++;
    const [x, y] = [known[i], known[i + 1]];
    truth.push(x[1] + ((beat - x[0]) * (y[1] - x[1])) / (y[0] - x[0]));
  }
  const beats = rhythm.time[0] / (rhythm.compound ? 3 : 1);
  const found = [];
  for (let k = Math.round(rhythm.pickup / rhythm.unit); k < rhythm.beats.length; k += beats) {
    if (rhythm.beats[k] <= truth.at(-1) + 0.3) found.push(rhythm.beats[k]);
  }
  const right = truth.filter((t) => found.some((f) => Math.abs(f - t) < 0.12)).length;
  return (2 * right) / (truth.length + found.length || 1);
}

/**
 * What the import makes of `p`:
 * `heard`, the notes heard (pitch, and start within 150 ms); `written`, the
 * notes of the score (pitch, and place within an eighth of a beat); among
 * these, `voice`, on their own staff, and `length`, with their value; whether
 * the `metre` and the `tempo` are right, whether its `bars` start where they
 * do, and the score's `ties`.
 */
export function measure(p) {
  const analysis = analysisOf(p);
  const heard = f1(matched(analysis.notes, p.truth, 0.15, (n, t) => n.startSec - t.start), analysis.notes, p.truth);
  const result = A.scoreOf(analysis, { layout: p.layout });
  const refused = engine.check(result.source);
  if (refused) throw new Error(`${p.name}: ${refused}`);
  const notes = written(result.source);
  let best = { f: -1, pairs: [], scale: 1 };
  for (const scale of SCALES) {
    for (let shift = -8; shift <= 8; shift += 0.25) {
      const pairs = matched(notes, p.truth, 0.13, (n, t) => n.beat * scale + shift - t.beat);
      const f = f1(pairs, notes, p.truth);
      if (f > best.f + 1e-9) best = { f, pairs, scale };
    }
  }
  const staves = {};
  for (const [n, t] of best.pairs) {
    staves[n.track] ??= {};
    staves[n.track][t.track] = (staves[n.track][t.track] ?? 0) + 1;
  }
  const own = Object.values(staves).reduce((sum, by) => sum + Math.max(...Object.values(by)), 0);
  const share = (n) => n / (best.pairs.length || 1);
  return {
    heard,
    written: best.f,
    voice: share(own),
    length: share(best.pairs.filter(([n, t]) => Math.abs(n.beats * best.scale - t.beats) <= 0.26).length),
    metre: result.time.join("/") === p.metre.join("/"),
    tempo: Math.abs(result.bpm / p.bpm - 1) < 0.08,
    bars: barLines(p, findRhythm(analysis.notes, analysis.hits)) > 0.8,
    ties: (result.source.match(/~/g) ?? []).length,
  };
}

/** Every piece measured, by name, and their mean. */
export function measureAll() {
  const pieces = Object.fromEntries(PIECES.map((name) => [name, measure(piece(name))]));
  const all = Object.values(pieces);
  const mean = Object.fromEntries(["heard", "written", "voice", "length", "ties"].map((key) => [key, all.reduce((sum, m) => sum + m[key], 0) / all.length]));
  const count = (key) => all.filter((m) => m[key]).length;
  return { pieces, mean: { ...mean, metre: count("metre"), tempo: count("tempo"), bars: count("bars") } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { pieces, mean } = measureAll();
  const two = (v) => v.toFixed(3).padStart(7);
  console.log(`${"".padEnd(18)}  heard written  voice length metre tempo  bars  ties`);
  for (const [name, m] of Object.entries(pieces)) {
    console.log(`${name.padEnd(18)}${two(m.heard)}${two(m.written)}${two(m.voice)}${two(m.length)}  ${m.metre ? "ok " : "-- "}   ${m.tempo ? "ok " : "-- "}  ${m.bars ? "ok " : "-- "} ${String(m.ties).padStart(4)}`);
  }
  console.log(`${"mean".padEnd(18)}${two(mean.heard)}${two(mean.written)}${two(mean.voice)}${two(mean.length)}  ${mean.metre}/${PIECES.length}   ${mean.tempo}/${PIECES.length}   ${mean.bars}/${PIECES.length} ${mean.ties.toFixed(1).padStart(4)}`);
}
