// A song being written down by Score's transcriber (#1259), on its page
// (app/transcriptions/show): the song's sound drawn across the top, each
// instrument a ruled line of its own where the notes are inked as they are
// heard, a pen standing where the transcriber listens; then the score,
// engraved here from its MIDI (eui-score/transcribed.js), to keep.
//
// It follows the song by server-sent events ("state", "progress", "done"),
// with its news fetched now and then besides (a lost event, a page woken).
// Under instant navigation (docs/app/public-js.md): set up on load and on
// soli:load, once per page, and what the last page started is stopped.
(function () {
  "use strict";

  var stopCurrent = null;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** The share of the work each stage takes, by effort (as deploy/transcriber/worker.py counts it). */
  var SHARES = { fast: [0.78, 0.12, 0.1], careful: [0.66, 0.12, 0.22], finest: [0.72, 0.03, 0.25] };
  /** Seconds of work a second of song costs, by effort, and a start (audio-send.js's estimate). */
  var PACE = { fast: 1.7, careful: 2.0, finest: 18 };
  /** The inks the instruments are written in; the voice always in the first. */
  var INKS = ["#8b2b2c", "#2f4a7a", "#9a7432", "#3f6b4f", "#6a3d6e", "#46505e", "#a2552f", "#2f6670"];
  var WAVE = 54;
  var LANE = 58;
  var GUTTER = 128;

  function fill(text, vars) {
    return Object.keys(vars || {}).reduce(function (said, name) {
      return said.split("{" + name + "}").join(String(vars[name]));
    }, text || "");
  }

  function setUp(page) {
    var data = JSON.parse(document.getElementById("song-data").textContent);
    var words = data.words;
    var canvas = page.querySelector("[data-song-canvas]");
    var says = page.querySelector("[data-song-says]");
    var steps = page.querySelectorAll("[data-song-steps] li");
    var closeNote = page.querySelector("[data-song-close]");
    var scoreBox = page.querySelector("[data-song-score]");
    var engraved = page.querySelector("[data-song-engraved]");
    var summary = page.querySelector("[data-song-summary]");
    var keep = page.querySelector("[data-song-keep]");
    var title = (page.querySelector("h1") || {}).textContent || "";
    var shares = SHARES[data.effort] || SHARES.fast;
    var duration = Math.max(1, Number(data.duration) || 1);
    var numbers = new Intl.NumberFormat(words.numbers || undefined);

    var state = {
      state: data.state,
      stage: null,
      progress: 0,
      ahead: 0,
      seconds: 0,
      lanes: [],
      notes: [],
      born: [],
      ranges: [],
      error: null,
      fetchedAt: performance.now(),
    };
    var running = true;
    var source = null;
    var poll = null;
    var frame = 0;
    var names = {};
    var song = null;
    var finishing = false;

    // The instruments' names in the page's language, once the song's module is here.
    import(data.song)
      .then(function (module) {
        song = module;
        names = module.INSTRUMENTS;
        draw();
      })
      .catch(function () {});

    function laneName(lane) {
      var heard = String(lane).replace(/_/g, " ");
      var named = names[heard];
      return named ? named() : heard.charAt(0).toUpperCase() + heard.slice(1);
    }

    function inkOf(index) {
      var voice = state.lanes.indexOf("voice");
      if (state.lanes[index] === "voice") return INKS[0];
      var others = index - (voice >= 0 && voice < index ? 1 : 0);
      return INKS[1 + (others % (INKS.length - 1))];
    }

    // ---- Where the transcriber is ----------------------------------------------

    /** Seconds into the song the transcriber listens at, or null while it is not listening through it. */
    function penAt() {
      if (state.state !== "working") return null;
      var p = state.progress;
      if (state.stage === "band") return Math.min(1, p / shares[0]) * duration;
      if (state.stage === "voice") return Math.min(1, Math.max(0, (p - shares[0] - shares[1]) / shares[2])) * duration;
      return null;
    }

    function timeText(seconds) {
      var s = Math.max(1, Math.round(seconds));
      if (s < 60) return numbers.format(s) + " s";
      return numbers.format(Math.round(s / 60)) + " min";
    }

    /** About how long is left: from how fast it went so far, else from the effort's pace. */
    function left() {
      var elapsed = state.seconds + (performance.now() - state.fetchedAt) / 1000;
      if (state.progress > 0.08) return (elapsed * (1 - state.progress)) / state.progress;
      return 20 + duration * (PACE[data.effort] || PACE.fast) - elapsed;
    }

    function say() {
      var text = "";
      if (state.state === "sending") text = words.sending;
      else if (state.state === "queued") {
        text = state.ahead === 0 ? words.queued_none : fill(state.ahead === 1 ? words.queued_one : words.queued_other, { n: state.ahead });
      } else if (state.state === "working") {
        text = (words[state.stage] || words.band) + " — " + fill(words.left, { time: timeText(Math.max(5, left())) });
      } else if (state.state === "failed") text = state.error || says.textContent;
      if (says.textContent !== text && text) says.textContent = text;
      var order = ["band", "split", "voice", "writing"];
      var at = state.state === "done" ? order.length : order.indexOf(state.stage);
      steps.forEach(function (step, k) {
        step.dataset.at = k < at ? "done" : k === at && state.state === "working" ? "now" : "";
      });
      page.dataset.state = state.state;
      if (closeNote) closeNote.hidden = state.state === "done" || state.state === "failed";
    }

    // ---- What it heard ---------------------------------------------------------

    function take(news) {
      if (news.state) state.state = news.state;
      if (news.stage) state.stage = news.stage;
      if (news.progress != null) state.progress = Number(news.progress) || 0;
      if (news.ahead != null) state.ahead = news.ahead;
      if (news.error) state.error = news.error;
      if (news.seconds != null) {
        state.seconds = news.seconds;
        state.fetchedAt = performance.now();
      }
      if (news.lanes) state.lanes = news.lanes.slice();
      if (news.notes && news.from === state.notes.length) {
        var now = performance.now();
        // Notes heard together are inked one after the other, a little apart.
        news.notes.forEach(function (note, k) {
          state.notes.push(note);
          state.born.push(reduced ? 0 : now + Math.min(k, 60) * 18);
          var range = state.ranges[note[0]] || (state.ranges[note[0]] = [note[1], note[1]]);
          range[0] = Math.min(range[0], note[1]);
          range[1] = Math.max(range[1], note[1]);
        });
      } else if (news.notes && news.from > state.notes.length) refresh();
      say();
      resize();
      if (state.state === "done") finish(news.midi);
    }

    function refresh() {
      return fetch(data.news + "?from=" + state.notes.length, { credentials: "same-origin", headers: { Accept: "application/json" } })
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (news) { if (news && running) take(news); })
        .catch(function () {});
    }

    // ---- Drawing ---------------------------------------------------------------

    var width = 0;
    var height = 0;
    var ratio = 1;

    function resize() {
      var box = canvas.parentElement.getBoundingClientRect();
      var lanes = Math.max(2, state.lanes.length);
      var w = Math.max(280, Math.floor(box.width));
      var h = WAVE + 22 + lanes * LANE + 8;
      ratio = window.devicePixelRatio || 1;
      if (w === width && h === height) return;
      width = w;
      height = h;
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      canvas.style.height = h + "px";
    }

    function css(name, fallback) {
      return getComputedStyle(page).getPropertyValue(name).trim() || fallback;
    }

    function draw() {
      if (!width) resize();
      var ctx = canvas.getContext("2d");
      var ink = css("--ink", "#1d1914");
      var line = css("--line", "#e6dfd2");
      var muted = css("--muted", "#6e665b");
      var gutter = width < 560 ? 0 : GUTTER;
      var left0 = gutter + 8;
      var span = width - left0 - 8;
      var x = function (seconds) { return left0 + (Math.min(duration, Math.max(0, seconds)) / duration) * span; };
      var pen = penAt();
      var written = state.state === "done" ? duration : pen;
      var now = performance.now();

      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // The song's sound: inked where it has been listened to, pale ahead.
      var peaks = data.peaks || [];
      var mid = WAVE / 2 + 4;
      for (var b = 0; b < peaks.length; b++) {
        var at = left0 + (b / peaks.length) * span;
        var half = Math.max(0.5, (peaks[b] / 100) * (WAVE / 2 - 2));
        var heard = written != null && (b / peaks.length) * duration <= written;
        ctx.fillStyle = heard ? ink : line;
        ctx.globalAlpha = heard ? 0.78 : 1;
        ctx.fillRect(at, mid - half, Math.max(1, span / peaks.length - 0.6), half * 2);
      }
      ctx.globalAlpha = 1;
      if (gutter) {
        ctx.fillStyle = muted;
        ctx.font = "500 12px " + css("--font-sans", "sans-serif");
        ctx.textBaseline = "middle";
        ctx.fillText(words.sound, 4, mid);
      }

      // Each instrument its ruled line, its notes inked on it.
      var top = WAVE + 22;
      var lanes = Math.max(2, state.lanes.length);
      for (var l = 0; l < lanes; l++) {
        var y0 = top + l * LANE;
        ctx.strokeStyle = line;
        ctx.lineWidth = 1;
        for (var r = 0; r < 5; r++) {
          var ry = Math.round(y0 + 9 + r * ((LANE - 18) / 4)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(left0, ry);
          ctx.lineTo(left0 + span, ry);
          ctx.stroke();
        }
        if (gutter && state.lanes[l]) {
          ctx.fillStyle = inkOf(l);
          ctx.font = "italic 600 15px " + css("--font-serif", "serif");
          ctx.textBaseline = "middle";
          ctx.fillText(laneName(state.lanes[l]), 4, y0 + LANE / 2, gutter - 12);
        }
      }
      var busy = false;
      for (var n = 0; n < state.notes.length; n++) {
        var note = state.notes[n];
        var lane = note[0];
        var range = state.ranges[lane] || [note[1], note[1]];
        var spread = Math.max(12, range[1] - range[0]);
        var low = (range[0] + range[1]) / 2 - spread / 2;
        var y = top + lane * LANE + LANE - 9 - ((note[1] - low) / spread) * (LANE - 18);
        var age = (now - state.born[n]) / 420;
        if (age < 1) busy = true;
        var grown = Math.max(0, Math.min(1, age));
        var x0 = x(note[2]);
        var x1 = Math.max(x0 + 2.5, x(note[3]));
        ctx.globalAlpha = 0.25 + 0.65 * grown;
        ctx.fillStyle = inkOf(lane);
        ctx.beginPath();
        var w = x0 + (x1 - x0) * (0.35 + 0.65 * grown) - x0;
        if (ctx.roundRect) ctx.roundRect(x0, y - 1.75, w, 3.5, 1.75);
        else ctx.rect(x0, y - 1.75, w, 3.5);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // The pen, where the transcriber listens.
      if (pen != null) {
        var px = Math.round(x(pen)) + 0.5;
        ctx.strokeStyle = css("--accent", "#8b2b2c");
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(px, 4);
        ctx.lineTo(px, height - 4);
        ctx.stroke();
        ctx.fillStyle = css("--accent", "#8b2b2c");
        ctx.beginPath();
        ctx.moveTo(px - 4.5, height - 9);
        ctx.lineTo(px + 4.5, height - 9);
        ctx.lineTo(px, height - 1);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, 4, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      // Setting the voice apart: a light passing over the song, the waveform ahead of it inked.
      if (state.state === "working" && state.stage === "split" && !reduced) {
        var share = Math.min(1, Math.max(0, (state.progress - shares[0]) / shares[1]));
        ctx.fillStyle = css("--accent-soft", "#f6e9e5");
        ctx.globalAlpha = 0.55;
        ctx.fillRect(left0, 2, span * share, WAVE + 4);
        ctx.globalAlpha = 1;
      }
      return busy;
    }

    function tick() {
      if (!running) return;
      if (!canvas.isConnected) {
        stop();
        return;
      }
      // Drawn while something moves; once written down, now and then (a resize redraws at once).
      var still = state.state === "done" || state.state === "failed" || state.state === "queued";
      if (!still || frame % 30 === 0) draw();
      // The remaining time, said again every few seconds while it works.
      if (state.state === "working" && frame % 120 === 0) say();
      frame++;
      requestAnimationFrame(tick);
    }

    // ---- The score -------------------------------------------------------------

    function base64Bytes(text) {
      var raw = atob(text);
      var bytes = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return bytes;
    }

    function finish(midi) {
      if (finishing) return;
      if (!midi) {
        refresh();
        return;
      }
      finishing = true;
      if (source) source.close();
      clearInterval(poll);
      // Written down: the header's Imports counts one fewer (#1265), here or in the editor around the frame.
      try { ((window.top || window).euiBell || function () {})(); } catch (error) {}
      says.textContent = fill(words.done, { time: timeText(state.seconds) });
      scoreBox.hidden = false;
      engraved.textContent = words.engraving;
      var made = null;
      (song ? Promise.resolve(song) : import(data.song))
        .then(function (module) {
          song = module;
          made = module.scoreOfSong(base64Bytes(midi), { title: title });
          return import(data.engine);
        })
        .then(function (engine) {
          return engine.render(made.source, { width: Math.min(1100, Math.max(320, engraved.clientWidth || 760)), staffSpace: 6.5 });
        })
        .then(function (svg) {
          engraved.innerHTML = svg;
          // One instrument said in the singular.
          summary.textContent = fill(state.lanes.length === 1 ? words.summary_one : words.summary, { instruments: numbers.format(state.lanes.length), notes: numbers.format(state.notes.length) });
          // How the rhythm was heard, when it is not plain (#1266).
          var feel = made.feel || {};
          if (feel.swing) summary.textContent += " · " + fill(words.feel_swing, { amount: feel.swing.amount });
          else if (feel.grid === "eighth-triplet") summary.textContent += " · " + words.feel_triplets;
          keep.disabled = false;
          keep.onclick = function () { keepIt(made.source); };
        })
        .catch(function (error) {
          var message = String((error && error.message) || error);
          engraved.textContent = /no note/i.test(message) ? words.empty : fill(words.not_engraved, { error: message });
        });
    }

    function keepIt(text) {
      keep.disabled = true;
      keep.textContent = words.keeping;
      var token = page.querySelector('input[name="_csrf_token"]');
      fetch(data.keep, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json", "X-CSRF-Token": token ? token.value : "" },
        body: JSON.stringify({ source: text }),
      })
        .then(function (response) {
          if (response.ok) return response.json();
          return response.text().then(function (said) { throw new Error(said || "HTTP " + response.status); });
        })
        // In the editor's dialog (a frame of the same site), the score opens in its window.
        .then(function (made) { (window.top || window).location.assign(made.url); })
        .catch(function (error) {
          keep.disabled = false;
          keep.textContent = words.keep;
          summary.textContent = String((error && error.message) || error);
        });
    }

    // ---- Following it ----------------------------------------------------------

    function listen() {
      if (!window.EventSource || state.state === "done" || state.state === "failed") return;
      source = new EventSource(data.events, { withCredentials: true });
      var heard = function (event) {
        try {
          take(JSON.parse(event.data));
        } catch (_) {}
      };
      source.addEventListener("state", heard);
      source.addEventListener("progress", heard);
      source.addEventListener("done", function (event) {
        heard(event);
        refresh();
      });
    }

    function stop() {
      running = false;
      if (source) source.close();
      clearInterval(poll);
      window.removeEventListener("resize", onResize);
    }

    function onResize() {
      width = 0;
      resize();
      draw();
    }

    window.addEventListener("resize", onResize);
    resize();
    refresh().then(listen);
    poll = setInterval(function () {
      if (state.state !== "done" && state.state !== "failed" && !document.hidden) refresh();
    }, 15000);
    requestAnimationFrame(tick);
    return stop;
  }

  function init() {
    var page = document.querySelector("[data-song-page]");
    if (page && page.hasAttribute("data-ready")) return;
    if (stopCurrent) {
      stopCurrent();
      stopCurrent = null;
    }
    if (!page) return;
    page.setAttribute("data-ready", "");
    stopCurrent = setUp(page);
  }

  init();
  document.addEventListener("soli:load", init);
})();
