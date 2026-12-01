# Grace notes edited one at a time (#1129), in a real browser: a click on
# one selects it alone and rings it; a letter, ↑, Delete act on it; ← →
# go through the grace notes before the note itself.

const GR_SOURCE = "{ \\time 4/4 \\grace { e'16 f'16 g'16 } c''2 d''2 }"

def gr_open
  visit("/playground")
  wait_for("[data-source]")
  sleep(1)
  evaluate("(() => { const box = document.querySelector('[data-source]'); box.value = #{JSON.stringify(GR_SOURCE)};"
  + " box.dispatchEvent(new Event('input', { bubbles: true })); })()")
  sleep(0.6)
  evaluate("document.querySelector('[data-source]').dispatchEvent(new Event('change', { bubbles: true }))")
  sleep(0.6)
  evaluate("document.querySelector('.studio-sheet').focus()")
end

def gr_text
  evaluate("document.querySelector('[data-source]').value")
end

def gr_sel
  JSON.parse(evaluate("JSON.stringify(document.getElementById('studio').studio.sel)"))
end

# A click on grace note `k` before the first note of the score.
def gr_click(k)
  point = JSON.parse(evaluate("(() => { const st = document.getElementById('studio').studio;"
  + " const svg = document.querySelector('.studio-svg svg').getBoundingClientRect();"
  + " const scale = svg.width / st.view.width;"
  + " const item = st.view.items.find((it) => it.graces?.length);"
  + " const b = item.graces[#{k}].box;"
  + " return JSON.stringify({ x: svg.left + (b[0] + b[2]) / 2 * scale,"
  + " y: svg.top + ((b[1] + b[3]) / 2 - (st.view.y0 ?? 0)) * scale }); })()"))
  for kind in ["pointerdown", "pointerup"]
    evaluate("document.querySelector('.studio-sheet').dispatchEvent(new PointerEvent(#{JSON.stringify(kind)},"
    + " { clientX: #{point["x"]}, clientY: #{point["y"]}, pointerId: 1, bubbles: true, button: 0 }))")
    sleep(0.2)
  end
  sleep(0.3)
end

describe("Grace notes one at a time (#1129), in a browser") do
  test("a click selects one grace note, which the keys edit alone") do
    gr_open()
    gr_click(1)
    assert_eq(gr_sel()["grace"], 1)
    assert(evaluate("Boolean(document.querySelector('.studio-grace-selected'))"), "the grace note is ringed")
    # A letter: f' becomes a'.
    press("a")
    sleep(0.4)
    assert_contains(gr_text(), "\\grace { e'16 a'16 g'16 }")
    # ↑ a step: a' to b'.
    press("ArrowUp")
    sleep(0.4)
    assert_contains(gr_text(), "\\grace { e'16 b'16 g'16 }")
    # The main note did not move.
    assert_contains(gr_text(), "c''2 d''2")
    # Delete takes that one away, and the one before it is selected.
    press("Delete")
    sleep(0.4)
    assert_contains(gr_text(), "\\grace { e'16 g'16 }")
    assert_eq(gr_sel()["grace"], 0)
    assert_no_page_errors()
  end

  test("→ goes from the grace notes to the note, ← back into them") do
    gr_open()
    gr_click(0)
    press("ArrowRight")
    sleep(0.3)
    assert_eq(gr_sel()["grace"], 1)
    press("ArrowRight")
    press("ArrowRight")
    sleep(0.3)
    assert_null(gr_sel()["grace"])
    assert_eq(gr_sel()["t0"], 0)
    press("ArrowLeft")
    sleep(0.3)
    assert_eq(gr_sel()["grace"], 2)
    assert_no_page_errors()
  end
end
