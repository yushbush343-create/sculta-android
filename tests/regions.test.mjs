import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {filterMask, containsPoint, regions, changeRegion, lockedVertices, saveRegions, restoreRegions, renderRegion} from '../app/src/main/assets/js/regions.mjs';
import {startLevels,subdivide,packLevels,unpackLevels} from '../app/src/main/assets/js/multires.mjs';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

function fixture(){
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2));
  const view=Object.assign(Object.create(ScultaViewport.prototype),{
    selectedObject:mesh,modelRoot:mesh,sculptMode:true,sculptUndoHistory:[],sculptRedoHistory:[],
    sculptSettings:{mode:'sculpt',brush:'draw',strength:1,radius:3,symmetry:[],falloff:'smooth'},
    canvas:{},sculptCursor:new T.Object3D(),topologyByObject:new Map(),onEditChange(){},describeEditState(){}
  });
  return {mesh,view};
}
test('box and concave lasso use screen coordinates in either direction',()=>{
  assert.ok(containsPoint('box',[[8,9],[1,2]],3,4));
  assert.ok(!containsPoint('box',[[8,9],[1,2]],0,4));
  const path=[[0,0],[8,0],[8,8],[4,4],[0,8]];
  assert.ok(containsPoint('lasso',path,3,2));
  assert.ok(!containsPoint('lasso',path,4,7));
});
test('filters read one immutable neighbor ring and preserve locked weights',()=>{
  const mask=new Float32Array([1,0,0,0]), g=fixture().mesh.geometry;
  assert.deepEqual([...filterMask(g,mask,'grow')],[1,1,1,0]);
  assert.deepEqual([...filterMask(g,mask,'shrink')],[0,0,0,0]);
  const blur=filterMask(g,mask,'blur');
  assert.ok(blur[0]<1 && blur[1]>0 && blur[3]===0);
  assert.ok(filterMask(g,blur,'sharpen')[0]>blur[0]);
  assert.deepEqual([...mask],[1,0,0,0]);
});
test('isolation protects the other face including shared boundaries during a stroke and nudge',()=>{
  const {mesh,view}=fixture();
  mesh.userData.scultaMask=new Float32Array([1,0.5,0.5,0]);
  view.editRegion('create');
  view.clearSculptMask();
  view.editRegion('isolate');
  const g=mesh.geometry;
  assert.deepEqual([...lockedVertices(g)],[0,1,1,1]);
  renderRegion(mesh,()=>assert.equal(mesh.geometry.index.count,3));
  assert.equal(mesh.geometry.index.count,6);
  view.moveRegion('z',1);
  const p=g.attributes.position;
  assert.ok(p.getZ(0)>0);
  assert.deepEqual([p.getZ(1),p.getZ(2),p.getZ(3)],[0,0,0]);
  view.undoSculptStroke();
  assert.equal(p.getZ(0),0);
  const normal=new T.Vector3(0,0,1),point=new T.Vector3();
  view.sculptHitFromEvent=()=>({mesh,hit:{point},localNormal:normal,worldNormal:normal,localPoint:point});
  view.beginSculptPointer({pointerType:'touch',pointerId:1,pressure:1});
  view.finishSculptPointer();
  assert.ok(p.getZ(0)>0);
  assert.deepEqual([p.getZ(1),p.getZ(2),p.getZ(3)],[0,0,0]);
  view.editRegion('reveal');
  assert.equal(lockedVertices(g),null);
  view.undoSculptStroke();
  assert.deepEqual([...lockedVertices(g)],[0,1,1,1]);
});
test('face sets and hidden state survive project metadata and subdivision',()=>{
  const g=fixture().mesh.geometry;
  changeRegion(g,'create',new Float32Array([1,0.5,0.5,0]));
  changeRegion(g,'hide');
  const saved=saveRegions(g);
  const clone=g.clone();
  restoreRegions(clone,saved);
  assert.deepEqual([...lockedVertices(clone)],[1,1,1,0]);
  const levels=startLevels(g);
  subdivide(levels);
  const restored=unpackLevels(JSON.parse(JSON.stringify(packLevels(levels))));
  assert.deepEqual([...regions.get(restored.levels[1].geometry).ids],[1,1,1,1,0,0,0,0]);
  assert.throws(()=>restoreRegions(g,{...saved,ids:'bad'}));
});

test('mask filters and movement leave hidden and protected vertices untouched',()=>{
  const {view,mesh}=fixture();
  mesh.userData.scultaMask=new Float32Array([1,0.5,0.5,0]);
  view.editRegion('create');
  view.editRegion('isolate');
  view.filterSculptMask('invert');
  assert.deepEqual([...mesh.userData.scultaMask],[0,0.5,0.5,0]);
  view.undoSculptStroke();
  assert.throws(()=>view.moveRegion('x',1),/movable/);
  assert.throws(()=>view.addModifier('mirror'),/face set/i);
  view.editRegion('remove');
  assert.equal(regions.has(mesh.geometry),false);
  view.undoSculptStroke();
  assert.ok(regions.get(mesh.geometry).only);
});

test('a nudge protects neighbors even without isolation',()=>{
  const {view,mesh}=fixture();
  mesh.userData.scultaMask=new Float32Array([1,0.5,0.5,0]);
  view.editRegion('create');
  view.clearSculptMask();
  view.moveRegion('z',1);
  const p=mesh.geometry.attributes.position;
  assert.ok(p.getZ(0)>0);
  assert.equal(p.getZ(1),0);
  assert.equal(p.getZ(2),0);
});

test('single-part remesh retains selection and isolation when both labels survive',()=>{
  const {mesh,view}=fixture();
  const root=new T.Group();
  root.add(mesh);
  Object.assign(view,{modelRoot:root,componentMode:'object',riggedMeshes:new Map(),animationTracks:new Map(),
    modifierStacks:new Map(),baseMeshesByObject:new Map(),activePointers:new Map(),editHistory:[],
    controls:{enabled:false},setSelection(m){this.selectedObject=m;},onSceneChange(){}});
  mesh.userData.scultaMask=new Float32Array([1,0.5,0.5,0]);
  view.editRegion('create');
  view.editRegion('isolate');
  const job=view.captureRemesh();
  const {positions,indices,faceIds,mask}=job.parts[0];
  view.applyRemesh(job,{positions,indices,faceIds,mask});
  const state=regions.get(view.selectedObject.geometry);
  assert.ok(state.only);
  assert.ok(state.hidden.has(0));
  assert.equal(state.selected,1);
  assert.deepEqual(view.selectedObject.userData.scultaMask,mask);
});

test('nudge keeps duplicated GLB seam positions welded at set boundaries',()=>{
  const {view,mesh}=fixture();
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0, 1,0,0, 1,1,0, 0,1,0],3));
  g.setIndex([0,1,2,3,4,5]);
  mesh.geometry=g;
  mesh.userData.scultaMask=new Float32Array([1,1,1,0,0,0]);
  view.editRegion('create');
  view.clearSculptMask();
  view.moveRegion('z',1);
  const p=g.attributes.position;
  assert.equal(p.getZ(1),p.getZ(3));
  assert.equal(p.getZ(2),p.getZ(5));
  assert.ok(p.getZ(0)>0);
  view.editRegion('isolate');
  assert.equal(lockedVertices(g)[1],1);
});

test('nudge reduces travel before a thin boundary triangle can flip',()=>{
  const {mesh,view}=fixture();
  const g=mesh.geometry;
  g.attributes.position.setXYZ(0,-0.0001,0.0001,0);
  mesh.userData.scultaMask=new Float32Array([1,0.5,0.5,0]);
  view.editRegion('create');
  view.clearSculptMask();
  view.moveRegion('x',1);
  const x=g.attributes.position.getX(0);
  assert.ok(x>-0.0001 && x<0.0001);
});

test('face-set visibility history shares unchanged labels and restores the exact isolation state',()=>{
 const {view,mesh}=fixture(),ids=Uint8Array.of(1,2);
 regions.set(mesh.geometry,{ids,selected:1,hidden:new Set(),only:false});
 view.editRegion('isolate');
 const entry=view.sculptUndoHistory.at(-1);
 assert.equal(entry.before.ids,ids);
 assert.equal(entry.after.ids,ids);
 assert.deepEqual([...regions.get(mesh.geometry).hidden],[2]);
 view.restoreSculptEdit('undo',view.sculptUndoHistory,view.sculptRedoHistory);
 assert.equal(regions.get(mesh.geometry).ids,ids);
 assert.equal(regions.get(mesh.geometry).only,false);
 view.restoreSculptEdit('redo',view.sculptRedoHistory,view.sculptUndoHistory);
 assert.equal(regions.get(mesh.geometry).ids,ids);
 assert.equal(regions.get(mesh.geometry).only,true);
 assert.deepEqual([...regions.get(mesh.geometry).hidden],[2]);
});

test('face set drawing keeps the original groups when visible and remaps the remaining material when isolated',()=>{
 const {mesh}=fixture(),g=mesh.geometry;
 mesh.material=[new T.MeshStandardMaterial(),new T.MeshStandardMaterial()];
 g.addGroup(0,3,0);g.addGroup(3,3,1);
 const mask=new T.Mesh(new T.BufferGeometry());mask.geometry.setIndex(g.index);
 const labels=Uint8Array.of(1,2);
 regions.set(g,{ids:labels,selected:2,hidden:new Set(),only:false});
 renderRegion(mesh,()=>{
  assert.equal(mesh.geometry,g);
  assert.equal(mask.geometry.index,g.index);
 },mask);
 changeRegion(g,'isolate');
 renderRegion(mesh,()=>{
  assert.notEqual(mesh.geometry,g);
  assert.deepEqual(mesh.geometry.groups,[{start:0,count:3,materialIndex:1}]);
  assert.equal(mask.geometry.index,mesh.geometry.index);
 },mask);
 assert.equal(mesh.geometry,g);assert.equal(mask.geometry.index,g.index);
});
