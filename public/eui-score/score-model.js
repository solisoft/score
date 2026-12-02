// The editor's model of a score, and every edit made on it.
//
// A score is staves of events — notes, chords and rests — each with its
// written value (base and dots), its tuplet, ties, slurs, dynamics,
// articulations, chord symbol and lyric syllable. The LilyPond text is
// written from it (`toLilyPond`), in absolute pitches, and read back into it
// from what eui-score's parser understood (`fromParsed`).
//
// One rule holds the model together: an event never crosses a bar line,
// and every staff is the same whole number of bars long. Writing a note
// longer than what is left of its bar writes it as tied pieces, as an
// engraver would, so the person thinks in durations and not in bars. Notes
// are written over what is there, as in MuseScore: a rest or a note is
// replaced, never pushed along, so a bar can never overflow.
//
// No DOM here: the page's editor calls these functions, and so do the
// tests (tests/js/score_model.test.mjs).
//
// This file only gathers the model's modules (#1101), each a part of it:
// model-music.js, model-score.js, model-write.js, model-parts.js,
// model-read.js, model-play.js, model-layout.js, model-staves.js,
// model-edit.js and model-perform.js. A page that only reads and plays a
// score loads score-model-lite.js, the first six, instead.

const V = new URL(import.meta.url).search;
const [Music, Score, Write, Parts, Read, Play, Layout, Staves, Edit, Perform] = await Promise.all([
  import(`./model-music.js${V}`),
  import(`./model-score.js${V}`),
  import(`./model-write.js${V}`),
  import(`./model-parts.js${V}`),
  import(`./model-read.js${V}`),
  import(`./model-play.js${V}`),
  import(`./model-layout.js${V}`),
  import(`./model-staves.js${V}`),
  import(`./model-edit.js${V}`),
  import(`./model-perform.js${V}`),
]);

export const {
  WHOLE, DEFAULT_BPM, CLEFS, clefShape, clefMiddle, ARTICULATION_FAMILIES, FERMATAS, ARPEGGIO_STYLES, PEDALS,
  TREMOLO_PAIRS, BREATHS, GRACES, TREMOLOS, DYNAMICS, ARTICULATIONS, nextDots, dotsWord, notated, ticksOf,
  tupletGroup, barStart, barAt, keyAlters, spellPitch, pitchName, midiKey, pitchOfKey, movePitch, INTERVALS,
  transposePitch, transpose, isChordSymbol, transposeChord, nearestPitch, starts, tiedNotes, previousPitch, move,
  letter, followHeads, moveGraceTo, isLower, upperOf, keyChanges, keyOf, isDrums, isChords, transposeChordmode,
  isFigures, isRaw,
} = /** @type {typeof import("./model-music.js")} */ (Music);

export const {
  isOddBar, barLength, nextBarLine, isBarLine, barNumber, pickupText, timeAt, changeAt, MODES, keyText, modeAt,
  spellDuration, makeEvent, lengthOf, barsOf, ensureLength, isBareRest, INSTRUMENTS, DRUMS, drumPitch, drumKey,
} = /** @type {typeof import("./model-score.js")} */ (Score);

export const {
  crossOf, lyricsVoiceOf, lyricsLane, syllableOf, versesOf, copy, voiceOf, voiceLanes, laneOfVoice, staffLanes,
  staffNumber, timeChanges, melismata, toLilyPond, metaByLane, META_KEYS, metaLaneKeys, readMetaLines, readMeta,
  writeMeta, JUMPS, handBeams, repeatEnd, chordmodeOf, symbolOfChordmode, PAGE_LINES, SYSTEM_SPACINGS,
  AFTER_GRACE_AT, afterFraction, timeText, transpositionOf, shiftOfTarget, targetOf, transpositionMarks, playOrder,
  SHAPE_NOTES, keptCommands, postMarkups, postTweaks, COMBINE_MODES, combinedShown,
} = /** @type {typeof import("./model-write.js")} */ (Write);

export const {
  shiftMetaLanes, dropMetaLanes, instrumentOf, partList, partOf, TEXT_FONTS, setTextFont,
} = /** @type {typeof import("./model-parts.js")} */ (Parts);

export const {
  PAGE_FIELDS, readPage, unevenBars, fromParsed,
} = /** @type {typeof import("./model-read.js")} */ (Read);

export const {
  quantize, playedSource, FERMATA_BREATH_SECONDS, FERMATA_SHAPES, breathTicks, passTicks, passSeconds, playback,
  playedAt, passesThrough, heardAt, PITCHED_CHANNELS, engineChannel, channels, isCombined, partOfLane, RAMP_FACTOR,
  rampOf, tempoRamps,
} = /** @type {typeof import("./model-play.js")} */ (Play);

export const {
  isScaled, eventAt, write, tidy, setTime, setTimeAt, wordKind, fretSpec, fretText, setFretDiagram, addChordStaff,
  drumHit, PROGRAMS, programOf, setInstrument, PAPER_SIZES, setSystemsPerPage, setPageLine, pageLineText, setPaper,
  PAGE_SPACING, pageSpacing, setPageSpacing, paperLabel, printBands, setEvenPages, setBreak, partLayout,
  setPartBreak, setPartLayout, resetPartLayout, pageSettings, metreOf, setMetre,
} = /** @type {typeof import("./model-layout.js")} */ (Layout);

export const {
  tempoAt, clefAt, emptyStaff, paste, setKey, MAX_VOICES, swapVoices, lowerOf, chordsOver, addVoice, removeVoice,
  setKeyAt, setDoubleBar, setTempoAt, setClefAt, addStaff, removeStaff, addBars, removeLastBar, deleteBars, repeatAt,
  fileNameOf, transpositionFor, writtenApart, writtenShiftAt, shownKeyOf, asWritten, instrumentAt, changeInstrument,
  isAutoChange, condenseStaves, splitStaves, divisi, combineModeAt, setCombineMode, drawnItem, oddBarWriting,
} = /** @type {typeof import("./model-staves.js")} */ (Staves);

export const {
  pickupOf, setPickup, secondsAt, ticksAtSeconds, newScore, TEMPLATES, fromTemplate, setPitch, setAlter, remove,
  setDuration, toggleTie, toggleSlur, setSlurSide, togglePhrase, OTTAVAS, ottavaAt, setOttava, endOttava, setStem,
  stemAt, tieAt, setTie, handBeamAt, toggleBeam, breakBeam, spellings, respell, enharmonic, setCross, setFingering,
  removeFingerings, setDynamic, setHairpin, toggleArticulation, toggleBreath, toggleReminder, setGrace, addGrace,
  moveGrace, setGraceFingering, removeGraces, graceLetter, setGraceAlter, setGraceValue, removeGrace, addGraceAfter, toggleGraceTie, toggleArpeggio, arpeggioAt, tremoloPairOf, setTremoloPair,
  toggleGlissando, setTremolo, setChordSymbol, MAX_VERSES, setLyric, makeTuplet, tupletAt, removeTuplet,
  plainRefusal, clipText, clipFromText, setStaffKey, SOURCE_LIMIT, reviewIgnored, setReviewIgnored, attachMeta,
  metaNotice, sizeWarning, MARKS, setMark, setJump, setPedal, setOtherPedal, setText, textOf, toggleRepeat,
  removeRepeat, addEndings, setRepeat, endingFromBars, insertBars, shareCode, SHARE_LIMIT, fromShareCode,
  refusalPlace, drumByKey, isTab, nextBeat, isDrawn, chordLineOver, setChordAt, figureLineUnder, setFigureAt,
  addFigureStaff, heardUntil, litAt, passAt, tickAtPlayed, beats, shapeNotesOf, setShapeNotes, SIGN_STEP, SIGN_REACH,
  signGrob, hasSign, signTweak, signIsSet, setSignTweak, resetSign, passedOver,
} = /** @type {typeof import("./model-edit.js")} */ (Edit);

export const {
  RECORDING_GRIDS, RECORDING_MORE_BARS, padded, dynamicOfVelocity, writeRecording, moveNote, copySection, copySpan,
  sectionLanes, pasteSection, pasteSectionAt, insertSection, sectionText, quantizeLane, writeSwing, signsLost,
  namesOfLost, unkept,
} = /** @type {typeof import("./model-perform.js")} */ (Perform);
