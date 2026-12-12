import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import { ScultaViewport } from '../app/src/main/assets/js/viewport.mjs';

function fixture() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(
    [-1,-1,0, 1,-1,0, 0,1,0, 2,2,0], 3));
  geometry.setIndex([0,1,2, 2,1,3]);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry);
  const view = Object.assign(Object.create(ScultaViewport.prototype), {
    selectedObject: mesh, canvas: {}, topologyByObject: new Map(),
    sculptSettings: { mode:'paint', strength:1, radius:0.1, brush:'draw', symmetry:[], falloff:'smooth' },
    sculptUndoHistory: [], sculptRedoHistory: [],
    sculptCursor: new THREE.Object3D(), describeEditState() {}, onEditChange() {}
  });
  function dab(mode, x=0, y=0, pressure=0.5) {
    view.updateSculptSettings({mode});
    const point = new THREE.Vector3(x,y,0), normal = new THREE.Vector3(0,0,1);
    view.sculptHitFromEvent = () => ({mesh, hit:{face:{a:0,b:1,c:2},point}, localPoint:point,
      localNormal:normal, worldNormal:normal});
    view.beginSculptPointer({pointerId:1,pointerType:'touch',pressure});
    return view.finishSculptPointer();
  }
  return {mesh,view,dab};
}

test('touch between vertices paints only the hit triangle and protects its corners', () => {
  const {mesh,dab} = fixture();
  assert.ok(dab('paint'));
  assert.deepEqual([...mesh.userData.scultaMask], [1,1,1,0]);
  assert.ok(mesh.children[0].visible);
  assert.equal(dab('sculpt',0,1),false);
  assert.ok(dab('erase'));
  assert.equal(mesh.children[0].visible,false);
  assert.ok(dab('sculpt',0,1));
});

test('finger contact with low reported pressure still applies selected mask strength', () => {
  const {mesh,dab} = fixture();
  dab('paint',0,1,0.001);
  assert.equal(mesh.userData.scultaMask[2],1);
});

test('undo follows stroke order and a new mask stroke invalidates sculpt redo', () => {
  const {view,mesh,dab} = fixture();
  dab('paint',0,1,1);
  dab('sculpt',-1,-1);
  assert.ok(mesh.geometry.attributes.position.getZ(0)>0);
  view.undoSculptStroke();
  assert.equal(mesh.geometry.attributes.position.getZ(0),0);
  assert.equal(mesh.userData.scultaMask[2],1);
  dab('erase',0,1);
  assert.equal(view.redoSculptStroke(),false);
});

test('preview is excluded from metadata and follows replaced position buffers', () => {
  const {view,mesh,dab} = fixture();
  dab('paint',0,1);
  assert.ok(!JSON.stringify(mesh.userData).includes('Sculta Sculpt Mask Preview'));
  mesh.geometry = mesh.geometry.clone();
  view.updateSculptMaskDisplay(mesh);
  assert.equal(mesh.children.length,1);
  assert.equal(mesh.children[0].geometry.attributes.position,mesh.geometry.attributes.position);
});

test('cancelling mask erase restores both the mask and preview', () => {
  const {view,mesh,dab} = fixture();
  view.modelRoot = mesh;
  dab('paint',0,1);
  view.updateSculptSettings({mode:'erase'});
  view.beginSculptPointer({pointerId:2,pointerType:'touch',pressure:1});
  assert.equal(mesh.children[0].visible,false);
  view.cancelActiveSculptStroke();
  assert.equal(mesh.userData.scultaMask[2],1);
  assert.equal(mesh.children[0].geometry.attributes.scultaMask.getX(2),1);
  assert.ok(mesh.children[0].visible);
});

test('replacing topology invalidates stale weights and undo entries', () => {
  const {view,mesh,dab} = fixture();
  dab('paint');
  mesh.geometry = new THREE.PlaneGeometry(1,1,3,3);
  view.updateSculptMaskDisplay(mesh);
  assert.equal(mesh.children.length,0);
  assert.equal(mesh.userData.scultaMask,undefined);
  assert.equal(view.undoSculptStroke(),false);
});
