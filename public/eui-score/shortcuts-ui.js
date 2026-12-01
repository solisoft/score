// The shortcuts sheet ("?") and the keys of one's own (#1030): the sheet
// written from shortcuts.js's table, each action given a key of its own
// said in its row; and, under it, the list where an action is given another
// key — press the key, refused when it already does something else — or its
// usual key back, one at a time or all at once.
//
// Kept in this browser (localStorage), and on the account when the page
// says where (`options.shortcuts.url`, the app): the account's keys are the
// ones a page opens with. Menus show the keys of one's own too.

const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);
const K = await import(`./shortcuts.js${V}`);

/** Where this browser keeps the keys of one's own. */
export const KEPT = "score:shortcuts";

/** The keys this browser kept, or {} (none kept, or no storage). */
export function keptHere(storage = globalThis.localStorage) {
  try {
    return K.cleanBindings(JSON.parse(storage?.getItem(KEPT) || "{}"));
  } catch {
    return {};
  }
}

function keepHere(map, storage = globalThis.localStorage) {
  try {
    if (Object.keys(map).length) storage?.setItem(KEPT, JSON.stringify(map));
    else storage?.removeItem(KEPT);
  } catch {
    // A private window or storage turned off: the keys hold for this page.
  }
}

/** What to say of a key refused for `id`: taken by the page or the browser, or what it already does. */
export function refusal(conflict, combo, mac = K.isMac()) {
  const keys = K.keyLabel(combo, mac);
  if (conflict.reserved) return tr("{keys} cannot be taken: the page or the browser needs it.", { keys });
  return tr("{keys} already does: {does}. Give that one another key first.", { keys, does: K.keyLabel(conflict.does, mac) });
}

/**
 * The sheet and the list, in the dialog `[data-keys]` of `root`. `options.shortcuts`:
 * `{ bindings, url }` — the account's keys and where they are kept, both left out outside the app.
 */
export function installShortcuts({ root, options = {}, mac = K.isMac() }) {
  const dialog = root.querySelector("[data-keys]");
  const sheetList = root.querySelector("[data-keys-list]");
  const list = root.querySelector("[data-keys-rebind]");
  const said = root.querySelector("[data-keys-said]");
  const resetAll = root.querySelector("[data-keys-reset-all]");
  const account = options.shortcuts ?? {};
  const fromAccount = account.bindings && typeof account.bindings === "object" ? K.cleanBindings(account.bindings) : null;
  K.setBindings(fromAccount && Object.keys(fromAccount).length ? fromAccount : keptHere());
  let waiting = null;

  const label = (text) => K.keyLabel(text, mac);

  function writeSheet() {
    if (!sheetList) return;
    const map = K.bindings();
    // An entry whose action has a key of its own says it: its usual keys no longer do it.
    const notes = new Map();
    for (const id of Object.keys(map)) {
      const at = K.entryOfAction(id);
      if (at < 0) continue;
      const action = K.REBINDABLE.find((one) => one.id === id);
      notes.set(at, [...(notes.get(at) ?? []), tr("{does}: now {keys}", { does: action.does, keys: label(map[id]) })]);
    }
    sheetList.replaceChildren(...K.SHORTCUTS.flatMap(({ keys, does }, at) => {
      const dt = Object.assign(document.createElement("dt"), { textContent: label(K.keysShown(keys)) });
      const dd = Object.assign(document.createElement("dd"), { textContent: label(does) });
      if (notes.has(at)) {
        dt.classList.add("studio-keys-changed");
        dd.append(" ", Object.assign(document.createElement("strong"), { textContent: notes.get(at).join("; ") }));
      }
      return [dt, dd];
    }));
  }

  // The menus' keys: an action's own, or its usual one as the template wrote it.
  function writeMenus() {
    for (const kbd of root.querySelectorAll(".studio-dropdown-items [data-act] > kbd")) {
      const id = kbd.parentElement.dataset.act;
      if (!K.REBINDABLE.some((one) => one.id === id)) continue;
      kbd.dataset.usual ??= kbd.textContent;
      const mine = K.bindings()[id];
      kbd.textContent = mine ? label(mine) : kbd.dataset.usual;
    }
  }

  function writeList() {
    if (!list) return;
    const map = K.bindings();
    list.replaceChildren(...K.REBINDABLE.map((action) => {
      const row = Object.assign(document.createElement("li"), { className: map[action.id] ? "studio-keys-mine" : "" });
      row.dataset.rebindRow = action.id;
      const name = Object.assign(document.createElement("span"), { textContent: label(action.does) });
      const kbd = Object.assign(document.createElement("kbd"), { textContent: label(K.comboFor(action.id)) });
      const change = Object.assign(document.createElement("button"), { type: "button", className: "tool", textContent: waiting === action.id ? tr("Press the keys…") : tr("Change") });
      change.dataset.rebind = action.id;
      change.setAttribute("aria-pressed", String(waiting === action.id));
      change.setAttribute("aria-label", tr("Change the key of: {does}", { does: action.does }));
      row.append(name, kbd, change);
      if (map[action.id]) {
        const back = Object.assign(document.createElement("button"), { type: "button", className: "tool", textContent: tr("Usual key") });
        back.dataset.rebindUsual = action.id;
        back.setAttribute("aria-label", tr("Give back its usual key, {keys}, to: {does}", { keys: label(action.combo), does: action.does }));
        row.append(back);
      }
      return row;
    }));
    if (resetAll) resetAll.disabled = !Object.keys(map).length;
  }

  function tell(text) {
    if (said) said.textContent = text;
  }

  function write() {
    writeSheet();
    writeMenus();
    writeList();
  }

  async function keep(map) {
    const kept = K.setBindings(map);
    keepHere(kept);
    write();
    if (!account.url) return true;
    try {
      const response = await fetch(account.url, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ shortcuts: kept }),
      });
      if (!response.ok) throw new Error(String(response.status));
      return true;
    } catch {
      tell(tr("Kept in this browser; your account could not be reached."));
      return false;
    }
  }

  function stopWaiting() {
    waiting = null;
    writeList();
  }

  list?.addEventListener("click", (event) => {
    const change = event.target.closest("[data-rebind]");
    const usual = event.target.closest("[data-rebind-usual]");
    if (change) {
      waiting = waiting === change.dataset.rebind ? null : change.dataset.rebind;
      tell(waiting ? tr("Press the keys for it; Esc leaves it as it is.") : "");
      writeList();
      list.querySelector(`[data-rebind="${waiting}"]`)?.focus();
    } else if (usual) {
      const map = K.bindings();
      delete map[usual.dataset.rebindUsual];
      waiting = null;
      keep(map).then((ok) => ok && tell(tr("Its usual key is back.")));
    }
  });

  resetAll?.addEventListener("click", () => {
    waiting = null;
    keep({}).then((ok) => ok && tell(tr("Every action has its usual key back.")));
  });

  // The key pressed while an action waits for one: caught before the dialog (Esc would close it) and the page.
  dialog?.addEventListener("keydown", (event) => {
    if (!waiting) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      tell(tr("Left as it was."));
      return stopWaiting();
    }
    const combo = K.comboOf(event);
    if (!combo) return;
    event.preventDefault();
    event.stopPropagation();
    const id = waiting;
    const conflict = K.conflictOf(id, combo);
    if (conflict) return tell(refusal(conflict, combo, mac));
    waiting = null;
    const map = K.bindings();
    map[id] = combo;
    keep(map).then((ok) => {
      const action = K.REBINDABLE.find((one) => one.id === id);
      if (ok) tell(tr("{does}: {keys} now.", { does: action.does, keys: label(K.comboFor(id)) }));
      list?.querySelector(`[data-rebind="${id}"]`)?.focus();
    });
  }, true);
  dialog?.addEventListener("cancel", (event) => {
    if (waiting) event.preventDefault();
  });
  dialog?.addEventListener("close", () => {
    if (waiting) stopWaiting();
  });

  write();
  return { write, keep };
}
