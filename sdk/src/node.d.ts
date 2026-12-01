// Types of @solisoft/eui-score in Node (#1104): the engraving, without the element or playback.

export type { Marks, RenderOptions, MidiOptions, MusicXMLImport, Engine } from "./index.js";
import type { RenderOptions, MidiOptions, MusicXMLImport, Engine } from "./index.js";

export declare const engine: Engine;
export declare function loaded(): Promise<void>;
export declare function render(source: string, options?: RenderOptions): Promise<string>;
export declare function toMidi(source: string, options?: MidiOptions): Promise<Uint8Array>;
export declare function toPdf(source: string, title?: string): Promise<string>;
export declare function check(source: string): Promise<string>;
export declare function fromMusicXML(file: string | ArrayBuffer | Uint8Array): Promise<MusicXMLImport>;
