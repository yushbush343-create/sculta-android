import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {startLevels, subdivide, commitDetail, packLevels, unpackLevels, renderCoarse, levelsFor} from '../app/src/main/assets/js/multires.mjs';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

const plane = () => new T.PlaneGeometry(2,2);
test('one midpoint per shared edge, with UVs and independent interpolated masks', () => {
  const state = startLevels(plane(),new Float32Array([1,0,0,1]));
  subdivide(state);
  const {geometry,mask} = state.levels[1];
  assert.equal(geometry.index.count,24);
  assert.equal(geometry.attributes.position.count,9);
  assert.equal(geometry.attributes.uv.count,9);
  assert.equal(mask[4],0.5);
  mask[0]=0;
  assert.equal(state.levels[0].mask[0],1);
});
test('base edits propagate through two levels without erasing fine displacement', () => {
  const state = startLevels(plane());
  subdivide(state);
  subdivide(state);
  const fine=state.levels[2].geometry.attributes.position;
  fine.setZ(0,0.25);
  commitDetail(state,2);
  state.levels[0].geometry.attributes.position.setZ(0,1);
  commitDetail(state,0);
  assert.equal(fine.getZ(0),1.25);
  assert.equal(fine.getZ(4),0.5);
  assert.equal(state.levels[1].geometry.attributes.position.getZ(0),1);
  state.active=1;
  const restored=unpackLevels(JSON.parse(JSON.stringify(packLevels(state))));
  assert.equal(restored.active,1);
  assert.deepEqual(restored.levels[2].geometry.attributes.position.array,fine.array);
  assert.deepEqual(packLevels(restored),packLevels(state));
});
test('limits and corrupt snapshots fail before changing active geometry', () => {
  const state=startLevels(new T.PlaneGeometry(1,1,80,80));
  assert.throws(()=>subdivide(state),/limit/i);
  assert.equal(state.levels.length,1);
  const valid=startLevels(plane());
  subdivide(valid);
  const data=packLevels(valid);
  assert.throws(()=>unpackLevels({...data,active:10}));
  assert.throws(()=>unpackLevels({...data,version:0}));
  assert.throws(()=>unpackLevels({...data,indices:'AAAA'}));
});
test('navigation draws coarse geometry and restores the active mesh even after a render error',()=>{
  const mesh=new T.Mesh(plane());
  const state=startLevels(mesh.geometry);
  levelsFor.set(mesh,state);
  subdivide(state);
  mesh.geometry=state.levels[1].geometry;
  assert.throws(()=>renderCoarse(mesh,()=>{
    assert.equal(mesh.geometry,state.levels[0].geometry);
    throw Error('renderer failed');
  }),/renderer failed/);
  assert.equal(mesh.geometry,state.levels[1].geometry);
  assert.equal(state.active,1);
});
test('undo and redo target the authored level after switching levels',()=>{
  const mesh=new T.Mesh(plane());
  const v=Object.assign(Object.create(ScultaViewport.prototype),{
    modelRoot:mesh,selectedObject:mesh,componentMode:'object',modifierStacks:new Map(),
    topologyByObject:new Map(),riggedMeshes:new Map(),sculptUndoHistory:[],sculptRedoHistory:[],
    onEditChange(){},describeEditState(){},sculptMode:true,activePointers:new Map()
  });
  v.addSculptLevel();
  const fine=mesh.geometry;
  fine.attributes.position.setZ(0,0.25);
  v.recordSculptEdit({mesh,vertexIndices:new Uint32Array([0]),before:new Float32Array([-1,1,0]),after:new Float32Array([-1,1,0.25])});
  v.chooseSculptLevel(0);
  v.undoSculptStroke();
  assert.equal(mesh.geometry.attributes.position.getZ(0),0);
  assert.equal(levelsFor.get(mesh).active,1);
  v.undoSculptStroke();
  assert.equal(mesh.geometry.index.count,6);
  v.redoSculptStroke();
  v.redoSculptStroke();
  assert.equal(mesh.geometry.attributes.position.getZ(0),0.25);
});

test('mask redo recreates its buffer after undoing the subdivision too',()=>{
  const mesh=new T.Mesh(plane());
  const view=Object.assign(Object.create(ScultaViewport.prototype),{
    modelRoot:mesh,selectedObject:mesh,componentMode:'object',modifierStacks:new Map(),
    topologyByObject:new Map(),riggedMeshes:new Map(),sculptUndoHistory:[],sculptRedoHistory:[],
    onEditChange(){},describeEditState(){},sculptMode:true,activePointers:new Map()
  });
  view.addSculptLevel();
  view.invertSculptMask();
  view.undoSculptStroke();
  view.undoSculptStroke();
  view.redoSculptStroke();
  view.redoSculptStroke();
  view.chooseSculptLevel(0);
  assert.equal(mesh.userData.scultaMask,undefined);
  view.chooseSculptLevel(1);
  assert.equal(mesh.userData.scultaMask[0],1);
});

test('touch sculpting at the base preserves authored fine detail through undo, redo and a snapshot',()=>{
  const mesh=new T.Mesh(plane());
  const view=Object.assign(Object.create(ScultaViewport.prototype),{
    modelRoot:mesh,selectedObject:mesh,componentMode:'object',modifierStacks:new Map(),
    topologyByObject:new Map(),riggedMeshes:new Map(),sculptUndoHistory:[],sculptRedoHistory:[],
    onEditChange(){},describeEditState(){},sculptMode:true,activePointers:new Map(),
    sculptCursor:new T.Object3D(),canvas:{},
    sculptSettings:{mode:'sculpt',brush:'draw',radius:0.2,strength:1,falloff:'smooth',symmetry:[]}
  });
  function draw(){
    const point=new T.Vector3(-1,1,0),normal=new T.Vector3(0,0,1);
    view.sculptHitFromEvent=()=>({mesh,hit:{point},localPoint:point,localNormal:normal,worldNormal:normal});
    view.beginSculptPointer({pointerType:'touch',pointerId:1,pressure:1});
    assert.ok(view.finishSculptPointer());
  }
  view.addSculptLevel();
  draw();
  const fine=mesh.geometry.attributes.position.getZ(0);
  view.chooseSculptLevel(0);
  draw();
  const base=mesh.geometry.attributes.position.getZ(0);
  assert.ok(base>0 && fine>0);
  view.chooseSculptLevel(1);
  assert.ok(Math.abs(mesh.geometry.attributes.position.getZ(0)-base-fine)<1e-6);
  view.undoSculptStroke();
  view.chooseSculptLevel(1);
  assert.equal(mesh.geometry.attributes.position.getZ(0),fine);
  view.redoSculptStroke();
  const restored=unpackLevels(packLevels(levelsFor.get(mesh)));
  assert.ok(Math.abs(restored.levels[1].geometry.attributes.position.getZ(0)-base-fine)<1e-6);
});
