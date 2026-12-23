// Bridge between the VFX modules and the app: panel, viewport playback, project save and MCP tools.
import * as THREE from '../vendor/three/build/three.module.js';
import { mountVfxEditor } from './vfx-editor.mjs';
import { NODE_TYPES, validateGraph } from './vfx-graph.mjs';
import { GRAPH_EXAMPLES } from './vfx-graph-examples.mjs';
import { VFX_PRESETS, getPreset } from './vfx-presets.mjs';
import { packVfx, unpackVfxPackage } from './vfx-roblox.mjs';
import { createRuntime, effectBounds } from './vfx-runtime.mjs';
import { createVfxLibrary } from './vfx-library.mjs';
import { mountLibrary } from './vfx-library-panel.mjs';
import { renderVfxThumbnail } from './vfx-library-thumbnail.mjs';
import { createVfxStore } from './vfx-store.mjs';
import { applyProfile, createPacer, readQuality, writeQuality } from './vfx-quality.mjs';
import { mountQuality, mountTransport } from './vfx-transport.mjs';

const store = createVfxStore();
// Reframe when the parts of the effect change, not on every value edit. A replaced effect keeps its id.
const frameKey = a => [...a.emitters, ...a.volumes].map(x => x.id).join(' ');
export const vfxAsset = () => store.asset;
export const vfxSheets = () => store.sheetRecords();
export const loadVfx = (input, sheets) => { store.load(input); return store.loadSheets(sheets); };
export const runVfxMcpTool = (name, args) => store.run(name, args);

export function bindVfxPanel(getViewport, onChanged, save) {
  const panel = document.getElementById('vfx');
  if (!panel) return null;
  const el = id => document.getElementById(`vfx-${id}`);
  const status = text => { el('status').textContent = text; };
  let runtime = null, preview = null, editor = null, library = null, raf = 0, transport = null, scaled = null, baking = null;
  let choice = readQuality(localStorage);
  const pacer = createPacer(document, { start: choice.profile, auto: choice.auto, frameCap: choice.frameCap, onProfile: () => start(true) });

  // Point the camera at a newly chosen effect, and give the user's view back when the panel closes.
  let framed = null, saved = null;
  function frameEffect(view, asset) {
    const key = frameKey(asset);
    if (framed === key) return;
    framed = key;
    const { camera, controls } = view, { center, radius } = effectBounds(asset, view.scene);
    saved ??= { view, position: camera.position.clone(), target: controls.target.clone(), maxDistance: controls.maxDistance, far: camera.far };
    const distance = radius / Math.sin(camera.fov * Math.PI / 360) / Math.min(1, camera.aspect) * .9;
    const direction = camera.position.clone().sub(controls.target).normalize();
    controls.target.set(...center);
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    controls.maxDistance = Math.max(controls.maxDistance, distance * 4);
    camera.far = Math.max(camera.far, distance * 20);
    camera.updateProjectionMatrix();
    controls.update();
  }
  function unframe() {
    if (saved && getViewport() === saved.view) {
      const { camera, controls } = saved.view;
      camera.position.copy(saved.position); controls.target.copy(saved.target);
      controls.maxDistance = saved.maxDistance; camera.far = saved.far;
      camera.updateProjectionMatrix(); controls.update();
    }
    saved = framed = null;
  }

  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    pacer.resetClock();
    runtime?.dispose();
    runtime = null;
    scaled?.();
    scaled = null;
  }
  // The viewport's own performance mode manages the pixel ratio itself, so leave it alone there.
  function scale(view, factor) {
    if (view.performanceProfile || factor === 1) return;
    const { renderer } = view, before = renderer.getPixelRatio();
    renderer.setPixelRatio(before * factor);
    scaled = () => { if (!view.disposed) renderer.setPixelRatio(before); };
  }
  // keep: carry the play position over, for an edit or a quality change.
  function start(keep = false) {
    const view = getViewport(), asset = preview ?? store.asset;
    // A different effect starts from the beginning, or a one-shot would open already finished.
    const old = keep && runtime && asset && frameKey(asset) === frameKey(runtime.asset) ? { time: runtime.player.time, playing: runtime.player.playing } : null;
    stop();
    if (!panel.open || !asset) return;
    if (!view) { status('Open the 3D viewport to preview.'); return; }
    try {
      runtime = createRuntime({ THREE, scene: view.scene, camera: view.camera, renderer: view.renderer, asset, quality: pacer.profile, backend:choice.backend, model: view, sheets: store.sheets });
      if (old) {
        const p = runtime.player;
        p.seek(p.loop ? old.time % p.duration : Math.min(old.time, p.duration));
        if (!old.playing) p.pause();
      }
      scale(view, applyProfile(asset, pacer.profile).settings.renderScale);
      frameEffect(view, asset);
      status('');
    } catch (error) { status(error.message); return; }
    let lastDiagnostic = -Infinity;
    const tick = now => {
      raf = requestAnimationFrame(tick);
      if (view.disposed || getViewport() !== view) { start(); return; }
      try {
        if (!pacer.shouldFrame(now)) return;
        const dt = pacer.begin(now);
        if (pacer.paused) return;
        transport.refresh();
        runtime.frame(dt);
        pacer.end();
        if (now - lastDiagnostic >= 750) {
          lastDiagnostic = now;
          const info = runtime.stats(), d = pacer.diagnostics();
          const kind = (info.kind ?? 'cpu').toUpperCase();
          const fmt = q => q.samples ? `${q.median.toFixed(1)}/${q.p95.toFixed(1)} ms` : 'collecting';
          quality.show(pacer.profile, `Particle simulation: ${kind}. ${info.reason ?? 'No WebGL2 backend available.'} VFX JS work p50/p95 ${fmt(d.work)}; display RAF gap ${fmt(d.display)}; preview update gap ${fmt(d.preview)}.`);
        }
      } catch (error) { status(error.message); stop(); }
    };
    raf = requestAnimationFrame(tick);
  }
  store.onChange(source => {
    preview = null;
    if (source === 'load') { saved = null; framed = store.asset && frameKey(store.asset); } // a project brings its own camera
    if (source !== 'load') onChanged();
    if (source !== 'editor') editor?.refresh();
    library?.refresh();
    start(source === 'editor' || source === 'timeline');
  });
  panel.addEventListener('toggle', () => {
    if (!panel.open) { stop(); unframe(); return; }
    library ??= mountLibrary(el('library-root'), {
      library: createVfxLibrary({ storage: localStorage }), getAsset: () => store.asset, setAsset: asset => store.set(asset, 'library'), save,
      getSheetRecords: () => store.sheetRecords(), setSheetRecords: records => store.mergeSheets(records),
      renderThumbnail: (asset, records, { signal }) => renderVfxThumbnail({ THREE, asset, records, signal })
    });
    transport ??= mountTransport(el('transport'), { getPlayer: () => runtime?.player ?? null, getAsset: () => preview ?? store.asset,
      setAsset: asset => store.set(asset, 'timeline'), getModel: getViewport });
    editor ??= mountVfxEditor(el('root'), {
      getAsset: () => store.asset,
      setAsset: asset => store.set(asset, 'editor'),
      NODE_TYPES, validate: validateGraph,
      onPreview: asset => { preview = asset; start(true); },
      listPresets: () => [...VFX_PRESETS, ...GRAPH_EXAMPLES].map(p => ({ id: p.id, name: p.name })),
      getPreset: id => structuredClone(GRAPH_EXAMPLES.find(p => p.id === id)) ?? getPreset(id),
      getSheets: () => store.sheets, addSheet: (sheet, record) => store.addSheet(sheet, record),
      inspect(id) {
        const e = runtime?.sim.emitters.find(x => x.def.id === id);
        return e?.plan && e.pool.count ? e.plan.inspect(e.pool, 0, 1 / 60, runtime.sim.time) : null;
      }
    });
    start();
  });
  const quality = mountQuality(el('quality'), { value: choice, onChange(next) {
    choice = writeQuality(localStorage, next);
    pacer.auto = choice.auto;
    pacer.frameCap = choice.frameCap;
    pacer.set(choice.profile);
    start(true);
  } });
  // A second press cancels. The preview keeps running; baking draws on its own renderer.
  el('roblox').onclick = async () => {
    if (baking) { baking.abort(); return; }
    if (!store.asset) { status('Add an effect first.'); return; }
    const { id } = store.asset;
    baking = new AbortController();
    el('roblox').textContent = 'Cancel export';
    status('Baking images for Roblox…');
    try {
      const { bakeRobloxPackage } = await import('./vfx-bake.mjs');
      const { bytes, report } = await bakeRobloxPackage({ THREE, asset: store.asset, like: getViewport()?.renderer, signal: baking.signal, sheets: store.sheets, sheetRecords: store.sheetRecords() });
      save(`${id}.zip`, 'application/zip', bytes);
      status(`Roblox package saved. Not checked in Studio. ${report.counts.lost} features lost, ${report.counts.approximate} approximate.`);
    } catch (error) { status(baking.signal.aborted ? 'Export cancelled.' : error.message); }
    finally { baking = null; el('roblox').textContent = 'Export for Roblox'; }
  };
  el('save').onclick = () => {
    if (!store.asset) { status('Add an effect first.'); return; }
    try { save(`${store.asset.id}.sculta-vfx`, 'application/octet-stream', packVfx(store.asset, store.sheetRecords())); } catch (error) { status(error.message); }
  };
  el('open').onchange = async () => {
    const [file] = el('open').files;
    el('open').value = '';
    if (!file) return;
    try {
      if (file.size > 25 * 1024 * 1024) throw new RangeError('That effect file is too large.');
      const { asset, sheetRecords } = unpackVfxPackage(new Uint8Array(await file.arrayBuffer()));
      await store.mergeSheets(sheetRecords);
      store.set(asset, 'import');
    } catch (error) { status(error.message); }
  };
  return { dispose() { stop(); baking?.abort(); pacer.dispose(); transport?.dispose(); quality.dispose(); editor?.dispose(); library?.dispose(); } };
}
