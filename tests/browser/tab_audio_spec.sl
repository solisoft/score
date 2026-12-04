# The sound of another tab (#1243), in a real browser: File ▸ Import the
# sound of a tab… records what a shared tab plays and hands it to the audio
# import. The browser's own question (which tab) cannot be answered by a
# test, so the page is given a tab of its own making: a tone that starts
# after `silence` seconds (none when -1), with a picture, as a tab shares them.

def tab_audio_shared(silence)
  "(() => { window.madeFiles = []; const F = window.File; "
  + "window.File = class extends F { constructor(...a) { super(...a); window.madeFiles.push(this); } }; "
  + "navigator.mediaDevices.getDisplayMedia = async (options) => { window.tabAsked = options; "
  + "const ctx = new AudioContext(); await ctx.resume(); window.tabRate = ctx.sampleRate; "
  + "const out = ctx.createMediaStreamDestination(); const tone = ctx.createOscillator(); "
  + "tone.frequency.value = 440; const gain = ctx.createGain(); gain.gain.value = 0; "
  + "if (#{silence} >= 0) gain.gain.setValueAtTime(0.5, ctx.currentTime + #{silence}); "
  + "tone.connect(gain).connect(out); tone.start(); "
  + "const picture = document.createElement('canvas').captureStream(1).getVideoTracks(); "
  + "window.tabStream = new MediaStream([...out.stream.getAudioTracks(), ...picture]); "
  + "return window.tabStream; }; })()"
end

def tab_audio_open
  visit("/playground")
  sleep(2)
end

def tab_audio_menu
  evaluate("document.querySelector('[data-act=\"audio-tab\"]').click()")
  sleep(0.3)
end

def tab_audio_status
  evaluate("document.querySelector('[data-tab-audio-status]').textContent")
end

def tab_audio_is_open
  evaluate("document.querySelector('[data-tab-audio]').open")
end

def tab_audio_import_is_open
  evaluate("document.querySelector('[data-audio-import]').open")
end

# Whether every track of the shared tab has stopped: the sharing is over.
def tab_audio_let_go
  evaluate("window.tabStream.getTracks().every((t) => t.readyState === 'ended')")
end

describe("the sound of a tab") do
  test("recorded from its first sound, stopped by the button, then handed to the audio import") do
    tab_audio_open()
    evaluate(tab_audio_shared(1.5))
    tab_audio_menu()
    assert(tab_audio_is_open(), "the dialog says how first")
    assert_contains(tab_audio_status(), "")
    click("[data-tab-audio-start]")
    sleep(0.5)
    # The browser was asked for a tab with its sound, raw, and not this one.
    assert_eq(evaluate("window.tabAsked.audio.echoCancellation"), false)
    assert_eq(evaluate("window.tabAsked.selfBrowserSurface"), "exclude")
    assert_contains(tab_audio_status(), "Play the music in that tab")
    assert_eq(evaluate("document.querySelector('[data-tab-audio-start]').hidden"), true)
    sleep(2.5)
    assert_contains(tab_audio_status(), "Recording the tab… 0:0")
    click("[data-tab-audio-stop]")
    sleep(1)
    assert_not(tab_audio_is_open())
    assert(tab_audio_import_is_open(), "the audio import asks how to write it")
    assert_match(
      evaluate("document.querySelector('[data-audio-import-file]').textContent"),
      "^Sound of a tab [0-9]{2}-[0-9]{2}\\.wav$"
    )
    assert(tab_audio_let_go(), "the tab no longer shared")
    # Kept from the first sound (1.5 s in): about a second and a half, not three.
    seconds = evaluate("(window.madeFiles.at(-1).size - 44) / 2 / window.tabRate")
    assert_gt(seconds, 1.0)
    assert_lt(seconds, 2.3)
  end

  test("sharing stopped from the browser's bar imports what was heard; silence alone is not imported") do
    tab_audio_open()
    evaluate(tab_audio_shared(0))
    tab_audio_menu()
    click("[data-tab-audio-start]")
    sleep(2)
    evaluate("window.tabStream.getAudioTracks()[0].dispatchEvent(new Event('ended'))")
    sleep(1)
    assert(tab_audio_import_is_open(), "imported when the sharing ends")
    assert(tab_audio_let_go())
    evaluate("document.querySelector('[data-audio-import]').close()")
    # A tab that plays nothing.
    evaluate(tab_audio_shared(-1))
    tab_audio_menu()
    assert_eq(tab_audio_status(), "", "a new recording starts clean")
    click("[data-tab-audio-start]")
    sleep(1.5)
    assert_contains(tab_audio_status(), "Play the music in that tab")
    click("[data-tab-audio-stop]")
    sleep(0.5)
    assert(tab_audio_is_open(), "left open to try again")
    assert_contains(tab_audio_status(), "Nothing was heard from the tab")
    assert_not(tab_audio_import_is_open())
    assert_eq(evaluate("document.querySelector('[data-tab-audio-start]').hidden"), false)
    assert(tab_audio_let_go())
  end

  test("cancelled, refused, without sound or not possible here: nothing is imported, and it says why") do
    tab_audio_open()
    before = evaluate("document.querySelector('[data-source]').value")
    # Cancelled while recording: dropped, the tab let go.
    evaluate(tab_audio_shared(0))
    tab_audio_menu()
    click("[data-tab-audio-start]")
    sleep(1.5)
    evaluate("document.querySelector('[data-tab-audio] .studio-new-actions [data-tab-audio-close]').click()")
    sleep(1)
    assert_not(tab_audio_is_open())
    assert_not(tab_audio_import_is_open())
    assert(tab_audio_let_go(), "cancelled: the tab let go")
    assert_eq(evaluate("window.madeFiles.length"), 0, "nothing recorded kept")
    # Refused in the browser's question.
    evaluate("navigator.mediaDevices.getDisplayMedia = async () => { "
    + "throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }); }")
    tab_audio_menu()
    click("[data-tab-audio-start]")
    sleep(0.5)
    assert_contains(tab_audio_status(), "No tab was shared")
    # A tab shared without its sound: let go.
    evaluate("navigator.mediaDevices.getDisplayMedia = async () => { "
    + "window.tabStream = document.createElement('canvas').captureStream(1); return window.tabStream; }")
    click("[data-tab-audio-start]")
    sleep(0.5)
    assert_contains(tab_audio_status(), "shared without its sound")
    assert(tab_audio_let_go(), "the picture let go too")
    # A browser that cannot share a tab.
    evaluate("delete navigator.mediaDevices.getDisplayMedia; "
    + "Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: undefined })")
    click("[data-tab-audio-start]")
    sleep(0.5)
    assert_contains(tab_audio_status(), "cannot share the sound of a tab")
    assert_not(tab_audio_import_is_open())
    assert_eq(evaluate("document.querySelector('[data-source]').value"), before)
  end
end
