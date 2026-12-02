// Guitar Hero / Piano Waterfall core engine (public/eui-score/highway.js):
// unfolding scores with repeats and ties, 5-lane fretboard assignment,
// perspective projection, frame windowing, hit judging and piano key span.
//
//   node --test tests/js/highway.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import {
  LANE_COLORS,
  keyLabel,
  isBlackKey,
  extractEvents,
  assignLanes,
  projectPoint,
  visibleEvents,
  judgeHit,
  pianoRange,
} from "../../public/eui-score/highway.js";

const M = await import("../../public/eui-score/score-model.js");

const root = new URL("../../", import.meta.url);
const wasmUrl = new URL("public/eui-score/eui_score_web_bg.wasm", root);
const engine = await import("../../public/eui-score/eui_score_web.js");
await engine.default({ module_or_path: await readFile(wasmUrl) });

const parseScore = (src) => M.fromParsed(JSON.parse(engine.score_json(src))).score;

test("keyLabel and isBlackKey classify MIDI notes accurately", () => {
  assert.equal(keyLabel(60), "C4");
  assert.equal(keyLabel(69), "A4");
  assert.equal(keyLabel(61), "C♯4");
  assert.equal(isBlackKey(60), false);
  assert.equal(isBlackKey(61), true);
  assert.equal(isBlackKey(64), false);
  assert.equal(isBlackKey(66), true);
});

test("extractEvents unfolds repeats, merges tied notes and respects staff filtering", () => {
  const src = `
    \\new PianoStaff <<
      \\new Staff { \\tempo 4 = 120 \\repeat volta 2 { c'4 d' e' f'~ | f'2 g'2 } }
      \\new Staff { \\clef bass \\repeat volta 2 { c2 g,2 | c1 } }
    >>
  `;
  const score = parseScore(src);
  const full = extractEvents(score);
  // 2 bars × 2 passes = 4 bars at 120 BPM (2 seconds/bar) = 8 seconds.
  assert.equal(full.bars.length, 4);
  assert.ok(Math.abs(full.duration - 8) < 0.05, `duration ${full.duration}`);
  assert.equal(full.staves.length, 2);

  // Right hand alone: each pass has 5 notes (f' tied across bar line becomes ONE 1.5s sustain).
  const rh = extractEvents(score, { staff: 0 });
  assert.equal(rh.events.length, 10);
  const tiedF = rh.events.find((e) => e.key === 65 && e.startSec < 2);
  assert.ok(tiedF, "found tied F4");
  assert.ok(Math.abs(tiedF.endSec - tiedF.startSec - 1.5) < 0.05, `tied sustain = ${tiedF.endSec - tiedF.startSec}`);
  for (const ev of rh.events) {
    assert.equal(ev.staff, 0);
    assert.ok(ev.lane >= 0 && ev.lane < LANE_COLORS.length);
  }
});

test("assignLanes spreads simultaneous chord notes onto distinct lanes without collisions", () => {
  const chord = [
    { key: 60, startSec: 0, endSec: 0.5 },
    { key: 62, startSec: 0, endSec: 0.5 },
    { key: 64, startSec: 0, endSec: 0.5 },
    { key: 67, startSec: 0, endSec: 0.5 },
  ];
  assignLanes(chord, 5);
  const lanes = new Set(chord.map((e) => e.lane));
  assert.equal(lanes.size, 4, "all 4 chord tones get distinct lanes");
  for (let i = 1; i < chord.length; i++) {
    assert.ok(chord[i].lane >= 0 && chord[i].lane < 5);
  }
});

test("projectPoint maps horizon near top and strike bar near bottom with increasing width", () => {
  const far = projectPoint(2.4, 2, 5, 900, 500, 2.4);
  const near = projectPoint(0, 2, 5, 900, 500, 2.4);
  assert.ok(far.y < near.y, "horizon above strike bar");
  assert.ok(far.laneWidth < near.laneWidth, "lanes widen toward player");
  assert.ok(Math.abs(far.x - 450) < 1 && Math.abs(near.x - 450) < 1, "middle lane centred");
});

test("visibleEvents windows long pieces efficiently and includes active sustains", () => {
  const events = Array.from({ length: 200 }, (_, i) => ({
    id: i,
    key: 60 + (i % 12),
    startSec: i * 0.5,
    endSec: i * 0.5 + (i === 10 ? 3.0 : 0.4),
    lane: i % 5,
  }));
  const vis = visibleEvents(events, 7.0, 2.5, 0.2);
  // Event 10 starts at 5.0 and sustains to 8.0, so it must still be visible at t=7.0.
  assert.ok(vis.some((e) => e.id === 10), "active sustained note kept");
  assert.ok(vis.every((e) => e.startSec <= 9.5 && e.endSec >= 6.8));
});

test("judgeHit grades perfect, good and miss without double-counting the same note", () => {
  const events = [
    { id: 1, lane: 2, startSec: 2.0, endSec: 2.5 },
    { id: 2, lane: 3, startSec: 2.5, endSec: 3.0 },
  ];
  const hitIds = new Set();

  assert.equal(judgeHit(events, 2, 2.02, hitIds).grade, "perfect");
  // Pressing the same lane again right away is a miss (already hit).
  assert.equal(judgeHit(events, 2, 2.03, hitIds).grade, "miss");
  assert.equal(judgeHit(events, 3, 2.6, hitIds).grade, "good");
  assert.equal(judgeHit(events, 0, 2.0, hitIds).grade, "miss");
});

test("pianoRange chooses C-to-C octaves spanning at least 2 octaves", () => {
  const narrow = pianoRange([{ key: 60 }, { key: 64 }]);
  assert.equal(narrow.low % 12, 0);
  assert.equal(narrow.high % 12, 0);
  assert.ok(narrow.high - narrow.low >= 24);

  const wide = pianoRange([{ key: 36 }, { key: 84 }]);
  assert.ok(wide.low <= 36 && wide.high >= 84);
});

test("extractEvents respects fermata hold (+50% + 2s breath) and aligns subsequent notes and bars", () => {
  const score = parseScore("{ \\tempo 4 = 120 c'4\\fermata d'4 e'2 | f'1 }");
  const { events, bars, duration } = extractEvents(score);
  assert.equal(events.length, 4);

  // c'4\fermata at 120 BPM (0.5 s written): held 1.5× = 0.75 s, then 2 s silent breath.
  const [c, d, e, f] = events;
  assert.ok(Math.abs(c.startSec - 0) < 1e-6);
  assert.ok(Math.abs(c.endSec - 0.75) < 1e-6, `c end = ${c.endSec}`);
  assert.equal(c.fermata, true);

  // d'4 starts after the 2 s breath (0.75 + 2.0 = 2.75 s) and lasts its normal 0.5 s.
  assert.ok(Math.abs(d.startSec - 2.75) < 1e-6, `d start = ${d.startSec}`);
  assert.ok(Math.abs(d.endSec - 3.25) < 1e-6, `d end = ${d.endSec}`);
  assert.equal(d.fermata, false);

  // e'2 lasts 1.0 s (3.25..4.25), bar 2 starts at 4.25 s and f'1 lasts 2.0 s.
  assert.ok(Math.abs(e.startSec - 3.25) < 1e-6);
  assert.ok(Math.abs(e.endSec - 4.25) < 1e-6);
  assert.ok(Math.abs(bars[1].sec - 4.25) < 1e-6);
  assert.ok(Math.abs(f.startSec - 4.25) < 1e-6);
  assert.ok(Math.abs(duration - 6.25) < 1e-6);
});

test("extractEvents matches all fermata shapes, multi-staff holds, ties and tempo curves", () => {
  // All fermata shapes match eui-score's MIDI multipliers and breaths.
  const shapes = [
    ["veryshortfermata", 0.5 * 1.125, 0.5],
    ["shortfermata", 0.5 * 1.25, 1.0],
    ["henzeshortfermata", 0.5 * 1.25, 1.0],
    ["longfermata", 0.5 * 1.75, 3.0],
    ["henzelongfermata", 0.5 * 1.75, 3.0],
    ["verylongfermata", 0.5 * 2.0, 4.0],
  ];
  for (const [name, expectedEnd, breath] of shapes) {
    const { events } = extractEvents(parseScore(`{ \\tempo 4 = 120 c'4\\${name} d'4 e'2 }`));
    assert.ok(Math.abs(events[0].endSec - expectedEnd) < 1e-6, `${name} end=${events[0].endSec}`);
    assert.ok(Math.abs(events[1].startSec - (expectedEnd + breath)) < 1e-6, `${name} next=${events[1].startSec}`);
    assert.equal(events[0].fermata, true, name);
  }

  // Multi-staff: accompaniment ending at the same beat holds with the fermata,
  // even when isolated via `{ staff: 1 }`; a note spanning across it stays held.
  const multi = parseScore(`
    \\new PianoStaff <<
      \\new Staff { \\tempo 4 = 120 c'4\\fermata d'4 e'2 | c'4\\fermata d'4 e'2 }
      \\new Staff { \\clef bass c4 d4 e2 | c2 e2 }
    >>
  `);
  const lh = extractEvents(multi, { staff: 1 });
  // Bar 1 LH c4 ends with RH c'4\fermata → 0..0.75 s, then d4 at 2.75..3.25 s.
  assert.ok(Math.abs(lh.events[0].endSec - 0.75) < 1e-6, `LH c4 end=${lh.events[0].endSec}`);
  assert.equal(lh.events[0].fermata, true);
  assert.ok(Math.abs(lh.events[1].startSec - 2.75) < 1e-6);
  // Bar 2 (starts at 4.25 s): LH c2 spans across beat 1's fermata → releases at 4.25 + 3.25 = 7.50 s.
  const bar2C = lh.events[3];
  assert.ok(Math.abs(bar2C.startSec - 4.25) < 1e-6);
  assert.ok(Math.abs(bar2C.endSec - 7.5) < 1e-6, `spanning c2 end=${bar2C.endSec}`);
  assert.equal(bar2C.fermata, false);

  // Tied note ending on a fermata extends only the fermata piece's own value.
  const tied = extractEvents(parseScore("{ \\tempo 4 = 120 c'2~ c'4\\fermata d'4 }"));
  assert.equal(tied.events.length, 2);
  assert.equal(tied.events[0].fermata, true);
  // Written 1.0 + 0.5 = 1.5 s, plus half of c'4 (0.25 s) = 1.75 s; d'4 at 3.75 s.
  assert.ok(Math.abs(tied.events[0].endSec - 1.75) < 1e-6, `tied end=${tied.events[0].endSec}`);
  assert.ok(Math.abs(tied.events[1].startSec - 3.75) < 1e-6, `after tied=${tied.events[1].startSec}`);

  // Simultaneous fermatas of different durations on the same beat (Träumerei bar 22):
  // RH dotted quarter + three eighths over LH dotted half, both marked \fermata.
  // Only ONE hold fires (after the dotted quarter); the final eighth flows straight into bar 2.
  const traumerei = extractEvents(parseScore(`
    \\new PianoStaff <<
      \\new Staff { \\tempo 4 = 60 \\time 3/4 a''4.\\fermata g''8 f''8 d''8 | c''2. }
      \\new Staff { \\clef bass \\time 3/4 c2.\\fermata | g2. }
    >>
  `));
  const a5 = traumerei.events.find((e) => e.key === 81);
  const d5 = traumerei.events.find((e) => e.key === 74);
  const c5 = traumerei.events.find((e) => e.key === 72);
  const bassC = traumerei.events.find((e) => e.key === 48);
  // a''4. = 1.5 s * 1.5 = 2.25 s; breath = 2.0 s -> g''8 at 4.25 s, f''8 at 4.75 s, d''8 at 5.25..5.75 s -> c''2. at 5.75 s!
  assert.ok(Math.abs(a5.endSec - 2.25) < 1e-6, `a5 end=${a5.endSec}`);
  assert.ok(Math.abs(d5.startSec - 5.25) < 1e-6, `d5 start=${d5.startSec}`);
  assert.ok(Math.abs(d5.endSec - 5.75) < 1e-6, `d5 end=${d5.endSec}`);
  assert.equal(d5.fermata, false);
  assert.ok(Math.abs(c5.startSec - 5.75) < 1e-6, `bar 2 starts immediately after d5: ${c5.startSec}`);
  assert.ok(Math.abs(bassC.endSec - 5.75) < 1e-6, `bass chord sustains through d5: ${bassC.endSec}`);

  // Tempo ramp (rit.): beats inside the gliding bar decelerate smoothly (not linearly).
  const rit = extractEvents(parseScore('{ \\tempo 4 = 120 c\'1 | \\tempo "rit." c\'4 d\'4 e\'4 f\'4 | \\tempo 4 = 60 g\'1 }'));
  const ritNotes = rit.events.filter((e) => e.bar === 1);
  const d0 = ritNotes[0].endSec - ritNotes[0].startSec;
  const d3 = ritNotes[3].endSec - ritNotes[3].startSec;
  assert.ok(d3 > d0 * 1.4, `rit. decelerates: first=${d0.toFixed(3)}s, last=${d3.toFixed(3)}s`);
});
