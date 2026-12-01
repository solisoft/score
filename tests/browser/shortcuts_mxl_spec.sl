# Comfort (#1030), in a real browser: the score saved as a compressed
# MusicXML file (.mxl) that opens again; and a key of one's own given to an
# action in the shortcuts sheet — pressed, refused when the key is taken,
# kept in this browser, on the account when signed in, and given back.

const MXL_SOURCE = "\\header { title = \"Petite valse\" }\n{ \\time 3/4 c''4 d'' e'' | f''2. | e''4 d'' c'' | g''2. }"

# Where the editor's screenshots go when SCORE_CAPTURES names a folder (#1030).
def mxl_capture(name)
  folder = getenv("SCORE_CAPTURES").to_s
  screenshot("#{folder}/#{name}") unless folder.blank?
end

def mxl_type_source(text)
  evaluate("(() => { const box = document.querySelector('[data-source]'); box.value = #{JSON.stringify(text)};"
  + " box.dispatchEvent(new Event('input', { bubbles: true })); })()")
  sleep(0.6)
  evaluate("document.querySelector('[data-source]').dispatchEvent(new Event('change', { bubbles: true }))")
  sleep(0.4)
end

def mxl_caret_on(token)
  evaluate("(() => { const box = document.querySelector('[data-source]');"
  + " const at = box.value.indexOf(#{JSON.stringify(token)}); box.focus(); box.setSelectionRange(at + 1, at + 1);"
  + " box.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()")
  sleep(0.4)
  evaluate("document.querySelector('.studio-sheet').focus()")
end

def mxl_open_keys
  wait_for("[data-keys-rebind] li")
  evaluate("document.querySelector('.studio-sheet').focus()")
  press("?")
  sleep(0.3)
  evaluate("document.querySelector('[data-keys-custom]').open = true")
end

def mxl_said
  evaluate("document.querySelector('[data-keys-said]').textContent")
end

describe("Comfort (#1030), in a browser") do
  test("the score saves as a compressed MusicXML file, which opens again") do
    visit("/playground")
    mxl_type_source(MXL_SOURCE)
    # Saved: the download's name and its bytes, caught as the link is clicked.
    evaluate("(() => { HTMLAnchorElement.prototype.click = function () { window.saved = this.download;"
    + " fetch(this.href).then((r) => r.arrayBuffer())"
    + ".then((b) => { window.savedBytes = [...new Uint8Array(b)]; }); }; })()")
    click(".studio-dropdown summary")
    sleep(0.2)
    mxl_capture("1030-file-menu.png")
    evaluate("document.querySelector('.studio-dropdown').open = false")
    evaluate("document.querySelector('[data-act=\"save-mxl\"]').click()")
    sleep(0.8)
    assert_eq(evaluate("window.saved"), "petite-valse.mxl")
    assert_eq(evaluate("window.savedBytes.slice(0, 2)"), [80, 75], "a zip: PK")
    back = evaluate("(async () => { const X = await import('/eui-score/musicxml.js');"
    + " return X.fromMusicXML(await X.unzipMxl(new Uint8Array(window.savedBytes))).source; })()")
    assert_contains(back, "title = \"Petite valse\"")
    assert_contains(back, "\\time 3/4")
    # Opened as a file, as one from another program would be.
    evaluate("(() => { const input = document.querySelector(\"[data-act='open']\"); const files = new DataTransfer();"
    + " files.items.add(new File([new Uint8Array(window.savedBytes)], 'again.mxl')); input.files = files.files;"
    + " input.dispatchEvent(new Event('change', { bubbles: true })); })()")
    wait_for_text("again.mxl opened.")
    assert_contains(evaluate("document.querySelector('[data-source]').value"), "title = \"Petite valse\"")
    assert_no_page_errors()
  end

  test("an action given a key of its own answers to it, its usual key let go, and gets it back") do
    visit("/playground")
    mxl_type_source(MXL_SOURCE)
    mxl_open_keys()
    click("[data-rebind=\"tie\"]")
    assert_contains(mxl_said(), "Press the keys")
    press("y")
    sleep(0.3)
    assert_contains(mxl_said(), "tie: Y now.")
    assert_eq(evaluate("document.querySelector('[data-rebind-row=\"tie\"] kbd').textContent"), "Y")
    assert_contains(evaluate("document.querySelector('[data-keys-list]').textContent"), "tie: now Y")
    assert_eq(evaluate("localStorage.getItem('score:shortcuts')"), "{\"tie\":\"Y\"}")
    # A key already doing something is refused, and said; nothing changes.
    click("[data-rebind=\"slur\"]")
    press("g")
    sleep(0.2)
    assert_contains(mxl_said(), "G already does: write a note")
    assert_eq(evaluate("document.querySelector('[data-rebind-row=\"slur\"] kbd').textContent"), "S")
    evaluate("document.querySelector('[data-keys-said]').scrollIntoView({ block: 'center' })")
    mxl_capture("1030-shortcuts-refused.png")
    evaluate("[...document.querySelectorAll('[data-keys-list] dt')]"
    + ".find((dt) => dt.textContent === 'T / Shift+T / S / Shift+S')"
    + ".scrollIntoView({ block: 'center' })")
    mxl_capture("1030-shortcuts-sheet.png")
    press("Escape")
    sleep(0.2)
    assert(evaluate("document.querySelector('[data-keys]').open"), "Esc while waiting leaves the sheet open")
    assert_contains(mxl_said(), "Left as it was.")
    press("Escape")
    sleep(0.2)
    assert_not(evaluate("document.querySelector('[data-keys]').open"))
    # On the score: Y ties, T no longer does.
    mxl_caret_on("c''4")
    press("t")
    sleep(0.4)
    assert_not(evaluate("document.querySelector('[data-source]').value").contains("~"), "T no longer ties")
    press("y")
    sleep(0.4)
    assert_contains(evaluate("document.querySelector('[data-source]').value"), "c''4~")
    # The menus show the key of one's own.
    assert_eq(evaluate("document.querySelector('.studio-dropdown-items [data-act=\"tie\"] kbd').textContent"), "Y")
    # Given back, all at once.
    mxl_open_keys()
    click("[data-keys-reset-all]")
    sleep(0.3)
    assert_contains(mxl_said(), "Every action has its usual key back.")
    assert_null(evaluate("localStorage.getItem('score:shortcuts')"))
    assert_eq(evaluate("document.querySelector('.studio-dropdown-items [data-act=\"tie\"] kbd').textContent"), "T")
    assert_no_page_errors()
  end

  test("signed in, the keys are kept on the account and open with the next page") do
    user = User.new()
    user.email = "keys-#{uuid_v4}@example.com"
    user.set_password("correct horse battery")
    user.confirmed_at = DateTime.utc.to_unix
    user.save
    login(user.email, "correct horse battery")
    score = Score.start(User.find(user._key), Score.blank_source("Keys of my own"))
    visit("/app/scores/#{score._key}")
    wait_for(".studio-sheet svg")
    wait_for("[data-keys-rebind] li")
    mxl_open_keys()
    click("[data-rebind=\"play\"]")
    press("F2")
    sleep(0.8)
    assert_contains(mxl_said(), "F2 now.")
    assert_eq(EditorShortcuts.of(User.find(user._key)), {"play": "F2"})
    evaluate("localStorage.clear()")
    visit("/app/scores/#{score._key}")
    wait_for(".studio-sheet svg")
    mxl_open_keys()
    assert_eq(evaluate("document.querySelector('[data-rebind-row=\"play\"] kbd').textContent"), "F2")
    mxl_capture("1030-shortcuts-account.png")
    assert_no_page_errors()
  end
end
