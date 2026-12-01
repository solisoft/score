// Types of @solisoft/eui-score in the browser (#1104), written by hand from
// sdk/src/index.js and public/eui-score/eui-score.js — keep them together.

/** An item's number among the notes and rests (from 0) → a CSS colour: those notes drawn again in it. */
export type Marks = Record<number | string, string>;

export interface RenderOptions {
  /** Width of the score, in px (default 760). A short piece is narrower: the SVG is as wide as its music. */
  width?: number;
  /** Space between two staff lines, in px (default 7): the size of the music. */
  staffSpace?: number;
  /** Notes drawn again in a colour of their own. */
  marks?: Marks;
}

export interface MidiOptions {
  /** Tempo for a source that sets none, in beats a minute (default 100). */
  bpm?: number;
  /** The beat `bpm` counts: 4 for a quarter (default), 8 for an eighth… */
  beat?: number;
  /** General MIDI program (0–127) for a staff that names no instrument (default 0, a piano). */
  program?: number;
  /** false for a source whose repeats are already played out (default: repeats, D.S. and D.C. are played out). */
  unfold?: boolean;
}

export interface MusicXMLImport {
  /** The score as LilyPond, ready for render() or <score-sheet>. */
  source: string;
  /** What the file holds that was left out, each named once. */
  warnings: string[];
}

/** A note head of a note or chord. */
export interface NoteHead {
  /** The head's place in the chord, from 0. */
  index: number;
  /** Diatonic pitch: steps from middle C (0), 7 an octave. */
  d: number;
  /** Alteration in semitones: -1 a flat, 1 a sharp. */
  alter: number;
  /** [x0, y0, x1, y1] in the SVG's units. */
  box: [number, number, number, number];
}

/** A note or rest of an engraved score, as `noteclick` and `notehover` give it. */
export interface Note {
  /** Its number among the notes and rests, from 0: the key of `marks`. */
  item: number;
  kind: "note" | "rest" | (string & {});
  /** Where it is written in the source, [start, end) in UTF-16 units; null when it has no place there. */
  span: [number, number] | null;
  /** The source between `span`'s ends, e.g. "c'4". */
  text: string;
  heads: NoteHead[];
}

/** The raw WebAssembly binding (advanced): every function eui-score exports. JSON in, JSON out. */
export interface Engine {
  svg(src: string, width: number, staffSpace: number, marks: string): string;
  midi(src: string, bpm: number, beat: number, program: number): Uint8Array;
  pdf(src: string, title: string): string;
  check(src: string): string;
  /** JSON: `{ svg, width, height, items: [{ item, kind, box, span, heads }], … }`. */
  editor_view(src: string, width: number, staffSpace: number, selected: number, head: number): string;
  editor_view_lit(src: string, width: number, staffSpace: number, lit: string): string;
  /** JSON: `[[start, end], …]`, where each note and rest is written, by item number. */
  source_spans(src: string): string;
  score_json(src: string): string;
  reading(src: string): string;
  editor_apply(src: string, op: string): string;
}

export declare const engine: Engine;

/** Resolves once the engraver (the WebAssembly module, ~600 KB gzipped) is loaded. */
export declare function loaded(): Promise<unknown>;

/**
 * The score as an SVG string, its ink `currentColor`. Rejects with the
 * engraver's refusal, "score: … (at character N)".
 */
export declare function render(source: string, options?: RenderOptions): Promise<string>;

/** The score as a Standard MIDI File, played as it sounds. */
export declare function toMidi(source: string, options?: MidiOptions): Promise<Uint8Array>;

/** The score as a PDF (a binary string, one char a byte), on the paper its `\paper` sets (A4 when none). */
export declare function toPdf(source: string, title?: string): Promise<string>;

/** The engraver's refusal of `source`, or "" when it can set it. */
export declare function check(source: string): Promise<string>;

/** Saves bytes or a string as a file, through a temporary link. */
export declare function download(data: BlobPart, fileName: string, type?: string): void;

/** A MusicXML file as LilyPond: its text, its bytes (plain or a compressed .mxl), or a File. */
export declare function fromMusicXML(file: string | ArrayBuffer | Uint8Array | Blob): Promise<MusicXMLImport>;

export interface PlayOptions extends MidiOptions {
  /**
   * URL of a General MIDI SoundFont (SF2 or SF3). Required: the package ships no sounds.
   * Downloaded at the first play and kept in Cache Storage. Only the first one a page plays with is used.
   */
  soundfont: string | URL;
  /** Where to start, in seconds. */
  at?: number;
  /** Called once, when the piece ends or is stopped. */
  onStop?: () => void;
  /** The SoundFont's download, from 0 to 1. */
  onProgress?: (fraction: number) => void;
}

export interface Playback {
  /** Where the music is, in seconds; set it to seek. */
  time: number;
  /** `time` less the audio output's latency: for lighting the notes heard. */
  readonly heard: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly paused: boolean;
  /** Speed, 1 as written. */
  rate: number;
  pause(): void;
  resume(): void;
  stop(): void;
}

/**
 * Plays `piece` (LilyPond, or a MIDI file's bytes). Call it from a click:
 * the audio is unlocked before anything loads. Answers null when another
 * play() came first.
 */
export declare function play(piece: string | Uint8Array | ArrayBuffer, options: PlayOptions): Promise<Playback | null>;

/** Stops what play() is playing. */
export declare function stop(): Promise<void>;

export interface ScoreSheetEventMap extends HTMLElementEventMap {
  /** After each engraving. */
  render: CustomEvent<{ width: number; ms: number }>;
  /** The engraver refused the source: the message, also shown in the element. */
  refuse: CustomEvent<string>;
  /** A click on a note or rest (with the `note-events` attribute). */
  noteclick: CustomEvent<Note>;
  /** The pointer came onto a note or rest, or left it (detail null) (with `note-events`). */
  notehover: CustomEvent<Note | null>;
}

/**
 * `<score-sheet>`: engraves its LilyPond at its own width, again when it is
 * resized. Attributes: `src` (a .ly file), `width`, `staff-space`,
 * `note-events`. The source may also be a `<script type="text/x-lilypond">`
 * inside it. Colour: the CSS `color` (dark mode: set it).
 */
export interface ScoreSheetElement extends HTMLElement {
  /** The LilyPond source; setting it engraves again. */
  source: string;
  /** Notes drawn again in their colour; setting it engraves again. */
  marks: Marks;
  /** The note or rest under a point of the page (client coordinates), or null. */
  noteAt(clientX: number, clientY: number): Note | null;
  addEventListener<K extends keyof ScoreSheetEventMap>(
    type: K,
    listener: (this: ScoreSheetElement, event: ScoreSheetEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
  removeEventListener<K extends keyof ScoreSheetEventMap>(
    type: K,
    listener: (this: ScoreSheetElement, event: ScoreSheetEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void;
}

declare global {
  interface HTMLElementTagNameMap {
    "score-sheet": ScoreSheetElement;
    /** The element's first name: the same element. */
    "eui-score": ScoreSheetElement;
  }
}
