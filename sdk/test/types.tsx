// The hand-written types (src/*.d.ts) used as an app would: `npm run typecheck`.
// Each @ts-expect-error is a misuse the types must refuse.
import { render, toMidi, toPdf, check, fromMusicXML, play, stop, loaded, engine } from "../src/index.js";
import type { Note, Playback, ScoreSheetElement } from "../src/index.js";
import * as server from "../src/node.js";
import type {} from "../src/jsx.js";

export async function usage(): Promise<void> {
  await loaded();
  const svg: string = await render("{ c'4 }", { width: 640, staffSpace: 8, marks: { 0: "red" } });
  const midi: Uint8Array = await toMidi("{ c'4 }", { bpm: 90, unfold: false });
  const pdf: string = await toPdf("{ c'4 }", "Title");
  const refusal: string = await check("{ c'4 }");
  const { source, warnings } = await fromMusicXML(new Uint8Array());
  const playing: Playback | null = await play(source, { soundfont: "/s.sf3", at: 2, onStop: () => {} });
  if (playing) playing.time = 3;
  await stop();
  const spans: string = engine.source_spans(source);
  const fromNode: string = await server.render("{ c'4 }", { width: 300 });
  void [svg, midi, pdf, refusal, warnings, spans, fromNode];

  const sheet = document.querySelector("score-sheet")!;
  const typed: ScoreSheetElement = sheet;
  typed.source = "{ d'4 }";
  typed.marks = { 3: "#d33" };
  const under: Note | null = typed.noteAt(10, 10);
  typed.addEventListener("noteclick", (event) => event.detail.text.toUpperCase());
  typed.addEventListener("notehover", (event) => event.detail?.item);
  typed.addEventListener("refuse", (event) => event.detail.length);
  void under;

  // @ts-expect-error play() needs a SoundFont
  await play("{ c'4 }", {});
  // @ts-expect-error a width is a number
  await render("{ c'4 }", { width: "640" });
  // @ts-expect-error notehover's detail may be null
  typed.addEventListener("notehover", (event) => event.detail.item);
  // @ts-expect-error Node has no play()
  server.play;
}

export const inJsx = <score-sheet source="{ c'4 }" staff-space="8" note-events onnoteclick={(e) => e.detail.item} />;
// @ts-expect-error marks map items to colours
export const wrongJsx = <score-sheet marks={{ 1: 2 }} />;
