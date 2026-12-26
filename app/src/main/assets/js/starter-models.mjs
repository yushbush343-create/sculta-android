import * as T from '../vendor/three/build/three.module.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { ready } from './library.mjs';

// Ready-made CC0 models packed by scripts/pack-starter-models.py. The scene's own loader refuses separate picture files, so bundled ones get this loader.
const folder = new URL('../models/', import.meta.url);
async function get(file) {
  const response = await fetch(new URL(file, folder));
  if (!response.ok) throw Error('Could not read the ready-made models.');
  return response;
}

/** Puts a new mesh beside what is already there, on the same floor. */
export function placeBeside(v, mesh) {
  const root = v.modelRoot, scenery = new T.Box3().setFromObject(root), own = new T.Box3().setFromObject(mesh), width = own.max.x - own.min.x;
  if (!scenery.isEmpty()) mesh.position.set(scenery.max.x + width * .6, scenery.min.y, (scenery.min.z + scenery.max.z) / 2);
  root.updateWorldMatrix(true, false); root.worldToLocal(mesh.position);
}

let mcp = null;
/** sculta_starter_models and sculta_add_starter_model. */
export const runStarterModelTool = (name, args) => { if (!mcp) throw Error('The ready-made models are not ready.'); return mcp(name, args); };

export function bindStarterModels(view, busy, checkpoint, refresh) {
  const el = id => document.getElementById('starter-' + id), panel = el('models');
  let models, pending = false;
  const status = text => { el('status').textContent = text; };
  function show() {
    const words = el('search').value.trim().toLowerCase(), category = el('category').value;
    const found = models.filter(m => (!category || m.category === category) && `${m.name} ${m.category}`.toLowerCase().includes(words));
    el('grid').replaceChildren(...found.map(m => {
      const button = document.createElement('button'), image = document.createElement('img');
      image.src = new URL(m.id + '.webp', folder).href; image.alt = ''; image.loading = 'lazy';
      button.type = 'button'; button.title = `Add ${m.name}, ${m.triangles.toLocaleString('en')} triangles`;
      button.append(image, m.name);
      button.onclick = () => add(m);
      return button;
    }));
    status(found.length ? `${found.length} models. Tap one to add it.` : 'No matching models.');
  }
  async function load() { models ??= await (await get('catalogue.json')).json(); }
  async function insert(model, waiting) {
    if (pending) throw Error('Wait for the current operation.');
    pending = true;
    try {
      const v = view(); ready(v);
      const root = v.modelRoot, { scene } = await new GLTFLoader().parseAsync(await (await get(model.id + '.glb')).arrayBuffer(), folder.href);
      if (waiting() || root !== view()?.modelRoot) throw Error('Scene changed. Try again.');
      ready(v);
      let mesh; scene.traverse(o => { mesh ??= o.isMesh ? o : undefined; });
      mesh.removeFromParent();
      mesh.name = model.name.replace(/[^a-zA-Z0-9]/g, '_') + '_' + mesh.uuid.slice(0, 8);
      mesh.userData.scultaAsset = { name: model.name, kind: 'mesh', category: model.category, credit: 'Kay Lousberg (KayKit), CC0 1.0' };
      placeBeside(v, mesh);
      v.insertLibraryMesh(mesh); v.fit();
      refresh(); checkpoint();
      return mesh;
    } finally { pending = false; }
  }
  async function add(model) {
    if (busy()) return status('Wait for the current operation.');
    try { await insert(model, busy); status(model.name + ' added. Undo removes it.'); }
    catch (error) { status(error?.message || 'Could not add the model.'); }
  }
  mcp = async (name, args) => {
    await load();
    if (name === 'sculta_starter_models') {
      const words = (args.text ?? '').trim().toLowerCase();
      return { models: models.filter(m => (!args.category || m.category === args.category) && `${m.name} ${m.category}`.toLowerCase().includes(words)).map(({ id, name, category, triangles }) => ({ id, name, category, triangles })), categories: [...new Set(models.map(m => m.category))] };
    }
    const model = models.find(m => m.id === args.id);
    if (!model) throw Error(`No ready-made model called ${args.id}. Use sculta_starter_models to list them.`);
    const mesh = await insert(model, () => false);
    return { success: true, name: mesh.name, uuid: mesh.uuid, position: mesh.position.toArray() };
  };
  panel.addEventListener('toggle', async () => {
    if (!panel.open || el('category').options.length > 1) return;
    try {
      await load();
      el('category').append(...Array.from(new Set(models.map(m => m.category)), c => new Option(c, c)));
      show();
    } catch (error) { status(error.message); }
  });
  el('search').oninput = el('category').onchange = () => models && show();
}
