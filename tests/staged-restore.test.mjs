import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import { ScultaViewport } from '../app/src/main/assets/js/viewport.mjs';

function fixture() {
  const loads = [];
  const view = Object.assign(Object.create(ScultaViewport.prototype), {
    modelRoot: new THREE.Group(),
    loader: {parse(_bytes, _url, resolve) { loads.push(resolve); }},
    clearModel() { assert.fail('Live state was cleared before validation'); }
  });
  const scene = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry());
  scene.add(mesh);
  const start = animation => view.setModel(new Uint8Array(), {project:true, animation});
  return {view, loads, start, scene, mesh};
}

test('a late load cannot replace the active scene after another import starts', async () => {
  const {view, loads, start, scene, mesh} = fixture();
  const original = view.modelRoot;
  let disposed = false;
  mesh.geometry.addEventListener('dispose', () => {disposed = true;});
  const first = start();
  const second = start();
  loads[0]({scene, animations:[]});
  await assert.rejects(first, /cancelled/);
  assert.ok(disposed);
  loads[1]({scene:new THREE.Group(), animations:[]});
  await assert.rejects(second, /no mesh/);
  assert.equal(view.modelRoot, original);
});

test('reject missing and ambiguous animation targets before clearing live state', async () => {
  for (const duplicate of [false,true]) {
    const {start, loads, scene, mesh} = fixture();
    if (duplicate) scene.userData.scultaAnimationId = mesh.userData.scultaAnimationId = 'target';
    const load = start({animationTracks:[{objectId:'target', keyframes:[]}]});
    loads[0]({scene, animations:[]});
    await assert.rejects(load, duplicate ? /Duplicate animation target/ : /Missing animation target/);
  }
});
