# An audio import's settings changed without listening again (#1213), in the
# app, in a real browser: the import opens as a score of its own, on a new
# page, where what was heard is found again. The listening itself is left out
# (its model is not in the repository): what it answers is put in its place.

const AUDIO_SETTINGS_PASSWORD = "correct horse battery"

# What was heard, written by the import's own module and kept as the import
# keeps it; then its score opened as the app opens one, by its own form.
const AUDIO_HEARD_AND_OPENED = """
(async () => {
  const I = await import('/eui-score/audio-import.js');
  const A = await import('/eui-score/audio-settings.js');
  const chords = [[72, 67, 60, 48], [74, 67, 59, 43], [76, 69, 60, 45], [74, 65, 59, 43]];
  const notes = Array.from({ length: 16 }, (_, b) => chords[b % 4].map((key) => (
    { key, startSec: b * 0.5, endSec: b * 0.5 + 0.45, velocity: 80, struck: 0.9, long: true }))).flat();
  const analysis = { notes, hits: [], kit: false, warnings: [] };
  const choices = { layout: 'piano' };
  const result = I.scoreOf(analysis, { ...A.optionsOf(choices), title: 'Heard' });
  A.keep(sessionStorage, { file: 'heard.mp3', title: 'Heard', analysis, choices, path: null, source: result.source,
    found: { bpm: result.bpm, time: result.time, kind: result.kind } });
  const form = document.querySelector('[data-open-form]');
  form.querySelector('[data-open-source]').value = result.source;
  form.submit();
  return result.bpm;
})()
"""

# The same, the import having asked for the AI's correction (#1242) `ago` ms before.
def audio_heard_and_opened_asking(ago)
  AUDIO_HEARD_AND_OPENED.replace(
    "(async () => {\n",
    "(async () => {\n  sessionStorage.setItem('eui-score:audio-improve', "
    + "JSON.stringify({ at: Date.now() - #{ago}, instruments: 'voice, bass', chords: true }));\n"
  )
end

def audio_ai_open
  evaluate("document.querySelector('[data-ai]').open")
end

# Signs up and in, and opens a score of its own. Answers it.
def audio_settings_start
  email = "audio-settings-#{uuid_v4}@example.com"
  visit("/signup")
  fill_in("#email", email)
  fill_in("#password", AUDIO_SETTINGS_PASSWORD)
  # The form refuses what is sent back within two seconds of being shown.
  sleep(2.2)
  click("form.auth-form button[type=submit]")
  wait_for_text("Check your inbox")
  user = User.find_by("email", email)
  visit("/confirm_email?token=#{user.start_email_confirmation}")
  sleep(0.5)
  unless page_text().contains("Your email address is confirmed")
    again = User.find_by("email", email).start_email_confirmation
    visit("/confirm_email?token=#{again}")
  end
  wait_for_text("Your email address is confirmed")
  login(email, AUDIO_SETTINGS_PASSWORD)
  score = Score.start(user, "\\new Staff { c'1 }")
  visit("/app/scores/#{score._key}")
  wait_for_text("Your changes save themselves")
  score
end

def audio_source
  evaluate("document.querySelector('[data-source]')?.value ?? ''")
end

def audio_open_settings
  evaluate("document.querySelector('[data-act=\"audio-settings\"]').click()")
  sleep(1)
  evaluate("document.querySelector('[data-audio-import]').open")
end

def audio_write_again(layout)
  evaluate("document.querySelector('[data-audio-import-form] [name=layout]').value = '#{layout}'")
  evaluate("document.querySelector('[data-audio-import-go]').click()")
  sleep(1.5)
end

describe("audio import settings, in the app") do
  test("the import's own page finds what was heard; its staves and tempo are written again, and Undo brings it back") do
    first = audio_settings_start()
    # A score that was not imported has no settings to change.
    assert_not(audio_open_settings())
    evaluate(AUDIO_HEARD_AND_OPENED)
    sleep(3)
    assert_not(page_path().ends_with(first._key), "a page of its own: #{page_path()}")
    imported = audio_source()
    assert_contains(imported, "Heard")
    assert(audio_open_settings(), "the settings open on the import's page")
    evaluate("document.querySelector('[data-audio-tempo=\"0.5\"]').click()")
    sleep(0.5)
    audio_write_again("satb")
    again = audio_source()
    assert_contains(again, "Soprano")
    assert_not(again == imported)
    evaluate("document.querySelector('[data-act=\"undo\"]').click()")
    sleep(1)
    assert_eq(audio_source(), imported)
    # A choir on two staves, two voices on each.
    assert(audio_open_settings(), "the settings open again")
    audio_write_again("satb-2")
    choir = audio_source()
    assert_contains(choir, "Soprano, Alto")
    assert_contains(choir, "Tenor, Bass")
    evaluate("document.querySelector('[data-act=\"undo\"]').click()")
    sleep(1)
    assert_eq(audio_source(), imported)
    # Corrected by the AI: without a key of one's own it says so, and sends nothing (#1216).
    assert(audio_open_settings(), "the settings open for the AI's button")
    assert_eq(evaluate("document.querySelector('[data-audio-import-correct]').hidden"), false)
    evaluate("document.querySelector('[data-audio-import-correct]').click()")
    sleep(1)
    assert_eq(evaluate("document.querySelector('[data-audio-import]').open"), false)
    assert_eq(evaluate("document.querySelector('[data-ai]').open"), true)
    assert_contains(
      evaluate("document.querySelector('[data-ai-title]').textContent"),
      "Correct the audio import with Claude"
    )
    assert_contains(evaluate("document.querySelector('[data-ai-about]').textContent"), "the list of notes heard")
    assert_eq(evaluate("document.querySelector('[data-ai-send]').disabled"), true)
    evaluate("document.querySelector('[data-ai]').close()")
    # Read again after the change, it is still that page's.
    sleep(3)
    visit(page_path())
    wait_for_text("Your changes save themselves")
    assert(audio_open_settings(), "after a reload")
    # And no other score's.
    visit("/app/scores/#{first._key}")
    wait_for_text("Your changes save themselves")
    assert_not(audio_open_settings())
  end

  test("Improve with AI, ticked, opens the AI's correction; unticked, stale or elsewhere, it does not (#1242)") do
    first = audio_settings_start()
    # Asked for on a score that was not imported here: nothing opens, and the word is used up.
    evaluate("sessionStorage.setItem('eui-score:audio-improve', JSON.stringify({ at: Date.now() }))")
    visit(page_path())
    wait_for_text("Your changes save themselves")
    sleep(1)
    assert_not(audio_ai_open(), "no import heard on this page")
    assert_null(evaluate("sessionStorage.getItem('eui-score:audio-improve')"))
    # Asked too long ago: the new score's page leaves it.
    evaluate(audio_heard_and_opened_asking(10 * 60 * 1000))
    sleep(3)
    assert_not(page_path().ends_with(first._key), "a page of its own: #{page_path()}")
    assert_not(audio_ai_open(), "a word left long ago")
    # Asked just now: the new score's page opens the correction of the import.
    visit("/app/scores/#{first._key}")
    wait_for_text("Your changes save themselves")
    evaluate(audio_heard_and_opened_asking(0))
    sleep(3)
    assert(audio_ai_open(), "the AI's correction opens on the new score's page")
    assert_contains(
      evaluate("document.querySelector('[data-ai-title]').textContent"),
      "Correct the audio import with Claude"
    )
    assert_contains(evaluate("document.querySelector('[data-ai-about]').textContent"), "the list of notes heard")
    # The instruments and the chords asked, said in the request.
    assert_eq(
      evaluate("document.querySelector('[data-ai-request]').value"),
      "The instruments: voice, bass. Write the chord symbols too, above the melody."
    )
    # No key of one's own: it says so and sends nothing.
    assert_eq(evaluate("document.querySelector('[data-ai-send]').disabled"), true)
    evaluate("document.querySelector('[data-ai]').close()")
    # Written again, the box unticked: the score changes, no AI.
    assert(audio_open_settings(), "the settings open")
    assert_eq(evaluate("document.querySelector('[data-audio-import-improve]').checked"), false)
    assert_eq(evaluate("document.querySelector('[data-audio-import-asks]').hidden"), true, "asks hidden, unticked")
    audio_write_again("satb")
    assert_contains(audio_source(), "Soprano")
    assert_not(audio_ai_open(), "unticked")
    # Ticked: written again, then the AI's correction opens; the choice stays for next time.
    assert(audio_open_settings(), "the settings open again")
    evaluate("(() => { const box = document.querySelector('[data-audio-import-improve]'); box.checked = true; "
    + "box.dispatchEvent(new Event('change')); })()")
    assert_eq(evaluate("document.querySelector('[data-audio-import-asks]').hidden"), false, "asks shown, ticked")
    fill_in("[data-audio-import-form] [name=instruments]", "flute, cello")
    audio_write_again("piano")
    assert_not(audio_source().contains("Soprano"))
    assert(audio_ai_open(), "ticked")
    assert_eq(
      evaluate("document.querySelector('[data-ai-request]').value"),
      "The instruments: flute, cello.",
      "no chords asked"
    )
    assert_null(evaluate("sessionStorage.getItem('eui-score:audio-improve')"))
    # Not a setting of the score: the import keeps none.
    assert_eq(
      evaluate("(async () => (await import('/eui-score/audio-settings.js')).kept(sessionStorage, "
      + "{ path: location.pathname, source: null }).choices.improve ?? 'none')()"),
      "none"
    )
    evaluate("document.querySelector('[data-ai]').close()")
    assert(audio_open_settings(), "and again")
    assert_eq(evaluate("document.querySelector('[data-audio-import-improve]').checked"), true)
    # This import's instruments are found again with its settings.
    assert_eq(evaluate("document.querySelector('[data-audio-import-form] [name=instruments]').value"), "flute, cello")
    assert_eq(evaluate("document.querySelector('[data-audio-import-form] [name=chords]').checked"), false)
    evaluate("localStorage.removeItem('eui-score:audio-improve-choice')")
  end
end
