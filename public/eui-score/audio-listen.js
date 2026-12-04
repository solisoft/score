// An audio import's listening, started in a thread of its own (audio-worker.js)
// so that the page does not freeze, and stopped when asked (#1204). A browser
// that cannot start it (no module worker) listens in the page, as before.
//
//   listen(channels, sampleRate, { analyse, onProgress, signal, makeWorker, ...opts })
//     → Promise<the analysis>, as audio-import.js analysePcm answers it
//
// `analyse` is analysePcm, for the page's own listening. `signal` is an
// AbortSignal: aborted, the listening ends at once and its reason is thrown.
// The channels' buffers are handed over: they are empty afterwards.
// Tested by tests/js/audio_listen.test.mjs, with a worker of its own.

const V = new URL(import.meta.url).search;

// From /isolated/ (#1245): served with the site's cross-origin isolation
// headers, which a worker's own script must carry for it to start.
const ownWorker = () => new Worker(new URL(`/isolated/audio-worker.js${V}`, import.meta.url), { type: "module" });

/** A worker whose modules are there, or null when the browser cannot start one. */
async function started(makeWorker, signal) {
  let worker;
  try {
    worker = makeWorker();
  } catch {
    return null;
  }
  const ready = await new Promise((resolve) => {
    worker.onmessage = ({ data }) => resolve(Boolean(data.ready));
    worker.onerror = () => resolve(false);
    signal?.addEventListener("abort", () => resolve(false), { once: true });
    worker.postMessage({ words: globalThis.EUI_WORDS ?? null, locale: globalThis.EUI_WORDS_LOCALE ?? null, base: new URL("./", import.meta.url).href });
  });
  if (ready && !signal?.aborted) return worker;
  worker.terminate();
  return null;
}

export async function listen(channels, sampleRate, { analyse, onProgress = null, signal = null, makeWorker = ownWorker, ...opts }) {
  signal?.throwIfAborted();
  const worker = await started(makeWorker, signal);
  signal?.throwIfAborted();
  if (!worker) return analyse(channels, sampleRate, { ...opts, onProgress, signal });

  let stop = null;
  try {
    return await new Promise((resolve, reject) => {
      stop = () => reject(signal.reason);
      signal?.addEventListener("abort", stop, { once: true });
      worker.onmessage = ({ data }) => {
        if (data.progress) onProgress?.(...data.progress);
        else if (data.analysis) resolve(data.analysis);
        else reject(new Error(data.error));
      };
      worker.onerror = (event) => reject(new Error(event.message || "audio-worker.js"));
      worker.postMessage({ channels, sampleRate, opts }, channels.map((channel) => channel.buffer));
    });
  } finally {
    if (stop) signal?.removeEventListener("abort", stop);
    worker.terminate();
  }
}
