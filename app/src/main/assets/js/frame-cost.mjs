// Splits the time of one full preview frame by drawing it with one part left out. GPU work is included: each draw is
// finished by reading a pixel back. Every change is undone before the next line of editor code can run.
import * as T from '../vendor/three/build/three.core.js';

const median = (list) => { const s = [...list].sort((a, b) => a - b), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };
const hide = (objects) => () => { const shown = objects.filter((o) => o.visible); for (const o of shown) o.visible = false; return () => { for (const o of shown) o.visible = true; }; };

function parts(view) {
  const plain = [], rigged = [], slots = new Map(), tiny = new Map(), used = [];
  view.modelRoot.traverseVisible((o) => {
    if (!o.isMesh || o.userData?.componentOverlay) return;
    (o.isSkinnedMesh ? rigged : plain).push(o);
    for (const m of [o.material].flat()) for (const [k, t] of Object.entries(m ?? {})) if (t?.isTexture && k !== 'envMap' && !t.isCubeTexture && !t.isDataArrayTexture && !t.isData3DTexture) slots.set(`${m.uuid}/${k}`, [m, k, t]);
  });
  // One pixel in the same color space and UV channel: the shader stays the same and only the sampling cost goes.
  const swap = [...slots.values()].map(([m, k, t]) => {
    const key = `${t.colorSpace}/${t.channel}`;
    if (!tiny.has(key)) { const x = new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); x.colorSpace = t.colorSpace; x.channel = t.channel; x.needsUpdate = true; tiny.set(key, x); }
    return [m, k, t, tiny.get(key)];
  });
  const extras = view.scene.children.filter((o) => o !== view.modelRoot && !o.isLight && !o.isCamera && o.visible), shadows = view.renderer.shadowMap;
  // Hiding a mesh hides what hangs on it, so layers leave out the mesh alone.
  const leaveOut = (list) => () => { const old = list.map((o) => o.layers.mask); for (const o of list) o.layers.mask = 0; return () => list.forEach((o, i) => { o.layers.mask = old[i]; }); };
  if (plain.length) used.push(['geometry', leaveOut(plain)]);
  if (rigged.length) used.push(['rigs', leaveOut(rigged)]);
  if (swap.length) used.push(['maps', () => { for (const [m, k, , x] of swap) m[k] = x; return () => { for (const [m, k, t] of swap) m[k] = t; }; }]);
  if (extras.length || shadows?.enabled) used.push(['effects', () => { const back = hide(extras)(), auto = shadows?.autoUpdate; if (shadows) shadows.autoUpdate = false; return () => { back(); if (shadows) { shadows.autoUpdate = auto; shadows.needsUpdate = true; } }; }]);
  return { used, dispose: () => { for (const x of tiny.values()) x.dispose(); } };
}

/** meanings: ms is what leaving the part out saved; below the noise of repeated frames it is null. Shares overlap, so they need not add up. */
export async function frameCost(view, { rounds = 9, budgetMs = 4000, now = () => performance.now(), pause = () => new Promise((r) => requestAnimationFrame(r)), still = () => true } = {}) {
  const gl = view.renderer.getContext(), pixel = new Uint8Array(4), { used, dispose } = parts(view), times = new Map([['all', []], ...used.map(([k]) => [k, []])]);
  const draw = (without) => {
    const back = without?.();
    try { const start = now(); view.studio.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); return now() - start; } finally { back?.(); }
  };
  try {
    const start = now(), cases = [['all', null], ...used];
    let done = 0;
    for (let i = -1; i < rounds; i++) { // the first round only warms up shaders and uploads
      if (i >= 3 && now() - start > budgetMs) break;
      if (!still()) throw Error('Scene changed during sampling');
      for (let k = 0; k < cases.length; k++) { const [name, without] = cases[(k + Math.max(i, 0)) % cases.length], ms = draw(without); if (i >= 0) times.get(name).push(ms); }
      if (i >= 0) done++;
      await pause();
    }
    const all = times.get('all'), full = median(all), noise = 2 * median(all.map((t) => Math.abs(t - full)));
    const saved = Object.fromEntries(used.map(([k]) => { const ms = full - median(times.get(k)); return [k, ms > noise ? ms : null]; }));
    return { method: 'Measured: full frame minus the same frame without the part, GPU included', rounds: done, frameMs: full, noiseMs: noise, ms: saved, notUsed: ['geometry', 'rigs', 'maps', 'effects'].filter((k) => !(k in saved)), history: 'Not drawn, memory only' };
  } finally { dispose(); }
}
