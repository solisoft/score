// The score editor's keyboard shortcuts, in one table: the keyboard handler
// (studio.js) finds what a key does in it, and the shortcuts sheet ("?") is
// written from it. A key handled is therefore a key listed (#369).
//
// Each entry: `keys` and `does`, as the sheet shows them ("Ctrl" written for
// Ctrl on Windows and Linux, ⌘ on a Mac: see `keyLabel`), and `match(key,
// ctx)`, which answers [action, data] for a key it takes, or null. `key` is
// a keydown's { key, code, mod (Ctrl or ⌘), shiftKey, altKey }; `ctx` is
// { inputOn, alter, onButton, sign } — note input on, the selected note's
// alteration, a button focused, a sign selected to be moved (#1020). Two actions are the handler's own:
// "escape" (note input off, or the selection dropped) and "input-back".

// What each entry does, in the page's language (#508): the keys stay as they are matched.
const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);

const KEY_DURATIONS = { 2: 32, 3: 16, 4: 8, 5: 4, 6: 2, 7: 1 };
const LETTERS = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6 };
const lower = (k) => k.key.toLowerCase();

export const SHORTCUTS = [
  {
    keys: "N or I / Esc",
    does: tr("note input on and off / select"),
    match: (k, ctx) => {
      if (k.mod) return null;
      // I as well as N (#423).
      if (lower(k) === "n" || (lower(k) === "i" && !k.altKey)) return [ctx.inputOn ? "mode-select" : "mode-input"];
      return k.key === "Escape" ? ["escape"] : null;
    },
  },
  {
    keys: "A–G",
    does: tr("write a note (Shift: add to the chord)"),
    match: (k) => {
      const step = LETTERS[lower(k)];
      return k.mod || k.altKey || step === undefined ? null : ["letter", { step, add: k.shiftKey }];
    },
  },
  // R as well as 0 in note input (#423): out of it, R records (below).
  { keys: "0 / R", does: tr("rest (R: in note input)"), match: (k, ctx) => (!k.mod && (k.key === "0" || (ctx.inputOn && lower(k) === "r")) ? ["rest"] : null) },
  {
    keys: "2–7 / .",
    does: tr("32nd … whole / dot"),
    match: (k) => {
      if (k.mod) return null;
      if (KEY_DURATIONS[k.key]) return ["duration", { base: KEY_DURATIONS[k.key] }];
      return k.key === "." ? ["dot"] : null;
    },
  },
  {
    keys: "Alt+← → ↑ ↓",
    does: tr("nudge the selected sign — a dynamic, a slur, words — by a tenth of a space; Backspace puts it back"),
    match: (k, ctx) => {
      if (!ctx.sign || k.mod) return null;
      if (!k.altKey && !k.shiftKey && (k.key === "Backspace" || k.key === "Delete")) return ["sign-reset"];
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k.key];
      return by && k.altKey && !k.shiftKey ? ["sign-nudge", { dx: by[0], dy: by[1] }] : null;
    },
  },
  {
    keys: "Ctrl+Shift+↑ ↓",
    does: tr("draw the notes on the staff above / below (again: back)"),
    match: (k) => (k.mod && k.shiftKey && !k.altKey && (k.key === "ArrowUp" || k.key === "ArrowDown") ? ["cross", { dir: k.key === "ArrowUp" ? "-1" : "1" }] : null),
  },
  {
    keys: "↑ ↓",
    does: tr("step; Shift semitone; Ctrl octave"),
    match: (k) => {
      if (k.key !== "ArrowUp" && k.key !== "ArrowDown") return null;
      const by = k.key === "ArrowUp" ? 1 : -1;
      if (k.mod) return ["move", { how: "octave", by }];
      return k.altKey ? null : ["move", { how: k.shiftKey ? "semitone" : "step", by }];
    },
  },
  {
    keys: "Alt+Shift+↑ ↓",
    does: tr("move the staff up / down, with its voices"),
    match: (k) => (!k.mod && k.altKey && k.shiftKey && (k.key === "ArrowUp" || k.key === "ArrowDown") ? ["move-staff", { by: k.key === "ArrowUp" ? "-1" : "1" }] : null),
  },
  {
    keys: "Alt+↑ ↓",
    does: tr("a note of the chord"),
    match: (k) => (!k.mod && k.altKey && (k.key === "ArrowUp" || k.key === "ArrowDown") ? [k.key === "ArrowUp" ? "head-up" : "head-down"] : null),
  },
  {
    keys: "← →",
    does: tr("previous / next; Shift extends"),
    match: (k) => (!k.mod && (k.key === "ArrowRight" || k.key === "ArrowLeft") ? [k.key === "ArrowRight" ? "next" : "previous", { extend: k.shiftKey }] : null),
  },
  {
    keys: "+ − =",
    does: tr("sharp, flat, natural"),
    match: (k, ctx) => {
      if (k.mod) return null;
      if (k.key === "+") return ["alter", { alter: Math.min(2, ctx.alter + 1) }];
      if (k.key === "-") return ["alter", { alter: Math.max(-2, ctx.alter - 1) }];
      return k.key === "=" ? ["alter", { alter: 0 }] : null;
    },
  },
  {
    keys: "T / Shift+T / S / Shift+S",
    does: tr("tie / tie under or over / slur / phrasing slur"),
    match: (k) => {
      if (k.mod) return null;
      if (lower(k) === "s" && k.shiftKey) return ["phrase"];
      if (lower(k) === "t" && k.shiftKey) return ["tie-turn"];
      return { t: ["tie"], s: ["slur"] }[lower(k)] ?? null;
    },
  },
  { keys: "X", does: tr("flip the stems: up, down, as the voice wants"), match: (k) => (!k.mod && !k.altKey && !k.shiftKey && lower(k) === "x" ? ["stem-flip"] : null) },
  { keys: "Shift+X", does: tr("turn the ties: over, under, as the voice wants"), match: (k) => (!k.mod && !k.altKey && k.shiftKey && lower(k) === "x" ? ["tie-flip"] : null) },
  {
    keys: "Alt+B / Alt+Shift+B",
    does: tr("beam the selection by hand (again: unbeamed) / break the beam here"),
    match: (k) => (!k.mod && k.altKey && (k.code === "KeyB" || lower(k) === "b") ? [k.shiftKey ? "beam-break" : "beam"] : null),
  },
  { keys: "J", does: tr("spell the other way: C♯ ↔ D♭"), match: (k) => (!k.mod && !k.altKey && lower(k) === "j" ? ["enharmonic"] : null) },
  {
    keys: "Alt+Shift+1–5",
    does: tr("fingering on the grace note before the note"),
    match: (k) => (!k.mod && k.altKey && k.shiftKey && /^(Digit|Numpad)[1-5]$/.test(k.code) ? ["grace-finger", { n: k.code.slice(-1) }] : null),
  },
  {
    keys: "Alt+1–5",
    does: tr("fingering (again to take it away)"),
    match: (k) => (!k.mod && k.altKey && /^(Digit|Numpad)[1-5]$/.test(k.code) ? ["finger", { n: k.code.slice(-1) }] : null),
  },
  {
    keys: "L / K, Ctrl+L / Ctrl+K",
    does: tr("lyrics / chord symbol"),
    match: (k) => (k.altKey ? null : { l: ["lyrics"], k: ["chord"] }[lower(k)] ?? null),
  },
  { keys: "Ctrl+Alt+1 – 4", does: tr("voice 1, 2, 3 or 4"), match: (k) => (k.mod && k.altKey && /^(Digit|Numpad)[1-4]$/.test(k.code) ? ["voice", { voice: k.code.slice(-1) }] : null) },
  { keys: "Ctrl+Alt+M", does: tr("comment on the selection (in the app)"), match: (k) => (k.mod && k.altKey && (k.code === "KeyM" || lower(k) === "m") ? ["comment"] : null) },
  { keys: "Ctrl+3, 5, 6, 7", does: tr("tuplets"), match: (k) => (k.mod && !k.altKey && ["3", "5", "6", "7"].includes(k.key) ? ["tuplet", { n: k.key }] : null) },
  { keys: "]", does: tr("a bar at the end"), match: (k) => (!k.mod && k.key === "]" ? ["add-bar"] : null) },
  { keys: "Insert", does: tr("a bar before the selection"), match: (k) => (!k.mod && k.key === "Insert" ? ["insert-bar"] : null) },
  { keys: "Ctrl+Delete", does: tr("take the selected bars away"), match: (k) => (k.mod && (k.key === "Delete" || k.key === "Backspace") ? ["delete-bars"] : null) },
  {
    keys: "Delete",
    does: tr("make rests; in note input, Backspace takes the last note back"),
    match: (k, ctx) => {
      if (k.mod) return null;
      if (k.key === "Delete") return ["rest"];
      if (k.key !== "Backspace") return null;
      return ctx.inputOn ? ["input-back"] : ["rest"];
    },
  },
  {
    keys: "Ctrl+C V X",
    does: tr("copy, paste, cut — as LilyPond, with other programs too"),
    match: (k) => {
      if (!k.mod || k.altKey) return null;
      if (lower(k) === "v") return k.shiftKey ? null : ["paste"];
      return { c: ["copy"], x: ["cut"] }[lower(k)] ?? null;
    },
  },
  {
    keys: "Ctrl+Alt+Shift+V",
    does: tr("paste special: the notes, the rhythm or the marks only"),
    match: (k) => (k.mod && k.altKey && k.shiftKey && (k.code === "KeyV" || lower(k) === "v") ? ["paste-special"] : null),
  },
  { keys: "Ctrl+Shift+V", does: tr("insert the copied bars before the selection"), match: (k) => (k.mod && k.shiftKey && !k.altKey && lower(k) === "v" ? ["insert-copied"] : null) },
  {
    keys: "Ctrl+Z / Y",
    does: tr("undo / redo (Ctrl+Shift+Z redoes too)"),
    match: (k) => {
      if (!k.mod || k.altKey) return null;
      if (lower(k) === "z") return [k.shiftKey ? "redo" : "undo"];
      return lower(k) === "y" ? ["redo"] : null;
    },
  },
  {
    keys: "Ctrl++ / Ctrl+−",
    does: tr("larger / smaller"),
    match: (k) => {
      if (!k.mod || k.altKey) return null;
      if (k.key === "+" || k.key === "=") return ["zoom-in"];
      return k.key === "-" || k.key === "_" ? ["zoom-out"] : null;
    },
  },
  { keys: "R", does: tr("record from the MIDI keyboard (out of note input)"), match: (k, ctx) => (!k.mod && !ctx.inputOn && lower(k) === "r" ? ["record"] : null) },
  { keys: "Space", does: tr("play / pause"), match: (k, ctx) => (k.key === " " && !ctx.onButton ? ["play"] : null) },
  { keys: "/", does: tr("find a command by its name"), match: (k) => (!k.mod && !k.altKey && k.key === "/" ? ["find"] : null) },
  { keys: "?", does: tr("this sheet"), match: (k) => (k.key === "?" ? ["keys"] : null) },
];

/** The keys of the sheet that are words, as the page's language says them; the others as they are. */
const KEY_WORDS = () => ({
  "N or I / Esc": tr("N or I / Esc"),
  Insert: tr("Insert"),
  "Ctrl+Delete": tr("Ctrl+Delete"),
  Delete: tr("Delete"),
  Space: tr("Space"),
});

/** An entry's `keys` as the shortcuts sheet shows them: in the page's language. */
export function keysShown(keys) {
  return KEY_WORDS()[keys] ?? keys;
}

// ---- Keys of one's own (#1030) --------------------------------------------------------
//
// An action of one key (a tie, undo, play…) can be given another key. Given
// one, it answers to that key only: its usual keys are let go, and fall
// through to whatever else takes them. A key is written as a "combo":
// "Ctrl+Alt+Shift+K" — Ctrl for Ctrl or ⌘, the modifiers in that order, the
// letter upper case, a digit by its key, Space, a key's own name (F2,
// Insert, ArrowUp) or the character it types ("]", "?": Shift is then part
// of the character, not written).

/** The actions that can be given a key of one's own: `id` (the action), its usual `combo`, what it `does`. */
export const REBINDABLE = [
  { id: "tie", combo: "T", does: tr("tie") },
  { id: "slur", combo: "S", does: tr("slur") },
  { id: "phrase", combo: "Shift+S", does: tr("phrasing slur") },
  { id: "dot", combo: ".", does: tr("dot") },
  { id: "stem-flip", combo: "X", does: tr("flip the stems") },
  { id: "tie-turn", combo: "Shift+T", does: tr("turn the tie: under, over") },
  { id: "tie-flip", combo: "Shift+X", does: tr("turn the ties") },
  { id: "beam", combo: "Alt+B", does: tr("beam the selection by hand") },
  { id: "beam-break", combo: "Alt+Shift+B", does: tr("break the beam here") },
  { id: "enharmonic", combo: "J", does: tr("spell the other way: C♯ ↔ D♭") },
  { id: "lyrics", combo: "L", does: tr("lyrics") },
  { id: "chord", combo: "K", does: tr("chord symbol") },
  { id: "comment", combo: "Ctrl+Alt+M", does: tr("comment on the selection (in the app)") },
  { id: "add-bar", combo: "]", does: tr("a bar at the end") },
  { id: "insert-bar", combo: "Insert", does: tr("a bar before the selection") },
  { id: "delete-bars", combo: "Ctrl+Delete", does: tr("take the selected bars away") },
  { id: "copy", combo: "Ctrl+C", does: tr("copy") },
  { id: "cut", combo: "Ctrl+X", does: tr("cut") },
  { id: "paste", combo: "Ctrl+V", does: tr("paste") },
  { id: "paste-special", combo: "Ctrl+Alt+Shift+V", does: tr("paste special: the notes, the rhythm or the marks only") },
  { id: "insert-copied", combo: "Ctrl+Shift+V", does: tr("insert the copied bars before the selection") },
  { id: "undo", combo: "Ctrl+Z", does: tr("undo") },
  { id: "redo", combo: "Ctrl+Y", does: tr("redo") },
  { id: "zoom-in", combo: "Ctrl+=", does: tr("larger") },
  { id: "zoom-out", combo: "Ctrl+-", does: tr("smaller") },
  { id: "play", combo: "Space", does: tr("play / pause") },
  { id: "record", combo: "R", does: tr("record from the MIDI keyboard (out of note input)") },
  { id: "find", combo: "/", does: tr("find a command by its name") },
  { id: "keys", combo: "?", does: tr("this sheet") },
];

const REBINDABLE_BY_ID = new Map(REBINDABLE.map((action) => [action.id, action]));
const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "AltGraph", "OS", "Hyper", "Super", "CapsLock", "Fn", "Dead", "Unidentified", "Process", ""]);
const COMBO = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|Space|[A-Z][A-Za-z0-9]{1,15}|[^\sA-Za-z0-9])$/u;
// Keys that are not to be taken: the way about the page, and the browser's own windows and tabs.
const RESERVED = new Set(["Escape", "Tab", "Shift+Tab", "Enter", "Shift+Enter", "Ctrl+W", "Ctrl+T", "Ctrl+N", "Ctrl+Q", "Ctrl+Shift+W", "Ctrl+Shift+T", "Ctrl+Shift+N", "Ctrl+Shift+Q", "Ctrl+Tab", "Ctrl+Shift+Tab"]);

let own = {};

/** A keydown as a combo ("Ctrl+Shift+K"), or null for a modifier pressed alone. */
export function comboOf(event) {
  const key = event.key ?? "";
  if (MODIFIER_KEYS.has(key)) return null;
  const code = event.code ?? "";
  let main;
  let shift = !!event.shiftKey;
  if (/^[a-z]$/i.test(key)) main = key.toUpperCase();
  else if (/^Key[A-Z]$/.test(code)) main = code.slice(3);
  else if (/^(Digit|Numpad)[0-9]$/.test(code)) main = code.slice(-1);
  else if (key === " ") main = "Space";
  else if ([...key].length === 1) {
    // A character typed: Shift made it, and is not said apart.
    main = key;
    shift = false;
  } else main = key;
  return `${event.ctrlKey || event.metaKey ? "Ctrl+" : ""}${event.altKey ? "Alt+" : ""}${shift ? "Shift+" : ""}${main}`;
}

/** A keydown that gives `combo` (the reverse of comboOf), for asking what a combo already does. */
export function eventOfCombo(combo) {
  const ctrlKey = combo.startsWith("Ctrl+");
  let rest = ctrlKey ? combo.slice(5) : combo;
  const altKey = rest.startsWith("Alt+") && rest.length > 4;
  if (altKey) rest = rest.slice(4);
  const shiftKey = rest.startsWith("Shift+") && rest.length > 6;
  if (shiftKey) rest = rest.slice(6);
  if (/^[A-Z]$/.test(rest)) return { key: shiftKey ? rest : rest.toLowerCase(), code: `Key${rest}`, ctrlKey, altKey, shiftKey };
  if (/^[0-9]$/.test(rest)) return { key: rest, code: `Digit${rest}`, ctrlKey, altKey, shiftKey };
  return { key: rest === "Space" ? " " : rest, code: "", ctrlKey, altKey, shiftKey };
}

/** Whether `combo` is one a key can be given: well formed, and not the page's or the browser's own. */
export function comboAllowed(combo) {
  return typeof combo === "string" && COMBO.test(combo) && !RESERVED.has(combo);
}

/** `wanted` ({ id: combo }) with what is not a known action given an allowed key, or is its usual key, left out. */
export function cleanBindings(wanted) {
  const clean = {};
  if (!wanted || typeof wanted !== "object") return clean;
  for (const [id, combo] of Object.entries(wanted)) {
    const action = REBINDABLE_BY_ID.get(id);
    if (action && comboAllowed(combo) && combo !== action.combo) clean[id] = combo;
  }
  return clean;
}

/** The keys of one's own the editor answers to from now: { id: combo }. */
export function setBindings(wanted) {
  own = cleanBindings(wanted);
  return { ...own };
}

/** The keys of one's own: { id: combo }. */
export function bindings() {
  return { ...own };
}

/** The key an action answers to: its own, else its usual one. */
export function comboFor(id, map = own) {
  return map[id] ?? REBINDABLE_BY_ID.get(id)?.combo ?? null;
}

/** What an action does, as the sheet says it: a key's own action, or the entry that takes `event`. */
function doesOf(action, event) {
  const known = REBINDABLE_BY_ID.get(action);
  if (known) return known.does;
  const k = { key: event.key, code: event.code, mod: !!event.ctrlKey, shiftKey: !!event.shiftKey, altKey: !!event.altKey };
  for (const context of [{ inputOn: false }, { inputOn: true }]) {
    const entry = SHORTCUTS.find((one) => one.match(k, { alter: 0, onButton: false, sign: false, ...context }));
    if (entry) return entry.does;
  }
  return action;
}

/**
 * Why `combo` cannot be `id`'s key, or null when it can: { reserved: true }
 * for a key that is not to be taken, else { action, does } — what the key
 * already does, in or out of note input, the other keys of one's own
 * counted. Its own usual key is never a conflict.
 */
export function conflictOf(id, combo, map = own) {
  if (!comboAllowed(combo)) return { reserved: true };
  if (REBINDABLE_BY_ID.get(id)?.combo === combo) return null;
  const others = { ...map };
  delete others[id];
  const event = eventOfCombo(combo);
  for (const context of [{ inputOn: false }, { inputOn: true }]) {
    const found = resolveKey(event, context, others);
    if (found && found[0] !== id) return { action: found[0], does: doesOf(found[0], event) };
  }
  return null;
}

/** What a keydown does: [action, data], or null for a key the editor leaves alone. Keys of one's own first. */
export function resolveKey(event, ctx = {}, map = own) {
  const k = { key: event.key ?? "", code: event.code ?? "", mod: !!(event.ctrlKey || event.metaKey), shiftKey: !!event.shiftKey, altKey: !!event.altKey };
  const context = { inputOn: !!ctx.inputOn, alter: ctx.alter ?? 0, onButton: !!ctx.onButton, sign: !!ctx.sign };
  const ids = Object.keys(map);
  if (ids.length) {
    const combo = comboOf(event);
    const mine = ids.find((id) => map[id] === combo);
    if (mine) return [mine, {}];
  }
  for (const entry of SHORTCUTS) {
    const found = entry.match(k, context);
    // An action given a key of its own no longer answers to its usual ones.
    if (found && !Object.prototype.hasOwnProperty.call(map, found[0])) return [found[0], found[1] ?? {}];
  }
  return null;
}

/** The sheet's entry an action given a key of its own was found in, by its usual key: its index in SHORTCUTS. */
export function entryOfAction(id) {
  const action = REBINDABLE_BY_ID.get(id);
  if (!action) return -1;
  const event = eventOfCombo(action.combo);
  const k = { key: event.key, code: event.code, mod: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey };
  return SHORTCUTS.findIndex((entry) => entry.match(k, { inputOn: false, alter: 0, onButton: false, sign: false })?.[0] === id);
}

/** Whether the browser runs on a Mac (or an iPad, whose keyboards have ⌘). */
export function isMac(nav = globalThis.navigator) {
  const platform = nav?.userAgentData?.platform || nav?.platform || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** A shortcut as the keyboard in front of the person says it: Ctrl and Alt are ⌘ and ⌥ on a Mac. */
export function keyLabel(text, mac = isMac()) {
  if (!mac) return text;
  return text.replace(/\bCtrl\+/g, "⌘").replace(/\bCtrl\b/g, "⌘").replace(/\bAlt\+/g, "⌥").replace(/\bAlt\b/g, "⌥").replace(/\bShift\+/g, "⇧");
}
