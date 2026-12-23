// Bridge between the VFX modules and the app: panel, viewport playback, project save and MCP tools.
import * as THREE from '../vendor/three/build/three.module.js';
import { mountVfxEditor } from './vfx-editor.mjs';
import { NODE_TYPES, validateGraph } from './vfx-graph.mjs';
import { GRAPH_EXAMPLES } from './vfx-graph-examples.mjs';
import { VFX_PRESETS, getPreset } from './vfx-presets.mjs';
import { exportRoblox } from './vfx-roblox.mjs';
import { createRuntime, effectBounds } from './vfx-runtime.mjs';
import { createVfxStore } from './vfx-store.mjs';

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
  let runtime = null, preview = null, editor = null, raf = 0, last = 0, playing = true;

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
  }
  function start() {
    stop();
    const view = getViewport(), asset = preview ?? store.asset;
    if (!panel.open || !asset) return;
    if (!view) { status('Open the 3D viewport to preview.'); return; }
    try {
      runtime = createRuntime({ THREE, scene: view.scene, camera: view.camera, renderer: view.renderer, asset, quality: el('quality').value });
      frameEffect(view, asset);
      status('');
    } catch (error) { status(error.message); return; }
    last = performance.now();
    const tick = now => {
      raf = requestAnimationFrame(tick);
      if (view.disposed || getViewport() !== view) { start(); return; }
      try {
        runtime.frame(playing ? (now - last) / 1000 : 0);
      } catch (error) { status(error.message); stop(); }
      last = now;
    };
    raf = requestAnimationFrame(tick);
  }
  store.onChange(source => {
    preview = null;
    if (source === 'load') { saved = null; framed = store.asset && frameKey(store.asset); } // a project brings its own camera
    if (source !== 'load') onChanged();
    if (source !== 'editor') editor?.refresh();
    start();
  });
  panel.addEventListener('toggle', () => {
    if (!panel.open) { stop(); unframe(); return; }
    editor ??= mountVfxEditor(el('root'), {
      getAsset: () => store.asset,
      setAsset: asset => store.set(asset, 'editor'),
      NODE_TYPES, validate: validateGraph,
      onPreview: asset => { preview = asset; start(); },
      listPresets: () => [...VFX_PRESETS, ...GRAPH_EXAMPLES].map(p => ({ id: p.id, name: p.name })),
      getPreset: id => structuredClone(GRAPH_EXAMPLES.find(p => p.id === id)) ?? getPreset(id),
      inspect(id) {
        const e = runtime?.sim.emitters.find(x => x.def.id === id);
        return e?.plan && e.pool.count ? e.plan.inspect(e.pool, 0, 1 / 60, runtime.sim.time) : null;
      }
    });
    start();
  });
  el('play').onclick = () => {
    playing = !playing;
    el('play').textContent = playing ? 'Pause' : 'Play';
  };
  el('restart').onclick = start;
  el('quality').onchange = start;
  el('roblox').onclick = () => {
    if (!store.asset) { status('Add an effect first.'); return; }
    try {
      const { script, report } = exportRoblox(store.asset);
      save(`${store.asset.id}.lua`, 'text/plain', script);
      status(`Luau saved. Not checked in Studio. ${report.counts.lost} features lost, ${report.counts.approximate} approximate.`);
    } catch (error) { status(error.message); }
  };
  return { dispose() { stop(); editor?.dispose(); } };
}
