// Bridge between the VFX modules and the app: panel, viewport playback, project save and MCP tools.
import * as THREE from '../vendor/three/build/three.module.js';
import { mountVfxEditor } from './vfx-editor.mjs';
import { NODE_TYPES, validateGraph } from './vfx-graph.mjs';
import { VFX_PRESETS, getPreset } from './vfx-presets.mjs';
import { exportRoblox } from './vfx-roblox.mjs';
import { createRuntime } from './vfx-runtime.mjs';
import { createVfxStore } from './vfx-store.mjs';

const store = createVfxStore();
export const vfxAsset = () => store.asset;
export const loadVfx = input => store.load(input);
export const runVfxMcpTool = (name, args) => store.run(name, args);

export function bindVfxPanel(getViewport, onChanged, save) {
  const panel = document.getElementById('vfx');
  if (!panel) return null;
  const el = id => document.getElementById(`vfx-${id}`);
  const status = text => { el('status').textContent = text; };
  let runtime = null, preview = null, editor = null, raf = 0, last = 0, playing = true;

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
    if (source !== 'load') onChanged();
    if (source !== 'editor') editor?.refresh();
    start();
  });
  panel.addEventListener('toggle', () => {
    if (!panel.open) { stop(); return; }
    editor ??= mountVfxEditor(el('root'), {
      getAsset: () => store.asset,
      setAsset: asset => store.set(asset, 'editor'),
      NODE_TYPES, validate: validateGraph,
      onPreview: asset => { preview = asset; start(); },
      listPresets: () => VFX_PRESETS.map(p => ({ id: p.id, name: p.name })),
      getPreset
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
