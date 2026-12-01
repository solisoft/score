// Keys of one's own (#1030): an action given another key answers to it
// alone; a key already doing something is refused, and says what; the
// usual keys come back; what is kept in this browser or on the account is
// read back clean; the sheet and the server agree on what a key looks like.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as K from "../../public/eui-score/shortcuts.js";
import { keptHere, KEPT, refusal } from "../../public/eui-score/shortcuts-ui.js";

const press = (key, more = {}) => ({ key, code: more.code ?? "", ctrlKey: !!more.ctrl, metaKey: !!more.meta, shiftKey: !!more.shift, altKey: !!more.alt });

afterEach(() => K.setBindings({}));

test("a key is written as one combo, whatever the keyboard makes of it", () => {
  assert.equal(K.comboOf(press("y")), "Y");
  assert.equal(K.comboOf(press("Y", { shift: true })), "Shift+Y");
  assert.equal(K.comboOf(press("k", { ctrl: true, alt: true, shift: true })), "Ctrl+Alt+Shift+K");
  assert.equal(K.comboOf(press("k", { meta: true })), "Ctrl+K", "⌘ is Ctrl");
  assert.equal(K.comboOf(press("∫", { alt: true, code: "KeyB" })), "Alt+B", "a Mac's Alt letter: its code");
  assert.equal(K.comboOf(press("&", { code: "Digit1" })), "1", "a French keyboard's 1");
  assert.equal(K.comboOf(press("?", { shift: true })), "?", "Shift is part of the character");
  assert.equal(K.comboOf(press(" ")), "Space");
  assert.equal(K.comboOf(press("F2")), "F2");
  assert.equal(K.comboOf(press("ArrowUp", { alt: true })), "Alt+ArrowUp");
  for (const alone of ["Shift", "Control", "Alt", "Meta", "AltGraph", "Dead"]) assert.equal(K.comboOf(press(alone)), null, alone);
  // Read back as the keydown that gives it.
  for (const combo of ["Y", "Shift+Y", "Ctrl+Alt+Shift+K", "Alt+B", "1", "?", "Space", "F2", "]", "Ctrl+=", "Ctrl+Delete"]) {
    assert.equal(K.comboOf(K.eventOfCombo(combo)), combo, combo);
  }
});

test("an action given a key answers to it, and its usual keys let go", () => {
  assert.deepEqual(K.resolveKey(press("t")), ["tie", {}]);
  K.setBindings({ tie: "Y", lyrics: "F2" });
  assert.deepEqual(K.resolveKey(press("y")), ["tie", {}]);
  assert.equal(K.resolveKey(press("t")), null, "T no longer ties");
  assert.deepEqual(K.resolveKey(press("F2")), ["lyrics", {}]);
  assert.equal(K.resolveKey(press("l")), null, "nor L ...");
  assert.equal(K.resolveKey(press("l", { ctrl: true })), null, "... nor Ctrl+L");
  assert.deepEqual(K.resolveKey(press("k")), ["chord", {}], "what shared the entry keeps its key");
  assert.deepEqual(K.resolveKey(press("s")), ["slur", {}]);
  // Given back: the usual key again.
  K.setBindings({});
  assert.deepEqual(K.resolveKey(press("t")), ["tie", {}]);
  assert.equal(K.resolveKey(press("y")), null);
});

test("a key already doing something is refused, and says what it does", () => {
  assert.equal(K.conflictOf("tie", "Y"), null);
  assert.equal(K.conflictOf("tie", "T"), null, "its own usual key");
  assert.equal(K.conflictOf("tie", "S").action, "slur");
  assert.equal(K.conflictOf("tie", "S").does, "slur");
  assert.equal(K.conflictOf("tie", "G").action, "letter", "a note's letter");
  assert.match(K.conflictOf("tie", "G").does, /write a note/);
  assert.equal(K.conflictOf("tie", "Ctrl+Z").action, "undo");
  assert.equal(K.conflictOf("play", "4").action, "duration");
  assert.equal(K.conflictOf("record", "0").action, "rest", "in note input or out of it");
  assert.match(refusal(K.conflictOf("tie", "S"), "S", false), /^S already does: slur/);
  // Another key of one's own.
  K.setBindings({ slur: "Y" });
  assert.equal(K.conflictOf("tie", "Y").action, "slur");
  // An action moved away frees its usual key.
  assert.equal(K.conflictOf("tie", "S"), null, "S is free once the slur is on Y");
  // The page's and the browser's own keys.
  for (const combo of ["Escape", "Tab", "Ctrl+W", "Ctrl+T", "Ctrl+Shift+N", "Enter"]) assert.deepEqual(K.conflictOf("tie", combo), { reserved: true }, combo);
  for (const combo of ["", "Ctrl+", "Shift+Ctrl+Y", "two words", null]) assert.deepEqual(K.conflictOf("tie", combo), { reserved: true }, String(combo));
  assert.match(refusal({ reserved: true }, "Ctrl+W", true), /^⌘W cannot be taken/);
});

test("what is kept is read back clean: known actions, allowed keys, not their usual one", () => {
  assert.deepEqual(K.cleanBindings({ tie: "Y", nothing: "U", slur: "Ctrl+W", undo: "Ctrl+Z", redo: 3, play: "F2" }), { tie: "Y", play: "F2" });
  assert.deepEqual(K.cleanBindings(null), {});
  assert.deepEqual(K.cleanBindings("tie=Y"), {});
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  assert.deepEqual(keptHere(storage), {});
  store.set(KEPT, JSON.stringify({ tie: "Y", bogus: "Q" }));
  assert.deepEqual(keptHere(storage), { tie: "Y" });
  store.set(KEPT, "{not json");
  assert.deepEqual(keptHere(storage), {});
  const blocked = { getItem: () => { throw new Error("SecurityError"); } };
  assert.deepEqual(keptHere(blocked), {}, "no storage: none");
  assert.deepEqual(keptHere(undefined), {});
});

test("the sheet says where an action given a key of its own was", () => {
  const tieEntry = K.entryOfAction("tie");
  assert.equal(K.SHORTCUTS[tieEntry].keys, "T / Shift+T / S / Shift+S");
  assert.equal(K.SHORTCUTS[K.entryOfAction("undo")].keys, "Ctrl+Z / Y");
  assert.equal(K.SHORTCUTS[K.entryOfAction("keys")].keys, "?");
  for (const action of K.REBINDABLE) {
    assert.ok(K.entryOfAction(action.id) >= 0, `${action.id}'s usual key ${action.combo} is in the sheet`);
    assert.equal(K.resolveKey(K.eventOfCombo(action.combo))?.[0], action.id, `${action.combo} does ${action.id}`);
  }
  assert.equal(new Set(K.REBINDABLE.map((a) => a.id)).size, K.REBINDABLE.length, "each action once");
  assert.equal(K.entryOfAction("nothing"), -1);
});

test("parity: the server keeps what the editor writes (app/services/editor_shortcuts.sl)", () => {
  const sl = readFileSync(new URL("../../app/services/editor_shortcuts.sl", import.meta.url), "utf8");
  const action = new RegExp(/EDITOR_SHORTCUT_ACTION = "([^"]+)"/.exec(sl)[1]);
  const parts = /EDITOR_SHORTCUT_COMBO = "([^"]+)"\s*\+\s*"([^"]+)"/.exec(sl);
  const combo = new RegExp((parts[1] + parts[2]).replace(/\\\\/g, "\\"), "u");
  for (const one of K.REBINDABLE) {
    assert.match(one.id, action);
    assert.match(one.combo, combo);
  }
  for (const written of ["Ctrl+Alt+Shift+K", "F2", "]", "Space", "Alt+ArrowUp", "é", "Ctrl+="]) {
    assert.ok(K.comboAllowed(written), written);
    assert.match(written, combo, written);
  }
  for (const refused of ["Shift+Ctrl+Y", "Ctrl+", "two words", "a"]) {
    assert.ok(!K.comboAllowed(refused), refused);
    assert.doesNotMatch(refused, combo, refused);
  }
});
