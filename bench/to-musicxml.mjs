// The corpus's LilyPond as MusicXML, through Score's own exporter
// (public/eui-score/musicxml.js): the same reading of the music the editor
// makes, so every engine starts from the same notes.
//
//   node bench/to-musicxml.mjs   → bench/corpus/*.musicxml
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import init, { score_json, source_spans } from "../public/eui-score/eui_score_web.js";
import * as M from "../public/eui-score/score-model.js";
import * as X from "../public/eui-score/musicxml.js";
import { CORPUS } from "./corpus.mjs";

await init({ module_or_path: readFileSync(new URL("../public/eui-score/eui_score_web_bg.wasm", import.meta.url)) });
const root = new URL("../", import.meta.url);
mkdirSync(new URL("corpus/", import.meta.url), { recursive: true });
for (const piece of CORPUS) {
  const src = readFileSync(new URL(piece.ly, root), "utf8");
  const parsed = M.fromParsed(JSON.parse(score_json(src)), src, { spans: JSON.parse(source_spans(src)) });
  if (!parsed.score) throw new Error(`${piece.id}: the editor does not read it (${parsed.unsupported})`);
  const xml = X.toMusicXML(parsed.score);
  writeFileSync(new URL(`corpus/${piece.id}.musicxml`, import.meta.url), xml);
  writeFileSync(new URL(`corpus/${piece.id}.ly`, import.meta.url), src);
  console.log(`${piece.id}: ${xml.length} bytes of MusicXML, ${(xml.match(/<note>/g) ?? []).length} notes and rests`);
}
