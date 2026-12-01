// Articulations played as a musician plays them (#1027): the engraver's MIDI
// (eui-score midi.rs) gives each note its length and its weight — a tenuto
// all of it and a little harder, a staccato half, a staccatissimo a quarter,
// a portato three quarters, an accent and a marcato harder, sfz on its note
// only, fp loud then soft, a breath taken from the note before, a glissando
// through the keys. The editor's Play (heard.js `heardMidi`: channels,
// velocities, curves, graces, feel) has no articulation logic of its own: it
// must hear exactly what the engraver wrote, note for note.
//
//   node --test tests/js/articulations_played.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { midi, score_json, source_spans } from "../../public/eui-score/eui_score_web.js";
import * as H from "../../public/eui-score/heard.js";
import * as F from "../../public/eui-score/feel.js";

await init({ module_or_path: readFileSync(new URL("../../public/eui-score/eui_score_web_bg.wasm", import.meta.url)) });

const tools = {
  midi: async (source, { bpm = 100, beat = 4 } = {}) => midi(source, bpm, beat, 0),
  parse: (source) => {
    const parsed = JSON.parse(score_json(source));
    parsed.spans = JSON.parse(source_spans(source));
    return parsed;
  },
};

/** Every note of a file: [key, on tick, off tick, velocity] in time order, the ticks in quarters. */
function notes(bytes) {
  const smf = F.readSmf(bytes);
  const out = [];
  for (const track of smf.tracks) {
    const open = new Map();
    for (const e of track) {
      const [status, key, velocity] = e.data;
      const kind = status & 0xf0;
      if (kind === 0x90 && velocity > 0) open.set(key, [e.tick, velocity]);
      else if ((kind === 0x80 || kind === 0x90) && open.has(key)) {
        const [on, v] = open.get(key);
        open.delete(key);
        out.push([key, on / smf.division, e.tick / smf.division, v]);
      }
    }
  }
  return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

const BAR = String.raw`\relative c'' { c4\mf c-- c-. c-! | c-_ c-> c-^ c--\breathe | c\sfz c c\fp c | c2\glissando g' | c,4 c c c\caesura }`;

test("Play hears every articulation as the engraver's MIDI writes it", async () => {
  const written = notes(midi(BAR, 100, 4, 0));
  const played = await H.heardMidi(BAR, tools);
  assert.ok(played.score, "read by the editor's model: the whole Play pipeline runs");
  const heard = notes(played.bytes);
  assert.ok(written.length > 20);
  assert.deepEqual(heard, written);
});

const lengthAndVelocity = (marks) => {
  const all = notes(midi(String.raw`{ c''4\mf c''4${marks} c''4 r4 }`, 100, 4, 0));
  assert.equal(all.length, 3, marks);
  return [all[1][2] - all[1][1], all[1][3], all[2][2] - all[2][1], all[2][3]];
};

test("a tenuto is held all of its value, a little harder; the note after it as it was", () => {
  assert.deepEqual(lengthAndVelocity("--"), [1, 89 + 8, 1, 89]);
  assert.deepEqual(lengthAndVelocity(""), [1, 89, 1, 89], "no articulation: as before");
});

test("staccato, staccatissimo, portato, accent and marcato each take their part and their weight", () => {
  assert.deepEqual(lengthAndVelocity("-.").slice(0, 2), [1 / 2, 89]);
  assert.deepEqual(lengthAndVelocity("-!").slice(0, 2), [1 / 4, 89 + 6]);
  assert.deepEqual(lengthAndVelocity("-_").slice(0, 2), [3 / 4, 89]);
  assert.deepEqual(lengthAndVelocity("->").slice(0, 2), [1, 89 + 20]);
  assert.deepEqual(lengthAndVelocity("-^").slice(0, 2), [3 / 4, 89 + 30]);
});

test("sfz strikes its note only; fp strikes loud, then the music goes on soft", () => {
  const sfz = notes(midi(String.raw`{ c''4\mf d''\sfz e'' }`, 100, 4, 0)).map((n) => n[3]);
  assert.deepEqual(sfz, [89, 114, 89]);
  const fp = notes(midi(String.raw`{ c''4\mf d''\fp e'' }`, 100, 4, 0)).map((n) => n[3]);
  assert.deepEqual(fp, [89, 102, 64]);
});
