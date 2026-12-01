// What every engine's page does, the same way: load the engine, fetch the
// piece, engrave it once into #out (timed), then on the runner's call engrave
// it again `reps` times (warm: the engine already loaded and compiled).
//
// Times are performance.now(), milliseconds since the page's navigation
// began: `loadedAt` when the engine is ready, `paintedAt` when the first
// engraving has reached the screen (the frame after it was put in the page).
export async function bench({ load, input, render }) {
  const params = new URLSearchParams(location.search);
  const piece = params.get("piece");
  const width = Number(params.get("width") ?? 1000);
  const staffSpace = Number(params.get("space") ?? 8);
  const out = document.getElementById("out");
  out.style.width = `${width}px`;
  try {
    const engine = await load();
    const loadedAt = performance.now();
    const text = await (await fetch(`../corpus/${piece}.${input}`)).text();
    const fetchedAt = performance.now();
    const t0 = performance.now();
    await render(engine, text, out, { width, staffSpace });
    const firstEngraveMs = performance.now() - t0;
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
    const paintedAt = performance.now();
    window.benchWarm = async (reps) => {
      const times = [];
      for (let i = 0; i < reps; i++) {
        const t = performance.now();
        await render(engine, text, out, { width, staffSpace });
        times.push(performance.now() - t);
      }
      return times;
    };
    window.benchExtraBytes = () => engine.extraBytes?.() ?? 0;
    window.__first = { loadedAt, fetchedAt, firstEngraveMs, paintedAt, height: out.scrollHeight, warnings: engine.warnings ?? [] };
  } catch (e) {
    window.__first = { error: String(e?.stack ?? e) };
  }
}
