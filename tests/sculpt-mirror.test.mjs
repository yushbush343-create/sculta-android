import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAdaptiveMirror } from '../app/src/main/assets/js/sculpt-mirror.mjs';

const fixture=()=>({
 positions:Float32Array.from([1,0,0,2,0,0,2,1,0,1,1,0,-1,0,0,-2,0,0,-2,1,0,-1,1,0]),
 indices:Uint32Array.from([0,1,2,0,2,3,4,6,5,4,7,6]),
});
test('mirror pairing is deterministic, round-trips and does not change the mesh',()=>{
 const mesh=fixture(), a=buildAdaptiveMirror(mesh), b=buildAdaptiveMirror(mesh);
 assert.deepEqual(Array.from(a.partner),[4,5,6,7,0,1,2,3]);
 assert.deepEqual(Array.from(a.onPlane),Array(8).fill(0));assert.deepEqual(a,b);
 assert.deepEqual(mesh,fixture());
});
test('vertices on an offset mirror plane pair with themselves',()=>{
 const mesh={positions:Float32Array.from([3,1,0,3,0,0,3,1,1,3,2,0]),indices:Uint32Array.from([0,1,2,0,2,3])};
 const a=buildAdaptiveMirror(mesh,{axis:'y',offset:1});
 assert.deepEqual(Array.from(a.partner),[0,3,2,1]);assert.deepEqual(Array.from(a.onPlane),[1,0,1,0]);
});
test('missing and ambiguous mirror positions are rejected rather than guessed',()=>{
 const mesh=fixture();
 const moved={...mesh,positions:mesh.positions.slice()};moved.positions[12]-=.125;
 assert.throws(()=>buildAdaptiveMirror(moved),/missing mirrored vertex/i);
 const duplicate={...mesh,positions:Float32Array.from([...mesh.positions,-1,0,0])};
 assert.throws(()=>buildAdaptiveMirror(duplicate),/ambiguous mirrored vertex/i);
});
test('mirrored vertices alone cannot approve a mesh with a different mirrored diagonal or winding',()=>{
 const mesh=fixture(), left=Array.from(mesh.indices.slice(0,6));
 assert.throws(()=>buildAdaptiveMirror({...mesh,indices:Uint32Array.from([...left,4,7,5,5,7,6])}),/mirrored face connectivity/i);
 assert.throws(()=>buildAdaptiveMirror({...mesh,indices:Uint32Array.from([...left,4,5,6,4,6,7])}),/mirrored face connectivity/i);
});

import * as adaptive from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('one mirrored edit inserts both split vertices and preserves mirrored winding and attributes',()=>{
 const mesh=fixture();
 mesh.mask=new Float32Array(8);
 mesh.colors=Float32Array.from(Array.from({length:32},(_,i)=>i%4===3?.5:(i%4===0?1:0)));
 const out=adaptive.splitMirroredSculptEdge(mesh,0,2);
 assert.equal(out.positions.length/3,10);assert.equal(out.indices.length/3,8);
 const reflected=buildAdaptiveMirror(out);
 assert.equal(reflected.partner[8],9);assert.equal(reflected.partner[9],8);
 assert.deepEqual(Array.from(out.colors.slice(-8)),[1,0,0,.5,1,0,0,.5]);
 assert.deepEqual(out.positions.slice(0,24),mesh.positions);
 assert.equal(mesh.indices.length,12);
});

test('two-sided split with a masked counterpart leaves stable face IDs and both sides unchanged',()=>{
 const mesh={...fixture(),mask:Float32Array.from([0,0,0,0,0,0,0,1])};
 const local=new adaptive.SculptStableFaces(mesh);
 assert.throws(()=>local.splitPair(0,2,4,6),/masked face/i);
 assert.deepEqual(local.current(),mesh);
 assert.deepEqual(local.face(0),[0,1,2]);assert.deepEqual(local.face(3),[4,7,6]);
 assert.throws(()=>adaptive.splitMirroredSculptEdge(mesh,0,2),/masked face/i);
 assert.deepEqual(mesh.positions,fixture().positions);
});

test('paired splitting deliberately refuses edges sharing the mirror plane',()=>{
 const mesh={positions:Float32Array.from([0,0,0,1,0,0,0,1,0,-1,0,0]),indices:Uint32Array.from([0,1,2,0,2,3])};
 assert.throws(()=>adaptive.splitMirroredSculptEdge(mesh,0,1),/mirror plane/i);
 assert.equal(mesh.indices.length,6);
});

test('paired off-plane collapses retire both ends and preserve matched geometry and alpha',()=>{
 const mesh=fixture();
 mesh.colors=Float32Array.from(Array.from({length:32},(_,i)=>i%4===3?(i<4||i>=16&&i<20?.25:.75):0));
 const out=adaptive.collapseMirroredSculptEdge(mesh,0,1);
 assert.equal(out.positions.length/3,6);assert.equal(out.indices.length/3,2);
 assert.deepEqual(Array.from(out.positions.slice(0,3)),[1.5,0,0]);
 assert.deepEqual(Array.from(out.positions.slice(9,12)),[-1.5,0,0]);
 assert.equal(out.colors[3],.5);assert.equal(out.colors[15],.5);
 assert.deepEqual(Array.from(buildAdaptiveMirror(out).partner),[3,4,5,0,1,2]);
 assert.equal(mesh.positions.length,24);
});
test('counterpart mask or overlapping patches reject a paired collapse atomically',()=>{
 const mesh=fixture();mesh.mask=Float32Array.from([0,0,0,0,0,0,0,1]);
 const local=new adaptive.SculptStableFaces(mesh);
 assert.throws(()=>local.collapsePair(0,1,4,5),/masked face/i);
 assert.throws(()=>local.collapsePair(0,1,2,3),/overlap/i);
 assert.deepEqual(local.current(),mesh);
 assert.deepEqual(local.face(0),[0,1,2]);assert.deepEqual(local.face(3),[4,7,6]);
 assert.throws(()=>adaptive.collapseMirroredSculptEdge(mesh,0,1),/masked face/i);
});

test('mirrored adaptive brush selects paired splits and collapses with intact output symmetry',()=>{
 const mesh=fixture(), opt={center:[1.5,.5,0],radius:.39,targetLength:.42,maxOperations:4};
 const split=adaptive.tessellateMirroredSculptRegion(mesh,opt);
 assert.equal(split.operations,4);
 assert.equal(split.connectivityBuilds,2);
 assert.equal(split.mesh.positions.length/3,12);
 assert.doesNotThrow(()=>buildAdaptiveMirror(split.mesh));
 const collapse=adaptive.tessellateMirroredSculptRegion(mesh,{...opt,center:[1.5,0,0],radius:.2,targetLength:2,maxOperations:2});
 assert.equal(collapse.operations,2);
 assert.equal(collapse.mesh.positions.length/3,6);
 assert.doesNotThrow(()=>buildAdaptiveMirror(collapse.mesh));
});

test('mirrored adaptive brush never spends a one-sided budget or changes a masked counterpart',()=>{
 const mesh=fixture(), opt={center:[1.5,.5,0],radius:.3,targetLength:.42,maxOperations:2};
 for(const caps of [{maxOperations:1},{maxVertices:9},{maxTriangles:7}]){
  const out=adaptive.tessellateMirroredSculptRegion(mesh,{...opt,...caps});
  assert.equal(out.operations,0);assert.equal(out.mesh,mesh);assert.equal(out.budgetLimited,true);assert.equal(out.connectivityBuilds,1);
 }
 mesh.mask=Float32Array.from([0,0,0,0,1,0,0,0]);
 const out=adaptive.tessellateMirroredSculptRegion(mesh,opt);
 assert.equal(out.operations,0);assert.equal(out.mesh,mesh);
});

function quadrants(){
 const positions=[],indices=[];
 for(let region=0;region<4;region++){
  const sx=region&1?-1:1,sy=region&2?-1:1,b=region*4;
  for(const [x,y] of [[1,1],[2,1],[2,2],[1,2]])positions.push(sx*x,sy*y,0);
  if(sx*sy===1)indices.push(b,b+1,b+2,b,b+2,b+3);
  else indices.push(b,b+2,b+1,b,b+3,b+2);
 }
 return {positions:Float32Array.from(positions),indices:Uint32Array.from(indices)};
}
const axes={axes:[{axis:'x',offset:0},{axis:'y',offset:0}]};
test('two-axis symmetry splits or collapses all four partners without extra topology rebuilds',()=>{
 const mesh=quadrants();
 const split=adaptive.tessellateMirroredSculptRegion(mesh,{center:[1.5,1.5,0],radius:.3,targetLength:.42,maxOperations:4,mirror:axes});
 assert.equal(split.operations,4);assert.equal(split.mesh.positions.length/3,20);assert.equal(split.connectivityBuilds,2);
 assert.doesNotThrow(()=>buildAdaptiveMirror(split.mesh,{axis:'x'}));assert.doesNotThrow(()=>buildAdaptiveMirror(split.mesh,{axis:'y'}));
 const collapse=adaptive.tessellateMirroredSculptRegion(mesh,{center:[1.5,1,0],radius:.2,targetLength:2,maxOperations:4,mirror:axes});
 assert.equal(collapse.operations,4);assert.equal(collapse.mesh.positions.length/3,12);assert.equal(collapse.connectivityBuilds,2);
 assert.doesNotThrow(()=>buildAdaptiveMirror(collapse.mesh,{axis:'x'}));assert.doesNotThrow(()=>buildAdaptiveMirror(collapse.mesh,{axis:'y'}));
});
test('two-axis scheduling refuses partial edits and protects a masked fourth partner',()=>{
 const mesh=quadrants(), opts={center:[1.5,1.5,0],radius:.3,targetLength:.42,maxOperations:4,mirror:axes};
 for(const cap of [{maxOperations:3},{maxVertices:19},{maxTriangles:15}]){
  const out=adaptive.tessellateMirroredSculptRegion(mesh,{...opts,...cap});
  assert.equal(out.operations,0);assert.equal(out.mesh,mesh);assert.equal(out.budgetLimited,true);
 }
 mesh.mask=new Float32Array(16);mesh.mask[12]=1;
 const protectedMesh=adaptive.tessellateMirroredSculptRegion(mesh,opts);
 assert.equal(protectedMesh.operations,0);assert.equal(protectedMesh.mesh,mesh);
 assert.throws(()=>adaptive.tessellateMirroredSculptRegion(mesh,{...opts,mirror:{axes:[{axis:'x'},{axis:'x'}]}}),/distinct mirror axes/i);
});

function chartSeam(overlapping=false){
 const p=[1,0,0,2,0,0,2,1,0,1,1,0];
 const q=overlapping?p:[.5,0,0,1,0,0,1,1,0,.5,1,0];
 const positive=[...p,...q];
 const reflected=positive.map((v,i)=>i%3===0?-v:v);
 return {positions:Float32Array.from([...positive,...reflected]),
  indices:Uint32Array.from([0,1,2,0,2,3,4,5,6,4,6,7,8,10,9,8,11,10,12,14,13,12,15,14])};
}
test('mirror pairs coincident seam vertices only when their oriented face neighborhoods distinguish them',()=>{
 const mesh=chartSeam(),info=buildAdaptiveMirror(mesh);
 assert.deepEqual(Array.from(info.partner),Array.from({length:16},(_,i)=>i^8));
 assert.deepEqual(mesh,chartSeam());
});
test('indistinguishable overlapping mirror charts remain blocked',()=>{
 assert.throws(()=>buildAdaptiveMirror(chartSeam(true)),/ambiguous mirrored vertex/i);
});

test('three-axis symmetry edits a complete eight-sided orbit or leaves the mesh alone',()=>{
 const base=quadrants(),n=base.positions.length/3;
 const mesh={positions:Float32Array.from([
  ...base.positions.map((v,i)=>i%3===2?.65:v),
  ...base.positions.map((v,i)=>i%3===2?-.65:v)
 ]),indices:Uint32Array.from([...base.indices,...base.indices.map((v,i)=>n+base.indices[i%3===0?i:i%3===1?i+1:i-1])])};
 const configuration={axes:[{axis:'x'},{axis:'y'},{axis:'z'}]};
 const opts={center:[1.5,1.5,.65],radius:.3,targetLength:.42,maxOperations:8,mirror:configuration};
 const before=adaptive.tessellateMirroredSculptRegion(mesh,{...opts,maxOperations:7});
 assert.equal(before.operations,0);assert.equal(before.mesh,mesh);assert.equal(before.budgetLimited,true);
 const split=adaptive.tessellateMirroredSculptRegion(mesh,opts);
 assert.equal(split.operations,8);assert.equal(split.mesh.positions.length/3,n*2+8);
 assert.equal(split.connectivityBuilds,2);
 for(const {axis} of configuration.axes)assert.doesNotThrow(()=>buildAdaptiveMirror(split.mesh,{axis}));
 const mask=new Float32Array(n*2);mask[n*2-4]=1;
 const protectedResult=adaptive.tessellateMirroredSculptRegion({...mesh,mask},opts);
 assert.equal(protectedResult.operations,0);
});

test('a symmetric edge lying in the mirror plane can be split exactly once',()=>{
 const mesh={positions:Float32Array.of(0,0,0,0,1,0,-1,.5,0,1,.5,0),indices:Uint32Array.of(0,1,2,1,0,3)};
 const options={center:[0,.5,0],radius:.15,targetLength:.3,maxOperations:1,mirror:{axis:'x'}};
 const result=adaptive.tessellateMirroredSculptRegion(mesh,options);
 assert.equal(result.operations,1);
 assert.deepEqual(result.groupSizes,[1]);
 assert.deepEqual(Array.from(result.mesh.positions.slice(-3)),[0,.5,0]);
 const mirror=buildAdaptiveMirror(result.mesh);
 assert.equal(mirror.partner[4],4);
 const protectedMesh={...mesh,mask:Float32Array.of(0,0,1,0)};
 assert.equal(adaptive.tessellateMirroredSculptRegion(protectedMesh,options).mesh,protectedMesh);
});
