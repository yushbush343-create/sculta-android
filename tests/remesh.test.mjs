import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {loadSculta} from '../app/src/main/assets/engine/sculta-edge.mjs';
import {planRemesh, runRemesh} from '../app/src/main/assets/js/remesh-core.mjs';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';
import {regions} from '../app/src/main/assets/js/regions.mjs';

const engine = await loadSculta(new Response(await readFile(new URL('../app/src/main/assets/engine/sculta.wasm',import.meta.url))));
function box(x=0, size=2) {
  const g = new T.BoxGeometry(size,size,size).translate(x,0,0);
  return {positions:g.attributes.position.array,indices:g.index.array};
}
function checkSurface({positions,indices}) {
  assert.ok(positions.every(Number.isFinite));
  const edges=new Map();
  for(let i=0;i<indices.length;i++){
    const a=indices[i], b=indices[i%3===2?i-2:i+1];
    assert.ok(a!==b && a<positions.length/3);
    const k=a+':'+b;
    assert.ok(!edges.has(k));
    edges.set(k,b+':'+a);
  }
  for(const opposite of edges.values()) assert.ok(edges.has(opposite));
}
test('intersecting blocks fuse to a closed surface in original coordinates',()=>{
  const mesh=runRemesh(engine,[box(),box(1)],16,20000);
  checkSurface(mesh);
  assert.ok(Math.abs(mesh.volume-12)<0.5);
  assert.ok(Math.abs(Math.max(...mesh.positions)-2)<0.12);
});
test('denser grids add detail even on millimetre meshes',()=>{
  const parts=[box(0,0.002)];
  const a=runRemesh(engine,parts,16,20000), b=runRemesh(engine,parts,24,20000);
  assert.ok(a.indices.length < b.indices.length);
  checkSurface(b);
  assert.ok(Math.abs(b.volume/8e-9-1)<0.02);
});
test('reject invalid settings and inputs, disconnected fusion and over-budget results',()=>{
  assert.throws(()=>planRemesh([box()],256,10000),/resolution/i);
  assert.throws(()=>planRemesh([box()],16,1e8),/budget/i);
  assert.throws(()=>planRemesh([box()],16,NaN),/budget/i);
  assert.throws(()=>runRemesh(engine,[box()],16,1000),/budget/i);
  assert.throws(()=>runRemesh(engine,[box(),box(5)],16,10000));
  const bad=box(); bad.positions[1]=NaN;
  assert.throws(()=>planRemesh([bad],16,10000));
});

test('volume compensation and exact scene undo after fusion',()=>{
  const root = new T.Group(), a = new T.Mesh(new T.BoxGeometry()), b = new T.Mesh(new T.BoxGeometry());
  root.add(a,b);
  a.position.x=2;
  b.position.x=2.5;
  const view=Object.assign(Object.create(ScultaViewport.prototype),{
    modelRoot:root, selectedObject:a, componentMode:'object', modifierStacks:new Map(),
    riggedMeshes:new Map(), animationTracks:new Map(), topologyByObject:new Map(),baseMeshesByObject:new Map(),
    sculptUndoHistory:[],sculptRedoHistory:[],editHistory:[],activePointers:new Map(),
    controls:{enabled:true},sculptCursor:new T.Object3D(),hasEdits:true,sculptMode:false,
    setSelection(m){this.selectedObject=m;},onSceneChange(){},onEditChange(){},describeEditState(){}
  });
  view.prepareEditableMeshes();
  a.userData.scultaMask=new Float32Array(a.geometry.attributes.position.count).fill(1);
  const original=a.geometry,ids=new Uint8Array(a.geometry.index.count/3).fill(1);
  regions.set(a.geometry,{ids,selected:1,hidden:new Set(),only:false});
  const job=view.captureRemesh(true);
  const result=runRemesh(engine,job.parts,16,20000,true);
  const livePosition=a.geometry.attributes.position.array;
  const savedX=livePosition[0];livePosition[0]=savedX+.02;
  assert.throws(()=>view.applyRemesh(job,result),/positions.*changed.*preview/i);
  assert.equal(livePosition[0],Math.fround(savedX+.02));
  assert.deepEqual(root.children,[a,b]);livePosition[0]=savedX;
  const liveIndex=a.geometry.index.array,savedIndex=liveIndex[0];liveIndex[0]=liveIndex[1];
  assert.throws(()=>view.applyRemesh(job,result),/triangle indices.*changed.*preview/i);
  assert.deepEqual(root.children,[a,b]);liveIndex[0]=savedIndex;
  assert.ok(Math.abs(result.volume-1.5)<1e-5);
  a.userData.scultaMask[0]=.25;
  assert.throws(()=>view.applyRemesh(job,result),/mask.*changed.*preview/i);
  assert.deepEqual(root.children,[a,b]);
  a.userData.scultaMask[0]=1;
  ids[0]=2;
  assert.throws(()=>view.applyRemesh(job,result),/face set.*changed.*preview/i);
  assert.deepEqual(root.children,[a,b]);
  ids[0]=1;
  assert.throws(()=>view.applyRemesh(job,{...result,normals:new Float32Array(9)}),/invalid normal buffers/i);
  assert.throws(()=>view.applyRemesh(job,{...result,renderBounds:{min:[0,0,0],max:[1,1,1],center:[0,NaN,0],radius:1}}),/invalid render bounds/i);
  const invalidMask=new Float32Array(result.positions.length/3).fill(.5);invalidMask[0]=NaN;
  assert.throws(()=>view.applyRemesh(job,{...result,mask:invalidMask}),/invalid sculpt mask/i);
  assert.throws(()=>view.applyRemesh(job,{...result,mask:new Float32Array(1)}),/invalid sculpt mask/i);
  assert.throws(()=>view.applyRemesh(job,{...result,faceIds:Uint8Array.of(1)}),/invalid face set/i);
  assert.throws(()=>view.applyRemesh(job,{...result,faceIds:Float32Array.from(result.faceIds)}),/invalid face set/i);
  assert.equal(view.editHistory.length,0);
  assert.deepEqual(root.children,[a,b]);
  const history=view.editHistory.length;
  for(const renderBounds of [
    {min:[0,0,0],max:[0,0,0],center:[0,0,0],radius:100},
    {min:[-10,-10,-10],max:[10,10,10],center:[0,0,0],radius:0},
  ]){
    assert.throws(()=>view.applyRemesh(job,{...result,renderBounds}),/invalid render bounds/i);
    assert.deepEqual(root.children,[a,b]);
    assert.equal(view.editHistory.length,history);
  }
  assert.deepEqual(root.children,[a,b]);
  view.applyRemesh(job,result);
  assert.equal(root.children.length,1);
  assert.equal(view.selectedObject.position.x,2);
  assert.ok(view.undoEdit());
  assert.deepEqual(root.children,[a,b]);
  assert.equal(view.selectedObject,a);
  assert.equal(a.geometry,original);
  assert.equal(a.userData.scultaMask[0],1);
  assert.equal(view.hasEdits,true);
  assert.equal(view.stepHistory("redo"),"viewport");
  assert.equal(root.children.length,1);
  assert.equal(view.stepHistory("undo"),"viewport");
  assert.deepEqual(root.children,[a,b]);
  a.position.y=5;
  assert.throws(()=>view.applyRemesh(job,result),/changed/i);
  assert.deepEqual(root.children,[a,b]);
});

test('fine preset stays within the triangle limit and rejects open sheets',()=>{
  const fine=runRemesh(engine,[box()],40,20000);
  checkSurface(fine);
  assert.equal(fine.indices.length/3,19200);
  assert.throws(()=>runRemesh(engine,[{positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:[0,1,2]}],16,10000),/solid/);
});
test('preflight bounds memory for pathological scanline workloads',()=>{
  const part={positions:new Float32Array([0,0,0,1,1,1,1,0,1]),indices:Array(30000).fill([0,1,2]).flat()};
  assert.throws(()=>planRemesh([part],40,20000),/memory/i);
});

test('voxel transfer projects soft mask weights and preserves distinct face sets on a closed block',()=>{
  const part=box();
  part.mask=Float32Array.from({length:part.positions.length/3},(_,i)=>(part.positions[i*3]+1)/2);
  part.faceIds=Uint8Array.from({length:12},(_,i)=>1+Math.floor(i/2));
  const result=runRemesh(engine,[part],16,20000);
  assert.equal(result.mask.length,result.positions.length/3);
  assert.equal(result.faceIds.length,result.indices.length/3);
  assert.equal(new Set(result.faceIds).size,6);
  assert.ok(result.mask.every((v,i)=>Math.abs(v-(result.positions[i*3]+1)/2)<0.04));
});

const {runFittedRemesh,restoreDetail}=await import('../app/src/main/assets/js/remesh-core.mjs');
const {createSurfaceProjection,nearestSurfacePlane}=await import('../app/src/main/assets/js/region-transfer.mjs');
const {mergeVertices}=await import('../app/src/main/assets/vendor/three/examples/jsm/utils/BufferGeometryUtils.js');
function drum(){
  let g=new T.CylinderGeometry(1,1,2,48);g.deleteAttribute('uv');g.deleteAttribute('normal');g=mergeVertices(g,1e-5);
  return {positions:new Float32Array(g.attributes.position.array),indices:new Uint32Array(g.index.array)};
}
const drift=(part,mesh)=>{
  const c=createSurfaceProjection([part]);let sum=0,n=0;
  for(let i=0;i<mesh.indices.length;i+=30){
    const m=[0,1,2].map(j=>(mesh.positions[3*mesh.indices[i]+j]+mesh.positions[3*mesh.indices[i+1]+j]+mesh.positions[3*mesh.indices[i+2]+j])/3);
    sum+=Math.hypot(...m.map((v,j)=>v-nearestSurfacePlane(c,m,1).point[j]));n++;
  }
  return sum/n;
};
test('finer grids follow the shape better and keep-detail brings back hard rims',()=>{
  const part=drum(),coarse=runRemesh(engine,[part],24,80000),fine=runRemesh(engine,[part],64,80000),sharp=runRemesh(engine,[part],64,80000,true,{detail:true});
  assert.ok(drift(part,fine)<drift(part,coarse)/2);
  assert.ok(drift(part,sharp)<drift(part,fine)/2,`${drift(part,sharp)} vs ${drift(part,fine)}`);
  checkSurface(sharp);
});
test('a result over budget is thinned while staying closed, or refused',async()=>{
  const part=drum(),mesh=await runFittedRemesh(engine,[part],96,80000,true,{detail:true});
  const plain=await runFittedRemesh(engine,[part],24,80000),direct=runRemesh(engine,[part],24,80000);
  delete plain.boundary.decodeMs;assert.ok(plain.boundary.transport??plain.boundary);for(const key of Object.keys(direct))if(key!=='boundary')assert.deepEqual(plain[key],direct[key],key);
  assert.ok(mesh.rawTriangles>80000&&mesh.indices.length/3<=80000);
  checkSurface(mesh);
  assert.ok(Math.abs(mesh.volume/mesh.originalVolume-1)<.01);
  let g=new T.TorusKnotGeometry(1,.35,120,16);g.deleteAttribute('uv');g.deleteAttribute('normal');g=mergeVertices(g,1e-5);
  const knot={positions:new Float32Array(g.attributes.position.array),indices:new Uint32Array(g.index.array)};
  await assert.rejects(runFittedRemesh(engine,[knot],64,1000,true),/without losing detail/);
  const flat=runRemesh(engine,[part],16,20000);assert.equal(restoreDetail([part],flat,.1),flat);
});

// Position and index data of one mesh in a bundled model.
async function bundled(name){
  const b=await readFile(new URL(`../app/src/main/assets/models/${name}.glb`,import.meta.url)),size=b.readUInt32LE(12),doc=JSON.parse(b.subarray(20,20+size)),bin=b.subarray(28+size),positions=[],indices=[];
  const read=(id,n)=>{const a=doc.accessors[id],v=doc.bufferViews[a.bufferView],wide={5126:4,5125:4,5123:2}[a.componentType],at=(v.byteOffset??0)+(a.byteOffset??0),step=v.byteStride??n*wide;
    return Array.from({length:a.count*n},(_,i)=>{const o=at+Math.floor(i/n)*step+i%n*wide;return a.componentType===5126?bin.readFloatLE(o):wide===4?bin.readUInt32LE(o):bin.readUInt16LE(o);});};
  for(const p of doc.meshes[0].primitives){const base=positions.length/3;positions.push(...read(p.attributes.POSITION,3));indices.push(...read(p.indices,1).map(i=>i+base));}
  return {positions:new Float32Array(positions),indices:new Uint32Array(indices)};
}
test('open shells, loose pieces and thin sheets are rebuilt as closed solids',async()=>{
  const open=box();open.indices=Array.from(open.indices).slice(6);
  const capped=runRemesh(engine,[open],40,20000,true,{detail:true});checkSurface(capped);
  assert.ok(capped.closed&&Math.abs(capped.volume-8)<.25,`${capped.volume}`);
  assert.equal(runRemesh(engine,[box()],40,20000).closed,undefined);
  // One mesh made of a block and a loose block.
  const [a,b]=[box(),box(5)],loose={positions:new Float32Array([...a.positions,...b.positions]),indices:[...a.indices,...Array.from(b.indices,i=>i+a.positions.length/3)]};
  const two=runRemesh(engine,[loose],40,20000,true,{detail:true});checkSurface(two);assert.ok(Math.abs(two.volume-16)<.8,`${two.volume}`);
  // A bent sheet has no inside, so it gets a thickness instead of vanishing or flattening.
  const sheet=runRemesh(engine,[{positions:new Float32Array([-1,-1,0,1,-1,0,1,1,0,-1,1,0,1,-1,1,1,1,1]),indices:[0,1,2,0,2,3,1,4,5,1,5,2]}],24,20000,true,{detail:true});
  checkSurface(sheet);assert.ok(sheet.volume>.3&&sheet.volume<1.2,`${sheet.volume}`);
});
test('the bundled castle and fridge remesh on coarse and finest grids',async()=>{
  const castle=await bundled('medieval-castle');
  for(const [part,cells] of [[castle,24],[castle,128],[await bundled('kitchen-fridge'),40]]){
    const mesh=await runFittedRemesh(engine,[part],cells,80000,true,{detail:true});
    checkSurface(mesh);assert.ok(mesh.closed&&mesh.indices.length/3<=80000);
  }
});
