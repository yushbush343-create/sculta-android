import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSculptConnectivity } from '../app/src/main/assets/js/sculpt-connectivity.mjs';
const p=[0,0,0, 1,0,0, 0,1,0, 0,0,1, 0,-1,0];
test('opposite half edges pair and boundary edges remain unpaired',()=>{
 const t=buildSculptConnectivity(p,[0,1,2,1,0,3]);
 assert.equal(t.twin[0],3); assert.equal(t.twin[3],0);
 assert.equal(t.twin[1],-1); assert.equal(t.boundaryCount,4);
 assert.deepEqual([...t.vertexFaces[0]],[0,1]);
});
test('closed tetrahedron has no boundary',()=>{
 const t=buildSculptConnectivity(p,[0,2,1,0,1,3,1,2,3,2,0,3]);
 assert.equal(t.boundaryCount,0); assert.ok(t.twin.every(x=>x>=0));
});
test('rejects nonmanifold edges and inconsistent winding',()=>{
 assert.throws(()=>buildSculptConnectivity(p,[0,1,2,1,0,3,0,1,4]),/non.manifold/i);
 assert.throws(()=>buildSculptConnectivity(p,[0,1,2,0,1,3]),/winding/i);
});
test('rejects zero area and duplicate faces',()=>{
 assert.throws(()=>buildSculptConnectivity(p,[0,2,4]),/area/i);
 assert.throws(()=>buildSculptConnectivity(p,[0,1,2,2,1,0]),/duplicate/i);
});
test('rejects disconnected vertex fans',()=>{
 assert.throws(()=>buildSculptConnectivity(p,[0,1,2,0,3,4]),/fan/i);
});
test('fan traversal handles either starting face of an open fan and still rejects two closed fans sharing only a vertex',()=>{
 const open=[0,0,0,1,0,0,0,1,0,-1,0,0,0,-1,0];
 const winding=[0,2,3,0,1,2,0,3,4];
 const t=buildSculptConnectivity(open,winding);
 assert.deepEqual(t.vertexFaces[0],[0,1,2]);
 assert.equal(t.boundaryCount,5);
 const closed=[0,0,0,1,0,0,0,1,0,0,0,1,-1,0,0,0,-1,0,0,0,-1];
 assert.throws(()=>buildSculptConnectivity(closed,
   [0,2,1,0,1,3,1,2,3,2,0,3,0,5,4,0,4,6,4,5,6,5,0,6]),/Disconnected vertex fan/);
});

test('first-seen edge slots pair exactly the reversed corners without changing boundary order',()=>{
 const pts=[0,0,0, 1,0,0, 0,1,0, 1,1,0, 2,0,0, 2,1,0];
 const indices=new Uint32Array([1,4,3, 0,1,2, 2,1,3, 3,4,5]);
 const topology=buildSculptConnectivity(pts,indices);
 assert.deepEqual([...topology.twin],[-1,9,7, -1,6,-1, 4,2,-1, 1,-1,-1]);
 assert.equal(topology.boundaryCount,6);
 assert.deepEqual(topology.vertexFaces[1],[0,1,2]);
 assert.throws(()=>buildSculptConnectivity(pts,new Uint32Array([1,4,3,1,4,2])),/inconsistent face winding/i);
});
