// The studio's files (studio.js): a new score from a template, the score's
// properties, a part to print; a file or an example opened (LilyPond,
// MusicXML, MIDI); a link shared; the sound and the picture saved.

// Served immutable: this module's version goes to the ones it loads.
const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);
const { headerField } = await import(`./header-fields.js${V}`);
/** The MP3 and the stems (audio-export.js), loaded the first time one is saved. */
const audioExport = () => import(`./audio-export.js${V}`);
const isMusicXmlName = (name) => /\.(musicxml|mxl|xml)$/i.test(name ?? "");
/** The MIDI file reader, loaded the first time a .mid is opened. */
const midiImport = () => import(`./midi-import.js${V}`);
const isMidiName = (name) => /\.(mid|midi|smf|kar)$/i.test(name ?? "");
/** The polyphonic audio transcriber (Basic Pitch ONNX), loaded on demand. */
const audioImport = () => import(`./audio-import.js${V}`);
/** What the last audio import heard, kept to write it again with other settings (#1213). */
const audioSettings = () => import(`./audio-settings.js${V}`);
/** The sound of another tab (#1243), and the microphone's recorder it goes through, loaded when asked. */
const tabAudio = () => import(`./tab-audio.js${V}`);
const micModule = () => import(`./mic.js${V}`);
const takesModule = () => import(`./takes.js${V}`);
/** Score's transcriber (#1259): a song sent to be written down on a machine of its own. */
const audioSend = () => import(`./audio-send.js${V}`);
const isAudioName = (name) => /\.(mp3|wav|wave|flac|ogg|oga|opus|m4a|aac|webm)$/i.test(name ?? "");

/** A template's name and what it holds (score-model.js's TEMPLATES), in the page's language. */
function templateWords(template) {
  const words = {
    blank: [tr("Blank"), tr("One empty staff")],
    piano: [tr("Piano"), tr("Two staves in a brace")],
    "voice-piano": [tr("Voice and piano")],
    "lead-sheet": [tr("Lead sheet"), tr("A melody, for chord symbols and lyrics")],
    satb: [tr("Choir (SATB)")],
    "satb-piano": [tr("Choir and piano")],
    "string-quartet": [tr("String quartet")],
    "wind-quintet": [tr("Wind quintet")],
    guitar: [tr("Guitar"), tr("Treble clef an octave down")],
    band: [tr("Rock band")],
    drums: [tr("Drum kit"), tr("One drum staff, General MIDI kit")],
  }[template.id] ?? [];
  return { name: words[0] ?? template.name, about: template.about == null ? null : (words[1] ?? template.about) };
}

/** The File menu's dialogs set up; answers what opens, shares and saves files. */
export function install(ctx) {
  const { root, options, sheet, status, st, quantizeBox, loaded, toPdf, download, engine, M, P, X, musicXml } = ctx;
  const { open: openScore, load, refuse, say, mixHeard, soundMidi, instrumentName, edit, barNo } = ctx.call;
  /** Another score in this one's place (the playground): what an import heard is not its own. */
  const open = (...args) => {
    if (!options.onOpen) forgetAudio();
    return openScore(...args);
  };

  // "New…": a dialog to start from a template, its title, key, metre, tempo and bars set.
  const newDialog = root.querySelector("[data-new]");
  const templateBox = newDialog.querySelector("[data-templates]");
  for (const template of M.TEMPLATES) {
    const label = Object.assign(document.createElement("label"), { className: "studio-template" });
    const radio = Object.assign(document.createElement("input"), { type: "radio", name: "template", value: template.id, id: `new-template-${template.id}`, checked: template.id === "piano" });
    const staves = template.staves.map((spec) => instrumentName(spec.name ?? spec.instrument)).filter((name, k, all) => name !== all[k - 1]);
    // The staves named as the score names them.
    const words = templateWords(template);
    label.append(radio, Object.assign(document.createElement("b"), { textContent: words.name }), Object.assign(document.createElement("small"), { textContent: words.about ?? staves.join(", ") }));
    templateBox.append(label);
  }
  for (const close of newDialog.querySelectorAll("[data-new-close]")) close.addEventListener("click", () => newDialog.close());
  const propertiesDialog = root.querySelector("[data-properties]");
  propertiesDialog?.querySelector("[data-properties-close]").addEventListener("click", () => propertiesDialog.close());
  propertiesDialog?.addEventListener("click", (event) => {
    if (event.target === propertiesDialog) propertiesDialog.close();
  });
  newDialog.addEventListener("click", (event) => {
    if (event.target === newDialog) newDialog.close();
  });
  newDialog.querySelector("[data-new-form]").addEventListener("submit", (event) => {
    const form = new FormData(event.target);
    const template = M.TEMPLATES.find((t) => t.id === form.get("template"));
    try {
      const metre = M.metreOf(form.get("time"));
      const score = M.fromTemplate(template.id, {
        title: form.get("title").trim(),
        composer: form.get("composer").trim(),
        key: Number(form.get("key")),
        time: metre.time,
        bpm: Number(form.get("bpm")) || 0,
        bars: Number(form.get("bars")) || 16,
        pickup: M.pickupOf(form.get("pickup") ?? ""),
      });
      score.timeParts = metre.parts;
      open(M.toLilyPond(score).source, tr("A new score: {template}. Press N, then the letters, to write notes.", { template: templateWords(template).name.toLowerCase() }));
    } catch (error) {
      event.preventDefault();
      say(error.message, true);
    }
  });

  // File ▸ Parts…: one staff, written as its player reads it, laid out on its
  // own (#1018): its breaks, staff size, systems a page, spreading and space
  // between systems are the part's alone (score-model.js, setPartBreak and
  // setPartLayout), each an edit of the score: undone, saved and shared with it.
  const partsDialog = root.querySelector("[data-parts]");
  const partsStaff = partsDialog?.querySelector("[data-parts-staff]");
  const partsStatus = partsDialog?.querySelector("[data-parts-status]");
  const partLane = () => Number(partsStaff.value);
  // On a staff of two parts (\\partCombine, #1021) each desk is a part: its lane is the part's.
  const partSource = () => M.toLilyPond(M.partOf(st.score, partLane(), M.partOfLane(st.score, partLane())), { written: true }).source;
  const partName = () => partsStaff.selectedOptions[0]?.textContent ?? "part";
  async function previewPart() {
    await loaded();
    const box = partsDialog.querySelector("[data-parts-preview]");
    try {
      box.innerHTML = engine.svg(partSource(), 560, 5.5, "{}");
    } catch (error) {
      box.textContent = error.message ?? String(error);
    }
  }
  /** The part's own layout shown: its fields, and its breaks, each with a button that takes it away. */
  function showPartLayout() {
    const layout = M.partLayout(st.score, partLane());
    for (const field of partsDialog.querySelectorAll("[data-parts-field]")) {
      const value = layout[field.dataset.partsField];
      if (field.type === "checkbox") {
        // Not set, the part spreads its lines as the score does.
        field.checked = value ?? Boolean(st.score.paper?.evenPages);
        continue;
      }
      // A value the list does not offer (set in the text) is shown too.
      for (const option of field.querySelectorAll("[data-parts-own]")) option.remove();
      if (value != null && ![...field.options].some((option) => option.value === String(value))) {
        const own = new Option(String(value), String(value));
        own.dataset.partsOwn = "";
        field.append(own);
      }
      field.value = value == null ? "" : String(value);
    }
    const list = partsDialog.querySelector("[data-parts-breaks]");
    list.replaceChildren(...Object.entries(layout.breaks).sort(([a], [b]) => Number(a) - Number(b)).map(([bar, kind]) => {
      const n = barNo(Number(bar));
      const item = document.createElement("li");
      const said = kind === "page" ? tr("New page after bar {n}", { n }) : tr("New line after bar {n}", { n });
      const remove = Object.assign(document.createElement("button"), { type: "button", className: "tool", textContent: tr("Remove") });
      remove.dataset.partsRemove = bar;
      remove.setAttribute("aria-label", `${tr("Remove")}: ${said}`);
      item.append(Object.assign(document.createElement("span"), { textContent: said }), remove);
      return item;
    }));
    partsDialog.querySelector("[data-parts-reset]").disabled = !st.score.meta?.parts?.[String(partLane())];
  }
  /** One change to the part's layout, as an edit of the score; a refusal is said in the dialog, and nothing changes. */
  function partEdit(change, said = "") {
    let refusal = "";
    const done = edit((score) => {
      try {
        change(score);
      } catch (error) {
        refusal = error.message ?? String(error);
        throw error;
      }
    });
    // What the editor itself refuses (a piece edited in its text, written pitch) is on its status line.
    partsStatus.textContent = done ? said : refusal || status.textContent;
    partsStatus.classList.toggle("studio-error", !done);
    showPartLayout();
    return done ? previewPart() : undefined;
  }
  function openParts() {
    if (!st.score) return say(tr("A part needs the score tools: this piece is edited in its text."), true);
    // One part a staff — and one a desk, where two share a staff.
    partsStaff.replaceChildren(...M.partList(st.score).map((part) => {
      const known = M.INSTRUMENTS[M.instrumentOf(st.score, part.lane)];
      const unnamed = (known ? instrumentName(known.name) : null) || tr("Staff {n}", { n: part.staff + 1 });
      return new Option(part.name || (part.desk ? `${unnamed} ${part.desk}` : unnamed), String(part.lane));
    }));
    partsStatus.textContent = "";
    showPartLayout();
    partsDialog.showModal();
    return previewPart();
  }
  partsStaff?.addEventListener("change", () => {
    partsStatus.textContent = "";
    showPartLayout();
    return previewPart();
  });
  partsDialog?.querySelector("[data-parts-layout]").addEventListener("change", (event) => {
    const field = event.target.closest("[data-parts-field]");
    if (!field) return;
    const value = field.type === "checkbox" ? field.checked : field.value;
    partEdit((score) => M.setPartLayout(score, partLane(), { [field.dataset.partsField]: value }));
  });
  partsDialog?.querySelector("[data-parts-layout]").addEventListener("click", (event) => {
    const lane = partLane();
    const remove = event.target.closest("[data-parts-remove]");
    if (remove) return partEdit((score) => M.setPartBreak(score, lane, Number(remove.dataset.partsRemove), null));
    if (event.target.closest("[data-parts-reset]")) return partEdit((score) => M.resetPartLayout(score, lane), tr("This part is laid out as the score is."));
    const kind = event.target.closest("[data-parts-break]")?.dataset.partsBreak;
    if (!kind) return undefined;
    const box = partsDialog.querySelector("[data-parts-bar]");
    const n = Number(box.value);
    // The number the score shows: after a pickup, the pickup is bar 0.
    const bar = box.value.trim() === "" || !Number.isInteger(n) ? NaN : n - M.barNumber(st.score, 0);
    const said = kind === "page" ? tr("A new page after bar {n}, in this part alone.", { n }) : tr("A new line after bar {n}, in this part alone.", { n });
    return partEdit((score) => M.setPartBreak(score, lane, bar, kind), said)?.then(() => {
      box.value = "";
    });
  });
  partsDialog?.querySelector("[data-parts-close]").addEventListener("click", () => partsDialog.close());
  partsDialog?.querySelector("[data-parts-ly]").addEventListener("click", () => download(partSource(), `${fileName()} - ${partName()}.ly`, "text/x-lilypond"));
  partsDialog?.querySelector("[data-parts-pdf]").addEventListener("click", () => {
    toPdf(partSource(), `${title()} — ${partName()}`).then((pdf) => download(pdf, `${fileName()} - ${partName()}.pdf`, "application/pdf")).catch((e) => refuse(e));
  });

  // File ▸ Margins and spacing (#1025): the page's margins, the first
  // system's indent and three spaces, each empty for the engraver's default
  // (score-model.js, setPageSpacing). Applied as one edit of the score:
  // undone, saved and shared with it; a refusal is said in the dialog and
  // changes nothing. The preview is the first page: the music engraved at
  // the width the margins leave, placed inside them.
  const spacingDialog = root.querySelector("[data-page-spacing]");
  const spacingStatus = spacingDialog?.querySelector("[data-page-spacing-status]");
  const spacingFields = () => [...(spacingDialog?.querySelectorAll("[data-spacing]") ?? [])];
  /** The fields filled from the score: its values, empty where the default holds, the default shown then. */
  function fillSpacing() {
    const now = M.pageSpacing(st.score);
    for (const field of spacingFields()) {
      const spec = M.PAGE_SPACING.find(([name]) => name === field.dataset.spacing);
      field.value = now[spec[0]] == null ? "" : String(now[spec[0]]);
      field.placeholder = tr("default: {value}", { value: spec[4] });
    }
  }
  /** The first page, its paper's shape, the music inside its margins. */
  async function previewSpacing() {
    await loaded();
    const box = spacingDialog.querySelector("[data-page-spacing-preview]");
    const now = M.pageSpacing(st.score);
    const usual = Object.fromEntries(M.PAGE_SPACING.map((spec) => [spec[0], spec[4]]));
    const mm = (field) => now[field] ?? usual[field];
    const name = String(st.score.paper?.size ?? "a4");
    const sizes = { a4: [210, 297], letter: [215.9, 279.4], a3: [297, 420], a5: [148, 210], legal: [215.9, 355.6], tabloid: [279.4, 431.8] };
    const [w, h] = sizes[name.replace(/landscape$/, "")] ?? sizes.a4;
    const [width, height] = name.endsWith("landscape") ? [h, w] : [w, h];
    // Pixels a millimetre, the page 320 px wide; a staff space is a quarter of the staff size (the staff's height, in points).
    const k = 320 / width;
    const space = ((st.score.paper?.staffSize ?? 20) / 4) * 0.3528 * k;
    const page = document.createElement("div");
    page.className = "studio-spacing-page";
    page.style.width = `${Math.round(width * k)}px`;
    page.style.height = `${Math.round(height * k)}px`;
    const music = document.createElement("div");
    music.className = "studio-spacing-music";
    Object.assign(music.style, { left: `${mm("left") * k}px`, right: `${mm("right") * k}px`, top: `${mm("top") * k}px`, bottom: `${mm("bottom") * k}px` });
    page.append(music);
    try {
      music.innerHTML = engine.svg(M.toLilyPond(st.score).source, Math.max(40, (width - mm("left") - mm("right")) * k), space, "{}");
    } catch (error) {
      music.textContent = error.message ?? String(error);
    }
    box.replaceChildren(page);
  }
  function openSpacing() {
    if (!st.score) return say(tr("Margins and spacing need the score tools: this piece is edited in its text."), true);
    spacingStatus.textContent = "";
    spacingStatus.classList.remove("studio-error");
    fillSpacing();
    spacingDialog.showModal();
    return previewSpacing();
  }
  /** What the fields say set on the score, one edit; a refusal said in the dialog, the fields left as typed. */
  function applySpacing(values) {
    let refusal = "";
    const done = edit((score) => {
      try {
        M.setPageSpacing(score, values);
      } catch (error) {
        refusal = error.message ?? String(error);
        throw error;
      }
    });
    spacingStatus.textContent = done ? tr("Margins and spacing set.") : refusal || status.textContent;
    spacingStatus.classList.toggle("studio-error", !done);
    if (!done) return undefined;
    fillSpacing();
    return previewSpacing();
  }
  spacingDialog?.querySelector("[data-page-spacing-form]").addEventListener("submit", (event) => {
    event.preventDefault();
    applySpacing(Object.fromEntries(spacingFields().map((field) => [field.dataset.spacing, field.value])));
  });
  spacingDialog?.querySelector("[data-page-spacing-defaults]").addEventListener("click", () => {
    applySpacing(Object.fromEntries(spacingFields().map((field) => [field.dataset.spacing, ""])));
  });
  spacingDialog?.querySelector("[data-page-spacing-close]").addEventListener("click", () => spacingDialog.close());
  spacingDialog?.addEventListener("click", (event) => {
    if (event.target === spacingDialog) spacingDialog.close();
  });

  // File ▸ Import audio…: polyphonic Basic Pitch transcription in the browser.
  const audioDialog = root.querySelector("[data-audio-import]");
  const audioForm = audioDialog?.querySelector("[data-audio-import-form]");
  const audioFileLabel = audioDialog?.querySelector("[data-audio-import-file]");
  const audioStatus = audioDialog?.querySelector("[data-audio-import-status]");
  const audioSubmit = audioDialog?.querySelector("[data-audio-import-go]");
  const audioFound = audioDialog?.querySelector("[data-audio-import-found]");
  const audioAgain = audioDialog?.querySelector("[data-audio-import-again]");
  // The app's AI assistant, asked to correct the import (its page's own button: app/scores/show).
  const audioCorrect = audioDialog?.querySelector("[data-audio-import-correct]");
  // Improve with AI (#1242): ticked, the assistant is asked once the score is written (app/scores/show
  // reads the word left in the tab); the choice stays for the next import.
  const audioImprove = audioDialog?.querySelector("[data-audio-import-improve]");
  const audioSeparate = audioDialog?.querySelector("[data-audio-import-separate]");
  // Score's transcriber (#1259), in the app: an effort chosen, or the browser as before.
  const audioEngine = audioDialog?.querySelector("[data-audio-engine]");
  const audioBrowserPart = audioDialog?.querySelector("[data-audio-import-browser]");
  const audioServerNote = audioDialog?.querySelector("[data-audio-import-server-note]");
  const engineChosen = () => (audioEngine && !audioEngine.hidden ? audioForm.elements.namedItem("engine")?.value || "browser" : "browser");
  const showEngine = () => {
    const sent = engineChosen() !== "browser";
    if (audioBrowserPart) audioBrowserPart.hidden = sent;
    if (audioServerNote) audioServerNote.hidden = !sent;
  };
  audioEngine?.addEventListener("change", showEngine);
  /** Each effort's time for a song of `seconds`, said beside it. */
  async function sayEngineTimes(file) {
    const S = await audioSend();
    const seconds = await new Promise((resolve) => {
      const probe = new Audio();
      const url = URL.createObjectURL(file);
      const done = (value) => {
        URL.revokeObjectURL(url);
        resolve(value);
      };
      probe.preload = "metadata";
      probe.addEventListener("loadedmetadata", () => done(Number.isFinite(probe.duration) ? probe.duration : null));
      probe.addEventListener("error", () => done(null));
      probe.src = url;
    }).catch(() => null);
    if (!seconds) return;
    for (const label of audioEngine?.querySelectorAll("[data-audio-engine-time]") ?? []) {
      const minutes = Math.max(1, Math.round(S.estimate(seconds, label.dataset.audioEngineTime) / 60));
      label.textContent = tr("about {minutes} min for this song", { minutes });
    }
  }
  // What the AI is told besides, shown while it is asked: the instruments, and whether to write the chords.
  const audioAsks = audioDialog?.querySelector("[data-audio-import-asks]");
  const showAsks = () => {
    if (audioAsks) audioAsks.hidden = !audioImprove?.checked;
  };
  audioImprove?.addEventListener("change", showAsks);
  const IMPROVE_KEY = "eui-score:audio-improve";
  const IMPROVE_CHOICE = "eui-score:audio-improve-choice";
  const audioTempos = [...(audioDialog?.querySelectorAll("[data-audio-tempo]") ?? [])];
  let pendingAudioFile = null;
  let audioBusy = false;
  // The listening under way, to stop it; null when there is none.
  let audioStop = null;
  // The open score's import, when its settings are what the dialog asks: `audioEntry` while it is known.
  let audioEntry = null;
  let audioRedoing = false;
  const tabStorage = () => {
    try {
      return globalThis.sessionStorage;
    } catch {
      return null;
    }
  };
  function forgetAudio() {
    audioEntry = null;
    audioSettings().then((A) => A.forget(tabStorage())).catch(() => {});
  }
  // The app gave the import a page of its own: what was heard is found again there, before any change.
  const audioReady = options.source == null
    ? Promise.resolve()
    : audioSettings().then((A) => {
      const entry = A.kept(tabStorage(), { path: location.pathname, source: options.source });
      if (!entry) return;
      audioEntry = entry;
      A.keep(tabStorage(), entry);
    }).catch(() => {});

  const setAudioStatus = (text, isError = false) => {
    if (!audioStatus) return;
    audioStatus.textContent = text;
    audioStatus.classList.toggle("studio-error", isError);
  };
  // While it listens, closing stops it and leaves the dialog, for other settings.
  const closeAudioDialog = () => {
    if (audioBusy) return audioStop?.abort();
    pendingAudioFile = null;
    audioDialog?.close();
  };
  for (const close of audioDialog?.querySelectorAll("[data-audio-import-close]") ?? []) close.addEventListener("click", closeAudioDialog);
  audioDialog?.addEventListener("click", (event) => {
    if (event.target === audioDialog && !audioBusy) closeAudioDialog();
  });
  // Escape.
  audioDialog?.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeAudioDialog();
  });

  /** The dialog for a file to import, or (`entry`) for the settings of the one imported. */
  function showAudioDialog(name, entry) {
    audioRedoing = Boolean(entry);
    if (audioFileLabel) audioFileLabel.textContent = name;
    if (audioFound) {
      audioFound.hidden = !entry;
      audioFound.textContent = entry ? tr("Written now: {metre}, {bpm} BPM.", { metre: entry.found.time.join("/"), bpm: entry.found.bpm }) : "";
    }
    if (audioAgain) audioAgain.hidden = !entry;
    for (const button of audioTempos) button.hidden = !entry;
    if (audioCorrect) audioCorrect.hidden = !entry;
    if (audioSubmit) {
      audioSubmit.textContent = entry ? audioSubmit.dataset.again : audioSubmit.dataset.go;
      audioSubmit.disabled = false;
    }
    audioForm.reset();
    for (const [field, value] of Object.entries(entry?.choices ?? {})) {
      const control = audioForm.elements.namedItem(field);
      if (!control || control === audioImprove) continue;
      if (control.type === "checkbox") control.checked = value === "on";
      else control.value = value;
    }
    if (audioImprove) audioImprove.checked = improveChosen();
    // Separated or not, it was heard so: changing it means listening again (#1245).
    if (audioSeparate) audioSeparate.disabled = Boolean(entry);
    // Its settings, written again: the browser's import only.
    if (audioEngine) audioEngine.hidden = Boolean(entry);
    showEngine();
    showAsks();
    setAudioStatus("");
    audioDialog.showModal();
  }

  function askAudioImport(file) {
    if (!audioDialog) return;
    pendingAudioFile = file;
    showAudioDialog(file.name, null);
    if (audioEngine) sayEngineTimes(file).catch(() => {});
  }

  /** File ▸ Audio import settings…: the import's settings, its score written again from what was heard. */
  async function askAudioSettings() {
    if (!audioDialog) return;
    await audioReady;
    if (!audioEntry) {
      // The playground, read again: its draft is still this page's import.
      const A = await audioSettings();
      audioEntry = options.source == null ? A.kept(tabStorage(), { path: location.pathname, source: null }) : null;
    }
    if (!audioEntry) return say(tr("This score was not imported from audio in this tab: File ▸ Import audio… first."), true);
    showAudioDialog(audioEntry.file, audioEntry);
  }

  // File ▸ Import the sound of a tab… (#1243): another tab's sound recorded here, from its first
  // sound to its last, then imported as a file is. Nothing leaves the browser.
  const tabDialog = root.querySelector("[data-tab-audio]");
  const tabStatus = tabDialog?.querySelector("[data-tab-audio-status]");
  const tabStart = tabDialog?.querySelector("[data-tab-audio-start]");
  const tabEnd = tabDialog?.querySelector("[data-tab-audio-stop]");
  // The recording under way: { stream, ctx, rec, blocks, length, heard, timer }; null when there is none.
  let tabRec = null;
  const setTabStatus = (text, isError = false) => {
    if (!tabStatus) return;
    tabStatus.textContent = text;
    tabStatus.classList.toggle("studio-error", isError);
  };
  const showTabButtons = (recording) => {
    if (tabStart) tabStart.hidden = recording;
    if (tabEnd) tabEnd.hidden = !recording;
  };
  /** The recording stopped, the tab no longer shared; answers what it kept. */
  function endTabRecording() {
    const done = tabRec;
    tabRec = null;
    if (!done) return null;
    clearInterval(done.timer);
    done.rec?.stop();
    done.T.closeTab(done.stream);
    done.ctx.close?.().catch(() => {});
    showTabButtons(false);
    return done;
  }
  function askTabAudio() {
    if (!tabDialog) return;
    if (!tabRec) {
      setTabStatus("");
      showTabButtons(false);
    }
    tabDialog.showModal();
  }
  async function startTabRecording() {
    if (tabRec) return;
    // Made inside the click, so that it plays: after the browser's question, it would wait for one.
    const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    const ctx = AudioCtx ? new AudioCtx() : null;
    let stream = null;
    try {
      const [T, Mic] = await Promise.all([tabAudio(), micModule()]);
      if (!ctx) throw new Error(tr("This browser cannot decode audio files."));
      stream = await T.openTab();
      await ctx.resume?.();
      const rate = ctx.sampleRate;
      const recording = { T, stream, ctx, rec: null, blocks: [], length: 0, heard: -1, timer: 0 };
      tabRec = recording;
      showTabButtons(true);
      recording.rec = await Mic.capture(ctx, new MediaStream(stream.getAudioTracks()), ({ samples }) => {
        if (tabRec !== recording) return;
        if (recording.heard < 0 && samples.some((v) => Math.abs(v) >= T.GATE)) recording.heard = recording.length;
        // Nothing kept before the first sound but a margin.
        if (recording.heard < 0) recording.blocks = recording.blocks.slice(-4);
        recording.blocks.push(samples);
        recording.length += samples.length;
        if (recording.heard >= 0 && recording.length - recording.heard >= T.MAX_SECONDS * rate) finishTabRecording();
      });
      const tell = () => {
        if (tabRec !== recording) return;
        if (recording.heard < 0) return setTabStatus(tr("Shared. Play the music in that tab: the recording starts at its first sound."));
        const seconds = Math.floor((recording.length - recording.heard) / rate);
        setTabStatus(tr("Recording the tab… {time} (five minutes at most)", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` }));
      };
      recording.timer = setInterval(tell, 500);
      tell();
      // Sharing stopped from the browser's own bar: what was recorded is imported.
      for (const track of stream.getTracks()) track.addEventListener("ended", () => finishTabRecording());
    } catch (error) {
      if (tabRec) endTabRecording();
      else {
        stream?.getTracks().forEach((track) => track.stop());
        ctx?.close?.().catch(() => {});
      }
      setTabStatus(error?.message ?? String(error), true);
    }
  }
  /** The recording stopped and imported: the audio import's dialog, with it as its file. */
  async function finishTabRecording() {
    const done = endTabRecording();
    if (!done) return;
    const range = done.T.sounding(done.blocks, done.ctx.sampleRate);
    if (!range) return setTabStatus(tr("Nothing was heard from the tab: play the music there, then try again."), true);
    const W = await takesModule();
    const wav = W.encodeWav(done.T.joined(done.blocks, range.from, range.to), done.ctx.sampleRate);
    const now = new Date();
    const name = `${tr("Sound of a tab")} ${String(now.getHours()).padStart(2, "0")}-${String(now.getMinutes()).padStart(2, "0")}.wav`;
    tabDialog?.close();
    askAudioImport(new File([wav], name, { type: "audio/wav" }));
  }
  tabStart?.addEventListener("click", startTabRecording);
  tabEnd?.addEventListener("click", finishTabRecording);
  // Closed or cancelled: the recording is dropped, the tab no longer shared.
  for (const close of tabDialog?.querySelectorAll("[data-tab-audio-close]") ?? []) {
    close.addEventListener("click", () => {
      if (endTabRecording()) setTabStatus("");
      tabDialog.close();
    });
  }
  tabDialog?.addEventListener("cancel", () => {
    if (endTabRecording()) setTabStatus("");
  });

  for (const button of audioTempos) {
    button.addEventListener("click", async () => {
      if (!audioEntry) return;
      const A = await audioSettings();
      const { bpm, time } = audioForm.elements;
      const next = A.tempoTimes(Number(bpm.value) || audioEntry.found.bpm, Number(button.dataset.audioTempo));
      if (next === null) return setAudioStatus(tr("The tempo must be between 30 and 240."), true);
      setAudioStatus("");
      bpm.value = next;
      // The metre found goes with it: a tempo alone would have it found again.
      const metre = audioEntry.found.time.join("/");
      if (time.value === "auto" && [...time.options].some((option) => option.value === metre)) time.value = metre;
    });
  }

  audioCorrect?.addEventListener("click", () => {
    if (audioBusy) return;
    closeAudioDialog();
    root.querySelector('[data-ai-ask="audio"]')?.click();
  });

  function improveChosen() {
    try {
      return globalThis.localStorage.getItem(IMPROVE_CHOICE) === "1";
    } catch {
      return false;
    }
  }

  /**
   * The choice kept for the next import, and the assistant asked for this one when it is ticked,
   * told the instruments and whether to write the chords.
   */
  function askImprove(ticked, { instruments = "", chords } = {}) {
    try {
      globalThis.localStorage.setItem(IMPROVE_CHOICE, ticked ? "1" : "0");
    } catch {}
    const tab = tabStorage();
    try {
      if (ticked) tab?.setItem(IMPROVE_KEY, JSON.stringify({ at: Date.now(), instruments: String(instruments).trim(), chords: chords === "on" }));
      else tab?.removeItem(IMPROVE_KEY);
    } catch {}
  }

  /** What an import wrote, said. */
  function audioSummary(name, result) {
    const left = result.warnings.length ? tr("Left out: {what}.", { what: result.warnings.join("; ") }) : "";
    const summary = tr("{file} transcribed ({notes} notes, {metre}, {bpm} BPM).", { file: name, notes: result.noteCount, metre: result.time.join("/"), bpm: result.bpm });
    return left ? `${summary} ${left}` : summary;
  }

  const foundIn = (result) => ({ bpm: result.bpm, time: result.time, kind: result.kind });

  async function redoAudio(asked) {
    // The separation stays as it was heard (its box is not sent, being disabled).
    const choices = { ...asked, ...(audioEntry.choices?.separate ? { separate: audioEntry.choices.separate } : {}) };
    const [I, A] = await Promise.all([audioImport(), audioSettings()]);
    const result = I.scoreOf(audioEntry.analysis, { ...A.optionsOf(choices), title: title() });
    audioEntry = { ...audioEntry, choices, found: foundIn(result), source: result.source, path: location.pathname };
    A.keep(tabStorage(), audioEntry);
    audioDialog.close();
    askImprove(audioImprove?.checked, choices);
    load(result.source, `${audioSummary(audioEntry.file, result)} ${tr("Undo brings back the score as it was.")}`);
    // The score stays on this page: it is told now.
    root.dispatchEvent(new CustomEvent("eui-score:audio-improve"));
  }

  async function importAudio(file, choices) {
    const name = file.name.replace(/\.[^.]+$/, "");
    const [I, A] = await Promise.all([audioImport(), audioSettings()]);
    const result = await I.fromAudioFile(file, {
      ...A.optionsOf(choices),
      title: name,
      signal: audioStop.signal,
      onProgress: (fraction, stage) => {
        if (stage === "loading") setAudioStatus(tr("Loading the audio transcriber (once)…"));
        else if (stage === "downloading-separator") setAudioStatus(tr("Downloading the voice separator (166 MB, once)… {percent} %", { percent: Math.round(fraction * 100) }));
        else if (stage === "loading-separator") setAudioStatus(tr("Starting the voice separator…"));
        else if (stage === "separating") setAudioStatus(tr("Separating the voice from the rest… {percent} %", { percent: Math.round(fraction * 100) }));
        else if (stage === "transcribing") setAudioStatus(tr("Transcribing audio… {percent} %", { percent: Math.round(fraction * 100) }));
        else if (stage === "drums") setAudioStatus(tr("Listening for drums… {percent} %", { percent: Math.round(fraction * 100) }));
        else if (stage === "quantizing") setAudioStatus(tr("Fitting notes to bars…"));
      },
    });
    const entry = { file: file.name, title: name, analysis: result.analysis, choices, found: foundIn(result), source: result.source, path: options.onOpen ? null : location.pathname };
    A.keep(tabStorage(), entry);
    if (!options.onOpen) audioEntry = entry;
    audioBusy = false;
    pendingAudioFile = null;
    audioDialog.close();
    askImprove(audioImprove?.checked, choices);
    openScore(result.source, `${audioSummary(file.name, result)} ${tr("File ▸ Audio import settings… changes them.")}`);
  }

  /** `file` sent to Score's transcriber at `effort` (#1259), then its page, where the song is written down. */
  async function sendAudio(file, effort) {
    const S = await audioSend();
    const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioCtx) throw new Error(tr("This browser cannot decode audio files."));
    const decode = async (bytes) => {
      const ctx = new AudioCtx();
      try {
        return await ctx.decodeAudioData(bytes);
      } catch {
        throw new Error(tr("This audio file could not be decoded. Try MP3, WAV, OGG or M4A."));
      } finally {
        ctx.close?.().catch(() => {});
      }
    };
    let song;
    try {
      song = await S.sendSong(file, effort, {
        decode,
        signal: audioStop.signal,
        onProgress: (part, stage) => {
          if (stage === "decoding") setAudioStatus(tr("Decoding audio…"));
          else setAudioStatus(tr("Sending the song… {percent} %", { percent: Math.round(part * 100) }));
        },
      });
    } catch (error) {
      if (String(error?.message).startsWith("MAX_SECONDS:")) throw new Error(tr("A song of 10 minutes at most can be sent: cut it shorter."));
      throw error;
    }
    setAudioStatus(tr("Sent. Its page shows it being written down…"));
    pendingAudioFile = null;
    audioDialog.close();
    openSong(song.url);
  }

  // The song being written down (#1259), in a dialog over the score: its page in a
  // frame, which goes on when closed (a notification says when it is ready).
  const songDialog = root.querySelector("[data-song-dialog]");
  const songFrame = songDialog?.querySelector("[data-song-dialog-frame]");
  function openSong(url) {
    if (!songDialog || !songFrame) {
      globalThis.location.assign(url);
      return;
    }
    songDialog.querySelector("[data-song-dialog-page]")?.setAttribute("href", url);
    songFrame.src = `${url}?frame=1`;
    songDialog.showModal();
    // Imports, in the header, counts it on its way (#1265).
    globalThis.euiBell?.();
  }
  // The frame as tall as its page (same site, so it can be measured): the dialog fits
  // the song while it is written, and grows when its score comes.
  let songSizing = null;
  songFrame?.addEventListener("load", () => {
    songSizing?.disconnect();
    songSizing = null;
    const page = songFrame.contentDocument?.querySelector(".frame-main");
    if (!page || typeof ResizeObserver !== "function") return;
    const fit = () => {
      songFrame.style.height = `${Math.ceil(page.getBoundingClientRect().height)}px`;
    };
    songSizing = new ResizeObserver(fit);
    songSizing.observe(page);
    fit();
  });
  songDialog?.querySelector("[data-song-dialog-close]")?.addEventListener("click", () => songDialog.close());
  // Closed, the frame lets the song go: no more events heard for it here.
  songDialog?.addEventListener("close", () => {
    songSizing?.disconnect();
    songSizing = null;
    songFrame?.removeAttribute("style");
    songFrame?.setAttribute("src", "about:blank");
  });

  audioForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (audioBusy || (audioRedoing ? !audioEntry : !pendingAudioFile)) return;
    const engine = engineChosen();
    if (!audioRedoing && engine !== "browser") {
      audioBusy = true;
      audioStop = new AbortController();
      const stopped = audioStop.signal;
      if (audioSubmit) audioSubmit.disabled = true;
      try {
        await sendAudio(pendingAudioFile, engine);
      } catch (error) {
        if (stopped.aborted) setAudioStatus(tr("Stopped: nothing was sent."));
        else setAudioStatus(error?.message ?? String(error), true);
      } finally {
        audioBusy = false;
        audioStop = null;
        if (audioSubmit) audioSubmit.disabled = false;
      }
      return;
    }
    const choices = Object.fromEntries(new FormData(event.target));
    delete choices.engine;
    // Not a setting of the score: kept apart (askImprove).
    delete choices.improve;
    audioBusy = true;
    audioStop = audioRedoing ? null : new AbortController();
    const stopped = audioStop?.signal;
    if (audioSubmit) audioSubmit.disabled = true;
    setAudioStatus(audioRedoing ? tr("Fitting notes to bars…") : tr("Decoding audio…"));
    try {
      await (audioRedoing ? redoAudio(choices) : importAudio(pendingAudioFile, choices));
    } catch (error) {
      if (stopped?.aborted) setAudioStatus(tr("Stopped: nothing was changed."));
      else setAudioStatus(error?.message ?? String(error), true);
    } finally {
      audioBusy = false;
      audioStop = null;
      if (audioSubmit) audioSubmit.disabled = false;
    }
  });

  /** File ▸ Open a file or an example, chosen in `el`: opened, and true; false for any other control. */
  function openChosen(el) {
    if (el.matches('[data-act="example"]') && el.value) {
      const path = `${options.examples ?? "/examples"}/${el.value}/source.ly`;
      el.value = "";
      fetch(path).then((r) => r.text()).then((text) => open(text, tr("Example opened."))).catch(() => say(tr("Could not open that example"), true));
      return true;
    }
    if (el.matches('[data-act="open-audio"]') && el.files?.[0]) {
      const file = el.files[0];
      el.value = "";
      askAudioImport(file);
      return true;
    }
    if (el.matches('[data-act="open"]') && el.files?.[0]) {
      const file = el.files[0];
      el.value = "";
      if (isAudioName(file.name)) {
        askAudioImport(file);
        return true;
      }
      // What another program wrote, read as LilyPond; what it holds that the
      // editor does not write is named, and where the file becomes a score of
      // its own (the app), asked about first.
      const opened = ({ source, warnings }) => {
        const left = warnings.length ? tr("Left out: {what}.", { what: warnings.join("; ") }) : "";
        const said = { file: file.name, left };
        if (left && options.onOpen && !confirm(tr("{file}: {left}\n\nOpen it as a new score anyway?", said))) return say(tr("{file} not opened. {left}", said), true);
        open(source, left ? tr("{file} opened. {left}", said) : tr("{file} opened.", said));
      };
      const failed = (error) => say(error.message ?? String(error), true);
      if (isMidiName(file.name)) {
        // A MIDI file: its tracks as staves, its notes fitted to the Quantize grid.
        const grid = quantizeBox?.value ?? "sixteenth";
        const title = file.name.replace(/\.[^.]+$/, "");
        Promise.all([midiImport(), file.arrayBuffer()]).then(([I, bytes]) => opened(I.fromMidi(new Uint8Array(bytes), { title, grid }))).catch(failed);
        return true;
      }
      if (!isMusicXmlName(file.name)) {
        file.text().then((text) => open(text, tr("{file} opened.", { file: file.name })));
        return true;
      }
      // MusicXML, from MuseScore, Sibelius, Finale or Dorico: read as LilyPond.
      musicXml()
        .then(async (X) => X.fromMusicXML(await X.musicXmlOf(file)))
        .then(opened)
        .catch(failed);
      return true;
    }
    return false;
  }

  /** Copies a link holding the score; where the clipboard is refused, shows it to copy by hand. */
  async function share() {
    const inApp = typeof options.scoreUrl === "string";
    const link = inApp ? new URL(options.scoreUrl, location.origin).href : `${location.origin}${location.pathname}#s=${await M.shareCode(st.text)}`;
    try {
      await navigator.clipboard.writeText(link);
      if (inApp) return say(tr("Link copied: it opens this score for those it is shared with."));
      return say(tr("Link copied: whoever opens it gets this score. It lives in the link, not on the site."));
    } catch (error) {
      say(tr("Copy this link:"));
      const field = Object.assign(document.createElement("input"), { type: "text", value: link, readOnly: true, className: "studio-link" });
      field.setAttribute("aria-label", tr("Link to this score"));
      status.append(" ", field);
      field.select();
    }
  }

  function title() {
    return st.score?.header.title || (headerField(st.text, "title") ?? "score");
  }

  function fileName() {
    return M.fileNameOf(title());
  }

  // ---- Sound and picture, to files ---------------------------------------------------

  /** What is heard on Play — every repeat played out, the muted staves left out — as a WAV file. */
  async function saveWav() {
    let bytes;
    try {
      bytes = await soundMidi();
    } catch (error) {
      return refuse(error);
    }
    const muted = st.score ? M.channels(st.score).filter(({ lane }) => !X.audible(mixHeard(), lane)).map(({ channel }) => channel) : [];
    say(tr("Making the WAV file…"));
    try {
      const wav = await P.renderWav(bytes, { muted, onProgress: (f) => say(tr("Loading the sounds… {percent} % (38 MB, once)", { percent: Math.round(100 * f) })) });
      download(wav, `${fileName()}.wav`, "audio/wav");
      say(tr("{file} saved — {size} MB", { file: `${fileName()}.wav`, size: (wav.size / 1048576).toFixed(1) }));
    } catch (error) {
      say(tr("The WAV file could not be made: {error}", { error: error.message ?? error }), true);
    }
  }

  /** The sound as an MP3, or the stems (a WAV a staff, in a zip): audio-export.js. */
  async function saveSound(kind) {
    let bytes;
    try {
      bytes = await soundMidi();
    } catch (error) {
      return refuse(error);
    }
    const ex = await audioExport();
    const common = { P, midi: bytes, name: fileName(), say, download };
    if (kind === "mp3") {
      const muted = st.score ? M.channels(st.score).filter(({ lane }) => !X.audible(mixHeard(), lane)).map(({ channel }) => channel) : [];
      return ex.saveMp3({ ...common, muted });
    }
    if (!st.score) return say(tr("The stems are made from the score the editor reads; this text holds what it does not edit."), true);
    const tracks = M.channels(st.score);
    // Each staff alone: the others muted, its own mute and every solo let go.
    const alone = (lane) => {
      let mix = X.mixOf(st.score);
      if (lane != null) for (const t of tracks) mix = X.patched(mix, t.lane, { mute: t.lane !== lane, solo: false }) ?? {};
      st.stemMix = lane == null ? null : mix;
    };
    return ex.saveStems({ ...common, tracks, alone });
  }

  /** The score as a picture: SVG as drawn, or PNG at twice its size — on white, in black ink, nothing selected. */
  async function saveImage(png) {
    await loaded();
    const width = Math.max(320, Math.floor(sheet.clientWidth - 2));
    let svg;
    try {
      svg = engine.svg(st.text, width, 8, "{}");
    } catch (error) {
      return refuse(error);
    }
    // A margin all round, as on paper.
    const pad = 24;
    const [, top, inner, innerH] = svg.match(/viewBox="0 (-?\d+) (\d+) (\d+)"/).map(Number);
    const [w, h] = [inner + 2 * pad, innerH + 2 * pad];
    svg = svg
      .replace(/viewBox="[^"]*" width="\d+" height="\d+"/, `viewBox="${-pad} ${top - pad} ${w} ${h}" width="${w}" height="${h}"`)
      .replace("<svg ", '<svg color="#000" style="background:#fff" ')
      .replace("<defs>", `<rect x="${-pad}" y="${top - pad}" width="${w}" height="${h}" fill="#fff"/><defs>`);
    if (!png) return download(svg, `${fileName()}.svg`, "image/svg+xml");
    const picture = new Image();
    picture.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    try {
      await picture.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: w * 2, height: h * 2 });
      const pen = canvas.getContext("2d");
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      download(blob, `${fileName()}.png`, "image/png");
    } finally {
      URL.revokeObjectURL(picture.src);
    }
  }

  return { newDialog, askAudioSettings, askTabAudio, openParts, openSpacing, share, title, fileName, openChosen, saveWav, saveSound, saveImage };
}
