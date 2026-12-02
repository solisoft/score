// The studio's playing (studio.js, player.js): the MIDI heard, Play and
// Stop, the metronome and the count-in, practice, the loop, the progress.

// The editor's words in the page's language (#508).
const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);
const O = await import(`./orchestra.js${V}`);

/** The Playback section set up; answers Play, Stop, the loop, and the MIDI heard. */
export function install(ctx) {
  const { root, state, playhead, st, toMidi, M, P, X, Vel, Pr, Sy, F, A, Snd, Ch, G } = ctx;
  const {
    barNo, changeBar, selectedBarsOrNull, selectedBars, draw, showState, say, showPlaying, placeOverlay, playingCopies, mixHeard,
    applyMix,
    finishRecording, chooseOutput
  } = ctx.call;

  // ---- Playing --------------------------------------------------------------------
  //
  // player.js plays the MIDI with MuseScore_General. The MIDI is written from
  // the score with every repeat played out, and `passes` says when each bar
  // sounds on each pass: the notes light up on the second time through too.

  /**
   * toMidi's arguments for what is heard: the score with its repeats played
   * out and its jumps taken; a piece edited in its text, as toMidi plays it
   * (out, when the model reads it; as written otherwise). Play, Save as
   * MIDI and Save the sound all play this, at 100 a quarter when the source
   * sets no tempo.
   */
  const heard = (score) =>
    score
      ? [M.toLilyPond(score, { unfold: true }).source, { bpm: M.DEFAULT_BPM, beat: 4, unfold: false }]
      : [st.text, { bpm: M.DEFAULT_BPM, beat: 4 }];

  /**
   * The MIDI of what is heard: each note at the velocity set for it
   * (velocity.js), the curves drawn played (automation.js), then as it is
   * played (feel.js) — swung and humanized as the meta line asks, on top of
   * those velocities, its rit. and accel. gliding. Play, Save as MIDI and
   * Save the sound all play this; `mix` (Save as MIDI) writes the mixer's
   * volume and pan in too; `practice` transposes it, and sets its speed (a
   * saved file's, when asked: practice.js). `sound` (Save as MIDI, Play to
   * a MIDI device) adds the keyswitches and program changes (sound.js, #670)
   * last, untransposed and unswung, each a little before its note: this
   * browser's synthesizer never gets them — a keyswitch would be a low note.
   */
  const heardMidi = (score, passes = score ? M.playback(score) : [], { mix = null, practice = null, sound = false } = {}) =>
    engraved(score).then((bytes) => {
      const velocities = score ? Vel.applyVelocities(score, bytes) : bytes;
      // Past fifteen channels, two staves may go through one mixer strip: their volume and pan in the file (#389).
      const shared = score && !mix ? X.fileMixLanes(mixHeard(), M.channels(score)) : [];
      const fileMix = mix ?? (shared.length ? mixHeard() : null);
      const curves = score ? A.applyAutomation(score, velocities, { passes, mix: fileMix, mixLanes: mix ? null : shared, volumeMin: X.VOLUME_MIN }) : velocities;
      const graced = score ? G.applyGraces(score, curves, { passes }) : curves;
      const feel = F.feelOf(score ? score.meta : M.readMeta(st.text));
      const felt = F.feel(graced, { score, passes, ...feel });
      const practised = practice ? Pr.applyPractice(felt, practice) : felt;
      return sound && score ? Snd.applySound(score, practised, { passes, early: F.humanizeOf(feel.humanize)?.time ?? 0 }) : practised;
    });

  /** The engraver's MIDI of what is heard, each staff on its own channel (channels.js, #389). */
  function engraved(score) {
    return toMidi(...heard(score)).then((bytes) => Ch.assignChannels(score, bytes));
  }

  // The Playback section's settings, kept from one visit to the next.
  const PLAYBACK = "eui-score-studio-playback";
  const playOption = (name) => root.querySelector(`[data-play="${name}"]`);
  try {
    const kept = JSON.parse(localStorage.getItem(PLAYBACK) || "{}");
    if (kept.rate) playOption("rate").value = kept.rate;
    playOption("metronome").checked = Boolean(kept.metronome);
    playOption("count-in").checked = Boolean(kept.countIn);
    if (playOption("subdivide") && kept.subdivide) playOption("subdivide").value = kept.subdivide;
    if (playOption("accent")) playOption("accent").checked = kept.accent !== false;
  } catch (error) {}
  /** The metronome's first beat of each bar accented (Playback), as it always was unless turned off. */
  const accent = () => playOption("accent")?.checked ?? true;
  root.querySelector("#studio-playback")?.addEventListener("change", (event) => {
    if (event.target.dataset.play === "output") return chooseOutput(event.target);
    if (event.target.dataset.play === "rate" && st.playing?.handle) st.playing.handle.rate = rate();
    try {
      localStorage.setItem(
        PLAYBACK,
        JSON.stringify({ rate: playOption("rate").value, metronome: playOption("metronome").checked, countIn: playOption("count-in").checked, subdivide: playOption("subdivide")?.value, accent: accent() }),
      );
    } catch (error) {}
  });
  const rate = () => Number(playOption("rate")?.value) || 1;

  // Practice (#391): Play transposed, saved files as practised, the loop
  // faster each pass — kept in this browser, like the rest of Playback.
  const PRACTICE = "eui-score-studio-practice";
  const practiceOption = (name) => root.querySelector(`[data-practice="${name}"]`);
  try {
    const kept = JSON.parse(localStorage.getItem(PRACTICE) || "{}");
    for (const [name, value] of Object.entries(kept)) {
      const el = practiceOption(name);
      if (el?.type === "checkbox") el.checked = Boolean(value);
      else if (el) el.value = value;
    }
  } catch (error) {}
  root.querySelector("#studio-playback")?.addEventListener("change", (event) => {
    const name = event.target.dataset?.practice;
    if (!name) return;
    // The audio takes (#390) are sound, not notes: they keep their pitch.
    const takes = st.audio?.mixerTracks().length ? ` ${tr("The audio takes keep their own pitch.")}` : "";
    const how = { how: Pr.transposeText(transposeNow()) };
    if (name === "transpose") say(`${st.playing ? tr("Play transposed: {how}, heard from the next Play.", how) : tr("Play transposed: {how}.", how)}${takes}`);
    try {
      const all = Object.fromEntries([...root.querySelectorAll("[data-practice]")].map((el) => [el.dataset.practice, el.type === "checkbox" ? el.checked : el.value]));
      localStorage.setItem(PRACTICE, JSON.stringify(all));
    } catch (error) {}
  });
  const transposeNow = () => Pr.transposition(practiceOption("transpose")?.value);
  const rampNow = () => Pr.rampOf({ from: practiceOption("from")?.value, step: practiceOption("step")?.value, to: practiceOption("to")?.value, atTarget: practiceOption("at")?.value });
  /** The practice a saved file gets: the speed and the transposition, when Playback asks for it. */
  const exportPractice = () => (practiceOption("exports")?.checked ? { transpose: transposeNow(), tempo: rate() } : null);
  const showRamp = (text) => {
    const out = root.querySelector("[data-practice-now]");
    if (out) out.textContent = text;
  };

  /** A pass of the rising loop is over: the next a step faster, or the end at the target. */
  function rampPass(state, handle) {
    const next = Pr.rampAfter(state.ramp, state.pass);
    if (next.done) {
      stopPlay();
      const text = tr("Practice loop: {percent} % reached after {n} passes.", { percent: next.percent, n: state.pass + 1 });
      showRamp(text);
      return say(text);
    }
    state.pass = next.pass;
    // The audio takes follow on the next tick (audio-ui.js `sync`: a new rate starts them again
    // there). TIME-STRETCH: they follow by playbackRate, their pitch with it (takes.js `scheduleOf`).
    handle.rate = next.percent / 100;
    showRamp(Pr.rampText(state.ramp, state.pass));
  }

  /** Play; pause; play on. A second press while the sounds load gives up. */
  async function togglePlay() {
    const playing = st.playing;
    if (playing?.leadIn) return stopPlay();
    if (playing?.handle) {
      // A take being recorded is not paused: it ends.
      if (st.taking) return stopPlay();
      if (playing.handle.paused) {
        playing.handle.resume();
        playing.next = null;
        say(tr("Playing — Space to pause"));
      } else {
        playing.handle.pause();
        playing.voices?.silence();
        say(tr("Paused — Space to play on, Stop to go back to the start"));
      }
      return showState();
    }
    if (playing) return stopPlay();
    // Inside the click, before anything waits: a browser starts sound only
    // from a gesture, and a gesture does not outlive a download.
    P.unlock();
    // Looped: the loop's bars over and over (set on the MIDI view's ruler,
    // or Play › Loop), else the selected bars when Playback asks for it —
    // recorded into or not. Recorded into or looped, the score plays on past
    // its last note (M.padded).
    // A take is recorded straight through, never looped.
    const looping = !st.taking && (Boolean(st.loopBars) || playOption("loop")?.checked);
    const played = st.score && (st.recording || looping) ? M.padded(st.score) : st.score;
    // The staff recorded into is silent: in this browser it is muted, and a
    // MIDI device (Sound to) is not sent its old notes at all.
    if (st.recording) M.write(played, st.recording.lane, 0, M.barStart(played, M.barsOf(played)), { rest: true });
    const passes = played ? M.playback(played) : [];
    // From the selection's bar (its first pass), or from the start.
    const loopBars = st.taking ? null : (st.loopBars ?? (looping ? selectedBarsOrNull() : null));
    const loop = loopBars && st.score ? loopOf(passes, loopBars) : null;
    if (looping && !loop) say(tr("Select the bars to loop: playing from the start."));
    if (st.recording) st.recording.loop = loop ? loopBars : null;
    const from = changeBar();
    const at = loop ? loop.start : from == null ? 0 : (passes.find((p) => p.bar === from)?.start ?? 0);
    let bytes;
    let sound = null;
    let notes = [];
    try {
      // To a MIDI device (Sound to): the keyswitches and program changes too (#670).
      bytes = await heardMidi(played, passes, { practice: { transpose: transposeNow() }, sound: Boolean(P.outputPort()) });
      // The synthesizer's staves and the own SoundFonts' (#391): in this browser only, not to a MIDI device.
      if (!P.outputPort()) {
        // The built-in instruments too (#1040): those not in the browser yet are waited for while the default
        // sounds load (a first Play) and a moment more; after that their staves play General MIDI until
        // they have come.
        const loading = (f) => say(tr("Loading the sounds… {percent} % (38 MB, once)", { percent: Math.round(100 * f) }));
        if (!P.isReady()) say(tr("Loading the sounds…"));
        sound = await st.instruments.prepare(played, { passes, until: P.isReady() ? null : P.prepare(loading).catch(() => {}), patience: O.PATIENCE });
        ({ bytes, notes } = st.instruments.forSound(bytes, sound));
      }
    } catch (error) {
      return say(error.message ?? String(error), true);
    }
    const state = { handle: null, passes, times: noteTimes(passes), beats: played ? M.beats(played, passes, { subdivide: Number(playOption("subdivide")?.value) || 0 }) : [], loop, next: null, now: [], lit: -1, frame: 0, timer: 0, ticker: 0, leadIn: null, leadTimer: 0 };
    // The loop faster each pass, from its first speed (#391).
    if (practiceOption("ramp")?.checked) {
      if (loop) Object.assign(state, { ramp: rampNow(), pass: 0 });
      else state.unramped = true;
    }
    st.playing = state;
    showState();
    // While it plays: no palette, no comment button over the drawing. Its
    // notes are lit over it as they sound (showPlaying, #689): their copies
    // made now, once, before the music starts — not the score drawn again
    // for each note.
    placeOverlay();
    playingCopies();
    const progress = (f) => st.playing === state && say(tr("Loading the sounds… {percent} % (38 MB, once)", { percent: Math.round(100 * f) }));
    try {
      if (!P.isReady()) say(tr("Loading the sounds…"));
      await P.prepare(progress);
      if (st.playing !== state) return;
      const needsCountIn = (st.recording || st.taking || playOption("count-in")?.checked) && passes.length;
      const needsHighwayLeadIn = !needsCountIn && st.mode === "highway";
      const preloadPaused = needsCountIn || needsHighwayLeadIn;
      // Apply the mixer and preload the MIDI + SoundFont presets into the worklet
      // BEFORE any countdown so starting beat 1 is an instant resume with zero freeze.
      applyMix();
      state.handle = await P.play(bytes, { at, paused: preloadPaused, onStop: () => st.playing === state && stopPlay() });
      if (state.handle && st.playing !== state) state.handle.stop();
      if (!state.handle || st.playing !== state) return;
      const startRate = state.ramp ? Pr.rampPercent(state.ramp, 0) / 100 : rate();
      state.handle.rate = startRate;
      if (needsCountIn) await countIn(state, at);
      else if (needsHighwayLeadIn) await highwayLeadIn(state, at, Math.min(0.4, (state.handle.latency || 0) * startRate));
      if (st.playing !== state) return;
      state.leadIn = null;
      if (preloadPaused) state.handle.resume();
    } catch (error) {
      if (st.playing === state) stopPlay();
      return say(tr("The sounds could not be loaded."), true);
    }
    // Stopped while the music was being started (or the editor gone): it must not play on.
    if (state.handle && st.playing !== state) state.handle.stop();
    if (!state.handle || st.playing !== state) return;
    // To a MIDI device: the keyswitches in effect where the music starts, which a seek passes over (#670).
    if (P.outputPort() && played) {
      state.keyswitches = { times: Snd.keyswitchTimes(played, { passes }), velocity: Snd.optionsOf(played).velocity };
      if (at > 0) chaseKeyswitches(state, at);
    }
    if (state.ramp) showRamp(Pr.rampText(state.ramp, 0));
    if (notes.length) {
      state.voices = new Sy.Scheduler({
        ctx: P.unlock(),
        notes,
        settingsOf: st.instruments.settingsFor(sound),
        destinationOf: (channel) => st.liveMixer?.strips[channel % 16].input ?? P.unlock().destination,
      });
    }
    applyMix();
    // The audio tracks, in time with it.
    st.audio?.startPlayback(state.handle);
    // The padding staff's note, silent.
    if (played !== st.score) {
      state.padChannel = M.channels(played).at(-1).channel;
      P.mute(state.padChannel, true);
    }
    // Built-in instruments still on their way (#1040): said, and said again once they have come.
    const coming = sound?.orchestra?.pending ?? [];
    if (coming.length) {
      sound.orchestra.done.then((came) => came && st.playing === state && say(tr("The built-in sounds are loaded: the next Play uses them.")));
    }
    if (coming.length && !st.recording && !st.taking && !state.unramped) {
      say(tr("Playing with the General MIDI sounds while the built-in ones load ({size} MB, once) — Space to pause", { size: O.megabytes(coming.reduce((sum, i) => sum + i.size, 0)) }));
    } else if (state.unramped) say(tr("Faster each pass plays a loop: set one first (Play ▸ Loop, or the MIDI view's ruler). Playing from the start — Space to pause"));
    else if (!st.recording && !st.taking) say(loop ? tr("Looping the selected bars — Space to pause") : tr("Playing — Space to pause"));
    showState();
    state.timer = setInterval(showProgress, 200);
    state.ticker = setInterval(tick, 25);
    // The MIDI clock sent with the music, when it is on (midi-sync.js).
    ctx.sync?.wake();
    const follow = () => {
      if (st.playing !== state) return;
      light(state.handle.heard);
      state.frame = requestAnimationFrame(follow);
    };
    follow();
  }

  /** After a jump to `sec` (the start, the loop's, a seek): the keyswitches in effect there, again to the MIDI device. */
  function chaseKeyswitches(state, sec) {
    const keys = state?.keyswitches;
    if (keys?.times.length) P.sendKeyswitches(Snd.keysAt(keys.times, sec), keys.velocity);
  }

  /** The selected bars as a loop: from their first pass to the end of that pass through the last; null with none selected. */
  function loopOf(passes, bars = null) {
    if (!bars) {
      try {
        bars = selectedBars();
      } catch (error) {
        return null;
      }
    }
    const first = passes.findIndex((p) => p.bar === bars[0]);
    if (first < 0) return null;
    const last = passes.findIndex((p, k) => k >= first && p.bar === bars[1]);
    return last < 0 ? null : { start: passes[first].start, end: passes[last].end };
  }

  /** One bar of clicks, at the speed of the bar the music starts in; resolves when it is over. */
  function countIn(state, at) {
    const pass = M.passAt(state.passes, at);
    const [num, den] = M.timeAt(st.score, pass.bar);
    const beat = ((M.WHOLE / den) / (M.WHOLE / pass.base)) * (60 / pass.bpm) / (state.ramp ? Pr.rampPercent(state.ramp, 0) / 100 : rate());
    const total = num * beat + 0.05;
    const t0 = P.audioTime() + 0.05;
    for (let k = 0; k < num; k++) P.click(t0 + k * beat, k === 0 && accent());
    state.leadIn = { from: at - total, to: at, startMs: performance.now(), duration: total };
    say(tr("One bar to come in…"));
    return new Promise((resolve) => {
      state.leadTimer = setTimeout(() => {
        state.leadTimer = 0;
        resolve();
      }, total * 1000);
    });
  }

  /**
   * Two-second lead-in for Piano Waterfall / Guitar Hero so notes descend smoothly
   * and audio warms up cleanly. Resolves `earlySec` (the audio output latency)
   * early so `handle.resume()` hands off seamlessly into `handle.heardRaw` right
   * as note 1 reaches the keys — zero freeze at 0.0 s.
   */
  function highwayLeadIn(state, at, earlySec = 0) {
    const duration = 2;
    const wait = Math.max(0.2, duration - earlySec);
    state.leadIn = { from: at - duration, to: at, startMs: performance.now(), duration };
    say(tr("Starting in 2 seconds…"));
    return new Promise((resolve) => {
      state.leadTimer = setTimeout(() => {
        state.leadTimer = 0;
        resolve();
      }, wait * 1000);
    });
  }

  /** Every 25 ms: the loop's jump back, and the metronome's clicks due in the next 120 ms, each once. */
  function tick() {
    const state = st.playing;
    const handle = state?.handle;
    // The audio tracks follow a seek, the loop's jump, a pause, a new speed.
    if (handle) st.audio?.sync(handle);
    if (!handle || handle.paused) return;
    const now = handle.time;
    if (state.loop && now >= state.loop.end - 0.02) {
      handle.time = state.loop.start;
      chaseKeyswitches(state, state.loop.start);
      state.next = null;
      if (state.ramp) rampPass(state, handle);
      return;
    }
    state.voices?.tick(now, handle.rate);
    // A recording always has the metronome.
    if (!(st.recording || playOption("metronome")?.checked) || !state.beats.length) return;
    const beats = state.beats;
    // After a jump — a seek, the loop — the count starts again where the music is.
    const lost = state.next == null || (state.next > 0 && beats[state.next - 1].sec > now + 0.3) || (beats[state.next] && beats[state.next].sec < now - 0.3);
    if (lost) state.next = Math.max(0, beats.findIndex((b) => b.sec >= now - 0.01));
    while (state.next < beats.length && beats[state.next].sec < now + 0.12) {
      const b = beats[state.next++];
      if (b.sec >= now - 0.01) P.click(P.audioTime() + (b.sec - now) / handle.rate, b.down && accent(), b.sub);
    }
  }

  /** Lights the notes that started last, at `sec`; only when they change, over the drawing as it is (#689). */
  function light(sec) {
    const playing = st.playing;
    const k = M.litAt(playing.times, sec, playing.lit);
    if (k === playing.lit) return;
    playing.lit = k;
    playing.now = k < 0 ? [] : playing.times[k].items;
    showPlaying();
  }

  function stopPlay() {
    const playing = st.playing;
    // Where the music got to, for the keys still held when a recording stops.
    const reached = st.recording && playing?.handle ? M.tickAtPlayed(st.score, playing.passes, playing.handle.heard) : null;
    st.playing = null;
    if (playing) {
      clearTimeout(playing.leadTimer);
      clearInterval(playing.timer);
      clearInterval(playing.ticker);
      cancelAnimationFrame(playing.frame);
      playing.voices?.silence();
      if (playing.handle) playing.handle.stop();
      else P.stop(); // still loading: it must not start after all
      if (playing.padChannel != null) P.mute(playing.padChannel, false);
    }
    st.audio?.stopPlayback();
    progress.hidden = true;
    playhead.hidden = true;
    say("");
    if (st.recording) return finishRecording(reached);
    if (st.taking) {
      draw();
      return st.audio.finishTake();
    }
    draw();
  }

  /**
   * The editor is gone (instant navigation): the music, its timers and its
   * frames stop. Unlike Stop, nothing is written — a MIDI recording under
   * way is dropped, the score left as it was saved.
   */
  function endPlayback() {
    const playing = st.playing;
    st.playing = null;
    st.recording = null;
    if (!playing) return;
    clearInterval(playing.timer);
    clearInterval(playing.ticker);
    cancelAnimationFrame(playing.frame);
    playing.voices?.silence();
    playing.handle?.stop();
    if (playing.padChannel != null) P.mute(playing.padChannel, false);
    st.audio?.stopPlayback();
  }
  ctx.ends.push(endPlayback);

  // The bar under the menu: how far the music has played, the bar it is in;
  // a click on it plays from there.
  const progress = document.createElement("div");
  progress.className = "studio-progress";
  progress.hidden = true;
  progress.innerHTML = '<div class="studio-progress-fill"></div><span class="studio-progress-text"></span>';
  root.querySelector(".studio-menubar").after(progress);
  // On a narrow screen the menu bar wraps: the progress bar sticks under it, however tall.
  const menubar = root.querySelector(".studio-menubar");
  const menubarSize = new ResizeObserver(() => root.style.setProperty("--studio-menubar-h", `${menubar.offsetHeight}px`));
  menubarSize.observe(menubar);
  ctx.observers.push(menubarSize);
  progress.addEventListener("click", (event) => {
    const handle = st.playing?.handle;
    if (!handle?.duration) return;
    const rect = progress.getBoundingClientRect();
    const sec = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * handle.duration;
    handle.time = sec;
    chaseKeyswitches(st.playing, sec);
  });

  const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

  function showProgress() {
    const handle = st.playing?.handle;
    if (!handle) return;
    const total = handle.duration || 0;
    const now = Math.min(Math.max(0, handle.time || 0), total);
    progress.hidden = false;
    progress.querySelector(".studio-progress-fill").style.width = total ? `${(100 * now) / total}%` : "0";
    const pass = M.passAt(st.playing.passes, now);
    const bars = pass && st.score ? ` · ${tr("bar {n} of {last}", { n: barNo(pass.bar), last: barNo(M.barsOf(st.score) - 1) })}` : "";
    const times = `${clock(now)} / ${clock(total)}`;
    progress.querySelector(".studio-progress-text").textContent = `${times}${bars}`;
    state.textContent = tr("Playing{bars} · {times} — Space to stop", { bars, times });
  }

  // ---- The loop ---------------------------------------------------------------------
  //
  // The bars played over and over, kept apart from the selection: set on the
  // MIDI view's ruler (a drag, or a click on a bar), or with Play › Loop the
  // selected bars; a click on it, or Play › No loop, takes it away.

  function setLoop(bars) {
    if (bars === undefined || (bars === null && !st.loopBars)) return say(bars === null ? tr("No loop") : tr("Select the bars to loop first"), bars !== null);
    st.loopBars = bars ? [Math.min(...bars), Math.max(...bars)] : null;
    if (st.playing) stopPlay();
    const [a, b] = st.loopBars ?? [];
    const looped = st.loopBars ? (a === b ? tr("bar {n}", { n: barNo(a) }) : tr("bars {a}–{b}", { a: barNo(a), b: barNo(b) })) : "";
    say(st.loopBars ? tr("Loop: {bars}, played over and over (and recorded into). A click on it in the MIDI view's ruler, or Play › No loop, takes it away.", { bars: looped }) : tr("No loop: the music plays on."));
    draw();
  }

  /** When notes start, in seconds, on every pass: [{ sec, items }], in order. */
  function noteTimes(passes) {
    if (!st.score) return [];
    const at = new Map();
    const starts = st.score.staves.map((staff) => M.starts(staff));
    st.items.forEach(({ staff, index, kept, echo }, item) => {
      // What is kept as written (an ossia's notes) is not the model's to light; nor an \\autoChange's rest standing for its note.
      if (kept || echo || st.score.staves[staff].events[index].rest) return;
      for (const sec of G.heardAt(st.score, passes, staff, index, starts[staff][index])) {
        const key = Math.round(sec * 1000);
        if (!at.has(key)) at.set(key, { sec, items: [] });
        at.get(key).items.push(item);
      }
    });
    return [...at.values()].sort((a, b) => a.sec - b.sec);
  }

  return { heardMidi, engraved, playOption, exportPractice, togglePlay, stopPlay, showProgress, setLoop };
}
