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

for (const brush of ['draw','clay','smooth','inflate','grab','flatten','crease','pinch']) {
  test(brush + ' scales proportionally on small and large meshes', () => {
    function stroke(scale) {
      const {view,mesh} = fixture();
      const position = mesh.geometry.attributes.position;
      position.setZ(2,0.3);
      mesh.geometry.scale(scale,scale,scale);
      mesh.geometry.computeVertexNormals();
      const before = position.array.slice();
      view.updateSculptSettings({mode:'sculpt',brush,strength:0.6,radius:1});
      const normal = new THREE.Vector3(0,0,1);
      const point = new THREE.Vector3();
      view.sculptHitFromEvent = () => ({mesh,hit:{point},localPoint:point,localNormal:normal,worldNormal:normal});
      const event = {pointerId:1,pointerType:'mouse'};
      view.beginSculptPointer(event);
      if (brush === 'grab') {
        point.x = 0.5 * scale;
        view.applySculptPointer(event);
      }
      assert.ok(view.finishSculptPointer());
      const result = position.array.map(value => value / scale);
      view.undoSculptStroke();
      assert.deepEqual(position.array,before);
      return result;
    }
    const reference = stroke(1);
    for (const size of [0.01,100]) {
      const actual = stroke(size);
      assert.ok(actual.every((value,i) => Math.abs(value-reference[i]) < 1e-5), 'scale ' + size);
    }
  });
}

test('switching to face selection exits sculpt and releases navigation', () => {
  const {view} = fixture();
  Object.assign(view, {sculptMode:true, activePointers:new Map(), controls:{enabled:false},
    clearComponentSelection() {},refreshSelectionBox() {},updateSelectionMetadata() {}});
  view.setComponentMode('face');
  assert.equal(view.sculptMode,false);
  assert.equal(view.controls.enabled,true);
});

test('inflate tolerates a zero vertex normal on a mesh seam', () => {
  const {view,mesh,dab} = fixture();
  mesh.geometry.attributes.normal.setXYZ(2,0,0,0);
  view.updateSculptSettings({brush:'inflate'});
  assert.ok(dab('sculpt',0,1));
  assert.ok(mesh.geometry.attributes.position.getZ(2)>0);
});

function sculptWithModifiers(paint = false) {
  const {view,mesh,dab} = fixture();
  Object.assign(view, {componentMode:'object', sculptMode:true, controls:{enabled:false},
    activePointers:new Map(), editHistory:[], modifierStacks:new Map(), modifierSequence:0,
    baseMeshesByObject:new Map(), modelRoot:mesh, refreshComponentOverlay() {}});
  view.prepareEditableMeshes();
  if (paint) dab('paint',-1,-1,1);
  dab('sculpt',0,1,1);
  const sculpted = mesh.geometry.attributes.position.array.slice();
  view.addModifier('mirror');
  return {view,mesh,sculpted};
}

test('mirror starts from the current sculpt and exits sculpt mode', () => {
  const {view,mesh,sculpted} = sculptWithModifiers();
  assert.deepEqual(mesh.geometry.attributes.position.array.slice(0,sculpted.length),sculpted);
  assert.equal(view.sculptMode,false);
});

test('mirror rebuilds normals for every new vertex and undo restores the sculpt', () => {
  const {view,mesh,sculpted} = sculptWithModifiers();
  assert.equal(mesh.geometry.attributes.normal.count,mesh.geometry.attributes.position.count);
  view.undoEdit();
  assert.deepEqual(mesh.geometry.attributes.position.array,sculpted);
  assert.equal(view.hasEdits,true);
});

test('undoing mirror restores mask weights and their preview', () => {
  const {view,mesh} = sculptWithModifiers(true);
  view.undoEdit();
  assert.equal(mesh.userData.scultaMask?.[0],1);
  assert.equal(mesh.children[0].geometry.attributes.scultaMask.getX(0),1);
});

test('global history follows mask, move and sculpt order and discards a redo branch', () => {
  const {view,mesh,dab}=fixture();
  Object.assign(view,{editHistory:[],componentMode:'object',riggedMeshes:new Map()});
  dab('paint',-1,-1,1);
  view.applyTransform({values:[2,0,0]});
  view.clearSculptMask();
  assert.equal(view.stepHistory('undo'),'sculpt');
  assert.equal(mesh.userData.scultaMask[0],1);
  assert.equal(view.stepHistory('undo'),'viewport');
  assert.equal(mesh.position.x,0);
  assert.equal(view.stepHistory('undo'),'sculpt');
  assert.equal(mesh.userData.scultaMask,undefined);
  assert.equal(view.stepHistory('redo'),'sculpt');
  assert.equal(view.stepHistory('redo'),'viewport');
  assert.equal(mesh.position.x,2);
  view.applyTransform({values:[1,0,0]});
  assert.equal(view.stepHistory('redo'),null);
  assert.equal(mesh.userData.scultaMask[0],1);
});

test('modifier undo and redo preserve vertex count and mask preview', () => {
  const {view,mesh}=sculptWithModifiers(true);
  const count=mesh.geometry.attributes.position.count;
  view.stepHistory('undo');
  assert.equal(mesh.geometry.attributes.position.count,4);
  assert.equal(mesh.userData.scultaMask[0],1);
  view.stepHistory('redo');
  assert.equal(mesh.geometry.attributes.position.count,count);
  view.stepHistory('undo');
  assert.equal(mesh.userData.scultaMask[0],1);
});

test('history traverses a topology change before accessing the old vertex indices', () => {
  const {view,mesh,sculpted}=sculptWithModifiers(true);
  const mirrored=mesh.geometry.attributes.position.array.slice();
  assert.throws(()=>view.stepHistory('undo','sculpt'), /viewport/);
  assert.equal(view.stepHistory('undo'),'viewport');
  assert.equal(view.stepHistory('undo'),'sculpt');
  assert.notDeepEqual(mesh.geometry.attributes.position.array,sculpted);
  assert.equal(view.stepHistory('undo'),'sculpt');
  assert.equal(mesh.userData.scultaMask,undefined);
  for (const kind of ['sculpt','sculpt','viewport']) assert.equal(view.stepHistory('redo'),kind);
  assert.deepEqual(mesh.geometry.attributes.position.array,mirrored);
});

test('clearing an absent sculpt mask leaves the mesh and history untouched',()=>{
 const {view,mesh}=fixture();
 assert.equal(view.clearSculptMask(),false);
 assert.equal(mesh.userData.scultaMask,undefined);
 assert.equal(view.sculptUndoHistory.length,0);
});

test('global undo stops at evicted sculpt history rather than undoing an older object edit',()=>{
 const {view,mesh}=fixture();
 Object.assign(view,{editHistory:[],componentMode:'object',riggedMeshes:new Map()});
 view.applyTransform({values:[2,0,0]});
 for(let i=0;i<31;i++)assert.ok(view.invertSculptMask());
 for(let i=0;i<30;i++)assert.equal(view.stepHistory('undo'),'sculpt');
 assert.equal(mesh.userData.scultaMask[0],1,'first mask is intentionally retained in the current state');
 assert.equal(view.stepHistory('undo'),null);
 assert.equal(view.undoEdit(),false);
 assert.equal(mesh.position.x,2);
 assert.equal(view.stepHistory('redo'),'sculpt');
 assert.equal(mesh.userData.scultaMask[0],0);
 assert.equal(view.stepHistory('undo'),'sculpt');
 assert.equal(view.stepHistory('undo'),null);
});

test('global undo stops at evicted object history rather than undoing an older sculpt edit',()=>{
 const {view,mesh,dab}=fixture();
 Object.assign(view,{editHistory:[],componentMode:'object',riggedMeshes:new Map()});
 assert.ok(dab('paint',-1,-1,1));
 for(let i=1;i<=21;i++)view.applyTransform({values:[i,0,0]});
 for(let i=0;i<20;i++)assert.equal(view.stepHistory('undo'),'viewport');
 assert.equal(mesh.position.x,1);
 assert.equal(view.stepHistory('undo'),null);
 assert.equal(view.undoSculptStroke(),false);
 assert.equal(mesh.userData.scultaMask[0],1);
 assert.equal(view.stepHistory('redo'),'viewport');
 assert.equal(mesh.position.x,3); // The second relative transform adds two.
});

for(const maskEdit of [false,true])test(`ordinary strokes share the 8 MiB sculpt history limit, mask=${maskEdit}`,()=>{
 const {view,mesh}=fixture(),count=100000;
 const per=count*(maskEdit?12:28);
 for(let i=0;i<10;i++){
  const before=new Float32Array(count*(maskEdit?1:3));
  view.recordSculptEdit({mesh,maskEdit,before,after:before.slice(),vertexIndices:new Uint32Array(count),i});
 }
 assert.equal(view.sculptUndoHistory.length,Math.floor(8388608/per));
 assert.equal(view.sculptUndoHistory.at(-1).i,9);
});

test('dense sculpt history updates local normals and schedules partial GPU uploads',()=>{
 const {view,mesh}=fixture();
 const g=mesh.geometry=new THREE.PlaneGeometry(2,2,320,320),p=g.attributes.position;
 const id=50000;
 p.setZ(id,.125);
 g.computeVertexNormals();
 const after=g.attributes.normal.array.slice(),before=new Float32Array([p.getX(id),p.getY(id),0]);
 view.recordSculptEdit({mesh,before,after:new Float32Array([...before.slice(0,2),.125]),vertexIndices:new Uint32Array([id])});
 view.undoSculptStroke();
 assert.equal(p.getZ(id),0);
 assert.ok(view.sculptUploads);
 view.sculptUploads.begin()?.();
 p.onUploadCallback();g.attributes.normal.onUploadCallback();
 view.redoSculptStroke();
 assert.deepEqual(g.attributes.normal.array,after);
 assert.equal(p.getZ(id),.125);
 const cleanup=view.sculptUploads.begin();
 assert.deepEqual(p.updateRanges,[{start:3*id,count:3}]);
 cleanup();
});
