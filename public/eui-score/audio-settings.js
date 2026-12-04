// What an audio import heard, kept so that its settings can be changed and
// the score written again without listening again (studio-files.js, #1213):
// in this tab only (sessionStorage), the last import's.
//
//   packed(entry) / unpacked(text)   → the entry as text, and back (null when it does not read)
//   keep(storage, entry)             → true when it was kept (false: no room, or no storage)
//   kept(storage, { path, source })  → the entry of this page's score, or null
//   forget(storage)
//   heardText(entry)                 → what was heard, as the assistant is told it (#1216)
//   optionsOf(choices)               → notesToScore's options from the form's values
//
// An entry is { file, title, analysis, choices, found: { bpm, time, kind }, path, source }:
// `analysis` is audio-import.js's, `path` the page of the score (null until it
// has one: the app gives an import a page of its own), `source` its text.
// No DOM: tests/js/audio_settings.test.mjs.

const V = new URL(import.meta.url).search;
const M = await import(`./score-model.js${V}`);

const KEY = "eui-score:audio-import";
const VERSION = 1;
const round = (v) => Math.round(v * 1000) / 1000;

/** A text as it compares: a form sends its line ends otherwise than it was given them. */
const plain = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

export function packed(entry) {
  const { notes, hits } = entry.analysis;
  return JSON.stringify({
    ...entry,
    version: VERSION,
    source: plain(entry.source),
    analysis: {
      ...entry.analysis,
      notes: notes.map((n) => [n.key, round(n.startSec), round(n.endSec), n.velocity, round(n.struck ?? 1), n.long === false ? 0 : 1]),
      hits: hits.map((h) => [h.key, round(h.startSec), h.velocity]),
    },
  });
}

export function unpacked(text) {
  try {
    const entry = JSON.parse(text);
    if (entry?.version !== VERSION || !Array.isArray(entry.analysis?.notes) || !Array.isArray(entry.analysis.hits)) return null;
    entry.analysis.notes = entry.analysis.notes.map(([key, startSec, endSec, velocity, struck, long]) => ({ key, startSec, endSec, velocity, struck, long: long === 1 }));
    entry.analysis.hits = entry.analysis.hits.map(([key, startSec, velocity]) => ({ key, startSec, velocity }));
    return entry;
  } catch {
    return null;
  }
}

export function keep(storage, entry) {
  try {
    storage.setItem(KEY, packed(entry));
    return true;
  } catch {
    forget(storage);
    return false;
  }
}

export function kept(storage, { path, source }) {
  let entry = null;
  try {
    entry = unpacked(storage.getItem(KEY) ?? "");
  } catch {
    return null;
  }
  if (!entry) return null;
  if (entry.path) return entry.path === path ? entry : null;
  return source != null && plain(source) === entry.source ? { ...entry, path } : null;
}

export function forget(storage) {
  try {
    storage.removeItem(KEY);
  } catch {}
}

const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const DRUMS = { 36: "kick", 38: "snare", 42: "closed-hat", 46: "open-hat", 49: "crash" };
/** The longest list the assistant takes (SCORE_ASSISTANT_HEARD_LIMIT). */
const HEARD_LIMIT = 60000;

/**
 * What `entry`'s import heard, a note or a strike a line, for the AI assistant
 * (the strikes of a recording with no kit found too, said to be unsure);
 * of a recording too long for it, what comes first.
 */
export function heardText({ analysis, found, choices }, limit = HEARD_LIMIT) {
  const two = (v) => v.toFixed(2);
  // A note heard in the voice alone (#1245) says so.
  const notes = analysis.notes.map((n) => [n.startSec, `${two(n.startSec)} ${two(n.endSec)} ${NAMES[n.key % 12]}${Math.floor(n.key / 12) - 1} ${Math.round(n.velocity)}${n.sung ? " voice" : ""}`]);
  // The strikes, but when drums were refused: those not written (no kit found)
  // are said to be unsure, for a request that names drums all the same (#1244).
  const drummed = choices?.drums === "force" || (choices?.drums !== "none" && analysis.kit);
  const refused = choices?.drums === "none";
  const drums = refused ? [] : analysis.hits.map((h) => [h.startSec, `${two(h.startSec)} ${DRUMS[h.key] ?? "drum"}`]);
  const drumHead = drummed ? "DRUM STRIKES (start what)" : "POSSIBLE DRUM STRIKES (start what; no drum kit was found, so some may be other instruments' attacks)";
  const head = `tempo found ${found.bpm}, metre found ${found.time.join("/")}`;
  const told = (until) => [
    head,
    analysis.separated ? "NOTES (start end pitch confidence; \"voice\": heard in the voice, separated from the rest)" : "NOTES (start end pitch confidence)",
    ...notes.filter(([t]) => t < until).map(([, line]) => line),
    ...(drums.length ? [drumHead, ...drums.filter(([t]) => t < until).map(([, line]) => line)] : []),
    ...(until === Infinity ? [] : [`(what comes after ${Math.floor(until)} s is left out)`]),
  ].join("\n");
  const whole = told(Infinity);
  if (whole.length <= limit) return whole;
  // The latest second the list has room for.
  let [from, to] = [0, Math.ceil(Math.max(...[...notes, ...drums].map(([t]) => t)))];
  while (to - from > 1) {
    const middle = (from + to) >> 1;
    if (told(middle).length <= limit) from = middle;
    else to = middle;
  }
  return told(from);
}

/** `notesToScore`'s options as the dialog's fields say them; what is missing or "auto" is found. */
export function optionsOf(choices = {}) {
  const { layout = "auto", key = "auto", time = "auto", bpm = "", grid = "auto", drums = "auto", separate = "" } = choices;
  return {
    // Heard apart first (#1245): the voice, the drums, the bass and the rest.
    separate: separate === "on",
    layout: String(layout),
    key: key === "auto" ? null : Number(key),
    time: time === "auto" ? null : M.metreOf(String(time)).time,
    bpm: Number(bpm) || 0,
    grid: String(grid),
    drums: String(drums),
  };
}

/** `bpm` times `by`, as a tempo the dialog takes (30 to 240), or null when it is not one. */
export function tempoTimes(bpm, by) {
  const next = Math.round(bpm * by);
  return next >= 30 && next <= 240 ? next : null;
}
