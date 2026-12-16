describe("Application helpers") do
  test("shortens only long labels and preserves the rest of a name") do
    assert_eq(truncate_text("Voice", 5, "..."), "Voice")
    assert_eq(truncate_text("Violoncello", 6, "..."), "Vio...")
    assert_eq(capitalize(""), "")
    assert_eq(capitalize("mIDI"), "MIDI")
  end

  test("uses singular only for one") do
    assert_eq(pluralize(1, "staff", "staves"), "1 staff")
    assert_eq(pluralize(2, "staff", "staves"), "2 staves")
    assert_eq(pluralize_simple(1, "bar"), "1 bar")
    assert_eq(pluralize_simple(0, "bar"), "0 bars")
  end

  test("accepts web, mail and relative links including colons after a path, query or fragment") do
    for url in [
      "https://example.com",
      "HTTP://example.com",
      "mailto:a@example.com",
      "/app",
      "#top",
      "?page=1",
      "part/a:b",
      "part?at=1:2",
      "part#bar:1"
    ]
      assert_eq(link_to("Go", url), "<a href=\"#{url}\">Go</a>")
    end
  end

  test("refuses custom schemes and escapes link text, attributes and classes") do
    for url in ["JaVaScript:void(0)", "data:text/plain,x", "file:///tmp/x"]
      assert_eq(link_to("<Go>", url), "<a href=\"#\">&lt;Go&gt;</a>")
    end
    assert_eq(link_to_class("A&B", "/?a=1&b=2", "a\"b"), "<a href=\"/?a=1&amp;b=2\" class=\"a&quot;b\">A&amp;B</a>")
  end
end
