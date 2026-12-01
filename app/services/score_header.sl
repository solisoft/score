# A LilyPond \header's fields (#468), read and written as LilyPond reads
# them: a field is a whole word at the header's own level, so `title` is
# never found inside `subtitle`, `subsubtitle` or `pdftitle`, nor inside a
# `\markup { … }`, a string or a `%` comment. A value's escaped quotes
# (`\"`) stay in it. The first \header that names the field gives it.
#
# The editor reads them the same way (public/eui-score/header-fields.js);
# tests/fixtures/header_fields.json holds both to the same cases.

# A string, its escaped quotes inside it.
const SCORE_HEADER_STRING = "\"(?:[^\"\\\\]|\\\\.)*\""
# A comment: `%{ … %}`, or `%` to the end of the line.
const SCORE_HEADER_COMMENT = "%\\{[\\s\\S]*?%\\}|%[^\\n]*\\n|%[^\\n]*$"
# The source cut in pieces that, put together, give it back: strings,
# comments, `\header`, braces, and the text between them.
const SCORE_HEADER_CHUNK = SCORE_HEADER_STRING + "|" + SCORE_HEADER_COMMENT
+ "|\\\\header\\b|[{}]|[^\"%\\\\{}]+|[\\s\\S]"
# A header's body cut finer: strings, comments, commands, words, braces,
# `=`, spaces and the rest.
const SCORE_HEADER_PIECE = SCORE_HEADER_STRING + "|" + SCORE_HEADER_COMMENT
+ "|\\\\[A-Za-z]+|[A-Za-z][A-Za-z0-9_-]*|[{}=]|\\s+|[^\"%A-Za-z{}=\\s\\\\]+|[\\s\\S]"

class ScoreHeader
  # The value of `field` (a plain word: "title", "composer") as written, its
  # escapes read, or nil when no \header gives it as a string.
  static def field(source, field)
    found = ScoreHeader.locate(source, field)
    return nil if found.nil?

    ScoreHeader.unquote(found["pieces"][found["at"]])
  end

  # `source` with `field`'s string made `value` (quotes and backslashes left
  # out), or nil when no \header gives it as a string.
  static def replace(source, field, value)
    found = ScoreHeader.locate(source, field)
    return nil if found.nil?

    pieces = found["pieces"]
    pieces[found["at"]] = "\"#{value.to_s.replace("\"", "").replace("\\", "")}\""
    found["before"] + pieces.join("") + found["after"]
  end

  # `source` with `field = "value"` first in its first \header, or nil when
  # it has none.
  static def insert(source, field, value)
    chunks = ScoreHeader.chunks(source)
    open = ScoreHeader.next_header(chunks, 0)
    return nil if open.nil?

    clean = value.to_s.replace("\"", "").replace("\\", "")
    chunks.slice(0, open + 1).join("") + " #{field} = \"#{clean}\""
    + chunks.slice(open + 1, chunks.length).join("")
  end

  # Whether `source` has a \header (outside strings and comments).
  static def any?(source)
    !ScoreHeader.next_header(ScoreHeader.chunks(source), 0).nil?
  end

  # Where `field`'s string is: the text before its header's body, the body
  # in pieces, which piece, the text from the body's close — or nil.
  static def locate(source, field)
    chunks = ScoreHeader.chunks(source)
    open = ScoreHeader.next_header(chunks, 0)
    while !open.nil?
      close = ScoreHeader.closing(chunks, open)
      pieces = Regex.find_all(SCORE_HEADER_PIECE, chunks.slice(open + 1, close).join("")).map(&:match)
      at = ScoreHeader.string_of(pieces, field)
      unless at.nil?
        return {
          "before": chunks.slice(0, open + 1).join(""),
          "pieces": pieces,
          "at": at,
          "after": chunks.slice(close, chunks.length).join("")
        }
      end

      open = ScoreHeader.next_header(chunks, close)
    end
    nil
  end

  static def chunks(source)
    Regex.find_all(SCORE_HEADER_CHUNK, source.to_s).map(&:match)
  end

  # The index of the `{` opening the first \header from `from` that is
  # closed, or nil.
  static def next_header(chunks, from)
    i = from
    while i < chunks.length
      if chunks[i] == "\\header"
        open = ScoreHeader.next_piece(chunks, i + 1)
        return open if !open.nil? && chunks[open] == "{" && !ScoreHeader.closing(chunks, open).nil?
      end
      i = i + 1
    end
    nil
  end

  # The index of the `}` closing the `{` at `open`, or nil.
  static def closing(chunks, open)
    depth = 0
    i = open
    while i < chunks.length
      if chunks[i] == "{"
        depth = depth + 1
      elsif chunks[i] == "}"
        depth = depth - 1
        return i if depth == 0
      end
      i = i + 1
    end
    nil
  end

  # The index of the string `field = "…"` gives, at the body's own level, or
  # nil. Spaces and comments between the word, `=` and the string are let be.
  static def string_of(pieces, field)
    depth = 0
    i = 0
    while i < pieces.length
      piece = pieces[i]
      depth = depth + ({"{": 1, "}": -1}[piece] ?? 0)
      value = depth == 0 && piece == field ? ScoreHeader.assigned(pieces, i) : nil
      return value unless value.nil?

      i = i + 1
    end
    nil
  end

  # The index of the string the word at `at` is given (`word = "…"`), or nil.
  static def assigned(pieces, at)
    equals = ScoreHeader.next_piece(pieces, at + 1)
    return nil if equals.nil? || pieces[equals] != "="

    value = ScoreHeader.next_piece(pieces, equals + 1)
    return nil if value.nil? || !pieces[value].starts_with?("\"")

    value
  end

  # The index of the first piece from `from` that is neither space nor
  # comment, or nil.
  static def next_piece(pieces, from)
    i = from
    while i < pieces.length
      piece = pieces[i]
      return i unless piece.trim.blank? || piece.starts_with?("%")

      i = i + 1
    end
    nil
  end

  # A LilyPond string's text: its quotes off, `\"` and `\\` read.
  static def unquote(text)
    Regex.replace_all("\\\\([\\s\\S])", text.substring(1, text.length - 1), "${1}")
  end
end
