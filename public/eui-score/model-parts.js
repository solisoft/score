// Transposing instruments: \transposition read and written, a staff's
// written pitch, the parts as their players read them.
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
    barStart, isChords, isDrums, isFigures, starts, ticksOf, upperOf,
  },
  {
    INSTRUMENTS, barLength, isBareRest, rests,
  },
  {
    MARGINS, desksKept, hasTranspositions, isLane, isPlain, keyList, laneOfVoice, metaLaneKeys, moveStaves,
    partLayoutKept, shiftedStaves, staffLanes, textShifts, valueEnd, voiceLanes,
  },
] = await Promise.all([
  import(`./words.js${V}`),
  /** @type {Promise<typeof import("./model-music.js")>} */ (import(`./model-music.js${V}`)),
  /** @type {Promise<typeof import("./model-score.js")>} */ (import(`./model-score.js${V}`)),
  /** @type {Promise<typeof import("./model-write.js")>} */ (import(`./model-write.js${V}`)),
]);

/** Lanes `at` and after moved by `by` in what the meta line keys by lane (META_KEYS' `lanes`). */
export function shiftMetaLanes(meta, at, by) {
  if (!meta) return;
  for (const [, lanes] of metaLaneKeys()) {
    const map = lanes.of(meta);
    if (!isPlain(map)) continue;
    // An audio track's ("audio-1", #390) is no staff's lane: it stays as it is.
    const moved = (key) => {
      const lane = lanes.lane(key);
      return isLane(lane) && Number(lane) >= at ? lanes.rekey(key, Number(lane) + by) : key;
    };
    lanes.put(meta, Object.fromEntries(Object.entries(map).map(([key, value]) => [moved(key), value])));
  }
}

/** What the meta line keys by a lane `gone(lane)` answers true for taken away; a key it empties goes. */
export function dropMetaLanes(meta, gone) {
  if (!meta) return;
  for (const [, lanes] of metaLaneKeys()) {
    const map = lanes.of(meta);
    if (!isPlain(map)) continue;
    const kept = Object.fromEntries(Object.entries(map).filter(([key]) => !(isLane(lanes.lane(key)) && gone(Number(lanes.lane(key))))));
    if (Object.keys(kept).length === Object.keys(map).length) continue;
    if (Object.keys(kept).length) lanes.put(meta, kept);
    else lanes.clear(meta);
  }
}

/** Which of INSTRUMENTS lane `s` is — its sound and, among those sharing it, its name — or -1. */
export function instrumentOf(score, s) {
  const staff = score.staves[upperOf(score, s)];
  if (staff.drums) return INSTRUMENTS.findIndex((it) => it.drums);
  const sound = staff.instrument || "acoustic grand";
  const same = INSTRUMENTS.map((it, k) => (it.sound === sound ? k : -1)).filter((k) => k >= 0);
  const named = same.find((k) => INSTRUMENTS[k].name === staff.name);
  // A sung part played by a trumpet (audio-import.js) keeps its voice's own range.
  const voice = sound === "trumpet" ? INSTRUMENTS.findIndex((it) => it.family === "Voices" && it.name === staff.name) : -1;
  return named ?? (voice >= 0 ? voice : same[0] ?? -1);
}

export function paperFrom(p) {
  const out = { size: p?.size ?? null, staffSize: p?.staff_size ?? null };
  for (const [field] of MARGINS) out[field] = p?.[field] ?? null;
  out.evenPages = p?.even_pages ?? null;
  out.systemsPerPage = null;
  out.marks = null;
  return out;
}

// ---- The words' font (#1028) -----------------------------------------------------------------
//
// `score.paper.font`: the font the titles, the lyrics and the words over the
// music are set in — written in \paper as LilyPond 2.24 names its roman font,
// property-defaults.fonts.serif = "TeX Gyre Pagella" — null for the
// engraver's own, TeX Gyre Schola, which LilyPond sets its text in. Read back
// from the text by model-read.js (paperFont); a name the engraver has not got
// is kept as written (the engraver warns of it and sets the words in Schola).

/** The fonts the engraver has for the words, its own first. */
export const TEXT_FONTS = ["TeX Gyre Schola", "TeX Gyre Pagella", "TeX Gyre Termes"];

/** The words' font: one of TEXT_FONTS; null, "" or Schola for the engraver's own. */
export function setTextFont(score, name) {
  const font = String(name ?? "").trim();
  if (font && !TEXT_FONTS.includes(font)) throw new Error(tr("no such font: {font}", { font }));
  const paper = { ...(score.paper ?? paperFrom(null)) };
  if (font && font !== TEXT_FONTS[0]) paper.font = font;
  else delete paper.font;
  score.paper = paper;
}

/** The score read from a text with \\transposition: its notes and keys brought to concert pitch after each. */
export function concertFromText(score) {
  if (!hasTranspositions(score)) return;
  moveStaves(score, shiftedStaves(score, textShifts), -1);
  // The score's key was read from its first staff, a transposing one: every staff now
  // in the same key of its own (and none changing it) makes that the score's.
  const lanes = staffLanes(score).filter((u) => !isDrums(score, u) && !isChords(score, u) && !isFigures(score, u));
  const keys = lanes.map((u) => keyList(score, u));
  const one = keys.length > 0 && keys.every((list) => list.length === 1 && list[0].key === keys[0][0].key && list[0].mode === keys[0][0].mode);
  if (!one || lanes.some((u) => score.staves[u].key == null || score.staves[u].keys)) return;
  score.key = keys[0][0].key;
  for (const u of lanes) delete score.staves[u].key;
}

/**
 * The parts a score is printed in, in order: one for each staff — and, for
 * a staff of two parts (\\partCombine, #1021), one for each desk, its lane
 * the part's own. [{ lane, desk, staff, name }]: `desk` 1 or 2 (0 for a
 * staff of one part), `staff` the staff's number, `name` what the part is
 * called ("" when its staff has no name: the page names it then).
 */
export function partList(score) {
  return staffLanes(score).flatMap((u, n) => {
    const staff = score.staves[u];
    if (!staff.combine) return [{ lane: u, desk: 0, staff: n, name: staff.name || "" }];
    const names = deskNames(score, u);
    return [1, 2].map((desk) => ({ lane: laneOfVoice(score, u, desk), desk, staff: n, name: names[desk - 1] }));
  });
}

/**
 * The part of the staff on lane `s`: that staff (and its other voices)
 * alone, its name on top. `desk` 1 or 2 on a staff of two parts
 * (\\partCombine): that desk's part alone, a plain staff of one voice —
 * what the other plays left out, its own rests drawn and gathered.
 */
export function partOf(score, s, desk = 0) {
  const upper = upperOf(score, s);
  const alone = desk === 1 || desk === 2;
  if (desk !== 0 && !(alone && score.staves[upper]?.combine)) throw new Error(tr("no such part"));
  const lanes = alone ? [laneOfVoice(score, upper, desk)] : voiceLanes(score, upper);
  const part = JSON.parse(JSON.stringify(score));
  const { combine, ...staff } = part.staves[upper];
  if (alone) {
    // One desk: its notes on its staff's lines, nothing of how the two were set together.
    const kept = desksKept(score.meta?.desks?.[String(upper)]) ?? {};
    const events = part.staves[lanes[0]].events;
    for (const ev of events) {
      delete ev.combineMode;
      delete ev.spacer;
    }
    part.staves = [{ ...staff, instrument: kept.instruments?.[desk - 1] ?? staff.instrument, withMore: withoutLabels(staff.withMore), events }];
    if (!part.staves[0].withMore) delete part.staves[0].withMore;
    wholeBarRests(part, 0);
  } else part.staves = lanes.map((lane) => part.staves[lane]);
  // An instrument changed on the way (#1023): played and written so, its words said over the
  // notes; the part names no staff, after the change no more than before.
  for (const lane of part.staves) {
    for (const ev of lane.events) if (ev.before) ev.before = ev.before.filter((text) => !/^\\set (?:Staff\.)?(?:instrumentName|shortInstrumentName) =/.test(text));
  }
  // Its settings with it, at its lanes there (#683); the other staves' go.
  if (part.meta) {
    dropMetaLanes(part.meta, (lane) => !lanes.includes(lane));
    shiftMetaLanes(part.meta, lanes[0], -lanes[0]);
    // What its desks were called is said in its heading.
    delete part.meta.desks;
  }
  // Its own layout (#1018): its breaks alone — the score's are the score's — and, where it sets them, its
  // staff size, systems a page, spreading and space between systems. The paper, the margins, the headers
  // and the footers stay the score's. Laid out, the part needs the setting no more: it is not written.
  const own = partLayoutKept(part.meta?.parts?.["0"]) ?? {};
  if (part.meta) delete part.meta.parts;
  part.breaks = own.breaks ?? {};
  const paper = { ...(part.paper ?? paperFrom(null)) };
  if (own.staffSize != null) paper.staffSize = own.staffSize === 20 ? null : own.staffSize;
  if (own.systemsPerPage != null) paper.systemsPerPage = own.systemsPerPage;
  if (own.evenPages != null) paper.evenPages = own.evenPages ? true : null;
  if (own.systemSpacing != null) paper.more = [...(paper.more ?? []).filter((said) => !/^system-system-spacing\b/.test(said)), `system-system-spacing.basic-distance = #${own.systemSpacing}`];
  part.paper = paper;
  part.groups = [];
  part.group = "none";
  const known = INSTRUMENTS[instrumentOf(score, upper)]?.name || "";
  part.header = { ...part.header, instrument: alone ? deskNames(score, upper)[desk - 1] || (known ? `${known} ${desk}` : "") : staff.name || known };
  // The staff's name is the part's heading: not repeated before each line.
  part.staves[0] = { ...part.staves[0], name: "", short: "" };
  // A player counts the bars it rests: they are gathered, R1*12 as one bar.
  part.compress = true;
  return part;
}

/** Each bar of lane `s` that holds nothing but bare rests, as one rest of the bar's length: what a part gathers. */
function wholeBarRests(score, s) {
  const staff = score.staves[s];
  const at = starts(staff);
  const out = [];
  for (let b = 0, k = 0; k < staff.events.length; b++) {
    const end = barStart(score, b + 1);
    const bar = [];
    while (k < staff.events.length && at[k] < end - 1e-6) bar.push(staff.events[k++]);
    const whole = bar.length > 1 && bar.every(isBareRest) && Math.abs(at[k - 1] + ticksOf(bar[bar.length - 1]) - end) < 1e-6 && Math.abs(at[k - bar.length] - barStart(score, b)) < 1e-6;
    out.push(...(whole ? rests(score, barStart(score, b), barLength(score, b)) : bar));
  }
  staff.events = out;
}

/** The text of a \\with block without the settings `names` (`name = value`), its spaces made one. */
export function withoutSettings(body, names) {
  let rest = String(body ?? "");
  for (const name of names) {
    for (;;) {
      const m = new RegExp(`(^|\\s)${name}\\s*=`).exec(rest);
      if (!m) break;
      const end = valueEnd(rest, m.index + m[0].length);
      rest = rest.slice(0, m.index) + rest.slice(end);
    }
  }
  return rest.replace(/\s+/g, " ").trim();
}

/** What the two desks of lane `u`'s staff of two parts are called: as their staves were, or after the staff's name. */
export function deskNames(score, u) {
  const kept = desksKept(score.meta?.desks?.[String(u)])?.names;
  if (kept) return kept;
  const name = score.staves[u]?.name || "";
  const both = /^(.*\S)\s+(\d+|[IVX]+)\s*[.,&+/–-]\s*(\d+|[IVX]+)$/.exec(name);
  if (both) return [`${both[1]} ${both[2]}`, `${both[1]} ${both[3]}`];
  return name ? [`${name} 1`, `${name} 2`] : ["", ""];
}

// What a staff of two parts prints where part I plays alone, part II alone,
// and both as one (#1021): LilyPond's soloText, soloIIText and aDueText, in
// its \with. Condensing writes them in the editor's language ("1.", "2.",
// "a2"; "à 2" in French); a part alone, or a staff split again, has none.
export const COMBINE_LABELS = ["soloText", "soloIIText", "aDueText"];

/** A staff's \\with text (`withMore`) without the labels of two parts on one staff: undefined when nothing is left. */
export function withoutLabels(more) {
  return withoutSettings(more, COMBINE_LABELS) || undefined;
}
