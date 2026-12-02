// eui-score for any web page: LilyPond engraved to SVG in the browser.
//
//   <script type="module" src="https://score.solisoft.net/eui-score/eui-score.js"></script>
//
//   <score-sheet>
//     <script type="text/x-lilypond">
//       \relative c' { \key g \major \time 3/4 g'4( a b) | d2. \bar "|." }
//     </script>
//   </score-sheet>
//
// <eui-score>, the element's first name, is the same element: pages that
// embed it keep working (#834).
//
// The engraver is EUI's own (the `eui-score` crate) compiled to
// WebAssembly: ~600 KB gzipped (1.8 MB as it is; the deploy keeps it under
// a budget, #1098), fetched once, beside this file. Nothing is
// sent anywhere — the page engraves, writes the MIDI and the PDF itself.
//
// The source goes in a <script type="text/x-lilypond"> because LilyPond is
// full of < and >: as plain text inside an element, the browser would read
// `<c e g>` as a tag. A source with no angle brackets may also be the
// element's own text, and `src="piece.ly"` fetches one.
//
// The module API, for pages that want the SVG as a string:
//
//   import { render, toMidi, toPdf, check } from ".../eui-score.js";
//   const svg = await render(src, { width: 640, staffSpace: 7 });

// The files are served immutable, for a year. The engraver's own version,
// written here by wasm/build.sh, is what the binding and the WebAssembly are
// asked for by: a new engraver is never taken from the cache of an old one,
// whatever address loaded this module, and it changes this file — and so
// this file's address — too.
const WASM = "e285d07d9ea111ff";
const V = `?v=${WASM}`;

/** The WebAssembly binding itself: every function the module exports. */
export const engine = await import(`./eui_score_web.js${V}`);

const ready = engine.default({ module_or_path: new URL(`./eui_score_web_bg.wasm${V}`, import.meta.url) });
const { svg: engraveSvg, midi: engraveMidi, pdf: engravePdf, check: engraveCheck } = engine;

/** Resolves once the engraver is loaded. */
export function loaded() {
  return ready;
}

/**
 * The score as an SVG string. Options: `width` (px, default 760),
 * `staffSpace` (px between two staff lines, default 7), `marks` (an item's
 * number among the notes and rests → a CSS colour). Rejects with the
 * engraver's refusal, "score: … (at character N)".
 */
export async function render(src, options = {}) {
  await ready;
  return engraveSvg(src, options.width ?? 760, options.staffSpace ?? 7, JSON.stringify(options.marks ?? {}));
}

/**
 * The source as a Standard MIDI File, a Uint8Array, played as it sounds:
 * every repeat played out, its endings in turn, and the D.S. and D.C.
 * taken — for a source the editor's model reads; another is played as
 * written. Options: `bpm` and `beat` for a source that sets no tempo (100
 * a quarter, as the editor plays it), `program` for a staff with no
 * instrument, `unfold: false` for a source already played out.
 */
export async function toMidi(src, options = {}) {
  await ready;
  const played = options.unfold === false ? src : await playedOut(src);
  return engraveMidi(played, options.bpm ?? 100, options.beat ?? 4, options.program ?? 0);
}

// The editor's model plays the repeats out; it is fetched only for a source
// that has some, and only the part of it that reads, writes and plays a
// score (model-play.js and the modules under it, #1101), not its edits.
async function playedOut(src) {
  if (!/\\(repeat|jump)\b/.test(src)) return src;
  try {
    // Under this module's own version, which covers the model's files too.
    const model = await import(`./model-play.js${new URL(import.meta.url).search}`);
    return model.playedSource(src, engine.score_json);
  } catch {
    return src;
  }
}

/** The source as a PDF string, on the paper its \paper sets (A4 when none); `title` for a source whose header names none. */
export async function toPdf(src, title = "") {
  await ready;
  return engravePdf(src, title);
}

/** The engraver's refusal of `src`, or "" when it can set it. */
export async function check(src) {
  await ready;
  return engraveCheck(src);
}

/** Saves bytes or a string as a file, through a temporary link. */
export function download(data, fileName, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const STYLE = `
  score-sheet, eui-score { display: block; color: inherit; }
  :is(score-sheet, eui-score).eui-score-over-note { cursor: pointer; }
  :is(score-sheet, eui-score) > svg { display: block; max-width: 100%; height: auto; }
  :is(score-sheet, eui-score) > .eui-score-error { font: 13px/1.5 ui-monospace, monospace; color: #8b2b2c; margin: 0; white-space: pre-wrap; }
`;

/**
 * The note or rest drawn at (x, y), in an SVG's own units, among `items`
 * (the engraver's `editor_view` items, each with its `box` [x0, y0, x1, y1]):
 * the smallest box that holds the point, `slack` units around each, or null.
 */
export function itemAt(items, x, y, slack = 1.5) {
  let best = null;
  let bestArea = Infinity;
  for (const item of items ?? []) {
    const [x0, y0, x1, y1] = item.box;
    if (x < x0 - slack || x > x1 + slack || y < y0 - slack || y > y1 + slack) continue;
    const area = (x1 - x0) * (y1 - y0);
    if (area < bestArea) {
      best = item;
      bestArea = area;
    }
  }
  return best;
}

/**
 * <score-sheet>: engraves its source at its own width, again when it is
 * resized. Attributes: `src` (a .ly file to fetch), `staff-space` (px,
 * default 7), `width` (px; default: the element's width), `note-events`
 * (fire `noteclick` and `notehover`, below). Property `source` reads and
 * replaces the LilyPond; property `marks` (an item's number → a CSS colour)
 * draws those notes again in their colour. The element fires `render`
 * after each engraving (detail: `width`, and `ms` it took) and `refuse`
 * (detail: the message) on a refusal. With `note-events`, it fires
 * `noteclick` on a click on a note or rest and `notehover` when the pointer
 * comes onto one (null when it leaves it): detail `{ item, kind, span, text,
 * heads }`, `span` and `text` being where it is written in the source.
 */
class ScoreSheet extends HTMLElement {
  static get observedAttributes() {
    return ["src", "staff-space", "width", "note-events"];
  }

  constructor() {
    super();
    this._source = null;
    this._width = 0;
    this._queued = false;
    this._marks = {};
    // What was engraved last, and its notes' boxes, measured at the first pointer that asks.
    this._engraved = null;
    this._items = null;
    this._hovered = null;
    this.addEventListener("click", (event) => {
      if (!this.hasAttribute("note-events")) return;
      const note = this.noteAt(event.clientX, event.clientY);
      if (note) this.dispatchEvent(new CustomEvent("noteclick", { detail: note }));
    });
    this.addEventListener("pointermove", (event) => {
      if (this.hasAttribute("note-events")) this._hover(this.noteAt(event.clientX, event.clientY));
    });
    this.addEventListener("pointerleave", () => this._hover(null));
  }

  connectedCallback() {
    if (!document.getElementById("eui-score-style")) {
      const style = Object.assign(document.createElement("style"), { id: "eui-score-style", textContent: STYLE });
      document.head.appendChild(style);
    }
    if (this._source === null && !this.hasAttribute("src")) {
      const script = this.querySelector('script[type="text/x-lilypond"], script[type="text/lilypond"]');
      this._source = (script ? script.textContent : this.textContent).trim();
    }
    this._observer = new ResizeObserver(() => {
      const width = this._targetWidth();
      if (Math.abs(width - this._width) >= 8) this._schedule();
    });
    this._observer.observe(this);
    if (this.hasAttribute("src")) this._fetch();
    else this._schedule();
  }

  disconnectedCallback() {
    this._observer?.disconnect();
  }

  attributeChangedCallback(name, before, after) {
    if (before === after || !this.isConnected || name === "note-events") return;
    if (name === "src") this._fetch();
    else this._schedule();
  }

  get source() {
    return this._source ?? "";
  }

  set source(value) {
    this._source = String(value);
    this._schedule();
  }

  get marks() {
    return this._marks;
  }

  set marks(value) {
    this._marks = value ?? {};
    this._schedule();
  }

  /**
   * The note or rest under the point (`clientX`, `clientY`), as `noteclick`
   * gives it, or null. Measured with a second, lazy engraving: only a page
   * that asks pays for it.
   */
  noteAt(clientX, clientY) {
    const svg = /** @type {SVGSVGElement | null} */ (this.querySelector(":scope > svg"));
    if (!svg || !this._engraved) return null;
    const view = svg.viewBox.baseVal;
    const rect = svg.getBoundingClientRect();
    if (!view || !rect.width || !rect.height) return null;
    const x = view.x + ((clientX - rect.left) * view.width) / rect.width;
    const y = view.y + ((clientY - rect.top) * view.height) / rect.height;
    const { source, width, staffSpace } = this._engraved;
    if (!this._items) {
      try {
        this._items = JSON.parse(engine.editor_view(source, width, staffSpace, -1, -1)).items ?? [];
      } catch {
        this._items = [];
      }
    }
    const item = itemAt(this._items, x, y);
    if (!item) return null;
    const span = item.span ?? null;
    return { item: item.item, kind: item.kind, span, text: span ? source.slice(span[0], span[1]) : "", heads: item.heads ?? [] };
  }

  _hover(note) {
    if ((note?.item ?? null) === (this._hovered?.item ?? null)) return;
    this._hovered = note;
    this.classList.toggle("eui-score-over-note", Boolean(note));
    this.dispatchEvent(new CustomEvent("notehover", { detail: note }));
  }

  _targetWidth() {
    const fixed = parseFloat(this.getAttribute("width"));
    return fixed > 0 ? fixed : Math.max(200, Math.floor(this.clientWidth || this.parentElement?.clientWidth || 760));
  }

  async _fetch() {
    try {
      const response = await fetch(new URL(this.getAttribute("src"), document.baseURI));
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      this._source = await response.text();
      this._schedule();
    } catch (error) {
      this._show(`${this.localName}: ${this.getAttribute("src")} could not be read (${error.message})`);
    }
  }

  // One engraving per frame, however many changes asked for it.
  _schedule() {
    if (this._queued) return;
    this._queued = true;
    requestAnimationFrame(() => {
      this._queued = false;
      this._engrave();
    });
  }

  async _engrave() {
    if (this._source === null) return;
    const width = this._targetWidth();
    const staffSpace = parseFloat(this.getAttribute("staff-space")) || 7;
    try {
      const started = performance.now();
      const source = this._source;
      const markup = await render(source, { width, staffSpace, marks: this._marks });
      const ms = performance.now() - started;
      this._width = width;
      this.innerHTML = markup;
      this._engraved = { source, width, staffSpace };
      this._items = null;
      this.dispatchEvent(new CustomEvent("render", { detail: { width, ms } }));
    } catch (error) {
      const message = error?.message ?? String(error);
      this._show(message);
      this.dispatchEvent(new CustomEvent("refuse", { detail: message }));
    }
  }

  _show(message) {
    this._engraved = null;
    this._items = null;
    const line = Object.assign(document.createElement("p"), { className: "eui-score-error", textContent: message });
    this.replaceChildren(line);
  }
}

/** <eui-score>, its first name: the same element, under a class of its own — a registry takes a class once. */
class EuiScore extends ScoreSheet {}

if (!customElements.get("score-sheet")) customElements.define("score-sheet", ScoreSheet);
if (!customElements.get("eui-score")) customElements.define("eui-score", EuiScore);
