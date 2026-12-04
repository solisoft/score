// The studio's commands (studio.js): `act`, what each control and each key
// does; the keyboard, the buttons and the menus that call it.

// Served immutable: this module's version goes to the ones it loads.
const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);
// The tools on many notes at once (#1024): several staves, staves moved, transposing to a key…
const T = await import(`./score-tools.js${V}`);
const { installShortcuts } = await import(`./shortcuts-ui.js${V}`);
/** The drum grid, the arpeggiator, the chord track and the accompaniment (Edit menu), loaded the first time one is opened. */
const patternTools = () => import(`./pattern-tools.js${V}`);
/** Quantize, swing and humanize (Edit and Play menus), loaded the first time one is opened. */
const feelTools = () => import(`./feel-tools.js${V}`);
/** The shared library of sections (Edit ▸ Share the selected bars…, Library of sections…, #444), loaded the first time. */
const sectionLibrary = () => import(`./section-library.js${V}`);
/** Chord shapes and voicings (Insert ▸ Guitar diagrams for the chord symbols), loaded the first time. */
const voicings = () => import(`./voicings.js${V}`);

/** The keys, the buttons and the menus wired; answers act, what each of them does. */
/** The windows wide enough for the source beside the score, as the CSS has it (#420). */
const SIDE_WIDTH = "(min-width: 1200px)";

export function install(ctx) {
  const { root, options, sheet, st, mac, newDialog, toPdf, download, M, P, K, X, musicXml } = ctx;
  const {
    openParts, openSpacing, barNo, edit, barsEdit, undo, redo, staffOf, range, hear, target, need, keepOn, inputTicks, setInput,
    inputWrite, inputBack, inputTuplet, selectedBarsOrNull, selectedBars, duration, toggleDot, step, chordHead, copy,
    insertCopied, paste, openWords, draw, place, toVoice, onField, share, refuse, say, title, fileName, openChosen,
    heardMidi, exportPractice, togglePlay, stopPlay, mixCommit, saveWav, saveSound, saveImage, setLoop, record,
    intervalName, instrumentName, ranges, multiLane, pasteSpecial
  } = ctx.call;

  // ---- Actions ------------------------------------------------------------------

  // What changes or moves to a note sounds it, as the person works.
  const SOUNDING = new Set(["letter", "drum", "move", "alter", "head-up", "head-down", "next", "previous"]);
  let patterns = null;
  let sections = null;
  let feel = null;

  // View ▸ Source beside the score (#420): the LilyPond text in a column on
  // the right of a wide screen, not under the score; kept in this browser.
  const SOURCE_SIDE = "eui-score-source-side";
  function placeSource(beside) {
    root.classList.toggle("studio-source-side", beside);
    const label = root.querySelector("[data-source-side-label]");
    if (label) label.firstChild.textContent = `${beside ? tr("Source under the score") : tr("Source beside the score")} `;
  }
  try {
    placeSource(localStorage.getItem(SOURCE_SIDE) === "1");
  } catch (error) {}

  function act(name, data = {}) {
    const done = doAct(name, data);
    if (SOUNDING.has(name)) Promise.resolve(done).then(hear);
    return done;
  }

  function doAct(name, data = {}) {
    switch (name) {
      case "new": return newDialog.showModal();
      case "audio-settings": return ctx.call.askAudioSettings();
      case "audio-tab": return ctx.call.askTabAudio();
      case "properties": return root.querySelector("[data-properties]")?.showModal();
      case "midi-view": {
        if (!st.score) return say(tr("The MIDI view needs the score tools: this piece is edited in its text."), true);
        st.mode = st.mode === "midi" ? "score" : "midi";
        const label = root.querySelector("[data-midi-label]");
        if (label) label.firstChild.textContent = `${st.mode === "midi" ? tr("Score view") : tr("MIDI view")} `;
        root.querySelector("[data-midi-button]")?.setAttribute("aria-pressed", String(st.mode === "midi"));
        const hwLabel = root.querySelector("[data-highway-label]");
        if (hwLabel) hwLabel.firstChild.textContent = `${tr("Guitar Hero view")} `;
        root.querySelector("[data-highway-button]")?.setAttribute("aria-pressed", "false");
        say(st.mode === "midi" ? tr("MIDI view: drag across bars and tracks to select a section.") : tr("Score view."));
        return draw();
      }
      case "highway-view": {
        if (!st.score) return say(tr("The Guitar Hero view needs the score tools: this piece is edited in its text."), true);
        const entering = st.mode !== "highway";
        st.mode = entering ? "highway" : "score";
        const midiLabel = root.querySelector("[data-midi-label]");
        if (midiLabel) midiLabel.firstChild.textContent = `${tr("MIDI view")} `;
        root.querySelector("[data-midi-button]")?.setAttribute("aria-pressed", "false");
        const hwLabel = root.querySelector("[data-highway-label]");
        if (hwLabel) hwLabel.firstChild.textContent = `${entering ? tr("Score view") : tr("Guitar Hero view")} `;
        root.querySelector("[data-highway-button]")?.setAttribute("aria-pressed", String(entering));
        say(entering ? tr("Guitar Hero view: press Space to play, 1–5 or A–G to play along.") : tr("Score view."));
        if (entering) return ctx.call.ensureHighway().then(() => draw());
        return draw();
      }
      case "roll-layout":
        st.rollLayout = data.layout === "keys" ? "keys" : "tracks";
        st.rollOnly = null;
        // A section on some tracks covers them all on one keyboard: the selection follows what is shown.
        if (st.rollLayout === "keys" && st.sel?.lanes) st.sel = null;
        return draw();
      case "insert-copied": return insertCopied();
      case "sign-nudge": return ctx.call.signNudge(Number(data.dx) || 0, Number(data.dy) || 0);
      case "sign-reset": return ctx.call.signReset();
      case "record": return record();
      case "midi-learn": return ctx.sync.open();
      case "set-loop": return setLoop(selectedBarsOrNull());
      case "clear-loop": return setLoop(null);
      case "source-side": {
        const beside = !root.classList.contains("studio-source-side");
        placeSource(beside);
        try {
          localStorage.setItem(SOURCE_SIDE, beside ? "1" : "0");
        } catch (error) {}
        const wide = matchMedia(SIDE_WIDTH).matches;
        return say(beside ? (wide ? tr("The source beside the score: View ▸ Source under the score puts it back.") : tr("The source goes beside the score on a wider window; here it stays under it.")) : tr("The source under the score."));
      }
      case "written": {
        if (!st.score) return say(tr("Written pitch needs the score tools: this piece is edited in its text."), true);
        st.written = !st.written;
        root.querySelector("[data-written-label]").firstChild.textContent = `${st.written ? tr("Concert pitch") : tr("Written pitch")} `;
        const moved = M.writtenApart(st.score);
        say(st.written ? (moved ? tr("Written pitch: transposing instruments as their players read them, and the notes written in as they read them.") : tr("Written pitch: no instrument here is written apart from how it sounds.")) : tr("Concert pitch: as it sounds, and as it is written into."));
        return draw();
      }
      case "parts": return openParts();
      case "page-spacing": return openSpacing();
      case "review": return ctx.call.toggleReview();
      case "instrument-change": return ctx.call.openInstrumentChange();
      case "instrument-change-apply": return ctx.call.applyInstrumentChange();
      case "comment": {
        if (!options.onComment) return say(tr("Comments are for scores saved in the app: open this one there to comment."), true);
        return options.onComment(place());
      }
      // Edit ▸ Share the selected bars…, Library of sections…: section-library.js's dialogs (#444).
      case "share-section": case "section-library":
        sections ??= sectionLibrary().then((T) => T.install({
          root, st, P, options, toMidi: ctx.toMidi, say, selectedBarsOrNull, barNo, putSection: ctx.call.putSection,
          barsEdit: ctx.call.barsEdit, parse: ctx.score_json,
        }));
        return sections.then((tools) => tools.open(name));
      // Edit ▸ Drum grid…, Arpeggiate…, Chord track…, Accompaniment…: pattern-tools.js's dialogs.
      case "drum-grid": case "arpeggiate": case "chord-track": case "accompaniment":
        patterns ??= patternTools().then((T) => T.install({ root, st, M, P, edit, undo, say, setLoop, togglePlay, stopPlay, range, selectedBarsOrNull, barNo }));
        return patterns.then((tools) => tools.open(name));
      // Edit ▸ Quantize…, Play ▸ Swing and humanize…: feel-tools.js's dialogs.
      case "quantize": case "swing":
        feel ??= feelTools().then((T) => T.install({ root, st, M, edit, say, range, ranges, barNo }));
        return feel.then((tools) => tools.open(name));
      case "break": {
        let bar;
        try {
          bar = selectedBars()[1];
        } catch (error) {
          return say(tr("Select a bar first: the line or the page ends after it."), true);
        }
        const kind = (st.score?.breaks ?? {})[bar] === data.kind ? null : data.kind;
        if (edit((score) => M.setBreak(score, bar, kind))) {
          const n = barNo(bar);
          // A line or a page (the Layout menu's two).
          if (!kind) say(tr("Bar {n}: the line goes on.", { n }));
          else say(kind === "page" ? tr("A new page after bar {n}: the PDF is laid out so.", { n }) : tr("A new line after bar {n}: the PDF is laid out so.", { n }));
        }
        return;
      }
      case "undo": return undo();
      case "redo": return redo();
      case "play": return togglePlay();
      case "stop": return stopPlay();
      case "mute": case "solo": {
        // The mixer's own: kept in the score.
        const lane = Number(data.lane);
        return mixCommit(lane, { [name]: !X.trackOf(X.mixOf(st.score), lane)[name] });
      }
      case "mixer": return st.mixer.toggle();
      case "audio-tracks": return st.audio.toggle();
      case "mic-record": return st.audio.record();
      case "tuner": return st.audio.tuner();
      case "practice": return st.audio.practice();
      case "find": return openFind();
      case "welcome": return ctx.call.showWelcome(root.querySelector("[data-welcome]")?.hidden);
      case "keys": {
        const sheetOfKeys = root.querySelector("[data-keys]");
        if (sheetOfKeys.open) sheetOfKeys.close();
        else sheetOfKeys.showModal();
        return;
      }
      case "zoom-in": st.zoom = Math.min(2, Math.round((st.zoom + 0.1) * 10) / 10); return draw();
      case "tools": {
        const open = root.classList.toggle("studio-tools-open");
        root.querySelector('[data-act="tools"]').setAttribute("aria-expanded", String(open));
        return;
      }
      case "zoom-out": st.zoom = Math.max(0.5, Math.round((st.zoom - 0.1) * 10) / 10); return draw();
      case "save-ly": return download(st.text, `${fileName()}.ly`, "text/x-lilypond");
      case "save-musicxml": {
        // Written from the editor's own score: a text it cannot read has none.
        if (!st.score) return say(tr("MusicXML is written from the score the editor reads; this text holds what it does not edit."), true);
        return musicXml()
          .then((X) => download(X.toMusicXML(st.score), `${fileName()}.musicxml`, "application/vnd.recordare.musicxml+xml"))
          .catch((error) => say(error.message ?? String(error), true));
      }
      case "save-mxl": {
        // The same MusicXML, compressed (#1030): what MuseScore, Finale, Sibelius and Dorico save by default.
        if (!st.score) return say(tr("MusicXML is written from the score the editor reads; this text holds what it does not edit."), true);
        return musicXml()
          .then(async (X) => download(await X.zipMxl(X.toMusicXML(st.score)), `${fileName()}.mxl`, "application/vnd.recordare.musicxml"))
          .catch((error) => say(error.message ?? String(error), true));
      }
      case "save-pdf": return toPdf(st.text, title()).then((pdf) => download(pdf, `${fileName()}.pdf`, "application/pdf")).catch((e) => refuse(e));
      // In the app, the owner goes to the score's sharing page, and someone it
      // is shared with copies its address in the app, which opens for those it
      // is shared with; elsewhere, a link that holds the score.
      case "share": return options.shareUrl ? location.assign(options.shareUrl) : share();
      case "transpose": {
        // To a key, or in the key by degrees (#1024); else by the interval chosen.
        const mode = root.querySelector("[data-transpose-mode]")?.value ?? "interval";
        if (mode !== "interval") return transposeTo(mode, data.scope === "score");
        const it = M.INTERVALS[Number(root.querySelector("[data-transpose-interval]").value)];
        const way = Number(root.querySelector("[data-transpose-way]").value);
        const by = { steps: way * it.steps, semitones: way * it.semitones };
        // "up a major second", "down an octave": the interval in the page's language.
        const an = /^[ao]/.test(it.name);
        const interval = intervalName(it.name);
        const words = way > 0
          ? (an ? tr("up an {interval}", { interval }) : tr("up a {interval}", { interval }))
          : (an ? tr("down an {interval}", { interval }) : tr("down a {interval}", { interval }));
        if (data.scope === "score") {
          if (edit((score) => M.transpose(score, by))) say(tr("The score, {words}.", { words }));
          return;
        }
        if (multiLane()) {
          const staves = new Set(ranges().map((each) => M.upperOf(st.score, each.s))).size;
          if (edit((score) => T.transposeRanges(score, ranges(), by))) say(tr("The selected bars of {n} staves, {words}.", { n: staves, words }));
          return;
        }
        const r = range();
        if (!r) return say(tr("Select the notes to transpose, or transpose the score"), true);
        if (edit((score) => M.transpose(score, { ...by, s: r.s, a: r.a, b: r.b }))) say(tr("{n} selected, {words}.", { n: r.b - r.a + 1, words }));
        return;
      }
      case "save-midi": return heardMidi(st.score, undefined, { mix: X.mixOf(st.score), practice: exportPractice(), sound: true }).then((m) => download(m, `${fileName()}.mid`, "audio/midi")).catch((e) => refuse(e));
      case "save-wav": return saveWav();
      case "save-mp3": return saveSound("mp3");
      case "save-stems": return saveSound("stems");
      case "save-svg": case "save-png": return saveImage(name === "save-png");
      case "mode-select": return setInput(false);
      case "mode-input": return setInput(true);
      case "duration": return duration(Number(data.base), st.input.on ? st.input.dots : 0);
      case "dot": return toggleDot();
      case "letter": {
        // Ticked, Add to the chord adds to the note just written, else to the
        // note the cursor is on; on a rest or past the music, the letter
        // writes the chord's first note (#422, #702).
        const ticked = root.querySelector("[data-chord-mode]")?.checked && (!st.input.on || Boolean(st.input.last) || noteAtCursor());
        const add = data.add || ticked;
        if (st.input.on) return inputWrite(Number(data.step), add);
        return edit((score) => {
          const t = need();
          if (t.grace != null) return M.graceLetter(score, t.s, t.i, t.grace, Number(data.step));
          M.letter(score, t.s, t.i, Number(data.step), add, t.head);
        }, { pitched: true });
      }
      case "drum": {
        const add = data.add || root.querySelector("[data-chord-mode]")?.checked;
        if (st.input.on) return inputWrite(data.name, add);
        return edit((score) => {
          const t = need();
          M.drumHit(score, t.s, t.i, data.name, add);
        });
      }
      case "rest":
        if (st.input.on) return inputWrite(null);
        if (multiLane()) return edit((score) => T.clearRanges(score, ranges()));
        // A grace note selected alone: Delete takes it away, the one before it (or the note) selected (#1129).
        if (target()?.grace != null) return edit((score) => {
          const t = target();
          M.removeGrace(score, t.s, t.i, t.grace);
          const left = score.staves[t.s].events[t.i].graces.length;
          st.sel = { ...st.sel, grace: left ? Math.max(0, t.grace - 1) : null };
        });
        return edit((score) => {
          const r = range() ?? (() => { throw new Error(tr("Select a note first")); })();
          for (let i = r.b; i >= r.a; i--) M.remove(score, r.s, i, r.a === r.b ? st.sel.head : -1);
        });
      case "move": return edit((score) => {
        if (!st.input.on && multiLane()) return T.moveRanges(score, ranges(), data.how, Number(data.by));
        const r = range();
        if (st.input.on || !r || r.a === r.b) {
          const t = need();
          if (t.grace != null) return M.moveGrace(score, t.s, t.i, data.how, Number(data.by), t.grace);
          M.move(score, t.s, t.i, data.how, Number(data.by), t.head);
          return;
        }
        // A note tied from one already moved has moved with it.
        for (let i = r.a; i <= r.b; i++) {
          if (!r.staff.events[i].rest && !(i > r.a && r.staff.events[i - 1].tie)) M.move(score, r.s, i, data.how, Number(data.by));
        }
      });
      case "alter": return edit((score) => {
        const t = need();
        if (t.grace != null) return M.setGraceAlter(score, t.s, t.i, t.grace, Number(data.alter));
        M.setAlter(score, t.s, t.i, Number(data.alter), t.head);
      }, { pitched: true });
      case "tuplet":
        if (st.input.on) return inputTuplet(Number(data.n));
        return edit((score) => {
          const t = need();
          M.makeTuplet(score, t.s, t.i, Number(data.n));
        });
      case "untuplet": return edit((score) => {
        const t = need();
        const i = M.removeTuplet(score, t.s, t.i);
        keepOn(t.s, M.starts(score.staves[t.s])[i]);
      });
      case "tie":
        if (st.input.on && st.input.last) {
          // In note input, T writes the same note again, tied.
          return edit((score) => {
            const { staff: s, t } = st.input.last;
            const i = M.eventAt(score.staves[s], t);
            const ev = score.staves[s].events[i];
            M.write(score, s, st.input.t, inputTicks(), { rest: false, pitches: ev.pitches.map((p) => ({ ...p })) });
            M.toggleTie(score, s, M.eventAt(score.staves[s], t));
            st.input.last = { staff: s, t: st.input.t };
            st.input.t += inputTicks();
            M.ensureLength(score, st.input.t + 1);
          });
        }
        return edit((score) => {
          const t = need();
          // A grace note's tie goes into its note (#1102, #1129).
          if (t.grace != null) return M.toggleGraceTie(score, t.s, t.i, t.grace);
          M.toggleTie(score, t.s, t.i);
        });
      case "slur": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes to slur: click the first, Shift+click the last")); })();
        M.toggleSlur(score, r.s, r.a, r.b);
      });
      // A slur over or under the notes (#467): drawn so, or turned to that side.
      case "slur-up":
      case "slur-down": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes to slur: click the first, Shift+click the last")); })();
        M.setSlurSide(score, r.s, r.a, r.b, name === "slur-up" ? 1 : -1);
      });
      case "phrase": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes of the phrase: click the first, Shift+click the last")); })();
        M.togglePhrase(score, r.s, r.a, r.b);
      });
      // An ottava line over the selection (again: taken away), or ended at its first note.
      case "ottava": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes the line goes over")); })();
        M.setOttava(score, r.s, r.a, r.b, Number(data.value));
      });
      case "ottava-end": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the note the line ends before")); })();
        M.endOttava(score, r.s, r.a);
      });
      // Stems up, down or as the voice wants over the selection; X flips them: up, down, back.
      case "stem": case "stem-flip": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes whose stems to turn")); })();
        const now = M.stemAt(score, r.s, r.a);
        const dir = name === "stem" ? Number(data.dir) : now > 0 ? -1 : now < 0 ? 0 : 1;
        M.setStem(score, r.s, r.a, r.b, dir);
        say([tr("Stems down"), tr("Stems as the voice wants"), tr("Stems up")][dir + 1]);
      });
      // Shift+T: the selected tie turned, under ↔ over (#1128); T ties and unties.
      case "tie-turn": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the tied note whose tie to turn")); })();
        const ev = score.staves[r.s].events[r.a];
        if (!ev?.tie) throw new Error(tr("Select the tied note whose tie to turn"));
        const dir = M.tieAt(score, r.s, r.a) === -1 ? 1 : -1;
        M.setTie(score, r.s, r.a, r.b, dir);
        say(dir < 0 ? tr("Ties under") : tr("Ties over"));
      });
      // Ties over, under or as the voice wants from the selection; Shift+X turns them: over, under, back (#1128).
      case "tie-side": case "tie-flip": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the tied notes whose ties to turn")); })();
        const now = M.tieAt(score, r.s, r.a);
        const dir = name === "tie-side" ? Number(data.dir) : now > 0 ? -1 : now < 0 ? 0 : 1;
        M.setTie(score, r.s, r.a, r.b, dir);
        say([tr("Ties under"), tr("Ties as the voice wants"), tr("Ties over")][dir + 1]);
      });
      // A beam written by hand over the selection (again: none), or broken before the selected note.
      case "beam": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes to beam: click the first, Shift+click the last")); })();
        M.toggleBeam(score, r.s, r.a, r.b);
      });
      case "beam-break": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the note the beam breaks before")); })();
        M.breakBeam(score, r.s, r.a);
      });
      // The selected notes spelled the other way: C♯ and D♭.
      case "enharmonic": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes to spell the other way")); })();
        M.enharmonic(score, r.s, r.a, r.b, r.a === r.b ? st.sel.head : -1);
      });
      // The selected notes drawn on the staff above or below (\\change Staff), again to bring them back.
      case "cross": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes to draw on the other staff")); })();
        M.setCross(score, r.s, r.a, r.b, Number(data.dir));
      });
      // A finger (1–5) or a string (1–6) on the selected notes — on the selected note of a chord.
      case "finger": case "string-number": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select a note first")); })();
        const head = r.a === r.b ? st.sel.head : -1;
        const circled = name === "string-number";
        // On a grace note selected alone, its finger (#1129).
        if (!circled && target()?.grace != null) return M.setGraceFingering(score, r.s, r.a, data.n, target().grace);
        for (let i = r.a; i <= r.b; i++) if (!r.staff.events[i].rest) M.setFingering(score, r.s, i, data.n, { head, circled });
      });
      case "finger-remove": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select a note first")); })();
        for (let i = r.a; i <= r.b; i++) M.removeFingerings(score, r.s, i);
      });
      case "hairpin": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes the hairpin spans")); })();
        M.setHairpin(score, r.s, r.a, r.b, data.kind);
      });
      case "art": return edit((score) => {
        if (multiLane()) return T.toggleArticulationRanges(score, ranges(), data.name);
        const r = range() ?? (() => { throw new Error(tr("Select a note first")); })();
        for (let i = r.a; i <= r.b; i++) if (!r.staff.events[i].rest || M.FERMATAS.includes(data.name)) M.toggleArticulation(score, r.s, i, data.name);
      });
      case "breath": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select a note first")); })();
        M.toggleBreath(score, r.s, r.b, data.kind);
      });
      case "reminder": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select a note first")); })();
        const head = r.a === r.b ? st.sel.head : -1;
        for (let i = r.a; i <= r.b; i++) if (!r.staff.events[i].rest) M.toggleReminder(score, r.s, i, data.kind, head);
      });
      case "grace": return edit((score) => {
        const t = need();
        M.setGrace(score, t.s, t.i, data.kind);
      });
      case "grace-add": return edit((score) => {
        const t = need();
        // After the grace note selected, and that one selected (#1129); else after the last.
        if (t.grace != null) st.sel = { ...st.sel, grace: M.addGraceAfter(score, t.s, t.i, t.grace) };
        else M.addGrace(score, t.s, t.i);
      });
      case "grace-move": return edit((score) => {
        const t = need();
        M.moveGrace(score, t.s, t.i, "step", Number(data.by), t.grace);
      });
      case "grace-remove": return edit((score) => {
        const t = need();
        M.removeGraces(score, t.s, t.i);
      });
      case "arpeggio": return edit((score) => {
        const t = need();
        // The wavy line, or drawn another way (#1039): a bracket, a parenthesis, an arrow up or down.
        M.toggleArpeggio(score, t.s, t.i, data.style || null);
      });
      case "gliss": return edit((score) => {
        const t = need();
        M.toggleGlissando(score, t.s, t.i);
      });
      case "tremolo": return edit((score) => {
        const t = need();
        M.setTremolo(score, t.s, t.i, Number(data.value));
      });
      // A tremolo between the selected note and the next (#1039).
      case "tremolo-pair": return edit((score) => {
        const t = need();
        M.setTremoloPair(score, t.s, t.i, Number(data.value));
      });
      case "dynamic": return edit((score) => {
        if (!st.input.on && multiLane()) return T.dynamicOnRanges(score, ranges(), data.name);
        const t = need();
        M.setDynamic(score, t.s, t.i, data.name);
      });
      case "lyrics": return openWords("lyric");
      case "chord": return openWords("chord");
      // Figures on the figured bass under the staff, beat by beat; a guitar chord diagram over a note.
      case "figures": return openWords("figure");
      case "fret": return openWords("fret");
      // A diagram over the first note of each chord symbol, on the selected staff, in the selected bars or all.
      case "fret-all": return voicings().then((Voicings) => {
        const bars = selectedBarsOrNull();
        let count = 0;
        if (edit((score) => (count = Voicings.diagramsFromSymbols(score, staffOf(), bars ? { a: bars[0], b: bars[1] } : {})))) {
          say(count === 1
            ? tr("1 guitar diagram put, each in its chord's shape. Double-click one to change it.")
            : tr("{n} guitar diagrams put, each in its chord's shape. Double-click one to change it.", { n: count }));
        }
      });
      case "text": return openWords("text");
      case "expression": return openWords("expression");
      case "mark": return edit((score) => {
        const [b] = selectedBars();
        M.setMark(score, b, data.mark);
        const on = M.changeAt(score, b)?.mark === data.mark;
        const n = barNo(b);
        say(!on ? tr("Bar {n}: mark taken away", { n }) : { letter: tr("Bar {n}: a rehearsal letter", { n }), segno: tr("Bar {n}: a segno", { n }), coda: tr("Bar {n}: a coda", { n }) }[data.mark]);
      });
      case "jump": return edit((score) => {
        const [, b] = selectedBars();
        const jump = root.querySelector("[data-jump]").value;
        M.setJump(score, b, jump);
        // The jump's own words (D.S. al Coda…) are the score's, as written in it.
        const words = { jump: M.JUMPS[jump], n: barNo(b) };
        say(M.changeAt(score, b)?.jump === jump ? tr("{jump} at the end of bar {n} — Play takes it", words) : tr("Bar {n}: {jump} taken away", words));
      });
      case "pedal": return edit((score) => {
        const t = need();
        // The sustain pedal, or the sostenuto and the soft pedal (#1039).
        if (data.pedal) M.setOtherPedal(score, t.s, t.i, data.pedal, data.how);
        else M.setPedal(score, t.s, t.i, data.how);
      });
      // Edit ▸ Swap voices 1 and 2: crossed voices put back, high notes in voice 1 (#417).
      case "swap-voices": return edit((score) => {
        const [a, b] = selectedBars();
        M.swapVoices(score, staffOf(), a, b);
        say(a === b ? tr("Voices 1 and 2 swapped in bar {n}", { n: barNo(a) }) : tr("Voices 1 and 2 swapped in bars {a}–{b}", { a: barNo(a), b: barNo(b) }));
      });
      // Format ▸ Two desks on one staff (#1021): a staff and the one below it condensed as the two parts
      // of a \\partCombine, split again; how the two are set over the selection; a passage divided.
      case "condense": return edit((score) => {
        // What the staff prints over a part alone and both as one, in the editor's language: part of the score's text.
        const lane = M.condenseStaves(score, staffOf(), { one: tr("1."), two: tr("2."), both: tr("a2") });
        say(tr("Two staves on one: {name}, marked 1. or 2. where a part plays alone and a2 where both play as one; Format ▸ Split into two staves puts them back.", { name: score.staves[lane].name || tr("Staff {n}", { n: M.staffNumber(score, lane) + 1 }) }));
      });
      case "split-staves": return edit((score) => {
        M.splitStaves(score, staffOf());
        say(tr("One staff for each part again"));
      });
      case "combine-mode": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the notes of the passage: click the first, Shift+click the last")); })();
        M.setCombineMode(score, r.s, r.a, r.b, data.mode);
        say({
          automatic: tr("The two parts set as their notes ask over the selection"),
          apart: tr("The two parts set apart, in two voices, over the selection"),
          unisono: tr("The two parts as one over the selection, marked a2"),
          soloI: tr("Part I alone over the selection, marked Solo"),
          soloII: tr("Part II alone over the selection, marked Solo II"),
        }[data.mode] ?? "");
      });
      case "divisi": return edit((score) => {
        const [a, b] = selectedBars();
        M.divisi(score, staffOf(), a, b, { div: tr("div."), unis: tr("unis.") });
        say(a === b ? tr("Bar {n} divided: the lower notes are voice 2's", { n: barNo(a) }) : tr("Bars {a}–{b} divided: the lower notes are voice 2's", { a: barNo(a), b: barNo(b) }));
      });
      case "repeat": return edit((score) => {
        const [a, b] = selectedBars();
        M.toggleRepeat(score, a, b);
        const bars = { a: barNo(a), b: barNo(b) };
        say((score.repeats ?? []).some((r) => r.from === a && r.to === b) ? tr("Bars {a}–{b} repeated", bars) : tr("Bars {a}–{b}: repeat taken away", bars));
      });
      case "ending": return edit((score) => {
        const [a, b] = selectedBars();
        const ending = M.endingFromBars(score, a, b);
        const r = score.repeats.find((x) => x.to < a && M.repeatEnd(x) >= b);
        const at = (k) => barNo(r.to + 1) + r.endings.slice(0, k).reduce((x, y) => x + y, 0);
        const bars = (k) => (r.endings[k] > 1 ? tr("bars {a}–{b}", { a: at(k), b: at(k) + r.endings[k] - 1 }) : tr("bar {n}", { n: at(k) }));
        say(ending === 1
          ? tr("Ending 1: {first} · ending 2: {second} — drag the 2. handle to change it", { first: bars(0), second: bars(1) })
          : tr("Ending {n}: {bars}", { n: ending + 1, bars: bars(ending) }));
      });
      case "endings": return edit((score) => {
        const [a, b] = selectedBars();
        M.addEndings(score, a, b);
      });
      case "unrepeat": return edit((score) => M.removeRepeat(score, selectedBars()[0]));
      case "add-bar": return barsEdit((score) => {
        const at = M.barsOf(score);
        M.addBars(score, 1);
        return { at, removed: 0, added: 1 };
      });
      case "remove-bar": return barsEdit((score) => {
        const at = M.barsOf(score) - 1;
        M.removeLastBar(score);
        return { at, removed: 1, added: 0 };
      });
      case "insert-bar": return barsEdit((score) => {
        // Before the selected bars, or the cursor's; at the end with nothing selected.
        const at = st.sel || st.input.on ? selectedBars()[0] : M.barsOf(score);
        M.insertBars(score, at, 1);
        if (st.input.on) st.input.t = M.barStart(score, at);
        else if (st.sel) st.sel = { staff: st.sel.staff, t0: M.barStart(score, at), t1: M.barStart(score, at), head: -1 };
        say(tr("A bar put in as bar {n}", { n: barNo(at) }));
        return { at, removed: 0, added: 1 };
      });
      case "delete-bars": return barsEdit((score) => {
        const [a, b] = selectedBars();
        M.deleteBars(score, a, b);
        st.sel = null;
        if (st.input.on) st.input = { ...st.input, t: Math.min(st.input.t, M.barStart(score, Math.min(a, M.barsOf(score) - 1))), last: null };
        say(a === b ? tr("Bar {n} taken away", { n: barNo(a) }) : tr("Bars {a}–{b} taken away", { a: barNo(a), b: barNo(b) }));
        return { at: Math.min(a, b), removed: Math.abs(b - a) + 1, added: 0 };
      });
      // A line of chord names over the selected staff: K on its notes then types the chords, beat by beat.
      case "chord-line": return edit((score) => {
        const s = staffOf();
        M.addChordStaff(score, s);
        st.sel = { staff: s + 1, t0: 0, t1: 0, head: -1 };
        say(tr("A line of chord names: select a note of the staff under it and press K, then Space for the next beat."));
      });
      // A figured bass under the selected staff: Figures on its notes then types them, beat by beat.
      case "figure-line": return edit((score) => {
        const s = staffOf();
        M.addFigureStaff(score, s);
        say(tr("A figured bass: select a note of the staff over it, Insert › Figures, then Space for the next beat."));
      });
      // A finger (1–5) on the selected note's last grace note; again to take it away.
      case "grace-finger": return edit((score) => {
        const r = range() ?? (() => { throw new Error(tr("Select the note after the grace note")); })();
        M.setGraceFingering(score, r.s, r.a, data.n, target()?.grace ?? null);
      });
      case "add-staff": return edit((score) => {
        const [k, clef] = root.querySelector('[data-field="new-staff"]').value.split("|");
        const it = M.INSTRUMENTS[Number(k)] ?? M.INSTRUMENTS[0];
        const kit = it.drums ? { drums: true } : {};
        M.addStaff(score, { instrument: it.sound, name: it.name, short: it.short, clef: clef || it.clef || "treble", ...kit });
        const lane = score.staves.length - 1;
        st.sel = { staff: lane, t0: 0, t1: 0, head: -1 };
        // In note input, the writing goes on in the new staff, from its start (#429).
        if (st.input.on) Object.assign(st.input, { staff: lane, t: 0, last: null });
        const added = { name: instrumentName(it.name).toLowerCase() };
        say(st.input.on
          ? tr("A {name} staff added, under the others: note input goes on in it. Bars & staves › − This staff takes it away.", added)
          : tr("A {name} staff added, under the others. Bars & staves › − This staff takes it away.", added));
      });
      case "voice": return toVoice(Number(data.voice));
      case "voice-remove": return edit((score) => {
        const s = staffOf();
        const upper = M.upperOf(score, s);
        const had = M.voiceLanes(score, s).length;
        // The voice the cursor is in, or the staff's last.
        const voice = M.isLower(score, s) ? M.voiceOf(score, s) : had;
        M.removeVoice(score, s, voice);
        const has = M.voiceLanes(score, upper).length;
        // A lane of the staff that went: its first voice; the lanes after the staff move up.
        const moved = (lane) => (lane >= upper + had ? lane - (had - has) : lane >= upper + has ? upper : lane);
        if (st.sel) st.sel = { ...st.sel, staff: moved(st.sel.staff), head: -1 };
        st.input.staff = moved(st.input.staff);
        say(tr("Voice {n} taken away", { n: voice }));
      });
      // The selected staff (with its voices, its chord names, a piano's other staff) moved up or down one (#1024).
      case "move-staff": {
        const by = Number(data.by);
        const done = edit((score) => {
          const unit = T.unitOf(score, staffOf());
          const moved = T.moveStaff(score, unit, unit + by);
          // The selection and the cursor stay on what they were on.
          if (st.sel) st.sel = { staff: moved[st.sel.staff], t0: st.sel.t0, t1: st.sel.t1, head: st.sel.head, ...(st.sel.bars ? { bars: st.sel.bars } : {}) };
          st.input.staff = moved[st.input.staff] ?? st.input.staff;
          if (st.input.last) st.input.last = { ...st.input.last, staff: moved[st.input.last.staff] ?? st.input.last.staff };
        });
        if (done) say(by < 0 ? tr("The staff moved up: Alt+Shift+↑ again moves it higher.") : tr("The staff moved down: Alt+Shift+↓ again moves it lower."));
        return;
      }
      // Edit ▸ Double / Halve the durations (#1024): the selection, on every staff it covers.
      case "durations": {
        const factor = Number(data.factor);
        const chosen = ranges();
        if (!chosen.length) return say(tr("Select the notes whose durations to change"), true);
        const done = edit((score) => {
          T.scaleDurations(score, chosen, factor);
          // Selected notes, not bars: the selection still ends on the last of them.
          if (!st.sel.bars) {
            const t0 = Math.min(st.sel.t0, st.sel.t1);
            st.sel = { ...st.sel, t0, t1: t0 + (Math.max(st.sel.t0, st.sel.t1) - t0) * factor };
          }
        });
        if (done) say(factor > 1 ? tr("Durations doubled: what followed them is written over.") : tr("Durations halved: rests fill the time they left."));
        return;
      }
      // Edit ▸ Retrograde, Inversion (#1024): the selection backwards, or mirrored around its first note.
      case "retrograde": case "invert": {
        const chosen = ranges();
        if (!chosen.length) return say(tr("Select the notes to rewrite"), true);
        const done = edit((score) => (name === "retrograde" ? T.retrograde(score, chosen) : T.invert(score, chosen)));
        if (done) say(name === "retrograde" ? tr("The selection backwards: its ties, slurs and hairpins turned round, its words in their order.") : tr("The selection mirrored around its first note, in its key."));
        return;
      }
      // Edit ▸ Explode, Implode (#1024): chords spread over the staves under them, or staves (voices) merged into chords.
      case "explode": {
        const chosen = ranges();
        if (!chosen.length) return say(tr("Select the chords to explode: on their staff, and the staves under it with Shift+click"), true);
        if (edit((score) => T.explode(score, chosen))) {
          say(multiLane() ? tr("The chords spread over the staves selected, the top note on the top staff.") : tr("The chords spread over the staves under them, the top note on its own staff."));
        }
        return;
      }
      case "implode": {
        let chosen = ranges();
        if (!chosen.length) return say(tr("Select the staves to merge: Shift+click across them, or select bars of a staff with several voices"), true);
        // One staff: its voices, over the selected bars.
        const voices = !multiLane() && M.voiceLanes(st.score, chosen[0].s).length > 1;
        if (voices) chosen = T.barRanges(st.score, M.voiceLanes(st.score, chosen[0].s), ...selectedBars());
        if (edit((score) => T.implode(score, chosen))) say(voices ? tr("The voices merged as chords into voice 1, where their rhythm is the same.") : tr("The staves merged as chords into the first, where their rhythm is the same; the others are left as they were."));
        return;
      }
      case "remove-staff": return edit((score) => {
        M.removeStaff(score, staffOf());
        st.sel = null;
        st.input.staff = 0;
      });
      case "copy": return copy(false);
      case "cut": return copy(true);
      case "paste": return paste();
      // Edit ▸ Paste special… (#1024): its dialog, then the kind chosen in it.
      case "paste-special": {
        const dialog = root.querySelector("[data-paste-special]");
        if (!data.filter) return dialog?.showModal();
        dialog?.close();
        return pasteSpecial(data.filter);
      }
      case "next": case "previous": return step(name === "next" ? 1 : -1, data.extend);
      case "head-up": case "head-down": return chordHead(name === "head-up" ? 1 : -1);
    }
  }

  /**
   * Transpose ▸ To a key, or In the key by degrees (#1024): the score, its
   * keys and chord symbols with it, or the selection (on every staff it
   * covers) alone. One edit, said.
   */
  function transposeTo(mode, whole) {
    const value = (selector) => Number(root.querySelector(selector)?.value ?? 0);
    const way = value("[data-transpose-way]");
    const chosen = whole ? null : ranges();
    if (!whole && !chosen.length) return say(tr("Select the notes to transpose, or transpose the score"), true);
    const what = whole ? tr("The score") : tr("The selection");
    if (mode === "key") {
      const to = value("[data-transpose-key]");
      const keyName = (fifths) => root.querySelector(`[data-transpose-key] option[value="${fifths}"]`)?.textContent.trim() ?? String(fifths);
      const from = whole ? st.score.key : M.keyOf(st.score, chosen[0].s, M.starts(chosen[0].staff)[chosen[0].a]);
      if (edit((score) => T.transposeToKey(score, to, { way, octave: value("[data-transpose-octave]"), ranges: chosen }))) {
        say(tr("{what}, from {from} to {to}.", { what, from: keyName(from), to: keyName(to) }));
      }
      return;
    }
    const degrees = value("[data-transpose-degrees]") * (way < 0 ? -1 : 1);
    const degree = root.querySelector("[data-transpose-degrees]")?.selectedOptions[0]?.textContent.trim().toLowerCase() ?? "";
    if (edit((score) => T.transposeDiatonic(score, degrees, { ranges: chosen }))) {
      say(degrees > 0 ? tr("{what}, in its key: {degree} up.", { what, degree }) : tr("{what}, in its key: {degree} down.", { what, degree }));
    }
  }

  // ---- Keyboard -------------------------------------------------------------------

  root.addEventListener("keydown", (event) => {
    // In a field, or in the shortcuts sheet (whose Esc closes it): not the score's keys.
    const field = event.target.closest("input, textarea, select, dialog");
    if (field) return;
    // What the key does, from the one table the sheet is written from (shortcuts.js).
    const found = K.resolveKey(event, { inputOn: st.input.on, alter: currentAlter(), onButton: !!event.target.closest("button, summary"), sign: ctx.call.signSelected() });
    if (!found) return;
    // Ctrl/⌘ + and − zoom the score, not the page; Ctrl+↑ is the browser's otherwise.
    event.preventDefault();
    const [name, data] = found;
    if (name === "escape") {
      if (st.input.on) return setInput(false);
      st.sel = null;
      ctx.call.dropSign();
      return draw();
    }
    if (name === "input-back") return inputBack();
    act(name, data);
  });

  // The shortcuts sheet, written from the table the keys are found in, and
  // the keys of one's own under it (#1030): shortcuts-ui.js.
  installShortcuts({ root, options, mac });

  // The shortcuts sheet closes on a click outside it, as on Esc.
  root.querySelector("[data-keys]")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) event.currentTarget.close();
  });

  // ---- Find a command (#919) ---------------------------------------------------------
  // Every command the menus and the tools show, found by a few letters of
  // its name: the list is read from the page each time it opens, so what is
  // listed is what is there — and choosing one clicks its button, which does
  // what a click on it does.
  const find = root.querySelector("[data-find]");
  const findBox = find?.querySelector("[data-find-box]");
  const findList = find?.querySelector("[data-find-list]");
  let found = [];
  let findAt = 0;
  const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

  /** The commands there are: `{ el, name, key, group, hay }`, the menus' first, each once. */
  function commands() {
    const list = [];
    const seen = new Set();
    const add = (el, name, key, group) => {
      name = name.replace(/\s+/g, " ").replace(/[…:]+$/, "").trim();
      if (!name || el.disabled || el.closest("[hidden]")) return;
      const id = el.dataset.act ? JSON.stringify(Object.entries(el.dataset).filter(([k]) => k !== "tip").sort()) : `${group}/${name}`;
      if (seen.has(id) || seen.has(`${group}/${name}`)) return;
      seen.add(id).add(`${group}/${name}`);
      list.push({ el, name, key, group, hay: plain(`${name} ${group}`) });
    };
    for (const menu of root.querySelectorAll(".studio-menus .studio-dropdown")) {
      const group = menu.querySelector("summary").textContent.trim();
      for (const item of menu.querySelectorAll('button[role="menuitem"], label[role="menuitem"]')) {
        const key = item.querySelector("kbd")?.textContent.trim() ?? "";
        const name = [...item.childNodes].filter((node) => node.nodeType === 3 || (node.nodeType === 1 && !node.matches("kbd, input"))).map((node) => node.textContent).join(" ");
        add(item, name, key, group);
      }
    }
    // Most used (#925) holds copies of the others' commands: each is listed in the section of its kind.
    for (const section of root.querySelectorAll('.studio-toolbox .tool-section:not([data-section="common"])')) {
      const group = section.querySelector("summary").textContent.trim();
      for (const tool of section.querySelectorAll("button[data-act]")) {
        const title = tool.title || tool.dataset.tip || "";
        const [, name, key] = title.match(/^(.*?)(?:\s*\(([^()]{1,24})\))?$/s);
        add(tool, /\p{L}{2}/u.test(tool.textContent) && tool.textContent.trim().length > name.length ? tool.textContent : name || tool.textContent, key ?? "", group);
      }
    }
    return list;
  }

  function showFound() {
    const words = plain(findBox.value).split(" ").filter(Boolean);
    const all = commands();
    const first = (c) => (words.length && plain(c.name).startsWith(words[0]) ? 0 : 1);
    found = all.filter((c) => words.every((word) => c.hay.includes(word))).sort((a, b) => first(a) - first(b)).slice(0, 40);
    findAt = Math.min(findAt, Math.max(0, found.length - 1));
    findList.replaceChildren(...found.map((c, i) => {
      const row = Object.assign(document.createElement("li"), { id: `studio-find-${i}` });
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(i === findAt));
      row.dataset.at = i;
      row.append(Object.assign(document.createElement("span"), { className: "studio-find-name", textContent: c.name }));
      row.append(Object.assign(document.createElement("span"), { className: "studio-find-group", textContent: c.group }));
      if (c.key) row.append(Object.assign(document.createElement("kbd"), { textContent: c.key }));
      return row;
    }));
    find.querySelector("[data-find-none]").hidden = found.length > 0;
    if (found.length) findBox.setAttribute("aria-activedescendant", `studio-find-${findAt}`);
    else findBox.removeAttribute("aria-activedescendant");
    findList.children[findAt]?.scrollIntoView({ block: "nearest" });
  }

  function openFind() {
    if (!find) return;
    if (find.open) return find.close();
    for (const menu of root.querySelectorAll(".studio-dropdown[open]")) menu.open = false;
    findBox.value = "";
    findAt = 0;
    find.showModal();
    showFound();
    findBox.focus();
  }

  function runFound(at) {
    const command = found[at];
    if (!command) return;
    find.close();
    sheet.focus({ preventScroll: true });
    command.el.click();
  }

  if (find) {
    findBox.addEventListener("input", () => {
      findAt = 0;
      showFound();
    });
    findBox.addEventListener("keydown", (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step && found.length) {
        event.preventDefault();
        findAt = (findAt + step + found.length) % found.length;
        showFound();
      } else if (event.key === "Enter") {
        event.preventDefault();
        runFound(findAt);
      }
    });
    findList.addEventListener("click", (event) => {
      const row = event.target.closest("li");
      if (row) runFound(Number(row.dataset.at));
    });
    // A click outside it closes it, as Esc does.
    find.addEventListener("click", (event) => {
      if (event.target === find) find.close();
    });
  }

  /** In note input, whether a note (not a rest) starts at the cursor (#702). */
  function noteAtCursor() {
    const staff = st.score?.staves[st.input.staff];
    if (!staff) return false;
    const i = M.starts(staff).indexOf(st.input.t);
    return i >= 0 && !staff.events[i].rest;
  }

  function currentAlter() {
    const t = target();
    if (!t) return 0;
    const ev = st.score.staves[t.s].events[t.i];
    return (ev.pitches[t.head >= 0 ? t.head : 0] ?? { alter: 0 }).alter;
  }

  // ---- The controls ---------------------------------------------------------------

  root.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-act]");
    if (!button || button.disabled) return;
    const typing = ["lyrics", "chord", "text", "expression", "figures", "fret"].includes(button.dataset.act);
    const menu = button.closest(".studio-dropdown");
    if (menu) menu.open = false;
    if ((!button.closest(".studio-menubar") || menu) && !typing) sheet.focus({ preventScroll: true });
    act(button.dataset.act, { ...button.dataset, add: event.shiftKey });
  });

  // The menus: one open at a time, closed by Escape or a click elsewhere.
  const menus = [...root.querySelectorAll(".studio-dropdown")];
  for (const menu of menus) {
    menu.addEventListener("toggle", () => {
      if (menu.open) for (const other of menus) if (other !== menu) other.open = false;
    });
  }
  document.addEventListener("click", (event) => {
    for (const menu of menus) if (menu.open && !menu.contains(event.target)) menu.open = false;
  }, { signal: ctx.signal });
  // They are menus to a screen reader (role="menu"), and to the keyboard as
  // one: ↓ on a menu's name opens it at its first item, ↑ ↓ Home End move
  // between its items, ← → to the menu beside it, Escape closes it, back on
  // its name. The items that are labels (Open a file…) are reached too.
  const menuItems = (menu) => [...menu.querySelectorAll('[role="menuitem"]')].filter((item) => !item.disabled && item.getClientRects().length > 0);
  for (const menu of menus) {
    menu.querySelector("summary").setAttribute("aria-haspopup", "menu");
    for (const label of menu.querySelectorAll('label[role="menuitem"]')) label.tabIndex = -1;
  }
  const openMenu = (menu, at) => {
    menu.open = true;
    const items = menuItems(menu);
    (at === "last" ? items.at(-1) : items[0])?.focus();
  };
  root.addEventListener("keydown", (event) => {
    const menu = event.target.closest?.(".studio-dropdown") ?? (event.key === "Escape" ? menus.find((other) => other.open) : null);
    if (!menu || (event.key !== "Escape" && event.target.closest("select, input"))) return;
    const onName = event.target.matches("summary");
    const items = menuItems(menu);
    const at = items.indexOf(event.target);
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.key === "Escape" && menu.open) {
      handled();
      menu.open = false;
      return menu.querySelector("summary").focus();
    }
    if (onName && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      handled();
      return openMenu(menu, event.key === "ArrowUp" ? "last" : "first");
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      handled();
      const next = menus[(menus.indexOf(menu) + (event.key === "ArrowRight" ? 1 : -1) + menus.length) % menus.length];
      menu.open = false;
      if (onName) return next.querySelector("summary").focus();
      return openMenu(next, "first");
    }
    if (at < 0) return;
    const go = { ArrowDown: (at + 1) % items.length, ArrowUp: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[event.key];
    if (go !== undefined) {
      handled();
      return items[go].focus();
    }
    // A label item (a file to open) is chosen as a button is.
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("label")) {
      handled();
      event.target.click();
      return;
    }
    // Inside a menu, the score's keys wait: Space or ↑ there is not the score's.
    if (menu.open && event.key !== "Tab") event.stopPropagation();
  }, true);

  root.addEventListener("change", (event) => {
    const el = event.target;
    const menu = el.closest(".studio-dropdown");
    if (menu) menu.open = false;
    if (openChosen(el)) return;
    if (el.matches("select[data-field], input[type=number][data-field], input[type=checkbox][data-field]")) onField(event);
  });

  root.addEventListener("input", (event) => {
    if (event.target.matches('input[type="text"][data-field]')) onField(event);
  });

  return { act };
}
