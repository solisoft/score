// A LilyPond \header's fields (#468), read and written as LilyPond reads
// them: a field is a whole word at the header's own level, so `title` is
// never found inside `subtitle`, `subsubtitle` or `pdftitle`, nor inside a
// `\markup { … }`, a string or a `%` comment. A value's escaped quotes stay
// in it. The first \header that names the field gives it.
//
// The server reads them the same way (app/services/score_header.sl);
// tests/fixtures/header_fields.json holds both to the same cases.

const STRING = String.raw`"(?:[^"\\]|\\.)*"`;
const COMMENT = String.raw`%\{[\s\S]*?%\}|%[^\n]*\n|%[^\n]*$`;
// The source in pieces that, put together, give it back.
const CHUNK = new RegExp(`${STRING}|${COMMENT}|\\\\header\\b|[{}]|[^"%\\\\{}]+|[\\s\\S]`, "g");
// A header's body cut finer: strings, comments, commands, words, braces, `=`, spaces, the rest.
const PIECE = new RegExp(`${STRING}|${COMMENT}|\\\\[A-Za-z]+|[A-Za-z][A-Za-z0-9_-]*|[{}=]|\\s+|[^"%A-Za-z{}=\\s\\\\]+|[\\s\\S]`, "g");

const chunksOf = (text) => String(text ?? "").match(CHUNK) ?? [];
const blank = (piece) => piece.trim() === "" || piece.startsWith("%");

function nextPiece(pieces, from) {
  for (let i = from; i < pieces.length; i++) if (!blank(pieces[i])) return i;
  return null;
}

function closing(chunks, open) {
  let depth = 0;
  for (let i = open; i < chunks.length; i++) {
    if (chunks[i] === "{") depth++;
    else if (chunks[i] === "}" && --depth === 0) return i;
  }
  return null;
}

function nextHeader(chunks, from) {
  for (let i = from; i < chunks.length; i++) {
    if (chunks[i] !== "\\header") continue;
    const open = nextPiece(chunks, i + 1);
    if (open !== null && chunks[open] === "{" && closing(chunks, open) !== null) return open;
  }
  return null;
}

function stringOf(pieces, field) {
  let depth = 0;
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (piece === "{") depth++;
    else if (piece === "}") depth--;
    else if (depth === 0 && piece === field) {
      const equals = nextPiece(pieces, i + 1);
      if (equals === null || pieces[equals] !== "=") continue;
      const value = nextPiece(pieces, equals + 1);
      if (value !== null && pieces[value].startsWith('"')) return value;
    }
  }
  return null;
}

function locate(text, field) {
  const chunks = chunksOf(text);
  for (let open = nextHeader(chunks, 0); open !== null; ) {
    const close = closing(chunks, open);
    const pieces = chunks.slice(open + 1, close).join("").match(PIECE) ?? [];
    const at = stringOf(pieces, field);
    if (at !== null) return { before: chunks.slice(0, open + 1).join(""), pieces, at, after: chunks.slice(close).join("") };
    open = nextHeader(chunks, close);
  }
  return null;
}

/** The value of `field` ("title", "composer") in `text`'s \header, its escapes read, or null. */
export function headerField(text, field) {
  const found = locate(text, field);
  return found ? found.pieces[found.at].slice(1, -1).replace(/\\([\s\S])/g, "$1") : null;
}

/**
 * `text` with `field`'s string made `value` (quotes and backslashes left
 * out): in place, else first in its first \header, else in a header of its
 * own on top.
 */
export function withHeaderField(text, field, value) {
  const clean = String(value ?? "").replace(/["\\]/g, "");
  const found = locate(text, field);
  if (found) {
    found.pieces[found.at] = `"${clean}"`;
    return found.before + found.pieces.join("") + found.after;
  }
  const chunks = chunksOf(text);
  const open = nextHeader(chunks, 0);
  if (open === null) return `\\header { ${field} = "${clean}" }\n${text ?? ""}`;
  return `${chunks.slice(0, open + 1).join("")} ${field} = "${clean}"${chunks.slice(open + 1).join("")}`;
}
