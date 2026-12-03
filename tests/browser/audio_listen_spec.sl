# An audio import's listening in a thread of its own (#1204), in a real
# browser and under the site's content policy. Its model is not in the
# repository, so the worker is asked for what needs none: a silent recording,
# refused in its own words.

const AUDIO_LISTEN_IN_WORKER = """
(async () => {
  const { listen } = await import('/eui-score/audio-listen.js');
  const analyse = () => { throw new Error('in the page'); };
  try {
    await listen([new Float32Array(22050)], 22050, { analyse });
  } catch (error) {
    return error.message;
  }
})()
"""

# A recording of a second, as the file menu takes one.
const AUDIO_LISTEN_CHOOSE_FILE = """
(() => {
  const rate = 8000;
  const bytes = new DataView(new ArrayBuffer(44 + rate * 2));
  const text = (at, word) => [...word].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); bytes.setUint32(4, 36 + rate * 2, true); text(8, 'WAVEfmt ');
  bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true);
  bytes.setUint32(24, rate, true); bytes.setUint32(28, rate * 2, true);
  bytes.setUint16(32, 2, true); bytes.setUint16(34, 16, true); text(36, 'data');
  bytes.setUint32(40, rate * 2, true);
  const held = new DataTransfer();
  held.items.add(new File([bytes.buffer], 'second.wav', { type: 'audio/wav' }));
  const input = document.querySelector('[data-act="open-audio"]');
  input.files = held.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
})()
"""

# A worker that never answers, in the place of the import's own.
const AUDIO_LISTEN_HANGS = """
(() => {
  window.ended = 0;
  window.Worker = class {
    postMessage(data) { if (!data.channels) setTimeout(() => this.onmessage({ data: { ready: true } }), 0); }
    terminate() { window.ended += 1; }
  };
})()
"""

def audio_listen_status
  evaluate("document.querySelector('[data-audio-import-status]').textContent")
end

def audio_listen_is_open
  evaluate("document.querySelector('[data-audio-import]').open")
end

describe("audio import, listening in a thread of its own") do
  test("the worker starts under the content policy and answers") do
    visit("/playground")
    sleep(2)
    assert_eq(evaluate(AUDIO_LISTEN_IN_WORKER), "This audio file is silent.")
  end

  test("Cancel stops the listening and leaves the dialog; Cancel again closes it") do
    visit("/playground")
    sleep(2)
    before = evaluate("document.querySelector('[data-source]').value")
    evaluate(AUDIO_LISTEN_HANGS)
    evaluate(AUDIO_LISTEN_CHOOSE_FILE)
    sleep(1)
    assert(audio_listen_is_open(), "asked how")
    evaluate("document.querySelector('[data-audio-import-go]').click()")
    sleep(2)
    assert(evaluate("document.querySelector('[data-audio-import-go]').disabled"), "listening")
    assert_eq(evaluate("window.ended"), 0)
    evaluate("document.querySelector('[data-audio-import] .studio-new-actions [data-audio-import-close]').click()")
    sleep(0.5)
    assert_eq(evaluate("window.ended"), 1)
    assert_contains(audio_listen_status(), "Stopped")
    assert(audio_listen_is_open(), "its settings left to try others")
    assert_not(evaluate("document.querySelector('[data-audio-import-go]').disabled"))
    assert_eq(evaluate("document.querySelector('[data-source]').value"), before)
    evaluate("document.querySelector('[data-audio-import] .studio-new-actions [data-audio-import-close]').click()")
    sleep(0.5)
    assert_not(audio_listen_is_open())
  end
end
