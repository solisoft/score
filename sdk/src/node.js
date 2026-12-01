// @solisoft/eui-score, in Node (#1104): the same engraving as in the
// browser — LilyPond to SVG, MIDI, PDF, MusicXML import — for a server that
// renders a score into its HTML, or a build step. No element, no playback.
//
//   import { render } from "@solisoft/eui-score";
//   const svg = await render("{ c'4 d' e' f' }", { width: 640 });

import { readFile } from "node:fs/promises";
import * as engine from "./eui_score_web.js";

export { engine };

const ready = readFile(new URL("./eui_score_web_bg.wasm", import.meta.url)).then((bytes) => engine.default({ module_or_path: bytes }));
// Reported by the first call that waits for it, not at import.
ready.catch(() => {});

/** Resolves once the engraver is loaded. */
export async function loaded() {
  await ready;
}

/** The score as an SVG string: see the browser's render(). */
export async function render(src, options = {}) {
  await ready;
  return engine.svg(src, options.width ?? 760, options.staffSpace ?? 7, JSON.stringify(options.marks ?? {}));
}

/** The source as a Standard MIDI File (Uint8Array), repeats played out: see the browser's toMidi(). */
export async function toMidi(src, options = {}) {
  await ready;
  let played = src;
  if (options.unfold !== false && /\\(repeat|jump)\b/.test(src)) {
    try {
      played = (await import("./score-model.js")).playedSource(src, engine.score_json);
    } catch {
      played = src;
    }
  }
  return engine.midi(played, options.bpm ?? 100, options.beat ?? 4, options.program ?? 0);
}

/** The source as a PDF string, on the paper its \paper sets (A4 when none). */
export async function toPdf(src, title = "") {
  await ready;
  return engine.pdf(src, title);
}

/** The engraver's refusal of `src`, or "" when it can set it. */
export async function check(src) {
  await ready;
  return engine.check(src);
}

/** A MusicXML file (its text, or its bytes, plain or .mxl) as LilyPond: `{ source, warnings }`. */
export async function fromMusicXML(file) {
  const X = await import("./musicxml.js");
  if (typeof file === "string") return X.fromMusicXML(file);
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(file);
  const text = bytes[0] === 0x50 && bytes[1] === 0x4b ? await X.unzipMxl(bytes) : new TextDecoder().decode(bytes);
  return X.fromMusicXML(text);
}
