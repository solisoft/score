// Pure data and geometry for the Guitar Hero / Piano Waterfall play-along view
// (studio-highway.js): unfolds a Score's repeats and ties into timed notes in
// seconds, maps pitches onto 5 Guitar Hero lanes, projects 3D perspective
// coordinates, windows visible notes for 60 FPS rendering, and judges live
// keyboard play-along hits.
//
// No DOM, no Canvas: tests/js/highway.test.mjs exercises everything in Node.

const V = new URL(import.meta.url).search;
const M = await import(`./score-model-lite.js${V}`);

/** Classic 5-lane Guitar Hero palette, tuned to harmonise with Score's dark stage. */
export const LANE_COLORS = [
  { fill: "#28b85c", glow: "rgba(40, 184, 92, 0.55)", key: "1", alt: "A" }, // Lane 0: Green
  { fill: "#d93b3e", glow: "rgba(217, 59, 62, 0.55)", key: "2", alt: "S" }, // Lane 1: Red
  { fill: "#e6b830", glow: "rgba(230, 184, 48, 0.55)", key: "3", alt: "D" }, // Lane 2: Yellow
  { fill: "#3b8beb", glow: "rgba(59, 139, 235, 0.55)", key: "4", alt: "F" }, // Lane 3: Blue
  { fill: "#eb7b2d", glow: "rgba(235, 123, 45, 0.55)", key: "5", alt: "G" }, // Lane 4: Orange
];

/** Staff colors for the Piano Waterfall (Synthesia) mode. */
export const STAFF_COLORS = [
  "#c84b4d", // Staff 0 (Right hand / lead): warm oxblood
  "#d4a24c", // Staff 1 (Left hand / bass): antique gold
  "#4c9c7a", // Staff 2: sage emerald
  "#5a8ad4", // Staff 3: slate blue
  "#b56cc7", // Staff 4: plum
  "#d97c4a", // Staff 5: terracotta
];

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** Readable note name for a MIDI key (60 → "C4"). */
export function keyLabel(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[pc]}${oct}`;
}

/** Whether a MIDI key is a black piano key. */
export function isBlackKey(midi) {
  const pc = ((midi % 12) + 12) % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

/**
 * Unfolds `score` (including every repeat, volta ending, tempo change, tempo
 * ramp, fermata hold and tied note) into sorted timed events in seconds:
 * `{ events, bars, duration, staves }`.
 *
 * Pass `{ staff: index }` to isolate a single staff (null = all staves).
 */
export function extractEvents(score, { staff = null } = {}) {
  if (!score?.staves?.length) return { events: [], bars: [], duration: 0, staves: [] };

  const passes = M.playback(score);
  if (!passes.length) return { events: [], bars: [], duration: 0, staves: [] };

  const stavesMeta = score.staves.map((st, idx) => ({
    index: idx,
    name: st.name || (score.staves.length === 2 && score.groups?.some((g) => g.kind === "brace") ? (idx === 0 ? "Right hand" : "Left hand") : `Staff ${idx + 1}`),
    drums: Boolean(st.drums),
  }));

  const selectedStaves = staff != null && staff >= 0 && staff < score.staves.length ? [staff] : score.staves.map((_, i) => i);
  const bars = passes.map((p) => ({ bar: p.bar, sec: p.start, endSec: p.end }));
  const duration = passes[passes.length - 1].end;
  const barCount = M.barsOf(score);

  // Collect every bar's fermata sustain across ALL staves (matching eui-score's
  // MIDI: simultaneous fermatas sharing a start tick hold once at the shortest
  // note's end; fermatas from different beats ending together take the longest
  // duration and widest shape).
  const byStartByBar = Array.from({ length: barCount }, () => new Map());
  for (const st of score.staves) {
    const at = M.starts(st);
    for (let i = 0; i < st.events.length; i++) {
      const ev = st.events[i];
      if (ev.rest || !ev.arts?.length) continue;
      const shape = ev.arts.map((a) => M.FERMATA_SHAPES[a]).find(Boolean);
      if (!shape) continue;
      const t0 = at[i];
      const dur = M.ticksOf(ev);
      const bar = M.barAt(score, t0);
      if (bar < 0 || bar >= barCount) continue;
      const startOffset = t0 - M.barStart(score, bar);
      const prev = byStartByBar[bar].get(startOffset);
      byStartByBar[bar].set(startOffset, {
        ticks: prev ? Math.min(prev.ticks, dur) : dur,
        extra: Math.max(prev?.extra ?? 0, shape.extra),
      });
    }
  }
  const sustainByBar = byStartByBar.map((startsMap) => {
    if (!startsMap.size) return null;
    const byEnd = new Map();
    for (const [startOffset, { ticks, extra }] of startsMap) {
      const endOffset = startOffset + ticks;
      const prev = byEnd.get(endOffset);
      byEnd.set(endOffset, {
        ticks: Math.max(prev?.ticks ?? 0, ticks),
        extra: Math.max(prev?.extra ?? 0, extra),
      });
    }
    const out = new Map();
    for (const [endOffset, { ticks, extra }] of byEnd) out.set(endOffset, Math.floor(ticks * extra));
    return out;
  });

  // Map each selected staff's events once so repeated bars look up cleanly.
  const staffCache = selectedStaves.map((s) => {
    const st = score.staves[s];
    const at = M.starts(st);
    const byBar = Array.from({ length: barCount }, () => []);
    for (let i = 0; i < st.events.length; i++) {
      const ev = st.events[i];
      if (ev.rest || !ev.pitches?.length) continue;
      const t0 = at[i];
      const dur = M.ticksOf(ev);
      const bar = M.barAt(score, t0);
      if (bar < 0 || bar >= barCount) continue;
      const b0 = M.barStart(score, bar);
      const keys = ev.pitches.map((p) => (p.drum ? M.drumKey(p.drum) : M.midiKey(p.d, p.alter)));
      const fermata = Boolean(ev.arts?.some((a) => M.FERMATA_SHAPES[a]));
      byBar[bar].push({ offset: t0 - b0, dur, keys, tie: Boolean(ev.tie), fermata });
    }
    return { s, byBar };
  });

  const heldBefore = (holds, t, inclusive) => {
    let sum = 0;
    for (const h of holds) {
      if (inclusive ? h.at <= t : h.at < t) sum += h.ticks;
      else break;
    }
    return sum;
  };

  const events = [];
  // Track open ties across bar boundaries per (staff, key) during playback unfolding.
  for (const { s, byBar } of staffCache) {
    const openTies = new Map();
    for (let pi = 0; pi < passes.length; pi++) {
      const pass = passes[pi];
      const holds = pass.holds ?? [];
      const barSustains = sustainByBar[pass.bar];
      const barNotes = byBar[pass.bar] ?? [];

      for (const item of barNotes) {
        const endOffset = item.offset + item.dur;
        const startSec = pass.start + M.passSeconds(pass, item.offset + heldBefore(holds, item.offset, true));
        const sustainAtEnd = barSustains?.get(endOffset) ?? 0;
        const endSec = pass.start + M.passSeconds(pass, endOffset + heldBefore(holds, endOffset, false) + sustainAtEnd);
        const isFermata = item.fermata || sustainAtEnd > 0;
        for (const key of item.keys) {
          const tied = openTies.get(key);
          if (tied && Math.abs(tied.endSec - startSec) < 0.03) {
            tied.endSec = endSec;
            if (isFermata) tied.fermata = true;
            if (!item.tie) openTies.delete(key);
          } else {
            const ev = {
              id: 0,
              key,
              staff: s,
              bar: pass.bar,
              startSec,
              endSec,
              fermata: isFermata,
              label: keyLabel(key),
              lane: 0,
            };
            events.push(ev);
            if (item.tie) openTies.set(key, ev);
            else openTies.delete(key);
          }
        }
      }
      // Close ties that did not continue into the next bar pass.
      for (const [k, ev] of openTies.entries()) {
        if (ev.endSec < pass.end - 0.03) openTies.delete(k);
      }
    }
  }

  events.sort((a, b) => a.startSec - b.startSec || a.key - b.key || a.staff - b.staff);
  events.forEach((ev, idx) => {
    ev.id = idx;
  });
  assignLanes(events, 5);
  return { events, bars, duration, staves: stavesMeta };
}

/**
 * Assigns each event a Guitar Hero lane `0..(laneCount - 1)` from its pitch
 * range, spreading simultaneous chord notes cleanly across distinct lanes.
 */
export function assignLanes(events, laneCount = 5) {
  if (!events.length) return events;
  const uniqueKeys = [...new Set(events.map((e) => e.key))].sort((a, b) => a - b);
  const keyToLane = new Map();
  if (uniqueKeys.length <= laneCount) {
    // Spread small pitch sets nicely across the centre of the fretboard.
    const offset = Math.floor((laneCount - uniqueKeys.length) / 2);
    uniqueKeys.forEach((k, i) => keyToLane.set(k, Math.min(laneCount - 1, offset + i)));
  } else {
    const minK = uniqueKeys[0];
    const span = Math.max(1, uniqueKeys[uniqueKeys.length - 1] - minK);
    for (const k of uniqueKeys) {
      const idx = Math.min(laneCount - 1, Math.floor(((k - minK) / span) * laneCount));
      keyToLane.set(k, idx);
    }
  }

  // Group simultaneous attacks (within 25 ms) so chord notes never collide on one lane.
  let i = 0;
  while (i < events.length) {
    let j = i + 1;
    while (j < events.length && events[j].startSec - events[i].startSec <= 0.025) j++;
    const chord = events.slice(i, j).sort((a, b) => a.key - b.key);
    if (chord.length === 1) {
      chord[0].lane = keyToLane.get(chord[0].key) ?? 2;
    } else {
      const used = new Set();
      for (let c = 0; c < chord.length; c++) {
        let target = keyToLane.get(chord[c].key) ?? Math.min(laneCount - 1, c);
        if (used.has(target)) {
          // Find nearest free lane, preferring rightward for higher pitches.
          let found = target;
          for (let d = 1; d < laneCount; d++) {
            if (target + d < laneCount && !used.has(target + d)) {
              found = target + d;
              break;
            }
            if (target - d >= 0 && !used.has(target - d)) {
              found = target - d;
              break;
            }
          }
          target = found;
        }
        chord[c].lane = target;
        used.add(target);
      }
    }
    i = j;
  }
  return events;
}

/**
 * Perspective projection for a Guitar Hero highway point at `tRel` seconds
 * ahead of the strike bar (`tRel = 0` at strike bar, `tRel = horizonSec` at
 * the vanishing horizon). Returns `{ x, y, scale, laneWidth, boardLeft, boardRight }`.
 */
export function projectPoint(tRel, lane, laneCount, width, height, horizonSec = 2.6) {
  const topY = height * 0.1;
  const strikeY = height * 0.84;
  // Perspective depth curve: notes accelerate naturally as they approach the strike bar.
  const u = Math.max(-0.25, Math.min(1.15, tRel / Math.max(0.2, horizonSec)));
  const depth = 1 - u; // 1 at strike bar, 0 at horizon
  const persp = 0.24 + 0.76 * (depth * depth * 0.45 + depth * 0.55);
  const y = topY + (strikeY - topY) * ((persp - 0.24) / 0.76);

  const bottomWidth = Math.min(width * 0.72, 640);
  const boardWidth = bottomWidth * persp;
  const cx = width * 0.5;
  const boardLeft = cx - boardWidth / 2;
  const boardRight = cx + boardWidth / 2;
  const laneWidth = boardWidth / laneCount;
  const x = boardLeft + (lane + 0.5) * laneWidth;

  return { x, y, scale: persp, laneWidth, boardLeft, boardRight };
}

/**
 * Returns the subset of sorted `events` visible in `[nowSec - pastSec, nowSec + horizonSec]`
 * (including long sustained notes that started earlier and are still sounding).
 */
export function visibleEvents(events, nowSec, horizonSec = 2.6, pastSec = 0.25) {
  if (!events.length) return [];
  const hi = nowSec + horizonSec;
  const lo = nowSec - pastSec;
  // Binary search upper bound on startSec <= hi.
  let left = 0;
  let right = events.length;
  while (left < right) {
    const mid = (left + right) >> 1;
    if (events[mid].startSec <= hi) left = mid + 1;
    else right = mid;
  }
  const endIdx = left;
  const out = [];
  for (let i = endIdx - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev.endSec >= lo) out.push(ev);
    // Stop scanning far behind once notes cannot realistically still sustain.
    else if (nowSec - ev.startSec > 20) break;
  }
  out.reverse();
  return out;
}

/**
 * Judges a player pressing `lane` at `nowSec` against un-hit `events`.
 * Returns `{ grade: "perfect" | "good" | "miss", event, deltaSec }`.
 */
export function judgeHit(events, lane, nowSec, hitIds, windowSec = 0.14) {
  let best = null;
  let bestAbs = Infinity;
  for (const ev of events) {
    if (ev.lane !== lane || hitIds.has(ev.id)) continue;
    const d = ev.startSec - nowSec;
    const abs = Math.abs(d);
    if (abs <= windowSec && abs < bestAbs) {
      bestAbs = abs;
      best = { ev, deltaSec: d };
    }
  }
  if (!best) return { grade: "miss", event: null, deltaSec: 0 };
  hitIds.add(best.ev.id);
  return {
    grade: bestAbs <= 0.055 ? "perfect" : "good",
    event: best.ev,
    deltaSec: best.deltaSec,
  };
}

/**
 * Computes a comfortable C-to-C MIDI key range `[low, high]` for the Piano
 * Waterfall keyboard (at least 2 octaves, clamped to 88-key piano 21..108).
 */
export function pianoRange(events) {
  if (!events.length) return { low: 48, high: 84 };
  let minK = 108;
  let maxK = 21;
  for (const ev of events) {
    if (ev.key < minK) minK = ev.key;
    if (ev.key > maxK) maxK = ev.key;
  }
  let low = Math.max(21, Math.floor((minK - 2) / 12) * 12);
  let high = Math.min(108, Math.ceil((maxK + 3) / 12) * 12);
  if (high - low < 24) {
    const mid = Math.round((low + high) / 2);
    low = Math.max(21, Math.floor((mid - 12) / 12) * 12);
    high = Math.min(108, low + 24);
  }
  return { low, high };
}
