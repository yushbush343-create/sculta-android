// Bridge between the VFX modules and the app: panel, viewport playback, project save and MCP tools.
import * as THREE from '../vendor/three/build/three.module.js';
import { mountVfxEditor } from './vfx-editor.mjs';
import { NODE_TYPES, validateGraph } from './vfx-graph.mjs';
import { GRAPH_EXAMPLES } from './vfx-graph-examples.mjs';
import { VFX_PRESETS, getPreset } from './vfx-presets.mjs';
import { exportRoblox } from './vfx-roblox.mjs';
import { createRuntime, effectBounds } from './vfx-runtime.mjs';
import { createVfxLibrary } from './vfx-library.mjs';
import { mountLibrary } from './vfx-library-panel.mjs';
import { createVfxStore } from './vfx-store.mjs';
import { applyProfile, createPacer, readQuality, writeQuality } from './vfx-quality.mjs';
import { mountQuality, mountTransport } from './vfx-transport.mjs';

const store = createVfxStore();
// Reframe when the parts of the effect change, not on every value edit. A replaced effect keeps its id.
const frameKey = a => [...a.emitters, ...a.volumes].map(x => x.id).join(' ');
export const vfxAsset = () => store.asset;
export const loadVfx = input => store.load(input);
export const runVfxMcpTool = (name, args) => store.run(name, args);

export function bindVfxPanel(getViewport, onChanged, save) {
  const panel = document.getElementById('vfx');
  if (!panel) return null;
  const el = id => document.getElementById(`vfx-${id}`);
  const status = text => { el('status').textContent = text; };
<<<<<<< ours
  let runtime = null, preview = null, editor = null, raf = 0, transport = null, scaled = null;
  let choice = readQuality(localStorage);
  const pacer = createPacer(document, { start: choice.profile, auto: choice.auto, onProfile: () => start(true) });
=======
  let runtime = null, preview = null, editor = null, library = null, raf = 0, last = 0, playing = true;
>>>>>>> theirs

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
    const old = keep && runtime ? { time: runtime.player.time, playing: runtime.player.playing } : null;
    stop();
    const view = getViewport(), asset = preview ?? store.asset;
    if (!panel.open || !asset) return;
    if (!view) { status('Open the 3D viewport to preview.'); return; }
    try {
      runtime = createRuntime({ THREE, scene: view.scene, camera: view.camera, renderer: view.renderer, asset, quality: pacer.profile, model: view });
      if (old) {
        const p = runtime.player;
        p.seek(p.loop ? old.time % p.duration : Math.min(old.time, p.duration));
        if (!old.playing) p.pause();
      }
      scale(view, applyProfile(asset, pacer.profile).settings.renderScale);
      frameEffect(view, asset);
      status('');
    } catch (error) { status(error.message); return; }
    const tick = now => {
      raf = requestAnimationFrame(tick);
      if (view.disposed || getViewport() !== view) { start(); return; }
      try {
        const dt = pacer.begin(now);
        if (pacer.paused) return;
        transport.refresh();
        runtime.frame(dt);
        quality.show(pacer.profile);
        pacer.end();
      } catch (error) { status(error.message); stop(); }
    };
    raf = requestAnimationFrame(tick);
  }
  store.onChange(source => {
    preview = null;
    if (source === 'load') { saved = null; framed = store.asset && frameKey(store.asset); } // a project brings its own camera
    if (source !== 'load') onChanged();
    if (source !== 'editor') editor?.refresh();
<<<<<<< ours
    start(source === 'editor' || source === 'timeline');
  });
  panel.addEventListener('toggle', () => {
    if (!panel.open) { stop(); unframe(); return; }
    transport ??= mountTransport(el('transport'), { getPlayer: () => runtime?.player ?? null, getAsset: () => preview ?? store.asset,
      setAsset: asset => store.set(asset, 'timeline'), getModel: getViewport });
=======
    library?.refresh();
    start();
  });
  panel.addEventListener('toggle', () => {
    if (!panel.open) { stop(); unframe(); return; }
    library ??= mountLibrary(el('library-root'), {
      library: createVfxLibrary({ storage: localStorage }), getAsset: () => store.asset, setAsset: asset => store.set(asset, 'library'), save
    });
>>>>>>> theirs
    editor ??= mountVfxEditor(el('root'), {
      getAsset: () => store.asset,
      setAsset: asset => store.set(asset, 'editor'),
      NODE_TYPES, validate: validateGraph,
<<<<<<< ours
      onPreview: asset => { preview = asset; start(); },
      listPresets: () => [...VFX_PRESETS, ...GRAPH_EXAMPLES].map(p => ({ id: p.id, name: p.name })),
      getPreset: id => structuredClone(GRAPH_EXAMPLES.find(p => p.id === id)) ?? getPreset(id),
      inspect(id) {
        const e = runtime?.sim.emitters.find(x => x.def.id === id);
        return e?.plan && e.pool.count ? e.plan.inspect(e.pool, 0, 1 / 60, runtime.sim.time) : null;
      }
=======
      onPreview: asset => { preview = asset; start(true); },
      listPresets: () => VFX_PRESETS.map(p => ({ id: p.id, name: p.name })),
      getPreset
>>>>>>> theirs
    });
    start();
  });
  const quality = mountQuality(el('quality'), { value: choice, onChange(next) {
    choice = writeQuality(localStorage, next);
    pacer.auto = choice.auto;
    pacer.set(choice.profile);
    start(true);
  } });
  el('roblox').onclick = () => {
    if (!store.asset) { status('Add an effect first.'); return; }
    try {
      const { script, report } = exportRoblox(store.asset);
      save(`${store.asset.id}.lua`, 'text/plain', script);
      status(`Luau saved. Not checked in Studio. ${report.counts.lost} features lost, ${report.counts.approximate} approximate.`);
    } catch (error) { status(error.message); }
  };
<<<<<<< ours
  return { dispose() { stop(); pacer.dispose(); transport?.dispose(); quality.dispose(); editor?.dispose(); } };
=======
  return { dispose() { stop(); editor?.dispose(); library?.dispose(); } };
>>>>>>> theirs
}
