// The sound of another tab (#1243): a video playing elsewhere (YouTube, say)
// recorded as it plays, for the audio import. The browser asks which tab to
// share; its sound is kept here, never sent, from its first sound to its last.
//
//   const stream = await openTab();                // inside a click; throws a sentence
//   tabRefusal(error)                              → what to say when sharing failed
//   sounding(blocks, rate)                         → { from, to } samples, first sound to last; null on silence
//   joined(blocks, from, to)                       → those samples, as one Float32Array
//   closeTab(stream)
//
// The recording itself goes through mic.js's capture(), as a take does.

const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);

/** A sample louder than this is a sound: about -40 dB. */
export const GATE = 0.01;
/** The audio import's longest (audio-import.js's MAX_AUDIO_SECONDS). */
export const MAX_SECONDS = 300;
/** Kept before the first sound and after the last, so that neither is cut. */
export const MARGIN = 0.1;

/** What to tell the person when the tab's sound was not given: `error` as getDisplayMedia threw it. */
export function tabRefusal(error) {
  const name = error?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
    return tr("No tab was shared: nothing was recorded.");
  }
  if (name === "NotReadableError" || name === "AbortError") return tr("The tab could not be shared: try again, or choose another tab.");
  return error?.message ? tr("The tab could not be shared: {why}", { why: error.message }) : tr("The tab could not be shared.");
}

/**
 * The sound of the tab the person chooses, the browser asking which. Call it
 * from a click. Raw sound, the tab still heard. Throws an Error whose message
 * says what went wrong, in words: no way to share a tab here, none shared, or
 * one shared without its sound.
 */
export async function openTab(media = globalThis.navigator?.mediaDevices) {
  if (!media?.getDisplayMedia) {
    throw new Error(tr("This browser cannot share the sound of a tab: use Chrome or Edge on a computer, or record with the microphone."));
  }
  let stream;
  try {
    stream = await media.getDisplayMedia({
      // A picture must be asked for too; it is not recorded.
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
      preferCurrentTab: false,
      selfBrowserSurface: "exclude",
      systemAudio: "include",
    });
  } catch (error) {
    throw new Error(tabRefusal(error));
  }
  if (!stream.getAudioTracks().length) {
    closeTab(stream);
    throw new Error(tr("The tab was shared without its sound: choose a tab, and leave “Also share tab audio” ticked."));
  }
  return stream;
}

/** Stops sharing: the browser's bar goes away. */
export function closeTab(stream) {
  for (const track of stream?.getTracks?.() ?? []) track.stop();
}

/** The first loud sample of `blocks` (Float32Arrays one after the other) and the last, with a margin; null when none is loud. */
export function sounding(blocks, rate) {
  let first = -1;
  let last = -1;
  let at = 0;
  for (const block of blocks) {
    for (let i = 0; i < block.length; i++) {
      if (Math.abs(block[i]) < GATE) continue;
      if (first < 0) first = at + i;
      last = at + i;
    }
    at += block.length;
  }
  if (first < 0) return null;
  const margin = Math.round(MARGIN * rate);
  return { from: Math.max(0, first - margin), to: Math.min(at, last + 1 + margin) };
}

/** Samples `from` to `to` of `blocks`, as one array. */
export function joined(blocks, from, to) {
  const out = new Float32Array(Math.max(0, to - from));
  let at = 0;
  for (const block of blocks) {
    const start = Math.max(from, at);
    const end = Math.min(to, at + block.length);
    if (end > start) out.set(block.subarray(start - at, end - at), start - from);
    at += block.length;
  }
  return out;
}
