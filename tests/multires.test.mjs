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

test('multires preserves a second UV set at every level and versions the richer snapshot',()=>{
 const mesh=plane(),base=mesh.attributes.uv;
 const storage=new Float32Array(base.count*3);
 for(let i=0;i<base.count;i++)storage.set([9,1-base.getX(i),base.getY(i)],3*i);
 mesh.setAttribute('uv1',new T.InterleavedBufferAttribute(new T.InterleavedBuffer(storage,3),2,1));
 const state=startLevels(mesh);subdivide(state);subdivide(state);
 for(let l=1;l<state.levels.length;l++){
  const parent=state.levels[l-1].geometry.attributes.uv1,{geometry,pairs}=state.levels[l];
  const child=geometry.attributes.uv1;
  assert.equal(child.count,geometry.attributes.position.count);
  for(let i=0;i<pairs.length;i+=2){
   const at=parent.count+i/2,a=pairs[i],b=pairs[i+1];
   assert.equal(child.getX(at),(parent.getX(a)+parent.getX(b))/2);
   assert.equal(child.getY(at),(parent.getY(a)+parent.getY(b))/2);
  }
 }
 const saved=packLevels(state),restored=unpackLevels(saved);
 assert.equal(saved.version,2);
 assert.deepEqual(packLevels(restored),saved);
 assert.deepEqual(restored.levels[2].geometry.attributes.uv1.array,state.levels[2].geometry.attributes.uv1.array);
 assert.throws(()=>unpackLevels({...saved,version:1}),/version|UV1/i);
 const legacy=startLevels(plane());subdivide(legacy);
 assert.equal(packLevels(legacy).version,1);
 assert.deepEqual(packLevels(unpackLevels(packLevels(legacy))),packLevels(legacy));
});

test('multires rejects malformed UV1 buffers instead of constructing bad levels',()=>{
 const wrong=plane();wrong.setAttribute('uv1',new T.Float32BufferAttribute([0,0],2));
 assert.throws(()=>startLevels(wrong),/UV1.*(size|count|vertices)/i);
 const only=plane();only.setAttribute('uv1',only.attributes.uv.clone());only.deleteAttribute('uv');
 assert.throws(()=>startLevels(only),/UV1.*UV0/i);
});

test('rebuilding a zero-detail level retains signed zeros from the parent prediction',()=>{
 const g=plane();g.attributes.position.setZ(0,-0);
 const state=startLevels(g);subdivide(state);
 assert.ok(Object.is(state.levels[1].geometry.attributes.position.getZ(0),-0));
 const restored=unpackLevels(packLevels(state));
 assert.ok(Object.is(restored.levels[1].geometry.attributes.position.getZ(0),-0));
});

function tetra(){
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([1,1,1,-1,-1,1,-1,1,-1,1,-1,-1],3));
 g.setIndex([0,2,1,0,1,3,0,3,2,1,2,3]);
 return g;
}

test('smooth multires uses Loop interior weights while pinning open boundaries',()=>{
 const state=startLevels(tetra());subdivide(state,'smooth');
 const fine=state.levels[1],p=fine.geometry.attributes.position;
 assert.equal(p.count,10);assert.equal(fine.geometry.index.count,48);
 assert.deepEqual(Array.from(p.array.slice(0,3)),[.25,.25,.25]);
 assert.deepEqual(Array.from(p.array.slice(12,15)),[0,.5,0]);
 const open=startLevels(plane()),base=open.levels[0].geometry.attributes.position.array.slice();
 subdivide(open,'smooth');
 assert.deepEqual(open.levels[1].geometry.attributes.position.array.slice(0,base.length),base);
});

test('smooth prediction carries detail through project reopening and remembers the level method',()=>{
 const state=startLevels(tetra());subdivide(state,'smooth');subdivide(state,'linear');
 const authored=state.levels[2].geometry.attributes.position;
 authored.setZ(0,authored.getZ(0)+.125);commitDetail(state,2);
 state.levels[0].geometry.attributes.position.setZ(0,2);commitDetail(state,0);
 const saved=packLevels(state),restored=unpackLevels(saved);
 assert.equal(saved.version,3);assert.equal(restored.levels[1].method,'smooth');
 assert.deepEqual(restored.levels[2].geometry.attributes.position.array,authored.array);
 assert.deepEqual(packLevels(restored),saved);
 assert.throws(()=>unpackLevels({...saved,levels:saved.levels.map((level,i)=>i===1?{...level,method:'bad'}:level)}),/method/i);
});

test('multires redo rebuilds a smooth level rather than substituting the current tool mode',()=>{
 const mesh=new T.Mesh(tetra());
 const view=Object.assign(Object.create(ScultaViewport.prototype),{
  modelRoot:mesh,selectedObject:mesh,componentMode:'object',modifierStacks:new Map(),
  topologyByObject:new Map(),riggedMeshes:new Map(),sculptUndoHistory:[],sculptRedoHistory:[],
  onEditChange(){},describeEditState(){},sculptMode:true,activePointers:new Map()
 });
 view.addSculptLevel(mesh,true,'smooth');
 const p=mesh.geometry.attributes.position.array.slice();
 assert.equal(view.stepHistory('undo'),'sculpt');
 assert.equal(mesh.geometry.attributes.position.count,4);
 assert.equal(view.stepHistory('redo'),'sculpt');
 assert.deepEqual(mesh.geometry.attributes.position.array,p);
 assert.equal(levelsFor.get(mesh).levels[1].method,'smooth');
});

test('ordered material groups follow child triangles through mixed subdivision and strict snapshots',()=>{
  const original=plane();
  original.addGroup(0,3,1);
  original.addGroup(3,3,0);
  const state=startLevels(original,Float32Array.of(0,.5,1,.25),{materialCount:2});
  subdivide(state,'linear');
  subdivide(state,'smooth');
  const groups=geometry=>geometry.groups.map(({start,count,materialIndex})=>[start,count,materialIndex]);
  assert.deepEqual(state.levels.map(l=>groups(l.geometry)),[
    [[0,3,1],[3,3,0]], [[0,12,1],[12,12,0]], [[0,48,1],[48,48,0]]]);
  const data=packLevels(state);
  assert.equal(data.version,4);
  assert.deepEqual(data.groups,groups(original));
  const read=unpackLevels(data,{materialCount:2});
  assert.deepEqual(read.levels.map(l=>groups(l.geometry)),state.levels.map(l=>groups(l.geometry)));
  assert.deepEqual(packLevels(read),data);
  assert.throws(()=>unpackLevels(data,{materialCount:1}),/material groups/i);
  assert.throws(()=>unpackLevels({...data,groups:[[0,3,0],[4,3,1]]},{materialCount:2}),/material groups/i);
  assert.throws(()=>unpackLevels({...data,groups:[[0,3,0],[3,3,0]]},{materialCount:2}),/material groups/i);
  assert.throws(()=>unpackLevels({...data,version:3},{materialCount:2}),/material groups/i);
  const geometry=read.levels[2].geometry;
  geometry.groups[0].count-=3;
  assert.throws(()=>subdivide(read),/material groups/i);
  assert.equal(read.levels.length,3);
});

test('optional compact multires snapshots retain exact sparse detail and reject malformed component patches',()=>{
  const g=new T.PlaneGeometry(2,2,20,20),state=startLevels(g);
  subdivide(state,'smooth');
  const fine=state.levels[1].geometry.attributes.position;
  fine.setY(15,fine.getY(15)+.000123);
  fine.setZ(6,.375);
  commitDetail(state,1);
  const dense=packLevels(state),compact=packLevels(state,{compactDetail:true});
  assert.equal(dense.version,3);
  assert.equal(compact.version,5);
  assert.equal(compact.levels[1].detail,undefined);
  assert.ok(JSON.stringify(dense).length>JSON.stringify(compact).length*1.8);
  const after=unpackLevels(JSON.parse(JSON.stringify(compact)));
  assert.deepEqual(after.levels[1].detail,state.levels[1].detail);
  assert.deepEqual(after.levels[1].geometry.attributes.position.array,fine.array);
  const corrupted=structuredClone(compact);
  corrupted.levels[1].detailSparse.indices=Buffer.from(new Uint32Array([18,18]).buffer).toString('base64');
  assert.throws(()=>unpackLevels(corrupted),/sparse subdivision detail/i);
  corrupted.levels[1].detailSparse.indices=Buffer.from(new Uint32Array([18,fine.array.length]).buffer).toString('base64');
  assert.throws(()=>unpackLevels(corrupted),/sparse subdivision detail/i);
  corrupted.levels[1].detailSparse.indices=compact.levels[1].detailSparse.indices;
  corrupted.levels[1].detailSparse.values='';
  assert.throws(()=>unpackLevels(corrupted),/sparse subdivision detail/i);
  corrupted.levels[1].detailSparse.values=compact.levels[1].detailSparse.values;
  corrupted.levels[1].detail=dense.levels[1].detail;
  assert.throws(()=>unpackLevels(corrupted),/sparse subdivision detail/i);
});

test('clean levels can omit zero detail while dense authored levels keep the reference encoding',()=>{
  const state=startLevels(plane());
  subdivide(state);
  const clean=packLevels(state,{compactDetail:true});
  assert.equal(clean.version,5);
  assert.deepEqual(clean.levels[1].detailSparse,{indices:'',values:''});
  assert.deepEqual(unpackLevels(clean).levels[1].detail,state.levels[1].detail);
  const dense=state.levels[1].geometry.attributes.position;
  for(let i=0;i<dense.count;i++)dense.setXYZ(i,dense.getX(i)+.2,dense.getY(i)+.3,.5);
  commitDetail(state,1);
  const saved=packLevels(state,{compactDetail:true});
  assert.equal(saved.version,1);
  assert.equal(saved.levels[1].detailSparse,undefined);
  assert.deepEqual(unpackLevels(saved).levels[1].detail,state.levels[1].detail);
});

test('project reopening does not invent a fine-level mask after painting the base',()=>{
  const state=startLevels(plane());
  subdivide(state);
  state.levels[0].mask=Float32Array.of(1,0,.5,0);
  assert.equal(state.levels[1].mask,undefined);
  for(const compactDetail of [false,true]){
    const restored=unpackLevels(JSON.parse(JSON.stringify(packLevels(state,{compactDetail}))));
    assert.deepEqual(restored.levels[0].mask,state.levels[0].mask);
    assert.equal(restored.levels[1].mask,undefined);
  }
});

test('only exactly inherited masks use a compact parent reference in multires project snapshots',()=>{
  const state=startLevels(plane(),Float32Array.of(.125,0,.75,1));
  subdivide(state);
  subdivide(state,'smooth');
  state.levels[2].mask[5]=.105;
  const saved=packLevels(state,{compactDetail:true,compactMasks:true});
  assert.equal(saved.version,6);
  assert.equal(saved.levels[1].maskInherited,true);
  assert.equal(Object.hasOwn(saved.levels[1],'mask'),false);
  assert.equal(saved.levels[2].maskInherited,undefined);
  assert.ok(saved.levels[2].mask);
  const restored=unpackLevels(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored.levels.map(l=>l.mask),state.levels.map(l=>l.mask));
  assert.notEqual(restored.levels[0].mask.buffer,restored.levels[1].mask.buffer);
  assert.deepEqual(restored.levels[2].detail,state.levels[2].detail);
  const bad=structuredClone(saved);
  delete bad.levels[0].mask;
  assert.throws(()=>unpackLevels(bad),/inherited subdivision mask/i);
  bad.levels[0].mask=saved.levels[0].mask;
  bad.levels[1].mask=saved.levels[0].mask;
  assert.throws(()=>unpackLevels(bad),/inherited subdivision mask/i);
  state.levels[1].mask=undefined;
  const absent=packLevels(state,{compactDetail:true,compactMasks:true});
  assert.equal(absent.levels[1].maskInherited,undefined);
  assert.equal(unpackLevels(absent).levels[1].mask,undefined);
  assert.deepEqual(unpackLevels(absent).levels[2].mask,state.levels[2].mask);
});

for(const method of ['linear','smooth'])test(method+' subdivision keeps visible and hidden sculpt layers editable across history',async()=>{
 const {layersFor,compose,packLayers,restoreLayers}=await import('../app/src/main/assets/js/sculpt-layers.mjs');
 const mesh=new T.Mesh(plane()),base=mesh.geometry.attributes.position.array.slice();
 const view=Object.assign(Object.create(ScultaViewport.prototype),{
  modelRoot:mesh,selectedObject:mesh,componentMode:'object',modifierStacks:new Map(),
  topologyByObject:new Map(),riggedMeshes:new Map(),sculptUndoHistory:[],sculptRedoHistory:[],
  onEditChange(){},describeEditState(){},sculptMode:true,activePointers:new Map()
 });
 const delta=new Float32Array(base.length);delta[2]=.5;
 const layers={base,active:0,items:[{opacity:.5,delta},{opacity:0,hiddenOpacity:.8,locked:true,name:'Hidden',delta:delta.slice()}]};
 mesh.geometry.attributes.position.array.set(compose(layers));layersFor.set(mesh,layers);
 view.addSculptLevel(mesh,true,method);
 const fine=layersFor.get(mesh),pos=mesh.geometry.attributes.position.array;
 assert.equal(fine.base.length,27);assert.deepEqual(compose(fine),pos);
 assert.deepEqual(fine.items[1].delta,fine.items[0].delta);
 assert.equal(fine.items[1].delta[14],.25);
 assert.deepEqual(restoreLayers(packLayers(fine),pos),fine);
 view.undoSculptStroke();assert.deepEqual(layersFor.get(mesh),layers);
 view.redoSculptStroke();assert.deepEqual(layersFor.get(mesh),fine);
 assert.deepEqual(mesh.geometry.attributes.position.array,pos);
});
