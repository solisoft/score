// @solisoft/eui-score, in the browser (#1104): LilyPond engraved to SVG by
// eui-score, compiled to WebAssembly and loaded beside this file. Nothing
// is sent anywhere.
//
//   import "@solisoft/eui-score";                  // defines <score-sheet>
//   import { render } from "@solisoft/eui-score";
//   const svg = await render("{ c'4 d' e' f' }", { width: 640 });
//
// The engraving, the element, MIDI and PDF are the site's own module
// (eui-score.js); MusicXML and playback are loaded at their first use.

import { toMidi } from "./eui-score.js";

export { render, toMidi, toPdf, check, loaded, download, engine } from "./eui-score.js";

/**
 * A MusicXML file as LilyPond, `{ source, warnings }`: `file` is its text,
 * its bytes (plain or a compressed .mxl) or a File/Blob. Rejects, with a
 * sentence a person can read, on a file that is not a partwise score.
 */
export async function fromMusicXML(file) {
  const X = await import("./musicxml.js");
  if (typeof file === "string") return X.fromMusicXML(file);
  const blob = file instanceof Blob ? file : new Blob([file]);
  return X.fromMusicXML(await X.musicXmlOf(blob));
}

let audio = null;

/**
 * Plays `piece` (LilyPond, or a Standard MIDI File's bytes) with the General
 * MIDI SoundFont at `options.soundfont` (SF2 or SF3; required: the package
 * ships no sounds). Call it from the click that asks for sound: the audio
 * is unlocked at once, before anything loads. Answers the playback, or null
 * when another play() came first; one piece plays at a time.
 */
export function play(piece, options = {}) {
  const { soundfont, at = 0, onStop, onProgress, ...midiOptions } = options;
  if (!soundfont) return Promise.reject(new Error("eui-score: play() needs a SoundFont: play(source, { soundfont: url })"));
  // Inside the gesture, before any await: a browser starts audio only from one.
  audio ??= new AudioContext();
  audio.resume().catch(() => {});
  return (async () => {
    const player = await import("./player.js");
    player.unlock(audio);
    player.useSounds(String(soundfont));
    const midi = typeof piece === "string" ? await toMidi(piece, midiOptions) : piece;
    return player.play(midi, { at, onStop, onProgress });
  })();
}

/** Stops what play() is playing, if anything. */
export async function stop() {
  if (!audio) return;
  (await import("./player.js")).stop();
}
