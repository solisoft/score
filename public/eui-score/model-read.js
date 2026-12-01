// eui-score's parse of a source read back into the model (`fromParsed`),
// and the settings line it keeps (`readMeta`).
//
// One of the modules score-model.js gathers (#1101): a module only imports
// the ones under it, in this order — music, score, write, parts, read, play
// (what score-model-lite.js gathers for a page that reads and plays a
// score), then layout, staves, edit, perform (the editor's). The modules
// were cut out of one file by section, each declaration kept beside what
// uses it lowest down; no DOM in any of them.

const V = new URL(import.meta.url).search;
const [
  {
    ARPEGGIO_READ, CLEF_SHAPES, HAIRPIN_WORDS, PEDALS, SCRIPTS, TREMOLO_PAIRS, WHOLE, barAt, barStart, isChordSymbol,
    isLower, keyChanges, notated, starts, ticksOf,
  },
  {
    DRUMS, MODES, MORE_DRUMS, barLength, barsOf, changeAt, drumPitch, ensureLength, isBarLine, isOddBar, lengthOf,
    makeEvent, modeAt, newId, nextBarLine, pieces, rests, scoreKeyAt, setChange, timeAt,
  },
  {
    AFTER_GRACE_AT, COMBINE_MODES, JUMPS, KEPT_SIZES, MARKERS, MAX_SYSTEMS_PER_PAGE, PAGE_LINES, balancedEnd,
    blockEnd, combineModeIn, combineModes, commandAt, eventTimes, figureLine, handBeams, keptCommands, lettersOf,
    lineTuplets, lyricMarkups, markupEnd, melismata, pitchEnd, postMarkups, postTweaks, schemeEnd, skipBlank,
    sounding, staffLanes, stringEnd, symbolOfChordmode, symbolOfName, timeChanges, valueEnd, voiceLanes,
  },
  {
    concertFromText, paperFrom, withoutSettings,
  },
] = await Promise.all([
  /** @type {Promise<typeof import("./model-music.js")>} */ (import(`./model-music.js${V}`)),
  /** @type {Promise<typeof import("./model-score.js")>} */ (import(`./model-score.js${V}`)),
  /** @type {Promise<typeof import("./model-write.js")>} */ (import(`./model-write.js${V}`)),
  /** @type {Promise<typeof import("./model-parts.js")>} */ (import(`./model-parts.js${V}`)),
]);

/** A lane's marker `field`, kept only where it changes. */
export function tidyMarkers(staff, field) {
  let now = MARKERS[field];
  for (const ev of staff.events) {
    if (ev[field] == null) continue;
    if (ev[field] === now) delete ev[field];
    else now = ev[field];
  }
}

// ---- Notes drawn on the other staff -----------------------------------------------
//
// `\change Staff = "down"`: a note of one staff drawn on another — a piano's
// right hand reaching into the bass staff. `ev.cross` is the id of the staff
// it is drawn on (`staff.id`, `\new Staff = "down"`); it sounds, and is
// edited, in its own staff. Each bar is written starting and ending on its
// own staff, so the voices of a bar never inherit another's change.

/** A staff id no staff has yet: "up" and "down" for a piano's two staves, else "staffN". */
function freshStaffId(score, u) {
  const taken = new Set(score.staves.map((x) => x.id).filter(Boolean));
  const lanes = staffLanes(score);
  const n = lanes.indexOf(u);
  const brace = (score.groups ?? []).find((g) => g.kind === "brace" && g.last === g.first + 1 && (g.first === n || g.last === n));
  const piano = brace ?? (score.group === "brace" && lanes.length === 2 ? { first: 0 } : null);
  const wanted = piano ? (n === piano.first ? "up" : "down") : `staff${n + 1}`;
  let id = wanted;
  for (let k = 2; taken.has(id); k++) id = `${wanted}${k}`;
  return id;
}

/** Staff `u`'s id, given one when it has none. */
export function staffId(score, u) {
  const staff = score.staves[u];
  staff.id ||= freshStaffId(score, u);
  return staff.id;
}

export function putSyllable(ev, verse, syllable) {
  if (verse === 1) {
    ev.lyric = syllable;
    return;
  }
  ev.verses = [...(ev.verses ?? [])];
  while (ev.verses.length < verse - 1) ev.verses.push(null);
  ev.verses[verse - 2] = syllable;
  while (ev.verses.length && !ev.verses[ev.verses.length - 1]) ev.verses.pop();
}

// ---- Repeats ---------------------------------------------------------------------------------
//
// A repeat is bars, the same on every staff: `from` and `to` its body, and
// `endings` the length in bars of each ending after it ("1.", "2."…).

/** The repeats read from the signs the parser met, in bars; null when they do not nest as repeats do. */
function repeatsFrom(signs) {
  const out = [];
  let open = null;
  let endings = null;
  let volta = null;
  const close = () => {
    if (open === null) return;
    // Played more times than its endings say: \\repeat volta 3.
    out.push({ from: open.from, to: open.to, endings: endings ?? [], ...(open.times > Math.max(2, (endings ?? []).length) ? { times: open.times } : {}) });
    open = null;
    endings = null;
  };
  for (const { mark, at, times } of signs) {
    if (mark === "start") {
      if (open && open.to === null) return null;
      close();
      open = { from: at, to: null, times };
    } else if (mark === "end") {
      // A repeat's body ends here — unless an ending is running, whose own end it is.
      if (volta !== null) continue;
      if (!open) open = { from: 0, to: null };
      if (open.to === null) open.to = at - 1;
      if (!endings) close();
    } else if (mark === "volta") {
      if (!open) return null;
      if (open.to === null) open.to = at - 1;
      endings ??= [];
      volta = at;
    } else if (mark === "volta-end") {
      if (volta === null) return null;
      endings.push(at - volta);
      volta = null;
    }
  }
  close();
  return out.every((r) => r.to >= r.from && r.endings.every((n) => n > 0)) ? out : null;
}

// ---- Chord diagrams ---------------------------------------------------------------------
//
// `^\markup \fret-diagram "6-x;5-3;4-2;3-o;2-1;1-o;"` over a note: `ev.fret`
// is its shape as eui-score keeps it, each string from the low E ("x;3;2;o;1;o;"),
// and a barre after it ("|6-1-1"); `ev.fretBelow` when it stands under the staff.

export const FRET_MARK = "\u0001fret:";
/** The fields a header or a footer may name: the header's, and the page's number. */
export const PAGE_FIELDS = ["title", "subtitle", "composer", "arranger", "poet", "piece", "opus", "instrument", "copyright", "page"];

/** LilyPond's tokens: strings, braces, commands, Scheme (#'header:title, #4), words; comments skipped. */
function markupTokens(text) {
  const out = [];
  const re = /%\{[\s\S]*?%\}|%[^\n]*|"((?:[^"\\]|\\.)*)"|([{}])|\\([A-Za-z-]+)|#'?([^\s{}"]*)|([^\s{}"\\#%]+)/g;
  for (const m of text.matchAll(re)) {
    const at = m.index;
    const end = at + m[0].length;
    if (m[1] != null) out.push({ t: "str", v: m[1].replace(/\\(.)/g, "$1"), at, end });
    else if (m[2]) out.push({ t: m[2], at, end });
    else if (m[3]) out.push({ t: "cmd", v: m[3], at, end });
    else if (m[4] != null) out.push({ t: "scheme", v: m[4], at, end });
    else if (m[5]) out.push({ t: "word", v: m[5], at, end });
  }
  return out;
}

/** Where the item at `i` ends (the index after it), read leniently. */
function itemEnd(toks, i) {
  const t = toks[i];
  if (!t) return i;
  if (t.t === "{") {
    let depth = 0;
    for (let j = i; j < toks.length; j++) {
      if (toks[j].t === "{") depth++;
      else if (toks[j].t === "}" && --depth === 0) return j + 1;
    }
    return toks.length;
  }
  if (t.t === "cmd") {
    let j = i + 1;
    while (toks[j]?.t === "scheme") j++;
    // Those that take no markup after their Scheme.
    if (["null", "fromproperty", "hspace", "vspace"].includes(t.v)) return j;
    return toks[j] && toks[j].t !== "}" ? itemEnd(toks, j) : j;
  }
  return i + 1;
}

/** The item at `i` as a cell's words, or null when it says what the model does not write. */
function cellOf(toks, i, end) {
  const t = toks[i];
  if (!t || i >= end) return null;
  if (t.t === "str" || t.t === "word") return /[{}]/.test(t.v) ? null : t.v;
  if (t.t === "cmd" && t.v === "null") return "";
  if (t.t === "cmd" && t.v === "fromproperty") {
    const [group, name] = String(toks[i + 1]?.v ?? "").split(":");
    if (group === "page" && name === "page-number-string") return "{page}";
    return group === "header" && PAGE_FIELDS.includes(name) && name !== "page" ? `{${name}}` : null;
  }
  const joined = (from, sep) => {
    if (toks[from]?.t !== "{") return cellOf(toks, from, itemEnd(toks, from));
    const parts = [];
    for (let j = from + 1; j < itemEnd(toks, from) - 1; j = itemEnd(toks, j)) {
      const part = cellOf(toks, j, itemEnd(toks, j));
      if (part == null) return null;
      parts.push(part);
    }
    return parts.join(sep);
  };
  if (t.t === "{") return joined(i, " ");
  if (t.t === "cmd" && t.v === "concat") return joined(i + 1, "");
  if (t.t === "cmd" && t.v === "line") return joined(i + 1, " ");
  return null;
}

/** A \\markup's line from token `i` (after \\markup) to `end`, or null for one the model does not write. */
function lineOf(toks, i, end) {
  let at = i;
  let close = end;
  if (toks[at]?.t === "{" && toks[at + 1]?.t === "cmd" && toks[at + 1].v === "fill-line") {
    at += 1;
    close = end - 1;
  }
  if (toks[at]?.t !== "cmd" || toks[at].v !== "fill-line") {
    const alone = cellOf(toks, i, end);
    return alone == null ? null : { cells: [alone, "", ""] };
  }
  const from = at + 1;
  if (toks[from]?.t !== "{") return null;
  const cells = [];
  for (let j = from + 1; j < itemEnd(toks, from) - 1 && j < close; j = itemEnd(toks, j)) {
    const cell = cellOf(toks, j, itemEnd(toks, j));
    if (cell == null) return null;
    cells.push(cell);
  }
  return cells.length >= 1 && cells.length <= 3 ? { cells } : null;
}

/** The roman font the first \\paper block of `text` names, or null (#1028). */
function paperFont(text) {
  const at = /\\paper\s*\{/.exec(text);
  if (!at) return null;
  const open = text.indexOf("{", at.index);
  const block = text.slice(open, balancedEnd(text, open, "{", "}"));
  const named =
    /property-defaults\.fonts\.(?:serif|roman)\s*=\s*#?"((?:[^"\\]|\\.)*)"/.exec(block) ??
    /#:roman\s+"((?:[^"\\]|\\.)*)"/.exec(block) ??
    /make-pango-font-tree\s+"((?:[^"\\]|\\.)*)"/.exec(block);
  const font = named?.[1].replace(/\\(.)/g, "$1").trim();
  return font || null;
}

/**
 * What a source's \\paper says of the headers, the footers, the systems a
 * page and the words' font: `{ systemsPerPage, marks, font }` as
 * `score.paper` keeps them.
 */
export function readPage(source) {
  const text = String(source ?? "");
  const out = { systemsPerPage: null, marks: null };
  // The words' font (#1028), only where the text names one.
  const font = paperFont(text);
  if (font) out.font = font;
  const toks = markupTokens(text);
  const start = toks.findIndex((t, k) => t.t === "cmd" && t.v === "paper" && toks[k + 1]?.t === "{");
  if (start < 0) return out;
  const end = itemEnd(toks, start + 1);
  const marks = {};
  for (let k = start + 2; k < end - 1; k++) {
    const t = toks[k];
    if (t.t !== "word") continue;
    const assigned = toks[k + 1]?.t === "word" && toks[k + 1].v === "=";
    const name = assigned ? t.v : t.v.replace(/=$/, "");
    const valueAt = assigned ? k + 2 : k + 1;
    if (/^(max-)?systems-per-page$/.test(name)) {
      const n = Number(String(toks[valueAt]?.v ?? "").replace(/^=/, ""));
      if (Number.isInteger(n) && n >= 1) out.systemsPerPage = Math.min(n, MAX_SYSTEMS_PER_PAGE);
      continue;
    }
    const which = PAGE_LINES.find(([, lily]) => lily === name)?.[0];
    if (!which || toks[valueAt]?.t !== "cmd" || toks[valueAt].v !== "markup") continue;
    const after = itemEnd(toks, valueAt + 1);
    marks[which] = lineOf(toks, valueAt + 1, after) ?? { raw: text.slice(toks[valueAt].at, toks[after - 1].end) };
    k = after - 1;
  }
  if (Object.keys(marks).length) out.marks = marks;
  return out;
}

/** The \\with block of each `\\new Staff` (DrumStaff, TabStaff…) of `source`, in order: its text, or null. */
function staffWiths(source) {
  const out = [];
  const re = /\\(?:new|context)\s+(Staff|DrumStaff|TabStaff|RhythmicStaff|Lyrics|ChordNames|FiguredBass|PianoStaff|GrandStaff|StaffGroup|ChoirStaff|Voice|CueVoice|Dynamics|NullVoice)\b/g;
  const text = String(source ?? "");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let k = skipBlank(text, m.index + m[0].length);
    // `= "name"`
    if (text[k] === "=") {
      k = skipBlank(text, k + 1);
      k = text[k] === '"' ? stringEnd(text, k) : valueEnd(text, k);
      k = skipBlank(text, k);
    }
    const isWith = commandAt(text, k) === "with";
    let body = null;
    if (isWith) {
      const open = skipBlank(text, k + 5);
      const end = blockEnd(text, k + 5);
      body = text.slice(open + 1, end - 1);
    }
    out.push({ kind: m[1], body, at: m.index });
  }
  return out;
}

/** What a \\with block says beside the names and sound the model writes: its text, or "". */
function withMore(body) {
  return withoutSettings(body, ["instrumentName", "shortInstrumentName", "midiInstrument"]);
}

/** Each \\layout block of `source`, as written, outside a \\with or a \\paper. */
function layoutBlocks(source) {
  const text = String(source ?? "");
  const out = [];
  let k = 0;
  while (k < text.length) {
    const c = text[k];
    if (c === '"') k = stringEnd(text, k);
    else if (c === "%") k = skipBlank(text, k);
    else if (c === "#") k = schemeEnd(text, k);
    else if (c === "\\") {
      const name = commandAt(text, k);
      if (!name) {
        k += 2;
        continue;
      }
      if (name === "layout") {
        const end = blockEnd(text, k + 7);
        out.push(text.slice(k, end).replace(/\s+/g, " ").trim());
        k = end;
      } else if (["with", "paper", "header", "midi"].includes(name)) k = blockEnd(text, k + 1 + name.length);
      else if (name === "markup") k = markupEnd(text, k + 7);
      else k += 1 + name.length;
    } else k++;
  }
  return out;
}

// What \\paper says that the model writes itself (see pageText, readPage).
const PAPER_WRITTEN = /^(left-margin|right-margin|top-margin|bottom-margin|indent|page-breaking|(max-)?systems-per-page|(odd|even)(Header|Footer)Markup|property-defaults\.fonts\.(serif|roman))$/;

/** What the first \\paper block of `source` says beside what the model writes: each setting's text. */
function paperMore(source) {
  const text = String(source ?? "");
  const at = /\\paper\s*\{/.exec(text);
  if (!at) return [];
  const open = text.indexOf("{", at.index);
  const end = balancedEnd(text, open, "{", "}") - 1;
  const out = [];
  let k = skipBlank(text, open + 1);
  while (k < end) {
    const start = k;
    if (text[k] === "#") {
      k = schemeEnd(text, k);
      const said = text.slice(start, k);
      // The paper's size, and the words' font where it names one (#1028): the model writes them.
      const font = /^#\(define\s+fonts\b/.test(said) && /#:roman\s+"|make-pango-font-tree\s+"/.test(said);
      if (!/^#\(set-paper-size\b/.test(said) && !font) out.push(said.replace(/\s+/g, " "));
    } else {
      // A setting's name, a key of its alist with it: system-system-spacing.basic-distance (#1025).
      const name = /^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z][A-Za-z0-9-]*)*/.exec(text.slice(k, k + 80))?.[0];
      if (!name) {
        k = text[k] === "\\" ? valueEnd(text, k) : k + 1;
        k = skipBlank(text, k);
        continue;
      }
      k = skipBlank(text, k + name.length);
      if (text[k] === "=") k = valueEnd(text, k + 1);
      if (!PAPER_WRITTEN.test(name)) out.push(text.slice(start, k).replace(/\s+/g, " ").trim());
    }
    k = skipBlank(text, k);
  }
  return out;
}

/** Whether the warning's name (from passedOver) is kept by what the model holds. */
function keptName(name, held) {
  const plain = (t) => t.replace(/\s+/g, " ").trim();
  const inWith = / in \\with$/.exec(name);
  if (inWith) return held.withs.some((w) => w.includes(plain(name.slice(0, inWith.index))));
  if (/^the \\layout block/.test(name)) return held.layout.length > 0;
  const paper = /^\\paper's (.+)$/.exec(name);
  if (paper) return held.paper.some((p) => p.startsWith(paper[1]));
  return held.commands.some((c) => c.includes(plain(name)));
}

// ---- An ossia: another way of playing some bars, on a small staff over them ---------------
//
// `\new Staff \with { alignAboveContext = "main" } { … }` beside a staff's
// bars, inside `<< >>`: kept on that staff as `staff.ossias`, each
// { bar, bars, with, clef, events } — the bars it stands over, its \with as
// written, its clef, and its notes from the first of those bars (spacers
// where it is silent). It is shown and played as written; the bars under it
// are edited as any others, and it moves with them.

/** An ossia's lanes (from the parse) kept on the staff its \\with names; false when it cannot be. */
function ossiaOf(score, lanes, body, placed) {
  const [lane, ...others] = lanes;
  if (others.some((o) => sounding(o.events))) return false;
  const name = /\balign(?:Above|Below)Context\s*=\s*"([^"]+)"/.exec(body ?? "")?.[1];
  const main = placed.flat().find((x) => !x.voice && x.id === name && x !== lane);
  if (!main) return false;
  const at = starts(lane);
  const real = lane.events.map((ev, i) => (ev.mirror ? -1 : i)).filter((i) => i >= 0);
  if (!real.length) return true;
  const first = barAt(score, at[real[0]]);
  const lastEv = real[real.length - 1];
  const last = barAt(score, at[lastEv] + ticksOf(lane.events[lastEv]) - 1);
  const from = barStart(score, first);
  const to = barStart(score, last + 1);
  const events = lane.events
    .filter((_, i) => at[i] >= from && at[i] < to)
    .map(({ mirror, ...ev }) => (mirror ? makeEvent({ base: ev.base, dots: ev.dots, tuplet: ev.tuplet, spacer: true }) : ev));
  // Its clef, when it is not its staff's there (the engraver gives it its staff's otherwise).
  const clefOf = (x) => [...(x.clefs ?? [])].filter((c) => c.bar <= first).pop()?.clef ?? x.clef ?? "treble";
  const clef = clefOf(lane) === clefOf(main) ? null : clefOf(lane);
  main.ossias = [...(main.ossias ?? []), { bar: first, bars: last - first + 1, with: body.replace(/\s+/g, " ").trim(), ...(clef ? { clef } : {}), events }];
  return true;
}

// ---- Staves kept as written: \partCombine, \autoChange --------------------------------------
//
// Two parts set on one staff (`\partCombine \a \b`) or one part spread over
// a piano's two staves (`\new PianoStaff \autoChange { … }`) are edited on
// the score (see "Two parts on one staff" below). What that cannot take
// apart — `\partCombineUp`, voices inside a part, music beside the command
// on its staff — or a reading without the engraver at
// hand: the engraver decides where each note goes, so the model keeps the
// staff's text as written — `staff.raw` on its first staff, `rawPart` on the others it makes
// — with the variables it names (`score.defs`). Its notes are read, shown
// and played; they are edited in the text, the other staves on the score.

/** The commands that make a staff the model keeps as written. */
const RAW_COMMANDS = ["partCombine", "partcombine", "partCombineUp", "partCombineDown", "autoChange", "autochange"];

/** Where the music expression at `i` ends: braces, << >>, a command and what it takes, a variable, a note. */
function musicEnd(src, i, depth = 0) {
  const k = skipBlank(src, i);
  if (depth > 32 || k >= src.length) return k;
  if (src.startsWith("<<", k)) {
    let level = 0;
    let j = k;
    while (j < src.length) {
      if (src[j] === '"') j = stringEnd(src, j);
      else if (src[j] === "%") j = skipBlank(src, j);
      else if (src.startsWith("<<", j)) {
        level++;
        j += 2;
      } else if (src.startsWith(">>", j)) {
        level--;
        j += 2;
        if (level === 0) return j;
      } else j++;
    }
    return src.length;
  }
  if (src[k] === "{") return balancedEnd(src, k, "{", "}");
  const name = commandAt(src, k);
  if (!name) {
    let j = k;
    while (j < src.length && !/[\s{}<>"\\]/.test(src[j])) j++;
    return Math.max(j, k + 1);
  }
  let j = k + 1 + name.length;
  const next = (n) => {
    for (let c = 0; c < n; c++) j = musicEnd(src, j, depth + 1);
  };
  switch (name) {
    case "new":
    case "context": {
      j = skipBlank(src, j);
      while (j < src.length && /[A-Za-z]/.test(src[j])) j++;
      let at = skipBlank(src, j);
      if (src[at] === "=") {
        at = skipBlank(src, at + 1);
        j = src[at] === '"' ? stringEnd(src, at) : valueEnd(src, at);
        at = skipBlank(src, j);
      }
      if (commandAt(src, at) === "with") j = blockEnd(src, at + 5);
      next(1);
      return j;
    }
    case "relative": {
      const at = skipBlank(src, j);
      if (/[a-g]/.test(src[at] ?? "") && commandAt(src, at) == null) j = pitchEnd(src, at);
      next(1);
      return j;
    }
    case "fixed":
      j = pitchEnd(src, j);
      next(1);
      return j;
    case "transpose":
      j = pitchEnd(src, pitchEnd(src, j));
      next(1);
      return j;
    case "partCombine":
    case "partcombine":
    case "partCombineUp":
    case "partCombineDown":
      next(2);
      return j;
    case "autoChange":
    case "autochange":
    case "drummode":
    case "chordmode":
    case "figuremode":
    case "lyricmode":
    case "notemode":
    case "unfoldRepeats":
      next(1);
      return j;
    case "times":
    case "tuplet": {
      j = skipBlank(src, j);
      while (j < src.length && /[\d/]/.test(src[j])) j++;
      const at = skipBlank(src, j);
      if (/\d/.test(src[at] ?? "")) j = valueEnd(src, at);
      next(1);
      return j;
    }
    case "repeat": {
      j = valueEnd(src, valueEnd(src, j));
      next(1);
      const at = skipBlank(src, j);
      if (commandAt(src, at) === "alternative") j = musicEnd(src, at + 12, depth + 1);
      return j;
    }
    default:
      return j;
  }
}

/** The top-level definitions of `source`, `name = …`: Map name → { at, end, text }. */
function definitions(source) {
  const text = String(source ?? "");
  const out = new Map();
  let k = 0;
  let depth = 0;
  while (k < text.length) {
    const c = text[k];
    if (c === '"') k = stringEnd(text, k);
    else if (c === "%") k = skipBlank(text, k);
    else if (c === "#") k = schemeEnd(text, k);
    else if (c === "{" || c === "<") {
      if (c === "{") depth++;
      k++;
    } else if (c === "}") {
      depth--;
      k++;
    } else if (depth === 0 && /[A-Za-z]/.test(c) && (k === 0 || /\s/.test(text[k - 1]))) {
      const m = /^([A-Za-z][A-Za-z_]*)\s*=\s*/.exec(text.slice(k, k + 128));
      if (!m) {
        while (k < text.length && /\S/.test(text[k])) k++;
        continue;
      }
      const end = musicEnd(text, k + m[0].length);
      out.set(m[1], { at: k, end, text: text.slice(k, end) });
      k = end;
    } else k++;
  }
  return out;
}

/** The names of the definitions `text` uses, and those they use in turn, in the source's order. */
function usedDefinitions(text, defs, seen = new Set()) {
  for (const m of String(text).matchAll(/\\([A-Za-z]+)\b/g)) {
    const def = defs.get(m[1]);
    if (!def || seen.has(m[1])) continue;
    seen.add(m[1]);
    usedDefinitions(def.text, defs, seen);
  }
  return [...seen].sort((x, y) => defs.get(x).at - defs.get(y).at);
}

/**
 * The stretches of `source` kept as written: each `\\partCombine` or
 * `\\autoChange` with the staff (or the piano staff) around it — [{ at, end,
 * text, used }], `used` the definitions it names.
 */
function rawStretches(source) {
  const text = String(source ?? "");
  const defs = definitions(text);
  const out = [];
  const found = [...text.matchAll(new RegExp(`\\\\(${RAW_COMMANDS.join("|")})\\b`, "g"))].map((m) => m.index);
  for (const p of found) {
    // Not one inside a definition: its staff is wherever the variable is used.
    if ([...defs.values()].some((d) => p >= d.at && p < d.end)) return null;
    if (out.some((r) => p >= r.at && p < r.end)) continue;
    // The staff around it: the nearest \\new … whose music holds it, or the command alone.
    let stretch = { at: p, end: musicEnd(text, p) };
    for (const m of [...text.slice(0, p).matchAll(/\\new\s+(Staff|PianoStaff|GrandStaff|DrumStaff)\b/g)].reverse()) {
      const end = musicEnd(text, m.index);
      if (end > p) {
        stretch = { at: m.index, end };
        break;
      }
    }
    const raw = text.slice(stretch.at, stretch.end);
    out.push({ ...stretch, text: raw, used: usedDefinitions(raw, defs), group: /^\\new\s+(PianoStaff|GrandStaff)\b/.test(raw) });
  }
  return { stretches: out, defs };
}

/** The staves of `parsed` that `stretch` makes: their indexes, by where their notes are written. */
function stavesOf(parsed, spans, stretch, defs) {
  const places = [stretch, ...stretch.used.map((name) => defs.get(name))];
  return parsed.staves
    .map((st, k) => (st.events.some((ev) => (ev.k === "Note" || ev.k === "Rest") && spans?.[ev.i] && places.some((r) => spans[ev.i][0] >= r.at && spans[ev.i][0] < r.end)) ? k : -1))
    .filter((k) => k >= 0);
}

/** The staves made by \\partCombine and \\autoChange marked kept as written (see above); what cannot be, named. */
function keepRaw(score, parsed, placed, source, spans, unsupported) {
  const found = rawStretches(source);
  if (!found) {
    unsupported.add("\\partCombine or \\autoChange in a variable");
    return;
  }
  const { stretches, defs } = found;
  const numbers = (k) => parsed.staves[k].events.filter((ev) => ev.k === "Note" || ev.k === "Rest");
  const all = parsed.staves.flatMap((st, k) => numbers(k).map((ev) => ev.i));
  const ossiasBefore = (k) => parsed.staves.slice(0, k).filter((st) => st.kind === "Ossia").length;
  const used = new Set();
  for (const stretch of stretches) {
    const ks = stavesOf(parsed, spans, stretch, defs).filter((k) => placed[k].length);
    if (!ks.length) {
      unsupported.add("\\partCombine or \\autoChange the editor cannot place");
      continue;
    }
    const mine = ks.flatMap((k) => numbers(k));
    const from = Math.min(...mine.map((ev) => ev.i));
    const last = Math.max(...mine.map((ev) => ev.i));
    const to = Math.min(1 + Math.max(...all), ...all.filter((i) => i > last && !mine.some((ev) => ev.i === i)));
    const drawn = new Set(mine.filter((ev) => !ev.spacer).map((ev) => ev.i));
    const head = placed[ks[0]][0];
    head.raw = stretch.text;
    head.rawItems = Array.from({ length: Math.max(0, to - from) }, (_, n) => drawn.has(from + n));
    for (const k of ks.slice(1)) placed[k][0].rawPart = true;
    for (const name of stretch.used) used.add(name);
    // A piano staff it makes is in its text: the model's group around those staves goes.
    if (stretch.group) {
      const first = ks[0] - ossiasBefore(ks[0]);
      const lastStaff = ks[ks.length - 1] - ossiasBefore(ks[ks.length - 1]);
      score.groups = score.groups.filter((g) => !(g.first >= first && g.last <= lastStaff));
      const staves = parsed.staves.filter((st) => st.kind !== "Ossia").length;
      if (first === 0 && lastStaff === staves - 1) score.group = "none";
    }
  }
  if (used.size) score.defs = [...used].sort((x, y) => defs.get(x).at - defs.get(y).at).map((name) => defs.get(name).text);
}

// ---- Bars written too short or too long (#1022) ---------------------------------------------------
//
// LilyPond checks a bar at each `|` of its text and warns where the music has
// not reached a bar line; the engraver reads on. The model fills a bar written
// short with rests and carries the notes after it on, tied across the bar line,
// so the score is whole and a beat late. What the text wrote is read here.

/** The offsets of the text's bar checks (`|`): none in a comment or a string. */
function barCheckPlaces(source) {
  const out = [];
  let inString = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "%") {
      if (source[i + 1] === "{") {
        const end = source.indexOf("%}", i + 2);
        i = end < 0 ? source.length : end + 1;
      } else {
        const end = source.indexOf("\n", i);
        i = end < 0 ? source.length : end;
      }
    } else if (c === "|") out.push(i);
  }
  return out;
}

/** Whether a place of `sorted` lies between `a` and `b` (offsets, both left out). */
function hasPlaceBetween(sorted, a, b) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= a) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length && sorted[lo] < b;
}

/**
 * The bars a text wrote too short or too long, from what each lane wrote
 * (`written[lane]`: its bar checks' ticks, and where its music ended):
 * [{ lane, bar, t, have, want }] — `bar` counted as the text counts its bars,
 * `t` where that bar's music starts in the score, `have` the ticks it holds,
 * `want` its metre's. A last bar short by the pickup completes it; a staff
 * that stops at a bar line, before the others, rests.
 */
export function unevenBars(score, written) {
  const out = [];
  const eps = 1e-6;
  const last = barsOf(score);
  // From `from` (a written bar's start at tick `at`), the bars `have` ticks fill: the bar it ends in, and how.
  const walk = (from, have) => {
    let acc = 0;
    let b = from;
    while (b < last + 64 && acc + barLength(score, b) <= have + eps) acc += barLength(score, b++);
    return { b, acc, exact: Math.abs(have - acc) < eps };
  };
  written.forEach((w, lane) => {
    if (!w || score.staves[lane]?.chords || score.staves[lane]?.figures) return;
    let prev = 0;
    let bar = 0;
    const upper = !isLower(score, lane);
    const marks = [...new Set(w.checks)].sort((x, y) => x - y);
    if (upper && w.end > (marks[marks.length - 1] ?? 0) + eps) marks.push({ end: w.end });
    for (const mark of marks) {
      const atEnd = typeof mark === "object";
      const c = atEnd ? mark.end : mark;
      if (c <= prev + eps) continue;
      const { b, acc, exact } = walk(bar, c - prev);
      if (exact) {
        bar = b;
        prev = c;
        continue;
      }
      const len = barLength(score, b);
      const short = acc + len - (c - prev);
      const long = c - prev - acc;
      // Between two checks a bar and a bit is one bar run on; past that, the nearer reading.
      if (!atEnd && acc > 0 && (b === bar + 1 || long <= short)) {
        // The bar before ran on: it holds more than its metre.
        const before = barLength(score, b - 1);
        out.push({ lane, bar: b - 1, t: prev + acc - before, have: before + long, want: before });
        bar = b;
      } else {
        // A last bar that is what the pickup leaves of a bar completes it.
        const completes = atEnd && score.pickup > 0 && b === last - 1 && Math.abs(c - prev - acc + score.pickup - len) < eps;
        if (!completes) out.push({ lane, bar: b, t: prev + acc, have: len - short, want: len });
        bar = b + 1;
      }
      prev = c;
    }
  });
  return out;
}

// ---- Two parts on one staff (\partCombine), one voice over two (\autoChange) ----------------
//
// Both are edited on the score (#413). The engraver decides where each note
// goes; the model holds the music as written:
//
// - `\partCombine A B`: a staff of two voices, `staff.combine` on its first
//   lane — voice 1 is part I (A), voice 2 part II (B), each every note and
//   rest of its part. It is written back `\partCombine { … } { … }`, or with
//   the variables the source named (`combine.names`: `\partCombine \hornI
//   \hornII`, their music written as `hornI = { … }`). The engraver draws
//   one note for both where they play it together ("a2"), a chord where they
//   move in the same rhythm, "Solo" where one rests: `combinedShown` says
//   which of each part's notes it draws, so that a click on a note drawn
//   once selects part I's, and part II's is lit through it.
// - `\autoChange M`, in a `\new PianoStaff` (or a GrandStaff, or alone): a
//   staff of one voice, `staff.autoChange` ({ split, piano }), drawn by the
//   engraver over the piano's two staves — every note under the split
//   (middle C) on the lower one. The lower staff's rests are numbered after
//   the voice's notes, one for each: `echo` items, its event's.
//
// To read them the model asks the engraver for a text that says the same in
// the model's terms (`splitCombined`: `<< A \\ B >>`, `\new Staff M`).
// A part saying how the two are set (`\partCombineApart` and its kin) is
// held on its notes (`ev.combineMode`, see COMBINE_MODES). What still cannot
// be held — a `\partCombineUp`, voices inside a part, music beside the
// command on its staff — stays kept as written (see above).

/** The commands read this way: every one, and whether a text holds one. */
const COMBINE_RE = /\\(partCombine|partcombine|autoChange|autochange)(?![A-Za-z])/g;
const COMBINE_ONE = new RegExp(COMBINE_RE.source);
/** What the parts may say that the model cannot hold: a \\partCombine… it does not know, two voices in one. */
const COMBINE_UNHELD = /\\(part[Cc]ombine(?!(?:Automatic|Apart|Chords|Unisono|SoloI|SoloII)(?![A-Za-z]))[A-Z][A-Za-z]*|voiceOne|voiceTwo|change)\b|\\\\/;
const COMBINE_MODE_RE = /\\part[Cc]ombine(Automatic|Apart|Chords|Unisono|SoloII|SoloI)(?![A-Za-z])/g;

/**
 * The \\partCombine… commands written in the parts `found` names (see
 * splitCombined), by the engraver's number of the note or rest each stands
 * before: Map i → mode. One written elsewhere says nothing, as for the
 * engraver; null when one in a part has no note of its part after it, or a
 * note read twice — the staff is then kept as written.
 */
function writtenModes(source, spans, found) {
  const out = new Map();
  const places = found.filter((f) => f.kind === "combine").flatMap((f) => f.places);
  if (!places.length || !Array.isArray(spans)) return out;
  const text = String(source ?? "");
  const mask = codeMask(text);
  const order = spans.map((sp, i) => (sp ? i : -1)).filter((i) => i >= 0).sort((x, y) => spans[x][0] - spans[y][0] || x - y);
  for (const m of text.matchAll(COMBINE_MODE_RE)) {
    if (!mask[m.index]) continue;
    // The innermost stretch it is written in: a part, or a variable a part names.
    const place = places.filter(([x, y]) => m.index >= x && m.index < y).sort((p, q) => p[1] - p[0] - (q[1] - q[0]))[0];
    if (!place) continue;
    const next = order.filter((i) => spans[i][0] >= m.index + m[0].length && spans[i][0] < place[1]);
    if (!next.length || (next.length > 1 && spans[next[1]][0] === spans[next[0]][0])) return null;
    out.set(next[0], Object.keys(COMBINE_MODES).find((mode) => COMBINE_MODES[mode] === m[1]));
  }
  return out;
}

/** Where `text` is music, not a string or a comment: a flag per place. */
function codeMask(text) {
  const mask = new Uint8Array(text.length + 1);
  let k = 0;
  while (k < text.length) {
    if (text[k] === '"') k = stringEnd(text, k);
    else if (text[k] === "%") k = skipBlank(text, k);
    else mask[k++] = 1;
  }
  return mask;
}

/** Whether `at` is at the top of the file, or right inside a \\score (\\book, \\bookpart), or among staves in << >>. */
function amongStaves(text, mask, at) {
  const open = [];
  for (let k = 0; k < at; k++) {
    if (!mask[k]) continue;
    if (text[k] === "{") open.push(k);
    else if (text[k] === "}") open.pop();
  }
  const inner = open.at(-1);
  return inner == null || /\\(score|book|bookpart)\s*$/.test(text.slice(Math.max(0, inner - 16), inner));
}

/** The `\\new PianoStaff` (GrandStaff) whose music starts at `at`: where its kind is written, or null. */
function pianoAround(text, at) {
  for (const m of [...text.slice(0, at).matchAll(/\\new\s+(PianoStaff|GrandStaff)\b/g)].reverse()) {
    let k = skipBlank(text, m.index + m[0].length);
    if (text[k] === "=") k = skipBlank(text, valueEnd(text, k + 1));
    if (commandAt(text, k) === "with") k = skipBlank(text, blockEnd(text, k + 5));
    if (k === at) return { at: m.index + m[0].length - m[1].length, kind: m[1] };
  }
  return null;
}

/**
 * `source` as the model reads its \\partCombine and \\autoChange: each it can
 * hold written out (see above). Answers { text, found: [{ kind, places,
 * names, split, piano }] }, `places` the stretches of `text` (the new one)
 * its notes are written in.
 */
function splitCombined(source) {
  const text = String(source ?? "");
  const mask = codeMask(text);
  const defs = definitions(text);
  const defAt = (p) => [...defs.entries()].find(([, d]) => p >= d.at && p < d.end);
  const usesOf = (name) => [...text.matchAll(new RegExp(`\\\\${name}(?![A-Za-z])`, "g"))].filter((m) => mask[m.index] && !defAt(m.index)).map((m) => m.index);
  const edits = [];
  const found = [];
  const taken = [];
  for (const m of text.matchAll(COMBINE_RE)) {
    const p = m.index;
    if (!mask[p] || taken.some(([a, b]) => p >= a && p < b)) continue;
    // In a variable: where it is used, once, is where its staff is.
    const def = defAt(p);
    let site = p;
    if (def) {
      const uses = usesOf(def[0]);
      if (uses.length !== 1) continue;
      site = uses[0];
    }
    const combine = /^partc/i.test(m[1]);
    let k = skipBlank(text, p + m[0].length);
    if (combine) {
      const a = [k, musicEnd(text, k)];
      const b = [skipBlank(text, a[1]), 0];
      b[1] = musicEnd(text, b[0]);
      if (a[1] <= a[0] || b[1] <= b[0]) continue;
      // The music of each part, its variables' too: nothing in it the model cannot hold.
      const parts = [a, b].map(([x, y]) => text.slice(x, y));
      const used = usedDefinitions(parts.join(" "), defs);
      if ([...parts, ...used.map((name) => defs.get(name).text)].some((t) => COMBINE_UNHELD.test(t) || COMBINE_ONE.test(t))) continue;
      /** @param {number[]} span */
      const nameOf = ([x, y]) => {
        const name = commandAt(text, x);
        return name && defs.has(name) && y === x + 1 + name.length ? name : null;
      };
      const names = [nameOf(a), nameOf(b)];
      edits.push({ from: p, to: a[0], insert: "<< " }, { from: a[1], to: b[0], insert: " \\\\ " }, { from: b[1], to: b[1], insert: " >>" });
      found.push({ kind: "combine", places: [a, b, ...used.map((name) => [defs.get(name).at, defs.get(name).end])], ...(names.some(Boolean) ? { names } : {}) });
      taken.push([p, b[1]]);
    } else {
      // \\autoChange [pitch] music: below that pitch (middle C), the lower staff.
      let split = null;
      const word = /^[a-z]+[',]*/.exec(text.slice(k, k + 16))?.[0];
      if (word && /^[a-g]/.test(word) && commandAt(text, k) == null) {
        const after = skipBlank(text, k + word.length);
        if ("{<\\".includes(text[after] ?? "")) {
          split = word;
          k = after;
        }
      }
      const music = [k, musicEnd(text, k)];
      if (music[1] <= music[0]) continue;
      const used = usedDefinitions(text.slice(...music), defs);
      if ([text.slice(...music), ...used.map((name) => defs.get(name).text)].some((t) => COMBINE_UNHELD.test(t) || COMBINE_ONE.test(t))) continue;
      const piano = pianoAround(text, site);
      if (!piano && !amongStaves(text, mask, site)) continue;
      edits.push({ from: p, to: k, insert: "" });
      // In a piano staff: a staff of its own, the piano's \\with on it; alone: a staff.
      if (piano) edits.push({ from: piano.at, to: piano.at + piano.kind.length, insert: "Staff" });
      else edits.push({ from: site, to: site, insert: "\\new Staff " });
      found.push({ kind: "auto", places: [music, ...used.map((name) => [defs.get(name).at, defs.get(name).end])], split, piano: Boolean(piano) });
      taken.push([p, music[1]]);
    }
  }
  if (!found.length) return { text, found };
  edits.sort((x, y) => x.from - y.from || x.to - y.to);
  let out = "";
  let at = 0;
  for (const e of edits) {
    out += text.slice(at, e.from) + e.insert;
    at = e.to;
  }
  out += text.slice(at);
  // A place of the source, in the new text: a start after what is put in there, an end before it.
  const moved = (x, end) => x + edits.filter((e) => e.to < x || (e.to === x && !(end && e.from === x))).reduce((sum, e) => sum + e.insert.length - (e.to - e.from), 0);
  for (const f of found) f.places = f.places.map(([x, y]) => [moved(x, false), moved(y, true)]);
  return { text: out, found };
}

/**
 * The staves `found` made marked (see above), in `placed`, each found by its
 * notes: false when one cannot be — the text is read otherwise then.
 */
function markCombined(score, parsed, placed, spans, found) {
  const notes = (st) => st.events.filter((ev) => ev.k === "Note" || ev.k === "Rest");
  for (const f of found) {
    const inside = (ev) => spans?.[ev.i] && f.places.some(([x, y]) => spans[ev.i][0] >= x && spans[ev.i][0] < y);
    const ks = parsed.staves.map((st, k) => k).filter((k) => parsed.staves[k].kind === "Notes" && notes(parsed.staves[k]).some(inside));
    // One staff, all of whose notes it writes.
    if (ks.length !== 1 || !notes(parsed.staves[ks[0]]).every(inside) || parsed.staves[ks[0]].lyrics) return false;
    const lanes = placed[ks[0]];
    const head = lanes[0];
    if (!head || head.ossias || head.raw != null || head.rawPart) return false;
    if (f.kind === "combine") {
      if (lanes.length > 2) return false;
      if (lanes.length === 1) lanes.push({ voice: 2, events: rests(score, 0, lengthOf(head)) });
      head.combine = f.names ? { names: f.names } : {};
      gatherModes(head, lanes[1]);
    } else {
      if (lanes.length > 1 || head.events.some((ev) => ev.cross)) return false;
      head.autoChange = { ...(f.split ? { split: f.split } : {}), ...(f.piano ? { piano: true } : {}) };
      delete head.id;
    }
  }
  return true;
}

/**
 * Part II's \\partCombine… commands said by part I instead, each on its
 * first note at or after it — where the engraver first heeds it, the parts
 * being cut where both start something — so that each part's own notes keep
 * what holds for them through an edit.
 */
export function gatherModes(partI, partII) {
  if (!partII.events.some((ev) => ev.combineMode != null)) return;
  const modes = combineModes(partI.events, partII.events);
  const { at } = eventTimes(partI.events);
  partI.events.forEach((ev, i) => (ev.combineMode = combineModeIn(modes, at[i])));
  for (const ev of partII.events) delete ev.combineMode;
  tidyMarkers(partI, "combineMode");
}

// ---- The metre changed anywhere (#408) -------------------------------------------------------
//
// The engraver reads a \\time or a \\partial wherever it is written: in the
// middle of a bar, after the first bar, in one staff only. Unless the staves
// keep their own timing (\\enablePolymeter), each applies to every staff at
// that moment, the first staff's first. The model keeps what they make of
// the bars:
//
// - a \\time at the start of a bar: a change of metre there, as before;
// - a \\time `pos` ticks into bar b: bar b ends when it is as long as the new
//   metre's bar, or at once when it is longer already — its own length
//   (`len`), `timeAt: pos` — and the new metre from bar b + 1;
// - a \\partial T at the start of bar b: a bar of T (`len`, `partialAt: 0`);
//   `pos` into it: a bar of pos + T (`partialAt: pos`).
//
// They are written back where they were, in the first staff (oddWriting),
// when the bars still say the same; else the bar is written \\partial its
// length at its start, which any bar can be.

/**
 * Every staff's real \\time and \\partial with the moment it is written at
 * (ticks): [{ at, k, time, parts, ticks, staff }], in order, one of each kind
 * a moment — the first staff's (in `order`).
 */
function metreMoments(parsed, order) {
  const out = [];
  for (const k of order) {
    const st = parsed.staves[k];
    if (!["Notes", "Drums", "Tab"].includes(st.kind)) continue;
    let t = 0;
    let from = 0;
    let end = 0;
    for (const ev of st.events) {
      if (ev.k === "Voices") {
        from = t;
        end = t;
      } else if (ev.k === "VoiceNext") {
        end = Math.max(end, t);
        t = from;
      } else if (ev.k === "VoicesEnd") t = Math.max(end, t);
      else if (ev.k === "Note" || ev.k === "Rest") t += ev.full ? ev.ticks * Math.max(1, ev.count) : ev.ticks;
      else if (ev.k === "Time" && !ev.bar) out.push({ at: t, k: "Time", time: ev.time, parts: (ev.time_parts ?? []).filter((p) => p > 0), staff: k });
      else if (ev.k === "Partial") out.push({ at: t, k: "Partial", ticks: ev.ticks, staff: k });
    }
  }
  const sorted = out.map((m, n) => [m, n]).sort((x, y) => x[0].at - y[0].at || x[1] - y[1]).map(([m]) => m);
  return sorted.filter((m, n) => !sorted.slice(0, n).some((o) => Math.abs(o.at - m.at) < 1e-6 && o.k === m.k));
}

/** A \\time or \\partial of `metreMoments` made the score's bars. */
function applyMoment(score, m) {
  const b = barAt(score, m.at);
  const pos = m.at - barStart(score, b);
  const at0 = pos < 1e-6;
  if (m.k === "Partial") {
    if (m.ticks <= 0) return;
    setChange(score, b, "len", (at0 ? 0 : pos) + m.ticks);
    setChange(score, b, "partialAt", at0 ? 0 : pos);
    return;
  }
  const parts = m.parts.length > 1 ? m.parts : null;
  const was = timeAt(score, b);
  if (at0) {
    // At a bar line: a change of metre there, unless it says the metre again.
    const lastTime = (score.changes ?? []).filter((c) => c.time && c.bar < b).pop();
    const wasParts = (lastTime ? lastTime.parts : score.timeParts) ?? [];
    if (m.time[0] !== was[0] || m.time[1] !== was[1] || String(parts ?? []) !== String(wasParts)) setChange(score, b, "time", m.time);
    setChange(score, b, "parts", parts);
    return;
  }
  const len = Math.max(pos, (WHOLE * m.time[0]) / m.time[1]);
  if (m.time[0] === was[0] && m.time[1] === was[1] && len === barLength(score, b)) return;
  setChange(score, b, "len", len);
  setChange(score, b, "timeAt", pos);
  setChange(score, b + 1, "time", m.time);
  setChange(score, b + 1, "parts", parts);
}

// ---- Reading eui-score's parse back ---------------------------------------------------------

/** What the editor says of a piece of several movements (#359): engraved, edited in the text. */
const MOVEMENTS = "several movements (one \\score after another): edit them one at a time in the text";
/** What the editor says of \\afterGrace when the engraver does not hand its notes over. */
const AFTER_GRACE_UNREAD = "grace notes after a note (\\afterGrace)";
/** The parse's breath marks, by their glyph, as the model names them. */
const BREATHS_READ = { breathMarkComma: "breathe", caesura: "caesura" };

/** A list of names, past six the first five and how many more. */
export const shortList = (list) => (list.length > 6 ? [...list.slice(0, 5), `${list.length - 5} more`] : list);

/** Every name passedOver gives, none left out. */
export function passedOverAll(warnings) {
  const names = new Set();
  for (const w of warnings ?? []) {
    if (/^movement \d|^the lyrics of movement/.test(w)) continue;
    // Kept by the model (readPage) and written back, whether the engraver draws them or not.
    if (/^\\paper's ((max-)?systems-per-page|(odd|even)(Header|Footer)Markup) /.test(w)) continue;
    names.add(w.replace(/:.*$/, "").replace(/ (is|are) not (drawn|read|engraved|set|words this prints).*$/, "").replace(/ outside the music$/, "").trim());
  }
  return [...names].filter(Boolean);
}

/** A clef's name by the parse's `[sign, line, octave]`. */
const CLEF_NAMES = Object.fromEntries(Object.entries(CLEF_SHAPES).map(([name, shape]) => [shape.join(","), name]));

/** Whether two lists of changes of key, from `start`, set the same keys at the same places. */
function sameKeys(score, start, a, b) {
  const plain = (list) => {
    let now = start;
    return list.filter((m) => m.key !== now && ((now = m.key), true)).map((m) => `${m.bar}:${m.pos}:${m.key}`).join(" ");
  };
  return plain(a) === plain(b);
}

/** Whether two lists of changes of metre, from `start`, set the same metres in the same bars. */
function sameTimes(start, a, b) {
  const plain = (list) => {
    let now = String(start);
    return list.filter((m) => String(m.time) !== now && ((now = String(m.time)), true)).map((m) => `${m.bar}:${m.time}`).join(" ");
  };
  return plain(a) === plain(b);
}

/** A grace note from the parse, `[pitches, value, dots, fingers]`, as the model keeps it. */
function graceOf([pitches, base, dots, fingers, tie]) {
  const g = { pitches: pitches.map(([d, alter]) => ({ d, alter })), base, dots };
  if (fingers?.length) g.fingers = fingers.map(([text, dir, head, circled]) => ({ text, dir, head: head ?? null, circled }));
  // The last grace note tied into its note: \grace { bes,16 f~ } f2. (#1102).
  if (tie) g.tie = true;
  return g;
}

/**
 * A line of chord names from its parse: each chord a rest as long as it
 * holds, its symbol and its \chordmode spelling; N.C. for `r`, nothing for
 * `s`. Read once the music's metre is known: a chord over a bar line is cut
 * there, the line going on after it.
 */
function chordLine(score, staff, unsupported) {
  const out = { name: staff.name ?? "", short: staff.short ?? "", instrument: "", clef: "treble", chords: true, events: [] };
  const tuplet = lineTuplets();
  for (const ev of staff.events) {
    ev.unsupported.forEach((u) => unsupported.add(u));
    if (ev.k !== "Note" && ev.k !== "Rest") continue;
    const ticks = ev.ticks * Math.max(1, ev.count ?? 1);
    const at = lengthOf(out);
    // A chord in a tuplet keeps it: written in its \\tuplet again.
    if (ev.tuplet) {
      if (ev.tuplet_outer) unsupported.add("a tuplet in a tuplet in a line of chord names");
      const written = String(ev.chord_text ?? "").replace(/^([a-g](?:is|es|s)*[',]*|r)\d*\.*(?:\*\d+)?/, "$1");
      const chord = ev.k === "Rest" ? (ev.spacer ? "" : "N.C.") : symbolOfChordmode(written) ?? symbolOfName(ev.chord_name);
      out.events.push(makeEvent({ base: ev.base, dots: ev.dots, tuplet: tuplet(ev), chord, ...(written && ev.k !== "Rest" ? { chordmode: written } : {}) }));
      continue;
    }
    if (ev.k === "Rest" && (ev.spacer || ev.full)) {
      out.events.push(...rests(score, at, ticks));
      continue;
    }
    const written = String(ev.chord_text ?? "").replace(/^([a-g](?:is|es|s)*[',]*|r)\d*\.*(?:\*\d+)?/, "$1");
    const chord = ev.k === "Rest" ? "N.C." : symbolOfChordmode(written) ?? symbolOfName(ev.chord_name);
    const read = makeEvent({ base: ev.base, dots: ev.dots, chord, ...(written ? { chordmode: written } : {}) });
    if (at + ticks > nextBarLine(score, at) + 1e-6 || notated(ev.base, ev.dots) !== ticks) out.events.push(...pieces(score, read, at, ticks, "whole"));
    else out.events.push(read);
  }
  return out;
}

/**
 * A score from `score_json`'s answer, or `{ unsupported: [...] }` naming
 * what it uses that this model does not keep — so the page edits the text
 * instead of losing it.
 */
export function fromParsed(parsed, source = null, { spans = parsed?.spans ?? null, parse = null, combined = null } = {}) {
  // \\partCombine and \\autoChange: read from the text the engraver answers for them in
  // the model's terms (see splitCombined), when `parse` (score_json, with the spans) is at hand.
  if (parse && !combined && source != null && COMBINE_ONE.test(source)) {
    const split = splitCombined(source);
    if (split.found.length) {
      try {
        const inner = parse(split.text);
        const read = fromParsed(inner, split.text, { spans: inner.spans ?? null, combined: split.found });
        if (!read.missed) return read;
      } catch {}
    }
  }
  // A text the engraver could not read (`name = \\partCombine …`, which only the model's reading gets through).
  if (!parsed) return { unsupported: ["a text the engraver cannot read"] };
  // How the parts of each \\partCombine are set (\\partCombineApart …), by the note it is written before.
  const modes = combined ? writtenModes(source, spans, combined) : new Map();
  if (!modes) return { missed: true };
  let modesRead = 0;
  const unsupported = new Set();
  // What the model reads and does not keep: the first edit writes the text without it.
  const lost = new Set();
  // The commands written before each note that the model keeps as written (\\override, \\set …).
  const before = keptCommands(source, spans);
  // The \\tweak written on what follows a note (an articulation, words…), with it.
  const tweaked = postTweaks(source, spans);
  // The words written as markup after a note, as written: kept so when they are more than upright, italic or bold.
  const marked = postMarkups(source, spans);
  // Sizes set by a command the model keeps (\\tiny, \\small …): the notes after it are kept as they are.
  // The syllables written as markup, in the text's order — when it writes as many as the engraver read.
  const markupSyllables = (parsed.staves ?? []).flatMap((st) => [st.lyrics ?? [], ...(st.verses ?? [])]).flat().filter((syl) => syl.markup).length;
  let markups = markupSyllables ? lyricMarkups(source) : null;
  if (markupSyllables && markups.length !== markupSyllables) {
    markups = null;
    lost.add("the words under the notes written as markup");
  }
  const keptSizes = [...before.values()].flat().some((text) => KEPT_SIZES.includes(text.slice(1)));
  if ((parsed.warnings ?? []).some((w) => /^movement \d/.test(w))) unsupported.add(MOVEMENTS);
  const score = { header: { ...parsed.header }, key: 0, time: [4, 4], tempo: null, group: "none", groups: [], staves: [], repeats: [], changes: [] };
  score.paper = paperFrom(parsed.paper);
  // The headers, the footers and the systems a page: read from the text, which keeps them.
  if (source != null) Object.assign(score.paper, readPage(source));
  // An engraver that reads \\afterGrace but does not hand its notes over
  // (a parse without `after_graces`): the text keeps them, the model would not.
  if (source != null && /\\afterGrace\b/.test(source) && !parsed.staves.some((st) => st.events.some((ev) => "after_graces" in ev))) {
    unsupported.add(AFTER_GRACE_UNREAD);
  }
  score.breaks = {};
  // Where the first staff's repeat signs fall, in bars: the score's repeats.
  const signs = [];
  const kinds = { Brace: "brace", Bracket: "bracket", Choir: "choir" };
  // The group around every staff is the score's; the others are kept as they nest.
  const outer = parsed.groups.find((g) => g.depth === 0 && g.first === 0 && g.last === parsed.staves.length - 1);
  if (outer) score.group = kinds[outer.kind] ?? "none";
  // Its own name, beside its brace or bracket (a piano's "Piano", #1039).
  if (outer && kinds[outer.kind] && (outer.name || outer.short)) score.groupNames = { name: outer.name ?? "", short: outer.short ?? "" };
  score.groups = parsed.groups
    .filter((g) => g !== outer && kinds[g.kind])
    .map((g) => ({ kind: kinds[g.kind], first: g.first, last: g.last, name: g.name ?? "", short: g.short ?? "" }));
  let first = true;
  // Each staff's lanes, in the source's order. Lines of chord names are read
  // after the music, whose metre, pickup and repeats they follow.
  const placed = [];
  const isLine = (st) => st.kind === "ChordNames" || st.kind === "Figures";
  // An ossia after the staves of music too: it follows their metre, and is kept on its staff (see ossiaOf).
  const rank = (st) => (isLine(st) ? 2 : st.kind === "Ossia" ? 1 : 0);
  const order = parsed.staves.map((_, k) => k).sort((x, y) => rank(parsed.staves[x]) - rank(parsed.staves[y]));
  // Each staff's real \\time and \\partial, applied to every staff where it is written (#408), unless
  // the staves keep their own timing (\\enablePolymeter): the first staff's reading applies them as it goes.
  const polymeter = Boolean(parsed.paper?.polymeter);
  const moments = polymeter ? [] : metreMoments(parsed, order);
  const initial = { time: moments.find((m) => m.at === 0 && m.k === "Time") ?? null, partial: moments.find((m) => m.at === 0 && m.k === "Partial") ?? null };
  const pending = moments.filter((m) => m.at > 0);
  // The engraver's numbers for the notes of every staff but the ossias: an ossia's own are the others.
  const musicNumbers = new Set(parsed.staves.filter((st) => st.kind !== "Ossia").flatMap((st) => st.events.map((ev) => ev.i)));
  // Each lane's length so far, kept as it grows: while the text is read, a lane's events are only ever
  // added to, so its length is counted once, not again from its first note at every note (#689).
  const lengths = new WeakMap();
  // The text's bar checks (`|`), where each falls in its lane's time, by the lane's events (#1022): the model
  // fills a bar written short with rests and carries the notes on, so only the text says where a bar ended.
  const pipes = source != null && Array.isArray(spans) ? barCheckPlaces(source) : [];
  const checks = new Map();
  const laneLength = (target) => {
    const events = target.events;
    const known = lengths.get(events) ?? { n: 0, sum: 0 };
    for (let i = known.n; i < events.length; i++) known.sum += ticksOf(events[i]);
    known.n = events.length;
    lengths.set(events, known);
    return known.sum;
  };
  for (const k of order) {
    const staff = parsed.staves[k];
    if (staff.kind === "ChordNames" || staff.kind === "Figures") {
      // A chord is kept as its text writes it (bes:7), and written again in Dutch note names — the only ones
      // this model writes: one written "bf:7" (\\language "english") would come back as another chord (#1039).
      const language = /\\language\s+"([a-z]+)"/.exec(source ?? "")?.[1];
      if (staff.kind === "ChordNames" && language && language !== "nederlands") unsupported.add("chord names written in another language of note names");
      placed[k] = [(staff.kind === "Figures" ? figureLine : chordLine)(score, staff, unsupported)];
      continue;
    }
    const drums = staff.kind === "Drums";
    // Where this staff's last note or rest written ends in the text: a bar check after it is the next one's.
    let textAt = null;
    // A tablature (\\new TabStaff): a staff of notes, drawn as frets on strings.
    // (With the strings its \\with tunes — a bass's four, a ukulele's — it is "TabStrings(4)": the tuning is kept in its \\with.)
    const tab = staff.kind === "Tab" || /^TabStrings\(\d+\)$/.test(staff.kind);
    const ossia = staff.kind === "Ossia";
    // A rhythmic staff (\\new RhythmicStaff, #1039): a staff of notes, all drawn on its one line.
    const rhythmic = staff.kind === "Rhythmic";
    const kinds = { FretBoards: "guitar chord diagrams" };
    if (staff.kind !== "Notes" && !drums && !tab && !ossia && !rhythmic) unsupported.add(kinds[staff.kind] ?? "a staff of another kind");
    const out = { name: staff.name ?? "", short: staff.short ?? "", instrument: drums ? "" : staff.instrument ?? "", clef: drums ? "percussion" : "treble", events: [] };
    if (drums) out.drums = true;
    if (tab) out.tab = true;
    if (rhythmic) out.rhythmic = true;
    // `\new Staff = "down"`: the name \change Staff goes to.
    if (staff.id) out.id = staff.id;
    // Voices 2 to 4, `<< { … } \\ { … } \\ { … } >>`: each its own lane, rests where it is silent.
    const others = [2, 3, 4].map((voice) => ({ voice, events: [] }));
    // Which voice a part is: the one the engraver gave it (\voiceThree…), else counted.
    /** @typedef {{ events: any[] } & Record<string, any>} Lane a staff or one of its other voices */
    /** @type {(voice: number) => Lane} */
    const laneFor = (voice) => (voice >= 2 ? others[voice - 2] : out);
    /** @type {Lane} */
    let lane = out;
    let voices = 0;
    const pad = (target, upto, spacer = false) => target.events.push(...rests(score, laneLength(target), upto - laneLength(target), spacer));
    // The lanes a block of voices writes in: one it leaves out is drawn as nothing there (voices inside a voice, #408).
    const inBlock = new Set();
    let started = false;
    const tuplets = new Map();
    let key = null;
    let mode = null;
    let time = null;
    // This staff's own changes of key and metre after its start, as it writes them:
    // the same as the score's, or its own (`keys`, `times`).
    const ownKeys = [];
    const ownTimes = [];
    // An \ottava waiting for its lane's next note or rest.
    const ottavas = new Map();
    // Each lane's stems and beaming, as its notes last said.
    const switches = new Map();
    // A cadenza's length, from its \\cadenzaOn: its notes and rests, up to its \\cadenzaOff.
    const cadenzas = new Map();
    if (first) {
      let open = null;
      for (const ev of staff.events) {
        if (ev.k === "CadenzaOn") open = { ev, ticks: 0 };
        else if (ev.k === "CadenzaOff" && open) {
          cadenzas.set(open.ev, open.ticks);
          open = null;
        } else if (open && ["Voices", "VoiceNext"].includes(ev.k)) open.ticks = NaN;
        else if (open && (ev.k === "Note" || ev.k === "Rest")) open.ticks += ev.ticks * (ev.full ? Math.max(1, ev.count) : 1);
      }
    }
    // Where the open cadenza started in its bar.
    let cadenzaAt = null;
    for (const ev of staff.events) {
      // The metre's changes up to here, wherever they are written.
      if (first && started) while (pending.length && pending[0].at <= laneLength(lane) + 1e-6) applyMoment(score, pending.shift());
      // A cadenza is kept as a bar of its own length.
      // A cadenza is kept as a bar of its own length; cue notes as notes drawn small (`cue`).
      // Notes set smaller (\\tiny …) are kept with the command that sets them, read from the text.
      const sized = (u) => u === "notes set smaller" && keptSizes;
      ev.unsupported.filter((u) => u !== "a cadenza" && u !== "cue notes" && !sized(u)).forEach((u) => unsupported.add(u));
      const k = ev.k;
      // A change after the first note is the bar's it starts: the first staff
      // writes the score's changes, the others must change with it.
      const here = laneLength(lane);
      const bar = isBarLine(score, here) ? barAt(score, here) : -1;
      // A \\break or \\pageBreak: the first staff's say where lines and pages end.
      if (k === "Break") {
        if (first && bar > 0) score.breaks[bar - 1] = ev.page ? "page" : "line";
        continue;
      }
      if (k === "Ottava") {
        ottavas.set(lane, ev.ottava);
        continue;
      }
      if (k === "Movement") {
        unsupported.add(MOVEMENTS);
        continue;
      }
      if (k === "CadenzaOn" || k === "CadenzaOff") {
        // \\cadenzaOn … \\cadenzaOff: the first staff's make its bar as long as its notes, then end it.
        if (!first) continue;
        const b = barAt(score, here);
        if (k === "CadenzaOn") {
          const ticks = cadenzas.get(ev);
          if (!Number.isFinite(ticks) || cadenzaAt) unsupported.add("a cadenza in voices, or one left open");
          else if (ticks > 0) {
            cadenzaAt = { bar: b, pos: here - barStart(score, b) };
            setChange(score, b, "len", cadenzaAt.pos + ticks);
            setChange(score, b, "cadenza", cadenzaAt.pos);
          }
        } else cadenzaAt = null;
        continue;
      }
      if (k === "Clef" && (drums || tab || rhythmic)) continue;
      if (k === "Clef") {
        const name = CLEF_NAMES[ev.clef.join(",")];
        if (!name) unsupported.add("this clef");
        if (!started || bar === 0) out.clef = name ?? "treble";
        else if (bar < 0) {
          // Inside a bar: from the next note or rest on (#360).
          const b = barAt(score, here);
          out.midClefs = [...(out.midClefs ?? []), { bar: b, pos: here - barStart(score, b), clef: name ?? "treble" }];
        } else {
          out.clefs = [...(out.clefs ?? []).filter((c) => c.bar !== bar), { bar, clef: name ?? "treble" }];
        }
      } else if (k === "Key") {
        const named = ev.mode && ev.mode !== "major" && MODES[ev.mode] != null ? ev.mode : null;
        if (!started) {
          key = ev.fifths;
          mode = named;
        } else if (bar < 0) {
          // Inside a bar: the first staff's is the score's; the others change with it.
          const b = barAt(score, here);
          const pos = here - barStart(score, b);
          if (first) score.midKeys = [...(score.midKeys ?? []), { bar: b, pos, key: ev.fifths, ...(named ? { mode: named } : {}) }];
          else if (!drums) ownKeys.push({ bar: b, pos, key: ev.fifths, ...(named ? { mode: named } : {}) });
        } else if (first) {
          const same = ev.fifths === scoreKeyAt(score, bar - 1, Infinity) && (named ?? "major") === modeAt(score, bar - 1, Infinity);
          setChange(score, bar, "key", same ? null : ev.fifths);
          setChange(score, bar, "mode", same ? null : named);
        } else if (!drums) ownKeys.push({ bar, pos: 0, key: ev.fifths, ...(named ? { mode: named } : {}) });
      } else if (k === "Time" && ev.bar === "default") {
        // A 4/4 the engraver puts in where nothing says the metre: not in the text.
        continue;
      } else if (k === "Time" && ev.bar === "shown") {
        // \\set Staff.timeSignatureFraction: the metre this staff draws, its bars as long as the others'.
        if (!started && !drums) out.shownTime = ev.time;
        else unsupported.add("a drawn metre (timeSignatureFraction) changed after a staff's start");
      } else if (k === "Time" && started && !polymeter && (first || bar < 0)) {
        // The score's change, applied as the first staff's reading reaches it (see metreMoments).
        continue;
      } else if (k === "Time") {
        const added = (ev.time_parts ?? []).filter((p) => p > 0);
        if (!started) {
          time = ev.time;
          // An additive metre at the start, 2+3/8: its parts, to be written again.
          if (first) score.timeParts = added.length > 1 ? added : null;
        } else if (bar < 0) unsupported.add("a change of metre inside a bar");
        else if (first) {
          const was = timeAt(score, bar);
          // The metre's parts in force before: the last change of metre's, or the start's.
          const lastTime = (score.changes ?? []).filter((c) => c.time && c.bar < bar).pop();
          const wasParts = (lastTime ? lastTime.parts : score.timeParts) ?? [];
          if (bar > 0 && (ev.time[0] !== was[0] || ev.time[1] !== was[1] || String(added.length > 1 ? added : []) !== String(wasParts))) setChange(score, bar, "time", ev.time);
          // An added-up metre, 2+2+3/8: its parts, written again.
          if (bar > 0) setChange(score, bar, "parts", added.length > 1 ? added : null);
        } else {
          // Its bars must last as long as the first staff's: the engraver lines them up.
          const want = timeAt(score, bar);
          if (ev.time[0] * want[1] !== want[0] * ev.time[1] && !isOddBar(score, bar)) unsupported.add("staves whose bars last differently");
          ownTimes.push({ bar, time: ev.time, ...(added.length > 1 ? { parts: added } : {}) });
        }
      } else if (k === "Tempo") {
        if (!started) {
          if (first) score.tempo = ev.tempo;
        } else if (bar < 0) {
          // Inside a bar: the first staff's, before the note it falls at.
          const b = barAt(score, here);
          if (first) score.midTempos = [...(score.midTempos ?? []), { bar: b, pos: here - barStart(score, b), tempo: { text: ev.tempo.text ?? "", base: ev.tempo.base || 4, bpm: ev.tempo.bpm || 0 } }];
        } else if (first) {
          if (bar === 0) score.tempo = ev.tempo;
          else setChange(score, bar, "tempo", { text: ev.tempo.text ?? "", base: ev.tempo.base || 4, bpm: ev.tempo.bpm || 0 });
        }
      } else if (k === "Partial") {
        // A pickup: the first staff's is the score's, the others' the same. Later, the score's (see metreMoments).
        if (started && !polymeter) continue;
        if (started) unsupported.add("a pickup after the first note");
        else if (first) score.pickup = ev.ticks;
        else if (ev.ticks !== (score.pickup ?? 0)) unsupported.add("staves whose pickups differ");
      } else if (k === "Mark") {
        // A mark over a bar line: a jump over the end of the bar before it
        // (or of the last bar), else the bar's own mark.
        if (!first) continue;
        // How the engraver draws it (a box, an offset…) rides before its words: kept by the \\set or \\override that says so, not its words.
        if (ev.mark?.text) ev.mark = { ...ev.mark, text: ev.mark.text.replace(/^\u0001\S*\s?/, "") };
        const jump = Object.keys(JUMPS).find((id) => JUMPS[id] === ev.mark?.text);
        const own = ev.mark?.glyph === "segno" ? "segno" : ev.mark?.glyph === "coda" ? "coda" : /^[A-Z]{1,2}$/.test(ev.mark?.text ?? "") ? "letter" : null;
        // Words of its own (\mark "Trio", \mark \markup \bold "Allegro"): kept as words.
        const words = !own && !jump && !ev.mark?.glyph && ev.mark?.text ? { text: ev.mark.text, ...(ev.mark.italic ? { italic: true } : {}), ...(ev.mark.bold ? { bold: true } : {}) } : null;
        if (!own && !jump && !words) {
          unsupported.add("a mark this editor does not name");
          continue;
        }
        if (bar < 0) {
          // Inside a bar: before the note it falls at.
          const b = barAt(score, here);
          score.midMarks = [...(score.midMarks ?? []), { bar: b, pos: here - barStart(score, b), ...(jump ? { jump } : own ? { mark: own } : { words }) }];
        } else if (jump && bar > 0) setChange(score, bar - 1, "jump", jump);
        else if (own) setChange(score, bar, "mark", own);
        else setChange(score, bar, "words", words);
      } else if (k === "Compress") {
        // \\compressMMRests (or \\compressEmptyMeasures, skipBars): bars of rest gathered.
        score.compress = true;
      } else if (k === "Voices") {
        if (voices) unsupported.add("voices inside voices");
        voices = 1;
        inBlock.clear();
        for (const other of others) pad(other, laneLength(out));
      } else if (k === "VoiceNext") {
        voices++;
        lane = laneFor(voices);
      } else if (k === "VoicesEnd") {
        voices = 0;
        lane = out;
        const upto = Math.max(laneLength(out), ...others.map(laneLength));
        pad(out, upto);
        for (const other of others) pad(other, upto, !inBlock.has(other));
      } else if (["RepeatStart", "RepeatEnd", "VoltaStart", "VoltaEnd", "Bar"].includes(k)) {
        // Repeat signs, where they fall in bars — the first staff's are the score's.
        if (!first) continue;
        let at = bar >= 0 ? bar : barAt(score, here) + 0.5;
        const marks = { RepeatStart: ["start"], RepeatEnd: ["end"], VoltaStart: ["volta"], VoltaEnd: ["volta-end"], Bar: { ".|:": ["start"], ":|.": ["end"], ":|.|:": ["end", "start"] }[ev.bar] ?? [] }[k];
        // A bar line inside a bar (or a repeat's end, `}`) ends that bar there, as the engraver
        // ends it: a bar of its own length, the metre going on after it.
        if (bar < 0 && (k === "Bar" || k === "RepeatEnd")) {
          const b = barAt(score, here);
          setChange(score, b, "len", here - barStart(score, b));
          at = b + 1;
        }
        if (marks.length && !Number.isInteger(at)) unsupported.add("a repeat inside a bar");
        // A bar line of another kind between bars (a double one, a final one before a coda, a
        // dashed one…): the bar after it keeps it; a plain one only after a cadenza, which has none.
        const plainAfterCadenza = ev.bar === "|" && changeAt(score, at - 1)?.cadenza != null;
        if (k === "Bar" && !marks.length && at > 0 && (ev.bar !== "|" || plainAfterCadenza)) setChange(score, at, "line", ev.bar);
        for (const mark of marks) signs.push({ mark, at, times: ev.times ?? null });
      } else if (k === "Note" || k === "Rest") {
        if (!started) {
          started = true;
          if (first) {
            score.key = key ?? 0;
            if (mode) score.mode = mode;
            // No \\time or \\partial here: another staff's at the start is every staff's.
            if (time == null && initial.time) {
              time = initial.time.time;
              score.timeParts = initial.time.parts.length > 1 ? initial.time.parts : null;
            }
            if (!(score.pickup > 0) && initial.partial) score.pickup = initial.partial.ticks;
            score.time = time ?? [4, 4];
          } else {
            // A staff in a key of its own (a horn in E♭), or a metre of its own
            // whose bars last as long as the others' (6/8 beside 3/4).
            if ((key ?? 0) !== score.key && !drums) out.key = key ?? 0;
            const own = time ?? (polymeter ? [4, 4] : score.time);
            if (own[0] !== score.time[0] || own[1] !== score.time[1]) {
              if (own[0] * score.time[1] !== score.time[0] * own[1]) unsupported.add("staves whose bars last differently");
              else out.time = own;
            }
          }
        }
        // In voices, the voice the engraver numbered: \voiceThree alone beside voice 1 is voice 3.
        if (voices && ev.voice >= 1 && ev.voice <= 4 && laneFor(ev.voice) !== lane) {
          const own = laneFor(ev.voice);
          if (ottavas.has(lane)) ottavas.set(own, ottavas.get(lane));
          ottavas.delete(lane);
          lane = own;
        }
        if (voices) inBlock.add(lane);
        const span = spans?.[ev.i];
        if (pipes.length && span && staff.kind !== "Ossia") {
          if (textAt != null && hasPlaceBetween(pipes, textAt, span[0])) {
            const list = checks.get(lane.events) ?? [];
            list.push(laneLength(lane));
            checks.set(lane.events, list);
          }
          textAt = span[1];
        }
        const ottava = ottavas.get(lane);
        ottavas.delete(lane);
        if (k === "Rest" && ev.full) {
          const whole = rests(score, laneLength(lane), ev.ticks * Math.max(1, ev.count));
          if (ottava != null && whole.length) whole[0].ottava = ottava;
          // Written as a bar's rest (R2., drawn in the middle of its bar): written so again while it fills its bar (#1039).
          // (A whole note's rest is drawn the same either way: it stays as the model writes it.)
          if (ev.ticks !== notated(1)) for (const r of whole) r.fullBar = true;
          // Words over the bars of rest ("Solo", "tacet"): on the first.
          if (whole.length && ev.texts.length) whole[0].texts = ev.texts.map(([text, dir, italic, bold]) => ({ text, dir, ...(italic ? { italic: true } : {}), ...(bold ? { bold: true } : {}) }));
          // A breath or a text span on a bar's rest: on its first rest, or its last.
          if (whole.length && ev.span_start != null) whole[0].spanStart = ev.span_start;
          if (whole.length && ev.span_stop) whole[whole.length - 1].spanEnd = true;
          if (whole.length && BREATHS_READ[ev.breath]) whole[whole.length - 1].breath = BREATHS_READ[ev.breath];
          if (ev.cross) for (const r of whole) r.cross = ev.cross;
          if (whole.length && before.get(ev.i)?.length) whole[0].before = [...before.get(ev.i)];
          if (ossia && musicNumbers.has(ev.i)) for (const r of whole) r.mirror = true;
          lane.events.push(...whole);
          continue;
        }
        // A spacer or a rest stretched by a factor (s8*7, r4*3): rests filling its time, spacers stay spacers.
        if (k === "Rest" && !ev.tuplet && !ev.scale && ev.ticks !== notated(ev.base, ev.dots) && ev.ticks > 0) {
          const filled = rests(score, laneLength(lane), ev.ticks, Boolean(ev.spacer));
          if (filled.length && ev.cross) for (const r of filled) r.cross = ev.cross;
          if (filled.length && before.get(ev.i)?.length) filled[0].before = [...before.get(ev.i)];
          if (ossia && musicNumbers.has(ev.i)) for (const r of filled) r.mirror = true;
          lane.events.push(...filled);
          continue;
        }
        let tuplet = null;
        if (ev.tuplet) {
          const [tid, n, d] = ev.tuplet;
          if (!tuplets.has(tid)) tuplets.set(tid, newId());
          tuplet = { id: tuplets.get(tid), n, d };
          // The tuplet around it, when they nest.
          if (ev.tuplet_outer) {
            const [oid, on, od] = ev.tuplet_outer;
            if (!tuplets.has(oid)) tuplets.set(oid, newId());
            tuplet.outer = { id: tuplets.get(oid), n: on, d: od };
          }
        }
        const all = ev.texts.map(([text, dir, italic, bold, rich]) => {
          const words = { text, dir, ...(italic ? { italic: true } : {}), ...(bold ? { bold: true } : {}) };
          if (!rich) return words;
          // The markup that says these words — or, when a sign says none (\\musicglyph), the first that is no other words of the note.
          const free = (marked.get(ev.i) ?? []).filter((m) => !m.used);
          const others = ev.texts.filter((t) => !t[4]).map((t) => lettersOf(t[0]));
          const written = free.find((m) => m.words === lettersOf(text)) ?? free.find((m) => !others.includes(m.words));
          if (!written) {
            lost.add("words set in several faces");
            return words;
          }
          written.used = true;
          return { ...words, markup: written.raw };
        });
        // A chord diagram (\fret-diagram) is its shape, not words.
        const diagram = all.find((w) => w.text.startsWith(FRET_MARK));
        const texts = all.filter((w) => w !== diagram);
        // A short word above a note that reads as a chord is its chord symbol.
        const chordAt = texts.findIndex((w) => w.dir < 0 && !w.bold && isChordSymbol(w.text));
        // (A chord written in \\chordmode in a staff of notes is its notes: its name is a line of chord names' to print, #1039.)
        const chord = chordAt >= 0 ? texts.splice(chordAt, 1)[0].text : "";
        // An open or a stopped hi-hat's sign comes with its drum.
        const scripts = drums ? ev.scripts.filter(([name]) => !["open", "stopped"].includes(name)) : ev.scripts;
        const arts = scripts.map(([name]) => name).filter((n) => SCRIPTS[n]);
        if (scripts.some(([name]) => !SCRIPTS[name])) unsupported.add("some articulations");
        // The other pedals (#1039): the sostenuto's and the soft pedal's, pressed and let go.
        const otherPedals = {};
        for (const [controller, on] of ev.pedals ?? []) {
          const pedal = Object.values(PEDALS).find((x) => x.controller === controller);
          if (pedal) otherPedals[on ? pedal.on : pedal.off] = true;
          else unsupported.add("a pedal this editor does not name");
        }
        // A tremolo between two notes: each is drawn as long as the two, and lasts half of that.
        const paired = (ev.trem_beams ?? 0) > 0 && k === "Note";
        const stroke = paired ? 4 * 2 ** ev.trem_beams : 0;
        if (paired && (!TREMOLO_PAIRS.includes(stroke) || ev.dots || ev.base * 2 >= stroke)) unsupported.add("a tremolo between two notes this editor does not write");
        const signs = ev.scripts.map(([name]) => name);
        const byKey = (key) => (key === 42 && signs.includes("stopped") ? "hhc" : key === 46 && !signs.includes("open") ? "hhho" : (DRUMS.find((x) => x.key === key) ?? MORE_DRUMS.find((x) => x.key === key))?.name);
        if (drums && ev.drums.some(([, key]) => !byKey(key))) unsupported.add("a drum this editor does not name");
        const read = makeEvent({
          rest: k === "Rest",
          pitches: drums ? ev.drums.map(([, key]) => drumPitch(byKey(key) ?? "sn")) : ev.pitches.map(([d, alter]) => ({ d, alter })),
          base: paired ? ev.base * 2 : ev.base, dots: ev.dots, tuplet,
          ...(paired ? { tremPair: ev.trem_first ? stroke : "end" } : {}),
          ...otherPedals,
          ...(ev.arpeggio && ARPEGGIO_READ[ev.arp_style] ? { arpStyle: ARPEGGIO_READ[ev.arp_style] } : {}),
          tie: ev.tie, slurStart: ev.slur_on, slurEnd: ev.slur_off, dynamic: ev.dynamic ?? null,
          hairpin: ev.hairpin ?? null, hairpinEnd: ev.hairpin_end, arts, chord, texts,
          // An articulation written above (^) or below (_): -1 or 1, by its name.
          ...(scripts.some(([name, dir]) => SCRIPTS[name] && dir) ? { artDirs: Object.fromEntries(scripts.filter(([name, dir]) => SCRIPTS[name] && dir).map(([name, dir]) => [name, Math.sign(dir)])) } : {}),
          graces: (ev.graces ?? []).map(graceOf),
          grace: ev.grace ?? null, arpeggio: Boolean(ev.arpeggio), gliss: Boolean(ev.gliss), tremolo: ev.tremolo ?? 0,
          ...(ev.after_graces?.length
            ? { afterGraces: ev.after_graces.map(graceOf), afterAt: ev.after_at ?? AFTER_GRACE_AT }
            : {}),
          pedalOn: Boolean(ev.pedal_on), pedalOff: Boolean(ev.pedal_off),
          // A spacer, `s`: takes its time, drawn as nothing. Beams written by hand.
          // \\crossStaff { c4 }: its stem joins the one of the note sounding with it on the staff beside it (#1039).
          ...(k === "Note" && ev.span_stem ? { crossStem: true } : {}),
          ...(k === "Rest" && ev.spacer ? { spacer: true } : {}),
          // …written in a voice of several (`<< { c4 } \\\\ { s4 } >>`): its bar stays in voices, the stems as they were (#1039).
          ...(k === "Rest" && ev.spacer && ev.voice != null ? { voiced: true } : {}),
          ...(ev.beam_on ? { beamStart: true } : {}),
          ...(ev.beam_off ? { beamEnd: true } : {}),
          ...(ottava != null ? { ottava } : {}),
          // Fingerings and string numbers (see setFingering); phrasing slurs.
          ...(!drums && ev.fingers?.length ? { fingers: ev.fingers.map(([text, dir, head, circled]) => ({ text, dir, head: head ?? null, circled })) } : {}),
          ...(ev.phrase_on ? { phraseStart: true } : {}),
          ...(ev.phrase_on && ev.phrase_dir ? { phraseDir: ev.phrase_dir } : {}),
          ...(ev.slur_on && ev.slur_dir ? { slurDir: ev.slur_dir } : {}),
          ...(ev.phrase_off ? { phraseEnd: true } : {}),
          // Real files (#359): cis! and cis?, a crescendo in words, a tie let ring or repeated, a text span, a breath.
          ...(!drums && k === "Note" && ev.forced?.length ? { forced: [...ev.forced] } : {}),
          ...(!drums && k === "Note" && ev.harmonics?.length ? { harmonics: [...ev.harmonics] } : {}),
          ...(!drums && k === "Note" && ev.cautionary?.length ? { cautionary: [...ev.cautionary] } : {}),
          ...(ev.hairpin && HAIRPIN_WORDS.includes(String(ev.hairpin_text ?? "").replace(/\.$/, "")) ? { hairpinWords: ev.hairpin_text.replace(/\.$/, "") } : {}),
          ...(k === "Note" && ev.lv ? { lv: true } : {}),
          ...(k === "Note" && ev.repeat_tie ? { repeatTie: true } : {}),
          ...(ev.span_start != null ? { spanStart: ev.span_start } : {}),
          ...(ev.span_stop ? { spanEnd: true } : {}),
          ...(BREATHS_READ[ev.breath] ? { breath: BREATHS_READ[ev.breath] } : {}),
          // Drawn on another staff, `\change Staff = "down"`: that staff's id.
          ...(ev.cross ? { cross: ev.cross } : {}),
          ...(diagram && k === "Note" ? { fret: diagram.text.slice(FRET_MARK.length), ...(diagram.dir > 0 ? { fretBelow: true } : {}) } : {}),
          // In an ossia, what only mirrors its staff's time: drawn as nothing there.
          ...(ossia && musicNumbers.has(ev.i) ? { mirror: true } : {}),
          // A cue note: another part's, drawn small and not played (\\new CueVoice, \\cueDuring).
          ...(ev.unsupported.includes("cue notes") ? { cue: true } : {}),
          // The \\override, \\set, \\tweak … written before it, as written.
          ...(before.get(ev.i)?.length ? { before: [...before.get(ev.i)] } : {}),
          ...(tweaked.get(ev.i)?.length ? { tweaks: tweaked.get(ev.i).map((x) => ({ ...x })) } : {}),
          // \\scaleDurations n/d: the written value, lasting n/d of itself.
          ...(Array.isArray(ev.scale) && ev.scale[0] > 0 && ev.scale[1] > 0 ? { scale: [ev.scale[0], ev.scale[1]] } : {}),
          // \\partCombineApart and its kin, written before it in a part of a \\partCombine.
          ...(modes.has(ev.i) ? { combineMode: modes.get(ev.i) } : {}),
        });
        if (modes.has(ev.i)) modesRead++;
        // \\stemUp and \\autoBeamOff hold until changed: written where the lane's notes change them.
        if (k === "Note") {
          const was = switches.get(lane) ?? { stem: 0, beam: false };
          if ((ev.stem ?? 0) !== was.stem) read.stemDir = ev.stem ?? 0;
          if (Boolean(ev.no_autobeam) !== was.beam) read.noAutoBeam = Boolean(ev.no_autobeam);
          switches.set(lane, { stem: ev.stem ?? 0, beam: Boolean(ev.no_autobeam) });
        }
        // A note past its bar line, as the engraver cuts it: tied pieces.
        const at = laneLength(lane);
        if (!tuplet && !read.scale && at + ev.ticks > nextBarLine(score, at) + 1e-6) lane.events.push(...pieces(score, read, at, ev.ticks, "whole"));
        else lane.events.push(read);
      }
    }
    // A staff that changes key or metre apart from the first: its own changes, kept as its own.
    if (!first && !drums && started) {
      const derived = keyChanges(score, 0).map((m) => ({ ...m, key: Math.max(-7, Math.min(7, m.key + (out.key ?? score.key) - score.key)) }));
      if (!sameKeys(score, out.key ?? score.key, derived, ownKeys)) {
        out.keys = ownKeys;
        // Its first key's mode, when it is not the score's.
        if (mode && mode !== (score.mode ?? null)) out.mode = mode;
      }
    }
    if (!first && started && !sameTimes(out.time ?? score.time, timeChanges(score, 0), ownTimes)) out.times = ownTimes;
    // An \ottava with no note after it draws nothing.
    if (ottavas.size) lost.add("an \\ottava after the last note");
    if (staff.lyrics) {
      // Sung to a lower voice (\lyricsto "alto"): under that voice's notes, its name kept.
      const voice = staff.lyrics_voice ?? 1;
      const sung = laneFor(voice);
      if (voice > 1) {
        out.lyricsVoice = voice;
        const name = (staff.voices ?? []).find(([, v]) => v === voice)?.[0];
        if (name) out.lyricsName = name;
      }
      const skip = melismata(sung);
      [staff.lyrics, ...(staff.verses ?? [])].forEach((words, v) => {
        let k = 0;
        // A syllable written as markup: its text, as written (see lyricMarkups).
        const raw = (syl) => (syl.markup ? markups?.shift() : null);
        sung.events.forEach((ev, i) => {
          if (skip[i]) return;
          const syl = words[k++];
          if (!syl) return;
          const markup = raw(syl);
          if (syl.text && syl.text !== "_") putSyllable(ev, v + 1, { text: syl.text, hyphen: syl.hyphen, extend: syl.extend, ...(markup ? { markup } : {}) });
        });
        // The syllables past the last note are not sung yet: kept after the others, for the notes to come (#1039).
        const tail = words.slice(k).map((syl) => ({ syl, markup: raw(syl) })).filter(({ syl }) => syl.text && syl.text !== "_");
        if (tail.length) sung.lyricTails = { ...(sung.lyricTails ?? {}), [v + 1]: tail.map(({ syl, markup }) => ({ text: syl.text, hyphen: syl.hyphen, extend: syl.extend, ...(markup ? { markup } : {}) })) };
      });
    }
    // The voices up to the last that sounds: one before it that is silent stays, as rests.
    let kept = others.length;
    // Beside cue notes, a voice of rests is the part's own: its rests are kept.
    const besideCue = out.events.some((x) => x.cue);
    while (kept > 0 && !(others[kept - 1].events.length && (sounding(others[kept - 1].events) || (besideCue && kept === 1 && others[0].events.some((x) => x.rest && !x.spacer))))) kept--;
    for (const other of others.slice(0, kept)) pad(other, laneLength(out));
    placed[k] = [out, ...others.slice(0, kept)];
    // What other staves write after the first one ends.
    if (first && started) while (pending.length) applyMoment(score, pending.shift());
    first = false;
  }
  // Each ossia, kept on the staff it stands over: its bars, its music, its \\with.
  const ossias = parsed.staves.map((st, k) => (st.kind === "Ossia" ? k : -1)).filter((k) => k >= 0);
  if (ossias.length) {
    const bodies = staffWiths(source).filter((w) => w.kind === "Staff" && /\balign(Above|Below)Context\b/.test(w.body ?? ""));
    ossias.forEach((k, n) => {
      const kept = bodies.length === ossias.length ? ossiaOf(score, placed[k], bodies[n].body, placed) : null;
      if (!kept) unsupported.add("an ossia");
      placed[k] = [];
    });
    // The groups, counted in staves without them.
    const shift = (at) => at - ossias.filter((k) => k < at).length;
    score.groups = score.groups.map((g) => ({ ...g, first: shift(g.first), last: shift(g.last) })).filter((g) => g.last >= g.first);
  }
  // Two parts on one staff, one voice over two: their staves marked, or the text read otherwise.
  if (combined && (modesRead !== modes.size || !markCombined(score, parsed, placed, spans, combined))) return { missed: true };
  // A staff kept as written (\\partCombine, \\autoChange): its text, the variables it uses, its notes shown.
  if (source != null && new RegExp(`\\\\(${RAW_COMMANDS.join("|")})\\b`).test(source)) keepRaw(score, parsed, placed, source, spans, unsupported);
  score.staves = placed.flat();
  // What the text wrote in each lane before its bars were filled: its bar checks, and where its music ends.
  const written = score.staves.map((lane) => ({ checks: checks.get(lane.events) ?? [], end: lengthOf(lane) }));
  // A staff whose notes go to another one needs a name to come back to.
  for (const u of staffLanes(score)) {
    if (!score.staves[u].id && voiceLanes(score, u).some((lane) => score.staves[lane].events.some((ev) => ev.cross))) staffId(score, u);
  }
  if (signs.length) {
    const repeats = repeatsFrom(signs);
    if (repeats) score.repeats = repeats;
    else unsupported.add("repeats this editor cannot follow");
  }
  if (unsupported.size) return { unsupported: [...unsupported] };
  if (!score.staves.length) return { unsupported: ["a piece with no staff"] };
  // What each staff's \\with says beside its names, the \\layout blocks, what \\paper says more: kept as written.
  // (An ossia's \\with is its own: see ossiaOf.)
  const isOssiaWith = (w) => /\balign(Above|Below)Context\b/.test(w.body ?? "");
  const withs = staffWiths(source).filter((w) => ["Staff", "DrumStaff", "TabStaff", "RhythmicStaff", "ChordNames", "FiguredBass"].includes(w.kind) && !isOssiaWith(w));
  const more = withs.map((w) => withMore(w.body));
  const plainStaves = parsed.staves.map((st, k) => k).filter((k) => parsed.staves[k].kind !== "Ossia");
  if (withs.length === plainStaves.length) plainStaves.forEach((k, n) => more[n] && placed[k][0] && (placed[k][0].withMore = more[n]));
  else if (more.some(Boolean)) lost.add("what a staff's \\with says beside its name");
  const layout = layoutBlocks(source);
  if (layout.length) score.layout = layout;
  const paper = paperMore(source);
  if (paper.length) score.paper.more = paper;
  // The layout settings the engraver passes over (\\override, \\set, \\with …) and the model does not keep.
  const held = {
    commands: placed.flat().flatMap((lane) => lane.events.flatMap((ev) => [...(ev.before ?? []), ...(ev.tweaks ?? []).map((x) => x.text)])),
    withs: withs.length === plainStaves.length ? more : [],
    layout,
    paper,
  };
  const settings = shortList(passedOverAll(parsed.warnings).filter((name) => !keptName(name, held)));
  if (settings.length) lost.add(`the settings the engraver passes over (${settings.join(", ")})`);
  ensureLength(score, Math.max(...score.staves.map(lengthOf), barStart(score, 1)));
  if (score.staves.some((st) => !isBarLine(score, lengthOf(st)))) return { unsupported: ["a bar left unfinished"] };
  // A double bar at the very end is the final bar line, written anyway.
  const bars = barsOf(score);
  // …and a mark over it is the piece's last (`endMark`): a segno, a coda, a letter or words.
  const atEnd = score.changes.find((c) => c.bar === bars && (c.mark || c.words));
  if (atEnd) score.endMark = atEnd.mark ? { mark: atEnd.mark } : { words: atEnd.words };
  score.changes = score.changes.filter((c) => c.bar < bars);
  // A beam written by hand that does not close in its bar is not written again.
  for (const staff of score.staves) {
    const kept = handBeams(score, staff).filter((b) => b === "[").length;
    if (kept < staff.events.filter((ev) => ev.beamStart).length) lost.add("a beam across a bar line, or around a rest or a longer note");
  }
  // Bars the text wrote too short or too long (#1022): the Review says them.
  const uneven = pipes.length || written.some((w) => !isBarLine(score, w.end)) ? unevenBars(score, written) : [];
  // After a \\transposition, the text's notes are written ones: kept as they sound (#1023).
  concertFromText(score);
  const read = lost.size ? { score, lost: [...lost] } : { score };
  return uneven.length ? { ...read, uneven } : read;
}
