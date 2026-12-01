// The sections the shared library starts with (#447), made from the
// editor's own catalogues: each accompaniment style (accompaniments.js)
// played by the guitar, the piano, the bass and the whole band over a
// progression of its kind, and each drum groove (drums.js) as a loop of one
// bar, a loop of two and its break. Written to db/data/house_sections.json, which the
// migration add_house_sections reads; run again after a catalogue changes:
//
//   node scripts/section-seeds.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import init, { score_json } from "../public/eui-score/eui_score_web.js";
import * as A from "../public/eui-score/accompaniments.js";
import * as D from "../public/eui-score/drums.js";
import * as G from "../public/eui-score/patterns.js";
import * as R from "../public/eui-score/riffs.js";
import { shareable } from "../public/eui-score/section-library.js";
// The model imported as the modules import it, not statically beside them:
// node could hand them its gathered names before they are set (#1101).
const M = await import("../public/eui-score/score-model.js");

await init({ module_or_path: readFileSync(new URL("../public/eui-score/eui_score_web_bg.wasm", import.meta.url)) });

const read = (source) => M.fromParsed(JSON.parse(score_json(source))).score;
const BAR = { "4/4": "1", "3/4": "2.", "6/8": "2.", "12/8": "1." };
// The tempo mark of a style's beat: a dotted quarter's as eighths, in 6/8 and 12/8.
const tempo = (time, bpm) => (time.endsWith("/8") ? `\\tempo 8 = ${bpm * 3}` : `\\tempo 4 = ${bpm}`);

// The progression each style is heard over, a chord a bar.
const PROGRESSIONS = {
  pop: ["C", "G", "Am", "F"],
  jazz: ["Dm7", "G7", "Cmaj7", "A7"],
  bossa: ["Am7", "D7", "Gmaj7", "Cmaj7"],
  blues: ["C7", "F7", "C7", "G7"],
  minor: ["Am", "F", "C", "G"],
};
const STYLE_SEEDS = {
  pop: { progression: "pop", style: "pop" },
  rock: { progression: "pop", style: "rock" },
  "pop-ballad": { progression: "pop", style: "ballad" },
  "arpeggio-ballad": { progression: "minor", style: "ballad" },
  folk: { progression: "pop", style: "folk" },
  country: { progression: "pop", style: "country" },
  bossa: { progression: "bossa", style: "bossa" },
  samba: { progression: "bossa", style: "latin" },
  reggae: { progression: "minor", style: "reggae" },
  swing: { progression: "jazz", style: "swing" },
  "jazz-ballad": { progression: "jazz", style: "jazz" },
  shuffle: { progression: "blues", style: "blues" },
  funk: { progression: "blues", style: "funk" },
  waltz: { progression: "pop", style: "waltz" },
  "six-eight": { progression: "minor", style: "ballad" },
};
// A groove's style in the library, by its id, else by its group.
const GROOVE_STYLES = {
  pop: "pop", "pop-halftime": "pop", "power-ballad": "ballad", motown: "soul", metal: "metal", train: "country",
  soul: "soul", rnb: "soul", "neo-soul": "soul", disco: "electronic", "boom-bap": "other", trap: "electronic",
  bossa: "bossa", "one-drop": "reggae", rockers: "reggae", ska: "reggae",
  swing: "swing", bebop: "swing", shuffle: "blues", "slow-blues": "blues", "gospel-128": "gospel", purdie: "funk",
  waltz: "waltz", "jazz-waltz": "waltz", "pop-34": "waltz", "ballad-68": "ballad", "rock-68": "rock", march: "other",
};
const GROUP_STYLES = { "Rock and pop": "rock", "Funk and soul": "funk", Electronic: "electronic", "Latin and Caribbean": "latin", "Jazz and blues": "jazz", "In three, and marching": "other" };
const PART_SEEDS = {
  guitar: { name: "guitar", what: "strummed on its chord shapes, with the diagrams over them" },
  piano: { name: "piano", what: "in both hands, the chords voiced to move as little as they can" },
  bass: { name: "bass", what: "on the roots and fifths, leading to the next chord" },
};

/** A song of four bars in `time` at `bpm`: a voice holding the chords' symbols. */
function song(time, bpm, chords) {
  const bars = chords.map((chord) => `c'${BAR[time]}^"${chord}"`).join(" | ");
  return read(String.raw`\new Staff \with { instrumentName = "Voice" } { \time ${time} ${tempo(time, bpm)} ${bars} }`);
}

const seeds = [];
function add(seed, made, title, instrument) {
  const shared = shareable(made.score, made.lanes, 0, (made.bars ?? 4) - 1, title);
  seeds.push({ seed, title, ...shared, instrument, style: made.style, description: made.description });
}

for (const style of A.STYLES) {
  const { progression, style: libraryStyle } = STYLE_SEEDS[style.id];
  const chords = PROGRESSIONS[progression];
  const heard = `${style.time}, about ${style.bpm} to the beat${style.swing ? ", swung" : ""}, over ${chords.join(" – ")}.`;
  for (const part of ["guitar", "piano", "bass"]) {
    const score = song(style.time, style.bpm, chords);
    A.arrange(score, style.id, { parts: [part], diagrams: part === "guitar" });
    const lanes = M.staffLanes(score).filter((s) => s > 0).flatMap((s) => M.voiceLanes(score, s));
    add(`style:${style.id}:${part}`, { score, lanes, style: libraryStyle, description: `${style.name} on the ${PART_SEEDS[part].name}, ${PART_SEEDS[part].what}. ${heard} Made from the chord symbols by Edit ▸ Accompaniment: put it in your score, then change the chords.` }, `${style.name} — ${PART_SEEDS[part].name}`, part);
  }
  // The piano as loops too (#459): one bar on the first chord, two on the first two.
  for (const bars of [1, 2]) {
    const score = song(style.time, style.bpm, chords.slice(0, bars));
    A.arrange(score, style.id, { parts: ["piano"] });
    const lanes = M.staffLanes(score).filter((s) => s > 0).flatMap((s) => M.voiceLanes(score, s));
    add(`style:${style.id}:piano-loop${bars}`, { score, lanes, style: libraryStyle, bars, description: `${style.name} on the piano, ${bars === 1 ? `one bar to loop, on ${chords[0]}` : `two bars to loop, ${chords[0]} then ${chords[1]}`}. ${style.time}, about ${style.bpm} to the beat. Played as a pianist plays it: the bass marked, the chord lighter off the beat, its top note sung.` }, `${style.name} — piano, ${bars}-bar loop`, "piano");
  }
  // The guitar as loops too (#458): one bar on the first chord, two on the first two.
  for (const bars of [1, 2]) {
    const score = song(style.time, style.bpm, chords.slice(0, bars));
    A.arrange(score, style.id, { parts: ["guitar"] });
    const lanes = M.staffLanes(score).filter((s) => s > 0).flatMap((s) => M.voiceLanes(score, s));
    add(`style:${style.id}:guitar-loop${bars}`, { score, lanes, style: libraryStyle, bars, description: `${style.name} on the guitar, ${bars === 1 ? `one bar to loop, on ${chords[0]}` : `two bars to loop, ${chords[0]} then ${chords[1]}`}. ${style.time}, about ${style.bpm} to the beat. Each stroke as a guitarist plays it: the downstroke on the beat stronger than the upstroke.` }, `${style.name} — guitar, ${bars}-bar loop`, "guitar");
  }
  const band = song(style.time, style.bpm, chords);
  A.arrange(band, style.id);
  const lanes = M.staffLanes(band).filter((s) => s > 0).flatMap((s) => M.voiceLanes(band, s));
  add(`style:${style.id}:band`, { score: band, lanes, style: libraryStyle, description: `${style.name} for the whole band: guitar, piano, bass and drums, the drums' break in the fourth bar. ${heard} Made by Edit ▸ Accompaniment.` }, `${style.name} — the whole band`, "band");
}

// Each groove as a drummer would hand it over (#456): a loop of one bar, a
// loop of two (the second varied, its hi-hat opened), and its break, one bar.
for (const groove of D.GROOVES) {
  const style = GROOVE_STYLES[groove.id] ?? GROUP_STYLES[groove.group];
  const feel = `${groove.time}, about ${groove.bpm} to the beat${groove.swing ? ", swung" : ""}`;
  const kit = (bars) => {
    const rests = Array.from({ length: bars }, (_, k) => (k ? "r" : `r${BAR[groove.time]}`)).join(" | ");
    const score = read(String.raw`\new DrumStaff \with { instrumentName = "Drums" } \drummode { \time ${groove.time} ${tempo(groove.time, groove.bpm)} ${rests} }`);
    if (groove.swing) score.meta = { ...(score.meta ?? {}), swing: { amount: groove.swing, unit: 8 } };
    G.humanizeDrums(score);
    return score;
  };
  const one = kit(1);
  G.writeDrumBar(one, 0, 0, groove.main, groove.time);
  add(`groove:${groove.id}:loop1`, { score: one, lanes: M.voiceLanes(one, 0), style, bars: 1,
    description: `${groove.name}, its basic beat: one bar to loop. ${feel}. Played as a drummer plays it: the backbeat strong, the off-beats lighter${/g/.test(Object.values(groove.main).join("")) ? ", ghost notes on the snare" : ""}. Also in the drum grid's Groove menu.` }, `${groove.name} — 1-bar loop`, "drums");
  const two = kit(2);
  G.writeDrumBar(two, 0, 0, groove.main, groove.time);
  G.writeDrumBar(two, 0, 1, D.variedBar(groove.main, 2), groove.time);
  add(`groove:${groove.id}:loop2`, { score: two, lanes: M.voiceLanes(two, 0), style, bars: 2,
    description: `${groove.name}: two bars to loop, the second varied at its end. ${feel}.` }, `${groove.name} — 2-bar loop`, "drums");
  const fill = kit(1);
  G.writeDrumBar(fill, 0, 0, D.breakOf(groove), groove.time, { fill: true });
  add(`groove:${groove.id}:break`, { score: fill, lanes: M.voiceLanes(fill, 0), style, bars: 1,
    description: `${groove.name}: its break, one bar building to the next. ${feel}. Put it at the end of a phrase.` }, `${groove.name} — break`, "drums");
}

// The riffs (#458): each as a loop of one bar and of two, over chords of its kind.
const RIFF_CHORDS = {
  "Blues and rock'n'roll": ["A7", "D7"], "Rock and metal": ["E", "G"], "Funk and soul": ["E7", "A7"], "Surf, country and pop": ["G", "C"],
};
const RIFF_STYLES = {
  boogie: "blues", "boogie-walk": "blues", "slow-blues": "blues", rocknroll: "rock", drive: "rock", "rock-riff": "rock", punk: "rock",
  gallop: "metal", chug: "metal", stoner: "metal", "funk-line": "funk", "soul-line": "soul", "disco-octaves": "funk",
  surf: "rock", "country-walk": "country", "pop-pick": "pop", "ballad-68": "ballad", "waltz-34": "waltz",
};
const STYLE_IN = { "4/4": "rock", "3/4": "waltz", "6/8": "six-eight", "12/8": "shuffle" };
for (const riff of R.RIFFS) {
  const [first, second] = RIFF_CHORDS[riff.group] ?? ["C", "G"];
  for (const bars of [1, 2]) {
    // A riff of two bars loops on its chord; one of a bar goes to the next chord.
    const chords = bars === 1 ? [first] : riff.bars.length > 1 ? [first, first] : [first, second];
    const score = song(riff.time, riff.bpm, chords);
    A.arrange(score, STYLE_IN[riff.time], { parts: ["guitar"], riff: riff.id, diagrams: false });
    const lanes = M.staffLanes(score).filter((s) => s > 0).flatMap((s) => M.voiceLanes(score, s));
    const over = chords[0] === chords.at(-1) ? `on ${chords[0]}` : `${chords[0]} then ${chords[1]}`;
    add(`riff:${riff.id}:loop${bars}`, { score, lanes, style: RIFF_STYLES[riff.id] ?? "rock", bars, description: `${riff.name}, a guitar riff: ${bars === 1 ? "one bar" : "two bars"} to loop, ${over}. ${riff.time}, about ${riff.bpm} to the beat${riff.swing ? ", swung" : ""}. It follows the chords: Edit ▸ Accompaniment, Guitar plays, writes it over yours.` }, `${riff.name} — ${bars}-bar loop`, "guitar");
  }
}

// The piano patterns (#459): each as a loop of one bar and of two, over chords of its kind.
const PIANO_CHORDS = {
  "Blues and rock'n'roll": ["C7", "F7"], "Jazz and gospel": ["Cmaj7", "A7"], "Classical and ballad": ["C", "G"],
  "Pop, funk and dance": ["Am", "F"], Latin: ["C", "G7"],
};
const PIANO_STYLES = {
  "boogie-woogie": "blues", "boogie-shapes": "blues", triplets: "rock", stride: "jazz", gospel: "gospel", "jazz-comp": "jazz",
  alberti: "classical", "ballad-arp": "ballad", "waltz-piano": "waltz", "ballad-68": "ballad", "pop-eighths": "pop",
  "funk-clav": "funk", "house-stabs": "electronic", montuno: "latin", "reggae-bubble": "reggae",
};
for (const riff of R.PIANO_RIFFS) {
  const [first, second] = PIANO_CHORDS[riff.group] ?? ["C", "G"];
  for (const bars of [1, 2]) {
    const chords = bars === 1 ? [first] : riff.bars.length > 1 ? [first, first] : [first, second];
    const score = song(riff.time, riff.bpm, chords);
    A.arrange(score, STYLE_IN[riff.time], { parts: ["piano"], pianoRiff: riff.id });
    const lanes = M.staffLanes(score).filter((s) => s > 0).flatMap((s) => M.voiceLanes(score, s));
    const over = chords[0] === chords.at(-1) ? `on ${chords[0]}` : `${chords[0]} then ${chords[1]}`;
    add(`piano:${riff.id}:loop${bars}`, { score, lanes, style: PIANO_STYLES[riff.id] ?? "pop", bars, description: `${riff.name}, a piano pattern: ${bars === 1 ? "one bar" : "two bars"} to loop, ${over}. ${riff.time}, about ${riff.bpm} to the beat${riff.swing ? ", swung" : ""}. It follows the chords: Edit ▸ Accompaniment, Piano plays, writes it over yours.` }, `${riff.name} — piano, ${bars}-bar loop`, "piano");
  }
}

mkdirSync(new URL("../db/data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../db/data/house_sections.json", import.meta.url), JSON.stringify(seeds));
console.log(`${seeds.length} sections, ${JSON.stringify(seeds).length} characters`);
