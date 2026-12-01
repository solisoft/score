// The model written as LilyPond (`toLilyPond`): notes and everything on
// them, what is not notation kept in the text, the overrides kept as
// written, the lines of chord names, a figured bass and the marks.
//
// One of the modules score-model.js gathers (#1101): a module only imports
// the ones under it, in this order — music, score, write, parts, read, play
// (what score-model-lite.js gathers for a page that reads and plays a
// score), then layout, staves, edit, perform (the editor's). The modules
// were cut out of one file by section, each declaration kept beside what
// uses it lowest down; no DOM in any of them.

const V = new URL(import.meta.url).search;
const [
  {
    tr,
  },
  {
    ARPEGGIO_STYLES, BREATHS, CLEFS, DEFAULT_BPM, DYNAMICS, HAIRPIN_WORDS, NAMED_AFTER_TWEAK, NAMES, NATURAL, PEDALS,
    SCRIPTS, TREMOLO_PAIRS, WHOLE, barAt, barStart, fifthsOf, followHeads, isChords, isDrums, isFigures, isLower,
    keyChanges, keyOf, midiKey, moveGraceTo, notated, pedalled, spellPitch, staffKeyAt, starts, ticksOf,
    transposePitch, tupletGroup, upperOf,
  },
  {
    barLength, barsOf, changeAt, isBareRest, isOddBar, keyText, lengthOf, makeEvent, newId, nextBarLine,
    pickupText, pieces, spellDuration, tempoMarks, timeAt,
  },
] = await Promise.all([
  import(`./words.js${V}`),
  /** @type {Promise<typeof import("./model-music.js")>} */ (import(`./model-music.js${V}`)),
  /** @type {Promise<typeof import("./model-score.js")>} */ (import(`./model-score.js${V}`)),
]);

/** `^` for a line forced over (1), `_` under (-1), nothing for the engraver's choice. */
function side(dir) {
  return dir > 0 ? "^" : dir < 0 ? "_" : "";
}

// What holds from the event it is written on until it changes, and its value
// before any: an ottava (`ev.ottava`), the stems (`ev.stemDir`: 1 \\stemUp,
// -1 \\stemDown, 0 \\stemNeutral), the beaming (`ev.noAutoBeam`: true
// \\autoBeamOff, false \\autoBeamOn), how two parts on one staff are set
// (`ev.combineMode`, see COMBINE_MODES: \\partCombineApart and its kin, on a
// \\partCombine staff's part I). An event without one carries no field.
export const MARKERS = { ottava: 0, stemDir: 0, noAutoBeam: false, combineMode: "automatic" };

/** Marker `field` in force at event `i` of a lane. */
export function markerAt(staff, i, field) {
  for (let k = Math.min(i, staff.events.length - 1); k >= 0; k--) if (staff.events[k][field] != null) return staff.events[k][field];
  return MARKERS[field];
}

/** The staff event `ev` of lane `s` is drawn on, by its id: null for its own (or one the score lacks). */
export function crossOf(score, s, ev) {
  if (!ev?.cross) return null;
  const own = score.staves[upperOf(score, s)]?.id;
  if (!own || ev.cross === own) return null;
  return staffLanes(score).some((u) => score.staves[u].id === ev.cross) ? ev.cross : null;
}

/**
 * Whether events `i` and `i + 1` of `staff` are a tremolo between two
 * notes (`\\repeat tremolo 4 { c16 e }`, #1039): the first says the strokes
 * (`tremPair`: 8, 16 or 32), the second that it ends one ("end"), and they
 * are two notes of the same plain value, longer than a stroke.
 */
export function tremoloPairAt(staff, i) {
  const [a, b] = [staff.events[i], staff.events[i + 1]];
  if (!a || !b || !TREMOLO_PAIRS.includes(a.tremPair) || b.tremPair !== "end") return false;
  if (a.rest || b.rest || a.tuplet || b.tuplet || a.scale || b.scale || a.dots || b.dots || a.base !== b.base) return false;
  if (a.graces.length || b.graces.length || a.afterGraces?.length || b.afterGraces?.length || a.tremolo || b.tremolo || a.tie) return false;
  return a.tremPair > a.base && a.base >= 2;
}

// A staff's words are sung to one of its voices: the first, or the voice its
// first lane's `lyricsVoice` names (2 to 4) — an alto's words under the
// alto's notes, `\new Lyrics \lyricsto "alto"`. `lyricsName` keeps the name
// the source gave that voice; the editor makes one up otherwise.

/** The voice the staff of lane `s` sings its words to: 1 to 4. */
export function lyricsVoiceOf(score, s) {
  return score.staves[upperOf(score, s)]?.lyricsVoice ?? 1;
}

/** The lane the words of the staff of lane `s` go under, or −1 when that voice is gone. */
export function lyricsLane(score, s) {
  return laneOfVoice(score, s, lyricsVoiceOf(score, s));
}

/** The name `\lyricsto` sings to on the staff of lane `s`: the source's, or one made of the staff's place. */
function lyricsName(score, s) {
  const staff = score.staves[upperOf(score, s)];
  return staff.lyricsName || `staff${staffNumber(score, s) + 1}voice${lyricsVoiceOf(score, s)}`;
}

/** Event `ev`'s syllable of verse `verse` (1 the first), or null. */
export function syllableOf(ev, verse = 1) {
  return (verse === 1 ? ev.lyric : ev.verses?.[verse - 2]) ?? null;
}

/** How many verses staff `staff` sings: its last verse with a syllable in it. */
export function versesOf(staff) {
  let n = 0;
  for (const ev of staff.events) {
    if (ev.lyric) n = Math.max(n, 1);
    (ev.verses ?? []).forEach((syl, k) => {
      if (syl) n = Math.max(n, k + 2);
    });
  }
  return n;
}

// ---- Ranges ---------------------------------------------------------------------

/** Events `a`…`b` of staff `s`, for a clipboard: content and duration, and the ticks they span. */
export function copy(score, s, a, b) {
  const staff = score.staves[s];
  const events = staff.events.slice(Math.min(a, b), Math.max(a, b) + 1);
  if (events.some((ev) => ev.tuplet)) throw new Error(tr("Triplets and other tuplets cannot be copied yet: leave them out of the selection."));
  const clip = events.map((ev) => ({ content: { ...structuredClone(ev), id: undefined }, ticks: ticksOf(ev) }));
  // What holds where the copy starts (an ottava begun before it, the stems) goes with it.
  for (const field of Object.keys(MARKERS)) {
    const held = markerAt(staff, Math.min(a, b), field);
    if (clip[0].content[field] == null && held !== MARKERS[field]) clip[0].content[field] = held;
  }
  return clip;
}
const VOICE_NAMES = ["One", "Two", "Three", "Four"];

/** The voice lane `s` is, 1 to 4. */
export function voiceOf(score, s) {
  return score.staves[s]?.voice ?? 1;
}

/** The lanes of the staff of lane `s`, voice 1 first. */
export function voiceLanes(score, s) {
  const u = upperOf(score, s);
  const lanes = [u];
  while (isLower(score, lanes.length + u)) lanes.push(lanes.length + u);
  return lanes;
}

/** The lane of voice `voice` on the staff of lane `s`, or −1. */
export function laneOfVoice(score, s, voice) {
  return voiceLanes(score, s)[voice - 1] ?? -1;
}

/** Each staff's first lane, in order. */
export function staffLanes(score) {
  return score.staves.map((_, s) => s).filter((s) => !isLower(score, s));
}

/** Which staff lane `s` is on, counted from 0. */
export function staffNumber(score, s) {
  return staffLanes(score).indexOf(upperOf(score, s));
}

/**
 * The changes of metre staff `s` writes, [{ bar, time, parts }]: the
 * score's, or its own (`staff.times`) when it changes metre apart from the
 * others — bars as long as theirs, 6/8 beside 3/4.
 */
export function timeChanges(score, s) {
  const staff = score.staves[upperOf(score, s)];
  if (staff?.times) return staff.times;
  return (score.changes ?? []).filter((c) => c.time).map((c) => ({ bar: c.bar, time: c.time, ...(c.parts ? { parts: c.parts } : {}) }));
}

/** A bar of another voice is written when something in it is: a note, or a rest with a mark. */
export function sounding(events) {
  return events.some((ev) => !ev.rest || ev.dynamic || ev.hairpin || ev.hairpinEnd || ev.texts.length || ev.chord || ev.arts.length || ev.graces?.length || pedalled(ev) || (ev.spacer && ev.voiced));
}

// ---- LilyPond ---------------------------------------------------------------------

export const quote = (text) => `"${String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Words above or below a note: a plain string, or \\markup in italics, bold, or both. */
function wordsText(t) {
  // Words in several faces, or with a sign among them: their markup as the text wrote it (#1039).
  if (t.markup) return t.markup;
  const styles = (t.bold ? "\\bold " : "") + (t.italic ? "\\italic " : "");
  return styles ? `\\markup ${styles}${quote(t.text)}` : quote(t.text);
}

export function eventText(ev, beam = "", pair = 0, wholeBar = false) {
  // cis! and cis?: the accidental printed whatever the key says, or in parentheses.
  const reminder = (p) => (p.drum ? "" : (ev.forced ?? []).includes(p.d) ? "!" : (ev.cautionary ?? []).includes(p.d) ? "?" : "");
  const bare = (p) => p.drum ?? spellPitch(p.d, p.alter);
  const head = (p) => bare(p) + (ev.rest ? "" : reminder(p));
  const notes = (pitches, at = head) => (pitches.length === 1 ? at(pitches[0]) : `<${pitches.map(at).join(" ")}>`);
  // What is kept as written (\\override …), then the stems and the beaming switched, a text span's words.
  let out = ev.before?.length ? `${ev.before.join(" ")} ` : "";
  // An arpeggio drawn another way: said before its chord, and unsaid after it (see below).
  const arpeggio = ev.arpeggio && !ev.rest && ARPEGGIO_STYLES[ev.arpStyle] ? ARPEGGIO_STYLES[ev.arpStyle] : null;
  if (arpeggio) out += `\\${arpeggio} `;
  out += ev.stemDir != null ? `${["\\stemDown", "\\stemNeutral", "\\stemUp"][Math.sign(ev.stemDir) + 1]} ` : "";
  if (ev.noAutoBeam != null) out += ev.noAutoBeam ? "\\autoBeamOff " : "\\autoBeamOn ";
  if (ev.spanStart) out += `\\override TextSpanner.bound-details.left.text = ${quote(ev.spanStart)} `;
  // An ottava line starts (or ends) before the note, its grace notes too.
  if (ev.ottava != null) out += `\\ottava #${ev.ottava} `;
  // Fingerings and string numbers: a chord's in it, by its note; the others after the value.
  const fingers = ev.rest || ev.pitches.some((p) => p.drum) ? [] : ev.fingers ?? [];
  const fingerText = (f) => (f.circled ? `\\${f.text}` : `${f.dir < 0 ? "^" : f.dir > 0 ? "_" : "-"}${f.text}`);
  // A post-event written with its \\tweak, as the text wrote it: -\\tweak color #red ->.
  const tw = (on, text) => {
    const t = (ev.tweaks ?? []).find((x) => x.on === on);
    if (!t) return text;
    return `${t.lead}${t.text} ${t.lead !== "-" && /^[-^_]/.test(text) ? text.slice(1) : text}`;
  };
  const onHead = (p) => (ev.pitches.length > 1 ? fingers.filter((f) => f.head === p.d && ev.pitches.find((q) => q.d === f.head) === p) : []);
  // `\\harmonic`: a diamond head (#433), in a chord on its note, else after the value.
  const harmonic = (p) => !ev.rest && !p.drum && (ev.harmonics ?? []).includes(p.d);
  // Inside a chord, a note's string comes before its finger.
  const headMarks = (p) => (harmonic(p) ? "\\harmonic" : "") + onHead(p).sort((x, y) => Number(y.circled) - Number(x.circled)).map(fingerText).join("");
  const loose = fingers.filter((f) => !ev.pitches.some((p) => onHead(p).includes(f)));
  // A grace note with its fingering: c8-2, <c-1 e-3>8 — in braces, \grace { c8-2 }.
  const graceText = (g) => {
    const marks = g.fingers ?? [];
    const own = (p) => (g.pitches.length > 1 ? marks.filter((f) => f.head === p.d).map(fingerText).join("") : "");
    const heads = g.pitches.length > 1 ? `<${g.pitches.map((p) => bare(p) + own(p)).join(" ")}>` : bare(g.pitches[0]);
    const loose = marks.filter((f) => g.pitches.length === 1 || !g.pitches.some((p) => p.d === f.head));
    return heads + g.base + ".".repeat(g.dots) + loose.map(fingerText).join("") + (g.tie ? "~" : "");
  };
  // (Before a rest too, as a text may write them: \\grace c''8 r4.)
  if (ev.graces.length) {
    const graces = ev.graces.map(graceText);
    const bare1 = graces.length === 1 && !ev.graces[0].fingers?.length && !ev.graces[0].tie;
    out += `\\${ev.grace ?? "grace"} ${bare1 ? graces[0] : `{ ${graces.join(" ")} }`} `;
  }
  // How the two parts of a \\partCombine are set from this note on: right before it, after its grace notes.
  if (COMBINE_MODES[ev.combineMode]) out += `\\partCombine${COMBINE_MODES[ev.combineMode]} `;
  // Where the note itself starts in what is written.
  const noteAt = out.length;
  const after = !ev.rest && ev.afterGraces?.length ? ev.afterGraces.map(graceText) : null;
  if (after) out += `\\afterGrace ${ev.afterAt != null && ev.afterAt !== AFTER_GRACE_AT ? `${afterFraction(ev.afterAt)} ` : ""}`;
  out += ev.rest ? (ev.spacer ? "s" : wholeBar ? "R" : "r") : ev.pitches.length > 1 ? `<${ev.pitches.map((p) => head(p) + headMarks(p)).join(" ")}>` : notes(ev.pitches);
  // One of a tremolo's two notes is written as a stroke: \\repeat tremolo 4 { c16 e16 } (see barTexts).
  out += pair ? String(pair) : ev.base + ".".repeat(ev.dots);
  if (ev.tremolo && !ev.rest && !pair) out += `:${ev.tremolo}`;
  out += beam;
  if (ev.pitches.length === 1 && harmonic(ev.pitches[0])) out += "\\harmonic";
  if (ev.tie && !ev.rest) out += tw("tie", "~");
  // A slur written over (^) or under (_) keeps its side (#467); `(` leaves it to the engraver.
  if (ev.slurStart) out += tw("slur", `${side(ev.slurDir)}(`);
  if (ev.slurEnd) out += ")";
  if (ev.phraseEnd && !ev.rest) out += "\\)";
  if (ev.phraseStart && !ev.rest) out += tw("phrase", `${side(ev.phraseDir)}\\(`);
  if (ev.dynamic) out += tw("dynamic", `\\${ev.dynamic}`);
  if (ev.hairpinEnd) out += tw("hairpinEnd", "\\!");
  if (ev.hairpin) out += tw("hairpin", HAIRPIN_WORDS.includes(ev.hairpinWords) ? `\\${ev.hairpinWords}` : ev.hairpin === "<" ? "\\<" : "\\>");
  // Each above (^) or below (_) when it was written so, else where the engraver puts it.
  for (const a of ev.arts) {
    // After a \\tweak the engraver reads -- -^ and -_ by their names only (#1020).
    const named = NAMED_AFTER_TWEAK.includes(a) && (ev.tweaks ?? []).some((x) => x.on === `art:${a}`);
    const text = named ? `\\${a}` : SCRIPTS[a] ?? "";
    const dir = ev.artDirs?.[a];
    out += tw(`art:${a}`, !text || !dir ? text : `${dir < 0 ? "^" : "_"}${text.startsWith("-") ? text.slice(1) : text}`);
  }
  out += loose.map((f) => (f.circled ? fingerText(f) : tw(`finger:${f.text}`, fingerText(f)))).join("");
  if (ev.chord) out += tw(`text:${ev.chord}`, `^${quote(ev.chord)}`);
  if (ev.fret && !ev.rest) out += `${ev.fretBelow ? "_" : "^"}\\markup \\fret-diagram ${quote(fretVerbose(ev.fret))}`;
  for (const t of ev.texts) out += tw(`text:${t.text}`, `${t.dir > 0 ? "_" : "^"}${wordsText(t)}`);
  if (ev.arpeggio && !ev.rest) out += tw("arpeggio", "\\arpeggio");
  if (ev.gliss && !ev.rest) out += tw("gliss", "\\glissando");
  // Let go before pressed again, when a note has both.
  if (ev.pedalOff) out += tw("pedalOff", "\\sustainOff");
  if (ev.pedalOn) out += tw("pedalOn", "\\sustainOn");
  // The sostenuto and the soft pedal, each let go before it is pressed again.
  for (const pedal of Object.values(PEDALS)) {
    if (ev[pedal.off]) out += `\\${pedal.release}`;
    if (ev[pedal.on]) out += `\\${pedal.press}`;
  }
  // What LilyPond reads as commands after the note: a tie let ring or repeated, a text span, a breath.
  if (ev.lv && !ev.rest) out += tw("lv", "\\laissezVibrer");
  if (ev.repeatTie && !ev.rest) out += tw("repeatTie", "\\repeatTie");
  if (ev.spanEnd) out += "\\stopTextSpan";
  if (ev.spanStart != null) out += tw("spanStart", "\\startTextSpan");
  if (after) out += ` { ${after.join(" ")} }`;
  // \\crossStaff takes its note in braces: what is written before the note stays outside them.
  if (ev.crossStem && !ev.rest) {
    out = `${out.slice(0, noteAt)}\\crossStaff { ${out.slice(noteAt)} }`;
  }
  if (BREATHS.includes(ev.breath)) out += ` \\${ev.breath}`;
  // The style holds until another is said: the chords after this one are rolled as usual again.
  if (arpeggio) out += " \\arpeggioNormal";
  return out;
}

/**
 * Which notes take no syllable of their own: a note tied from the one
 * before, and every note after the first under a slur — LilyPond's
 * melismata, which eui-score follows when it sets \addlyrics.
 */
export function melismata(staff) {
  let tied = false;
  let slur = false;
  return staff.events.map((ev) => {
    if (ev.rest) {
      tied = false;
      return true;
    }
    const continuation = tied || (slur && !ev.slurStart);
    tied = ev.tie;
    if (ev.slurStart) slur = true;
    if (ev.slurEnd) slur = false;
    return continuation;
  });
}

function lyricText(staff, verse = 1) {
  const words = [];
  const skip = melismata(staff);
  const written = (l) => {
    // A syllable written as markup (a Roman numeral's \\rN { V 6 5 }, #1039): as the text wrote it.
    const text = l.markup ? l.markup : /^[\p{L}\p{N}'’.,!?;:]+$/u.test(l.text) ? l.text : quote(l.text);
    return text + (l.hyphen ? " --" : "") + (l.extend ? " __" : "");
  };
  for (const [i, ev] of staff.events.entries()) {
    if (!skip[i]) {
      const l = syllableOf(ev, verse);
      if (l) {
        words.push(written(l));
      } else {
        words.push("_");
      }
    }
  }
  // The words written past the last note follow the last one sung, where the text had them.
  const tail = staff.lyricTails?.[verse] ?? [];
  while (words.length && words[words.length - 1] === "_") words.pop();
  words.push(...tail.map(written));
  // A verse with no words before one that has some keeps its line.
  return words.length ? words.join(" ") : "_";
}

/**
 * The score as LilyPond, absolute pitches, a bar check at every bar line.
 * `items` maps each note and rest, in the order eui-score numbers them, to
 * its lane and event. `open` lists bars of other voices to write even when
 * they hold only rests — where the page is writing in them — as
 * `[{ staff: lane, bar }]`. `unfold` plays every repeat out, for the MIDI:
 * no repeat signs, the bars in the order they sound (see `playOrder`).
 */
export function toLilyPond(score, { open = [], unfold = false, written = null, shifted = false } = {}) {
  // A staff's own \\transposition (#1023): its notes written from there on as its player reads them.
  // `written` false: the score as it sounds, for the concert-pitch view; true: View ▸ Written pitch.
  const text = !shifted && written !== false ? textScore(score, written === true) : null;
  if (text) return toLilyPond(text, { open, unfold, written, shifted: true });
  const items = [];
  const header = Object.entries(score.header).filter(([, v]) => v).map(([k, v]) => `${k} = ${quote(v)}`).join(" ");
  const repeats = score.repeats ?? [];
  // A staff's words sung to a lower voice: a Lyrics line beside the staves, so inside << >>.
  let lyricsTo = false;
  // The music of the variables a \\partCombine names, written before the score.
  const partDefs = [];
  const music0 = firstMusic(score);
  const staves = staffLanes(score).map((s) => {
    const staff = score.staves[s];
    // A staff kept as written: its text, its notes numbered as the engraver numbers them there.
    if (staff.rawPart) return "";
    if (staff.raw != null) {
      items.push(...(staff.rawItems ?? []).map((drawn) => (drawn ? { kept: true } : { kept: true, spacer: true })));
      return staff.raw;
    }
    const upper = staffBars(score, staff, s);
    if (staff.chords || staff.figures) {
      // A line of chord names or a figured bass: its bars, the metre and the repeats left to the music's staves.
      for (const bar of upper) items.push(...bar.items);
      const texts = upper.map((bar, b) => oddStart(score, b, true) + bar.text + oddEnd(score, b));
      const kept = staff.withMore ? ` \\with { ${staff.withMore} }` : "";
      const line = staff.chords ? `\\new ChordNames${kept} \\chordmode` : `\\new FiguredBass${kept} \\figuremode`;
      return `${line} {\n  ${unfold ? playedOut(score, s, texts) : checked(texts)}\n}`;
    }
    // The other voices, each its bars: a bar is written in voices up to the
    // last that sounds there (or that the page writes in), those before it as they are.
    // Two parts on one staff: part II is written after part I, whole (see below).
    const partII = staff.combine ? laneOfVoice(score, s, 2) : -1;
    const others = partII >= 0 ? [] : voiceLanes(score, s).slice(1).map((lane) => ({ lane, bars: staffBars(score, score.staves[lane], lane) }));
    const voicesIn = (b) => {
      // A bar of cue notes keeps the rests of the part beside them.
      const cueBar = upper[b]?.events.length > 0 && upper[b].events.every((ev) => ev.cue);
      const shown = (o) => o.bars[b] && (sounding(o.bars[b].events) || open.some((x) => x.staff === o.lane && x.bar === b) || cueBar);
      let last = others.length - 1;
      while (last >= 0 && !shown(others[last])) last--;
      return others.slice(0, last + 1).map((o) => o.bars[b]);
    };
    const top = s === music0;
    // Words sung to a lower voice (\lyricsto): the staff's voices are written
    // whole, side by side, that voice named — LilyPond's lyrics follow one voice.
    const sungLane = lyricsLane(score, s);
    const spread = Boolean(staff.combine || staff.autoChange);
    const toVoice = !spread && !unfold && sungLane > s && versesOf(score.staves[sungLane]) > 0;
    if (toVoice) lyricsTo = true;
    // Under \compressMMRests, bars of rest side by side are written R1*n: gathered.
    const gathered = !toVoice && !spread && !unfold && score.compress ? restRuns(score, upper, voicesIn, repeats, (b) => (staff.ossias ?? []).some((o) => b >= o.bar && b < o.bar + o.bars)) : [];
    const fromItem = items.length;
    const bars = upper.map((bar, b) => {
      const broken = top && b > 0 ? { line: "\\break ", page: "\\pageBreak " }[(score.breaks ?? {})[b - 1]] ?? "" : "";
      const run = gathered[b];
      if (run === null) return null;
      if (run) {
        // One item: the run's first rest.
        items.push(bar.items[0]);
        return broken + (b > 0 ? bar.lead : "") + changesText(score, s, b) + (top ? markText(score, b) : "") + run.text + (top ? jumpText(score, b + run.bars - 1) : "");
      }
      const voices = toVoice ? [] : voicesIn(b);
      items.push(...bar.items, ...voices.flatMap((v) => v.items));
      // An ossia over the bars ending here: its notes come after theirs, kept as written.
      const ossiaEnds = unfold ? [] : (staff.ossias ?? []).filter((o) => o.bar + o.bars - 1 === b);
      for (const o of ossiaEnds) items.push(...o.events.map((ev) => (ev.spacer ? { kept: true, spacer: true } : { kept: true })));
      const ossiaStarts = unfold ? [] : (staff.ossias ?? []).filter((o) => o.bar === b);
      // A voice drawn as nothing in the bar (spacers) is not counted among the voices:
      // past two, each then says which it is, so voice 3 stays voice 3.
      const named = voices.length > 1 && voices.some((v) => v.events.every((ev) => ev.rest && ev.spacer));
      const parts = [bar, ...voices].map((v, k) => `{ ${named ? `\\voice${VOICE_NAMES[k]} ` : ""}${v.text} }`);
      // A second voice of cue notes alone: a CueVoice beside the first, as \\cueDuring and its like write it.
      const cueOnly = (v) => v.events.every((ev) => ev.cue) && /^\\new CueVoice \{[^{}]*\}$/.test(v.text);
      const besideCue = voices.length === 1 && (cueOnly(voices[0]) || cueOnly(bar));
      const music = besideCue ? `<< ${[bar, voices[0]].map((v) => (cueOnly(v) ? v.text : `{ ${v.text} }`)).join(" ")} >>` : voices.length ? `<< ${parts.join(" \\\\ ")} >>` : bar.text;
      const bodyText = (b > 0 ? bar.lead : "") + changesText(score, s, b) + (top ? markText(score, b) : "") + oddStart(score, b, voices.length > 0) + music + (top ? jumpText(score, b) : "") + oddEnd(score, b, b === upper.length - 1);
      return broken + ossiaStarts.map(() => "<< { ").join("") + bodyText + ossiaEnds.map((o) => ` } ${ossiaText(o)} >>`).join("");
    });
    let music = unfold ? playedOut(score, s, bars) : withRepeats(bars, repeats);
    if (partII >= 0) {
      // \\partCombine { part I } { part II }, or the variables it named, their music before the score.
      const middle = items.length;
      const lower = staffBars(score, score.staves[partII], partII);
      for (const bar of lower) items.push(...bar.items);
      markParts(score, items, fromItem, middle);
      const texts = lower.map((bar) => bar.text);
      const names = staff.combine.names ?? [];
      const part = (text, name) => {
        if (!name || unfold) return `{ ${text} }`;
        partDefs.push(`${name} = {\n  ${text.replace(/\n {4}/g, "\n  ")}\n}`);
        return `\\${name}`;
      };
      const [one, two] = [part(music, names[0]), part(unfold ? playedOut(score, partII, texts) : checked(texts), names[1])];
      music = `\\partCombine ${one}${one.startsWith("{") ? "\n    " : " "}${two}`;
    }
    // One voice over a piano's two staves: the lower staff's rests numbered after its notes.
    if (staff.autoChange) items.push(...echoItems(score, s));
    if (toVoice) {
      // The first voice keeps the bar's changes and the repeats; the others are its bars, one after another.
      const lower = others.map((o) => {
        for (const bar of o.bars) items.push(...bar.items);
        const voice = voiceOf(score, o.lane);
        const named = o.lane === sungLane ? `\\new Voice = ${quote(lyricsName(score, s))}` : "\\new Voice";
        return `${named} { \\voice${VOICE_NAMES[voice - 1]} ${checked(o.bars.map((bar) => bar.text))} }`;
      });
      music = `<< { \\voiceOne ${music} }\n    ${lower.join("\n    ")} >>`;
    }
    const lastRepeat = !unfold && repeats.find((r) => r.endings.length === 0 && r.to === bars.length - 1);
    const name = staff.name ? `instrumentName = ${quote(staff.name)} ` : "";
    const short = staff.short ? `shortInstrumentName = ${quote(staff.short)} ` : "";
    const midi = staff.instrument && !staff.drums ? `midiInstrument = ${quote(staff.instrument)} ` : "";
    const tempo = s === music0 && score.tempo && (score.tempo.text || score.tempo.bpm) ? ` ${tempoText(score.tempo)}` : "";
    const clef = clefText(staff.clef);
    const time = staff.time ?? score.time;
    // The metre a staff draws beside the others' (\\set Staff.timeSignatureFraction), its bars as long as theirs.
    const shown = staff.shownTime ? ` \\set Staff.timeSignatureFraction = ${staff.shownTime[0]}/${staff.shownTime[1]}` : "";
    // The first bar a \\partial made its own length (see oddWriting): a pickup, as every staff writes one.
    const odd0 = score.pickup > 0 ? null : oddWriting(score, 0);
    const first = score.pickup > 0 ? score.pickup : odd0?.kind === "partial" && odd0.pos === 0 ? odd0.ticks : 0;
    const partial = (first > 0 ? ` \\partial ${pickupText(first)}` : "") + shown;
    // What its \\with says more, kept as written.
    const settings = name + short + midi + (staff.withMore ? `${staff.withMore} ` : "");
    // A piece that ends on a repeat's end keeps its :|. sign, not a final bar.
    // A mark over the piece's last bar line (a segno, a coda, words): the first staff's, before that bar line (#1039).
    const endMark = s === music0 && score.endMark ? ` ${midMarkText(score.endMark)}` : "";
    const ending = endMark + (lastRepeat ? "" : ' \\bar "|."');
    // Written pitch: a transposing instrument's staff, key and all, where it is read.
    // (A staff with a \\transposition of its own is written so already: see textScore.)
    const moved = written && !transpositionMarks(score, s).length ? transpositionOf(staff) : null;
    // What the first note keeps for the staff's first metre, key and clef: before them.
    const lead0 = upper[0]?.lead ?? "";
    const leadLine = lead0 ? `\n  ${lead0.trim()}` : "";
    const brace = (moved ? `\\transpose c ${moved} {` : "{") + leadLine;
    // A drum staff: its strokes in \\drummode, with no clef and no key.
    const auto = staff.autoChange;
    const piano = auto && (auto.piano || settings) ? `\\new PianoStaff ${settings ? `\\with { ${settings}} ` : ""}` : "";
    const opening = auto
      ? `${piano}\\autoChange ${auto.split ? `${auto.split} ` : ""}{${leadLine}\n  \\key ${keyText(keyOf(score, s), staffKeyAt(score, s, 0).mode)} \\time ${timeText(score, time)}${partial}${tempo}`
      : staff.drums
      ? `\\new DrumStaff ${settings ? `\\with { ${settings}} ` : ""}\\drummode {${leadLine}\n  \\time ${timeText(score, time)}${partial}${tempo}`
      : `\\new ${staff.tab ? "TabStaff" : staff.rhythmic ? "RhythmicStaff" : "Staff"} ${staff.id ? `= ${quote(staff.id)} ` : ""}${settings ? `\\with { ${settings}} ` : ""}${brace}\n  ${staff.tab || staff.rhythmic ? "" : `\\clef ${clef} `}\\key ${keyText(keyOf(score, s), staffKeyAt(score, s, 0).mode)} \\time ${timeText(score, time)}${partial}${tempo}`;
    let out = `${opening}\n  ${music.replace(/\n {4}/g, "\n  ")}${ending}\n}`;
    // Each verse a line under the one before; sung to a lower voice, a Lyrics line that follows it.
    if (toVoice) {
      const sung = score.staves[sungLane];
      for (let verse = 1; verse <= versesOf(sung); verse++) out += `\n\\new Lyrics \\lyricsto ${quote(lyricsName(score, s))} { ${lyricText(sung, verse)} }`;
    } else if (sungLane === s && !spread) {
      for (let verse = 1; verse <= versesOf(staff); verse++) out += `\n\\addlyrics { ${lyricText(staff, verse)} }`;
    }
    return out;
  });
  const kinds = { brace: "\\new PianoStaff", bracket: "\\new StaffGroup", choir: "\\new ChoirStaff" };
  const indent = (text) => text.replace(/^/gm, "  ");
  // Staves `from`…`to`, each group among `groups` that starts there around its staves.
  const nest = (from, to, groups) => {
    const out = [];
    let n = from;
    while (n <= to) {
      const g = groups.filter((x) => x.first === n && x.last <= to).sort((x, y) => y.last - x.last)[0];
      if (!g) {
        if (staves[n]) out.push(staves[n]);
        n++;
        continue;
      }
      const names = (g.name ? `instrumentName = ${quote(g.name)} ` : "") + (g.short ? `shortInstrumentName = ${quote(g.short)} ` : "");
      const inner = nest(g.first, g.last, groups.filter((x) => x !== g));
      out.push(`${kinds[g.kind]} ${names ? `\\with { ${names}} ` : ""}<<\n${indent(inner)}\n>>`);
      n = g.last + 1;
    }
    return out.join("\n");
  };
  const groups = (score.groups ?? []).filter((g) => kinds[g.kind] && g.first <= g.last && g.last < staves.length);
  const outerNames = score.groupNames && kinds[score.group] ? (score.groupNames.name ? `instrumentName = ${quote(score.groupNames.name)} ` : "") + (score.groupNames.short ? `shortInstrumentName = ${quote(score.groupNames.short)} ` : "") : "";
  const group = kinds[score.group] ? `${kinds[score.group]}${outerNames ? ` \\with { ${outerNames}}` : ""}` : "";
  const shownStaves = staves.filter(Boolean);
  const body = shownStaves.length > 1 || group || lyricsTo ? `${group ? group + " " : ""}<<\n${indent(nest(0, staves.length - 1, groups))}\n>>` : shownStaves[0];
  // Bars of rest gathered on every staff: a part's long rests, as one bar.
  const gathering = score.compress ? "\\compressMMRests " : "";
  // The variables a staff kept as written uses, as they were written.
  const allDefs = [...(score.defs ?? []), ...partDefs];
  const defs = allDefs.length ? `${allDefs.join("\n")}\n` : "";
  const source = pageText(score) + defs + (header ? `\\header { ${header} }\n` : "") + gathering + body + "\n";
  // What is not notation (the mixer, the notes' velocities…) rides along at the end, as a comment.
  // A settings line that does not read goes back as it was (#683).
  const kept = score.metaKept ?? [];
  return { source: unfold || (!score.meta && !kept.length) ? source : writeMeta(source, score.meta, kept), items };
}

// ---- What is not notation, kept in the text --------------------------------------
//
// The mixer, each note's velocity and the like are kept in the LilyPond
// itself, on one last line the engraver reads as a comment:
//
//   %% eui-score {"mixer":{…},"velocity":{…}}
//
// one JSON object whose keys are per feature. History, sharing and saving
// then keep them with the notes.

//
// A line that does not read (cut short, edited by hand) is kept as it was,
// word for word, in `score.metaKept`, and written back so: what it holds is
// never wiped by the next rewrite (#683). Two lines that read (one pasted
// in) are merged into one, the later winning key by key.

const META_PREFIX = "%% eui-score ";

export const isPlain = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
export const isLane = (lane) => /^\d+$/.test(String(lane));
const isTick = (x) => typeof x === "number" && Number.isFinite(x);

/** `value`'s entries that `ok` keeps (an object), or undefined when it is no object. */
const keptEntries = (value, ok) => (isPlain(value) ? Object.fromEntries(Object.entries(value).filter(([key, entry]) => ok(entry, key))) : undefined);

/** `obj` with `fn` applied to each of its values; undefined stays undefined. */
const mapEntries = (obj, fn) => obj && Object.fromEntries(Object.entries(obj).map(([key, value]) => [key, fn(value)]));

/**
 * A part's own layout (#1018): its breaks, staff size, systems a page, spreading and space between systems.
 * @typedef {{ breaks?: Record<string, string>, staffSize?: number, systemsPerPage?: number, evenPages?: boolean, systemSpacing?: number }} PartLayout
 */

/**
 * A part's own layout (META_KEYS' `parts`) with what does not fit left out; undefined when nothing of it does.
 * @returns {PartLayout | undefined}
 */
export function partLayoutKept(layout) {
  if (!isPlain(layout)) return undefined;
  /** @type {PartLayout} */
  const out = {};
  const breaks = keptEntries(layout.breaks, (kind, bar) => isLane(bar) && (kind === "line" || kind === "page"));
  if (breaks && Object.keys(breaks).length) out.breaks = breaks;
  if (isTick(layout.staffSize) && layout.staffSize >= STAFF_SIZES[0] && layout.staffSize <= STAFF_SIZES[1]) out.staffSize = layout.staffSize;
  if (Number.isInteger(layout.systemsPerPage) && layout.systemsPerPage >= 1 && layout.systemsPerPage <= MAX_SYSTEMS_PER_PAGE) out.systemsPerPage = layout.systemsPerPage;
  if (typeof layout.evenPages === "boolean") out.evenPages = layout.evenPages;
  if (isTick(layout.systemSpacing) && layout.systemSpacing >= SYSTEM_SPACINGS[0] && layout.systemSpacing <= SYSTEM_SPACINGS[1]) out.systemSpacing = layout.systemSpacing;
  return Object.keys(out).length ? out : undefined;
}

/** What a condensed staff's desks were (META_KEYS' `desks`): pairs of words; undefined when nothing of it reads. */
export function desksKept(desk) {
  if (!isPlain(desk)) return undefined;
  const out = {};
  for (const field of ["names", "shorts", "instruments"]) {
    const pair = desk[field];
    if (Array.isArray(pair) && pair.length === 2 && pair.every((word) => typeof word === "string")) out[field] = [...pair];
  }
  return Object.keys(out).length ? out : undefined;
}

/** Markers `[tick, …]`: the arrays that start with a tick. */
const markers = (list) => list.filter((marker) => Array.isArray(marker) && isTick(marker[0]));

/**
 * A meta key numbered by staff, kept under `meta[name]` as `{ lane: value }`:
 * how the lanes are found in it, moved and laid out (see META_KEYS). `lay`
 * answers `[lane, value]` at the merged score's lane (`at.lane`, its ticks by
 * `at.tick`, its bars by `at.bar`), or nothing, after `drop` was told what found no place.
 */
export function metaByLane(name, more = {}) {
  return {
    of: (meta) => meta?.[name],
    put: (meta, map) => {
      meta[name] = map;
    },
    clear: (meta) => {
      delete meta[name];
    },
    lane: (key) => key,
    rekey: (key, lane) => String(lane),
    lay: (key, value, at, drop) => (at.lane == null ? drop(`${name} ${at.where} ${JSON.stringify(value)}`) : [at.lane, value]),
    channel: "own",
    ...more,
  };
}

/** Points or markers `[tick, …]` moved to the merged score's ticks: those that find no place told to `drop`. */
function layTicks(list, at, drop, said) {
  const moved = [];
  for (const point of Array.isArray(list) ? list : []) {
    if (!Array.isArray(point)) continue;
    const t = at.tick(point[0]);
    if (at.lane == null || t.tick == null) drop(`${said} ${at.where} ${t.where}=${point.slice(1).join("/")}`);
    else moved.push([t.tick, ...point.slice(1)]);
  }
  return moved;
}

/**
 * Every key the meta line knows, in one place. Each has its name as shown
 * (`label`), the shape it must have (`clean`: the value with what does not
 * fit left out, or undefined when nothing of it does) and, when it is
 * numbered by staff, `lanes`: how its lanes move when a staff or a voice is
 * added or taken away (shiftMetaLanes, dropMetaLanes), go with a part
 * (partOf), are laid out by a merge (merge.js layMeta) and whether a staff
 * holding one needs a MIDI channel of its own (`channel`: "own", "same" when
 * staves alike in it may share, "none"). A key added here is handled
 * everywhere; one not here is kept as it is, unread.
 */
export const META_KEYS = {
  mixer: {
    label: () => tr("Mixer"),
    clean: (mixer) => {
      if (!isPlain(mixer)) return undefined;
      const out = { ...mixer };
      if ("master" in out && !isPlain(out.master)) delete out.master;
      if ("tracks" in out) out.tracks = keptEntries(out.tracks, isPlain);
      if (out.tracks === undefined) delete out.tracks;
      return out;
    },
    // By lane under `tracks`; an audio track's ("audio-1", #390) is no staff's: it stays as it is.
    lanes: metaByLane("mixer", {
      of: (meta) => meta?.mixer?.tracks,
      put: (meta, tracks) => {
        meta.mixer = { ...meta.mixer, tracks };
      },
      clear: (meta) => {
        const { tracks, ...rest } = meta.mixer ?? {};
        if (Object.keys(rest).length) meta.mixer = rest;
        else delete meta.mixer;
      },
      others: "keep",
      channel: "same",
    }),
  },
  // Each note's velocity, "lane:tick:key".
  velocity: {
    label: () => tr("Note velocities"),
    clean: (velocity) => keptEntries(velocity, (value, id) => isTick(value) && id.split(":").length >= 3),
    lanes: metaByLane("velocity", {
      lane: (id) => id.split(":")[0],
      rekey: (id, lane) => [lane, ...id.split(":").slice(1)].join(":"),
      lay: (id, value, at, drop) => {
        const [, tick, ...rest] = id.split(":");
        const t = at.tick(tick);
        if (at.lane == null || t.tick == null) return drop(`velocity ${at.where} ${t.where} ${rest.join(":")}=${value}`);
        return [[at.lane, t.tick, ...rest].join(":"), value];
      },
      channel: "none",
    }),
  },
  swing: { label: () => tr("Swing"), clean: (x) => (isPlain(x) ? x : undefined) },
  humanize: { label: () => tr("Humanize"), clean: (x) => (isPlain(x) ? x : undefined) },
  // The automation curves (automation.js): { lane: { controller: [[tick, value]] } }.
  cc: {
    label: () => tr("Automation curves"),
    clean: (cc) => mapEntries(keptEntries(cc, isPlain), (curves) => mapEntries(keptEntries(curves, Array.isArray), markers)),
    lanes: metaByLane("cc", {
      lay: (lane, curves, at, drop) => {
        const kept = {};
        for (const [controller, points] of Object.entries(curves ?? {})) {
          const moved = layTicks(points, at, drop, `cc ${controller}`);
          if (moved.length) kept[controller] = moved;
        }
        return at.lane != null && Object.keys(kept).length ? [at.lane, kept] : undefined;
      },
    }),
  },
  // A staff's keyswitches, program changes and articulation map (sound.js, #670).
  ks: {
    label: () => tr("Keyswitches and program changes"),
    clean: (ks) =>
      mapEntries(keptEntries(ks, isPlain), (sounds) => {
        const out = { ...sounds };
        for (const kind of ["keys", "programs"]) if (kind in out) out[kind] = Array.isArray(out[kind]) ? markers(out[kind]) : [];
        if ("map" in out && typeof out.map !== "string") delete out.map;
        return out;
      }),
    lanes: metaByLane("ks", {
      lay: (lane, sounds, at, drop) => {
        const kept = {};
        for (const kind of ["keys", "programs"]) {
          const moved = layTicks(sounds?.[kind], at, drop, `ks ${kind}`);
          if (moved.length) kept[kind] = moved;
        }
        if (typeof sounds?.map === "string") {
          if (at.lane == null) drop(`ks ${at.where} map=${sounds.map}`);
          else kept.map = sounds.map;
        }
        return at.lane != null && Object.keys(kept).length ? [at.lane, kept] : undefined;
      },
    }),
  },
  ksmaps: { label: () => tr("Articulation maps"), clean: (x) => keptEntries(x, isPlain) },
  ksopt: { label: () => tr("Keyswitch timing"), clean: (x) => (isPlain(x) ? x : undefined) },
  // A staff's synthesizer and its own SoundFont's preset (#391); only a staff plays one.
  synth: { label: () => tr("Synthesizer"), clean: (x) => keptEntries(x, isPlain), lanes: metaByLane("synth", { others: "skip" }) },
  soundfont: { label: () => tr("Own SoundFont"), clean: (x) => keptEntries(x, isPlain), lanes: metaByLane("soundfont", { others: "skip" }) },
  // The built-in orchestra (orchestra.js, #1040): "gm" when the score plays General MIDI throughout, and a
  // staff's own instrument — an id of the manifest's, or "gm" — where it is not what its sound gives it.
  sounds: { label: () => tr("Sounds"), clean: (x) => (x === "gm" ? x : undefined) },
  orchestra: {
    label: () => tr("Built-in instrument"),
    clean: (x) => keptEntries(x, (id, lane) => isLane(lane) && typeof id === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)),
    // Two staves that chose the same instrument may share a channel past the fifteenth.
    lanes: metaByLane("orchestra", { others: "skip", channel: "same" }),
  },
  // Each part's own layout (#1018), by its staff's lane: { breaks: { bar: "line" | "page" }, staffSize,
  // systemsPerPage, evenPages, systemSpacing } — what partOf lays the part out with, the score's left as it is.
  parts: {
    label: () => tr("Part layouts"),
    clean: (parts) => {
      const kept = mapEntries(keptEntries(parts, (layout, lane) => isLane(lane) && partLayoutKept(layout) !== undefined), partLayoutKept);
      return kept && Object.keys(kept).length ? kept : undefined;
    },
    lanes: metaByLane("parts", {
      // A break follows its bar (`at.bar`, a merge's); one whose bar is gone goes with it.
      lay: (lane, layout, at, drop) => {
        if (at.lane == null) return drop(`parts ${at.where} ${JSON.stringify(layout)}`);
        const { breaks, ...kept } = isPlain(layout) ? layout : {};
        const moved = {};
        for (const [bar, kind] of Object.entries(breaks ?? {})) {
          const b = at.bar ? at.bar(Number(bar)) : { bar: Number(bar), where: bar };
          if (b.bar == null) drop(`parts ${at.where} break ${b.where}=${kind}`);
          else moved[b.bar] = kind;
        }
        if (Object.keys(moved).length) kept.breaks = moved;
        return Object.keys(kept).length ? [at.lane, kept] : undefined;
      },
      others: "skip",
      channel: "none",
    }),
  },
  // Two staves condensed on one (#1021), by the staff's lane: what each desk's staff was called and sounded
  // like — { names: [a, b], shorts: [a, b], instruments: [a, b] } — for its part's heading, and for Split.
  desks: {
    label: () => tr("Desks of a condensed staff"),
    clean: (desks) => {
      const kept = mapEntries(keptEntries(desks, (desk, lane) => isLane(lane) && desksKept(desk) !== undefined), desksKept);
      return kept && Object.keys(kept).length ? kept : undefined;
    },
    lanes: metaByLane("desks", { others: "skip", channel: "none" }),
  },
  // The Review's remarks set aside (#1022), by the lane they are about: ["rule:tick", …], each where its
  // note or bar starts, so a merge moves them with their ticks; one whose place is gone goes with it.
  review: {
    label: () => tr("Review remarks set aside"),
    clean: (review) => {
      const kept = mapEntries(keptEntries(review, (ids, lane) => isLane(lane) && Array.isArray(ids)), (ids) => ids.filter(isReviewId));
      const some = kept && Object.fromEntries(Object.entries(kept).filter(([, ids]) => ids.length));
      return some && Object.keys(some).length ? some : undefined;
    },
    lanes: metaByLane("review", {
      lay: (lane, ids, at, drop) => {
        const moved = [];
        for (const id of Array.isArray(ids) ? ids : []) {
          const [rule, tick] = String(id).split(":");
          const t = at.tick(Number(tick));
          if (at.lane == null || t.tick == null) drop(`review ${at.where} ${t.where} ${rule}`);
          else moved.push(`${rule}:${t.tick}`);
        }
        return at.lane != null && moved.length ? [at.lane, moved] : undefined;
      },
      others: "skip",
      channel: "none",
    }),
  },
};

/** A Review remark's id as kept: "rule:tick". */
export const isReviewId = (id) => typeof id === "string" && /^[a-z]+:\d+(\.\d+)?$/.test(id);

/** The meta keys numbered by staff: [[name, lanes]]. */
export const metaLaneKeys = () => Object.entries(META_KEYS).filter(([, key]) => key.lanes).map(([name, key]) => [name, key.lanes]);

/**
 * The `%% eui-score` lines that are the text's own: a line of their own,
 * outside a string (a title written over lines, a part's name) and a block
 * comment. [{ start, end, json }], `end` past the line's newline.
 */
export function metaLines(source) {
  const text = source ?? "";
  const found = [];
  if (!text.includes(META_PREFIX)) return found;
  let inString = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (inBlock) {
      if (c === "%" && text[i + 1] === "}") {
        inBlock = false;
        i++;
      }
    } else if (c === '"') inString = true;
    else if (c === "%") {
      if (text[i + 1] === "{") {
        inBlock = true;
        i++;
        continue;
      }
      // A comment to the end of its line.
      let end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      if ((i === 0 || text[i - 1] === "\n") && text.startsWith(META_PREFIX, i)) {
        found.push({ start: i, end: Math.min(text.length, end + 1), json: text.slice(i + META_PREFIX.length, end).replace(/\r$/, "") });
      }
      i = end;
    }
  }
  return found;
}

/** `b` over `a`, object by object: where both hold an object, merged; elsewhere `b`'s. */
function deepMerge(a, b) {
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) out[key] = isPlain(out[key]) && isPlain(value) ? deepMerge(out[key], value) : value;
  return out;
}

/** `meta` in the shapes its keys must have: { meta, dropped } — `dropped` the labels of the keys something was left out of. */
function cleanMeta(meta) {
  const out = {};
  const dropped = [];
  for (const [name, value] of Object.entries(meta)) {
    const known = Object.prototype.hasOwnProperty.call(META_KEYS, name) ? META_KEYS[name] : null;
    if (!known) {
      out[name] = value;
      continue;
    }
    const kept = known.clean(value);
    if (kept !== undefined) out[name] = kept;
    if (JSON.stringify(kept) !== JSON.stringify(value)) dropped.push(known.label());
  }
  return { meta: out, dropped };
}

/**
 * The text's `%% eui-score` lines read: `{ meta, kept, lines, dropped }` —
 * `meta` the lines that read, merged (a later one winning key by key), each
 * key in its shape; `kept` the lines that do not read, as they are; `lines`
 * how many lines read; `dropped` the keys something was left out of.
 */
export function readMetaLines(source) {
  let meta = {};
  const kept = [];
  let lines = 0;
  for (const line of metaLines(source)) {
    let read;
    try {
      read = JSON.parse(line.json);
    } catch {
      read = undefined;
    }
    if (!isPlain(read)) {
      kept.push(`${META_PREFIX}${line.json}`);
      continue;
    }
    meta = lines ? deepMerge(meta, read) : read;
    lines++;
  }
  const cleaned = cleanMeta(meta);
  return { meta: cleaned.meta, kept, lines, dropped: cleaned.dropped };
}

/** The object on the text's `%% eui-score` line: {} when there is none, or when it does not read. */
export function readMeta(source) {
  return readMetaLines(source).meta;
}

/**
 * `source` with `obj`'s keys merged into its `%% eui-score` line, the
 * others kept; a key set to null (or undefined) goes. The line is the last
 * one; no line when nothing is left. A line that does not read — in
 * `source`, or `kept` (score.metaKept) — is written back as it was, before it.
 */
export function writeMeta(source, obj, kept = []) {
  const read = readMetaLines(source);
  const meta = { ...read.meta };
  for (const [key, value] of Object.entries(obj ?? {})) {
    if (value == null) delete meta[key];
    else meta[key] = value;
  }
  let text = source ?? "";
  for (const line of metaLines(text).reverse()) text = text.slice(0, line.start) + text.slice(line.end);
  text = text.replace(/\n*$/, "\n");
  const damaged = [...new Set([...read.kept, ...(kept ?? [])])];
  const lines = damaged.map((line) => `${line}\n`).join("");
  return `${text}${lines}${Object.keys(meta).length ? `${META_PREFIX}${JSON.stringify(meta)}\n` : ""}`;
}

/**
 * The runs of bars of rest a lane gathers under \\compressMMRests: `runs[b]`
 * is `{ text: "R1*4", bars: 4 }` on a run's first bar, null on the bars after
 * it, undefined elsewhere. A bar of rest is a bar of bare rests, no voice
 * beside them, whose length is one value (R1, R2.); a run stops where
 * something is written at a bar line — a change, a mark, a break, a jump, a
 * repeat's edge — and never gathers a pickup.
 */
/** @param {(bar: number) => boolean} [ossiaOver] */
function restRuns(score, upper, voicesIn, repeats, ossiaOver = () => false) {
  const edges = new Set();
  for (const r of repeats) {
    let next = r.to + 1;
    edges.add(r.from).add(next);
    for (const len of r.endings) edges.add((next += len));
  }
  const restOf = (b) => {
    if ((b === 0 && score.pickup > 0) || isOddBar(score, b) || voicesIn(b).length || ossiaOver(b)) return null;
    const events = upper[b].events;
    if (!events.length || !events.every((ev) => isBareRest(ev) && !ev.spacer)) return null;
    const value = spellDuration(barLength(score, b));
    return value.length === 1 ? `R${value[0].base}${".".repeat(value[0].dots)}` : null;
  };
  const quiet = (b) => !edges.has(b) && !isOddBar(score, b - 1) && !score.staves.some((_, s) => changesText(score, s, b)) && !markText(score, b) && !(score.breaks ?? {})[b - 1] && !jumpText(score, b - 1);
  const runs = [];
  let b = 0;
  while (b < upper.length) {
    const rest = restOf(b);
    if (!rest) {
      b++;
      continue;
    }
    let n = 1;
    while (b + n < upper.length && restOf(b + n) === rest && quiet(b + n)) n++;
    runs[b] = { text: n > 1 ? `${rest}*${n}` : rest, bars: n };
    for (let k = 1; k < n; k++) runs[b + k] = null;
    b += n;
  }
  return runs;
}

const clefText = (clef) => (CLEFS.includes(clef) ? (/[_^]/.test(clef) ? `"${clef}"` : clef) : "treble");
// A beat without its note value — a tempo first written in words alone, \tempo "Presto", read back with
// base 0 — counts in quarters, as LilyPond's 4 = 120: `0 = 120` is refused (#502).
const tempoText = (tempo) => `\\tempo ${tempo.text ? quote(tempo.text) + " " : ""}${tempo.bpm ? `${tempo.base || 4} = ${tempo.bpm}` : ""}`.trimEnd();
export const JUMPS = { ds: "D.S.", "ds-fine": "D.S. al Fine", "ds-coda": "D.S. al Coda", dc: "D.C.", "dc-fine": "D.C. al Fine", "dc-coda": "D.C. al Coda", fine: "Fine", "to-coda": "To Coda" };

function markText(score, b) {
  const c = changeAt(score, b);
  const words = c?.words ? `\\mark ${markWords(c.words)} ` : "";
  return ({ letter: "\\mark \\default ", segno: "\\segnoMark ", coda: "\\codaMark " }[c?.mark] ?? "") + words;
}

/** A mark's words: bold, as a mark's are, unless they say otherwise. */
const markWords = (w) => (w.bold && !w.italic ? quote(w.text) : wordsText(w));

/** A mark inside a bar, `{ mark | words | jump }`, as LilyPond writes it. */
function midMarkText(m) {
  if (m.jump) return m.jump === "fine" ? "\\fine" : `\\jump ${quote(JUMPS[m.jump])}`;
  if (m.words) return `\\mark ${markWords(m.words)}`;
  return { letter: "\\mark \\default", segno: "\\segnoMark", coda: "\\codaMark" }[m.mark] ?? "";
}

function jumpText(score, b) {
  const jump = changeAt(score, b)?.jump;
  if (jump === "fine") return " \\fine";
  return JUMPS[jump] ? ` \\jump ${quote(JUMPS[jump])}` : "";
}

function changesText(score, s, b) {
  if (b === 0) return "";
  const parts = [];
  const drums = isDrums(score, s);
  const clef = (score.staves[s].clefs ?? []).find((c) => c.bar === b);
  if (clef && !drums && !score.staves[s].tab && !score.staves[s].rhythmic) parts.push(`\\clef ${clefText(clef.clef)}`);
  const c = changeAt(score, b);
  const key = drums ? null : keyChanges(score, s).find((m) => m.bar === b && m.pos === 0);
  if (key) parts.push(`\\key ${keyText(key.key, key.mode)}`);
  // A metre whose \\time was written inside the bar before: not again.
  const time = oddWriting(score, b - 1)?.kind === "time" && !score.staves[s].times ? null : timeChanges(score, s).find((m) => m.bar === b);
  if (time) parts.push(`\\time ${time.parts?.length > 1 && time.parts.reduce((x, y) => x + y, 0) === time.time[0] ? time.parts.join("+") : time.time[0]}/${time.time[1]}`);
  if (c?.tempo && s === firstMusic(score)) parts.push(tempoText(c.tempo));
  // A bar its \\partial makes as long as it is, from its start: the first staff writes it.
  const odd = s === firstMusic(score) ? oddWriting(score, b) : null;
  if (odd?.kind === "partial" && odd.pos === 0) parts.push(`\\partial ${pickupText(odd.ticks)}`);
  // After a bar of its own length, its end wrote it.
  if (c?.line && !isOddBar(score, b - 1)) parts.unshift(`\\bar "${c.line}"`);
  return parts.length ? parts.join(" ") + " " : "";
}

/**
 * The beams written by hand that a lane keeps: [ on the note it starts on, ]
 * on its last — each opened and closed in one bar, in one tuplet, on notes
 * of an eighth or shorter. A beam an edit broke is left out, never written
 * half. Answers `beam[i]`, what event `i` writes: "[", "]" or "".
 */
export function handBeams(score, staff) {
  const at = starts(staff);
  const beam = staff.events.map(() => "");
  let open = -1;
  staff.events.forEach((ev, i) => {
    if (open >= 0 && (barAt(score, at[i]) !== barAt(score, at[open]) || tupletGroup(ev) !== tupletGroup(staff.events[open]) || (!ev.rest && ev.base < 8))) open = -1;
    if (ev.beamEnd && open >= 0 && i > open && !ev.rest) {
      beam[open] = "[";
      beam[i] = "]";
      open = -1;
    }
    if (ev.beamStart && !ev.rest && ev.base >= 8) open = i;
  });
  return beam;
}

/**
 * The changes of clef and key inside bars that lane `s` writes (a staff's
 * first voice; a drum staff none), each `{ bar, pos, text }`, in order.
 */
function midChanges(score, s) {
  const staff = score.staves[s];
  if (staff.voice || staff.chords || staff.figures) return [];
  // The tempo and the marks inside bars: the first staff's to write.
  const top = s === firstMusic(score);
  // A \\time or a \\partial inside a bar, where it was (see oddWriting): the first staff's.
  const odds = [];
  // Counted once, not again at every bar: a long score's bars are many (#689).
  const bars = top ? barsOf(score) : 0;
  for (let b = 0; b < bars; b++) {
    const odd = isOddBar(score, b) ? oddWriting(score, b) : null;
    if (!odd || odd.pos === 0) continue;
    const text = odd.kind === "partial" ? `\\partial ${pickupText(odd.ticks)}` : `\\time ${odd.parts?.length > 1 ? odd.parts.join("+") : odd.time[0]}/${odd.time[1]}`;
    odds.push({ bar: b, pos: odd.pos, order: -1, text });
  }
  const tempos = top ? (score.midTempos ?? []).map((m) => ({ bar: m.bar, pos: m.pos, order: 2, text: tempoText(m.tempo) })) : [];
  const marks = top ? (score.midMarks ?? []).map((m) => ({ bar: m.bar, pos: m.pos, order: 3, text: midMarkText(m) })) : [];
  if (staff.drums) return [...odds, ...tempos, ...marks].sort((x, y) => x.bar - y.bar || x.pos - y.pos || x.order - y.order);
  const keys = keyChanges(score, s).filter((m) => m.pos > 0).map((m) => ({ bar: m.bar, pos: m.pos, order: 1, text: `\\key ${keyText(m.key, m.mode)}` }));
  const clefs = staff.tab || staff.rhythmic ? [] : (staff.midClefs ?? []).map((c) => ({ bar: c.bar, pos: c.pos, order: 0, text: `\\clef ${clefText(c.clef)}` }));
  return [...odds, ...clefs, ...keys, ...tempos, ...marks].sort((x, y) => x.bar - y.bar || x.pos - y.pos || x.order - y.order);
}

/**
 * What starts a bar of its own length: \\cadenzaOn, for a cadenza from its
 * start (or one beside other voices, which start with it). One that starts
 * later in its bar is written before its note (staffBars).
 */
function oddStart(score, b, whole) {
  const at = changeAt(score, b)?.cadenza;
  return at != null && (at === 0 || whole) ? "\\cadenzaOn " : "";
}

/**
 * What ends a bar of its own length: \\cadenzaOff, or a bar line where its
 * metre would go on — the next bar's own when it has one (written here, not
 * at its start). The piece's last bar ends on its final bar line (`final`).
 */
function oddEnd(score, b, final = false) {
  const c = changeAt(score, b);
  if (!c?.len) return "";
  const line = changeAt(score, b + 1)?.line;
  // A bar a \\time or a \\partial made: they end it (see oddWriting).
  if (oddWriting(score, b)) return line ? ` \\bar "${line}"` : "";
  if (c.cadenza != null) return ` \\cadenzaOff${line ? ` \\bar "${line}"` : ""}`;
  return final && !line ? "" : ` \\bar "${line ?? "|"}"`;
}

/**
 * Whether a command kept before a note sets how what stands at the bar line
 * is drawn — a rehearsal mark, the metre, the key, the clef, the bar line —
 * rather than the note: it is written before those, where the text had it,
 * or it comes too late (\\numericTimeSignature after its \\time, #1039).
 */
const barLead = (text) => /^(?:\\(?:once|temporary|undo|single)\s+)*\\(?:numericTimeSignature|defaultTimeSignature)\b/.test(text)
  || (/^(?:\\(?:once|temporary|undo|single)\s+)*\\(?:override|revert|set|unset|omit|hide)\b/.test(text) && /\b(?:RehearsalMark|TimeSignature|KeySignature|KeyCancellation|Clef|BarLine|MetronomeMark|rehearsalMarkFormatter|markFormatter)\b/.test(text));

/** A lane's music, a string per bar, with its events and items; a tuplet never leaves its bar. */
function staffBars(score, staff, s) {
  const beams = handBeams(score, staff);
  // The changes inside bars, each before the event it falls at (or the first after it).
  const mids = midChanges(score, s);
  let next = 0;
  const bars = [];
  let current = { parts: [], items: [], events: [] };
  let t = 0;
  let open = null;
  let inner = null;
  let cue = false;
  // The scale of the \\scaleDurations run open, "n/d", or null.
  let scaled = null;
  // The bar whose cadenza has been opened.
  let cadenzaIn = -1;
  // The staff the notes are drawn on: each bar starts and ends on its own.
  const own = score.staves[upperOf(score, s)].id;
  let drawnOn = null;
  const change = (id) => current.parts.push(`\\change Staff = ${quote(id ?? own)}`);
  const close = () => {
    // A \\time that ends its bar where it is written (see oddWriting): before the bar line.
    while (next < mids.length && mids[next].bar === bars.length && mids[next].order === -1) current.parts.push(mids[next++].text);
    if (drawnOn !== null) change(null);
    drawnOn = null;
    if (inner !== null) current.parts.push("}");
    inner = null;
    if (open !== null) current.parts.push("}");
    open = null;
    if (scaled !== null) current.parts.push("}");
    scaled = null;
    if (cue) current.parts.push("}");
    cue = false;
    bars.push({ text: current.parts.join(" "), items: current.items, events: current.events, lead: current.lead ?? "" });
    current = { parts: [], items: [], events: [] };
  };
  staff.events.forEach((ev, i) => {
    current.items.push({ staff: s, index: i });
    current.events.push(ev);
    // What is kept before the bar's first note and sets how the bar line's own signs are drawn (its mark, its
    // metre, its key): written before them (see barLead), not after.
    const leading = current.events.length === 1 ? (ev.before ?? []).filter(barLead) : [];
    if (leading.length) current.lead = `${leading.join(" ")} `;
    const shown = leading.length ? { ...ev, before: ev.before.filter((text) => !barLead(text)) } : ev;
    // The tuplet it is in (the outer one, when they nest), and the one inside that.
    const tid = tupletGroup(ev);
    const iid = ev.tuplet?.outer ? ev.tuplet.id : null;
    // A run of cue notes ends: its tuplets close inside it.
    if (cue && !ev.cue) {
      if (inner !== null) current.parts.push("}");
      if (open !== null) current.parts.push("}");
      inner = null;
      open = null;
      current.parts.push("}");
      cue = false;
    }
    if (inner !== null && (iid !== inner || tid !== open)) {
      current.parts.push("}");
      inner = null;
    }
    if (open !== null && tid !== open) {
      current.parts.push("}");
      open = null;
    }
    const b = bars.length;
    const pos = t - barStart(score, b);
    // One no event starts at is written before the first after it, the next bar's first at the latest.
    while (next < mids.length && (mids[next].bar < b || (mids[next].bar === b && mids[next].pos <= pos + 1e-6))) current.parts.push(mids[next++].text);
    // A run of cue notes: in a CueVoice of their own, around their tuplets.
    if (ev.cue && !cue) {
      if (inner !== null) current.parts.push("}");
      if (open !== null) current.parts.push("}");
      inner = null;
      open = null;
      current.parts.push("\\new CueVoice {");
      cue = true;
    }
    // A cadenza that starts inside its bar: before its first note (a staff's first voice writes it).
    const cadenza = changeAt(score, b)?.cadenza;
    if (cadenza > 0 && !staff.voice && !staff.chords && !staff.figures && cadenzaIn !== b && pos >= cadenza - 1e-6) {
      current.parts.push("\\cadenzaOn");
      cadenzaIn = b;
    }
    // A run of notes scaled alike (\\scaleDurations n/d): in braces of its own, around its tuplets.
    const scale = ev.scale ? `${ev.scale[0]}/${ev.scale[1]}` : null;
    if (scale !== scaled) {
      if (inner !== null) current.parts.push("}");
      if (open !== null) current.parts.push("}");
      inner = null;
      open = null;
      if (scaled !== null) current.parts.push("}");
      if (scale !== null) current.parts.push(`\\scaleDurations ${scale} {`);
      scaled = scale;
    }
    if (tid !== null && open === null) {
      const around = ev.tuplet.outer ?? ev.tuplet;
      current.parts.push(`\\tuplet ${around.n}/${around.d} {`);
      open = tid;
    }
    if (iid !== null && inner === null) {
      current.parts.push(`\\tuplet ${ev.tuplet.n}/${ev.tuplet.d} {`);
      inner = iid;
    }
    const on = crossOf(score, s, ev);
    if (on !== drawnOn) change(on);
    drawnOn = on;
    // A tremolo between two notes: the two written as strokes, as many times as they last.
    const pairStarts = !staff.chords && !staff.figures && tremoloPairAt(staff, i);
    const pairEnds = !staff.chords && !staff.figures && tremoloPairAt(staff, i - 1);
    const stroke = pairStarts ? ev.tremPair : pairEnds ? staff.events[i - 1].tremPair : 0;
    // A bar's rest the text wrote as one (R2.), while it is the bar's only rest.
    const wholeBar = Boolean(ev.rest && ev.fullBar && !isOddBar(score, bars.length) && !ev.spacer && !ev.tuplet && !ev.scale && Math.abs(t - barStart(score, bars.length)) < 1e-6 && Math.abs(t + ticksOf(ev) - barStart(score, bars.length + 1)) < 1e-6);
    if (pairStarts) current.parts.push(`\\repeat tremolo ${stroke / ev.base} {`);
    current.parts.push(staff.chords ? chordText(ev) : staff.figures ? figureText(ev) : eventText(shown, stroke ? "" : beams[i], stroke, wholeBar));
    if (pairEnds) current.parts.push("}");
    t += ticksOf(ev);
    if (Math.abs(t - barStart(score, bars.length + 1)) < 1e-6) close();
  });
  if (current.parts.length) close();
  return bars;
}

/** Bars joined with bar checks; a bar gathered into the one before it (null) is not written. */
const checked = (bars) => bars.filter((bar) => bar !== null).join(" | ");

/** The bars joined with bar checks, each repeat around its bars and its endings after it. */
function withRepeats(bars, repeats) {
  const groups = [];
  let b = 0;
  while (b < bars.length) {
    const r = repeats.find((x) => x.from === b);
    if (!r) {
      groups.push(bars[b]);
      b++;
      continue;
    }
    let text = `\\repeat volta ${Math.max(r.times ?? 2, r.endings.length)} { ${checked(bars.slice(r.from, r.to + 1))} }`;
    let next = r.to + 1;
    if (r.endings.length) {
      const alts = r.endings.map((len) => {
        const ending = checked(bars.slice(next, next + len));
        next += len;
        return `{ ${ending} }`;
      });
      text += ` \\alternative { ${alts.join(" ")} }`;
    }
    groups.push(text);
    b = next;
  }
  return groups.filter((g) => g !== null).map((g, k) => (k > 0 && k % 4 === 0 ? "\n    " : "") + g).join(" | ").replace(/ \| \n {4}/g, " |\n    ");
}

/** The last bar a repeat spans, endings included. */
export function repeatEnd(r) {
  return r.to + r.endings.reduce((x, y) => x + y, 0);
}

/** The first staff of music (not a line of chord names): the one that writes the marks, the tempo and the breaks. */
function firstMusic(score) {
  return staffLanes(score).find((u) => !score.staves[u].chords && !score.staves[u].figures) ?? 0;
}

const CHORD_ALTERS = { "#": 1, "♯": 1, b: -1, "♭": -1, "": 0 };
// A symbol's quality and the \chordmode modifier it is: "m7" is ":m7".
const CHORD_KINDS = [
  ["", ""], ["m", "m"], ["6", "6"], ["m6", "m6"], ["7", "7"], ["9", "9"], ["11", "11"], ["13", "13"],
  ["maj7", "maj7"], ["maj9", "maj9"], ["m7", "m7"], ["m9", "m9"], ["m11", "m11"], ["dim", "dim"], ["dim7", "dim7"],
  ["aug", "aug"], ["aug7", "aug7"], ["m7b5", "m7.5-"], ["sus2", "sus2"], ["sus4", "sus4"], ["7sus4", "sus4.7"],
  ["6/9", "6.9"], ["add9", "5.9"], ["m(maj7)", "m7+"], ["5", "1.5"],
];
// Other ways people write them.
const CHORD_SAME = { min: "m", "-": "m", M7: "maj7", "Δ": "maj7", "Δ7": "maj7", "△": "maj7", "△7": "maj7", "-7": "m7", min7: "m7", "°": "dim", "°7": "dim7", "+": "aug", "+7": "aug7", "ø": "m7b5", "ø7": "m7b5", sus: "sus4", 69: "6/9", mMaj7: "m(maj7)", "m(Δ7)": "m(maj7)" };

/** A note name of \chordmode ("bes", "fis") from a letter and its sign ("Bb", "F#"). */
function chordRoot(letter, sign) {
  return spellPitch("CDEFGAB".indexOf(letter), CHORD_ALTERS[sign] ?? 0);
}

/**
 * A chord symbol as \chordmode writes it, without its duration: "Cm7" is
 * "c:m7", "Bbmaj7/D" "bes:maj7/d", "C7b9" "c:7.9-". Throws on one it cannot write.
 */
export function chordmodeOf(symbol) {
  const text = String(symbol ?? "").trim();
  const m = /^([A-G])([#b♯♭]?)(.*?)(?:\/([A-G])([#b♯♭]?))?$/.exec(text);
  const refuse = () => new Error(tr("“{text}” is not a chord the line of chord names can write: try C, Am7, F7, Bbmaj7, G7/B, Dm7b5, Csus4", { text }));
  if (!m) throw refuse();
  const rest = m[3];
  // The quality, then any altered fifths, ninths, elevenths, thirteenths: C7b9#11.
  const found = /^(.*?)((?:[#b♯♭](?:5|9|11|13))*)$/.exec(rest);
  const quality = CHORD_SAME[found[1]] ?? found[1];
  const kind = CHORD_KINDS.find(([name]) => name === quality);
  if (!kind) throw refuse();
  const alters = [...found[2].matchAll(/([#b♯♭])(\d+)/g)].map(([, sign, n]) => `${n}${CHORD_ALTERS[sign] > 0 ? "+" : "-"}`);
  const mods = [kind[1], ...alters].filter(Boolean).join(".");
  return chordRoot(m[1], m[2]) + (mods ? `:${mods}` : "") + (m[4] ? `/${chordRoot(m[4], m[5])}` : "");
}

/** A \chordmode chord (its duration left out or not) as its symbol: "c:m7" is "Cm7"; null for one this does not name. */
export function symbolOfChordmode(written) {
  const m = /^([a-g])((?:is|es|s)*)[',]*(?:\d+\.*)?(?::([0-9a-z.+\-^]*))?(?:\/([a-g])((?:is|es|s)*))?$/.exec(String(written ?? "").trim());
  if (!m) return null;
  const sign = (suffix) => ({ is: "#", isis: "##", es: "b", s: "b", eses: "bb", ses: "bb" })[suffix] ?? "";
  const name = (letter, suffix) => letter.toUpperCase() + sign(suffix);
  // The quality, as the longest modifier it starts with, and the alterations after it.
  const mods = m[3] ?? "";
  const kinds = [...CHORD_KINDS].filter(([, mod]) => mods === mod || (mod && mods.startsWith(`${mod}.`)) || !mod).sort((x, y) => y[1].length - x[1].length);
  for (const [quality, mod] of kinds) {
    const rest = mod ? mods.slice(mod.length) : mods ? `.${mods}` : "";
    const alters = rest.split(".").filter(Boolean);
    if (!alters.every((a) => /^(5|9|11|13)[+-]$/.test(a))) continue;
    const altered = alters.map((a) => `${a.endsWith("+") ? "#" : "b"}${a.slice(0, -1)}`).join("");
    return name(m[1], m[2]) + quality + altered + (m[4] ? `/${name(m[4], m[5])}` : "");
  }
  return null;
}

/** A chord's name as ChordNames prints it ("BaccidentalFlat△"), as a symbol people type: "Bbmaj7". */
export function symbolOfName(name) {
  return String(name ?? "").replace(/accidentalFlat/g, "b").replace(/accidentalSharp/g, "#").replace(/△/g, "maj").replace(/°/g, "dim").replace(/ø/g, "m7b5").replace(/\s+/g, "");
}

/** What a line of chord names writes for one of its events: the chord, "r" for N.C., "s" for none. */
function chordText(ev) {
  const value = ev.base + ".".repeat(ev.dots);
  const written = ev.chordmode ?? (ev.chord === "N.C." ? "r" : ev.chord ? chordmodeOf(ev.chord) : "s");
  // The duration goes after the root: c2:m7.
  const root = /^([a-g](?:is|es|s)*[',]*|[rs])/.exec(written)?.[0] ?? written;
  return root + value + written.slice(root.length);
}

/** Figures as `\figuremode` reads them between < >: "6 4", "7+", "6\\", "_ 5-", "[6]". */
export function figuresOf(text) {
  const figures = String(text ?? "").trim().replace(/^<|>$/g, "").trim().split(/\s+/).filter(Boolean);
  if (!figures.length || figures.length > 4 || !figures.every((f) => /^(_|\[?(\d{1,2})?[-+!]?[\\/]?\]?)$/.test(f) && f !== "[]" && f !== "")) {
    throw new Error(tr("“{text}” is not figures a figured bass can write: try 6, 6 4, 7, 4 2, 7+, 5-, _ 6", { text: String(text ?? "").trim() }));
  }
  return figures.join(" ");
}

/** What a figured bass writes for one of its events. */
function figureText(ev) {
  const value = ev.base + ".".repeat(ev.dots);
  return ev.figure ? `<${ev.figure}>${value}` : ev.figureRaw ? `${ev.figureRaw}${value}` : `s${value}`;
}

/** The tuplets of a line of chord names or figures, by the parse's: each the model's own id. */
export function lineTuplets() {
  const ids = new Map();
  return (ev) => {
    const [tid, n, d] = ev.tuplet;
    if (!ids.has(tid)) ids.set(tid, newId());
    return { id: ids.get(tid), n, d };
  };
}

/** A figured bass from its parse: each figure a rest as long as it holds, its figures as written. */
export function figureLine(score, staff, unsupported) {
  const out = { name: "", short: "", instrument: "", clef: "bass", figures: true, events: [] };
  const tuplet = lineTuplets();
  for (const ev of staff.events) {
    ev.unsupported.forEach((u) => unsupported.add(u));
    if (ev.k !== "Note" && ev.k !== "Rest") continue;
    if (ev.tuplet_outer) unsupported.add("a tuplet in a tuplet in a figured bass");
    const ticks = ev.ticks * Math.max(1, ev.count ?? 1);
    const at = lengthOf(out);
    let figure = "";
    let raw = "";
    try {
      figure = ev.figure_text ? figuresOf(ev.figure_text) : "";
    } catch {
      // Figures the tools do not write (an accidental alone, five figures…): kept as written.
      raw = ev.figure_text;
    }
    const read = makeEvent({ base: ev.base, dots: ev.dots, ...(figure ? { figure } : {}), ...(raw ? { figureRaw: raw } : {}), ...(ev.tuplet ? { tuplet: tuplet(ev) } : {}) });
    if (!ev.tuplet && (at + ticks > nextBarLine(score, at) + 1e-6 || notated(ev.base, ev.dots) !== ticks)) out.events.push(...pieces(score, read, at, ticks, "whole"));
    else out.events.push(read);
  }
  return out;
}

/** `\fret-diagram`'s own words for a spec: each string 6 to 1, and the barre. */
function fretVerbose(spec) {
  const [frets, barre] = String(spec).split("|");
  const items = frets.split(";").filter(Boolean).map((f, k) => `${6 - k}-${f}`);
  return (barre ? `c:${barre};` : "") + items.join(";") + ";";
}
export const MARGINS = [["left", "left-margin"], ["right", "right-margin"], ["top", "top-margin"], ["bottom", "bottom-margin"], ["indent", "indent"]];

// ---- Headers and footers, systems per page (#388) ------------------------------------------
//
// `score.paper.systemsPerPage` (null: as many as fit) and `score.paper.marks`
// {oddHeader, evenHeader, oddFooter, evenFooter}, each null or a line: its
// cells, as LilyPond's \\fill-line spreads them — one is centred, two stand
// at the ends, three are left, centre and right — each cell words with
// fields in braces, {title}, {composer}, {page}…; or `{ raw }`, a markup
// this does not write, kept as the text says it. Written in \\paper as
// LilyPond reads them (oddHeaderMarkup = \\markup \\fill-line { … }); an even
// page with none takes the odd page's. Read back from the text (readPage),
// so a source the engraver of the day passes over keeps them.

/** The four lines, by the model's name and \\paper's. */
export const PAGE_LINES = [["oddHeader", "oddHeaderMarkup"], ["evenHeader", "evenHeaderMarkup"], ["oddFooter", "oddFooterMarkup"], ["evenFooter", "evenFooterMarkup"]];
export const MAX_SYSTEMS_PER_PAGE = 20;
/** A staff size, in points, from the smallest to the largest. */
export const STAFF_SIZES = [11, 26];
/** The space from a system to the next (a part's own, #1018), in staff spaces: LilyPond's is 12. */
export const SYSTEM_SPACINGS = [6, 40];

/** One cell as LilyPond markup: a string, a field, or the two \\concat'ed. */
function cellText(cell) {
  const items = [];
  let at = 0;
  for (const m of cell.matchAll(/\{([a-z]+)\}/g)) {
    if (m.index > at) items.push(quote(cell.slice(at, m.index)));
    items.push(m[1] === "page" ? "\\fromproperty #'page:page-number-string" : `\\fromproperty #'header:${m[1]}`);
    at = m.index + m[0].length;
  }
  if (at < cell.length) items.push(quote(cell.slice(at)));
  if (!items.length) return '""';
  return items.length === 1 ? items[0] : `\\concat { ${items.join(" ")} }`;
}

/** A line as \\paper writes it. */
function lineText(line) {
  if (line.raw) return line.raw;
  return `\\markup \\fill-line { ${line.cells.map(cellText).join(" ")} }`;
}

/** Where \\afterGrace's notes start, as a part of their note: LilyPond's afterGraceFraction. */
export const AFTER_GRACE_AT = 3 / 4;

/** A part of a note as \\afterGrace writes it: 7/8, 15/16 — the nearest with a denominator to 64. */
export function afterFraction(at) {
  for (let d = 2; d <= 64; d *= 2) {
    const n = Math.round(at * d);
    if (Math.abs(n / d - at) < 1e-9) return `${n}/${d}`;
  }
  const d = 64;
  return `${Math.min(d - 1, Math.max(1, Math.round(at * d)))}/${d}`;
}

export function pageText(score) {
  const p = score.paper ?? {};
  const lines = [];
  if (p.staffSize && p.staffSize !== 20) lines.push(`#(set-global-staff-size ${p.staffSize})`);
  const inside = [];
  if (p.size && p.size !== "a4") inside.push(`#(set-paper-size ${quote(p.size)})`);
  if (p.font) inside.push(`property-defaults.fonts.serif = ${quote(p.font)}`);
  for (const [field, name] of MARGINS) if (p[field] != null) inside.push(`${name} = ${p[field]}\\mm`);
  if (p.evenPages != null) inside.push(`page-breaking = #ly:${p.evenPages ? "optimal" : "minimal"}-breaking`);
  if (p.systemsPerPage) inside.push(`systems-per-page = ${p.systemsPerPage}`);
  for (const [key, name] of PAGE_LINES) if (p.marks?.[key]) inside.push(`${name} = ${lineText(p.marks[key])}`);
  // What \\paper says more, and the \\layout blocks, as they were written.
  inside.push(...(p.more ?? []));
  if (inside.length) lines.push(`\\paper { ${inside.join(" ")} }`);
  lines.push(...(score.layout ?? []));
  return lines.length ? lines.join("\n") + "\n" : "";
}

/** A metre as \\time writes it: 3/4, or the score's added-up one, 2+3/8. */
export function timeText(score, time = score.time) {
  const parts = score.timeParts;
  const sum = parts?.reduce((a, b) => a + b, 0);
  if (parts && parts.length > 1 && sum === time[0] && time === score.time) return `${parts.join("+")}/${time[1]}`;
  return `${time[0]}/${time[1]}`;
}

/**
 * Where middle C of staff `staff`'s concert pitch is written, as LilyPond's
 * \transpose c <this> says it — "d" a tone higher (B♭), "g" a fifth (F) — or
 * null for a staff written as it sounds. The instruments it moves are
 * Score.transposing?'s too (app/models/score.sl, the read page's Written
 * pitch button, #831): a change goes to both.
 */
export function transpositionOf(staff) {
  if (!staff || staff.drums) return null;
  // Its own \\transposition, written before its first note, says it first (#1023).
  const own = startTransposition(staff);
  if (own !== undefined) return own ? targetOf(own) : null;
  const sound = staff.instrument || "";
  const name = staff.name || "";
  const key = /\bin\s+([A-G])\s*(♭|b|-flat)?\b/i.exec(name);
  const named = key ? key[1].toUpperCase() + (key[2] ? "♭" : "") : null;
  if (named === "C") return null;
  if (sound === "alto sax") return "a";
  if (sound === "baritone sax") return "a'";
  if (sound === "tenor sax") return "d'";
  if (sound === "soprano sax") return "d";
  if (sound === "english horn" || sound === "french horn") return named === "E♭" ? "a" : "g";
  if (sound === "clarinet") return named === "A" ? "ees" : named === "E♭" ? "a," : "d";
  if (sound === "trumpet") return named === "A" ? "ees" : named === "D" ? "bes," : named === "E♭" ? "a," : "d";
  return null;
}

// ---- Written pitch, edited (#1023) ---------------------------------------------------------
//
// With View ▸ Written pitch on, what is typed, clicked or played is what the
// player reads: the note written as a B♭ clarinet's D is stored as the C it
// sounds. A tool that reads pitches runs on the score turned to written
// pitch (asWritten), keys and all, and the score is turned back after it.

/** A LilyPond absolute pitch ("bes,", "c''", "fis") as { d, alter }, or null. */
function pitchOfName(name) {
  const m = /^([a-g])((?:is|es|s)*)([',]*)$/.exec(String(name ?? ""));
  if (!m) return null;
  const alter = (m[2].match(/is/g) ?? []).length - (m[2].match(/es|(?<![ei])s/g) ?? []).length;
  const octaves = (m[3].match(/'/g) ?? []).length - (m[3].match(/,/g) ?? []).length;
  return { d: NAMES.indexOf(m[1]) + 7 * octaves, alter };
}

/** How far `\\transpose c <to>` moves the notes ("d" a tone up, "a," a minor third down): { steps, semitones }, or null. */
export function shiftOfTarget(to) {
  const p = pitchOfName(to);
  if (!p) return null;
  const shift = { steps: p.d, semitones: midiKey(p.d, p.alter) - 48 };
  return shift.steps === 0 && shift.semitones === 0 ? null : shift;
}

// ---- \transposition, read and written (#1023) ----
//
// `\transposition bes` before a note says that from there on the staff's
// notes are written as a B♭ instrument's player reads them: the engraver
// plays them a tone lower. The model keeps every note as it sounds, as
// everywhere else: the text read is brought to concert pitch after each
// \transposition (fromParsed), and the text written puts the notes back
// at written pitch there (toLilyPond, textScore). The command is kept on
// its note (`ev.before`) and moves with it.

const TRANSPOSITION = /^\\transposition ([a-g](?:is|es|s)*[',]*)$/;

/** The pitch a `\\transposition` command (as kept in `ev.before`) names, or null. */
function transpositionIn(text) {
  return TRANSPOSITION.exec(text)?.[1] ?? null;
}

/** How far `\\transposition <to>` writes the notes from how they sound, as `\\transpose c <this>` says it ("bes" → "d"), or null for c'. */
export function targetOf(to) {
  const p = pitchOfName(to);
  if (!p) return null;
  const written = transposePitch({ d: 0, alter: 0 }, 7 - p.d, 60 - midiKey(p.d, p.alter));
  return written.d === 0 && written.alter === 0 ? null : lilyName(written);
}

/** A pitch as transpositionOf names it: E♭ and A♭ as "ees" and "aes". */
export const lilyName = (p) => spellPitch(p.d, p.alter).replace(/^([ea])s/, "$1es");

/** The \\transposition written before staff `staff`'s first note: its pitch, "" for c' (none), undefined when there is none. */
function startTransposition(staff) {
  let found;
  for (const ev of staff.events ?? []) {
    for (const text of ev.before ?? []) {
      const to = transpositionIn(text);
      if (to) found = to;
    }
    if (!ev.rest) break;
  }
  return found === undefined ? undefined : targetOf(found) ? found : "";
}

/** Each \\transposition of the staff of lane `u` (any of its voices), in time: [{ t, to, shift }]. */
export function transpositionMarks(score, u) {
  const marks = [];
  for (const lane of voiceLanes(score, u)) {
    const staff = score.staves[lane];
    if (!staff.events.some((ev) => ev.before?.some((text) => transpositionIn(text)))) continue;
    const times = starts(staff);
    staff.events.forEach((ev, i) => {
      for (const text of ev.before ?? []) {
        const to = transpositionIn(text);
        if (to) marks.push({ t: times[i], to, shift: shiftOfTarget(targetOf(to)) });
      }
    });
  }
  return marks.sort((x, y) => x.t - y.t);
}

/** Whether any staff of `score` says its own \\transposition. */
export function hasTranspositions(score) {
  return score.staves.some((staff) => staff.events.some((ev) => ev.before?.some((text) => transpositionIn(text))));
}

/**
 * The score as its text writes it: after each \\transposition, the notes
 * and the keys at written pitch — or null when no staff has one. `written`:
 * as View ▸ Written pitch shows it, the staves before their first
 * \\transposition at the written pitch their instrument says too.
 */
function textScore(score, written) {
  if (!hasTranspositions(score)) return null;
  const copy = JSON.parse(JSON.stringify(score));
  const marked = (s, u) => (transpositionMarks(s, u).length ? (written ? writtenShifts : textShifts)(s, u) : { at: () => null, points: [] });
  moveStaves(copy, shiftedStaves(copy, marked), 1);
  return copy;
}

export const clampKey = (k) => Math.max(-7, Math.min(7, k));

/**
 * How far the staff of lane `u` is written from how it sounds, through
 * time: `{ at(t), points }` — `at` the shift at time `t` (null: as it
 * sounds), `points` the times it may change at.
 */
export function writtenShifts(score, u) {
  const first = shiftOfTarget(transpositionOf(score.staves[u]));
  const marks = transpositionMarks(score, u);
  const at = (t) => {
    const mark = marks.findLast((m) => m.t <= t + 1e-6);
    return mark ? mark.shift : first;
  };
  return { at, points: marks.map((m) => m.t) };
}

/** How far the text writes staff `u`'s notes from how they sound: from each \\transposition on (as writtenShifts). */
export function textShifts(score, u) {
  const marks = transpositionMarks(score, u);
  return { at: (t) => marks.findLast((m) => m.t <= t + 1e-6)?.shift ?? null, points: marks.map((m) => m.t) };
}

/** Lane `lane`'s notes moved by the shift in force at each one's time, `sign` -1 to move them back. */
function shiftLane(score, lane, at, sign) {
  const staff = score.staves[lane];
  const times = starts(staff);
  staff.events.forEach((ev, i) => {
    const shift = at(times[i]);
    if (!shift) return;
    const by = (p) => transposePitch(p, sign * shift.steps, sign * shift.semitones);
    if (!ev.rest && ev.pitches.length) {
      const moved = ev.pitches.map(by);
      followHeads(ev, ev.pitches, moved);
      ev.pitches = moved;
    }
    for (const g of [...(ev.graces ?? []), ...(ev.afterGraces ?? [])]) moveGraceTo(g, g.pitches.map(by));
  });
}

/** Staff `u`'s keys from its start: [{ bar, pos, key, mode }], the first at 0. */
export function keyList(score, u) {
  const first = staffKeyAt(score, u, 0, 0);
  const out = [{ bar: 0, pos: 0, key: first.key, mode: first.mode ?? "major" }];
  for (const m of keyChanges(score, u)) if (m.bar > 0 || m.pos > 0) out.push({ bar: m.bar, pos: m.pos, key: m.key, mode: m.mode ?? "major" });
  return out;
}

/** Staff `u` given the keys `list` (as keyList): the score's own when they are, else a key of its own. */
function setKeyList(score, u, list) {
  const staff = score.staves[u];
  const kept = list.filter((m, k) => k === 0 || m.key !== list[k - 1].key || m.mode !== list[k - 1].mode);
  const bare = { ...score, staves: score.staves.map((x, k) => (k === u ? { ...x, key: undefined, keys: undefined, mode: undefined } : x)) };
  const plain = keyList(bare, u);
  const along = plain.length === kept.length && plain.every((m, k) => m.bar === kept[k].bar && m.pos === kept[k].pos && m.mode === kept[k].mode);
  const by = kept[0].key - plain[0].key;
  delete staff.keys;
  delete staff.mode;
  delete staff.key;
  // The score's keys, or the score's moved as far all along (a horn in E♭): no keys of its own.
  if (along && plain.every((m, k) => kept[k].key === clampKey(m.key + by))) {
    if (by !== 0) staff.key = kept[0].key;
    return;
  }
  staff.key = kept[0].key;
  staff.mode = kept[0].mode;
  staff.keys = kept.slice(1).map((m) => ({ bar: m.bar, pos: m.pos, key: m.key, ...(m.mode !== "major" ? { mode: m.mode } : {}) }));
}

/** Staff `u`'s keys moved as `shifts` moves its notes (`sign` -1: back), a key written where the shift changes. */
function shiftKeys(score, u, shifts, sign) {
  const list = keyList(score, u);
  const timeOf = (m) => barStart(score, m.bar) + m.pos;
  for (const t of shifts.points) {
    if (list.some((m) => Math.abs(timeOf(m) - t) < 1e-6)) continue;
    const b = barAt(score, t);
    const now = list.filter((m) => timeOf(m) <= t + 1e-6).pop();
    list.push({ bar: b, pos: t - barStart(score, b), key: now.key, mode: now.mode });
  }
  list.sort((x, y) => timeOf(x) - timeOf(y));
  const moved = list.map((m) => {
    const shift = shifts.at(timeOf(m));
    return shift ? { ...m, key: clampKey(m.key + sign * fifthsOf(shift.steps, shift.semitones)) } : m;
  });
  setKeyList(score, u, moved);
}

/** The staves of `score` written apart from how they sound, by `shiftsOf(u)`: [{ staff, shifts }]. */
export function shiftedStaves(score, shiftsOf) {
  return staffLanes(score)
    .filter((u) => !isDrums(score, u) && score.staves[u].raw == null && !isChords(score, u) && !isFigures(score, u))
    .map((u) => ({ staff: score.staves[u], shifts: shiftsOf(score, u) }))
    .filter(({ shifts }) => shifts.points.length || shifts.at(0));
}

/** The staves `moved` (as shiftedStaves) moved, notes and keys: `sign` 1 to written, -1 back. */
export function moveStaves(score, moved, sign) {
  for (const { staff, shifts } of moved) {
    const u = score.staves.indexOf(staff);
    if (u < 0) continue;
    for (const lane of voiceLanes(score, u)) shiftLane(score, lane, shifts.at, sign);
    shiftKeys(score, u, shifts, sign);
  }
}

// ---- Playing ----------------------------------------------------------------------------------
//
// A repeat is played out: its bars twice, or once for each of its endings,
// each pass followed by its ending — as LilyPond's \unfoldRepeats does, the
// first ending standing in for the passes that have none. The MIDI is
// written from the score played out (`toLilyPond(score, { unfold: true })`),
// and `playback` says when each bar sounds on each pass.

/**
 * The bars in the order they sound, every repeat played out, and the jumps
 * taken: at a D.S. or a D.C. (once) the music goes back to the segno or the
 * start and plays on without its repeats, to the Fine, or from To Coda to
 * the coda.
 */
export function playOrder(score) {
  const order = repeatOrder(score);
  const jumps = (score.changes ?? []).filter((c) => JUMPS[c.jump]);
  const back = jumps.find((c) => /^(ds|dc)/.test(c.jump));
  if (!back) return order;
  const at = order.lastIndexOf(back.bar);
  const segno = (score.changes ?? []).find((c) => c.mark === "segno" && c.bar <= back.bar);
  const from = back.jump.startsWith("ds") ? segno?.bar ?? 0 : 0;
  const fine = jumps.find((c) => c.jump === "fine" && c.bar >= from)?.bar;
  const toCoda = jumps.find((c) => c.jump === "to-coda" && c.bar >= from)?.bar;
  const coda = (score.changes ?? []).find((c) => c.mark === "coda" && c.bar > back.bar)?.bar;
  const again = [];
  const bars = barsOf(score);
  for (let b = from; b < bars; b++) {
    // The second time through, the repeats are not taken; an ending's
    // bars after the first are skipped with them.
    if ((score.repeats ?? []).some((r) => r.endings.length > 1 && b > r.to + r.endings[0] && b <= repeatEnd(r))) continue;
    again.push(b);
    if (back.jump.endsWith("fine") && b === fine) break;
    if (back.jump.endsWith("coda") && b === toCoda && coda != null) {
      for (let c = coda; c < bars; c++) again.push(c);
      break;
    }
  }
  // Before the D.S., a coda is not played: the music jumps over it.
  const first = order.slice(0, at + 1).filter((b) => coda == null || b < coda || !back.jump.endsWith("coda"));
  return [...first, ...again];
}

/** The bars in the order they sound, every repeat played out. */
function repeatOrder(score) {
  const total = barsOf(score);
  const order = [];
  const span = (from, n) => Array.from({ length: n }, (_, k) => from + k);
  let b = 0;
  while (b < total) {
    const r = (score.repeats ?? []).find((x) => x.from === b);
    if (!r) {
      order.push(b++);
      continue;
    }
    const passes = Math.max(r.times ?? 2, r.endings.length);
    const starts = [];
    let next = r.to + 1;
    for (const n of r.endings) {
      starts.push(next);
      next += n;
    }
    for (let pass = 0; pass < passes; pass++) {
      order.push(...span(r.from, r.to + 1 - r.from));
      if (!r.endings.length) continue;
      const e = Math.max(0, pass - (passes - r.endings.length));
      order.push(...span(starts[e], r.endings[e]));
    }
    b = next;
  }
  return order;
}

/** The beat and its speed in bar `b`, as secondsAt counts them: 100 a quarter when none is set. */
export function speedAt(score, b, marks = tempoMarks(score)) {
  let bpm = score.tempo?.bpm || DEFAULT_BPM;
  let base = score.tempo?.base || 4;
  // A speed set inside a bar holds from the next bar on (its own bar's rest is a ramp's: see tempoRamps).
  for (const m of marks) {
    if (m.bar > b || (m.bar === b && m.pos > 0) || !m.tempo?.bpm) continue;
    bpm = m.tempo.bpm;
    base = m.tempo.base || base;
  }
  return { bpm, base };
}

/** A lane's bars in the order they sound; a jump back says again the metre and the speed it returns to. */
function playedOut(score, s, bars) {
  const first = s === firstMusic(score);
  let previous = -1;
  return playOrder(score)
    .map((b) => {
      let jump = "";
      if (previous >= 0 && b !== previous + 1) {
        const [was, now] = [timeAt(score, previous), timeAt(score, b)];
        if (was[0] !== now[0] || was[1] !== now[1]) jump += `\\time ${now[0]}/${now[1]} `;
        const [before, after] = [speedAt(score, previous), speedAt(score, b)];
        if (first && (before.bpm !== after.bpm || before.base !== after.base)) jump += `\\tempo ${after.base || 4} = ${after.bpm} `;
      }
      previous = b;
      return jump + bars[b];
    })
    .join(" | ");
}

// ---- Kept as written: \override, \set, \tweak, \with, \layout, \paper ----------------------------
//
// What the model does not understand but must not lose is kept as the text
// wrote it, in the place it holds in the music:
//
// - `ev.before`: the commands written right before a note or rest that set
//   how things are drawn — \override, \revert, \set, \unset, \tweak, \hide,
//   \omit, with \once, \temporary or \undo before them — each its text. One
//   that holds on (not \once, not \tweak) stays in the music when its note
//   is written over or its bar taken away: it moves to what comes there.
// - `staff.withMore`: what a staff's \with says beside its names and sound
//   (\RemoveEmptyStaves, \override StaffSymbol.line-count = 1, \consists …).
// - `score.layout`: each \layout block, as written.
// - `score.paper.more`: what \paper says beside the paper, the margins, the
//   spreading of lines, the systems a page and the headers and footers.
//
// Each is read from the source with the notes' places in it (eui-score's
// `source_spans`), so a text the model wrote itself reads back the same.

/** The commands kept before a note: how they start. */
const KEPT_COMMANDS = ["override", "revert", "set", "unset", "tweak", "hide", "omit", "transposition"];
const KEPT_PREFIXES = ["once", "temporary", "undo", "single"];
/** The sizes notes are set in, from there on: kept as written too. */
export const KEPT_SIZES = ["teeny", "tiny", "small", "normalsize", "large", "huge"];
/**
 * The commands that switch how things are drawn from there on, with nothing
 * after them (#1039): the engraver reads them (shape notes, the sides of
 * slurs and ties, numbered metres…) or passes them over, and the model keeps
 * each as written, before the note it is written before. An arpeggio's
 * style is not among them: the model keeps it on the chord (`ev.arpStyle`).
 */
export const SHAPE_NOTES = ["aikenHeads", "aikenThinHeads", "sacredHarpHeads", "southernHarmonyHeads", "funkHeads", "walkerHeads"];
const KEPT_SWITCHES = [
  ...SHAPE_NOTES.flatMap((name) => [name, `${name}Minor`]),
  "slurUp", "slurDown", "slurNeutral", "slurDashed", "slurDotted", "slurSolid", "slurHalfDashed", "slurHalfSolid",
  "phrasingSlurUp", "phrasingSlurDown", "phrasingSlurNeutral", "phrasingSlurDashed", "phrasingSlurDotted", "phrasingSlurSolid",
  "tieUp", "tieDown", "tieNeutral", "tieDashed", "tieDotted", "tieSolid", "dynamicUp", "dynamicDown", "dynamicNeutral",
  "tupletUp", "tupletDown", "tupletNeutral", "textSpannerUp", "textSpannerDown", "textSpannerNeutral", "dotsUp", "dotsDown", "dotsNeutral",
  "textLengthOn", "textLengthOff", "markLengthOn", "markLengthOff", "hideNotes", "unHideNotes", "shiftOn", "shiftOnn", "shiftOnnn", "shiftOff",
  "mergeDifferentlyHeadedOn", "mergeDifferentlyHeadedOff", "mergeDifferentlyDottedOn", "mergeDifferentlyDottedOff",
  "numericTimeSignature", "defaultTimeSignature", "crescTextCresc", "dimTextDecresc", "dimTextDecr", "dimTextDim", "crescHairpin", "dimHairpin",
  "harmonicsOn", "harmonicsOff", "easyHeadsOn", "easyHeadsOff", "improvisationOn", "improvisationOff", "xNotesOn", "xNotesOff", "deadNotesOn", "deadNotesOff",
  "showStaffSwitch", "hideStaffSwitch",
];

/** The commands that draw the one note written after them another way (#1039). */
const KEPT_ONE_NOTE = ["deadNote", "xNote"];
/** What the model writes itself, so does not keep: a text span's words. */
const WRITTEN_BY_MODEL = /^\\override TextSpanner\.bound-details\.left\.text\b|^\\set (Staff\.)?timeSignatureFraction\b/;

/** Where the blanks and comments from `i` end. */
export function skipBlank(src, i) {
  for (;;) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src.startsWith("%{", i)) {
      const end = src.indexOf("%}", i + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (src[i] === "%") {
      const end = src.indexOf("\n", i);
      i = end < 0 ? src.length : end + 1;
    } else return i;
  }
}

/** Where the string starting at `i` (its opening quote) ends, after its closing one. */
export function stringEnd(src, i) {
  let k = i + 1;
  while (k < src.length && src[k] !== '"') k += src[k] === "\\" ? 2 : 1;
  return Math.min(src.length, k + 1);
}

/** Where `open` at `i` is closed by its `close`, past it; strings and comments skipped. */
export function balancedEnd(src, i, open, close) {
  let depth = 0;
  let k = i;
  while (k < src.length) {
    const c = src[k];
    if (c === '"') k = stringEnd(src, k);
    else if (c === "%" && open !== "(") k = skipBlank(src, k);
    else if (c === ";" && open === "(") {
      const end = src.indexOf("\n", k);
      k = end < 0 ? src.length : end + 1;
    } else {
      if (c === open) depth++;
      else if (c === close && --depth === 0) return k + 1;
      k++;
    }
  }
  return src.length;
}

/** Where a Scheme value at `i` (its #) ends: #red, ##t, #'(1 . 2), #(rgb-color 1 0 0), #{ … #}. */
export function schemeEnd(src, i) {
  let k = i + 1;
  // ##t, ##f, and a vector, ##(#t #t #f).
  if (src[k] === "#") return src[k + 1] === "(" ? balancedEnd(src, k + 1, "(", ")") : k + 1 + (/^[a-z]+/i.exec(src.slice(k + 1))?.[0].length ?? 0);
  if (src[k] === "{") {
    const end = src.indexOf("#}", k);
    return end < 0 ? src.length : end + 2;
  }
  while ("'`,".includes(src[k]) && k < src.length) k++;
  if (src[k] === "(") return balancedEnd(src, k, "(", ")");
  if (src[k] === '"') return stringEnd(src, k);
  while (k < src.length && !/[\s{}()"]/.test(src[k])) k++;
  return k;
}

/** The name of the command at `i` (a backslash), or null. */
export function commandAt(src, i) {
  return src[i] === "\\" ? /^\\([A-Za-z]+(?:-[A-Za-z]+)*)/.exec(src.slice(i, i + 64))?.[1] ?? null : null;
}

/**
 * The syllables `source` writes as markup (`\\markup \\rN { V 6 5 }`), in
 * its order, each as written: what is in the braces of \\addlyrics,
 * \\lyricmode, \\lyrics and \\lyricsto.
 */
export function lyricMarkups(source) {
  const out = [];
  if (!source) return out;
  const re = /\\(?:addlyrics|lyricmode|lyrics|lyricsto\s+(?:"[^"]*"|[A-Za-z]+))\s*\{/g;
  let past = 0;
  for (const m of source.matchAll(re)) {
    const open = m.index + m[0].length - 1;
    if (open < past) continue;
    const end = balancedEnd(source, open, "{", "}");
    past = end;
    let k = open + 1;
    while (k < end) {
      if (source[k] === '"') k = stringEnd(source, k);
      else if (source[k] === "%") k = Math.max(k + 1, skipBlank(source, k));
      else if (commandAt(source, k) === "markup") {
        const to = markupEnd(source, k + 7);
        out.push(source.slice(k, to).replace(/\s+/g, " ").trim());
        k = to;
      } else k++;
    }
  }
  return out;
}

/** Where a markup at `i` ends: its commands, their Scheme, then a braced list, a string or a word. */
export function markupEnd(src, i) {
  let k = skipBlank(src, i);
  for (let guard = 0; guard < 64 && k < src.length; guard++) {
    if (src[k] === "{") return balancedEnd(src, k, "{", "}");
    if (src[k] === '"') return stringEnd(src, k);
    if (src[k] === "#") k = skipBlank(src, schemeEnd(src, k));
    else if (src[k] === "\\") {
      const name = commandAt(src, k);
      if (!name) return k + 1;
      k = skipBlank(src, k + 1 + name.length);
      // A command that takes nothing: the markup ends with it.
      if (["null", "hspace", "vspace", "fromproperty"].includes(name) && src[k] !== "#") return k;
    } else {
      while (k < src.length && !/[\s{}"\\]/.test(src[k])) k++;
      return k;
    }
  }
  return k;
}

/** Where a value at `i` ends: Scheme, a string, a markup, a number with its unit, \default, a word. */
export function valueEnd(src, i) {
  const k = skipBlank(src, i);
  if (src[k] === "#") return schemeEnd(src, k);
  if (src[k] === '"') return stringEnd(src, k);
  const name = commandAt(src, k);
  if (name === "markup" || name === "markuplist") return markupEnd(src, k + 1 + name.length);
  if (name) return k + 1 + name.length;
  const number = /^-?\d+(?:\.\d+)?(?:\s*\\(?:mm|cm|in|pt))?/.exec(src.slice(k, k + 32));
  if (number) return k + number[0].length;
  let end = k;
  while (end < src.length && !/[\s{}"\\]/.test(src[end])) end++;
  return end;
}

/** Where a grob's or a property's path at `i` ends: Staff.NoteHead.color, and old #'symbols after it. */
function pathEnd(src, i) {
  let k = skipBlank(src, i);
  if (src[k] === "#") k = schemeEnd(src, k);
  else while (k < src.length && /[A-Za-z0-9.\-]/.test(src[k])) k++;
  for (;;) {
    const next = skipBlank(src, k);
    // An old #'symbol of the path; #'(0 . 1) is a value.
    if (src.startsWith("#'", next) && /[A-Za-z]/.test(src[next + 2] ?? "")) k = schemeEnd(src, next);
    else return k;
  }
}

/**
 * A command kept before a note, read at `i` (its backslash): `{ end, text }`,
 * or null when it is not one, or is one the model writes itself.
 */
function keptCommandAt(src, i) {
  const name = commandAt(src, i);
  if (!name) return null;
  let k = i + 1 + name.length;
  if (KEPT_PREFIXES.includes(name)) {
    const inner = keptCommandAt(src, skipBlank(src, k));
    return inner ? { end: inner.end, text: `\\${name} ${inner.text}`, tweak: inner.tweak } : null;
  }
  // \\deadNote e4, \\xNote e4: the one note after it, drawn as a cross — its own, as a \\tweak is.
  if (KEPT_ONE_NOTE.includes(name)) return { end: k, text: `\\${name}`, tweak: true };
  if (KEPT_SIZES.includes(name) || KEPT_SWITCHES.includes(name)) return { end: k, text: `\\${name}`, tweak: false };
  if (!KEPT_COMMANDS.includes(name)) return null;
  // \\transposition bes: the pitch its written c' sounds (#1023).
  if (name === "transposition") {
    const end = pitchEnd(src, k);
    return end > skipBlank(src, k) ? { end, text: src.slice(i, end).replace(/\s+/g, " ").trim(), tweak: false } : null;
  }
  k = pathEnd(src, k);
  if (name === "override" || name === "set") {
    const eq = skipBlank(src, k);
    if (src[eq] === "=") k = eq + 1;
    k = valueEnd(src, k);
  } else if (name === "tweak") {
    // \tweak color #red: a property then its value (\tweak NoteHead.color …, \tweak #'color …).
    k = valueEnd(src, k);
  }
  const text = src.slice(i, k).replace(/\s+/g, " ").trim();
  if (WRITTEN_BY_MODEL.test(text)) return null;
  return { end: k, text, tweak: name === "tweak" };
}

/** Where what a block command at `i` takes ends: `\\with { … }`, `\\layout { … }` and the like. */
export function blockEnd(src, i) {
  const k = skipBlank(src, i);
  return src[k] === "{" ? balancedEnd(src, k, "{", "}") : k;
}

/**
 * The commands kept before each note and rest of `source`, by the
 * engraver's number for it: Map i → [text]. `spans` are `source_spans`.
 */
export function keptCommands(source, spans) {
  const out = new Map();
  if (!source || !Array.isArray(spans)) return out;
  const ends = spans.filter(Boolean).map((sp) => sp[1]).sort((x, y) => x - y);
  spans.forEach((span, i) => {
    if (!span) return;
    // From the end of the note written just before it in the text (the last end at or before its start).
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ends[mid] <= span[0]) lo = mid + 1;
      else hi = mid;
    }
    const from = lo > 0 ? ends[lo - 1] : 0;
    const kept = [];
    let k = from;
    while (k < span[0]) {
      const c = source[k];
      if (c === '"') k = stringEnd(source, k);
      else if (c === "%") k = skipBlank(source, k);
      else if (c === "#") k = schemeEnd(source, k);
      else if (c === "\\") {
        const name = commandAt(source, k);
        if (!name) {
          k += 2;
          continue;
        }
        // Blocks that hold settings of their own, and words: passed over whole.
        if (["with", "layout", "paper", "header", "midi"].includes(name)) {
          k = blockEnd(source, k + 1 + name.length);
          continue;
        }
        if (name === "markup" || name === "markuplist") {
          k = markupEnd(source, k + 1 + name.length);
          continue;
        }
        // After a note's -, ^ or _ it is that note's, not the next one's.
        const attached = k > 0 && "-^_".includes(source[k - 1]);
        const command = attached ? null : keptCommandAt(source, k);
        if (!command || command.end > span[0]) {
          k += 1 + name.length;
          continue;
        }
        // A \tweak is the next note's only when that note follows it.
        const next = skipBlank(source, command.end);
        if (!command.tweak || next === span[0]) kept.push(command.text);
        k = command.end;
      } else k++;
    }
    if (kept.length) out.set(i, kept);
  });
  // \\deadNote { e4 a }: each note in the braces is one of them.
  for (const m of source.matchAll(new RegExp(`\\\\(${KEPT_ONE_NOTE.join("|")})\\s*\\{`, "g"))) {
    const open = m.index + m[0].length - 1;
    const end = balancedEnd(source, open, "{", "}");
    spans.forEach((span, i) => {
      if (span && span[0] > open && span[0] < end && !(out.get(i) ?? []).includes(`\\${m[1]}`)) out.set(i, [`\\${m[1]}`, ...(out.get(i) ?? [])]);
    });
  }
  return out;
}

// A \\tweak written on what follows a note — an articulation, a dynamic,
// words, a slur — `c4-\\tweak color #red ->`, `-\\tweak extra-offset #'(0 . 1)
// ^"x"`: kept on the note, `ev.tweaks` [{ on, lead, text }], `on` what it
// tweaks (see postEventAt), `lead` the -, ^ or _ written before it, `text`
// the \\tweak (or the several written one after another). It is written
// again before what it tweaks as long as the note has that.

/** The articulations written with a sign: -> -. -- -^ -! -_ -+. */
const SCRIPT_SIGNS = { ">": "accent", ".": "staccato", "-": "tenuto", "^": "marcato", "!": "staccatissimo", _: "portato", "+": "stopped" };
/** The commands written after a note, by what of the note they are. */
const POST_COMMANDS = { glissando: "gliss", arpeggio: "arpeggio", laissezVibrer: "lv", repeatTie: "repeatTie", sustainOn: "pedalOn", sustainOff: "pedalOff", startTextSpan: "spanStart" };

/** What is written before a post-event to set how it is drawn: a \\tweak, or a curve's \\shape (#1020). */
export const TWEAKS = ["tweak", "shape"];

/** The \\tweak or the \\shape at `i` (its backslash): { end, text }, or null. */
export function tweakAt(src, i) {
  if (commandAt(src, i) !== "shape") return keptCommandAt(src, i);
  const end = valueEnd(src, i + 6);
  return end > i + 6 ? { end, text: src.slice(i, end).replace(/\s+/g, " ").trim() } : null;
}

/** What the post-event at `i` is, for a \\tweak before it: { on, end }, or null. */
function postEventAt(src, i) {
  let k = i;
  if ("-^_".includes(src[k] ?? "")) {
    if (SCRIPT_SIGNS[src[k + 1]]) return { on: `art:${SCRIPT_SIGNS[src[k + 1]]}`, end: k + 2 };
    k++;
  }
  const digits = /^\d+/.exec(src.slice(k, k + 4))?.[0];
  if (digits) return { on: `finger:${digits}`, end: k + digits.length };
  if (src[k] === '"') {
    const end = stringEnd(src, k);
    return { on: `text:${src.slice(k + 1, end - 1).replace(/\\(.)/g, "$1")}`, end };
  }
  if (src[k] === "(") return { on: "slur", end: k + 1 };
  if (src[k] === "~") return { on: "tie", end: k + 1 };
  if (src.startsWith("\\(", k)) return { on: "phrase", end: k + 2 };
  if (src.startsWith("\\<", k) || src.startsWith("\\>", k)) return { on: "hairpin", end: k + 2 };
  if (src.startsWith("\\!", k)) return { on: "hairpinEnd", end: k + 2 };
  const name = commandAt(src, k);
  if (!name) return null;
  const end = k + 1 + name.length;
  if (name === "markup") {
    // Words in \\markup: by their text, as the engraver reads it.
    const to = markupEnd(src, end);
    const inner = src.slice(end, to);
    const quoted = /"((?:[^"\\]|\\.)*)"/.exec(inner)?.[1];
    const words = quoted != null ? quoted.replace(/\\(.)/g, "$1") : inner.replace(/\\[A-Za-z-]+|[{}]/g, " ").trim().replace(/\s+/g, " ");
    return { on: `text:${words}`, end: to };
  }
  if (DYNAMICS.includes(name)) return { on: "dynamic", end };
  if (HAIRPIN_WORDS.includes(name)) return { on: "hairpin", end };
  if (SCRIPTS[name]) return { on: `art:${name}`, end };
  if (POST_COMMANDS[name]) return { on: POST_COMMANDS[name], end };
  return null;
}

/**
 * The \\tweak written on each note's post-events in `source`, by the
 * engraver's number for the note: Map i → [{ on, lead, text }]. `spans` are
 * `source_spans`.
 */
/**
 * The words written as \\markup after each note of `source`, as written,
 * by the engraver's number for the note: Map i → [{ words, raw }], `words`
 * what they say (letters and figures only), `raw` the markup. What the
 * model keeps of words — their text, italic or bold — does not say a
 * markup of several faces; this does.
 */
export function postMarkups(source, spans) {
  const out = new Map();
  if (!source || !Array.isArray(spans) || !source.includes("\\markup")) return out;
  const order = spans.map((sp, i) => (sp ? i : -1)).filter((i) => i >= 0).sort((x, y) => spans[x][0] - spans[y][0] || x - y);
  order.forEach((i, n) => {
    if (n > 0 && spans[order[n - 1]][0] === spans[i][0]) return;
    const next = order.slice(n + 1).find((j) => spans[j][0] > spans[i][0]);
    const to = next == null ? source.length : spans[next][0];
    const found = [];
    let k = spans[i][1];
    while (k < to) {
      const c = source[k];
      if (c === '"') k = stringEnd(source, k);
      else if (c === "%") k = Math.max(k + 1, skipBlank(source, k));
      else if (c === "#") k = schemeEnd(source, k);
      else if (commandAt(source, k) === "markup" && "-^_".includes(source[k - 1] ?? "")) {
        const end = markupEnd(source, k + 7);
        if (end > to) break;
        const raw = source.slice(k, end).replace(/\s+/g, " ").trim();
        found.push({ words: lettersOf(raw.replace(/\\[A-Za-z-]+/g, " ")), raw });
        k = end;
      } else k++;
    }
    if (found.length) out.set(i, found);
  });
  return out;
}

/** The letters and figures of `text`, nothing else: how words read and words written are told to be the same. */
export const lettersOf = (text) => String(text).replace(/[^\p{L}\p{N}]/gu, "");

export function postTweaks(source, spans) {
  const out = new Map();
  if (!source || !Array.isArray(spans)) return out;
  const order = spans.map((sp, i) => (sp ? i : -1)).filter((i) => i >= 0).sort((x, y) => spans[x][0] - spans[y][0] || x - y);
  order.forEach((i, n) => {
    // A note numbered twice (written once): the first number's.
    if (n > 0 && spans[order[n - 1]][0] === spans[i][0]) return;
    const from = spans[i][1];
    const next = order.slice(n + 1).find((j) => spans[j][0] > spans[i][0]);
    const to = next == null ? source.length : spans[next][0];
    const found = [];
    let k = from;
    while (k < to) {
      const c = source[k];
      if (c === '"') k = stringEnd(source, k);
      else if (c === "%") k = skipBlank(source, k);
      else if (c === "#") k = schemeEnd(source, k);
      else if ("-^_".includes(c) && TWEAKS.includes(commandAt(source, skipBlank(source, k + 1)))) {
        // One after another, each with its own sign or not: -\tweak color #red -\tweak Slur.extra-offset #'(1 . 0) -\shape #'(…) (
        const texts = [];
        let j = skipBlank(source, k + 1);
        for (;;) {
          const dash = "-^_".includes(source[j] ?? "") && texts.length ? skipBlank(source, j + 1) : j;
          if (!TWEAKS.includes(commandAt(source, dash))) break;
          const command = tweakAt(source, dash);
          if (!command) break;
          texts.push(dash === j ? command.text : `-${command.text}`);
          j = skipBlank(source, command.end);
        }
        const target = texts.length ? postEventAt(source, j) : null;
        if (target && target.end <= to) {
          found.push({ on: target.on, lead: c, text: texts.join(" ") });
          k = target.end;
        } else k = j + 1;
      } else k++;
    }
    if (found.length) out.set(i, found);
  });
  return out;
}

/** Events as LilyPond, their tuplets (one in another too) around them, with no bar checks. */
function plainMusic(events) {
  const parts = [];
  let open = null;
  let inner = null;
  for (const ev of events) {
    const tid = tupletGroup(ev);
    const iid = ev.tuplet?.outer ? ev.tuplet.id : null;
    if (inner !== null && (iid !== inner || tid !== open)) {
      parts.push("}");
      inner = null;
    }
    if (open !== null && tid !== open) {
      parts.push("}");
      open = null;
    }
    if (tid !== null && open === null) {
      const around = ev.tuplet.outer ?? ev.tuplet;
      parts.push(`\\tuplet ${around.n}/${around.d} {`);
      open = tid;
    }
    if (iid !== null && inner === null) {
      parts.push(`\\tuplet ${ev.tuplet.n}/${ev.tuplet.d} {`);
      inner = iid;
    }
    parts.push(eventText(ev));
  }
  if (inner !== null) parts.push("}");
  if (open !== null) parts.push("}");
  return parts.join(" ");
}

/** An ossia as LilyPond: its staff, its \\with, its clef, its music. */
function ossiaText(o) {
  const clef = o.clef && o.clef !== "treble" ? `\\clef ${clefText(o.clef)} ` : "";
  return `\\new Staff \\with { ${o.with} } { ${clef}${plainMusic(o.events)} }`;
}

/** Where a pitch written at `i` ends: c, fis'', bes,! … */
export function pitchEnd(src, i) {
  const k = skipBlank(src, i);
  const m = /^[a-z]+[',]*[!?]?/.exec(src.slice(k, k + 16));
  return m ? k + m[0].length : k;
}

/**
 * How a stretch of two parts on one staff is set, as a part says it from a
 * note on (`ev.combineMode`, a marker — see MARKERS): as the notes ask
 * (`automatic`), two voices (`apart`), one chord (`chords`), one note for
 * both, "a2" (`unisono`), part I or part II alone, "Solo" (`soloI`,
 * `soloII`). Each with the end of its \\partCombine… command.
 */
export const COMBINE_MODES = { automatic: "Automatic", apart: "Apart", chords: "Chords", unisono: "Unisono", soloI: "SoloI", soloII: "SoloII" };

/** Starts of a lane's events, and where it ends. */
export function eventTimes(events) {
  const at = [];
  let t = 0;
  for (const ev of events) {
    at.push(t);
    t += ticksOf(ev);
  }
  return { at, end: t };
}

/** The \\partCombine… commands of two parts as the engraver hears them: [[tick, mode]] by time, part I's first. */
export function combineModes(partI, partII) {
  const said = (events) => {
    const { at } = eventTimes(events);
    return events.map((ev, i) => [at[i], ev.combineMode]).filter(([, mode]) => COMBINE_MODES[mode]);
  };
  return [...said(partI), ...said(partII)].sort((x, y) => x[0] - y[0]);
}

/** The mode in force at `t` among `modes` (combineModes): the last said by then. */
export const combineModeIn = (modes, t) => modes.findLast(([at]) => at <= t + 1e-6)?.[1] ?? "automatic";

/**
 * Which notes and rests of two parts the engraver draws when it combines
 * them, as its part combiner does (eui-score's combine.rs): [shownI, shownII],
 * a flag per event. The parts are cut where both start something; a stretch
 * is set apart (both drawn), as one note or one chord (part I's drawn), as
 * a solo (the part playing drawn), or as rests (part I's, or part II's where
 * part I's are spacers and its own are not) — as its notes ask, or as the
 * part's \\partCombine… command in force says (`ev.combineMode`).
 */
export function combinedShown(partI, partII) {
  const a = eventTimes(partI);
  const b = eventTimes(partII);
  const cuts = [...new Set([0, Math.max(a.end, b.end), ...[...a.at, a.end].filter((t) => b.at.includes(t) || t >= b.end), ...[...b.at, b.end].filter((t) => t >= a.end)])].sort((x, y) => x - y);
  const modes = combineModes(partI, partII);
  const shownI = partI.map(() => false);
  const shownII = partII.map(() => false);
  const allRests = (list, events) => list.every((i) => events[i].rest);
  const sorted = (ev) => [...new Set(ev.pitches.map((p) => `${p.d}:${p.alter}`))].sort().join(" ");
  for (let n = 0; n + 1 < cuts.length; n++) {
    const [t0, t1] = [cuts[n], cuts[n + 1]];
    const ia = a.at.map((t, i) => i).filter((i) => a.at[i] >= t0 && a.at[i] < t1);
    const ib = b.at.map((t, i) => i).filter((i) => b.at[i] >= t0 && b.at[i] < t1);
    const show = (list, flags) => list.forEach((i) => (flags[i] = true));
    // One note of each part, as long as the other's.
    const pair = ia.length === 1 && ib.length === 1 && ticksOf(partI[ia[0]]) === ticksOf(partII[ib[0]]) && !partI[ia[0]].rest && !partII[ib[0]].rest;
    // As the notes ask.
    const byNotes = () => {
      if (allRests(ia, partI) && allRests(ib, partII)) return "rests";
      if (allRests(ib, partII)) return "soloI";
      if (allRests(ia, partI)) return "soloII";
      if (!pair) return "apart";
      const [x, y] = [partI[ia[0]], partII[ib[0]]];
      const ds = (ev) => ev.pitches.map((p) => p.d);
      const chords = Math.min(...ds(x)) >= Math.max(...ds(y)) && Math.max(...ds(x)) - Math.min(...ds(y)) <= 8 && Boolean(x.tie) === Boolean(y.tie) && Boolean(x.tuplet) === Boolean(y.tuplet);
      return sorted(x) === sorted(y) || chords ? "one" : "apart";
    };
    // As a command says: the engraver's `forced`.
    const forced = (mode) => {
      const auto = byNotes();
      if (mode === "apart") return auto === "rests" ? "rests" : "apart";
      if (mode === "chords") return pair ? "one" : auto;
      if (mode === "unisono") return allRests(ia, partI) && !allRests(ib, partII) ? "soloII" : "one";
      if (mode === "soloI" || mode === "soloII") return mode;
      return auto;
    };
    let state;
    // Past the end of a part, the other is alone.
    if (!ib.length && !allRests(ia, partI)) state = "soloI";
    else if (!ia.length && !allRests(ib, partII)) state = "soloII";
    else if (!ia.length || !ib.length) state = "rests";
    else state = forced(combineModeIn(modes, t0));
    if (state === "apart") {
      show(ia, shownI);
      show(ib, shownII);
    } else if (state === "soloII") show(ib, shownII);
    else if (state === "rests") {
      const spacers = (list, events) => list.every((i) => events[i].spacer);
      if (spacers(ia, partI) && !spacers(ib, partII)) show(ib, shownII);
      else show(ia, shownI);
    } else show(ia, shownI);
  }
  // A spacer is never drawn.
  return [shownI.map((x, i) => x && !partI[i].spacer), shownII.map((x, i) => x && !partII[i].spacer)];
}

/**
 * The items of a \\partCombine staff's two parts marked: one the engraver does
 * not draw is `hidden`, and `partner` is the item drawn for it — the other
 * part's at the same moment (or the one sounding then).
 */
function markParts(score, items, from, middle) {
  const first = items[from]?.staff;
  const second = items[middle]?.staff;
  if (first == null || second == null) return;
  const [laneI, laneII] = [score.staves[first], score.staves[second]];
  const [shownI, shownII] = combinedShown(laneI.events, laneII.events);
  const atI = eventTimes(laneI.events).at;
  const atII = eventTimes(laneII.events).at;
  const itemI = new Map();
  const itemII = new Map();
  for (let k = from; k < items.length; k++) (k < middle ? itemI : itemII).set(items[k].index, k);
  const partner = (at, t, shown, item) => {
    let best = -1;
    at.forEach((x, i) => {
      if (x <= t && shown[i] && item.has(i)) best = i;
    });
    return best >= 0 ? item.get(best) : null;
  };
  for (let k = from; k < items.length; k++) {
    const it = items[k];
    const one = k < middle;
    if ((one ? shownI : shownII)[it.index] ?? true) continue;
    it.hidden = true;
    const t = (one ? atI : atII)[it.index];
    const other = one ? partner(atII, t, shownII, itemII) : partner(atI, t, shownI, itemI);
    if (other != null) it.partner = other;
  }
}

/** The lower staff's rest for each of an \\autoChange voice's events: drawn where its note is not there. */
function echoItems(score, s) {
  const split = midiOfPitchName(score.staves[s].autoChange?.split) ?? 60;
  return score.staves[s].events.map((ev, index) => {
    const low = ev.rest ? null : Math.min(...ev.pitches.map((p) => midiKey(p.d, p.alter)));
    const drawn = ev.rest ? !ev.spacer : low >= split;
    return { staff: s, index, echo: true, ...(drawn ? {} : { hidden: true }) };
  });
}

/** The MIDI key of a LilyPond pitch name (c', fis, bes,,), or null. */
function midiOfPitchName(name) {
  const m = /^([a-g])((?:is|es|s)*)([',]*)$/.exec(String(name ?? ""));
  if (!m) return null;
  const alter = (m[2].match(/is/g) ?? []).length - (m[2].match(/es|(?<![ei])s/g) ?? []).length;
  const octave = (m[3].match(/'/g) ?? []).length - (m[3].match(/,/g) ?? []).length;
  return 48 + NATURAL[NAMES.indexOf(m[1])] + alter + 12 * octave;
}

export function oddWriting(score, b) {
  const c = changeAt(score, b);
  if (!c?.len || c.cadenza != null || (c.timeAt == null && c.partialAt == null)) return null;
  const from = barStart(score, b);
  const at = starts(score.staves[firstMusic(score)] ?? { events: [] });
  const hits = (pos) => pos < 1e-6 || at.some((x) => Math.abs(x - from - pos) < 1e-6);
  if (c.timeAt != null) {
    const next = changeAt(score, b + 1);
    if (next?.time && c.timeAt > 0 && c.timeAt <= c.len && c.len === Math.max(c.timeAt, (WHOLE * next.time[0]) / next.time[1]) && hits(c.timeAt)) {
      return { kind: "time", pos: c.timeAt, time: next.time, parts: next.parts ?? null };
    }
  }
  const pos = c.partialAt != null && c.partialAt < c.len && hits(c.partialAt) ? c.partialAt : 0;
  const ticks = c.len - pos;
  return ticks % (WHOLE / 128) === 0 ? { kind: "partial", pos, ticks } : null;
}
