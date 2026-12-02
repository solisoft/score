// The studio's Guitar Hero / Piano Waterfall play-along view (studio.js,
// highway.js): 60 FPS high-DPI canvas synced directly to live audio playback
// (`st.playing.handle.heard`), with 5-lane 3D perspective fretboard, Piano
// Waterfall falling notes, mouse scrubbing, and optional 1–5 / A–G play-along
// hit judging.

const V = new URL(import.meta.url).search;
const { tr } = await import(`./words.js${V}`);
const H = await import(`./highway.js${V}`);

const KEY_TO_LANE = {
  "1": 0,
  "2": 1,
  "3": 2,
  "4": 3,
  "5": 4,
  a: 0,
  s: 1,
  d: 2,
  f: 3,
  g: 4,
};

/** Installs the Guitar Hero / Piano Waterfall view beside the score and MIDI roll. */
export function install(ctx) {
  const { root, sheet, rollHost, playhead, st } = ctx;

  const host = Object.assign(document.createElement("div"), { className: "studio-highway", hidden: true, tabIndex: 0 });
  host.innerHTML =
    `<div class="studio-highway-bar">` +
    `<span class="studio-roll-layouts" role="group" aria-label="${tr("Play-along style")}">` +
    `<button type="button" class="studio-menu" data-hw-style="waterfall" aria-pressed="true">${tr("Piano waterfall")}</button>` +
    `<button type="button" class="studio-menu" data-hw-style="highway" aria-pressed="false">${tr("Guitar Hero")}</button>` +
    `</span>` +
    `<label class="studio-hw-control">${tr("Track")} <select data-hw-staff aria-label="${tr("Track")}"></select></label>` +
    `<label class="studio-hw-control">${tr("Speed")} <select data-hw-horizon aria-label="${tr("Speed")}">` +
    `<option value="3.4">${tr("Relaxed")}</option>` +
    `<option value="2.4" selected>${tr("Normal")}</option>` +
    `<option value="1.6">${tr("Fast")}</option>` +
    `</select></label>` +
    `<span class="studio-hw-meta" data-hw-meta></span>` +
    `<span class="studio-hw-combo" data-hw-combo hidden></span>` +
    `<button type="button" class="studio-menu" data-act="highway-view">${tr("Score view")}</button>` +
    `</div>` +
    `<div class="studio-highway-stage">` +
    `<canvas class="studio-highway-canvas" data-hw-canvas></canvas>` +
    `<div class="studio-highway-hint">${tr("Space to play or pause · scroll to scrub · keys 1–5 or A–G to play along")}</div>` +
    `</div>`;
  rollHost.after(host);

  const canvas = host.querySelector("[data-hw-canvas]");
  const staffSelect = host.querySelector("[data-hw-staff]");
  const horizonSelect = host.querySelector("[data-hw-horizon]");
  const metaEl = host.querySelector("[data-hw-meta]");
  const comboEl = host.querySelector("[data-hw-combo]");

  let style = "waterfall"; // "waterfall" (Piano first) | "highway" (Guitar Hero)
  let staffFilter = null; // null = all staves, else 0..N-1
  let horizonSec = 2.4;
  let data = { events: [], bars: [], duration: 0, staves: [] };
  let cacheScore = null;
  let cacheText = "";
  let cacheStaff = undefined;
  let scrubSec = 0;
  let rafId = 0;
  let lastNow = 0;
  let wasOpen = false;
  let savedZoom = null;
  let autoZoomKey = "";

  // Live visual state for glows, embers, shockwave rings and play-along scoring.
  const pressedLanes = new Set();
  const laneFlash = new Float32Array(5);
  const keyGlow = new Map(); // MIDI key → { level, color }
  const sparks = [];
  const rings = [];
  const hitIds = new Set();
  const autoSparkIds = new Set();
  let combo = 0;
  let hits = 0;
  let attempts = 0;
  let verdict = { text: "", color: "#fff", ttl: 0 };

  function resetPlayAlong() {
    hitIds.clear();
    autoSparkIds.clear();
    keyGlow.clear();
    sparks.length = 0;
    rings.length = 0;
    combo = 0;
    hits = 0;
    attempts = 0;
    verdict = { text: "", color: "#fff", ttl: 0 };
    comboEl.hidden = true;
  }

  function rebuildIfNeeded() {
    if (!st.score) {
      data = { events: [], bars: [], duration: 0, staves: [] };
      return;
    }
    if (cacheScore === st.score && cacheText === st.text && cacheStaff === staffFilter) return;
    cacheScore = st.score;
    cacheText = st.text;
    cacheStaff = staffFilter;
    data = H.extractEvents(st.score, { staff: staffFilter });
    if (scrubSec > data.duration) scrubSec = 0;
    fillStaffSelect();
    resetPlayAlong();
  }

  function fillStaffSelect() {
    const current = staffFilter == null ? "all" : String(staffFilter);
    staffSelect.innerHTML = "";
    const allOpt = new Option(tr("All staves"), "all");
    staffSelect.append(allOpt);
    for (const s of data.staves) staffSelect.append(new Option(s.name, String(s.index)));
    staffSelect.value = [...staffSelect.options].some((o) => o.value === current) ? current : "all";
    if (staffSelect.value === "all") staffFilter = null;
  }

  function currentSec() {
    if (st.playing?.leadIn) {
      const { from, to, startMs, duration } = st.playing.leadIn;
      const elapsed = Math.max(0, (performance.now() - startMs) / 1000);
      const t = Math.min(to, from + (elapsed / Math.max(0.01, duration)) * (to - from));
      if (t < lastNow - 0.5) resetPlayAlong();
      scrubSec = Math.max(0, t);
      lastNow = t;
      return t;
    }
    if (st.playing?.handle) {
      const t = st.playing.handle.heardRaw ?? st.playing.handle.heard;
      if (Number.isFinite(t)) {
        if (t < lastNow - 0.5) resetPlayAlong();
        scrubSec = Math.max(0, t);
        lastNow = t;
        return t;
      }
    }
    return scrubSec;
  }

  /**
   * Positions the engraved score strip above on `bar`:
   * - In 2-line vertical mode: pins `bar`'s system at the TOP instantly so the
   *   next system stays visible underneath for look-ahead.
   * - In 1-line horizontal strip mode: centres the single line vertically and
   *   positions `bar` around 26% from the left edge.
   */
  let lastScrolledBar = -1;
  function scrollSheetToBar(bar, { force = false, instant = false } = {}) {
    if (!force && bar === lastScrolledBar) return;
    if (!st.view?.bars?.length) return;
    const g = ctx.call.geometry?.();
    const entry = st.view.bars.find((b) => b.bar === bar);
    if (!g || !entry) return;
    lastScrolledBar = bar;
    const sysBars = entry.system != null ? st.view.bars.filter((b) => b.system === entry.system) : [entry];
    const y0 = Math.min(...sysBars.map((b) => b.box[1]));
    const y1 = Math.max(...sysBars.map((b) => b.box[3]));
    const top = g.at(entry.box[0], y0 - 10).y;
    const bot = g.at(entry.box[2], y1 + 10).y;
    if (st.highwayStrip) {
      const vTarget = Math.max(0, top - (sheet.clientHeight - (bot - top)) / 2);
      if (instant || Math.abs(sheet.scrollTop - vTarget) > 12) sheet.scrollTop = vTarget;
      const hTarget = Math.max(0, g.at(entry.box[0], y0).x - sheet.clientWidth * 0.26);
      if (instant || Math.abs(sheet.scrollLeft - hTarget) > sheet.clientWidth * 0.65) {
        sheet.scrollLeft = hTarget;
      } else {
        sheet.scrollTo({ left: hTarget, behavior: "smooth" });
      }
      return;
    }
    const target = Math.max(0, top - 14);
    if (instant || Math.abs(sheet.scrollTop - target) > 12) sheet.scrollTop = target;
  }

  /**
   * Adaptive score layout for the top 50% viewport:
   * - If 2 full systems fit legibly (`zoom >= 0.72`), auto-zoom so 2 lines are
   *   always visible together (current line on top, next line underneath) and
   *   snap instantly on line turns so reading never loses track.
   * - If the screen is too short or the score has too many staves for 2 legible
   *   lines, switch to 1 continuous horizontal line (`st.highwayStrip = true`)
   *   that glides smoothly left-to-right.
   */
  const MIN_TWO_LINE_ZOOM = 0.72;
  function autoZoomSheet() {
    if (st.mode !== "highway" || !st.view?.bars?.length) return;
    const availH = sheet.clientHeight;
    const availW = sheet.clientWidth;
    if (availH < 80 || availW < 200) return;
    const key = `${st.text.length}:${Math.round(availH / 16)}:${Math.round(availW / 32)}`;
    if (autoZoomKey === key) return;
    const g = ctx.call.geometry?.();
    if (!g) return;

    const firstSys = st.view.bars[0].system ?? 0;
    const sys0Bars = st.view.bars.filter((b) => (b.system ?? 0) === firstSys);
    const y0 = Math.min(...sys0Bars.map((b) => b.box[1]));
    const y1 = Math.max(...sys0Bars.map((b) => b.box[3]));
    const sysPx = (y1 - y0) * g.scale;
    if (!(sysPx > 12)) return;

    // Measure actual system-to-system pitch when 2+ systems are laid out;
    // otherwise estimate stride including slurs, chords and inter-system margin.
    const nextBar = st.view.bars.find((b) => (b.system ?? 0) > firstSys);
    let stridePx = sysPx * 1.42;
    if (nextBar) {
      const sys1Bars = st.view.bars.filter((b) => b.system === nextBar.system);
      const nextY0 = Math.min(...sys1Bars.map((b) => b.box[1]));
      const measured = (nextY0 - y0) * g.scale;
      if (measured > sysPx * 0.9) stridePx = measured;
    }

    const strideAt1 = stridePx / st.zoom;
    const sysAt1 = sysPx / st.zoom;
    const twoLineZoom = (availH - 18) / (2 * strideAt1);
    const wantStrip = twoLineZoom < MIN_TWO_LINE_ZOOM;
    const rawZoom = wantStrip ? (availH - 24) / (sysAt1 * 1.42) : twoLineZoom;
    const ideal = Math.max(wantStrip ? 0.65 : MIN_TWO_LINE_ZOOM, Math.min(1.35, Math.round(rawZoom * 20) / 20));

    const wasStrip = Boolean(st.highwayStrip);
    st.highwayStrip = wantStrip;
    root.classList.toggle("studio-highway-strip", wantStrip);
    autoZoomKey = key;

    if (wantStrip !== wasStrip || Math.abs(ideal - st.zoom) >= 0.08) {
      st.zoom = ideal;
      ctx.call.draw?.();
      return;
    }
    const bar = currentBarIndex(Math.max(0, currentSec()));
    if (bar >= 0) scrollSheetToBar(bar, { force: true, instant: true });
  }

  /** Elegant antique-gold countdown ring shown over the stage during the 2-second lead-in. */
  function renderCountdown(g, w, h, leadIn) {
    const elapsed = Math.max(0, (performance.now() - leadIn.startMs) / 1000);
    const remaining = Math.max(0, leadIn.duration - elapsed);
    if (remaining <= 0.02) return;
    const digit = Math.ceil(remaining);
    const frac = remaining - Math.floor(remaining);
    const cx = w * 0.5;
    const cy = h * 0.34;
    const r = 34;

    g.save();
    g.fillStyle = "rgba(18, 14, 11, 0.72)";
    g.beginPath();
    g.arc(cx, cy, r + 6, 0, Math.PI * 2);
    g.fill();

    g.strokeStyle = "rgba(212, 162, 76, 0.25)";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();

    g.shadowColor = "#d4a24c";
    g.shadowBlur = 14;
    g.strokeStyle = "#f2c96b";
    g.lineWidth = 3.5;
    g.lineCap = "round";
    g.beginPath();
    g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (frac || 1));
    g.stroke();

    g.fillStyle = "#fbf6ec";
    g.font = "700 30px Georgia, serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(digit), cx, cy + 2);
    g.restore();
  }

  function spawnSparks(x, y, color, count = 8, riseOnly = false) {
    for (let i = 0; i < count; i++) {
      const angle = riseOnly ? -Math.PI * (0.28 + Math.random() * 0.44) : -Math.PI * (0.12 + Math.random() * 0.76);
      const speed = (riseOnly ? 40 : 65) + Math.random() * (riseOnly ? 95 : 155);
      sparks.push({
        x: x + (Math.random() - 0.5) * 12,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color,
        size: 1.8 + Math.random() * 2.6,
        gravity: riseOnly ? -22 : 240,
        life: 0.75 + Math.random() * 0.45,
      });
    }
    if (sparks.length > 140) sparks.splice(0, sparks.length - 140);
  }

  function spawnRing(x, y, color, maxRx = 34, ratio = 0.45) {
    rings.push({ x, y, color, rx: 6, maxRx, ratio, life: 1 });
    if (rings.length > 36) rings.splice(0, rings.length - 36);
  }

  /** Crisp vector fermata emblem (arc + dot) that renders cleanly on every platform. */
  function drawFermataMark(g, cx, cy, r, color) {
    g.save();
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = Math.max(1.4, r * 0.28);
    g.lineCap = "round";
    g.beginPath();
    g.arc(cx, cy, r, Math.PI * 1.05, -Math.PI * 0.05, false);
    g.stroke();
    g.beginPath();
    g.arc(cx, cy - r * 0.12, Math.max(1.2, r * 0.22), 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  function sizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = Math.max(300, Math.round(rect.width));
    const h = Math.max(180, Math.round(rect.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    return { w, h, dpr };
  }

  function currentBarIndex(now) {
    if (!data.bars.length) return -1;
    let bar = data.bars[0].bar;
    for (let i = 0; i < data.bars.length; i++) {
      if (data.bars[i].sec <= now + 0.02) bar = data.bars[i].bar;
      else break;
    }
    return bar;
  }

  function currentBarLabel(now) {
    const bar = currentBarIndex(now);
    return bar >= 0 ? tr("Bar {n}", { n: bar + 1 }) : "";
  }

  // ---- Guitar Hero 3D Highway Renderer --------------------------------------------

  function renderHighway(g, w, h, now, dt) {
    // Concert stage radial gradient.
    const bg = g.createRadialGradient(w * 0.5, h * 0.25, 20, w * 0.5, h * 0.55, Math.max(w, h) * 0.75);
    bg.addColorStop(0, "#241d17");
    bg.addColorStop(0.55, "#15110e");
    bg.addColorStop(1, "#0c0a08");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    const lanes = 5;
    const topGeo = H.projectPoint(horizonSec, 0, lanes, w, h, horizonSec);
    const botGeo = H.projectPoint(-0.18, 0, lanes, w, h, horizonSec);
    const strikeGeo = H.projectPoint(0, 0, lanes, w, h, horizonSec);

    // Fretboard trapezoid body.
    g.save();
    g.beginPath();
    g.moveTo(topGeo.boardLeft, topGeo.y);
    g.lineTo(topGeo.boardRight, topGeo.y);
    g.lineTo(botGeo.boardRight, botGeo.y);
    g.lineTo(botGeo.boardLeft, botGeo.y);
    g.closePath();
    const boardGrad = g.createLinearGradient(0, topGeo.y, 0, botGeo.y);
    boardGrad.addColorStop(0, "#120f0d");
    boardGrad.addColorStop(0.2, "#1c1714");
    boardGrad.addColorStop(1, "#26201b");
    g.fillStyle = boardGrad;
    g.fill();

    // Glowing archival-gold outer rails.
    g.strokeStyle = "rgba(212, 162, 76, 0.55)";
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(topGeo.boardLeft, topGeo.y);
    g.lineTo(botGeo.boardLeft, botGeo.y);
    g.moveTo(topGeo.boardRight, topGeo.y);
    g.lineTo(botGeo.boardRight, botGeo.y);
    g.stroke();

    // Subtle vertical lane dividers.
    g.strokeStyle = "rgba(255, 245, 228, 0.09)";
    g.lineWidth = 1;
    for (let l = 1; l < lanes; l++) {
      const tx = topGeo.boardLeft + l * topGeo.laneWidth;
      const bx = botGeo.boardLeft + l * botGeo.laneWidth;
      g.beginPath();
      g.moveTo(tx, topGeo.y);
      g.lineTo(bx, botGeo.y);
      g.stroke();
    }

    // Measure fret bars scrolling down the highway.
    for (const b of data.bars) {
      const tRel = b.sec - now;
      if (tRel < -0.15 || tRel > horizonSec) continue;
      const p = H.projectPoint(tRel, 0, lanes, w, h, horizonSec);
      const alpha = Math.max(0, Math.min(1, 1 - tRel / horizonSec)) * 0.42;
      g.strokeStyle = `rgba(212, 162, 76, ${alpha.toFixed(3)})`;
      g.lineWidth = Math.max(1, 2 * p.scale);
      g.beginPath();
      g.moveTo(p.boardLeft, p.y);
      g.lineTo(p.boardRight, p.y);
      g.stroke();

      // Quiet measure number beside the left rail.
      if (p.scale > 0.35) {
        g.fillStyle = `rgba(235, 224, 206, ${(alpha * 1.3).toFixed(3)})`;
        g.font = `600 ${Math.round(10 + 3 * p.scale)}px ui-monospace, monospace`;
        g.textAlign = "right";
        g.fillText(String(b.bar + 1), p.boardLeft - 10, p.y + 4);
      }
    }

    // Strike bar glow line.
    g.strokeStyle = "rgba(251, 249, 244, 0.32)";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(strikeGeo.boardLeft, strikeGeo.y);
    g.lineTo(strikeGeo.boardRight, strikeGeo.y);
    g.stroke();

    // 5 fret receptors on the strike bar + glowing lane light cones on hit.
    for (let l = 0; l < lanes; l++) {
      const p = H.projectPoint(0, l, lanes, w, h, horizonSec);
      const col = H.LANE_COLORS[l];
      const energy = Math.max(pressedLanes.has(l) ? 0.9 : 0, laneFlash[l]);
      const active = energy > 0.12;
      const rx = p.laneWidth * 0.34;
      const ry = rx * 0.44;

      if (active) {
        const up = H.projectPoint(horizonSec * 0.55, l, lanes, w, h, horizonSec);
        g.save();
        g.globalCompositeOperation = "lighter";
        const cone = g.createLinearGradient(p.x, p.y, up.x, up.y);
        cone.addColorStop(0, col.glow);
        cone.addColorStop(1, "rgba(0, 0, 0, 0)");
        g.globalAlpha = energy * 0.55;
        g.fillStyle = cone;
        g.beginPath();
        g.moveTo(p.x - p.laneWidth * 0.44, p.y);
        g.lineTo(p.x + p.laneWidth * 0.44, p.y);
        g.lineTo(up.x + up.laneWidth * 0.4, up.y);
        g.lineTo(up.x - up.laneWidth * 0.4, up.y);
        g.closePath();
        g.fill();
        g.restore();
      }

      g.save();
      if (active) {
        g.shadowColor = col.fill;
        g.shadowBlur = 24 * energy;
      }
      g.beginPath();
      g.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2);
      g.fillStyle = active ? col.glow : "rgba(20, 17, 14, 0.85)";
      g.fill();
      g.lineWidth = active ? 3 : 2;
      g.strokeStyle = active ? "#fff" : col.fill;
      g.stroke();
      g.restore();

      // Key hint under each receptor.
      g.fillStyle = active ? "#fff" : "rgba(235, 224, 206, 0.55)";
      g.font = "600 11px ui-monospace, monospace";
      g.textAlign = "center";
      g.fillText(col.key, p.x, p.y + ry + 16);
    }

    // Visible notes: sustain tails first, then glowing gems from horizon to foreground.
    const vis = H.visibleEvents(data.events, now, horizonSec, 0.16);
    const activePlayback = Boolean(st.playing && !st.playing.handle?.paused);

    for (const ev of vis) {
      const col = H.LANE_COLORS[ev.lane];
      const startRel = ev.startSec - now;
      const endRel = ev.endSec - now;

      // Trigger lush hit glow, shockwave ring & sparks when playback crosses a note.
      if (activePlayback && startRel <= 0.02 && startRel >= -0.06 && !autoSparkIds.has(ev.id)) {
        autoSparkIds.add(ev.id);
        laneFlash[ev.lane] = 1;
        const sp = H.projectPoint(0, ev.lane, lanes, w, h, horizonSec);
        spawnSparks(sp.x, sp.y, col.fill, 10, false);
        spawnRing(sp.x, sp.y, col.fill, sp.laneWidth * 0.52, 0.44);
      }

      // Sustain tail with glowing inner energy filament for held notes.
      if (ev.endSec - ev.startSec > 0.18 && endRel > -0.05) {
        const tailStart = Math.max(0, startRel);
        const tailEnd = Math.min(horizonSec, endRel);
        if (tailEnd > tailStart) {
          const p0 = H.projectPoint(tailStart, ev.lane, lanes, w, h, horizonSec);
          const p1 = H.projectPoint(tailEnd, ev.lane, lanes, w, h, horizonSec);
          const w0 = Math.max(5, p0.laneWidth * 0.22);
          const w1 = Math.max(2.5, p1.laneWidth * 0.18);
          const heldNow = startRel <= 0.02 && endRel >= 0;
          g.save();
          if (heldNow) {
            g.shadowColor = col.fill;
            g.shadowBlur = 16;
            laneFlash[ev.lane] = Math.max(laneFlash[ev.lane], 0.65);
          }
          g.beginPath();
          g.moveTo(p0.x - w0 / 2, p0.y);
          g.lineTo(p0.x + w0 / 2, p0.y);
          g.lineTo(p1.x + w1 / 2, p1.y);
          g.lineTo(p1.x - w1 / 2, p1.y);
          g.closePath();
          g.fillStyle = col.glow;
          g.fill();
          // Bright inner core filament.
          g.strokeStyle = heldNow ? "rgba(255, 255, 255, 0.85)" : "rgba(255, 250, 240, 0.45)";
          g.lineWidth = Math.max(1.2, w0 * 0.22);
          g.beginPath();
          g.moveTo(p0.x, p0.y);
          g.lineTo(p1.x, p1.y);
          g.stroke();
          g.restore();
        }
      }

      // Note gem (skip once well past the strike line).
      if (startRel < -0.1 || startRel > horizonSec) continue;
      const p = H.projectPoint(startRel, ev.lane, lanes, w, h, horizonSec);
      const rx = Math.max(6, p.laneWidth * 0.32);
      const ry = rx * 0.44;
      const alpha = startRel < 0 ? Math.max(0, 1 + startRel / 0.1) : Math.min(1, (horizonSec - startRel) * 2.5);

      g.save();
      g.globalAlpha = alpha;
      g.shadowColor = ev.fermata ? "#f5cf72" : col.fill;
      g.shadowBlur = (ev.fermata ? 18 : 12) * p.scale;

      // Outer colored gem disc.
      g.beginPath();
      g.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2);
      g.fillStyle = col.fill;
      g.fill();
      g.lineWidth = Math.max(1.2, (ev.fermata ? 2.8 : 2.2) * p.scale);
      g.strokeStyle = ev.fermata ? "#f5cf72" : "#fff8ee";
      g.stroke();

      // Inner bright core.
      g.beginPath();
      g.ellipse(p.x, p.y - ry * 0.15, rx * 0.48, ry * 0.42, 0, 0, Math.PI * 2);
      g.fillStyle = "rgba(255, 255, 255, 0.72)";
      g.fill();

      // Fermata crown above held gems.
      if (ev.fermata && p.scale > 0.35) {
        g.shadowBlur = 10;
        drawFermataMark(g, p.x, p.y - ry - Math.max(4, 5 * p.scale), Math.max(4, 6.5 * p.scale), "#f5cf72");
      }

      // Pitch label on foreground gems.
      if (p.scale > 0.55) {
        g.shadowBlur = 0;
        g.fillStyle = "#14110e";
        g.font = `700 ${Math.round(9 + 3 * p.scale)}px ui-sans-serif, system-ui, sans-serif`;
        g.textAlign = "center";
        g.fillText(ev.label, p.x, p.y + 3);
      }
      g.restore();
    }

    // Horizon fade so notes emerge smoothly from the dark stage.
    const fadeTop = g.createLinearGradient(0, topGeo.y - 10, 0, topGeo.y + 64);
    fadeTop.addColorStop(0, "#15110e");
    fadeTop.addColorStop(1, "rgba(21, 17, 14, 0)");
    g.fillStyle = fadeTop;
    g.fillRect(0, 0, w, topGeo.y + 64);

    // Decay lane flashes & draw shockwave rings + glowing sparks.
    for (let l = 0; l < lanes; l++) laneFlash[l] = Math.max(0, laneFlash[l] - dt * 4.0);
    renderEffects(g, dt);

    // Play-along judgement banner ("PERFECT!" / "GOOD" / "MISS").
    if (verdict.ttl > 0) {
      verdict.ttl = Math.max(0, verdict.ttl - dt);
      g.save();
      g.globalAlpha = Math.min(1, verdict.ttl * 2.5);
      g.font = "700 22px Georgia, serif";
      g.textAlign = "center";
      g.fillStyle = verdict.color;
      g.fillText(verdict.text, w * 0.5, h * 0.16);
      g.restore();
    }
    g.restore();
  }

  // ---- Piano Waterfall (Synthesia / Rousseau-style) Renderer ----------------------

  function renderWaterfall(g, w, h, now, dt) {
    // Concert-hall ambient backdrop.
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#100d0b");
    bg.addColorStop(0.65, "#191410");
    bg.addColorStop(1, "#120f0c");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    const { low, high } = H.pianoRange(data.events);
    const whiteKeys = [];
    for (let k = low; k <= high; k++) if (!H.isBlackKey(k)) whiteKeys.push(k);
    const keyH = Math.min(122, Math.round(h * 0.25));
    const fallH = h - keyH;
    const whiteW = w / Math.max(1, whiteKeys.length);

    // Precompute x and width of every MIDI key in range.
    const keyX = new Map();
    const keyW = new Map();
    let wi = 0;
    for (let k = low; k <= high; k++) {
      if (!H.isBlackKey(k)) {
        keyX.set(k, wi * whiteW);
        keyW.set(k, whiteW);
        wi++;
      } else {
        const bw = whiteW * 0.62;
        keyX.set(k, wi * whiteW - bw * 0.5);
        keyW.set(k, bw);
      }
    }

    // Subtle alternating octave shading & crisp octave dividers.
    for (let k = low; k <= high; k++) {
      if (k % 12 === 0 && keyX.has(k)) {
        const x = keyX.get(k);
        g.strokeStyle = "rgba(255, 245, 228, 0.08)";
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, fallH);
        g.stroke();
      }
    }

    // Horizontal measure lines falling toward the keyboard.
    for (const b of data.bars) {
      const tRel = b.sec - now;
      if (tRel < -0.1 || tRel > horizonSec) continue;
      const y = fallH * (1 - tRel / horizonSec);
      const alpha = 0.12 + 0.2 * Math.max(0, 1 - tRel / horizonSec);
      g.strokeStyle = `rgba(212, 162, 76, ${alpha.toFixed(3)})`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
      g.fillStyle = "rgba(235, 224, 206, 0.55)";
      g.font = "600 10px ui-monospace, monospace";
      g.textAlign = "left";
      g.fillText(String(b.bar + 1), 8, y - 4);
    }

    // Track active keys + spawn sparks/glow on note impact during playback.
    const activeKeys = new Map();
    const vis = H.visibleEvents(data.events, now, horizonSec, 0.08);
    const activePlayback = Boolean(st.playing && !st.playing.handle?.paused);

    for (const ev of vis) {
      if (!keyX.has(ev.key)) continue;
      const col = H.STAFF_COLORS[ev.staff % H.STAFF_COLORS.length];
      if (ev.startSec <= now + 0.015 && ev.endSec >= now - 0.015) {
        activeKeys.set(ev.key, col);
        keyGlow.set(ev.key, { level: 1, color: col });
      }
      if (activePlayback && ev.startSec - now <= 0.02 && ev.startSec - now >= -0.06 && !autoSparkIds.has(ev.id)) {
        autoSparkIds.add(ev.id);
        const cx = keyX.get(ev.key) + keyW.get(ev.key) / 2;
        spawnSparks(cx, fallH - 2, col, 9, true);
        spawnRing(cx, fallH - 2, col, Math.max(16, keyW.get(ev.key) * 1.15), 0.38);
      }
    }

    // Rising vertical light shafts behind every active / glowing key.
    g.save();
    g.globalCompositeOperation = "lighter";
    for (const [k, glow] of keyGlow.entries()) {
      if (!keyX.has(k)) continue;
      const x = keyX.get(k);
      const kw = keyW.get(k);
      const beamH = Math.min(fallH * 0.72, 180 + 70 * glow.level);
      const shaft = g.createLinearGradient(0, fallH, 0, fallH - beamH);
      shaft.addColorStop(0, glow.color);
      shaft.addColorStop(1, "rgba(0, 0, 0, 0)");
      g.globalAlpha = glow.level * 0.24;
      g.fillStyle = shaft;
      g.fillRect(x - kw * 0.25, fallH - beamH, kw * 1.5, beamH);

      // Soft horizon light bloom right at the key impact point.
      const rad = Math.max(18, kw * 1.35);
      const bloom = g.createRadialGradient(x + kw / 2, fallH, 2, x + kw / 2, fallH, rad);
      bloom.addColorStop(0, "#ffffff");
      bloom.addColorStop(0.35, glow.color);
      bloom.addColorStop(1, "rgba(0, 0, 0, 0)");
      g.globalAlpha = glow.level * 0.55;
      g.fillStyle = bloom;
      g.beginPath();
      g.arc(x + kw / 2, fallH, rad, Math.PI, 0);
      g.fill();

      if (!activeKeys.has(k)) {
        glow.level = Math.max(0, glow.level - dt * 3.2);
        if (glow.level <= 0.01) keyGlow.delete(k);
      }
    }
    g.restore();

    // Glossy glowing falling note bars.
    for (const ev of vis) {
      if (!keyX.has(ev.key)) continue;
      const col = H.STAFF_COLORS[ev.staff % H.STAFF_COLORS.length];
      const yBot = fallH * (1 - (ev.startSec - now) / horizonSec);
      const yTop = fallH * (1 - (ev.endSec - now) / horizonSec);
      const drawTop = Math.max(0, yTop);
      const drawBot = Math.min(fallH, yBot);
      if (drawBot <= drawTop) continue;

      const x = keyX.get(ev.key) + 1.5;
      const bw = Math.max(4, keyW.get(ev.key) - 3);
      const bh = Math.max(5, drawBot - drawTop);
      const r = Math.min(6, bw / 2, bh / 2);
      const touching = ev.startSec <= now + 0.04 && ev.endSec >= now - 0.02;

      g.save();
      g.shadowColor = ev.fermata ? "#f5cf72" : col;
      g.shadowBlur = touching ? (ev.fermata ? 26 : 22) : ev.fermata ? 14 : 10;

      // Vertical bar gradient: rich hue at top, radiant leading edge near the keys.
      const barGrad = g.createLinearGradient(x, drawTop, x, drawBot);
      barGrad.addColorStop(0, col);
      barGrad.addColorStop(0.75, col);
      barGrad.addColorStop(1, touching ? "#fff4e0" : col);
      g.fillStyle = barGrad;
      g.beginPath();
      g.roundRect(x, drawTop, bw, bh, r);
      g.fill();

      // Subtle glossy left/top specular highlight inside the bar.
      g.shadowBlur = 0;
      g.fillStyle = "rgba(255, 255, 255, 0.24)";
      g.beginPath();
      g.roundRect(x + 1.5, drawTop + 1.5, Math.max(2, bw * 0.32), Math.max(2, bh - 3), Math.max(1, r - 1));
      g.fill();

      g.strokeStyle = ev.fermata
        ? touching ? "#fff6d6" : "rgba(245, 207, 114, 0.9)"
        : touching ? "rgba(255, 255, 255, 0.85)" : "rgba(255, 250, 242, 0.35)";
      g.lineWidth = ev.fermata ? 1.5 : 1;
      g.beginPath();
      g.roundRect(x + 0.5, drawTop + 0.5, bw - 1, bh - 1, r);
      g.stroke();

      // Golden fermata crown perched above the top of the held note bar.
      if (ev.fermata && yTop >= 8 && yTop <= fallH - 6) {
        g.shadowColor = "#f5cf72";
        g.shadowBlur = 10;
        drawFermataMark(g, x + bw / 2, yTop - 4, Math.min(8, Math.max(4.5, bw * 0.32)), "#f5cf72");
        g.shadowBlur = 0;
      }

      // Pitch label inside roomy bars.
      if (bw >= 18 && bh >= 18) {
        g.fillStyle = "rgba(20, 16, 12, 0.85)";
        g.font = "700 10px ui-sans-serif, system-ui, sans-serif";
        g.textAlign = "center";
        g.fillText(ev.label, x + bw / 2, drawBot - 5);
      }
      g.restore();
    }

    // Soft top mist fade so bars enter smoothly.
    const topMist = g.createLinearGradient(0, 0, 0, 44);
    topMist.addColorStop(0, "#100d0b");
    topMist.addColorStop(1, "rgba(16, 13, 11, 0)");
    g.fillStyle = topMist;
    g.fillRect(0, 0, w, 44);

    // Rising embers & impact rings above the keyboard.
    renderEffects(g, dt);

    // Classic crimson grand-piano felt strip above the keys.
    g.fillStyle = "#6e1f21";
    g.fillRect(0, fallH - 3, w, 4);
    g.fillStyle = "rgba(255, 232, 200, 0.25)";
    g.fillRect(0, fallH - 3, w, 1);

    // White piano keys with 3D ivory shading & glowing depression state.
    for (let k = low; k <= high; k++) {
      if (H.isBlackKey(k)) continue;
      const x = keyX.get(k);
      const hitCol = activeKeys.get(k);
      const kw = whiteW - 1;
      g.save();
      if (hitCol) {
        g.shadowColor = hitCol;
        g.shadowBlur = 18;
        const kg = g.createLinearGradient(0, fallH, 0, fallH + keyH);
        kg.addColorStop(0, "#fff4e6");
        kg.addColorStop(0.28, hitCol);
        kg.addColorStop(1, hitCol);
        g.fillStyle = kg;
      } else {
        const kg = g.createLinearGradient(0, fallH, 0, fallH + keyH);
        kg.addColorStop(0, "#efe8da");
        kg.addColorStop(0.08, "#fdfbf6");
        kg.addColorStop(0.88, "#f5efe3");
        kg.addColorStop(1, "#dfd6c5");
        g.fillStyle = kg;
      }
      g.beginPath();
      g.roundRect(x, fallH, kw, keyH, [0, 0, 4, 4]);
      g.fill();
      g.shadowBlur = 0;
      g.strokeStyle = hitCol ? "rgba(255, 255, 255, 0.55)" : "rgba(43, 36, 29, 0.45)";
      g.lineWidth = 1;
      g.stroke();
      if (k % 12 === 0) {
        g.fillStyle = hitCol ? "#fff" : "#6e665b";
        g.font = "600 10px ui-monospace, monospace";
        g.textAlign = "center";
        g.fillText(H.keyLabel(k), x + whiteW / 2, fallH + keyH - 9);
      }
      g.restore();
    }

    // Black piano keys with glossy bevel & luminous glow when struck.
    const blackH = Math.round(keyH * 0.62);
    for (let k = low; k <= high; k++) {
      if (!H.isBlackKey(k)) continue;
      const x = keyX.get(k);
      const bw = keyW.get(k);
      const hitCol = activeKeys.get(k);
      g.save();
      g.shadowColor = hitCol ? hitCol : "rgba(0, 0, 0, 0.55)";
      g.shadowBlur = hitCol ? 18 : 6;
      g.shadowOffsetY = hitCol ? 0 : 3;
      const bkg = g.createLinearGradient(0, fallH, 0, fallH + blackH);
      if (hitCol) {
        bkg.addColorStop(0, hitCol);
        bkg.addColorStop(0.75, hitCol);
        bkg.addColorStop(1, "#fff2dc");
      } else {
        bkg.addColorStop(0, "#2f2923");
        bkg.addColorStop(0.82, "#14110e");
        bkg.addColorStop(1, "#2a241e");
      }
      g.fillStyle = bkg;
      g.beginPath();
      g.roundRect(x, fallH, bw, blackH, [0, 0, 3, 3]);
      g.fill();
      g.shadowBlur = 0;
      g.shadowOffsetY = 0;
      g.strokeStyle = hitCol ? "#fff" : "rgba(255, 255, 255, 0.1)";
      g.lineWidth = 1;
      g.stroke();
      g.restore();
    }
  }

  function renderEffects(g, dt) {
    g.save();
    g.globalCompositeOperation = "lighter";
    // Expanding luminous shockwave rings.
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.life -= dt * 3.1;
      if (r.life <= 0) {
        rings.splice(i, 1);
        continue;
      }
      const prog = 1 - r.life;
      const rx = r.rx + (r.maxRx - r.rx) * prog;
      const ry = rx * r.ratio;
      g.globalAlpha = r.life * 0.75;
      g.strokeStyle = r.color;
      g.lineWidth = 2.5 * r.life + 0.5;
      g.beginPath();
      g.ellipse(r.x, r.y, rx, ry, 0, 0, Math.PI * 2);
      g.stroke();
    }
    // Additive glowing sparks & rising piano embers.
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += s.gravity * dt;
      s.vx *= 0.985;
      s.life -= dt * 1.9;
      if (s.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      g.globalAlpha = Math.max(0, Math.min(1, s.life));
      g.shadowColor = s.color;
      g.shadowBlur = 8;
      g.fillStyle = s.life > 0.65 ? "#fff6e8" : s.color;
      g.beginPath();
      g.arc(s.x, s.y, s.size * Math.min(1, s.life) + 0.6, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  let prevTs = 0;
  function frame(ts) {
    if (st.mode !== "highway") {
      rafId = 0;
      return;
    }
    const dt = prevTs ? Math.min(0.05, (ts - prevTs) / 1000) : 0.016;
    prevTs = ts;
    rebuildIfNeeded();
    const { w, h, dpr } = sizeCanvas();
    const g = canvas.getContext("2d");
    g.save();
    g.scale(dpr, dpr);
    const now = currentSec();
    if (style === "waterfall") renderWaterfall(g, w, h, now, dt);
    else renderHighway(g, w, h, now, dt);
    if (st.playing?.leadIn) {
      renderCountdown(g, w, h, st.playing.leadIn);
      const startBar = currentBarIndex(st.playing.leadIn.to);
      if (startBar >= 0) scrollSheetToBar(startBar, { instant: true });
    } else if (st.highwayStrip && st.playing && !playhead.hidden) {
      // Silky 60 FPS horizontal glide in 1-line strip mode, keeping ~74% look-ahead ahead.
      const hTarget = Math.max(0, playhead.offsetLeft - sheet.clientWidth * 0.26);
      const diff = hTarget - sheet.scrollLeft;
      if (Math.abs(diff) > sheet.clientWidth * 0.65) sheet.scrollLeft = hTarget;
      else if (Math.abs(diff) > 0.5) sheet.scrollLeft += diff * Math.min(1, dt * 8);
    }
    g.restore();

    const barText = currentBarLabel(Math.max(0, now));
    const timeText = `${Math.max(0, now).toFixed(1)}s / ${data.duration.toFixed(1)}s`;
    metaEl.textContent = barText ? `${barText} · ${timeText}` : timeText;
    rafId = requestAnimationFrame(frame);
  }

  function startLoop() {
    if (rafId) return;
    prevTs = 0;
    rafId = requestAnimationFrame(frame);
  }

  function stopLoop() {
    if (!rafId) return;
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  /** Syncs visibility, auto-zoom and playback loop when the studio redraws or changes mode. */
  function sync() {
    const on = st.mode === "highway" && Boolean(st.score);
    host.hidden = !on;
    root.classList.toggle("studio-highway-open", on);
    if (on) {
      if (!wasOpen) {
        wasOpen = true;
        savedZoom = st.zoom;
        autoZoomKey = "";
      }
      sheet.hidden = false;
      rollHost.hidden = true;
      lastScrolledBar = -1;
      rebuildIfNeeded();
      startLoop();
      // Wait one layout frame so the 50/50 split heights settle before auto-zooming and centring bar 1.
      requestAnimationFrame(() => {
        if (st.mode !== "highway") return;
        autoZoomSheet();
        const bar = currentBarIndex(Math.max(0, currentSec()));
        if (bar >= 0) scrollSheetToBar(bar, { force: true, instant: true });
      });
    } else {
      stopLoop();
      if (wasOpen) {
        wasOpen = false;
        autoZoomKey = "";
        const wasStrip = Boolean(st.highwayStrip);
        st.highwayStrip = false;
        root.classList.remove("studio-highway-strip");
        const needsZoomRestore = savedZoom != null && Math.abs(st.zoom - savedZoom) >= 0.01;
        if (needsZoomRestore) st.zoom = savedZoom;
        savedZoom = null;
        if (needsZoomRestore || wasStrip) requestAnimationFrame(() => ctx.call.draw?.());
      }
    }
  }

  // ---- Toolbar, scrub & play-along keyboard listeners -----------------------------

  for (const btn of host.querySelectorAll("[data-hw-style]")) {
    btn.addEventListener("click", () => {
      style = btn.dataset.hwStyle === "waterfall" ? "waterfall" : "highway";
      for (const other of host.querySelectorAll("[data-hw-style]")) {
        other.setAttribute("aria-pressed", String(other.dataset.hwStyle === style));
      }
    });
  }

  staffSelect.addEventListener("change", () => {
    staffFilter = staffSelect.value === "all" ? null : Number(staffSelect.value);
    rebuildIfNeeded();
  });

  horizonSelect.addEventListener("change", () => {
    horizonSec = Number(horizonSelect.value) || 2.4;
  });

  // Wheel scrubbing when paused (also keeps the engraved score strip above in sync).
  canvas.addEventListener(
    "wheel",
    (event) => {
      if (st.mode !== "highway" || st.playing) return;
      event.preventDefault();
      const delta = (event.deltaY > 0 ? 0.35 : -0.35);
      scrubSec = Math.max(0, Math.min(data.duration, scrubSec + delta));
      const bar = currentBarIndex(scrubSec);
      if (bar >= 0) scrollSheetToBar(bar);
    },
    { passive: false },
  );

  // Interactive 1–5 / A–G play-along keys on the Guitar Hero highway.
  const onKeyDown = (event) => {
    if (st.mode !== "highway" || style !== "highway") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.closest("input, textarea, select")) return;
    const lane = KEY_TO_LANE[event.key.toLowerCase()];
    if (lane == null || event.repeat) return;
    event.preventDefault();
    pressedLanes.add(lane);
    laneFlash[lane] = 1;
    const now = currentSec();
    const res = H.judgeHit(data.events, lane, now, hitIds);
    attempts++;
    if (res.grade === "miss") {
      combo = 0;
      verdict = { text: tr("Miss"), color: "#d9534f", ttl: 0.45 };
    } else {
      hits++;
      combo++;
      const col = H.LANE_COLORS[lane];
      const rect = canvas.getBoundingClientRect();
      const sp = H.projectPoint(0, lane, 5, rect.width, rect.height, horizonSec);
      spawnSparks(sp.x, sp.y, col.fill, res.grade === "perfect" ? 16 : 10, false);
      spawnRing(sp.x, sp.y, col.fill, sp.laneWidth * (res.grade === "perfect" ? 0.62 : 0.48), 0.44);
      verdict = {
        text: res.grade === "perfect" ? tr("Perfect!") : tr("Good"),
        color: res.grade === "perfect" ? "#28b85c" : "#e6b830",
        ttl: 0.5,
      };
    }
    const pct = Math.round((hits / Math.max(1, attempts)) * 100);
    comboEl.hidden = false;
    comboEl.textContent = tr("{combo}× · {pct} %", { combo, pct });
  };

  const onKeyUp = (event) => {
    const lane = KEY_TO_LANE[event.key.toLowerCase()];
    if (lane != null) pressedLanes.delete(lane);
  };

  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("keyup", onKeyUp);
  ctx.ends.push(() => {
    stopLoop();
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("keyup", onKeyUp);
  });

  return { drawHighway: sync };
}
