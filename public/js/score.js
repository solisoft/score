// The engraved scores' buttons: play the MIDI, copy the source.
//
// One set of listeners on `document`, installed once per tab: instant
// navigation swaps <body> and keeps `document`, so delegation keeps working
// on every page without re-running anything. The player
// (/eui-score/player.js: SpessaSynth and the MuseScore_General sounds) is
// fetched on the first click on "Play", never before; the sounds are 38 MB
// the first time, then kept by the browser.
(function () {
  if (window.__soliScoreUi) return;
  window.__soliScoreUi = true;

  // Its address, versioned, from the layout: this script is not a module.
  var script = document.currentScript;
  var PLAYER_SRC = (script && script.getAttribute("data-player")) || "/eui-score/player.js";
  var ENGINE_SRC = (script && script.getAttribute("data-engine")) || "/eui-score/eui-score.js";
  // What Play hears (heard.js, #682): the editor's model, velocities,
  // curves, mixer and feel, under heard.js's own version.
  var HEARD_SRC = (script && script.getAttribute("data-heard")) || "/eui-score/heard.js";
  var MUSICXML_SRC = (script && script.getAttribute("data-musicxml")) || "/eui-score/musicxml.js";
  // Every word this script shows, in the page's language (#471, #682): read
  // from <html lang> when they are shown, the page being English or French.
  // `{name}` is filled from word()'s second argument.
  var WORDS = {
    en: { play: "Play", stop: "Stop", copy: "Copy", copied: "Copied ✓", selected: "Selected: ⌘C / Ctrl+C",
      loading: "Loading the player…", sounds: "Loading the sounds…", once: "(38 MB, once)",
      loadingScore: "Engraving full score…", scoreFailed: "Could not load the full score.",
      failed: "The player could not be loaded.", playing: "Playing",
      midiFailed: "The MIDI file could not be made: {error}",
      unread: "This piece is written in a way the score editor does not read: its MusicXML and parts are not written from it.",
      musicxmlFailed: "The MusicXML could not be written: {error}", partsFailed: "The parts could not be read: {error}",
      partFailed: "The part could not be written: {error}", staff: "Staff {n}", part: "part",
      writing: "Writing it as its players read it…", writtenFailed: "Written pitch could not be drawn: {error}",
      unmoved: "No instrument here is written apart from how it sounds." },
    fr: { play: "Lecture", stop: "Stop", copy: "Copier", copied: "Copié ✓", selected: "Sélectionné : ⌘C / Ctrl+C",
      loading: "Chargement du lecteur…", sounds: "Chargement des sons…", once: "(38 Mo, une fois)",
      loadingScore: "Gravure de la partition complète…", scoreFailed: "Impossible de charger la partition.",
      failed: "Le lecteur n'a pas pu être chargé.", playing: "Lecture en cours",
      midiFailed: "Le fichier MIDI n'a pas pu être fait : {error}",
      unread: "Cette pièce est écrite d'une façon que l'éditeur de partitions ne lit pas : ni son MusicXML ni ses parties n'en sont écrits.",
      musicxmlFailed: "Le MusicXML n'a pas pu être écrit : {error}", partsFailed: "Les parties n'ont pas pu être lues : {error}",
      partFailed: "La partie n'a pas pu être écrite : {error}", staff: "Portée {n}", part: "partie",
      writing: "Écriture telle que ses musiciens la lisent…", writtenFailed: "La hauteur écrite n'a pas pu être dessinée : {error}",
      unmoved: "Aucun instrument ici ne s'écrit autrement qu'il ne sonne." }
  };
  function word(key, vars) {
    var lang = (document.documentElement.lang || "en").slice(0, 2);
    var text = (WORDS[lang] || WORDS.en)[key];
    Object.keys(vars || {}).forEach(function (name) { text = text.split("{" + name + "}").join(String(vars[name])); });
    return text;
  }
  function errorText(error) { return (error && error.message) || String(error); }
  function playLabel() { return '<span aria-hidden="true">▶</span> ' + word("play"); }
  function stopLabel() { return '<span aria-hidden="true">■</span> ' + word("stop"); }
  var player = null;
  var playing = null; // { button, slot, handle, timer }

  function loadPlayer() {
    player = player || import(PLAYER_SRC).catch(function (error) {
      player = null;
      throw error;
    });
    return player;
  }

  /**
   * The piece's source: its button's data-src, or — a section's card, which
   * holds none — fetched once from its data-section (data.json, #455). A
   * section played in a loop (data-loop, #457) learns its bars and metre
   * there too.
   */
  function sourceOf(button) {
    var src = button.getAttribute("data-src");
    var url = button.getAttribute("data-section");
    var wantsBars = button.hasAttribute("data-loop") && !button.hasAttribute("data-bars");
    if (!url || (src && !wantsBars)) return Promise.resolve(src || "");
    return fetch(url, { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (data) {
        if (data.source && !src) button.setAttribute("data-src", data.source);
        if (data.bars && data.time) {
          button.setAttribute("data-bars", String(data.bars));
          button.setAttribute("data-time", data.time);
        }
        return src || data.source || "";
      })
      .catch(function () { return src || ""; });
  }

  /**
   * The MIDI as it is to be heard, as the editor's Play makes it (heard.js,
   * #682): each note at the force set for it, the curves drawn, the mixer's
   * levels, swung and humanized as the piece asks — and, with `loop`, a
   * section played over and over (#457). Answers { bytes, turns }; the
   * server's file, as written, when the browser cannot make it.
   */
  function midiOf(button, loop) {
    var server = function () { return writtenMidi(button); };
    return Promise.all([sourceOf(button), import(HEARD_SRC), engine().catch(function () { return null; })])
      .then(function (got) {
        var src = got[0], H = got[1], E = got[2];
        var bars = Number(button.getAttribute("data-bars")) || 0;
        var looped = loop && button.hasAttribute("data-loop") && bars > 0;
        return H.heardMidi(src, {
          midi: function (source, options) {
            if (!E || !src) return server();
            return E.toMidi(source, options).catch(server);
          },
          parse: function (text) {
            if (!E || !src) throw new Error("not read here");
            return withSpans(E.engine, text);
          },
          loop: looped ? { bars: bars, time: button.getAttribute("data-time") || "4/4" } : null,
        }).then(function (heard) {
          // For the built-in orchestra (#1040): the module that made it puts the instruments in.
          heard.H = H;
          return heard;
        });
      })
      .catch(function () {
        return server().then(function (bytes) { return { bytes: bytes, turns: 1 }; });
      });
  }

  /**
   * The server's MIDI of the piece, as written. A data: URL (a page's
   * figure) is read here: the Content-Security-Policy's connect-src lets no
   * fetch reach one (#544).
   */
  function writtenMidi(button) {
    var url = button.getAttribute("data-midi") || "";
    var inline = /^data:[^,]*;base64,(.*)$/.exec(url);
    if (inline) {
      try {
        var text = atob(inline[1]);
        var bytes = new Uint8Array(text.length);
        for (var i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
        return Promise.resolve(bytes);
      } catch (error) {
        return Promise.reject(error);
      }
    }
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(String(r.status));
      return r.arrayBuffer();
    }).then(function (buffer) { return new Uint8Array(buffer); });
  }

  /** The engraver's reading of `text`, with where each note is written: what the editor's model reads. */
  function withSpans(E, text) {
    var parsed = JSON.parse(E.score_json(text));
    parsed.spans = JSON.parse(E.source_spans(text));
    return parsed;
  }

  /**
   * The MIDI link: the file as Play plays it, repeats, velocities and all
   * (a section once, not looped); a word under the buttons when it cannot
   * be made.
   */
  function saveMidi(link, event) {
    var button = link.parentElement.querySelector("[data-score-play]");
    if (!button || !button.getAttribute("data-src")) return;
    event.preventDefault();
    midiOf(button, false)
      .then(function (made) { save(made.bytes, link.getAttribute("download") || "score.mid", "audio/midi"); })
      .catch(function (error) {
        var slot = link.parentElement.querySelector("[data-score-player]");
        if (!slot) return;
        slot.innerHTML = '<span class="score-player-note" role="status"></span>';
        slot.firstChild.textContent = word("midiFailed", { error: errorText(error) });
      });
  }

  /** Bytes or a string saved as a file, through a temporary link. */
  function save(data, fileName, type) {
    var url = URL.createObjectURL(new Blob([data], { type: type }));
    var link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /** The engraver, loaded. */
  function engine() {
    return import(ENGINE_SRC).then(function (E) {
      return E.loaded().then(function () { return E; });
    });
  }

  /**
   * The PDF link: printed here, on the paper the source's \paper sets (the
   * server's, which the link fetches when this cannot run, is on A4).
   */
  function savePdf(link, event) {
    var button = link.parentElement.querySelector("[data-score-play]");
    var figure = link.closest(".score-figure");
    // In written pitch (#831), printed as it is shown.
    var shown = figure && figure.getAttribute("data-pitch") === "written" && figure.__writtenSrc;
    var src = shown || (button && button.getAttribute("data-src"));
    if (!src) return;
    event.preventDefault();
    engine()
      .then(function (E) { return E.toPdf(src, link.getAttribute("data-title") || ""); })
      .then(function (pdf) { save(pdf, link.getAttribute("download") || "score.pdf", "application/pdf"); })
      .catch(function () { location.href = link.href; });
  }

  // ---- The read page's other files: MusicXML and parts, written here ------------------

  /**
   * The read page's score as the editor's model holds it, with the engraver
   * and the model: {E, M, score}, `score` null for a source the model cannot
   * read. Fetched once per section.
   */
  function readScore(section) {
    if (!section.__score) {
      // The model heard.js plays with: one copy of it on the page.
      section.__score = Promise.all([engine(), import(HEARD_SRC), fetch(section.getAttribute("data-source-url"))])
        .then(function (all) {
          return all[2].text().then(function (src) {
            var M = all[1].M;
            var parse = function (text) { return withSpans(all[0].engine, text); };
            var read = M.fromParsed(parse(src), src, { parse: parse });
            return { E: all[0], M: M, score: read.score || null, text: src };
          });
        });
      section.__score.catch(function () { section.__score = null; });
    }
    return section.__score;
  }

  function say(section, text) {
    var note = section.querySelector("[data-read-note]");
    if (note) note.textContent = text;
  }

  function saveMusicXml(section) {
    readScore(section)
      .then(function (read) {
        if (!read.score) return say(section, word("unread"));
        return import(MUSICXML_SRC).then(function (X) {
          save(X.toMusicXML(read.score), section.getAttribute("data-file") + ".musicxml", "application/vnd.recordare.musicxml+xml");
          say(section, "");
        });
      })
      .catch(function (error) { say(section, word("musicxmlFailed", { error: errorText(error) })); });
  }

  /**
   * The page's score with what its settings line says of its parts: each
   * part's own layout (#1018) and what the desks of a condensed staff are
   * called (#1021). On a copy, so the page's own score stays as it reads it.
   */
  function withSettings(read) {
    var meta = read.M.readMeta(read.text);
    var kept = {};
    if (meta.parts) kept.parts = meta.parts;
    if (meta.desks) kept.desks = meta.desks;
    return Object.keys(kept).length ? Object.assign({}, read.score, { meta: kept }) : read.score;
  }

  /** "A part…": the staves offered, each as its player reads it. */
  function openParts(section) {
    readScore(section)
      .then(function (read) {
        if (!read.score) return say(section, word("unread"));
        var M = read.M;
        var select = section.querySelector("[data-read-part-staff]");
        select.innerHTML = "";
        // One part a staff, and one a desk where two share a staff (\\partCombine, #1021).
        M.partList(withSettings(read)).forEach(function (part) {
          var known = M.INSTRUMENTS[M.instrumentOf(read.score, part.lane)];
          var unnamed = (known && known.name) || word("staff", { n: part.staff + 1 });
          select.appendChild(new Option(part.name || (part.desk ? unnamed + " " + part.desk : unnamed), String(part.lane)));
        });
        section.querySelector("[data-read-part]").hidden = false;
        section.querySelector("[data-read-parts]").hidden = true;
        say(section, "");
      })
      .catch(function (error) { say(section, word("partsFailed", { error: errorText(error) })); });
  }

  function savePart(section, asPdf) {
    readScore(section).then(function (read) {
      var select = section.querySelector("[data-read-part-staff]");
      var name = select.selectedOptions[0] ? select.selectedOptions[0].textContent : word("part");
      var own = withSettings(read);
      var lane = Number(select.value);
      var src = read.M.toLilyPond(read.M.partOf(own, lane, read.M.partOfLane(own, lane)), { written: true }).source;
      var file = section.getAttribute("data-file") + " - " + name;
      if (!asPdf) return save(src, file + ".ly", "text/x-lilypond");
      return read.E.toPdf(src, section.getAttribute("data-title") + " — " + name).then(function (pdf) {
        save(pdf, file + ".pdf", "application/pdf");
      });
    }).catch(function (error) { say(section, word("partFailed", { error: errorText(error) })); });
  }

  // ---- Written pitch on the read page (#831) ---------------------------------------
  //
  // The page is engraved at concert pitch, as the score sounds; Written pitch
  // draws it here as its players read it — a clarinet a tone up, an alto
  // saxophone a sixth — from the editor's model (M.toLilyPond, written), as
  // the editor's View ▸ Written pitch and the parts do. Play still plays it
  // as it sounds. The address follows (?pitch=written), the link to send;
  // the page opens in it when the server marks the button data-start-written.

  /** The figure's score at written pitch: {svg, src, moved}, made once. */
  function writtenOf(figure) {
    if (!figure.__written) {
      var button = figure.querySelector("[data-score-play]");
      var src = (button && button.getAttribute("data-src")) || "";
      figure.__written = Promise.all([engine(), import(HEARD_SRC)])
        .then(function (both) {
          var E = both[0], M = both[1].M;
          var parse = function (text) { return withSpans(E.engine, text); };
          var score = M.fromParsed(parse(src), src, { parse: parse }).score;
          if (!score) throw new Error(word("unread"));
          var moved = M.staffLanes(score).some(function (s) { return Boolean(M.transpositionOf(score.staves[s])); });
          var written = M.toLilyPond(score, { written: true }).source;
          return E.render(written, { width: 1040, staffSpace: 7 }).then(function (svg) {
            return { svg: svg, src: written, moved: moved };
          });
        });
      figure.__written.catch(function () { figure.__written = null; });
    }
    return figure.__written;
  }

  /** A word under the buttons, unless the player is using the place. */
  function sayUnder(figure, text) {
    var slot = figure.querySelector("[data-score-player]");
    if (!slot || (playing && playing.slot === slot)) return;
    slot.innerHTML = text ? '<span class="score-player-note" role="status"></span>' : "";
    if (text) slot.firstChild.textContent = text;
  }

  function pitchInAddress(written) {
    var url = new URL(location.href);
    if (written) url.searchParams.set("pitch", "written");
    else url.searchParams.delete("pitch");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }

  function showWritten(button, on) {
    var figure = button.closest(".score-figure");
    var sheet = figure && figure.querySelector(".score-sheet");
    if (!sheet) return;
    if (figure.__concert == null) figure.__concert = sheet.innerHTML;
    if (!on) {
      sheet.innerHTML = figure.__concert;
      figure.removeAttribute("data-pitch");
      button.setAttribute("aria-pressed", "false");
      pitchInAddress(false);
      sayUnder(figure, "");
      return;
    }
    button.disabled = true;
    sayUnder(figure, word("writing"));
    writtenOf(figure)
      .then(function (written) {
        sheet.innerHTML = written.svg;
        figure.__writtenSrc = written.src;
        figure.setAttribute("data-pitch", "written");
        button.setAttribute("aria-pressed", "true");
        pitchInAddress(true);
        sayUnder(figure, written.moved ? "" : word("unmoved"));
      })
      .catch(function (error) { sayUnder(figure, word("writtenFailed", { error: errorText(error) })); })
      .then(function () { button.disabled = false; });
  }

  /** A page opened in written pitch: on load, and after each instant navigation. */
  function openWritten() {
    document.querySelectorAll("[data-score-written][data-start-written]").forEach(function (button) {
      button.removeAttribute("data-start-written");
      showWritten(button, true);
    });
  }
  openWritten();
  document.addEventListener("soli:load", openWritten);

  // ---- Printing (Ctrl/Cmd+P) --------------------------------------------------------
  //
  // The page prints its scores alone (application.css, @media print), one
  // picture per system, so a page turns between two systems, never across
  // one: the server marks where (data-breaks, ScoreSvg.engrave). The editor
  // does the same with its own engraving (studio.js, printCopy).

  /**
   * One SVG per band of `svg`, cut at each y of `cuts`, with ids of its own.
   * The same as printBands in public/eui-score/score-model.js (a module,
   * which this script does not load before printing): a change goes to both.
   */
  function printBands(svg, cuts) {
    var head = /^<svg\b[^>]*>/.exec(svg);
    var box = head && /viewBox="(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)"/.exec(head[0]);
    if (!box) return [svg];
    var x = Number(box[1]), y = Number(box[2]), w = Number(box[3]), h = Number(box[4]);
    var edges = [y].concat(cuts.filter(function (c) { return c > y && c < y + h; }).sort(function (a, b) { return a - b; }), [y + h]);
    var named = /<title id="([^"]+)-t"/.exec(svg);
    var prefix = named && named[1];
    var ids = prefix ? new RegExp('(["#\\s])' + prefix.replace(/[^\w]/g, "\\$&") + "-", "g") : null;
    var round = function (n) { return Math.round(n * 10) / 10; };
    return edges.slice(1).map(function (end, k) {
      var top = round(edges[k]);
      var tall = round(end - edges[k]);
      var own = head[0].replace(/viewBox="[^"]*"/, 'viewBox="' + x + " " + top + " " + w + " " + tall + '"').replace(/\sheight="[^"]*"/, ' height="' + tall + '"');
      var one = own + svg.slice(head[0].length);
      return ids ? one.replace(ids, "$1" + prefix + "-p" + k + "-") : one;
    });
  }

  function printCopies() {
    document.querySelectorAll(".score-sheet > svg[data-breaks]").forEach(function (svg) {
      var sheet = svg.parentElement;
      if (sheet.nextElementSibling && sheet.nextElementSibling.classList.contains("score-print")) return;
      var cuts = svg.getAttribute("data-breaks").split(" ").map(Number);
      var box = document.createElement("div");
      box.className = "score-print";
      box.setAttribute("aria-hidden", "true");
      box.innerHTML = printBands(svg.outerHTML, cuts).join("");
      sheet.after(box);
    });
  }

  function dropPrintCopies() {
    document.querySelectorAll(".score-print").forEach(function (box) { box.remove(); });
  }

  window.addEventListener("beforeprint", printCopies);
  window.addEventListener("afterprint", dropPrintCopies);

  function clock(sec) {
    var s = Math.max(0, Math.floor(sec));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  /** The bar under the buttons: how far the piece has played; a click plays from there. */
  function showProgress(state) {
    var bar = state.slot.querySelector(".score-progress");
    if (!bar) {
      state.slot.innerHTML =
        '<div class="score-progress" role="progressbar" aria-label="' + word("playing") + '">' +
        '<div class="score-progress-fill"></div><span class="score-progress-text"></span></div>';
      bar = state.slot.firstChild;
      bar.addEventListener("click", function (event) {
        var handle = state.handle;
        if (!handle || !handle.duration) return;
        var rect = bar.getBoundingClientRect();
        var turn = handle.duration / (state.turns || 1);
        var started = Math.floor((handle.time || 0) / turn) * turn;
        handle.time = started + Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * turn;
      });
    }
    var handle = state.handle;
    if (!handle) return;
    // Played in a loop: the bar counts one turn, round and round (#457).
    var turns = state.turns || 1;
    var total = (handle.duration || 0) / turns;
    var now = Math.min(Math.max(0, (handle.time || 0) % (total || 1)), total);
    bar.querySelector(".score-progress-fill").style.width = total ? (100 * now) / total + "%" : "0";
    bar.querySelector(".score-progress-text").textContent = (turns > 1 ? "↻ " : "") + clock(now) + " / " + clock(total);
  }

  function reset(state) {
    clearInterval(state.timer);
    state.button.disabled = false;
    state.button.innerHTML = playLabel();
    state.slot.innerHTML = "";
    if (playing === state) playing = null;
  }

  function stopAll() {
    if (playing && playing.handle) playing.handle.stop();
    else if (playing) reset(playing);
  }

  /** The click's AudioContext, never handed to the player: closed. */
  function dropContext(state) {
    if (state.context) state.context.close().catch(function () {});
    state.context = null;
  }

  function play(button) {
    var slot = button.parentElement.querySelector("[data-score-player]");
    if (!slot) return;
    // A second click stops it.
    if (playing && playing.button === button) {
      var was = playing;
      if (was.handle) was.handle.stop();
      else {
        reset(was);
        if (player) player.then(function (p) { p.stop(); });
      }
      return;
    }
    stopAll();
    // A context made inside the click may play; one made after a download may
    // not: the player is given this one. Until then it is this click's, closed
    // when the player is not reached (stopped meanwhile, or failed to load).
    var state = { button: button, slot: slot, handle: null, timer: 0, context: window.AudioContext ? new AudioContext() : null };
    playing = state;
    button.innerHTML = stopLabel();
    slot.innerHTML = '<span class="score-player-note">' + word("loading") + "</span>";
    Promise.all([loadPlayer(), midiOf(button, true)])
      .then(function (both) {
        state.turns = both[1].turns;
        var heard = both[1];
        var p = both[0];
        if (playing !== state) {
          dropContext(state);
          return null;
        }
        p.unlock(state.context || undefined);
        state.context = null;
        var progress = function (f) {
          if (playing === state) slot.innerHTML = '<span class="score-player-note">' + word("sounds") + " " + Math.round(100 * f) + " % " + word("once") + "</span>";
        };
        if (!p.isReady()) slot.innerHTML = '<span class="score-player-note">' + word("sounds") + " " + word("once") + "</span>";
        // The built-in orchestra (#1040): the instruments the score names, those that have come by the
        // time the default sounds have (a first Play waits for these anyway) — the others play General
        // MIDI this time, and are in the browser for the next.
        var withSounds = heard.H && heard.H.withOrchestra
          ? heard.H.withOrchestra(heard, p, { until: p.isReady() ? null : p.prepare(progress).catch(function () {}) }).catch(function () { return heard.bytes; })
          : Promise.resolve(heard.bytes);
        return withSounds.then(function (bytes) {
          if (playing !== state) return null;
          return p.play(bytes, { onStop: function () { reset(state); }, onProgress: progress });
        });
      })
      .then(function (handle) {
        if (!handle || playing !== state) return;
        state.handle = handle;
        showProgress(state);
        state.timer = setInterval(function () { showProgress(state); }, 250);
      })
      .catch(function () {
        dropContext(state);
        reset(state);
        button.title = word("failed");
        slot.innerHTML = '<span class="score-player-note">' + word("failed") + "</span>";
      });
  }

  function copy(button) {
    var code = button.parentElement.querySelector("code");
    if (!code || !navigator.clipboard) return;
    navigator.clipboard.writeText(code.textContent).then(function () {
      button.textContent = word("copied");
      setTimeout(function () {
        button.textContent = word("copy");
      }, 1600);
    }).catch(function () {
      // The browser keeps the clipboard to itself: the text selected, to copy by hand (#464).
      var range = document.createRange();
      range.selectNodeContents(code);
      var selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = word("selected");
      setTimeout(function () {
        button.textContent = word("copy");
      }, 2400);
    });
  }

  // ---- Home hero score folio ("feuillet de partitions") & fullscreen lightbox -----

  var folioCache = {};

  function folioSheets(folio) {
    return Array.prototype.slice.call(folio.querySelectorAll("[data-folio-sheet]"));
  }

  function folioIndexOf(folio) {
    return Number(folio.getAttribute("data-folio-index")) || 0;
  }

  function folioGo(folio, targetIndex, direction) {
    var sheets = folioSheets(folio);
    var total = sheets.length;
    if (!total) return;
    var prevIndex = folioIndexOf(folio);
    var nextIndex = ((targetIndex % total) + total) % total;
    if (nextIndex === prevIndex && direction) return;

    folio.setAttribute("data-folio-settled", "");
    folio.setAttribute("data-folio-index", String(nextIndex));

    sheets.forEach(function (sheet, i) {
      sheet.classList.remove("is-leaving-next", "is-entering-prev");
      var offset = (i - nextIndex + total) % total;
      sheet.setAttribute("data-offset", String(offset));
      sheet.setAttribute("tabindex", offset === 0 ? "0" : "-1");
    });

    if (direction === "next" && sheets[prevIndex]) {
      var leaving = sheets[prevIndex];
      leaving.classList.add("is-leaving-next");
      setTimeout(function () { leaving.classList.remove("is-leaving-next"); }, 460);
    } else if (direction === "prev" && sheets[nextIndex]) {
      var entering = sheets[nextIndex];
      entering.classList.add("is-entering-prev");
      setTimeout(function () { entering.classList.remove("is-entering-prev"); }, 500);
    }

    folio.querySelectorAll("[data-folio-goto]").forEach(function (dot, i) {
      var active = i === nextIndex;
      dot.classList.toggle("is-active", active);
      dot.setAttribute("aria-selected", active ? "true" : "false");
    });
    var counter = folio.querySelector("[data-folio-counter]");
    if (counter) counter.textContent = (nextIndex + 1) + " / " + total;
  }

  function fetchFullScore(url) {
    if (!folioCache[url]) {
      folioCache[url] = fetch(url, { headers: { Accept: "application/json" } })
        .then(function (r) {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        .catch(function (err) {
          delete folioCache[url];
          throw err;
        });
    }
    return folioCache[url];
  }

  function renderLightbox(folio, index) {
    var sheets = folioSheets(folio);
    var sheet = sheets[index];
    var dialog = folio.querySelector("[data-folio-lightbox]");
    if (!sheet || !dialog) return;

    stopAll();
    var title = sheet.getAttribute("data-title") || "";
    var subtitle = sheet.getAttribute("data-subtitle") || "";
    var composer = sheet.getAttribute("data-composer") || "";
    var ensemble = sheet.getAttribute("data-ensemble") || "";
    var url = sheet.getAttribute("data-url") || "";

    var lbTitle = dialog.querySelector("[data-folio-lb-title]");
    var lbSub = dialog.querySelector("[data-folio-lb-sub]");
    var lbEnsemble = dialog.querySelector("[data-folio-lb-ensemble]");
    var lbCounter = dialog.querySelector("[data-folio-lb-counter]");
    var lbPlay = dialog.querySelector("[data-folio-lb-play]");
    var lbPage = dialog.querySelector("[data-folio-lb-page]");
    var lbBody = dialog.querySelector("[data-folio-lb-body]");

    if (lbTitle) lbTitle.textContent = title;
    if (lbSub) lbSub.textContent = [subtitle, composer].filter(Boolean).join(" — ");
    if (lbEnsemble) lbEnsemble.textContent = ensemble;
    if (lbCounter) lbCounter.textContent = (index + 1) + " / " + sheets.length;
    if (lbPlay) lbPlay.innerHTML = "";
    if (lbBody) lbBody.scrollTop = 0;

    var requestId = String((Number(dialog.getAttribute("data-req")) || 0) + 1);
    dialog.setAttribute("data-req", requestId);
    if (lbPage) lbPage.innerHTML = '<div class="folio-lightbox-loading">' + word("loadingScore") + "</div>";

    fetchFullScore(url)
      .then(function (data) {
        if (dialog.getAttribute("data-req") !== requestId) return;
        if (lbPage) lbPage.innerHTML = data.svg || "";
        if (lbPlay && data.midi) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "score-btn score-btn-play";
          btn.setAttribute("data-score-play", "");
          btn.setAttribute("data-midi", data.midi);
          btn.setAttribute("data-src", data.src || "");
          btn.innerHTML = playLabel();
          var slot = document.createElement("div");
          slot.className = "score-player";
          slot.setAttribute("data-score-player", "");
          lbPlay.innerHTML = "";
          lbPlay.appendChild(btn);
          lbPlay.appendChild(slot);
        }
      })
      .catch(function () {
        if (dialog.getAttribute("data-req") !== requestId) return;
        if (lbPage) lbPage.innerHTML = '<div class="folio-lightbox-loading">' + word("scoreFailed") + "</div>";
      });
  }

  function openLightbox(folio, index) {
    var dialog = folio.querySelector("[data-folio-lightbox]");
    if (!dialog) return;
    if (typeof dialog.showModal === "function" && !dialog.open) {
      dialog.showModal();
    } else if (!dialog.open) {
      dialog.setAttribute("open", "");
    }
    renderLightbox(folio, index);
  }

  function closeLightbox(dialog) {
    if (!dialog) return;
    stopAll();
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else dialog.removeAttribute("open");
  }

  document.addEventListener("click", function (event) {
    var playButton = event.target.closest("[data-score-play]");
    if (playButton) {
      play(playButton);
      return;
    }
    var writtenButton = event.target.closest("[data-score-written]");
    if (writtenButton) {
      showWritten(writtenButton, writtenButton.getAttribute("aria-pressed") !== "true");
      return;
    }
    var midiLink = event.target.closest("[data-score-midi]");
    if (midiLink) {
      saveMidi(midiLink, event);
      return;
    }
    var pdfLink = event.target.closest("[data-score-pdf]");
    if (pdfLink) {
      savePdf(pdfLink, event);
      return;
    }
    var section = event.target.closest("[data-read-exports]");
    if (section) {
      if (event.target.closest("[data-read-musicxml]")) saveMusicXml(section);
      else if (event.target.closest("[data-read-parts]")) openParts(section);
      else if (event.target.closest("[data-read-part-pdf]")) savePart(section, true);
      else if (event.target.closest("[data-read-part-ly]")) savePart(section, false);
      return;
    }
    var copyButton = event.target.closest("[data-score-copy]");
    if (copyButton) {
      copy(copyButton);
      return;
    }

    var folio = event.target.closest("[data-hero-folio]");
    if (folio) {
      var lbClose = event.target.closest("[data-folio-lb-close]");
      if (lbClose) {
        closeLightbox(folio.querySelector("[data-folio-lightbox]"));
        return;
      }
      var lbPrev = event.target.closest("[data-folio-lb-prev]");
      if (lbPrev) {
        folioGo(folio, folioIndexOf(folio) - 1, "prev");
        renderLightbox(folio, folioIndexOf(folio));
        return;
      }
      var lbNext = event.target.closest("[data-folio-lb-next]");
      if (lbNext) {
        folioGo(folio, folioIndexOf(folio) + 1, "next");
        renderLightbox(folio, folioIndexOf(folio));
        return;
      }
      if (event.target.matches && event.target.matches("[data-folio-lightbox]")) {
        closeLightbox(event.target);
        return;
      }
      if (event.target.closest("[data-folio-prev]")) {
        folioGo(folio, folioIndexOf(folio) - 1, "prev");
        return;
      }
      if (event.target.closest("[data-folio-next]")) {
        folioGo(folio, folioIndexOf(folio) + 1, "next");
        return;
      }
      var dot = event.target.closest("[data-folio-goto]");
      if (dot) {
        var target = Number(dot.getAttribute("data-folio-goto")) || 0;
        var current = folioIndexOf(folio);
        if (target !== current) folioGo(folio, target, target > current ? "next" : "prev");
        return;
      }
      if (event.target.closest("[data-folio-open]")) {
        openLightbox(folio, folioIndexOf(folio));
        return;
      }
      var sheet = event.target.closest("[data-folio-sheet]");
      if (sheet) {
        var idx = Number(sheet.getAttribute("data-folio-sheet")) || 0;
        if (sheet.getAttribute("data-offset") === "0") {
          openLightbox(folio, idx);
        } else {
          folioGo(folio, idx, "next");
        }
        return;
      }
    }
  });

  document.addEventListener("keydown", function (event) {
    var openDialog = document.querySelector("[data-folio-lightbox][open]");
    if (openDialog) {
      var openFolio = openDialog.closest("[data-hero-folio]");
      if (event.key === "ArrowLeft" && openFolio) {
        event.preventDefault();
        folioGo(openFolio, folioIndexOf(openFolio) - 1, "prev");
        renderLightbox(openFolio, folioIndexOf(openFolio));
      } else if (event.key === "ArrowRight" && openFolio) {
        event.preventDefault();
        folioGo(openFolio, folioIndexOf(openFolio) + 1, "next");
        renderLightbox(openFolio, folioIndexOf(openFolio));
      } else if (event.key === "Escape") {
        stopAll();
      }
      return;
    }

    var focusedFolio = document.activeElement && document.activeElement.closest("[data-hero-folio]");
    if (!focusedFolio) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      folioGo(focusedFolio, folioIndexOf(focusedFolio) - 1, "prev");
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      folioGo(focusedFolio, folioIndexOf(focusedFolio) + 1, "next");
    } else if ((event.key === "Enter" || event.key === " ") && document.activeElement.matches("[data-folio-sheet]")) {
      event.preventDefault();
      var idx = Number(document.activeElement.getAttribute("data-folio-sheet")) || 0;
      if (document.activeElement.getAttribute("data-offset") === "0") {
        openLightbox(focusedFolio, idx);
      } else {
        folioGo(focusedFolio, idx, "next");
      }
    }
  });

  // A page left behind keeps no music playing and no lightbox open.
  document.addEventListener("soli:load", function () {
    stopAll();
    document.querySelectorAll("[data-folio-lightbox][open]").forEach(closeLightbox);
  });
})();
