# ScoreHeader (#468): a \header's field read and written as LilyPond reads
# it, never inside `subtitle`, a comment, a string or a markup.
describe("ScoreHeader") do
  test("reads each field as the editor does: the cases both are held to (tests/fixtures/header_fields.json)") do
    JSON.parse(File.read("tests/fixtures/header_fields.json")).each do |example|
      assert_eq(ScoreHeader.field(example[1], example[2]), example[3], example[0])
    end
  end

  test("writes the title in place, the subtitle and the comments untouched") do
    source = "\\header {\n  % title = \"old\"\n  subtitle = \"Scherzo\"\n  title = \"Wrong\"\n}\n{ c'4 }"
    assert_eq(
      ScoreHeader.replace(source, "title", "Tonnerre et Éclairs"),
      "\\header {\n  % title = \"old\"\n  subtitle = \"Scherzo\"\n  title = \"Tonnerre et Éclairs\"\n}\n{ c'4 }"
    )
    assert_eq(
      ScoreHeader.replace("\\header{title=\"A\"} { c }", "title", "B \"q\" \\"),
      "\\header{title=\"B q \"} { c }"
    )
  end

  test("writes nothing where the field is not a string of a header") do
    assert_null(ScoreHeader.replace("\\header { subtitle = \"S\" }", "title", "T"))
    assert_null(ScoreHeader.replace("{ c'4 }", "title", "T"))
    assert_null(ScoreHeader.insert("% \\header { }\n{ c'4 }", "title", "T"))
    assert_eq(
      ScoreHeader.insert("\\header { composer = \"B\" }", "title", "T"),
      "\\header { title = \"T\" composer = \"B\" }"
    )
  end

  test("knows a header from one in a comment or a string") do
    assert(ScoreHeader.any?("\\header { }"))
    assert_not(ScoreHeader.any?("% \\header { title = \"x\" }\n{ c'4 }"))
    assert_not(ScoreHeader.any?("x = \"\\header { }\"\n{ c'4 }"))
    assert_not(ScoreHeader.any?("\\header { title = \"never closed\""))
  end

  test("reads a long score's title at once") do
    music = "c'4 d' e' f'^\"x\" % a comment\n" * 20000
    started = DateTime.utc.to_unix
    assert_eq(ScoreHeader.field("\\header { subtitle = \"S\" title = \"Long\" }\n{ #{music} }", "title"), "Long")
    assert_null(ScoreHeader.field("{ #{music} }", "title"))
    assert(DateTime.utc.to_unix - started < 3, "read in under three seconds")
  end
end
