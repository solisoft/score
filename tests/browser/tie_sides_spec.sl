# The side of the ties (#1128), in a real browser: T ties, Shift+T turns the
# tie under then over, Shift+X turns the ties over, under and back, Format ▸
# Ties under says the same, and X still turns the stems.

const TIE_SOURCE = "{ \\time 4/4 c''2 d'' | e''1 }"

def tie_type_source(text)
  evaluate("(() => { const box = document.querySelector('[data-source]'); box.value = #{JSON.stringify(text)};"
  + " box.dispatchEvent(new Event('input', { bubbles: true })); })()")
  sleep(0.6)
  evaluate("document.querySelector('[data-source]').dispatchEvent(new Event('change', { bubbles: true }))")
  sleep(0.4)
end

def tie_caret_on(token)
  evaluate("(() => { const box = document.querySelector('[data-source]');"
  + " const at = box.value.indexOf(#{JSON.stringify(token)}); box.focus(); box.setSelectionRange(at + 1, at + 1);"
  + " box.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()")
  sleep(0.4)
  evaluate("document.querySelector('.studio-sheet').focus()")
end

def tie_source
  evaluate("document.querySelector('[data-source]').value")
end

describe("Ties turned over or under (#1128), in a browser") do
  test("T ties, Shift+T turns under and over, Shift+X turns, the menu sets, X still turns stems") do
    visit("/playground")
    tie_type_source(TIE_SOURCE)
    tie_caret_on("d''")
    # Untied, Shift+T has no tie to turn: nothing written.
    press("Shift+T")
    sleep(0.4)
    assert_not(tie_source().contains("\\tie"), "no tie, nothing turned")
    press("t")
    sleep(0.4)
    assert_contains(tie_source(), "d''2~")
    press("Shift+T")
    sleep(0.4)
    assert_contains(tie_source(), "\\tieDown d''2~")
    press("Shift+T")
    sleep(0.4)
    assert_contains(tie_source(), "\\tieUp d''2~")
    press("Shift+T")
    sleep(0.4)
    assert_contains(tie_source(), "\\tieDown d''2~")
    # Shift+X: from under to as the voice wants (nothing written), then over.
    press("Shift+X")
    sleep(0.4)
    assert_not(tie_source().contains("\\tie"), "back to the voice's side")
    press("Shift+X")
    sleep(0.4)
    assert_contains(tie_source(), "\\tieUp d''2~")
    # The menu item says the same.
    evaluate("document.querySelector('[data-act=\"tie-side\"][data-dir=\"-1\"]').click()")
    sleep(0.4)
    assert_contains(tie_source(), "\\tieDown d''2~")
    assert_not(tie_source().contains("\\tieUp"), "replaced, not added to")
    # X still turns the stems, and only them.
    press("x")
    sleep(0.4)
    assert_contains(tie_source(), "\\tieDown \\stemUp d''2~")
    assert_no_page_errors()
  end

  test("with nothing selected, Shift+T writes nothing") do
    visit("/playground")
    tie_type_source(TIE_SOURCE)
    evaluate("document.querySelector('.studio-sheet').focus()")
    before = tie_source()
    press("Shift+T")
    sleep(0.4)
    assert_eq(tie_source(), before)
    assert_no_page_errors()
  end
end
