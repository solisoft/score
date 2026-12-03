// Notes that begin softly — a choir, slow strings, an organ (#1206). Basic
// Pitch hears where each of them starts late, unevenly, and more than once
// when the sound wavers. What it hears well is what sounds: the moments when
// the harmony changes are found in that, and the notes are what sounds
// between two of them.
//
//   softness(notes, onsets, frameOf)   → how clearly the notes begin, 0 to 1
//   changesOf(frames)                  → the frames where what sounds changes
//   heldNotes(notes, frames, onsets, { frameOf, frameSeconds })
//                                      → the notes, written again when they are held ones
//
// `frames` and `onsets` are Basic Pitch's (audio-import.js), 88 keys a frame.
// No DOM: tests/js/audio_held.test.mjs, and tests/js/audio_bench.mjs measures it.

const KEYS = 88;
const LOWEST = 21;

/** Notes that begin less clearly than this, in the middle of them, are held ones; a piano's are near 0.9. */
export const SOFT = 0.7;
/** Changes nearer one another than this, in seconds, in the middle of them: too quick for what follows. */
const QUICK = 0.4;
/** How far before and after a moment what sounds is compared, and how near two changes may be, in frames. */
const REACH = 16;
const APART = 12;
/** A change weighs at least this much of what the great ones weigh. */
const ENOUGH = 0.4;
/** A key that sounds this much, over the whole of it, is a note. */
const SOUNDS = 0.2;
/** A key that goes on is a new note when it begins as clearly as this. */
const AGAIN = 0.72;
/** A change is seen once the new sound has risen: that much after it began, in frames. */
const RISE = 7;

const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

function onsetNear(onsets, key, from, to) {
  let most = 0;
  for (let f = from; f <= to; f++) most = Math.max(most, onsets[f]?.[key - LOWEST] ?? 0);
  return most;
}

/** How clearly the notes begin, the middle one's: near 0.9 for a piano, 0.6 and less for a choir or slow strings. */
export function softness(notes, onsets, frameOf) {
  return middle(notes.map((n) => onsetNear(onsets, n.key, frameOf(n.startSec) - 4, frameOf(n.startSec) + 4)));
}

/** The frames where what sounds changes, and changes enough. */
export function changesOf(frames) {
  const n = frames.length;
  const change = new Float64Array(n);
  for (let k = 0; k < KEYS; k++) {
    const upTo = new Float64Array(n + 1);
    for (let f = 0; f < n; f++) upTo[f + 1] = upTo[f] + frames[f][k];
    const within = (a, b) => upTo[Math.min(n, b)] - upTo[Math.max(0, a)];
    for (let f = 0; f < n; f++) change[f] += Math.abs(within(f, f + REACH) - within(f - REACH, f)) / REACH;
  }
  const tops = [];
  for (let f = 0; f < n; f++) {
    if (change[f] < 0.01) continue;
    let top = true;
    for (let k = Math.max(0, f - APART); top && k <= Math.min(n - 1, f + APART); k++) top = change[k] < change[f] || (change[k] === change[f] && k >= f);
    if (top) tops.push(f);
  }
  const weights = tops.map((f) => change[f]).sort((a, b) => a - b);
  const great = weights[Math.floor(0.9 * (weights.length - 1))] ?? 0;
  return tops.filter((f) => change[f] >= ENOUGH * great);
}

/**
 * `notes` as they are when they begin clearly, or change too quickly; else
 * what sounds between two changes, a key that goes on being one note.
 */
export function heldNotes(notes, frames, onsets, { frameOf, frameSeconds }) {
  if (!notes.length || softness(notes, onsets, frameOf) >= SOFT) return notes;
  const changes = changesOf(frames);
  const lengths = changes.slice(1).map((f, i) => frameSeconds(f) - frameSeconds(changes[i]));
  if (!lengths.length || middle(lengths) < QUICK) return notes;

  const out = [];
  const open = new Map();
  const seconds = (f) => frameSeconds(Math.max(0, f - RISE));
  changes.forEach((from, i) => {
    const to = changes[i + 1] ?? frames.length;
    const inner = Math.min(8, Math.floor((to - from) / 4));
    for (let k = 0; k < KEYS; k++) {
      let sum = 0;
      for (let f = from + inner; f < to - inner; f++) sum += frames[f][k];
      const level = sum / Math.max(1, to - from - 2 * inner);
      if (level < SOUNDS) {
        open.delete(k);
        continue;
      }
      const key = k + LOWEST;
      const velocity = Math.max(32, Math.min(120, Math.round(35 + Math.min(1, level) * 85)));
      const last = open.get(k);
      if (last && onsetNear(onsets, key, from - 6, from + 10) < AGAIN) {
        last.endSec = seconds(to);
        last.velocity = Math.max(last.velocity, velocity);
      } else {
        const note = { key, startSec: seconds(from), endSec: i + 1 < changes.length ? seconds(to) : frameSeconds(to), velocity };
        open.set(k, note);
        out.push(note);
      }
    }
  });
  return out;
}
