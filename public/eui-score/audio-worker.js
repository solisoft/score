// The listening of an audio import (audio-import.js analysePcm) in a thread of
// its own, so that the page answers while it lasts and it can be stopped
// (#1204). audio-listen.js starts it, and ends it once it has answered:
//
//   ← { words, locale, base }        the page's language, and where the modules are, first
//   → { ready: true }                its modules are there (else { missing })
//   ← { channels, sampleRate, opts } what to listen to
//   → { progress: [fraction, stage] }, then { analysis } or { error }
//
// Nothing is imported at the top: a message sent before a module's own
// imports are there would be lost. It starts from /isolated/ (#1245), with
// the headers that let ONNX Runtime take several threads: its modules are
// found at `base`, the folder of the page's own.
const V = new URL(import.meta.url).search;
let listening = null;

self.onmessage = async ({ data }) => {
  if (!data.channels) {
    globalThis.EUI_WORDS = data.words;
    globalThis.EUI_WORDS_LOCALE = data.locale;
    try {
      listening = await import(new URL(`audio-import.js${V}`, data.base ?? import.meta.url).href);
      self.postMessage({ ready: true });
    } catch (error) {
      self.postMessage({ missing: error?.message ?? String(error) });
    }
    return;
  }
  try {
    const onProgress = (fraction, stage) => self.postMessage({ progress: [fraction, stage] });
    self.postMessage({ analysis: await listening.analysePcm(data.channels, data.sampleRate, { ...data.opts, onProgress }) });
  } catch (error) {
    self.postMessage({ error: error?.message ?? String(error) });
  }
};
