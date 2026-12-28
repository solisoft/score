# The embedded score in a real browser (soli test --browser, #834, #840):
# the elements are <score-sheet> and <score-editor>, and their first names,
# <eui-score> and <eui-score-editor>, the same elements — a page that embeds
# them keeps working.

# Waits (`seconds` at most) for a JavaScript condition to hold.
def sheet_wait(condition, seconds = 20)
  tries = 0
  check = "(() => { try { return Boolean(#{condition}); } catch (e) { return false; } })()"
  while tries < seconds * 5 && evaluate(check) != true
    sleep(0.2)
    tries = tries + 1
  end
  assert(tries < seconds * 5, "waited for: #{condition}")
end

# Puts `tag` with `source` on the page (its id probe-`name`), the module loaded, and answers once
# it has engraved: "svg" when it drew a score, else the message it shows.
def sheet_engraved(tag, source, name)
  evaluate("(async () => { const v = JSON.parse(document.getElementById('embed-data').textContent).v;"
  + " await import(`/eui-score/eui-score.js?v=${v}`);"
  + " const el = document.createElement('#{tag}'); el.id = 'probe-#{name}';"
  + " el.textContent = #{JSON.stringify(source)}; document.body.appendChild(el); return 1; })()")
  sheet_wait("document.querySelector('#probe-#{name} > svg, #probe-#{name} > .eui-score-error')")
  evaluate("(() => { const el = document.querySelector('#probe-#{name}');"
  + " return el.querySelector('svg') ? 'svg' : el.textContent; })()")
end

# Puts a <score-sheet> with `source` and `attrs` on the /embed page (its id probe-`name`), waits for its
# score, and lays a 2 px marker, inside the element, over item `item`: `click("#mark-<name>")` then clicks
# that note with the real mouse, and the sheet hears it from the marker. Clicks heard go to
# window.heard_<name>. (Soli 3 refuses to click a marker that clicks go through: it reads as covered.)
def sheet_with_note(source, name, attrs, item)
  visit("/embed")
  evaluate("(async () => { const v = JSON.parse(document.getElementById('embed-data').textContent).v;"
  + " await import(`/eui-score/eui-score.js?v=${v}`);"
  + " const el = document.createElement('score-sheet'); el.id = 'probe-#{name}'; #{attrs}"
  + " el.textContent = #{JSON.stringify(source)}; window.heard_#{name} = [];"
  + " el.addEventListener('noteclick', (e) => window.heard_#{name}.push(e.detail));"
  + " document.body.prepend(el); return 1; })()")
  sheet_wait("document.querySelector('#probe-#{name} > svg')")
  evaluate("(() => { const want = #{item};"
  + " const el = document.getElementById('probe-' + #{JSON.stringify(name)});"
  + " const box = el.querySelector('svg').getBoundingClientRect();"
  + " const was = el.hasAttribute('note-events'); el.setAttribute('note-events', '');"
  + " for (let x = box.left; x < box.right; x += 1) for (let y = box.top; y < box.bottom; y += 1) {"
  + "   const note = el.noteAt(x, y); if (note && note.item === want) {"
  + "     if (!was) el.removeAttribute('note-events');"
  + "     const mark = document.createElement('div'); mark.id = 'mark-' + el.id.slice(6);"
  + "     mark.style.cssText = `position:fixed;left:${x - 1}px;top:${y - 1}px;`"
  + "       + 'width:2px;height:2px';"
  + "     el.appendChild(mark); return 1; } }"
  + " return 0; })()")
  wait_for("#mark-#{name}")
end

describe("<score-sheet>'s notes, for a page that embeds it (#1104)") do
  test("with note-events, a click on a note says which, and marks draws it in its colour") do
    sheet_with_note("{ c'4 d' e' f' }", "click", "el.setAttribute('note-events', '');", 2)
    click("#mark-click")
    sheet_wait("window.heard_click.length === 1")
    assert_eq(evaluate("window.heard_click[0].item"), 2)
    assert_eq(evaluate("window.heard_click[0].kind"), "note")
    assert_eq(evaluate("window.heard_click[0].text"), "e'")
    assert_eq(evaluate("JSON.stringify(window.heard_click[0].span)"), "[9,11]")
    # Over the note, then off the score: notehover says which, then null, and the cursor follows.
    evaluate("(() => { const el = document.getElementById('probe-click');"
    + " const r = document.getElementById('mark-click').getBoundingClientRect();"
    + " window.hovered = []; el.addEventListener('notehover', (e) => window.hovered.push(e.detail && e.detail.text));"
    + " const move = (x) => el.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: r.top + 1 }));"
    + " move(r.left + 1); move(r.left + 1.5); return 1; })()")
    assert_eq(evaluate("JSON.stringify(window.hovered)"), "[\"e'\"]", "once a note, not once a move")
    assert_eq(evaluate("getComputedStyle(document.getElementById('probe-click')).cursor"), "pointer")
    evaluate("document.getElementById('probe-click').dispatchEvent(new PointerEvent('pointerleave'))")
    assert_eq(evaluate("JSON.stringify(window.hovered)"), "[\"e'\",null]")
    assert_eq(evaluate("getComputedStyle(document.getElementById('probe-click')).cursor"), "auto")
    assert_eq(evaluate("document.querySelector('#probe-click > svg').innerHTML.includes('#d33')"), false)
    evaluate("document.getElementById('probe-click').marks = { 2: '#d33' }")
    sheet_wait("document.querySelector('#probe-click > svg').innerHTML.includes('#d33')")
    assert_no_page_errors()
  end

  test("without note-events, a click on a note fires nothing") do
    sheet_with_note("{ c'4 d' e' f' }", "quiet", "", 1)
    click("#mark-quiet")
    sleep(0.3)
    assert_eq(evaluate("window.heard_quiet.length"), 0)
    assert_eq(evaluate("getComputedStyle(document.getElementById('probe-quiet')).cursor"), "auto")
    assert_no_page_errors()
  end

  test("a refused source has no notes to point at") do
    sheet_with_note("{ c'4 d' e' f' }", "gone", "el.setAttribute('note-events', '');", 0)
    # Read first: the message drawn in the score's place takes the marker with it.
    at_note = "document.getElementById('probe-gone').noteAt(...window.gone_at)"
    evaluate("(() => { const r = document.getElementById('mark-gone').getBoundingClientRect();"
    + " window.gone_at = [r.left + 1, r.top + 1]; return 1; })()")
    assert_eq(evaluate("#{at_note}.item"), 0)
    evaluate("document.getElementById('probe-gone').source = \"{ c'4 \\\\nope }\"")
    sheet_wait("document.querySelector('#probe-gone > .eui-score-error')")
    assert_eq(evaluate(at_note), nil)
  end
end

describe("<score-sheet> and its first name (#834)") do
  test("the embed page's scores are <score-sheet> elements, drawn") do
    visit("/embed")
    sheet_wait("document.querySelectorAll('score-sheet > svg').length >= 3")
    assert_eq(evaluate("customElements.get('score-sheet') !== undefined"), true)
    assert_eq(evaluate("document.querySelectorAll('eui-score').length"), 0)
    assert_eq(evaluate("getComputedStyle(document.querySelector('score-sheet')).display"), "block")
    assert_no_page_errors()
  end

  test("<eui-score> is still an element that draws its score, and both refuse alike") do
    visit("/embed")
    assert_eq(sheet_engraved("eui-score", "{ c'4 d' e' f' }", "old"), "svg")
    assert_eq(sheet_engraved("score-sheet", "{ c'4 d' e' f' }", "new"), "svg")
    assert_eq(evaluate("customElements.get('eui-score') !== customElements.get('score-sheet')"), true)
    assert_eq(evaluate("document.querySelector('#probe-old') instanceof customElements.get('score-sheet')"), true)
    refused = sheet_engraved("score-sheet", "{ c'4 \\\\nope }", "refused")
    assert_contains(refused, "score:")
    assert_no_page_errors()
  end

  test("the embed page's editor is a <score-editor>, and <eui-score-editor> is still one (#840)") do
    visit("/embed")
    sheet_wait("document.querySelector('score-editor#embed-editor svg')")
    assert_eq(evaluate("document.querySelectorAll('eui-score-editor').length"), 0)
    assert_eq(evaluate("getComputedStyle(document.querySelector('score-editor')).display"), "block")
    evaluate("(async () => { const v = JSON.parse(document.getElementById('embed-data').textContent).v;"
    + " await import(`/eui-score/eui-score-editor.js?v=${v}`);"
    + " const el = document.createElement('eui-score-editor'); el.id = 'probe-editor';"
    + " el.textContent = \"{ c'4 d' e' f' }\"; document.body.appendChild(el); return 1; })()")
    sheet_wait("document.querySelector('#probe-editor svg')")
    assert_eq(evaluate("document.querySelector('#probe-editor') instanceof customElements.get('score-editor')"), true)
    assert_eq(evaluate("getComputedStyle(document.querySelector('#probe-editor')).display"), "block", "styled alike")
    assert_no_page_errors()
  end
end
