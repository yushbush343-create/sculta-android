import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import { ScultaViewport } from '../app/src/main/assets/js/viewport.mjs';

function validGlb() {
  const binary=new Float32Array([0,0,0,1,0,0,0,1,0]);
  const doc={asset:{version:'2.0'},buffers:[{byteLength:binary.byteLength}],
    bufferViews:[{buffer:0,byteLength:binary.byteLength}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};
  const json=new TextEncoder().encode(JSON.stringify(doc)), size=(json.length+3)&~3;
  const bytes=new Uint8Array(28+size+binary.byteLength),v=new DataView(bytes.buffer);
  [0x46546c67,2,bytes.length,size,0x4e4f534a].forEach((x,i)=>v.setUint32(i*4,x,true));
  bytes.fill(32,20,20+size);bytes.set(json,20);
  v.setUint32(20+size,binary.byteLength,true);v.setUint32(24+size,0x004e4942,true);
  bytes.set(new Uint8Array(binary.buffer),28+size);
  return bytes;
}
async function waitLoader(loads,index) {
  for(let i=0;i<100&&!loads[index];i++) await new Promise(r=>setTimeout(r,1));
  assert.equal(typeof loads[index],'function','valid preflight must reach the candidate loader');
}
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
  const start = animation => view.setModel(validGlb(), {project:true, animation});
  return {view, loads, start, scene, mesh};
}

test('a late load cannot replace the active scene after another import starts', async () => {
  const {view, loads, start, scene, mesh} = fixture();
  const original = view.modelRoot;
  let disposed = false;
  mesh.geometry.addEventListener('dispose', () => {disposed = true;});
  const first = start();
  await waitLoader(loads,0);
  const firstRejected=assert.rejects(first,/cancelled/);
  const second = start();
  await waitLoader(loads,1);
  loads[0]({scene, animations:[]});
  await firstRejected;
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
    await waitLoader(loads,0);
    loads[0]({scene, animations:[]});
    await assert.rejects(load, duplicate ? /Duplicate animation target/ : /Missing animation target/);
  }
});
