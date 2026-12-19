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
