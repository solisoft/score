// MusicXML in and out, in the browser: a file from MuseScore, Sibelius,
// Finale or Dorico read as LilyPond, which the editor then reads as any
// other; and the editor's score written as MusicXML 4.0, for them to open.
//
//   fromMusicXML(text)  → { source, warnings }   partwise MusicXML → LilyPond
//   toMusicXML(score)   → text                   the editor's model → MusicXML
//   unzipMxl(bytes)     → text                   a compressed .mxl's score
//   zipMxl(text)        → bytes                  MusicXML text as a compressed .mxl
//
// Nothing leaves the page. What a file holds that the editor does not
// write (a fifth voice on a staff, quarter tones…) is left out, and each
// such thing is named once in `warnings`.

const V = new URL(import.meta.url).search;
const M = await import(`./score-model.js${V}`);
const { tr } = await import(`./words.js${V}`);

// ---- Reading XML ----------------------------------------------------------------
//
// A small reader, enough for MusicXML: elements, attributes and text;
// comments, processing instructions and the doctype are passed over. It
// runs where DOMParser does not (the tests run in Node).

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, name) => {
    if (name[0] === "#") return String.fromCodePoint(name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
    return ENTITIES[name] ?? all;
  });
}

/** The document's root element: { name, attrs, children, text }. */
export function parseXml(text) {
  const root = { name: "#document", attrs: {}, children: [], text: "" };
  const stack = [root];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("<", i);
    const top = stack[stack.length - 1];
    if (open < 0) break;
    if (open > i) top.text += decode(text.slice(i, open));
    if (text.startsWith("<!--", open)) {
      i = text.indexOf("-->", open) + 3;
      if (i < 3) throw new Error(tr("an unclosed comment"));
      continue;
    }
    if (text.startsWith("<![CDATA[", open)) {
      const end = text.indexOf("]]>", open);
      if (end < 0) throw new Error(tr("an unclosed CDATA section"));
      top.text += text.slice(open + 9, end);
      i = end + 3;
      continue;
    }
    if (text.startsWith("<?", open) || text.startsWith("<!", open)) {
      // A doctype may hold its own [ … ]: the tag ends after it.
      let end = text.indexOf(">", open);
      const bracket = text.indexOf("[", open);
      if (text.startsWith("<!DOCTYPE", open) && bracket >= 0 && bracket < end) end = text.indexOf(">", text.indexOf("]", bracket));
      if (end < 0) throw new Error(tr("an unclosed tag"));
      i = end + 1;
      continue;
    }
    const close = text.indexOf(">", open);
    if (close < 0) throw new Error(tr("an unclosed tag"));
    const tag = text.slice(open + 1, close);
    i = close + 1;
    if (tag[0] === "/") {
      const name = tag.slice(1).trim();
      if (stack.length < 2 || top.name !== name) throw new Error(tr("</{name}> closes nothing", { name }));
      stack.pop();
      continue;
    }
    const empty = tag.endsWith("/");
    const body = empty ? tag.slice(0, -1) : tag;
    const name = /^[^\s/>]+/.exec(body)?.[0];
    if (!name) throw new Error(tr("a tag with no name"));
    const attrs = {};
    for (const m of body.slice(name.length).matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[m[1]] = decode(m[3] ?? m[4]);
    const el = { name, attrs, children: [], text: "" };
    top.children.push(el);
    if (!empty) stack.push(el);
  }
  if (stack.length > 1) throw new Error(tr("<{name}> is never closed", { name: stack[stack.length - 1].name }));
  const element = root.children[0];
  if (!element) throw new Error(tr("no element in the file"));
  return element;
}

const kids = (el, name) => (el ? el.children.filter((c) => c.name === name) : []);
const kid = (el, name) => el?.children.find((c) => c.name === name) ?? null;
const textIn = (el, name) => kid(el, name)?.text.trim() ?? null;
const numberIn = (el, name) => {
  const t = textIn(el, name);
  return t == null || t === "" ? null : Number(t);
};

// ---- Durations and pitches ---------------------------------------------------------

const TYPES = { maxima: 0.125, long: 0.25, breve: 0.5, whole: 1, half: 2, quarter: 4, eighth: 8, "16th": 16, "32nd": 32, "64th": 64, "128th": 128, "256th": 256 };
const TYPE_OF = { 1: "whole", 2: "half", 4: "quarter", 8: "eighth", 16: "16th", 32: "32nd", 64: "64th", 128: "128th" };
const STEPS = ["C", "D", "E", "F", "G", "A", "B"];
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
// The keys' tonics round the circle of fifths, from 11 flats (fes) to 12 sharps.
const FIFTHS = ["feses", "ceses", "geses", "deses", "aeses", "eeses", "beses", "fes", "ces", "ges", "des", "aes", "ees", "bes", "f", "c", "g", "d", "a", "e", "b", "fis", "cis", "gis", "dis", "ais", "eis", "bis", "fisis", "cisis"];
const MODES = { major: 0, minor: 3, ionian: 0, aeolian: 3, dorian: 2, phrygian: 4, lydian: -1, mixolydian: 1, locrian: 5 };

/** A whole note's fraction, `num/den` of a quarter, as LilyPond durations: one when it can, else several to tie. */
function spell(quarters) {
  const out = [];
  let left = quarters;
  for (let guard = 0; left > 1e-9 && guard < 16; guard++) {
    let found = null;
    for (const base of [1, 2, 4, 8, 16, 32, 64, 128]) {
      for (const dots of [2, 1, 0]) {
        const value = (4 / base) * (2 - 1 / 2 ** dots);
        if (value <= left + 1e-9) {
          found = { base, dots, value };
          break;
        }
      }
      if (found) break;
    }
    if (!found) break;
    out.push(found);
    left -= found.value;
  }
  return out;
}

const durationText = ({ base, dots }) => `${base}${".".repeat(dots)}`;

/** MusicXML's <accidental> for an alteration. */
const ACCIDENTAL_SIGNS = { "-2": "flat-flat", "-1": "flat", 0: "natural", 1: "sharp", 2: "double-sharp" };

/** LilyPond's absolute name of a pitch: step letter, alteration, octave marks (c' is middle C, octave 4). */
function pitchText(step, alter, octave) {
  const accidental = { "-2": "eses", "-1": "es", 1: "is", 2: "isis" }[alter] ?? "";
  let name = step.toLowerCase() + accidental;
  name = name.replace(/^ees/, "es").replace(/^aes/, "as");
  const marks = octave - 3;
  return name + (marks > 0 ? "'".repeat(marks) : ",".repeat(-marks));
}

/**
 * `text` as a LilyPond string, on one line: a line break in a part's name or
 * a title goes as a space — written over lines, a string could hold a line
 * that reads as the score's own settings line (`%% eui-score`, #683).
 */
function quoted(text) {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\s*(\r\n|\r|\n)\s*/g, " ")}"`;
}

// ---- The signs MusicXML names (#1039) ----------------------------------------------
//
// Each of the model's scripts as MusicXML writes it, and back. An ornament
// with a hook is the plain one with what MusicXML says of its start and end
// (`approach`, `departure`, `long`); a fermata is its shape; a bowing, a
// harmonic, a heel or a toe a <technical>. What MusicXML has no element for
// (espressivo's little hairpin, a segno over a note, the early-music signs)
// is an <other-articulation> holding LilyPond's name: any reader shows the
// note, and this one reads the sign back.

/** <ornaments>: the element, then its attributes. */
const ORNAMENTS_OUT = {
  trill: ["trill-mark", ""],
  prall: ["inverted-mordent", ""],
  mordent: ["mordent", ""],
  turn: ["turn", ""],
  reverseturn: ["inverted-turn", ""],
  haydnturn: ["haydn", ""],
  slashturn: ["turn", ' slash="yes"'],
  prallprall: ["inverted-mordent", ' long="yes"'],
  prallmordent: ["mordent", ' long="yes"'],
  upprall: ["inverted-mordent", ' long="yes" approach="below"'],
  downprall: ["inverted-mordent", ' long="yes" approach="above"'],
  lineprall: ["inverted-mordent", ' approach="above"'],
  prallup: ["inverted-mordent", ' long="yes" departure="above"'],
  pralldown: ["inverted-mordent", ' long="yes" departure="below"'],
  upmordent: ["mordent", ' approach="below"'],
  downmordent: ["mordent", ' approach="above"'],
};
/** An ornament element as it is told from its kin: its name and what it says of its length, its start, its end, its slash. */
const ornamentKey = (name, attrs) => [name, attrs.long === "yes" ? "long" : "", attrs.approach ?? "", attrs.departure ?? "", attrs.slash === "yes" ? "slash" : ""].join("|");
const ORNAMENT_NAMES = Object.fromEntries(
  Object.entries(ORNAMENTS_OUT).map(([name, [element, attrs]]) => [ornamentKey(element, Object.fromEntries([...attrs.matchAll(/(\w+)="(\w+)"/g)].map((m) => [m[1], m[2]]))), name]),
);
/** <fermata>'s shapes. */
const FERMATAS_OUT = { fermata: "", veryshortfermata: "double-angled", shortfermata: "angled", longfermata: "square", verylongfermata: "double-square", henzeshortfermata: "half-curve", henzelongfermata: "double-dot" };
const FERMATA_NAMES = { ...Object.fromEntries(Object.entries(FERMATAS_OUT).map(([name, shape]) => [shape, name])), normal: "fermata" };
/** <technical>: the element, then its attributes. An organist's left foot is written under the staff, the right over it. */
const TECHNICAL_OUT = {
  upbow: ["up-bow", ""], downbow: ["down-bow", ""], flageolet: ["harmonic", ""], open: ["open-string", ""], stopped: ["stopped", ""],
  snappizzicato: ["snap-pizzicato", ""], thumb: ["thumb-position", ""], halfopen: ["half-muted", ""],
  lheel: ["heel", ' placement="below"'], rheel: ["heel", ' placement="above"'], ltoe: ["toe", ' placement="below"'], rtoe: ["toe", ' placement="above"'],
};
const TECHNICAL_NAMES = { "up-bow": "upbow", "down-bow": "downbow", harmonic: "flageolet", "open-string": "open", stopped: "stopped", "snap-pizzicato": "snappizzicato", "thumb-position": "thumb", "half-muted": "halfopen" };
/** An arpeggio's style and how <arpeggiate> or <non-arpeggiate> says it; a parenthesis, which MusicXML has not, in <other-notation>. */
const ARPEGGIO_PARENTHESIS = "arpeggio-parenthesis";
/** Shape notes: <notehead>'s name for each degree of the key, from its major tonic — seven shapes, or the four of the Sacred Harp. */
const SHAPES_SEVEN = ["do", "re", "mi", "fa", "so", "la", "ti"];
const SHAPES_FOUR = ["fa", "so", "la", "fa", "so", "la", "mi"];
const FOUR_SHAPES = ["sacredHarpHeads", "southernHarmonyHeads"];

// ---- MusicXML → LilyPond ------------------------------------------------------------

const CLEFS_IN = { G2: "treble", F4: "bass", C3: "alto", C4: "tenor", C1: "soprano", F3: "varbaritone", G1: "french", C2: "mezzosoprano", C5: "baritone", F5: "subbass" };
/** A script's LilyPond, `-.` or `\\trill`, written above (^) or below (_) when `placement` says so. */
function placed(text, placement) {
  if (placement !== "above" && placement !== "below") return text;
  return (placement === "above" ? "^" : "_") + (text.startsWith("-") ? text.slice(1) : text);
}
const ARTICULATIONS_IN = { staccato: "-.", accent: "->", tenuto: "--", "strong-accent": "-^", staccatissimo: "-!", "detached-legato": "-_", spiccato: "-!" };
const DYNAMICS_IN = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sf", "sfz", "fp", "rfz", "sfp", "fz"];

/**
 * A partwise MusicXML score as LilyPond: { source, warnings }. Throws, with
 * a sentence a person can read, on a file that is not a score at all.
 */
export function fromMusicXML(text) {
  let root;
  try {
    root = parseXml(text);
  } catch (error) {
    throw new Error(tr("This is not a MusicXML file: {reason}.", { reason: error.message }));
  }
  if (root.name === "score-timewise") throw new Error(tr("This MusicXML file is written measure by measure (timewise); save it part by part (partwise) and open it again."));
  if (root.name !== "score-partwise") throw new Error(tr("This is not a MusicXML score: it holds no <score-partwise>."));
  const warnings = new Set();
  const header = [];
  const title = textIn(kid(root, "work"), "work-title") || textIn(root, "movement-title");
  const creators = kids(kid(root, "identification"), "creator");
  const creator = (type) => creators.find((c) => c.attrs.type === type)?.text.trim() || null;
  const subtitle = kids(root, "credit").find((c) => textIn(c, "credit-type") === "subtitle");
  const fields = {
    title,
    subtitle: subtitle ? kids(subtitle, "credit-words").map((w) => w.text.trim()).join(" ") : null,
    composer: creator("composer"),
    arranger: creator("arranger"),
    poet: creator("lyricist") ?? creator("poet"),
    copyright: textIn(kid(root, "identification"), "rights"),
  };
  // In the order the editor writes them: by name.
  for (const name of Object.keys(fields).sort()) if (fields[name]) header.push(`${name} = ${quoted(fields[name])}`);

  const partInfo = new Map();
  // The groups of parts, by where they start and end among the parts.
  const groups = [];
  const openGroups = new Map();
  let partCount = 0;
  for (const el of kid(root, "part-list")?.children ?? []) {
    if (el.name === "score-part") partCount++;
    if (el.name !== "part-group") continue;
    const number = el.attrs.number ?? "1";
    if (el.attrs.type === "start") {
      openGroups.set(number, {
        first: partCount,
        symbol: textIn(el, "group-symbol") ?? "none",
        barline: textIn(el, "group-barline") ?? "yes",
        name: kid(el, "group-name")?.attrs["print-object"] === "no" ? "" : textIn(el, "group-name") ?? "",
        short: textIn(el, "group-abbreviation") ?? "",
      });
    } else if (el.attrs.type === "stop" && openGroups.has(number)) {
      groups.push({ ...openGroups.get(number), last: partCount - 1 });
      openGroups.delete(number);
    }
  }
  for (const sp of kids(kid(root, "part-list"), "score-part")) {
    const shown = kid(sp, "part-name")?.attrs["print-object"] !== "no";
    const program = numberIn(kid(sp, "midi-instrument"), "midi-program");
    const drums = new Map();
    for (const mi of kids(sp, "midi-instrument")) {
      const key = numberIn(mi, "midi-unpitched");
      if (key) drums.set(mi.attrs.id, key - 1);
    }
    partInfo.set(sp.attrs.id, {
      name: shown ? textIn(sp, "part-name") ?? "" : "",
      short: shown ? textIn(sp, "part-abbreviation") ?? "" : "",
      sound: program ? M.PROGRAMS[program - 1] ?? null : null,
      drums,
    });
  }

  const parts = kids(root, "part");
  if (!parts.length) throw new Error(tr("This MusicXML score has no part."));
  // The staff names given so far (\\change Staff, \\lyricsto): each once in the score.
  const taken = new Set();
  // A file this editor wrote: its <stem> are the stems \\stemUp and \\stemDown turned (others write every note's).
  const ours = kids(kid(kid(root, "identification"), "encoding"), "software").some((s) => s.text.trim() === "eui-score");
  // The shape notes of each staff, as this editor named them (see writing): "P1:1" → "funkHeadsMinor".
  let headSets = {};
  try {
    headSets = JSON.parse(kids(kid(kid(root, "identification"), "miscellaneous"), "miscellaneous-field").find((f) => f.attrs.name === "lilypond-heads")?.text ?? "{}");
  } catch {}
  const blocks = parts.map((part, p) => readPart(part, { ...(partInfo.get(part.attrs.id) ?? { name: "", short: "", sound: null, drums: new Map() }), taken, index: p, ours, id: part.attrs.id, headSets }, p === 0, warnings));
  const head = header.length ? `\\header {\n  ${header.join("\n  ")}\n}\n` : "";
  const indent = (text) => text.replace(/^/gm, "  ");
  // Parts `from`…`to`, each group that starts there around its parts.
  const nest = (from, to, left) => {
    const out = [];
    let n = from;
    while (n <= to) {
      const g = left.filter((x) => x.first === n && x.last <= to).sort((x, y) => y.last - x.last)[0];
      if (!g) {
        out.push(blocks[n]);
        n++;
        continue;
      }
      const inner = nest(g.first, g.last, left.filter((x) => x !== g));
      // A brace around one part that is already a piano's adds nothing.
      if (g.first === g.last) {
        out.push(inner);
        n = g.last + 1;
        continue;
      }
      const kind = g.symbol === "brace" ? "\\new PianoStaff" : g.symbol === "bracket" || g.symbol === "square" ? (g.barline === "no" ? "\\new ChoirStaff" : "\\new StaffGroup") : "";
      const names = (g.name ? `instrumentName = ${quoted(g.name)} ` : "") + (g.short ? `shortInstrumentName = ${quoted(g.short)} ` : "");
      out.push(`${kind ? kind + " " : ""}${kind && names ? `\\with { ${names}} ` : ""}<<\n${indent(inner)}\n>>`);
      n = g.last + 1;
    }
    return out.join("\n");
  };
  const valid = groups.filter((g) => g.first <= g.last && g.last < blocks.length);
  const whole = valid.find((g) => g.first === 0 && g.last === blocks.length - 1 && g.first < g.last);
  // One staff whose words follow a voice: its Lyrics line beside it, inside << >>.
  // A piano's part is a group of its own already: its words are inside it.
  const grouped = /^\\new [A-Za-z]+Staff (\\with \{[^}]*\} )?<</.test(blocks[0] ?? "");
  const body = blocks.length === 1 ? (!grouped && /\\lyricsto|\\new FiguredBass/.test(blocks[0]) ? `<<\n${indent(blocks[0])}\n>>` : blocks[0]) : whole ? nest(0, blocks.length - 1, valid) : `<<\n${indent(nest(0, blocks.length - 1, valid))}\n>>`;
  // Bars of rest drawn as one (<multiple-rest>): gathered, as \\compressMMRests gathers them.
  const gathered = parts.some((part) => kids(part, "measure").some((m) => kids(m, "attributes").some((a) => kid(kid(a, "measure-style"), "multiple-rest"))));
  // The page this editor set, in a file it wrote.
  const page = ours ? kids(kid(kid(root, "identification"), "miscellaneous"), "miscellaneous-field").find((f) => f.attrs.name === "lilypond-page")?.text.trim() : "";
  return { source: `${page ? `${page}\n` : ""}${head}${gathered ? "\\compressMMRests " : ""}${body}\n`, warnings: [...warnings] };
}

/** One part's staves, as LilyPond. */
function readPart(part, info, first, warnings) {
  let divisions = 1;
  let staves = 1;
  // Per staff: its voices (MusicXML's voice ids, in the order they come), its lanes' music, its lyrics.
  const staffOf = (n) => {
    while (lanes.length < n) {
      const counts = [0, 1, 2, 3].map(() => ({ sung: 0, tiedOver: false }));
      lanes.push({ drums: false, voices: [], lanes: [[], [], [], []], pos: [0, 0, 0, 0], lyrics: new Map(), lyricLane: null, shapes: new Set(), counts, queue: [[], [], [], []], pending: [], byVoice: new Map(), timed: [], measureFrom: 0 });
    }
    return lanes[n - 1];
  };
  const lanes = [];
  staffOf(1);
  let time = [4, 4];
  let measureStart = 0;
  let transpose = null;
  const tupletOpen = new Map();
  const graces = new Map();
  const lastNote = new Map();
  // A lane's beam begun and not yet ended: the note it begins on.
  const beamFrom = new Map();
  const slurDepth = new Map();
  let firstMeasure = true;
  const laneKey = (s, v) => `${s}:${v}`;
  // Each voice's staff (MusicXML numbers voices across the part), the staff
  // its last note was drawn on when another, and the staves notes cross to
  // or from: named, `\\new Staff = "P1s2"`.
  // A figured bass's figures, each `{ at, text, length }` in quarters, and where the next one starts.
  const figuresRead = [];
  let figureNext = null;
  const voiceHome = new Map();
  // Voices numbered by staff, 1–4 the first's and 5–8 the second's (as MuseScore and this editor write
  // them): a voice's staff is its number's, even when its first note is drawn on the other (#415).
  const byNumber = kids(part, "measure").some((m) => kids(m, "note").some((n) => Number(textIn(n, "voice") ?? 1) >= 5));
  const numberedHome = new Set();
  // Each lane's stems as its last note turned them.
  const stems = new Map();
  const lastCross = new Map();
  const crossing = new Set();
  // "up" and "down" for a piano, as the editor names them; a later piano's "up2", "down2".
  const names = new Map();
  const unique = (wanted) => {
    let name = wanted;
    for (let k = 2; info.taken?.has(name); k++) name = `${wanted}${k}`;
    info.taken?.add(name);
    return name;
  };
  const staffName = (n) => {
    if (!names.has(n)) names.set(n, unique(staves === 2 ? (n === 1 ? "up" : "down") : `staff${n}`));
    return names.get(n);
  };
  // A voice words are sung to: named after its part ("alto"), else its staff.
  const voiceName = (n, lane) => unique(`${(info.name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") || `part${(info.index ?? 0) + 1}`}${staves > 1 ? `staff${n}` : ""}v${lane + 1}`);

  /** Lane `v` (0 to 3: voices 1 to 4) of staff `s`, filled to absolute time `at` (divisions) with rests or spacers. */
  function fill(staff, v, at) {
    // The commands due by then, each where its time falls.
    const queue = staff.queue[v];
    while (queue.length && queue[0].at <= at + 1e-9) {
      const due = queue.shift();
      gap(staff, v, due.at);
      staff.lanes[v].push(due.text);
    }
    gap(staff, v, at);
  }

  function gap(staff, v, at) {
    const missing = at - staff.pos[v];
    if (missing <= 1e-9) return;
    const pieces = spell(missing / divisions);
    staff.lanes[v].push(...pieces.map((d) => (v === 0 ? "r" : "s") + durationText(d)));
    staff.pos[v] = at;
  }

  /**
   * A command (a clef, a key…) in lane `v` of `staff`, where time `at` falls:
   * ahead of the lane (a key read on a piano's upper staff, its lower one not
   * there yet), it waits for the lane's music to reach it.
   */
  function put(staff, v, at, text) {
    if (at > staff.pos[v] + 1e-9) {
      staff.queue[v].push({ at, text });
      staff.queue[v].sort((x, y) => x.at - y.at);
      return;
    }
    fill(staff, v, at);
    staff.lanes[v].push(text);
  }

  /** A grace note (or chord) as LilyPond writes it. */
  // A grace note with its fingering, as a note's: c8-2, <c-1 e-3>16.
  const graceText = (g) => {
    const marks = g.marks ?? [];
    const head = g.pitches.length > 1 ? `<${g.pitches.map((p, k) => p + (marks[k] ?? "")).join(" ")}>${durationText(g.value)}` : g.pitches[0] + durationText(g.value) + (marks[0] ?? "");
    // A grace note tied into its note: \grace { bes,16 f~ } f2. (#1102).
    return head + (g.tied ? "~" : "");
  };

  /**
   * Grace notes after a note (\afterGrace). MusicXML has none of its own:
   * MuseScore and Finale write them as <grace/> notes after their note, and
   * read them so when they end the measure. Here, the grace notes of lane
   * `key` (`pending`) are its last note's after-grace notes when they come
   * (a) at the end of the measure (or of the score), with a note of the lane
   * before them in that measure; (b) before a rest, which takes no grace
   * notes; or (c) marked steal-time-previous, the time they take from the
   * note before: the part of it they start at (\afterGrace's fraction, 3/4
   * when not said). Anywhere else, they are the next note's, as before.
   * Answers whether they were taken.
   */
  function graceAfter(key, pending) {
    const main = lastNote.get(key);
    if (!main || main.rest || main.after) return false;
    const steal = pending.find((g) => g.steal > 0)?.steal;
    main.after = { written: pending.map(graceText), at: steal > 0 && steal < 100 ? Math.min(63, Math.max(1, Math.round((1 - steal / 100) * 64))) / 64 : M.AFTER_GRACE_AT };
    main.render();
    graces.set(key, []);
    return true;
  }

  /** What goes after the next note of a staff: dynamics, words, pedal, wedges. */
  function attach(staff, text, voice = null) {
    if (voice == null) staff.pending.push(text);
    else staff.byVoice.set(voice, [...(staff.byVoice.get(voice) ?? []), text]);
  }

  for (const measure of kids(part, "measure")) {
    let cursor = measureStart;
    let measureLength = 0;
    const leftBar = [];
    const rightBar = [];
    // This measure's repeat signs and endings: { forward, backward, start: number, stop: bool }.
    const signs = { forward: false, backward: false, start: 0, stop: false };
    const at = (s) => staffOf(s);
    for (const el of measure.children) {
      if (el.name === "attributes") {
        divisions = numberIn(el, "divisions") ?? divisions;
        const transposing = kid(el, "transpose");
        if (transposing) transpose = { diatonic: (numberIn(transposing, "diatonic") ?? 0) + 7 * (numberIn(transposing, "octave-change") ?? 0), chromatic: (numberIn(transposing, "chromatic") ?? 0) + 12 * (numberIn(transposing, "octave-change") ?? 0) };
        const count = numberIn(el, "staves");
        if (count) {
          staves = count;
          staffOf(count);
        }
        const key = kid(el, "key");
        if (key && numberIn(key, "fifths") != null) {
          // A transposing staff's key is written: its sound's is the one kept.
          const fifths = transpose ? spellFifths(numberIn(key, "fifths") + 7 * transpose.chromatic) : numberIn(key, "fifths");
          const mode = (textIn(key, "mode") ?? "major").toLowerCase();
          if (!(mode in MODES)) warnings.add(tr("the mode “{mode}”, read as major", { mode }));
          const tonic = FIFTHS[fifths + (MODES[mode] ?? 0) + 15];
          const name = MODES[mode] != null && mode !== "ionian" && mode !== "aeolian" ? mode : mode === "aeolian" ? "minor" : "major";
          for (let s = 1; s <= staves; s++) if (!at(s).drums) put(at(s), 0, cursor, `\\key ${tonic} \\${name}`);
        }
        const t = kid(el, "time");
        if (t && kid(t, "beats")) {
          const beats = textIn(t, "beats");
          const beatType = numberIn(t, "beat-type");
          const total = beats.split("+").reduce((sum, x) => sum + Number(x), 0);
          time = [total, beatType];
          for (let s = 1; s <= staves; s++) put(at(s), 0, cursor, `\\time ${beats}/${beatType}`);
        } else if (t && kid(t, "senza-misura")) warnings.add(tr("a part without bar lines (senza misura)"));
        for (const clef of kids(el, "clef")) {
          const s = Number(clef.attrs.number ?? 1);
          const sign = textIn(clef, "sign");
          const line = textIn(clef, "line") ?? (sign === "G" ? "2" : sign === "F" ? "4" : "3");
          const octave = numberIn(clef, "clef-octave-change") ?? 0;
          let name;
          if (sign === "percussion") {
            name = "percussion";
            at(s).drums = true;
          } else if (sign === "TAB") {
            // A tablature: its notes, drawn as frets (\\new TabStaff), with no clef.
            at(s).tab = true;
            continue;
          } else name = CLEFS_IN[sign + line];
          if (!name) {
            warnings.add(tr("the clef {sign} on line {line}, read as a treble clef", { sign, line }));
            name = "treble";
          }
          if (octave && name !== "percussion") name = `"${name}${octave < 0 ? "_" : "^"}${8 * Math.abs(octave) - (Math.abs(octave) - 1)}"`;
          if (name === "percussion") continue;
          put(at(s), 0, cursor, `\\clef ${name}`);
        }
      } else if (el.name === "backup") {
        cursor -= numberIn(el, "duration") ?? 0;
      } else if (el.name === "forward") {
        cursor += numberIn(el, "duration") ?? 0;
        measureLength = Math.max(measureLength, cursor - measureStart);
      } else if (el.name === "direction") {
        const s = Number(textIn(el, "staff") ?? 1);
        // Later in the bar (<offset>): on the note that starts then, or the first after.
        const offset = numberIn(el, "offset") ?? 0;
        // In a file this editor wrote, a mark says the voice it belongs to (<voice>): it goes on that
        // voice's next note, not on the first lane's — a second voice's hairpin came back on the first (#1102).
        const voiceOf = info.ours ? textIn(el, "voice")?.trim() || null : null;
        const later = (staff, text) => (offset > 0 ? staff.timed.push({ at: cursor + offset, text, voice: voiceOf }) : attach(staff, text, voiceOf));
        const above = el.attrs.placement !== "below";
        const types = kids(el, "direction-type").flatMap((dt) => dt.children);
        const sound = kid(el, "sound");
        // Words with a metronome mark, or with a speed to play at: a tempo mark.
        const metronome = types.find((d) => d.name === "metronome");
        const words = types.filter((d) => d.name === "words" && d.text.trim()).map((d) => d.text.trim()).join(" ");
        if (metronome || sound?.attrs.tempo) {
          if (first) {
            const unit = metronome ? TYPES[textIn(metronome, "beat-unit")] : 4;
            const dotted = metronome && kid(metronome, "beat-unit-dot") ? "." : "";
            const bpm = metronome ? numberIn(metronome, "per-minute") : Number(sound.attrs.tempo);
            const speed = unit >= 1 && bpm ? ` ${unit}${dotted} = ${Math.round(bpm)}` : "";
            if (speed || words) put(at(1), 0, cursor, `\\tempo${words ? ` ${quoted(words)}` : ""}${speed}`);
          }
          continue;
        }
        // Bold words over the start of a bar, and nothing else: a tempo with no speed.
        const bold = types.length === 1 && types[0].name === "words" && types[0].attrs["font-weight"] === "bold";
        if (bold && words && cursor === measureStart && above) {
          if (first) put(at(1), 0, cursor, `\\tempo ${quoted(words)}`);
          continue;
        }
        // A jump, D.S. al Coda or Fine, over the bar line it stands against.
        // The soft pedal has no <pedal> of its own: its words, and what it sounds (<sound soft-pedal>).
        if (sound?.attrs["soft-pedal"]) {
          later(at(s), sound.attrs["soft-pedal"] === "yes" ? "\\unaCorda" : "\\treCorde");
          continue;
        }
        const jump = Object.values(M.JUMPS).find((j) => j.toLowerCase() === words.toLowerCase());
        if (jump) {
          if (first) put(at(1), 0, cursor, jump === "Fine" ? "\\fine" : `\\jump ${quoted(jump)}`);
          continue;
        }
        for (const dt of kids(el, "direction-type")) {
          for (const d of dt.children) {
            if (d.name === "dynamics") {
              const mark = d.children[0]?.name;
              if (DYNAMICS_IN.includes(mark)) later(at(s), `\\${mark === "fz" ? "sfz" : mark === "sfp" ? "fp" : mark}`);
              else if (mark) warnings.add(tr("some dynamics"));
            } else if (d.name === "wedge") {
              const type = d.attrs.type;
              later(at(s), type === "crescendo" ? "\\<" : type === "diminuendo" ? "\\>" : "\\!");
            } else if (d.name === "words" && d.text.trim()) {
              const styles = (d.attrs["font-weight"] === "bold" ? "\\bold " : "") + (d.attrs["font-style"] === "italic" ? "\\italic " : "");
              const words = d.text.trim();
              later(at(s), `${above ? "^" : "_"}${styles ? `\\markup ${styles}${quoted(words)}` : quoted(words)}`);
            } else if (d.name === "pedal") {
              const type = d.attrs.type;
              // The sostenuto pedal is the second pedal (number="2"): its start says its name, its stop its number.
              const sostenuto = type === "sostenuto" || d.attrs.number === "2";
              if (sostenuto) later(at(s), type === "stop" ? "\\sostenutoOff" : type === "change" ? "\\sostenutoOff\\sostenutoOn" : "\\sostenutoOn");
              else if (type === "start") later(at(s), "\\sustainOn");
              else if (type === "stop") later(at(s), "\\sustainOff");
              else if (type === "change") later(at(s), "\\sustainOff\\sustainOn");
            } else if (d.name === "octave-shift") {
              // 8va is a shift "down": the notes drawn lower than they sound.
              const octaves = Number(d.attrs.size ?? 8) >= 15 ? 2 : 1;
              const shift = d.attrs.type === "down" ? octaves : d.attrs.type === "up" ? -octaves : 0;
              put(at(s), 0, cursor, `\\ottava #${shift}`);
            } else if (d.name === "rehearsal" && first) {
              put(at(1), 0, cursor, "\\mark \\default");
            } else if (d.name === "segno" && first) {
              put(at(1), 0, cursor, "\\segnoMark");
            } else if (d.name === "coda" && first) {
              put(at(1), 0, cursor, "\\codaMark");
            }
          }
        }
      } else if (el.name === "harmony") {
        const chord = chordName(el);
        const offset = numberIn(el, "offset") ?? 0;
        // Later in the bar (<offset>): on the note that starts then, or the first after.
        if (chord && offset > 0) at(Number(textIn(el, "staff") ?? 1)).timed.push({ at: cursor + offset, text: `^${quoted(chord)}` });
        else if (chord) attach(at(Number(textIn(el, "staff") ?? 1)), `^${quoted(chord)}`);
      } else if (el.name === "barline") {
        const repeat = kid(el, "repeat")?.attrs.direction;
        const style = textIn(el, "bar-style");
        const ending = kid(el, "ending");
        if (repeat === "forward") signs.forward = true;
        if (repeat === "backward") signs.backward = true;
        // Played more than twice: <repeat direction="backward" times="3"/>.
        if (repeat === "backward" && Number(kid(el, "repeat").attrs.times) > 2) signs.times = Number(kid(el, "repeat").attrs.times);
        if (ending?.attrs.type === "start") signs.start = Number(/\d+/.exec(ending.attrs.number ?? "1")?.[0] ?? 1);
        if (ending && ending.attrs.type !== "start") signs.stop = true;
        const side = el.attrs.location === "left" ? leftBar : rightBar;
        if (!repeat && style === "light-heavy") side.push("|.");
        else if (!repeat && style === "light-light") side.push("||");
      } else if (el.name === "print" && first) {
        if (el.attrs["new-page"] === "yes" && measureStart > 0) put(at(1), 0, cursor, "\\pageBreak");
        else if (el.attrs["new-system"] === "yes" && measureStart > 0) put(at(1), 0, cursor, "\\break");
      } else if (el.name === "note") {
        readNote(el);
        if (!kid(el, "chord")) figureNext = null;
      } else if (el.name === "figured-bass") {
        // Before the note it starts on; one after another, each after the one before.
        const at = figureNext ?? cursor;
        const length = numberIn(el, "duration");
        figuresRead.push({ at: at / divisions, text: figuresIn(el), length: length ? length / divisions : null });
        figureNext = length ? at + length : null;
      }
    }
    // Grace notes ending the measure, after a note of their lane in it: that note's \afterGrace.
    for (const [key, pending] of graces) if (pending.length && lastNote.get(key)?.start >= measureStart) graceAfter(key, pending);

    // The measure's length: the longest lane, or the metre's for an empty one.
    const metre = (4 * time[0] * divisions) / time[1];
    const filled = Math.max(measureLength, ...lanes.flatMap((st) => st.pos.map((p) => p - measureStart)));
    const length = filled > 0 ? filled : metre;
    if (length < metre - 1e-9 && measure.attrs.implicit === "yes") {
      // Its length as \\partial writes it: one value, or a count of one (8*3).
      let partial = null;
      try {
        partial = M.pickupText(Math.round((length / divisions) * (M.WHOLE / 4)));
      } catch {
        warnings.add(tr("a pickup bar of an odd length"));
      }
      // Just before the first note, after the clef, key and metre.
      if (partial) {
        for (const st of lanes) {
          // Its first note in this measure: a later bar's (#408) or the first's.
          const from = firstMeasure ? 0 : st.measureFrom ?? 0;
          const found = st.lanes[0].slice(from).findIndex((x) => x && !x.startsWith("\\"));
          const k = found < 0 ? -1 : from + found;
          st.lanes[0].splice(k < 0 ? st.lanes[0].length : k, 0, `\\partial ${partial}`);
        }
      }
    }
    measureStart += length;
    for (const st of lanes) {
      // Each voice the staff has so far: one that comes later is filled from the start.
      for (let v = 0; v < Math.max(1, st.voices.length); v++) {
        fill(st, v, measureStart);
        st.lanes[v].push("|");
      }
    }
    const right = rightBar[0];
    for (const st of lanes) {
      const lane = st.lanes[0];
      if (right) lane.splice(lane.length - 1, 0, `\\bar "${right}"`);
      // Repeats and endings, as \repeat volta … \alternative { { … } { … } }.
      const insert = (k, text) => {
        lane.splice(k, 0, text);
        return k + 1;
      };
      // A repeat opens after the clef, key and metre that start its first bar.
      const opening = (k) => {
        let at = k ?? 0;
        while (/^\\(clef|key|time|partial) /.test(lane[at] ?? "")) at++;
        lane.splice(at, 0, "\\repeat volta @ {");
      };
      let from = st.measureFrom;
      if (st.alternative === "between" && (signs.start <= 1 || signs.forward)) {
        from = insert(from, "}");
        st.alternative = null;
        st.repeatFrom = from;
      }
      if (signs.forward) st.repeatFrom = from;
      if (signs.start === 1) {
        opening(st.repeatFrom);
        from = insert(from + 1, "} \\alternative { {");
        st.alternative = "in";
        st.endings = 1;
      } else if (signs.start > 1 && st.alternative === "between") {
        from = insert(from, "{");
        st.alternative = "in";
        st.endings = (st.endings ?? 1) + 1;
      }
      if (signs.stop && st.alternative === "in") {
        lane[lane.length - 1] = "}";
        st.alternative = "between";
      } else if (signs.backward && !st.alternative) {
        opening(st.repeatFrom);
        lane[lane.length - 1] = "}";
        st.repeatFrom = lane.length;
      }
      if (signs.times) st.times = Math.max(st.times ?? 0, signs.times);
      // The number of times: the endings', once they are all known, or the times the repeat sign says.
      if (st.alternative !== "in") {
        const k = lane.lastIndexOf("\\repeat volta @ {");
        if (k >= 0) {
          lane[k] = `\\repeat volta ${Math.max(2, st.alternative === "between" ? st.endings : 2, st.times ?? 0)} {`;
          st.times = 0;
        }
      }
      st.measureFrom = lane.length;
    }
    firstMeasure = false;
    cursor = measureStart;

    function readNote(note) {
      const isChord = Boolean(kid(note, "chord"));
      const isGrace = Boolean(kid(note, "grace"));
      const voiceId = textIn(note, "voice") ?? "1";
      let s = Number(textIn(note, "staff") ?? 1);
      // A voice is its first note's staff's. A note of it on the other staff,
      // going on from where the voice is there, is drawn on that staff
      // (\\change Staff); a voice the other staff has as its own stays there.
      if (!voiceHome.has(voiceId)) {
        const numbered = byNumber && /^\d+$/.test(voiceId) ? Math.floor((Number(voiceId) - 1) / 4) + 1 : 0;
        voiceHome.set(voiceId, numbered >= 1 && numbered <= staves ? numbered : s);
        if (numbered >= 1 && numbered <= staves && numbered !== s) numberedHome.add(voiceId);
      }
      const home = voiceHome.get(voiceId);
      let drawnOn = null;
      if (home !== s && s <= staves && !at(s).voices.includes(voiceId)) {
        const k = at(home).voices.indexOf(voiceId);
        // A voice its number puts on its staff starts there even when it starts drawn on the other.
        const goesOn = isChord ? lastCross.get(voiceId) === s : k >= 0 ? at(home).pos[k] <= cursor + 1e-9 : numberedHome.has(voiceId);
        if (goesOn) {
          drawnOn = s;
          s = home;
        }
      }
      if (!isChord && !isGrace) lastCross.set(voiceId, drawnOn);
      const staff = at(s);
      let v = staff.voices.indexOf(voiceId);
      if (v < 0) {
        // The first voice met is the first lane; another goes to the lane its
        // number says (voice 3 or 7 to the third: stems up), else the first free one.
        const free = [0, 1, 2, 3].filter((k) => staff.voices[k] == null);
        const wanted = /^\d+$/.test(voiceId) ? (Number(voiceId) - 1) % 4 : -1;
        v = staff.voices.length === 0 ? 0 : wanted >= 1 && free.includes(wanted) ? wanted : free[0] ?? -1;
        if (v < 0) {
          warnings.add(tr("a fifth voice on a staff, left out"));
          if (!isChord && !isGrace) cursor += numberIn(note, "duration") ?? 0;
          return;
        }
        staff.voices[v] = voiceId;
      }
      const key = laneKey(s, v);
      const duration = numberIn(note, "duration") ?? 0;
      const start = isChord ? lastNote.get(key)?.start ?? cursor : cursor;
      const rest = kid(note, "rest");
      const unpitched = kid(note, "unpitched");
      let pitch = null;
      if (!rest) {
        if (unpitched || staff.drums) {
          const instrument = kid(note, "instrument")?.attrs.id;
          const midi = info.drums.get(instrument);
          const drum = midi != null ? M.drumByKey(midi) : null;
          if (!drum) warnings.add(tr("a drum this editor does not name, read as a snare"));
          pitch = drum ?? "sn";
          staff.drums = true;
        } else {
          const p = kid(note, "pitch");
          let step = STEPS.indexOf(textIn(p, "step"));
          let alter = numberIn(p, "alter") ?? 0;
          let octave = numberIn(p, "octave") ?? 4;
          if (!Number.isInteger(alter)) {
            warnings.add(tr("quarter tones, rounded"));
            alter = Math.round(alter);
          }
          if (transpose) {
            // Written for a transposing instrument: the sounding pitch.
            const d = octave * 7 + step + transpose.diatonic;
            const key12 = octave * 12 + NATURAL[step] + alter + transpose.chromatic;
            step = ((d % 7) + 7) % 7;
            octave = Math.floor(d / 7);
            alter = key12 - (octave * 12 + NATURAL[step]);
          }
          if (Math.abs(alter) > 2) {
            warnings.add(tr("a pitch spelled with more than two sharps or flats"));
            alter = Math.sign(alter) * 2;
          }
          pitch = pitchText(STEPS[step], alter, octave);
          // An accidental forced (cis!) or in parentheses (cis?), in a file this editor wrote: it writes
          // <accidental> for those alone; other programs write every one they draw (#1085).
          const sign = kid(note, "accidental");
          if (info.ours && sign) pitch += sign.attrs.cautionary === "yes" || sign.attrs.parentheses === "yes" ? "?" : "!";
        }
      }
      // The written value: its type and dots, or what its duration spells.
      const type = textIn(note, "type");
      const dots = kids(note, "dot").length;
      const tm = kid(note, "time-modification");
      // One of a tremolo's two notes (<tremolo type="start"> … "stop"): each is written as long as the two last,
      // "two in the time of one"; in LilyPond they are strokes, \\repeat tremolo 4 { c16 e16 }.
      const tremoloOf = kids(note, "notations").flatMap((n) => kids(n, "ornaments")).flatMap((o) => kids(o, "tremolo")).find((t) => t.attrs.type === "start" || t.attrs.type === "stop");
      const stroke = tremoloOf && !rest && !isGrace ? 8 * 2 ** (Math.max(1, Math.min(3, Number(tremoloOf.text.trim() || 2))) - 1) : 0;
      const ratio = tm && !stroke ? { n: numberIn(tm, "actual-notes"), d: numberIn(tm, "normal-notes") } : null;
      let values;
      if (stroke) values = [{ base: stroke, dots: 0 }];
      else if (type && TYPES[type] >= 1 && TYPES[type] <= 128) values = [{ base: TYPES[type], dots }];
      else if (type && TYPES[type] < 1) {
        warnings.add(tr("a breve or longer note, cut into tied whole notes"));
        values = spell((4 / TYPES[type]) * (2 - 1 / 2 ** dots));
      } else values = spell((duration / divisions) * (ratio ? ratio.n / ratio.d : 1));
      if (isGrace) {
        if (rest || isChord) {
          if (isChord && graces.get(key)?.length) {
            const g = graces.get(key)[graces.get(key).length - 1];
            g.pitches.push(pitch);
            g.marks.push(fingeringText(kids(note, "notations")));
          }
          return;
        }
        const list = graces.get(key) ?? [];
        const grace = kid(note, "grace");
        // With its fingering, as a note's.
        const tied = kids(note, "tie").some((x) => x.attrs.type === "start");
        list.push({ pitches: [pitch], marks: [fingeringText(kids(note, "notations"))], value: values[0], slash: grace.attrs.slash === "yes", steal: Number(grace.attrs["steal-time-previous"]) || 0, following: Number(grace.attrs["steal-time-following"]) || 0, tied });
        graces.set(key, list);
        return;
      }
      if (isChord) {
        const last = lastNote.get(key);
        if (last && !rest) {
          last.pitches.push(pitch);
          last.marks.push(fingeringText(kids(note, "notations")));
          // A bracket is said on the chord's lowest and highest notes: on any of them, it is the chord's.
          if (kids(note, "notations").some((n) => kids(n, "non-arpeggiate").length)) last.arpeggio = "bracket";
          last.render();
        }
        return;
      }
      fill(staff, v, start);
      if (!rest && textIn(note, "notehead")) staff.shapes.add(textIn(note, "notehead").trim());
      // A stem turned by hand, in a file this editor wrote: \\stemUp, \\stemDown, \\stemNeutral where it changes.
      if (info.ours && !rest) {
        const dir = { up: 1, down: -1 }[textIn(note, "stem")] ?? 0;
        if (dir !== (stems.get(key) ?? 0)) staff.lanes[v].push(["\\stemNeutral", "\\stemUp", "\\stemDown"][dir === 0 ? 0 : dir > 0 ? 1 : 2]);
        stems.set(key, dir);
      }
      const notations = kids(note, "notations");
      const has = (name) => notations.some((n) => kids(n, name).length);
      const each = (name) => notations.flatMap((n) => kids(n, name));
      let suffix = "";
      if (kids(note, "tie").some((t) => t.attrs.type === "start") || each("tied").some((t) => t.attrs.type === "start")) suffix += "~";
      // A beam as it was drawn, written once it ends: its first note opens it, its last closes it.
      const beam = isChord ? null : kids(note, "beam").find((b) => (b.attrs.number ?? "1") === "1")?.text.trim();
      // Slurs by their number: one is a slur, a second one at the same time a
      // phrasing slur (\\( \\)); MusicXML has no phrasing slur of its own.
      const open = slurDepth.get(key) ?? { slur: null, phrase: null };
      const depth = open.slur != null ? 1 : 0;
      for (const x of each("slur").filter((y) => y.attrs.type === "stop")) {
        const n = x.attrs.number ?? "1";
        if (open.phrase === n) {
          suffix += "\\)";
          open.phrase = null;
        } else if (open.slur != null) {
          suffix += ")";
          open.slur = null;
        }
      }
      let slurStarts = 0;
      for (const x of each("slur").filter((y) => y.attrs.type === "start")) {
        const n = x.attrs.number ?? "1";
        if (open.slur == null && (n === "1" || open.phrase != null)) {
          suffix += "(";
          open.slur = n;
          slurStarts++;
        } else if (open.phrase == null && open.slur !== n) {
          suffix += "\\(";
          open.phrase = n;
        }
      }
      slurDepth.set(key, open);
      for (const art of notations.flatMap((n) => kids(n, "articulations")).flatMap((a) => a.children)) {
        if (ARTICULATIONS_IN[art.name]) suffix += placed(ARTICULATIONS_IN[art.name], art.attrs.placement);
        else if (art.name !== "breath-mark" && !(art.name === "other-articulation" && M.ARTICULATIONS.includes(art.text.trim()))) warnings.add(tr("some articulations"));
      }
      for (const art of notations.flatMap((n) => kids(n, "articulations")).flatMap((a) => kids(a, "other-articulation"))) {
        // A sign MusicXML has no element for, by LilyPond's name (see ORNAMENTS_OUT).
        if (M.ARTICULATIONS.includes(art.text.trim())) suffix += placed(`\\${art.text.trim()}`, art.attrs.placement);
      }
      for (const orn of notations.flatMap((n) => kids(n, "ornaments")).flatMap((a) => a.children)) {
        // The plain ornament when what it says of its start or its end is not one LilyPond draws.
        const named = ORNAMENT_NAMES[ornamentKey(orn.name, orn.attrs)] ?? ORNAMENT_NAMES[ornamentKey(orn.name, {})];
        if (named) suffix += placed(`\\${named}`, orn.attrs.placement);
        else if (orn.name === "tremolo" && (orn.attrs.type === "start" || orn.attrs.type === "stop")) continue;
        else if (orn.name === "tremolo") suffix = `:${8 * 2 ** (Number(orn.text.trim() || 1) - 1)}${suffix}`;
        else if (orn.name !== "accidental-mark") warnings.add(tr("some ornaments"));
      }
      // Bowings, a harmonic, a thumb, an organist's heel and toe (the left foot under the staff).
      for (const tech of rest ? [] : notations.flatMap((n) => kids(n, "technical")).flatMap((t) => t.children)) {
        const foot = tech.name === "heel" || tech.name === "toe" ? `${tech.attrs.placement === "below" ? "l" : "r"}${tech.name}` : null;
        const named = foot ?? TECHNICAL_NAMES[tech.name];
        if (named) suffix += foot ? `\\${named}` : placed(`\\${named}`, tech.attrs.placement);
      }
      // A fermata turned over is below the note; one said upright, above it. Its shape is its length.
      const fermata = each("fermata")[0];
      if (fermata) suffix += placed(`\\${FERMATA_NAMES[fermata.text.trim()] ?? "fermata"}`, { inverted: "below", upright: fermata.attrs.type ? "above" : null }[fermata.attrs.type]);
      const marks = rest ? "" : fingeringText(notations);
      // A rolled chord: as a wavy line, with an arrow, in a parenthesis — or a bracket, the chord not rolled.
      const arpeggiate = each("arpeggiate")[0];
      const arpeggio = rest ? null : has("non-arpeggiate") ? "bracket" : !arpeggiate ? null : each("other-notation").some((o) => o.text.trim() === ARPEGGIO_PARENTHESIS) ? "parenthesis" : { up: "up", down: "down" }[arpeggiate.attrs.direction] ?? "wave";
      if (each("glissando").some((g) => g.attrs.type === "start") || each("slide").some((g) => g.attrs.type === "start")) suffix += "\\glissando";
      for (const dyn of notations.flatMap((n) => kids(n, "dynamics"))) {
        const mark = dyn.children[0]?.name;
        if (DYNAMICS_IN.includes(mark)) suffix += `\\${mark}`;
      }
      const tuplets = each("tuplet");
      const lane = staff.lanes[v];
      // The tuplets open in this voice, outermost first: each its own ratio.
      const opened = tupletOpen.get(key) ?? [];
      tupletOpen.set(key, opened);
      const closeAll = () => {
        while (opened.length) {
          lane.push("}");
          opened.pop();
        }
      };
      const startsHere = tuplets.filter((t) => t.attrs.type === "start").sort((x, y) => Number(x.attrs.number ?? 1) - Number(y.attrs.number ?? 1));
      const stopsHere = ratio ? tuplets.filter((t) => t.attrs.type === "stop").length : 0;
      if (!ratio) closeAll();
      else {
        // A bracket that says its own ratio nests in those open; one that does not starts afresh.
        const levels = startsHere.map((t) => {
          const n = numberIn(kid(t, "tuplet-actual") ?? { children: [] }, "tuplet-number");
          const d = numberIn(kid(t, "tuplet-normal") ?? { children: [] }, "tuplet-number");
          return n && d ? { n, d, own: true } : null;
        });
        if (!startsHere.length && !opened.length) levels.push(null);
        if (levels.length && levels.some((l) => !l?.own)) closeAll();
        for (const level of levels) {
          const r = level ?? ratio;
          lane.push(`\\tuplet ${r.n}/${r.d} {`);
          opened.push(r);
        }
      }
      const pending = graces.get(key);
      // Grace notes that take their time from the note before them, or come before a rest: that note's \afterGrace.
      const after = pending?.length > 0 && (rest || pending.some((g) => g.steal > 0)) && graceAfter(key, pending);
      if (pending?.length && !after) {
        const written = pending.map(graceText);
        // A fingered or tied grace note is written in braces, where eui-score reads its fingering and its tie.
        const fingered = pending.some((g) => g.marks.some(Boolean) || g.tied);
        // An appoggiatura takes its time from the note it leads to (steal-time-following, #1085).
        const kind = pending.every((g) => g.slash) ? "acciaccatura" : pending.every((g) => g.following > 0) ? "appoggiatura" : "grace";
        lane.push(`\\${kind} ${written.length === 1 && !fingered ? written[0] : `{ ${written.join(" ")} }`}`);
        graces.set(key, []);
      }
      // The words and marks waiting for this staff's next note go on the first lane's.
      staff.timed = staff.timed.filter((x) => {
        if (x.voice != null ? x.voice !== voiceId : v !== 0) return true;
        if (x.at >= start + Math.max(duration, 1) - 1e-9) return true;
        attach(staff, x.text, x.voice);
        return false;
      });
      const mine = staff.byVoice.get(voiceId) ?? [];
      staff.byVoice.delete(voiceId);
      const extra = (v === 0 ? staff.pending.splice(0).join("") : "") + mine.join("");
      const entry = { pitches: rest ? [] : [pitch], marks: [marks], start, index: lane.length, rest: Boolean(rest), render: null, after: null, arpeggio };
      // A tremolo between two notes: opened before the first, counted by how long it lasts, closed after the second.
      const pairOpen = stroke && tremoloOf.attrs.type === "start" ? `\\repeat tremolo ${Math.max(1, Math.round((duration / divisions) * (stroke / 4)))} { ` : "";
      const pairClose = stroke && tremoloOf.attrs.type === "stop" ? " }" : "";
      if (drawnOn) crossing.add(s).add(drawnOn);
      // Drawn on the other staff: there for this note, back after it.
      const there = drawnOn ? `\\change Staff = "${staffName(drawnOn)}" ` : "";
      const back = drawnOn ? ` \\change Staff = "${staffName(s)}"` : "";
      entry.render = () => {
        // A rest not printed (print-object="no") is a spacer.
        const chord = entry.pitches.length > 1;
        const head = rest ? (note.attrs["print-object"] === "no" ? "s" : kid(note, "rest").attrs.measure === "yes" && values.length === 1 && !ratio ? "R" : "r") : chord ? `<${entry.pitches.map((p, k) => p + entry.marks[k]).join(" ")}>` : entry.pitches[0];
        // A note's fingering on its first piece; a chord's on each of its notes.
        const pieces = values.map((value, k) => head + durationText(value) + (k === 0 && !chord ? entry.marks[0] : "") + (k < values.length - 1 && !rest ? "~" : ""));
        let tail = suffix;
        if (entry.after) {
          // \afterGrace on the note's last piece, its grace notes in { } right
          // after the value (and a tremolo): the note's ties, slurs and marks
          // follow them, which is where eui-score reads them.
          const tremolo = /^:\d+/.exec(tail)?.[0] ?? "";
          tail = tail.slice(tremolo.length);
          const last = pieces.length - 1;
          const fraction = Math.abs(entry.after.at - M.AFTER_GRACE_AT) > 1e-9 ? `${M.afterFraction(entry.after.at)} ` : "";
          pieces[last] = `\\afterGrace ${fraction}${pieces[last]}${tremolo} { ${entry.after.written.join(" ")} }`;
        }
        const style = M.ARPEGGIO_STYLES[entry.arpeggio];
        if (entry.arpeggio) tail += "\\arpeggio";
        lane[entry.index] = pairOpen + (style ? `\\${style} ` : "") + there + pieces.join(" ") + tail + (entry.beam ?? "") + extra + back + (style ? " \\arpeggioNormal" : "") + pairClose;
      };
      lane.push("");
      // Kept within its measure, as the editor keeps it.
      if (beam === "begin") beamFrom.set(key, { entry, measure: measureStart });
      const begun = beam === "end" && beamFrom.get(key)?.measure === measureStart ? beamFrom.get(key).entry : null;
      if (begun && !rest) {
        begun.beam = "[";
        begun.render();
        entry.beam = "]";
      }
      if (beam === "end") beamFrom.delete(key);
      entry.render();
      lastNote.set(key, entry);
      for (let k = 0; k < stopsHere && opened.length; k++) {
        lane.push("}");
        opened.pop();
      }
      staff.pos[v] = start + duration;
      cursor = start + duration;
      measureLength = Math.max(measureLength, cursor - measureStart);
      // Its words, a verse each: a staff sings them to one voice, the first that has some.
      const words = rest ? [] : kids(note, "lyric").filter((lyric) => textIn(lyric, "text") != null);
      if (words.length && staff.lyricLane == null) staff.lyricLane = v;
      // The voice's name the words were sung to, when the file says it (<lyric name>).
      if (words.length && staff.lyricLane === v && !staff.lyricName) staff.lyricName = words.find((w) => w.attrs.name)?.attrs.name ?? null;
      if (words.length && staff.lyricLane !== v) warnings.add(tr("words under two voices of one staff: the second voice's left out"));
      if ((staff.lyricLane ?? v) === v && !rest) {
        // Counted on every voice until one has words: they line up with its notes.
        const count = staff.counts[v];
        const tiedOver = count.tiedOver;
        count.tiedOver = suffix.includes("~");
        for (const lyric of words) {
          const n = Number(lyric.attrs.number ?? 1) || 1;
          const syllables = staff.lyrics.get(n) ?? [];
          while (syllables.length < count.sung) syllables.push("_");
          const text = textIn(lyric, "text");
          const syllabic = textIn(lyric, "syllabic") ?? "single";
          let word = /^[A-Za-zÀ-ɏ'’]+$/.test(text) ? text : quoted(text);
          if (syllabic === "begin" || syllabic === "middle") word += " --";
          if (kid(lyric, "extend")) word += " __";
          syllables[count.sung] = word;
          staff.lyrics.set(n, syllables);
        }
        // A note tied from the one before, or inside a slur, takes no syllable: LilyPond skips it.
        const melisma = tiedOver || (depth > 0 && !slurStarts);
        if (!melisma) count.sung++;
        else if (staff.lyricLane === v) for (const syllables of staff.lyrics.values()) if (syllables.length > count.sung) syllables.length = count.sung;
      }
    }
  }
  if (lanes.some((st) => st.pending.length || st.timed.length || [...st.byVoice.values()].some((x) => x.length))) warnings.add(tr("words or marks after the last note"));
  for (const st of lanes) {
    if (st.alternative === "between") st.lanes[0].push("}");
    else if (st.alternative === "in") st.lanes[0].push("} }");
    const k = st.lanes[0].lastIndexOf("\\repeat volta @ {");
    if (k >= 0) st.lanes[0][k] = `\\repeat volta ${Math.max(2, st.endings ?? 2, st.times ?? 0)} {`;
  }

  // The staves, each with its voices and its verses.
  const staffText = (st, k) => {
    for (const [key, open] of tupletOpen) if (key.startsWith(`${k + 1}:`)) for (const _ of open) st.lanes[Number(key.split(":")[1])].push("}");
    const tidy = (lane) => {
      while (lane.length && lane[lane.length - 1] === "|") lane.pop();
      return lane.filter(Boolean).join(" ");
    };
    const one = tidy(st.lanes[0]);
    // Voices 1 and 3 stems up, 2 and 4 down: `<< { } \\ { } \\ { } >>`. A lane
    // with nothing drawn is not counted as a voice: past two, each says which it is.
    const voices = [one, ...st.lanes.slice(1, st.voices.length).map(tidy)];
    const silent = voices.some((m) => !m.split(" ").some((x) => x && x !== "|" && !/^s\d/.test(x) && !x.startsWith("\\")));
    const say = voices.length > 2 && silent ? (k) => `\\voice${["One", "Two", "Three", "Four"][k]} ` : () => "";
    const ordinal = (n) => ["One", "Two", "Three", "Four"][n];
    // Words sung to a lower voice: the voices side by side, that one named for \\lyricsto.
    const sungTo = st.lyrics.size && st.lyricLane > 0 && st.lyricLane < voices.length ? (st.lyricName && /^[A-Za-z][A-Za-z0-9]*$/.test(st.lyricName) ? unique(st.lyricName) : voiceName(k + 1, st.lyricLane)) : null;
    const music = sungTo
      ? `<< { \\voiceOne ${one} } ${voices.slice(1).map((m, n) => `\\new Voice${n + 1 === st.lyricLane ? ` = "${sungTo}"` : ""} { \\voice${ordinal(n + 1)} ${m} }`).join(" ")} >>`
      : voices.length > 1 ? `<< ${voices.map((m, k) => `{ ${say(k)}${m} }`).join(" \\\\ ")} >>` : one;
    const named = lanes.length === 1 && (info.name || info.short || info.sound);
    const props = [];
    if (named && info.name) props.push(`instrumentName = ${quoted(info.name)}`);
    if (named && info.short) props.push(`shortInstrumentName = ${quoted(info.short)}`);
    if (info.sound && info.sound !== "acoustic grand" && !st.drums) props.push(`midiInstrument = ${quoted(info.sound)}`);
    const withBlock = props.length ? ` \\with { ${props.join(" ")} }` : "";
    const verses = [...st.lyrics.keys()].sort((a, b) => a - b).map((n) => `${sungTo ? `\\new Lyrics \\lyricsto "${sungTo}"` : "\\addlyrics"} { ${st.lyrics.get(n).join(" ")} }`);
    if (st.drums) return `\\new DrumStaff${withBlock} \\drummode { ${music.replace(/\\clef [^ ]+ /g, "").replace(/\\key [a-z]+ \\[a-z]+ ?/g, "")} }`;
    const id = crossing.has(k + 1) ? ` = "${staffName(k + 1)}"` : "";
    if (st.tab) return [`\\new TabStaff${id}${withBlock} { ${music.replace(/\\clef [^ ]+ /g, "")} }`, ...verses].join("\n");
    // Shape notes: the set this editor named, or the one the heads' names say (do, re… seven shapes; fa, so, la, mi four).
    const hinted = info.headSets?.[`${info.id}:${k + 1}`];
    const shapes = M.SHAPE_NOTES.includes(String(hinted ?? "").replace(/Minor$/, "")) ? hinted : ["do", "re", "ti"].some((x) => st.shapes.has(x)) ? "aikenHeads" : ["fa", "so", "la", "mi"].some((x) => st.shapes.has(x)) ? "sacredHarpHeads" : "";
    return [`\\new Staff${id}${withBlock} { ${shapes ? `\\${shapes} ` : ""}${music} }`, ...verses].join("\n");
  };
  const blocks = lanes.map(staffText);
  // The figured bass, under the part: each figure until the next, spacers between.
  if (figuresRead.length) {
    const words = [];
    let t = 0;
    const sorted = [...figuresRead].sort((x, y) => x.at - y.at);
    sorted.forEach((f, n) => {
      if (f.at > t + 1e-9) words.push(...spell(f.at - t).map((d) => `s${durationText(d)}`));
      const room = (sorted[n + 1]?.at ?? Infinity) - f.at;
      const length = Math.max(0, Math.min(room, f.length ?? (Number.isFinite(room) ? room : 1)));
      spell(length).forEach((d, k) => words.push(k === 0 ? `<${f.text}>${durationText(d)}` : `s${durationText(d)}`));
      t = f.at + length;
    });
    blocks.push(`\\new FiguredBass \\figuremode { ${words.join(" ")} }`);
  }
  if (blocks.length === 1) return blocks[0];
  if (lanes.length === 1) return blocks.join("\n");
  const props = [];
  if (info.name) props.push(`instrumentName = ${quoted(info.name)}`);
  if (info.short) props.push(`shortInstrumentName = ${quoted(info.short)}`);
  return `\\new PianoStaff${props.length ? ` \\with { ${props.join(" ")} }` : ""} <<\n${blocks.map((b) => `  ${b.replace(/\n/g, "\n  ")}`).join("\n")}\n>>`;
}

const KIND_TEXT = {
  major: "", minor: "m", augmented: "aug", diminished: "dim", dominant: "7", "major-seventh": "maj7", "minor-seventh": "m7", "diminished-seventh": "dim7",
  "augmented-seventh": "aug7", "half-diminished": "m7b5", "major-minor": "m(maj7)", "major-sixth": "6", "minor-sixth": "m6", "dominant-ninth": "9", "major-ninth": "maj9",
  "minor-ninth": "m9", "dominant-11th": "11", "dominant-13th": "13", "suspended-second": "sus2", "suspended-fourth": "sus4", power: "5",
};

/** A <harmony>'s chord symbol, "F#m7/C#", or null. */
function chordName(el) {
  const step = textIn(kid(el, "root"), "root-step");
  if (!step) return null;
  const sign = (alter) => (alter > 0 ? "#" : alter < 0 ? "b" : "");
  const kind = kid(el, "kind");
  const suffix = kind?.attrs.text ?? KIND_TEXT[kind?.text.trim()] ?? "";
  const bass = textIn(kid(el, "bass"), "bass-step");
  return step + sign(numberIn(kid(el, "root"), "root-alter") ?? 0) + suffix + (bass ? `/${bass}${sign(numberIn(kid(el, "bass"), "bass-alter") ?? 0)}` : "");
}

// ---- The model → MusicXML ----------------------------------------------------------

const xml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ARTICULATIONS_OUT = { staccato: "staccato", accent: "accent", tenuto: "tenuto", marcato: "strong-accent", staccatissimo: "staccatissimo", portato: "detached-legato" };
// Every clef the model knows, as <clef> writes it: sign, line, octaves.
const CLEFS_OUT = Object.fromEntries(M.CLEFS.map((clef) => [clef, M.clefShape(clef)]));
const KIND_OF_CHORD = [
  [/^maj7|^Δ7?/, "major-seventh"], [/^m7b5|^ø/, "half-diminished"], [/^(m|min|-)7/, "minor-seventh"], [/^(dim|°)7/, "diminished-seventh"], [/^(m|min|-)/, "minor"],
  [/^(dim|°)/, "diminished"], [/^(aug|\+)/, "augmented"], [/^7/, "dominant"], [/^sus4/, "suspended-fourth"], [/^sus2/, "suspended-second"], [/^6/, "major-sixth"], [/^9/, "dominant-ninth"],
];

/** A chord symbol, "F#m7/C#", as <harmony>; null for one it cannot read. */
function harmony(text) {
  const m = /^([A-G])([#b♯♭]?)(.*?)(?:\/([A-G])([#b♯♭]?))?$/.exec(text.trim());
  if (!m) return null;
  const alter = (a) => (a === "#" || a === "♯" ? 1 : a === "b" || a === "♭" ? -1 : 0);
  const kind = KIND_OF_CHORD.find(([re]) => re.test(m[3]))?.[1] ?? (m[3] ? "other" : "major");
  let out = `<harmony><root><root-step>${m[1]}</root-step>${alter(m[2]) ? `<root-alter>${alter(m[2])}</root-alter>` : ""}</root>`;
  out += `<kind text="${xml(m[3])}">${kind}</kind>`;
  if (m[4]) out += `<bass><bass-step>${m[4]}</bass-step>${alter(m[5]) ? `<bass-alter>${alter(m[5])}</bass-alter>` : ""}</bass>`;
  return `${out}</harmony>`;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** The interval a transposing staff is written at above its sound: { diatonic, chromatic }, or null. */
function writtenInterval(staff) {
  const at = M.transpositionOf(staff);
  if (!at) return null;
  const m = /^([a-g])((?:is|es|s)*)([',]*)$/.exec(at);
  if (!m) return null;
  const step = "cdefgab".indexOf(m[1]);
  const alter = (m[2].match(/is/g)?.length ?? 0) - (m[2].match(/es|^s/g)?.length ?? 0);
  const octave = (m[3].match(/'/g)?.length ?? 0) - (m[3].match(/,/g)?.length ?? 0);
  return { diatonic: step + 7 * octave, chromatic: NATURAL[step] + alter + 12 * octave };
}

/** The editor's score as a MusicXML 4.0 partwise document. */
export function toMusicXML(score) {
  const quarter = M.WHOLE / 4;
  // Divisions a quarter: as coarse as every value and bar of the score allows.
  let grain = quarter;
  for (const staff of score.staves) for (const ev of staff.events) grain = gcd(grain, Math.round(M.ticksOf(ev)));
  const divisions = quarter / grain;
  const dur = (ticks) => Math.round(ticks / grain);
  const bars = M.barsOf(score);

  // Parts: a brace of two staves is one part (a piano); every other staff its own.
  const uppers = M.staffLanes(score);
  const parts = [];
  const braced = new Set();
  // A piano alone, its brace the score's own, is one too.
  // A line of chord names is no part: its chords go out as the chord symbols of the part under it.
  const music = uppers.filter((u) => !score.staves[u].chords && !score.staves[u].figures);
  const pianoAlone = score.group === "brace" && music.length === 2 && uppers.length === 2 ? [{ kind: "brace", first: 0, last: 1, name: score.groupNames?.name ?? "", short: score.groupNames?.short ?? "" }] : [];
  for (const g of [...pianoAlone, ...(score.groups ?? [])]) {
    if (g.kind === "brace" && g.last === g.first + 1 && !braced.has(g.first) && !braced.has(g.last)) {
      parts.push({ staves: [uppers[g.first], uppers[g.last]], name: g.name || "", short: g.short || "" });
      braced.add(g.first).add(g.last);
    }
  }
  uppers.forEach((s, k) => {
    if (!braced.has(k) && !score.staves[s].chords && !score.staves[s].figures) parts.push({ staves: [s], name: score.staves[s].name || "", short: score.staves[s].short || "" });
  });
  parts.sort((a, b) => a.staves[0] - b.staves[0]);
  // Each line of chord names goes with the part under it (the last part, when none is).
  for (const line of uppers.filter((u) => score.staves[u].chords)) {
    const under = parts.find((p) => p.staves[0] > line) ?? parts[parts.length - 1];
    if (under) (under.chordLines ??= []).push(line);
  }
  // A figured bass goes with the part over it: on its last staff's notes, as <figured-bass>.
  for (const line of uppers.filter((u) => score.staves[u].figures)) {
    const over = [...parts].reverse().find((p) => p.staves[0] < line) ?? parts[0];
    if (over) over.figures = line;
  }
  parts.forEach((p, k) => {
    p.id = `P${k + 1}`;
    const staff = score.staves[p.staves[0]];
    // A staff with no name: one for the other programs' lists, not printed.
    p.hidden = !p.name;
    if (!p.name) p.name = `Staff ${k + 1}`;
  });

  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">', '<score-partwise version="4.0">'];
  const title = score.header?.title;
  if (title && title !== "Untitled") out.push(`<work><work-title>${xml(title)}</work-title></work>`);
  const h = score.header ?? {};
  out.push("<identification>");
  if (h.composer) out.push(`<creator type="composer">${xml(h.composer)}</creator>`);
  if (h.arranger) out.push(`<creator type="arranger">${xml(h.arranger)}</creator>`);
  if (h.poet) out.push(`<creator type="lyricist">${xml(h.poet)}</creator>`);
  if (h.copyright) out.push(`<rights>${xml(h.copyright)}</rights>`);
  out.push("<encoding><software>eui-score</software></encoding>");
  // The page as this editor sets it, its \\paper and \\layout as written: read back by this editor (the others read <defaults>).
  const page = M.pageSettings(score).trim();
  // The shape notes of each staff, by LilyPond's name for them (\\funkHeadsMinor): <notehead> says each note's
  // shape to every reader, not which of the six sets draws it.
  const headsOf = (u) => (score.staves[u].events[0]?.before ?? []).map((text) => /^\\((?:aiken|aikenThin|sacredHarp|southernHarmony|funk|walker)Heads(?:Minor)?)$/.exec(text)?.[1]).find(Boolean) ?? null;
  const heads = Object.fromEntries(parts.flatMap((p) => p.staves.map((u, k) => [`${p.id}:${k + 1}`, headsOf(u)])).filter(([, name]) => name));
  const fields = [page ? `<miscellaneous-field name="lilypond-page">${xml(page)}</miscellaneous-field>` : "", Object.keys(heads).length ? `<miscellaneous-field name="lilypond-heads">${xml(JSON.stringify(heads))}</miscellaneous-field>` : ""].join("");
  if (fields) out.push(`<miscellaneous>${fields}</miscellaneous>`);
  out.push("</identification>");
  out.push(...defaultsXml(score.paper ?? {}));
  if (h.subtitle) out.push(`<credit page="1"><credit-type>subtitle</credit-type><credit-words>${xml(h.subtitle)}</credit-words></credit>`);
  // The groups of staves, as groups of the parts holding them; a piano's own brace is its part.
  const partOfStaff = (k) => parts.findIndex((p) => p.staves.includes(uppers[k]));
  const symbols = { brace: ["brace", "yes"], bracket: ["bracket", "yes"], choir: ["bracket", "no"] };
  const partGroups = [];
  if (symbols[score.group] && parts.length > 1) partGroups.push({ kind: score.group, first: 0, last: parts.length - 1, name: score.groupNames?.name ?? "", short: score.groupNames?.short ?? "" });
  for (const g of score.groups ?? []) {
    const first = partOfStaff(g.first);
    const last = partOfStaff(g.last);
    if (symbols[g.kind] && first >= 0 && last > first) partGroups.push({ ...g, first, last });
  }
  out.push("<part-list>");
  for (const [k, p] of parts.entries()) {
    partGroups.forEach((g, n) => {
      if (g.first !== k) return;
      const [symbol, barline] = symbols[g.kind];
      out.push(`<part-group type="start" number="${n + 1}">${g.name ? `<group-name>${xml(g.name)}</group-name>` : ""}${g.short ? `<group-abbreviation>${xml(g.short)}</group-abbreviation>` : ""}<group-symbol>${symbol}</group-symbol><group-barline>${barline}</group-barline></part-group>`);
    });
    const staff = score.staves[p.staves[0]];
    out.push(`<score-part id="${p.id}"><part-name${p.hidden ? ' print-object="no"' : ""}>${xml(p.name)}</part-name>${p.short ? `<part-abbreviation>${xml(p.short)}</part-abbreviation>` : ""}`);
    if (staff.drums) {
      for (const drum of M.DRUMS) out.push(`<score-instrument id="${p.id}-${drum.name}"><instrument-name>${xml(drum.label)}</instrument-name></score-instrument>`);
      for (const drum of M.DRUMS) out.push(`<midi-instrument id="${p.id}-${drum.name}"><midi-channel>10</midi-channel><midi-unpitched>${drum.key + 1}</midi-unpitched></midi-instrument>`);
    } else {
      out.push(`<score-instrument id="${p.id}-I1"><instrument-name>${xml(p.name || "Piano")}</instrument-name></score-instrument>`);
      out.push(`<midi-instrument id="${p.id}-I1"><midi-program>${M.programOf(staff.instrument) + 1}</midi-program></midi-instrument>`);
    }
    out.push("</score-part>");
    partGroups.forEach((g, n) => {
      if (g.last === k) out.push(`<part-group type="stop" number="${n + 1}"/>`);
    });
  }
  out.push("</part-list>");

  // Repeats as bar lines: { bar: { left: […], right: […] } }.
  const lines = {};
  const line = (b, side, text) => {
    lines[b] ??= { left: [], right: [] };
    lines[b][side].push(text);
  };
  for (const r of score.repeats ?? []) {
    line(r.from, "left", '<repeat direction="forward"/>');
    if (!r.endings.length) line(r.to, "right", `<repeat direction="backward"${r.times > 2 ? ` times="${r.times}"` : ""}/>`);
    let at = r.to + 1;
    r.endings.forEach((len, k) => {
      const last = k === r.endings.length - 1;
      line(at, "left", `<ending number="${k + 1}" type="start"/>`);
      line(at + len - 1, "right", last ? `<ending number="${k + 1}" type="discontinue"/>` : `<ending number="${k + 1}" type="stop"/><repeat direction="backward"/>`);
      at += len;
    });
  }

  let letters = 0;
  const marks = {};
  for (const c of score.changes ?? []) if (c.mark === "letter") marks[c.bar] = String.fromCharCode(65 + letters++ % 26);

  for (const p of parts) {
    out.push(`<part id="${p.id}">`);
    // Each staff's lanes, its events with their start, by bar.
    // Voices 1 to 4 of staff k are MusicXML's voices 4k+1 to 4k+4.
    const lanesOf = p.staves.map((s) => {
      return M.voiceLanes(score, s).map((lane) => {
        const at = M.starts(score.staves[lane]);
        // The beams written by hand: begin, continue and end on their notes.
        const marks = M.handBeams(score, score.staves[lane]);
        let open = false;
        const beams = marks.map((mark, i) => {
          if (mark === "[") open = true;
          const state = mark === "[" ? "begin" : mark === "]" ? "end" : open && !score.staves[lane].events[i].rest ? "continue" : null;
          if (mark === "]") open = false;
          return state;
        });
        return score.staves[lane].events.map((ev, i) => ({ ev, t: at[i], bar: M.barAt(score, at[i]), i, lane, beam: beams[i] }));
      });
    });
    const interval = writtenInterval(score.staves[p.staves[0]]);
    const drums = Boolean(score.staves[p.staves[0]].drums);
    // Under \\compressMMRests, the bars of rest side by side: <multiple-rest> on the first of each run.
    const gathered = {};
    if (score.compress) {
      const resting = (b) => !(b === 0 && score.pickup > 0) && lanesOf.every((lanes) => lanes.every((lane) => lane.filter((x) => x.bar === b).every((x) => M.isBareRest(x.ev) && !x.ev.spacer)));
      for (let b = 0; b < bars; b++) {
        let n = 0;
        while (b + n < bars && resting(b + n)) n++;
        if (n > 1) gathered[b] = n;
        b += n;
      }
    }
    for (let b = 0; b < bars; b++) {
      const change = M.changeAt(score, b);
      const brk = score.breaks?.[b - 1];
      // A pickup is measure 0, shorter than its metre says.
      // A bar a \\partial makes as long as it is: a measure of its own length, as a pickup's.
      const short = b > 0 && M.oddBarWriting(score, b)?.kind === "partial" && M.oddBarWriting(score, b).pos === 0;
      out.push(`<measure number="${M.barNumber(score, b)}"${(b === 0 && score.pickup > 0) || short ? ' implicit="yes"' : ""}>`);
      if (b > 0 && brk) out.push(brk === "page" ? '<print new-page="yes"/>' : '<print new-system="yes"/>');
      const bl = lines[b]?.left;
      if (bl?.length) out.push(`<barline location="left">${bl.join("")}</barline>`);
      // The attributes: all of them at the start, then what changes.
      const attrs = [];
      if (b === 0) attrs.push(`<divisions>${divisions}</divisions>`);
      // The part's first staff's key: the score's, or its own when it changes key apart.
      const keyHere = b === 0 ? null : M.keyChanges(score, p.staves[0]).find((m) => m.bar === b && m.pos === 0);
      const key = b === 0 ? M.keyOf(score, p.staves[0], 0) : keyHere?.key;
      const mode = b === 0 ? score.staves[p.staves[0]].mode ?? score.mode : keyHere?.mode;
      if (key != null && !drums) attrs.push(`<key><fifths>${interval ? writtenKey(key, interval) : key}</fifths>${mode && mode !== "major" ? `<mode>${mode}</mode>` : ""}</key>`);
      // A metre whose \\time is written inside the bar before (#408): there, not here.
      const timeHere = b === 0 || M.oddBarWriting(score, b - 1)?.kind === "time" ? null : M.timeChanges(score, p.staves[0]).find((m) => m.bar === b);
      const time = b === 0 ? score.staves[p.staves[0]].time ?? score.time : timeHere?.time;
      const added = b === 0 ? score.timeParts : timeHere?.parts;
      if (time) attrs.push(`<time><beats>${added?.length > 1 && added.reduce((x, y) => x + y, 0) === time[0] ? added.join("+") : time[0]}</beats><beat-type>${time[1]}</beat-type></time>`);
      if (b === 0 && p.staves.length > 1) attrs.push(`<staves>${p.staves.length}</staves>`);
      // Each staff's lines after every clef, as MusicXML orders them.
      const details = [];
      p.staves.forEach((s, k) => {
        const staff = score.staves[s];
        // A tablature: MusicXML's TAB clef on six lines.
        if (staff.tab) {
          if (b === 0) attrs.push(`<clef${p.staves.length > 1 ? ` number="${k + 1}"` : ""}><sign>TAB</sign><line>5</line></clef>`);
          if (b === 0) details.push(`<staff-details${p.staves.length > 1 ? ` number="${k + 1}"` : ""}><staff-lines>6</staff-lines></staff-details>`);
          return;
        }
        const clef = b === 0 ? (staff.drums ? "percussion" : staff.clef) : staff.clefs?.find((c) => c.bar === b)?.clef;
        if (!clef) return;
        const [sign, lineNo, octave] = CLEFS_OUT[clef] ?? CLEFS_OUT.treble;
        attrs.push(`<clef${p.staves.length > 1 ? ` number="${k + 1}"` : ""}><sign>${sign}</sign>${lineNo ? `<line>${lineNo}</line>` : ""}${octave ? `<clef-octave-change>${octave}</clef-octave-change>` : ""}</clef>`);
      });
      attrs.push(...details);
      if (b === 0 && interval) attrs.push(`<transpose><diatonic>${-(interval.diatonic % 7)}</diatonic><chromatic>${-(interval.chromatic % 12)}</chromatic>${Math.trunc(interval.diatonic / 7) ? `<octave-change>${-Math.trunc(interval.diatonic / 7)}</octave-change>` : ""}</transpose>`);
      if (gathered[b]) attrs.push(`<measure-style><multiple-rest>${gathered[b]}</multiple-rest></measure-style>`);
      if (attrs.length) out.push(`<attributes>${attrs.join("")}</attributes>`);
      // The bar's marks and tempo, over the first staff.
      if (p === parts[0]) {
        if (marks[b]) out.push(`<direction placement="above"><direction-type><rehearsal>${marks[b]}</rehearsal></direction-type></direction>`);
        if (change?.mark === "segno") out.push('<direction placement="above"><direction-type><segno/></direction-type><sound segno="segno"/></direction>');
        if (change?.mark === "coda") out.push('<direction placement="above"><direction-type><coda/></direction-type><sound coda="coda"/></direction>');
        const tempo = b === 0 ? score.tempo : change?.tempo;
        if (tempo) out.push(tempoDirection(tempo));
      }
      // The chords of a line of chord names over the part: each where it starts in the bar.
      for (const line of p.chordLines ?? []) {
        const at = M.starts(score.staves[line]);
        score.staves[line].events.forEach((ev, i) => {
          if (!ev.chord || M.barAt(score, at[i]) !== b) return;
          const offset = dur(at[i] - M.barStart(score, b));
          const timed = offset ? `<offset>${offset}</offset>` : "";
          const symbol = ev.chord === "N.C." ? null : harmony(ev.chord);
          out.push(symbol ? symbol.replace("</harmony>", `${timed}</harmony>`) : `<direction placement="above"><direction-type><words>${xml(ev.chord)}</words></direction-type>${timed}</direction>`);
        });
      }
      const barLength = M.barLength(score, b);
      lanesOf.forEach((lanes, k) => {
        lanes.forEach((lane, v) => {
          if (k > 0 || v > 0) out.push(`<backup><duration>${dur(barLength)}</duration></backup>`);
          const voice = k * 4 + v + 1;
          const staffNo = p.staves.length > 1 ? k + 1 : 0;
          // A clef or a key changed inside the bar (#360): its attributes before the note it falls at, in the first voice.
          const staff = score.staves[p.staves[k]];
          const mids = v > 0 || drums ? [] : [
            ...(staff.midClefs ?? []).filter((c) => c.bar === b).map((c) => {
              const [sign, lineNo, octave] = CLEFS_OUT[c.clef] ?? CLEFS_OUT.treble;
              return { pos: c.pos, xml: `<clef${staffNo ? ` number="${staffNo}"` : ""}><sign>${sign}</sign>${lineNo ? `<line>${lineNo}</line>` : ""}${octave ? `<clef-octave-change>${octave}</clef-octave-change>` : ""}</clef>` };
            }),
            ...(k === 0 ? M.keyChanges(score, p.staves[k]).filter((m) => m.bar === b && m.pos > 0) : []).map((m) => {
              const fifths = m.key;
              return { pos: m.pos, xml: `<key><fifths>${interval ? writtenKey(fifths, interval) : fifths}</fifths>${m.mode && m.mode !== "major" ? `<mode>${m.mode}</mode>` : ""}</key>` };
            }),
            // A \\time inside the bar (#408): the next bar's metre, where it is written.
            ...[M.oddBarWriting(score, b)].filter((w) => k === 0 && w?.kind === "time").map((w) => ({
              pos: w.pos,
              xml: `<time><beats>${w.parts?.length > 1 ? w.parts.join("+") : w.time[0]}</beats><beat-type>${w.time[1]}</beat-type></time>`,
            })),
          ].sort((x, y) => x.pos - y.pos);
          const order = (m) => (m.xml.startsWith("<key") ? 0 : m.xml.startsWith("<time") ? 1 : 2);
          const start = M.barStart(score, b);
          for (const item of lane.filter((x) => x.bar === b)) {
            const due = mids.filter((m) => !m.done && m.pos <= item.t - start + 1e-6);
            // Keys first, then clefs, as MusicXML orders the attributes.
            if (due.length) out.push(`<attributes>${[...due].sort((x, y) => order(x) - order(y)).map((m) => m.xml).join("")}</attributes>`);
            for (const m of due) m.done = true;
            // The figures of a figured bass under the part, before the note of its last staff they start on.
            if (p.figures != null && v === 0 && k === p.staves.length - 1) {
              const line = score.staves[p.figures];
              const at = M.starts(line);
              const end = item.t + M.ticksOf(item.ev);
              line.events.forEach((ev, i) => {
                if (ev.figure && at[i] >= item.t && at[i] < end) out.push(figuredBass(ev.figure, dur(M.ticksOf(ev))));
              });
            }
            // A note drawn on the part's other staff (\\change Staff) is that staff's <staff>, in its own voice.
            const crossed = staffNo ? p.staves.findIndex((u) => score.staves[u].id && score.staves[u].id === M.crossOf(score, item.lane, item.ev)) : -1;
            const sung = M.lyricsLane(score, item.lane) === item.lane;
            // The name of the voice the words are sung to (\\lyricsto "alto"), on its <lyric>s.
            const sungName = sung && M.isLower(score, item.lane) ? score.staves[M.upperOf(score, item.lane)].lyricsName ?? null : null;
            // In shape notes, each head's shape: its degree of the key, from the major tonic of its signature.
            const set = drums ? "" : M.shapeNotesOf(score, item.lane);
            const tonic = set ? (((M.keyOf(score, item.lane, item.t) * 4) % 7) + 7) % 7 : 0;
            const shape = set ? (head) => (FOUR_SHAPES.includes(set) ? SHAPES_FOUR : SHAPES_SEVEN)[(((head.d - tonic) % 7) + 7) % 7] : null;
            out.push(...noteXml(lane, item, { voice, staffNo: crossed >= 0 ? crossed + 1 : staffNo, dur, barLength, interval, drums, firstLane: v === 0, sung, sungName, part: p.id, shape }));
          }
          // What falls at the bar's very end (a \\time that ends it): after its last note.
          const late = mids.filter((m) => !m.done);
          if (late.length) out.push(`<attributes>${late.sort((x, y) => order(x) - order(y)).map((m) => m.xml).join("")}</attributes>`);
        });
      });
      if (p === parts[0] && change?.jump) {
        const j = change.jump;
        const sound = j.startsWith("ds") ? ' dalsegno="segno"' : j.startsWith("dc") ? ' dacapo="yes"' : j === "fine" ? ' fine="yes"' : j === "to-coda" ? ' tocoda="coda"' : "";
        out.push(`<direction placement="above"><direction-type><words font-style="italic">${xml(M.JUMPS[j] ?? j)}</words></direction-type>${sound ? `<sound${sound}/>` : ""}</direction>`);
      }
      const right = [...(lines[b]?.right ?? [])];
      const next = M.changeAt(score, b + 1);
      const style = b === bars - 1 ? "light-heavy" : next?.line === "||" ? "light-light" : right.some((x) => x.includes("backward")) ? "light-heavy" : null;
      if (right.length || style) out.push(`<barline location="right">${style ? `<bar-style>${style}</bar-style>` : ""}${right.join("")}</barline>`);
      out.push("</measure>");
    }
    out.push("</part>");
  }
  out.push("</score-partwise>");
  return out.join("\n") + "\n";
}

const FIGURE_SIGNS = { "+": "sharp", "-": "flat", "!": "natural", "\\": "backslash", "/": "slash" };

/** Figures as `\figuremode` writes them ("6 4", "7+", "_") as a <figured-bass> lasting `duration`. */
function figuredBass(figure, duration) {
  const figures = figure.split(/\s+/).map((f) => {
    if (f === "_") return "<figure><figure-number/></figure>";
    const m = /^(\[?)(\d*)([-+!\\/]?)(\]?)$/.exec(f);
    if (!m) return "";
    const prefix = !m[2] && m[3] ? `<prefix>${FIGURE_SIGNS[m[3]]}</prefix>` : "";
    const suffix = m[2] && m[3] ? `<suffix>${FIGURE_SIGNS[m[3]]}</suffix>` : "";
    return `<figure>${prefix}${m[2] ? `<figure-number>${m[2]}</figure-number>` : ""}${suffix}</figure>`;
  });
  const parens = /\[/.test(figure) ? ' parentheses="yes"' : "";
  return `<figured-bass${parens}>${figures.join("")}<duration>${duration}</duration></figured-bass>`;
}

/** A <figured-bass> read back as `\figuremode` writes it: "6 4", "7+", "_". */
function figuresIn(el) {
  const signs = Object.fromEntries(Object.entries(FIGURE_SIGNS).map(([sign, name]) => [name, sign]));
  return kids(el, "figure")
    .map((f) => {
      const number = textIn(f, "figure-number") ?? "";
      const prefix = signs[textIn(f, "prefix") ?? ""] ?? "";
      const suffix = signs[textIn(f, "suffix") ?? ""] ?? "";
      return number || prefix || suffix ? `${number ? "" : prefix}${number}${number ? suffix || prefix : ""}` : "_";
    })
    .join(" ");
}

/** A number of fifths spelled as a key: within six flats and five sharps… or six sharps, F♯. */
function spellFifths(k) {
  return (((k % 12) + 12 + 6) % 12) - 6;
}

/** A key's fifths as a transposing staff writes it: each semitone up adds 7 fifths. */
function writtenKey(fifths, interval) {
  return spellFifths(fifths + 7 * interval.chromatic);
}

function tempoDirection(tempo) {
  const unit = TYPE_OF[tempo.base] ?? "quarter";
  const words = tempo.text ? `<direction-type><words font-weight="bold">${xml(tempo.text)}</words></direction-type>` : "";
  const metronome = tempo.bpm ? `<direction-type><metronome><beat-unit>${unit}</beat-unit><per-minute>${tempo.bpm}</per-minute></metronome></direction-type>` : "";
  const sound = tempo.bpm ? `<sound tempo="${+((tempo.bpm * 4) / (tempo.base || 4)).toFixed(2)}"/>` : "";
  return `<direction placement="above">${words}${metronome}${sound}</direction>`;
}

/** A note's <fingering>s and <string>s as LilyPond: `\\3` then `^1`, `_2`, `-3`. */
function fingeringText(notations) {
  const technical = notations.flatMap((n) => kids(n, "technical")).flatMap((t) => t.children);
  const strings = technical.filter((t) => t.name === "string" && /^[1-6]$/.test(t.text.trim())).map((t) => `\\${t.text.trim()}`);
  const fingers = technical
    .filter((t) => t.name === "fingering" && /^[1-5]$/.test(t.text.trim()))
    .map((t) => `${t.attrs.placement === "above" ? "^" : t.attrs.placement === "below" ? "_" : "-"}${t.text.trim()}`);
  return strings.join("") + fingers.join("");
}

/** One event of a lane as <note> elements (a chord's heads one after the other), with its directions before. */
function noteXml(lane, item, { voice, staffNo, dur, barLength, interval, drums, firstLane, sung, sungName = null, part, shape = null }) {
  const { ev, i } = item;
  const before = lane[i - 1]?.ev;
  const after = lane[i + 1]?.ev;
  const out = [];
  const staffTag = staffNo ? `<staff>${staffNo}</staff>` : "";
  // Which voice a mark is on (<voice>), read back by this editor (#1102).
  const direction = (type, placement = "below") => `<direction placement="${placement}"><direction-type>${type}</direction-type><voice>${voice}</voice>${staffTag}</direction>`;
  if (ev.chord && firstLane) {
    const h = harmony(ev.chord);
    out.push(h ?? direction(`<words>${xml(ev.chord)}</words>`, "above"));
  }
  if (ev.dynamic) out.push(direction(`<dynamics><${ev.dynamic}/></dynamics>`));
  if (ev.hairpinEnd) out.push(direction('<wedge type="stop"/>'));
  if (ev.hairpin) out.push(direction(`<wedge type="${ev.hairpin === "<" ? "crescendo" : "diminuendo"}"/>`));
  for (const t of ev.texts) out.push(direction(`<words${t.italic ? ' font-style="italic"' : ""}${t.bold ? ' font-weight="bold"' : ""}>${xml(t.text)}</words>`, t.dir > 0 ? "below" : "above"));
  if (ev.pedalOff) out.push(direction('<pedal type="stop"/>'));
  if (ev.pedalOn) out.push(direction('<pedal type="start" line="no" sign="yes"/>'));
  // The sostenuto pedal, MusicXML's second: let go before it is pressed again.
  if (ev.sostOff) out.push(direction('<pedal type="stop" number="2"/>'));
  if (ev.sostOn) out.push(direction('<pedal type="sostenuto" number="2" line="yes"/>'));
  // The soft pedal has no <pedal> type: its words, and <sound soft-pedal> for what plays it.
  const soft = (words, on) => `<direction placement="below"><direction-type><words font-style="italic">${words}</words></direction-type>${staffTag}<sound soft-pedal="${on ? "yes" : "no"}"/></direction>`;
  if (ev.cordaOff) out.push(soft("tre corde", false));
  if (ev.cordaOn) out.push(soft("una corda", true));
  if (ev.ottava != null) {
    // The line before it ends, and this one starts: 8va is a shift "down".
    const was = M.ottavaAt({ events: lane.slice(0, i).map((x) => x.ev) }, i - 1);
    const size = (n) => (Math.abs(n) === 2 ? 15 : 8);
    if (was) out.push(direction(`<octave-shift type="stop" size="${size(was)}"/>`, was > 0 ? "above" : "below"));
    if (ev.ottava) out.push(direction(`<octave-shift type="${ev.ottava > 0 ? "down" : "up"}" size="${size(ev.ottava)}"/>`, ev.ottava > 0 ? "above" : "below"));
  }

  const pitchXml = (p) => {
    if (drums) {
      const step = ((p.d % 7) + 7) % 7;
      return `<unpitched><display-step>${STEPS[step]}</display-step><display-octave>${Math.floor(p.d / 7) + 3}</display-octave></unpitched>`;
    }
    let d = p.d;
    let key = M.midiKey(p.d, p.alter);
    if (interval) {
      d += interval.diatonic;
      key += interval.chromatic;
    }
    const step = ((d % 7) + 7) % 7;
    const octave = Math.floor(d / 7) + 3;
    const alter = key - M.midiKey(d, 0);
    return `<pitch><step>${STEPS[step]}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch>`;
  };
  const instrumentTag = (p) => (drums && M.DRUMS.some((x) => x.name === p.drum) ? `<instrument id="${part}-${p.drum}"/>` : "");

  // Grace notes first, without a duration.
  if (ev.graces.length && !ev.rest) {
    for (const g of ev.graces) {
      g.pitches.forEach((p, k) => {
        // Its fingering: on its note in a chord, else on its first.
        const own = (g.fingers ?? []).filter((f) => (f.head == null ? k === 0 : f.head === p.d));
        const tech = own.map((f) => (f.circled ? `<string>${f.text}</string>` : `<fingering${f.dir < 0 ? ' placement="above"' : f.dir > 0 ? ' placement="below"' : ""}>${f.text}</fingering>`)).join("");
        // The last grace note tied into its note (#1102).
        const tie = g.tie ? '<tie type="start"/>' : "";
        const notations = (g.tie ? '<tied type="start"/>' : "") + (tech ? `<technical>${tech}</technical>` : "");
        out.push(`<note><grace${ev.grace === "acciaccatura" || ev.grace === "slashedGrace" ? ' slash="yes"' : ev.grace === "appoggiatura" ? ' steal-time-following="50"' : ""}/>${k ? "<chord/>" : ""}${pitchXml(p)}${tie}<voice>${voice}</voice><type>${TYPE_OF[g.base] ?? "eighth"}</type>${"<dot/>".repeat(g.dots)}${staffTag}${notations ? `<notations>${notations}</notations>` : ""}</note>`);
      });
    }
  }

  const ticks = M.ticksOf(ev);
  // A bar's rest: one written so (R2., #1039), or a whole note's, which is drawn the same either way.
  const wholeBar = ev.rest && !ev.tuplet && Math.abs(ticks - barLength) < 1e-6 && (ev.fullBar || Math.abs(ticks - M.notated(1)) < 1e-6);
  // One of a tremolo's two notes: drawn as long as the two last (a quarter each is two half notes), two in the time of one.
  const pairStroke = M.TREMOLO_PAIRS.includes(ev.tremPair) && after?.tremPair === "end" ? ev.tremPair : ev.tremPair === "end" && M.TREMOLO_PAIRS.includes(before?.tremPair) ? before.tremPair : 0;
  const paired = Boolean(pairStroke) && !ev.rest && !ev.tuplet && ev.base >= 2;
  const type = `<type>${TYPE_OF[paired ? ev.base / 2 : ev.base] ?? "quarter"}</type>${"<dot/>".repeat(ev.dots)}`;
  // A tuplet in a tuplet: the two ratios multiplied.
  const tm = paired ? "<time-modification><actual-notes>2</actual-notes><normal-notes>1</normal-notes></time-modification>" : ev.tuplet ? `<time-modification><actual-notes>${ev.tuplet.n * (ev.tuplet.outer?.n ?? 1)}</actual-notes><normal-notes>${ev.tuplet.d * (ev.tuplet.outer?.d ?? 1)}</normal-notes></time-modification>` : "";
  const tiedFrom = before && before.tie && !before.rest && !ev.rest;
  const heads = ev.rest ? [null] : ev.pitches;
  // Fingerings and strings: a chord's on its note, the others on the first.
  const fingers = ev.rest || drums ? [] : ev.fingers ?? [];
  const headOf = (f) => (heads.length > 1 && f.head != null ? Math.max(0, heads.findIndex((p) => p.d === f.head)) : 0);
  const technical = (k) =>
    fingers
      .filter((f) => headOf(f) === k)
      .map((f) => (f.circled ? `<string>${f.text}</string>` : `<fingering${f.dir < 0 ? ' placement="above"' : f.dir > 0 ? ' placement="below"' : ""}>${f.text}</fingering>`))
      .join("");
  heads.forEach((p, k) => {
    const n = [];
    if (k) n.push("<chord/>");
    n.push(p ? pitchXml(p) : wholeBar ? '<rest measure="yes"/>' : "<rest/>");
    n.push(`<duration>${dur(ticks)}</duration>`);
    if (tiedFrom) n.push('<tie type="stop"/>');
    if (ev.tie && p) n.push('<tie type="start"/>');
    if (p) n.push(instrumentTag(p));
    n.push(`<voice>${voice}</voice>`);
    if (!wholeBar) n.push(type);
    // An accidental forced (cis!) or in parentheses (cis?): drawn whatever the key and the bar say.
    const reminder = p && !p.drum ? ((ev.forced ?? []).includes(p.d) ? "" : (ev.cautionary ?? []).includes(p.d) ? ' cautionary="yes" parentheses="yes"' : null) : null;
    // Its sign as written: a transposing instrument's own alteration, from its <pitch>.
    const written = reminder != null ? Number(/<alter>(-?\d+)<\/alter>/.exec(pitchXml(p))?.[1] ?? 0) : 0;
    if (reminder != null) n.push(`<accidental${reminder}>${ACCIDENTAL_SIGNS[written] ?? "natural"}</accidental>`);
    n.push(tm);
    // A stem turned by \\stemUp or \\stemDown; the others as the reader draws them.
    const stem = lane.slice(0, i + 1).findLast((x) => x.ev.stemDir != null)?.ev.stemDir ?? 0;
    if (p && stem) n.push(`<stem>${stem > 0 ? "up" : "down"}</stem>`);
    if (p && shape && !p.drum) n.push(`<notehead>${shape(p)}</notehead>`);
    if (staffNo) n.push(staffTag);
    if (item.beam && p) n.push(`<beam number="1">${item.beam}</beam>`);
    // Notations go on the first head only, but ties on each.
    const notations = [];
    if (tiedFrom) notations.push('<tied type="stop"/>');
    if (ev.tie && p) notations.push('<tied type="start"/>');
    if (k === 0) {
      if (ev.slurEnd) notations.push('<slur type="stop" number="1"/>');
      if (ev.slurStart) notations.push('<slur type="start" number="1"/>');
      // A phrasing slur: a second slur, numbered 2.
      if (ev.phraseEnd) notations.push('<slur type="stop" number="2"/>');
      if (ev.phraseStart) notations.push('<slur type="start" number="2"/>');
      if (ev.tuplet) {
        // A tuplet in a tuplet: each bracket numbered, with its own ratio (the notes' is both).
        const group = M.tupletGroup(ev);
        const nested = lane.some((x) => M.tupletGroup(x.ev) === group && x.ev.tuplet?.outer);
        const own = (r, n) => (nested ? ` number="${n}"><tuplet-actual><tuplet-number>${r.n}</tuplet-number></tuplet-actual><tuplet-normal><tuplet-number>${r.d}</tuplet-number></tuplet-normal></tuplet>` : "/>");
        const outer = ev.tuplet.outer ?? ev.tuplet;
        const inner = ev.tuplet.outer ? ev.tuplet : null;
        if (M.tupletGroup(before) !== group) notations.push(`<tuplet type="start"${own(outer, 1)}`);
        if (inner && before?.tuplet?.id !== inner.id) notations.push(`<tuplet type="start"${own(inner, 2)}`);
        if (inner && after?.tuplet?.id !== inner.id) notations.push(`<tuplet type="stop"${nested ? ' number="2"/>' : "/>"}`);
        if (M.tupletGroup(after) !== group) notations.push(`<tuplet type="stop"${nested ? ' number="1"/>' : "/>"}`);
      }
      // An articulation written above or below the note says so.
      const where = (a) => (ev.artDirs?.[a] ? ` placement="${ev.artDirs[a] < 0 ? "above" : "below"}"` : "");
      const arts = ev.arts.filter((a) => ARTICULATIONS_OUT[a]).map((a) => `<${ARTICULATIONS_OUT[a]}${where(a)}/>`);
      // What MusicXML has no element for goes by LilyPond's name (see ORNAMENTS_OUT).
      const others = ev.arts.filter((a) => !ARTICULATIONS_OUT[a] && !ORNAMENTS_OUT[a] && !TECHNICAL_OUT[a] && FERMATAS_OUT[a] == null).map((a) => `<other-articulation${where(a)}>${a}</other-articulation>`);
      if (arts.length || others.length) notations.push(`<articulations>${[...arts, ...others].join("")}</articulations>`);
      const orns = ev.arts.filter((a) => ORNAMENTS_OUT[a]).map((a) => `<${ORNAMENTS_OUT[a][0]}${where(a)}${ORNAMENTS_OUT[a][1]}/>`);
      if (ev.tremolo && p && !paired) orns.push(`<tremolo type="single">${Math.max(1, Math.log2(ev.tremolo / 4))}</tremolo>`);
      if (paired && p) orns.push(`<tremolo type="${ev.tremPair === "end" ? "stop" : "start"}">${Math.max(1, Math.log2(pairStroke / 4))}</tremolo>`);
      if (orns.length) notations.push(`<ornaments>${orns.join("")}</ornaments>`);
      // A fermata's shape is its length; turned over, it is under the note.
      for (const f of ev.arts.filter((a) => FERMATAS_OUT[a] != null)) notations.push(`<fermata${ev.artDirs?.[f] ? ` type="${ev.artDirs[f] < 0 ? "upright" : "inverted"}"` : ""}${FERMATAS_OUT[f] ? `>${FERMATAS_OUT[f]}</fermata>` : "/>"}`);
      if (before?.gliss && !ev.rest) notations.push('<glissando type="stop"/>');
      if (ev.gliss && p) notations.push('<glissando type="start"/>');
    }
    // A rolled chord, on each of its notes: with its arrow; a bracket (not rolled) on its lowest and highest;
    // a parenthesis, which MusicXML has not, as a rolled chord and a word of this editor's.
    if (ev.arpeggio && p) {
      if (ev.arpStyle === "bracket") {
        if (k === 0) notations.push('<non-arpeggiate type="bottom"/>');
        if (k === heads.length - 1) notations.push('<non-arpeggiate type="top"/>');
      } else notations.push(`<arpeggiate${ev.arpStyle === "up" ? ' direction="up"' : ev.arpStyle === "down" ? ' direction="down"' : ""}/>`);
    }
    // Bowings, a harmonic, a heel, a toe: on the first note, with the fingerings.
    const techniques = k === 0 && p ? ev.arts.filter((a) => TECHNICAL_OUT[a]).map((a) => `<${TECHNICAL_OUT[a][0]}${TECHNICAL_OUT[a][1] || (ev.artDirs?.[a] ? ` placement="${ev.artDirs[a] < 0 ? "above" : "below"}"` : "")}/>`).join("") : "";
    if (p && (technical(k) || techniques)) notations.push(`<technical>${techniques}${technical(k)}</technical>`);
    if (ev.arpeggio && p && ev.arpStyle === "parenthesis" && k === 0) notations.push(`<other-notation type="single">${ARPEGGIO_PARENTHESIS}</other-notation>`);
    if (notations.length) n.push(`<notations>${notations.join("")}</notations>`);
    // The words, under the voice the staff sings them to.
    if (k === 0 && p && sung) n.push(...lyricsXml(lane, i, sungName));
    // A spacer takes its time and is not printed.
    out.push(`<note${ev.rest && ev.spacer ? ' print-object="no"' : ""}>${n.join("")}</note>`);
  });

  // Grace notes after the note (\afterGrace): MusicXML has no element for
  // them, so they are written as MuseScore and Finale write theirs — <grace/>
  // notes right after their note, without a duration, so the measure's time
  // is the note's alone — each saying the part of that note it takes
  // (steal-time-previous: 25 for LilyPond's 3/4), which tells a reader they
  // belong to the note before them even in the middle of a measure.
  if (ev.afterGraces?.length && !ev.rest) {
    const steal = Math.round((1 - (ev.afterAt ?? M.AFTER_GRACE_AT)) * 100);
    for (const g of ev.afterGraces) {
      g.pitches.forEach((p, k) => {
        out.push(`<note><grace steal-time-previous="${Math.min(99, Math.max(1, steal))}"/>${k ? "<chord/>" : ""}${pitchXml(p)}<voice>${voice}</voice><type>${TYPE_OF[g.base] ?? "16th"}</type>${"<dot/>".repeat(g.dots)}${staffTag}</note>`);
      });
    }
  }
  return out;
}

/** Paper sizes in mm, height × width. */
const PAPER_MM = { a4: [297, 210], letter: [279.4, 215.9], a3: [420, 297], a5: [210, 148], legal: [355.6, 215.9], tabloid: [431.8, 279.4] };

/**
 * <defaults> for the other programs: the staff's size (40 tenths a staff's
 * height), the paper and its margins, when the score sets them.
 */
function defaultsXml(paper) {
  const mm = ((paper.staffSize ?? 20) * 25.4) / 72;
  const tenths = (x) => Math.round((x * 40 * 100) / mm) / 100;
  const size = PAPER_MM[paper.size ?? "a4"];
  const margin = (field, name) => (paper[field] != null ? `<${name}>${tenths(paper[field])}</${name}>` : "");
  const margins = margin("left", "left-margin") + margin("right", "right-margin") + margin("top", "top-margin") + margin("bottom", "bottom-margin");
  if (!paper.staffSize && !paper.size && !margins) return [];
  const layout = size ? `<page-layout><page-height>${tenths(size[0])}</page-height><page-width>${tenths(size[1])}</page-width>${margins ? `<page-margins type="both">${["left", "right", "top", "bottom"].map((f) => `<${f}-margin>${tenths(paper[f] ?? 10)}</${f}-margin>`).join("")}</page-margins>` : ""}</page-layout>` : "";
  return [`<defaults><scaling><millimeters>${Math.round(mm * 1000) / 1000}</millimeters><tenths>40</tenths></scaling>${layout}</defaults>`];
}

/** An event's syllables, a <lyric> a verse. */
function lyricsXml(lane, i, name = null) {
  const out = [];
  const ev = lane[i].ev;
  const syllables = [ev.lyric, ...(ev.verses ?? [])];
  syllables.forEach((syl, k) => {
    if (!syl?.text) return;
    const verse = k + 1;
    // Inside a word when the last syllable of this verse before it carried a hyphen.
    let previous = null;
    for (let j = i - 1; j >= 0 && !previous; j--) previous = (verse === 1 ? lane[j].ev.lyric : lane[j].ev.verses?.[verse - 2]) ?? null;
    const inside = Boolean(previous?.hyphen);
    const syllabic = inside ? (syl.hyphen ? "middle" : "end") : syl.hyphen ? "begin" : "single";
    out.push(`<lyric number="${verse}"${name ? ` name="${xml(name)}"` : ""}><syllabic>${syllabic}</syllabic><text>${xml(syl.text)}</text>${syl.extend ? "<extend/>" : ""}</lyric>`);
  });
  return out;
}

// ---- .mxl ---------------------------------------------------------------------------
//
// A compressed MusicXML file is a zip: its META-INF/container.xml names the
// score in it. Its entries are stored or deflated; the browser inflates.

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The entries of a zip: name → { method, data (still compressed) }. */
function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end of central directory record, searched from the end.
  let end = -1;
  for (let k = bytes.length - 22; k >= Math.max(0, bytes.length - 65557); k--) {
    if (view.getUint32(k, true) === 0x06054b50) {
      end = k;
      break;
    }
  }
  if (end < 0) throw new Error(tr("This .mxl file is not a zip archive."));
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = new Map();
  for (let k = 0; k < count; k++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error(tr("This .mxl file's directory is damaged."));
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    entries.set(name, { method, data: bytes.subarray(dataAt, dataAt + size) });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** The MusicXML text a .mxl file holds. */
export async function unzipMxl(bytes) {
  const entries = zipEntries(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const read = async (name) => {
    const entry = entries.get(name);
    if (!entry) throw new Error(tr("This .mxl file names {name}, which it does not hold.", { name }));
    if (entry.method === 0) return new TextDecoder().decode(entry.data);
    if (entry.method === 8) return new TextDecoder().decode(await inflate(entry.data));
    throw new Error(tr("This .mxl file is compressed in a way this page does not read."));
  };
  let name = null;
  if (entries.has("META-INF/container.xml")) {
    const container = parseXml(await read("META-INF/container.xml"));
    name = kid(kid(container, "rootfiles"), "rootfile")?.attrs["full-path"] ?? null;
  }
  name ??= [...entries.keys()].find((n) => !n.startsWith("META-INF/") && /\.(xml|musicxml)$/i.test(n));
  if (!name) throw new Error(tr("This .mxl file holds no score."));
  return read(name);
}

// The name of the score inside a .mxl this page writes, and its media types.
export const MXL_SCORE = "score.musicxml";
const MXL_MIMETYPE = "application/vnd.recordare.musicxml";

/** `bytes` deflated (raw, as a zip keeps them) by the browser, or null where it cannot. */
async function deflate(bytes) {
  if (typeof CompressionStream !== "function") return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * MusicXML `text` as a compressed .mxl (#1030), as MusicXML 4.0 has it: a
 * zip whose first entry, `mimetype`, is stored and says what it is, whose
 * META-INF/container.xml names the score, and the score. The container and
 * the score are deflated where the browser can (CompressionStream); stored
 * otherwise, which every reader opens too.
 */
export async function zipMxl(text, { compress = true, date = new Date() } = {}) {
  const { zip } = await import(`./audio-export.js${V}`);
  const encoder = new TextEncoder();
  const container = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<container>",
    "  <rootfiles>",
    `    <rootfile full-path="${MXL_SCORE}" media-type="${MXL_MIMETYPE}+xml"/>`,
    "  </rootfiles>",
    "</container>",
    "",
  ].join("\n");
  const files = [
    { name: "mimetype", bytes: encoder.encode(MXL_MIMETYPE) },
    { name: "META-INF/container.xml", bytes: encoder.encode(container) },
    { name: MXL_SCORE, bytes: encoder.encode(text) },
  ];
  if (compress) {
    for (const file of files.slice(1)) {
      const deflated = await deflate(file.bytes);
      if (deflated && deflated.length < file.bytes.length) file.deflated = deflated;
    }
  }
  return zip(files, date);
}

/** A file's MusicXML text, whichever form it comes in: plain or compressed. */
export async function musicXmlOf(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // A zip starts "PK".
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return unzipMxl(bytes);
  return new TextDecoder().decode(bytes);
}

/** Whether a file's name is a MusicXML one. */
export function isMusicXml(name) {
  return /\.(musicxml|mxl|xml)$/i.test(name ?? "");
}
