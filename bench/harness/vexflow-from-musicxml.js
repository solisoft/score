// A small MusicXML → VexFlow converter, written for this benchmark (#1105).
//
// VexFlow is a drawing library: it reads no file format and breaks no
// lines — the page using it says which note goes on which stave, where
// each stave sits and which bars share a line. So this file is the "your
// code" part of a VexFlow page, kept as small as the corpus allows. What
// it covers, and nothing more:
//
//   parts and their staves (a piano's two), voices (<backup>/<forward>),
//   notes, chords, rests and whole-bar rests, dots, ties, slurs, beams (as
//   written in the file, else VexFlow's automatic grouping), accidentals
//   (VexFlow's own, from the key), staccato / accent / tenuto, fermatas,
//   mordents, dynamics (as text under the note), clefs, keys and metres
//   at the start of a bar, repeat bar lines, the final bar line, tempo
//   marks, part names, title and composer.
//
// Left out (so missing from the VexFlow captures — the converter's gaps,
// not VexFlow's): hairpins, tuplets, grace notes, voltas, lyrics, chord
// names, clef changes inside a bar, ties and slurs that cross a line break
// (drawn as two halves only for ties), cross-staff beams.
//
// Line breaking: bars are packed greedily, each at its minimum width
// (VexFlow's Formatter) plus a margin, then the line is stretched to the
// width — the plainest way, what a first VexFlow page would do.

const TYPES = { breve: "w", whole: "w", half: "h", quarter: "q", eighth: "8", "16th": "16", "32nd": "32", "64th": "64" };
const ALTER = { "-2": "bb", "-1": "b", 0: "", 1: "#", 2: "##" };
const pitchKey = (pitch) => `${text(pitch, "step").toLowerCase()}${ALTER[Number(text(pitch, "alter") ?? 0)] ?? ""}/${text(pitch, "octave")}`;
const KEYS = { "-7": "Cb", "-6": "Gb", "-5": "Db", "-4": "Ab", "-3": "Eb", "-2": "Bb", "-1": "F", 0: "C", 1: "G", 2: "D", 3: "A", 4: "E", 5: "B", 6: "F#", 7: "C#" };
const CLEFS = { "G2": "treble", "F4": "bass", "C3": "alto", "C4": "tenor", "percussion": "percussion", "G1": "french", "F3": "baritone-f", "C1": "soprano", "C2": "mezzo-soprano", "C5": "baritone-c" };
const REST_KEY = { treble: "b/4", bass: "d/3", alto: "c/4", tenor: "a/3", percussion: "b/4" };
const ARTICULATIONS = { staccato: "a.", accent: "a>", tenuto: "a-", staccatissimo: "av", "strong-accent": "a^" };

const kid = (el, name) => el?.getElementsByTagName(name)[0] ?? null;
const kids = (el, name) => (el ? Array.from(el.children).filter((c) => c.tagName === name) : []);
const text = (el, name) => kid(el, name)?.textContent?.trim() ?? null;

/** The durations a gap of `ticks` divisions is written as, longest first. */
function gapDurations(ticks, divisions) {
  const out = [];
  const units = [["w", 4], ["h", 2], ["q", 1], ["8", 0.5], ["16", 0.25], ["32", 0.125], ["64", 0.0625]];
  let left = ticks / divisions;
  for (const [code, quarters] of units) {
    while (left >= quarters - 1e-9) {
      out.push(code);
      left -= quarters;
    }
  }
  return out;
}

/** The score read: parts, each a list of bars, each bar its staves' voices of events. */
function read(xml, warnings) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const root = doc.documentElement;
  const title = text(kid(root, "work"), "work-title") ?? text(root, "movement-title") ?? "";
  const composer = Array.from(root.getElementsByTagName("creator")).find((c) => c.getAttribute("type") === "composer")?.textContent ?? "";
  const names = {};
  const groups = [];
  let open = null;
  for (const el of Array.from(kid(root, "part-list")?.children ?? [])) {
    if (el.tagName === "score-part") {
      names[el.getAttribute("id")] = text(el, "part-name") ?? "";
      if (open) open.members.push(el.getAttribute("id"));
    } else if (el.tagName === "part-group") {
      if (el.getAttribute("type") === "start") open = { symbol: text(el, "group-symbol") ?? "bracket", members: [] };
      else if (open) {
        groups.push(open);
        open = null;
      }
    }
  }
  const parts = kids(root, "part").map((partEl) => {
    const state = { divisions: 1, fifths: 0, beats: 4, beatType: 4, staves: 1, clefs: ["treble"] };
    const bars = kids(partEl, "measure").map((barEl, barIndex) => readBar(barEl, barIndex, state, warnings));
    return { id: partEl.getAttribute("id"), name: names[partEl.getAttribute("id")] ?? "", staves: state.staves, bars };
  });
  const brace = parts.length === 1 && parts[0].staves === 2;
  return { title, composer, parts, groups, brace };
}

function readBar(barEl, barIndex, state, warnings) {
  const bar = { changes: { clef: [], key: false, time: false }, voices: new Map(), tempo: null, begRepeat: false, endRepeat: false, final: false };
  let cursor = 0;
  let last = new Map(); // voice key → the last note event (for chords)
  const pendingDynamics = new Map(); // staff → texts waiting for the next note
  let length = 0;
  for (const el of Array.from(barEl.children)) {
    switch (el.tagName) {
      case "attributes": {
        if (kid(el, "divisions")) state.divisions = Number(text(el, "divisions"));
        if (kid(el, "staves")) state.staves = Number(text(el, "staves"));
        const key = kid(el, "key");
        if (key) {
          state.fifths = Number(text(key, "fifths") ?? 0);
          bar.changes.key = true;
        }
        const time = kid(el, "time");
        if (time) {
          state.beats = Number(text(time, "beats"));
          state.beatType = Number(text(time, "beat-type"));
          bar.changes.time = true;
        }
        for (const clef of kids(el, "clef")) {
          const staff = Number(clef.getAttribute("number") ?? 1) - 1;
          const sign = text(clef, "sign");
          const name = CLEFS[sign === "percussion" ? sign : `${sign}${text(clef, "line")}`] ?? "treble";
          state.clefs[staff] = name;
          bar.changes.clef[staff] = true;
          if (cursor > 0) warnings.push(`bar ${barIndex + 1}: a clef change inside the bar is put at its start`);
        }
        break;
      }
      case "direction": {
        const staff = Number(text(el, "staff") ?? 1) - 1;
        for (const type of kids(el, "direction-type")) {
          const dyn = kid(type, "dynamics");
          if (dyn && dyn.children[0]) {
            if (!pendingDynamics.has(staff)) pendingDynamics.set(staff, []);
            pendingDynamics.get(staff).push(dyn.children[0].tagName);
          }
          const words = text(type, "words");
          if (words) bar.tempo = { ...(bar.tempo ?? {}), name: words };
          const metronome = kid(type, "metronome");
          if (metronome) bar.tempo = { ...(bar.tempo ?? {}), duration: TYPES[text(metronome, "beat-unit")] ?? "q", bpm: Number(text(metronome, "per-minute")) };
          if (kid(type, "wedge")) warnings.once?.("hairpins");
        }
        break;
      }
      case "backup":
        cursor -= Number(text(el, "duration"));
        break;
      case "forward":
        cursor += Number(text(el, "duration"));
        break;
      case "barline": {
        const repeat = kid(el, "repeat");
        if (repeat?.getAttribute("direction") === "forward") bar.begRepeat = true;
        if (repeat?.getAttribute("direction") === "backward") bar.endRepeat = true;
        if (text(el, "bar-style") === "light-heavy" && !repeat) bar.final = true;
        if (kid(el, "ending")) warnings.once?.("voltas");
        break;
      }
      case "note": {
        if (kid(el, "grace")) {
          warnings.once?.("grace notes");
          break;
        }
        if (kid(el, "time-modification")) warnings.once?.("tuplets (drawn at their plain value)");
        const staff = Number(text(el, "staff") ?? 1) - 1;
        const voiceKey = `${staff}:${text(el, "voice") ?? "1"}`;
        const duration = Number(text(el, "duration") ?? 0);
        const pitch = kid(el, "pitch");
        const isChord = !!kid(el, "chord");
        if (!bar.voices.has(voiceKey)) bar.voices.set(voiceKey, { staff, events: [], at: 0 });
        const voice = bar.voices.get(voiceKey);
        if (isChord && last.get(voiceKey) && pitch) {
          const ev = last.get(voiceKey);
          ev.keys.push(pitchKey(pitch));
          ev.ties.push(readTies(el));
          continue;
        }
        if (voice.at < cursor) {
          for (const code of gapDurations(cursor - voice.at, state.divisions)) voice.events.push({ ghost: true, duration: code });
          voice.at = cursor;
        }
        const rest = kid(el, "rest");
        const wholeBar = rest && (rest.getAttribute("measure") === "yes" || !kid(el, "type"));
        const notations = kid(el, "notations");
        const ev = {
          rest: !!rest,
          wholeBar,
          keys: pitch ? [pitchKey(pitch)] : [],
          duration: wholeBar ? "w" : TYPES[text(el, "type")] ?? "q",
          dots: kids(el, "dot").length,
          stem: text(el, "stem"),
          ties: [readTies(el)],
          slurs: notations ? kids(notations, "slur").map((s) => s.getAttribute("type")) : [],
          articulations: [],
          beams: kids(el, "beam").filter((b) => (b.getAttribute("number") ?? "1") === "1").map((b) => b.textContent.trim()),
          dynamics: pendingDynamics.get(staff) ?? [],
          ticks: duration,
        };
        pendingDynamics.delete(staff);
        if (notations) {
          for (const art of Array.from(kid(notations, "articulations")?.children ?? [])) {
            if (ARTICULATIONS[art.tagName]) ev.articulations.push(ARTICULATIONS[art.tagName]);
          }
          for (const f of kids(notations, "fermata")) ev.articulations.push(f.getAttribute("type") === "inverted" ? "a@u" : "a@a");
          const orn = kid(notations, "ornaments");
          if (kid(orn, "mordent")) ev.ornament = "mordent";
          if (kid(orn, "inverted-mordent")) ev.ornament = "mordentInverted";
          if (kid(orn, "trill-mark")) ev.ornament = "tr";
        }
        voice.events.push(ev);
        voice.at = cursor + duration;
        last.set(voiceKey, ev);
        cursor += duration;
        length = Math.max(length, cursor);
        break;
      }
    }
  }
  bar.key = KEYS[state.fifths] ?? "C";
  bar.time = `${state.beats}/${state.beatType}`;
  bar.clefs = state.clefs.slice(0, state.staves);
  while (bar.clefs.length < state.staves) bar.clefs.push("bass");
  bar.staves = state.staves;
  bar.ticks = Math.max(length, (state.beats * 4 * state.divisions) / state.beatType);
  bar.divisions = state.divisions;
  // Every voice filled to the bar's end, so that the staves line up.
  for (const voice of bar.voices.values()) {
    if (voice.at < bar.ticks && !voice.events.every((e) => e.ghost)) {
      for (const code of gapDurations(bar.ticks - voice.at, state.divisions)) voice.events.push({ ghost: true, duration: code });
    }
  }
  return bar;
}

function readTies(note) {
  const types = kids(note, "tie").map((t) => t.getAttribute("type"));
  return { start: types.includes("start"), stop: types.includes("stop") };
}

/** Engraves `xml` as SVG into `container`; returns what it could not convert. */
export function engrave(VF, xml, container, { width, scale = 1 }) {
  const seen = new Set();
  const warnings = [];
  warnings.once = (what) => {
    if (!seen.has(what)) {
      seen.add(what);
      warnings.push(`not converted: ${what}`);
    }
  };
  const score = read(xml, warnings);
  const W = width / scale;
  const staffList = [];
  score.parts.forEach((part, p) => {
    for (let s = 0; s < part.staves; s++) staffList.push({ part: p, staff: s });
  });
  const nBars = Math.max(...score.parts.map((p) => p.bars.length));
  const hasNames = score.parts.some((p) => p.name) && staffList.length > 2;
  const left = hasNames ? 90 : 20;
  const STAFF_GAP = staffList.length > 4 ? 80 : 100;
  const SYSTEM_GAP = 50;

  // Each bar's notes, built once (VexFlow needs them to measure the bar).
  const built = [];
  for (let b = 0; b < nBars; b++) built.push(buildBar(VF, score, b, staffList));

  // Lines: bars packed at their minimum width.
  const systems = [];
  let line = [];
  let used = 0;
  for (let b = 0; b < nBars; b++) {
    const first = line.length === 0;
    const need = built[b].minWidth + (first ? beginWidth(score, b, b === 0) : 0);
    if (!first && used + need > W - left - 10) {
      systems.push(line);
      line = [];
      used = 0;
      b--;
      continue;
    }
    line.push(b);
    used += need;
  }
  if (line.length) systems.push(line);

  const systemHeight = staffList.length * STAFF_GAP;
  const top = score.title ? 110 : 30;
  const height = top + systems.length * (systemHeight + SYSTEM_GAP) + 20;
  const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
  renderer.resize(width, height * scale);
  const ctx = renderer.getContext();
  ctx.scale(scale, scale);
  if (score.title) {
    ctx.save();
    ctx.setFont("Academico", 26, "bold");
    ctx.fillText(score.title, W / 2 - ctx.measureText(score.title).width / 2, 50);
    ctx.setFont("Academico", 13, "normal");
    if (score.composer) ctx.fillText(score.composer, W - 20 - ctx.measureText(score.composer).width, 85);
    ctx.restore();
  }

  const placed = new Map(); // event → { note, system }
  systems.forEach((bars, sIndex) => {
    const y0 = top + sIndex * (systemHeight + SYSTEM_GAP);
    const begin = beginWidth(score, bars[0], bars[0] === 0);
    const natural = bars.reduce((sum, b) => sum + built[b].minWidth, 0) + begin;
    const last = sIndex === systems.length - 1;
    const stretch = last && natural < (W - left - 10) * 0.6 ? 1 : (W - left - 10) / natural;
    let x = left;
    const firstStaves = [];
    let lastStaves = [];
    bars.forEach((b, i) => {
      const bar = built[b];
      const w = (bar.minWidth + (i === 0 ? begin : 0)) * stretch;
      const staves = staffList.map((st, k) => {
        const src = score.parts[st.part].bars[b];
        const prev = b > 0 ? score.parts[st.part].bars[b - 1] : null;
        const stave = new VF.Stave(x, y0 + k * STAFF_GAP, w);
        if (i === 0 || src.changes.clef[st.staff]) stave.addClef(src.clefs[st.staff]);
        if (i === 0 || (src.changes.key && prev?.key !== src.key)) stave.addKeySignature(src.key);
        if (b === 0 || (src.changes.time && prev?.time !== src.time)) stave.addTimeSignature(src.time);
        if (src.begRepeat) stave.setBegBarType(VF.BarlineType.REPEAT_BEGIN);
        if (src.endRepeat) stave.setEndBarType(VF.BarlineType.REPEAT_END);
        else if (src.final) stave.setEndBarType(VF.BarlineType.END);
        if (k === 0 && src.tempo && (src.tempo.bpm || src.tempo.name)) stave.setTempo(src.tempo, -10);
        stave.setContext(ctx);
        return stave;
      });
      VF.Stave.formatBegModifiers(staves);
      staves.forEach((stave) => stave.draw());
      // All the bar's voices formatted together, so that the staves line up.
      const formatter = new VF.Formatter();
      const all = [];
      staffList.forEach((_, k) => {
        if (bar.voices[k].length) {
          formatter.joinVoices(bar.voices[k]);
          all.push(...bar.voices[k]);
        }
      });
      const justify = Math.min(...staves.map((s) => s.getNoteEndX() - s.getNoteStartX())) - 10;
      if (all.length) formatter.format(all, Math.max(justify, 10));
      staffList.forEach((_, k) => bar.voices[k].forEach((v) => v.draw(ctx, staves[k])));
      bar.beams.forEach((beam) => beam.setContext(ctx).draw());
      bar.events.forEach(([ev, note]) => placed.set(ev, { note, system: sIndex }));
      // Bar lines through the staves of a brace or a group.
      if (score.brace || score.groups.length) {
        new VF.StaveConnector(staves[0], staves[staves.length - 1]).setType(VF.StaveConnector.type.SINGLE_RIGHT).setContext(ctx).draw();
      }
      if (i === 0) firstStaves.push(...staves);
      lastStaves = staves;
      x += w;
    });
    const firstTop = firstStaves[0];
    const firstBottom = firstStaves[staffList.length - 1];
    new VF.StaveConnector(firstTop, firstBottom).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(ctx).draw();
    if (score.brace) new VF.StaveConnector(firstTop, firstBottom).setType(VF.StaveConnector.type.BRACE).setContext(ctx).draw();
    if (score.groups.length) new VF.StaveConnector(firstTop, firstBottom).setType(VF.StaveConnector.type.BRACKET).setContext(ctx).draw();
    if (hasNames) {
      ctx.save();
      ctx.setFont("Academico", 12, "normal");
      staffList.forEach((st, k) => {
        if (st.staff > 0) return;
        const name = score.parts[st.part].name;
        ctx.fillText(name, 4, firstStaves[k].getYForLine(2) + 4);
      });
      ctx.restore();
    }
  });

  // Ties and slurs, now that every note has its place.
  drawCurves(VF, ctx, score, placed, warnings);
  return warnings.filter((w) => typeof w === "string");
}

function beginWidth(score, b, first) {
  const bar = score.parts[0].bars[b];
  const fifths = Math.abs(["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"].indexOf(bar.key) - 7);
  return 40 + fifths * 11 + (first ? 30 : 0);
}

/** A bar's VexFlow voices (per stave), beams and minimum width. */
function buildBar(VF, score, b, staffList) {
  const voices = staffList.map(() => []);
  const beams = [];
  const events = [];
  staffList.forEach((st, k) => {
    const src = score.parts[st.part].bars[b];
    const [beats, beatType] = src.time.split("/").map(Number);
    const clef = src.clefs[st.staff];
    const lanes = Array.from(src.voices.values()).filter((v) => v.staff === st.staff);
    const multi = lanes.length > 1;
    lanes.forEach((lane, laneIndex) => {
      const notes = lane.events.map((ev) => {
        if (ev.ghost) return new VF.GhostNote({ duration: ev.duration });
        const duration = ev.duration + "d".repeat(ev.dots) + (ev.rest ? "r" : "");
        const keys = ev.rest ? [REST_KEY[clef] ?? "b/4"] : ev.keys;
        const opts = { keys, duration, clef, alignCenter: !!ev.wholeBar };
        if (ev.stem === "up" || (!ev.stem && multi && laneIndex === 0)) opts.stemDirection = VF.Stem.UP;
        if (ev.stem === "down" || (!ev.stem && multi && laneIndex > 0)) opts.stemDirection = VF.Stem.DOWN;
        const note = new VF.StaveNote(opts);
        if (ev.wholeBar) note.setIntrinsicTicks(((VF.RESOLUTION ?? 16384) * beats) / beatType);
        if (ev.dots) VF.Dot.buildAndAttach([note], { all: true });
        for (const a of ev.articulations) {
          const art = new VF.Articulation(a);
          if (a === "a@a" || a === "a@u") art.setPosition(a === "a@a" ? VF.Modifier.Position.ABOVE : VF.Modifier.Position.BELOW);
          note.addModifier(art, 0);
        }
        if (ev.ornament) note.addModifier(new VF.Ornament(ev.ornament), 0);
        for (const d of ev.dynamics) {
          const ann = new VF.Annotation(d).setFont("Academico", 14, "bold", "italic").setVerticalJustification(VF.Annotation.VerticalJustify.BOTTOM);
          note.addModifier(ann, 0);
        }
        events.push([ev, note]);
        return note;
      });
      if (!notes.length) return;
      const voice = new VF.Voice({ numBeats: beats, beatValue: beatType }).setMode(VF.Voice.Mode.SOFT);
      voice.addTickables(notes);
      voices[k].push(voice);
      // Beams: as the file writes them; the notes it leaves unmarked get
      // VexFlow's own grouping, run by run.
      let group = null;
      let run = [];
      const auto = () => {
        if (run.length > 1) beams.push(...VF.Beam.generateBeams(run, { groups: VF.Beam.getDefaultBeamGroups(src.time), ...(multi ? { stemDirection: laneIndex === 0 ? VF.Stem.UP : VF.Stem.DOWN } : {}) }));
        run = [];
      };
      lane.events.forEach((ev, i) => {
        const mark = ev.beams?.[0];
        if (!mark) {
          if (!ev.ghost && !group) run.push(notes[i]);
          else if (ev.ghost) auto();
          return;
        }
        auto();
        if (mark === "begin") group = [notes[i]];
        else if (mark === "continue" && group) group.push(notes[i]);
        else if (mark === "end" && group) {
          group.push(notes[i]);
          if (group.length > 1) {
            if (multi) group.forEach((n) => n.setStemDirection(laneIndex === 0 ? VF.Stem.UP : VF.Stem.DOWN));
            beams.push(new VF.Beam(group, !multi));
          }
          group = null;
        }
      });
      auto();
    });
    if (voices[k].length) VF.Accidental.applyAccidentals(voices[k], src.key);
  });
  const formatter = new VF.Formatter();
  const all = [];
  voices.forEach((vs) => {
    if (vs.length) {
      formatter.joinVoices(vs);
      all.push(...vs);
    }
  });
  const minWidth = (all.length ? formatter.preCalculateMinTotalWidth(all) : 40) * 1.15 + 24;
  return { voices, beams, events, minWidth };
}

function drawCurves(VF, ctx, score, placed, warnings) {
  // Walk each part's events in order, per voice, pairing tie and slur ends.
  for (const part of score.parts) {
    const openTies = new Map(); // voiceKey → { from: placed, indexes }
    const openSlurs = new Map();
    for (const bar of part.bars) {
      for (const [voiceKey, lane] of bar.voices) {
        for (const ev of lane.events) {
          if (ev.ghost) continue;
          const here = placed.get(ev);
          if (!here) continue;
          const stops = ev.ties.map((t, i) => (t.stop ? i : -1)).filter((i) => i >= 0);
          const from = openTies.get(voiceKey);
          if (stops.length && from) {
            const n = Math.min(stops.length, from.indexes.length);
            const firstIndexes = from.indexes.slice(0, n);
            const lastIndexes = stops.slice(0, n);
            if (from.at.system === here.system) {
              new VF.StaveTie({ firstNote: from.at.note, lastNote: here.note, firstIndexes, lastIndexes }).setContext(ctx).draw();
            } else {
              new VF.StaveTie({ firstNote: from.at.note, lastNote: null, firstIndexes, lastIndexes: firstIndexes }).setContext(ctx).draw();
              new VF.StaveTie({ firstNote: null, lastNote: here.note, firstIndexes: lastIndexes, lastIndexes }).setContext(ctx).draw();
            }
            openTies.delete(voiceKey);
          }
          const starts = ev.ties.map((t, i) => (t.start ? i : -1)).filter((i) => i >= 0);
          if (starts.length) openTies.set(voiceKey, { at: here, indexes: starts });
          if (ev.slurs.includes("stop") && openSlurs.has(voiceKey)) {
            const start = openSlurs.get(voiceKey);
            if (start.system === here.system) new VF.Curve(start.note, here.note, {}).setContext(ctx).draw();
            else warnings.once("slurs across a line break");
            openSlurs.delete(voiceKey);
          }
          if (ev.slurs.includes("start")) openSlurs.set(voiceKey, here);
        }
      }
    }
  }
}
