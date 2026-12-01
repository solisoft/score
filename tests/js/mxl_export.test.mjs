// A compressed MusicXML file (.mxl) written by the editor (#1030): a zip
// every reader opens — its entries read here byte by byte, inflated with
// Node's own zlib, its CRCs checked, and opened by `unzip` when there is one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import init, { score_json } from "../../public/eui-score/eui_score_web.js";
const M = await import("../../public/eui-score/score-model.js");
const X = await import("../../public/eui-score/musicxml.js");
import { crc32 } from "../../public/eui-score/audio-export.js";

await init({ module_or_path: readFileSync(new URL("../../public/eui-score/eui_score_web_bg.wasm", import.meta.url)) });

/** A zip's entries as its local headers have them, in order: { name, method, crc, size, packed, text }. */
function entries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = [];
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const method = view.getUint16(at + 8, true);
    const crc = view.getUint32(at + 14, true);
    const packedSize = view.getUint32(at + 18, true);
    const size = view.getUint32(at + 22, true);
    const nameLength = view.getUint16(at + 26, true);
    const extra = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const packed = bytes.subarray(at + 30 + nameLength + extra, at + 30 + nameLength + extra + packedSize);
    const data = method === 8 ? new Uint8Array(inflateRawSync(packed)) : packed;
    found.push({ name, method, crc, size, packed: packedSize, data, text: new TextDecoder().decode(data) });
    at += 30 + nameLength + extra + packedSize;
  }
  assert.equal(view.getUint32(at, true), 0x02014b50, "the central directory follows the entries");
  return found;
}

const source = `\\header { title = "Ode" composer = "B" }\n\\relative c' { \\time 4/4 c4 d e f | g1 \\bar "|." }\n`;

test("mxl: mimetype first and stored, the container naming the score, the score deflated", async () => {
  const xml = X.toMusicXML(M.fromParsed(JSON.parse(score_json(source))).score);
  const bytes = await X.zipMxl(xml);
  const [mimetype, container, score, ...rest] = entries(bytes);
  assert.equal(rest.length, 0);
  assert.equal(mimetype.name, "mimetype");
  assert.equal(mimetype.method, 0, "mimetype is stored, as the format asks");
  assert.equal(mimetype.text, "application/vnd.recordare.musicxml");
  assert.equal(container.name, "META-INF/container.xml");
  assert.match(container.text, /<rootfile full-path="score\.musicxml" media-type="application\/vnd\.recordare\.musicxml\+xml"\/>/);
  assert.equal(score.name, X.MXL_SCORE);
  assert.equal(score.method, 8, "the score is deflated");
  assert.ok(score.packed < score.size / 2, `compressed: ${score.packed} of ${score.size} bytes`);
  assert.equal(score.text, xml);
  for (const entry of [mimetype, container, score]) {
    assert.equal(entry.crc, crc32(entry.data), `${entry.name}'s CRC`);
    assert.equal(entry.size, entry.data.length, `${entry.name}'s size`);
  }
  // Read back by the editor's own reader, then as a score.
  assert.equal(await X.unzipMxl(bytes), xml);
  assert.match(X.fromMusicXML(await X.unzipMxl(bytes)).source, /title = "Ode"/);
});

test("mxl: stored whole where the browser cannot compress, and still read", async () => {
  const xml = X.toMusicXML(M.fromParsed(JSON.parse(score_json(source))).score);
  const bytes = await X.zipMxl(xml, { compress: false });
  assert.deepEqual(entries(bytes).map((entry) => entry.method), [0, 0, 0]);
  assert.equal(await X.unzipMxl(bytes), xml);
  const kept = globalThis.CompressionStream;
  globalThis.CompressionStream = undefined;
  try {
    assert.deepEqual(entries(await X.zipMxl(xml)).map((entry) => entry.method), [0, 0, 0], "no CompressionStream: stored");
  } finally {
    globalThis.CompressionStream = kept;
  }
});

test("mxl: a title in any language keeps its letters", async () => {
  const named = source.replace("Ode", "Tonnerre et Éclairs — 雷");
  const xml = X.toMusicXML(M.fromParsed(JSON.parse(score_json(named))).score);
  assert.match(await X.unzipMxl(await X.zipMxl(xml)), /Tonnerre et Éclairs — 雷/);
});

test("mxl: unzip opens it and finds nothing wrong", async (t) => {
  try {
    execFileSync("unzip", ["-v"], { stdio: "ignore" });
  } catch {
    return t.skip("no unzip here");
  }
  const dir = mkdtempSync(join(tmpdir(), "mxl-"));
  try {
    const xml = X.toMusicXML(M.fromParsed(JSON.parse(score_json(source))).score);
    writeFileSync(join(dir, "ode.mxl"), await X.zipMxl(xml));
    assert.match(execFileSync("unzip", ["-t", join(dir, "ode.mxl")], { encoding: "utf8" }), /No errors detected/);
    assert.equal(execFileSync("unzip", ["-p", join(dir, "ode.mxl"), "score.musicxml"], { encoding: "utf8" }), xml);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
