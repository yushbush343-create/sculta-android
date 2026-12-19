import test from 'node:test';
import assert from 'node:assert/strict';
import { splitSculptEdge } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
import { buildSculptConnectivity } from '../app/src/main/assets/js/sculpt-connectivity.mjs';
const square=()=>({positions:new Float32Array([0,0,0,1,0,0,1,1,0,0,1,0]),indices:new Uint32Array([0,1,2,0,2,3])});
test('split interior edge preserves winding, boundary and input',()=>{
 const mesh=square(), before=mesh.positions.slice(); const out=splitSculptEdge(mesh,0,2);
 assert.deepEqual(out.positions.slice(12),new Float32Array([.5,.5,0])); assert.equal(out.indices.length,12); assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,4); assert.deepEqual(mesh.positions,before); assert.equal(mesh.indices.length,6);
});
test('split boundary edge and interpolate vertex mask',()=>{
 const mesh=square(); mesh.mask=new Float32Array([0,1,0,0]); const out=splitSculptEdge(mesh,0,1);
 assert.equal(out.indices.length,9); assert.equal(out.mask[4],.5); assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,5);
});
test('reject nonexistent edges and unsupported attributes',()=>{
 assert.throws(()=>splitSculptEdge(square(),1,3)); assert.throws(()=>splitSculptEdge({...square(),uv:new Float32Array(8)},0,1));
});

import { collapseSculptEdge } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('collapse boundary edge compacts mesh and preserves mask',()=>{
 const mesh=square(); mesh.mask=new Float32Array([0,1,0,0]); const out=collapseSculptEdge(mesh,0,1);
 assert.equal(out.positions.length,9); assert.equal(out.indices.length,3); assert.equal(out.mask[0],.5); assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,3); assert.equal(mesh.positions.length,12);
});
test('reject boundary pinch, nonexistent edge and tetrahedron collapse',()=>{
 assert.throws(()=>collapseSculptEdge(square(),0,2)); assert.throws(()=>collapseSculptEdge(square(),1,3));
 assert.throws(()=>collapseSculptEdge({positions:new Float32Array([0,0,0,1,0,0,0,1,0,0,0,1]),indices:new Uint32Array([0,2,1,0,1,3,1,2,3,2,0,3])},0,1));
});

test('collapse rejects a midpoint that flips a surviving triangle',()=>{
 const mesh={positions:new Float32Array([0,0,0,4,0,0,1,1,0,1,-1,0]),indices:new Uint32Array([0,1,2,0,2,3])};
 assert.throws(()=>collapseSculptEdge(mesh,0,1),/invert or degenerate/);
});
test('split then collapse a boundary segment retains valid connectivity',()=>{
 const split=splitSculptEdge(square(),0,1);const out=collapseSculptEdge(split,0,4);assert.equal(out.indices.length,6);assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,4);
});
