// The part of the score's model a page that reads and plays a score needs
// (#1101): the source read into the model and written back, its repeats
// played out (eui-score.js's MIDI), its playback and channels (heard.js,
// Play) and its parts (the read page). The editor loads score-model.js,
// which gathers these modules and those that edit.

const V = new URL(import.meta.url).search;
const [Music, Score, Write, Parts, Read, Play] = await Promise.all([
  import(`./model-music.js${V}`),
  import(`./model-score.js${V}`),
  import(`./model-write.js${V}`),
  import(`./model-parts.js${V}`),
  import(`./model-read.js${V}`),
  import(`./model-play.js${V}`),
]);

export const {
  WHOLE, DEFAULT_BPM, notated, ticksOf, barStart, barAt, midiKey, starts, tiedNotes, isLower, upperOf,
} = /** @type {typeof import("./model-music.js")} */ (Music);

export const {
  barLength, barNumber, timeAt, barsOf, INSTRUMENTS, drumKey,
} = /** @type {typeof import("./model-score.js")} */ (Score);

export const {
  voiceOf, voiceLanes, staffLanes, staffNumber, toLilyPond, readMeta, transpositionOf,
} = /** @type {typeof import("./model-write.js")} */ (Write);

export const {
  instrumentOf, partList, partOf,
} = /** @type {typeof import("./model-parts.js")} */ (Parts);

export const {
  fromParsed,
} = /** @type {typeof import("./model-read.js")} */ (Read);

export const {
  quantize, playedSource, FERMATA_SHAPES, passTicks, passSeconds, playback, playedAt, passesThrough, heardAt, channels,
  partOfLane,
} = /** @type {typeof import("./model-play.js")} */ (Play);
