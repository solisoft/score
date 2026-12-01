# The words' font (#1028), in a real browser (soli test --browser): chosen in
# File ▸ Score properties, written in the text's \paper as LilyPond names its
# roman font, the score redrawn in it, found again on reopening, undone in one
# step; a font the menu does not offer, named by the text, shown as itself.

const TF_SOURCE = "\\header { title = \"Le Ménétrier\" composer = \"Trad.\" }\n"
+ "\\new Staff { \\time 3/4 c''4 d'' e'' | f''2. }\n\\addlyrics { Voi -- ci la chan }\n"

# The playground opened on `source`, the score focused.
def tf_open(source)
  visit("/playground")
  wait_for("[data-source]")
  sleep(1)
  evaluate("(() => { const box = document.querySelector('[data-source]'); box.value = #{JSON.stringify(source)};"
  + " box.dispatchEvent(new Event('input', { bubbles: true })); })()")
  sleep(0.6)
  evaluate("document.querySelector('[data-source]').dispatchEvent(new Event('change', { bubbles: true }))")
  sleep(0.6)
end

def tf_text
  evaluate("document.querySelector('[data-source]').value")
end

# File ▸ Score properties, as a click opens it.
def tf_properties
  click(".studio-dropdown:first-child > summary")
  click(".studio-dropdown-items [data-act=\"properties\"]")
  sleep(0.3)
end

def tf_font
  evaluate("document.querySelector('[data-properties] [data-field=\"text-font\"]').value")
end

# Chooses `font` in the menu, as a pick does.
def tf_choose(font)
  evaluate("(() => { const field = document.querySelector('[data-properties] [data-field=\"text-font\"]');"
  + " field.value = #{JSON.stringify(font)}; field.dispatchEvent(new Event('change', { bubbles: true })); })()")
  sleep(0.6)
end

# The drawn score, its ids aside: what the words' letters change.
def tf_drawing
  evaluate("document.querySelector('.studio-sheet svg').innerHTML.replace(/\\bes\\d+-/g, '')")
end

describe("The words' font (#1028)") do
  test("chosen in Score properties: written in \\paper, drawn, found again, undone in one step") do
    tf_open(TF_SOURCE)
    before = tf_text()
    drawn = tf_drawing()
    tf_properties
    assert_eq(tf_font(), "TeX Gyre Schola")
    tf_choose("TeX Gyre Pagella")
    assert_contains(tf_text(), "property-defaults.fonts.serif = \"TeX Gyre Pagella\"")
    assert_ne(tf_drawing(), drawn, "the words drawn in Pagella")
    # Closed and opened again: Pagella.
    click("[data-properties-close]")
    sleep(0.2)
    tf_properties
    assert_eq(tf_font(), "TeX Gyre Pagella")
    # Back to the engraver's own: nothing written.
    tf_choose("TeX Gyre Schola")
    assert_not(tf_text().contains("fonts"))
    tf_choose("TeX Gyre Termes")
    assert_contains(tf_text(), "property-defaults.fonts.serif = \"TeX Gyre Termes\"")
    click("[data-properties-close]")
    sleep(0.2)
    evaluate("document.querySelector('.studio-sheet').focus()")
    press("Ctrl+z")
    sleep(0.6)
    press("Ctrl+z")
    sleep(0.6)
    press("Ctrl+z")
    sleep(0.6)
    assert_eq(tf_text(), before)
    assert_eq(tf_drawing(), drawn)
    assert_no_page_errors()
  end

  test("a font the text names and the menu does not offer is shown as itself, and kept") do
    tf_open("\\paper { property-defaults.fonts.serif = \"Comic Sans MS\" }\n" + TF_SOURCE)
    tf_properties
    assert_eq(tf_font(), "other")
    assert_contains(
      evaluate("document.querySelector('[data-properties] [data-field=\"text-font\"] [data-other]').textContent"),
      "Other: Comic Sans MS"
    )
    assert_contains(tf_text(), "Comic Sans MS")
    # Another font chosen replaces it; the menu has no stranger left.
    tf_choose("TeX Gyre Termes")
    assert_not(tf_text().contains("Comic Sans MS"))
    assert_eq(
      evaluate("document.querySelectorAll('[data-properties] [data-field=\"text-font\"] [data-other]').length"),
      0
    )
    assert_no_page_errors()
  end
end
