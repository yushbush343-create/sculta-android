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
