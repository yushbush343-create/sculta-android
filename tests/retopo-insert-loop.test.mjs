import test from 'node:test';
import assert from 'node:assert/strict';
import * as retopo from '../app/src/main/assets/js/retopo.mjs';
import {buildSculptConnectivity} from '../app/src/main/assets/js/sculpt-connectivity.mjs';

const strip={points:[[0,0,0],[1,0,0],[2,0,0],[0,1,0],[1,1,0],[2,1,0]],edges:[],faces:[[0,1,4,3],[1,2,5,4]]};

test('inserting a retopology loop shares midpoints across an open quad strip',()=>{
 const original=structuredClone(strip),cage=retopo.insertQuadLoop(strip,[1,4]);
 assert.equal(cage.faces.length,4);
 assert.equal(cage.points.length,9);
 assert.equal(retopo.inspect(cage).winding,0);
 assert.deepEqual(retopo.inspect(cage).pinched,[]);
 for(let x=0;x<=2;x++)assert.ok(cage.points.some(p=>p[0]===x&&p[1]===.5));
 assert.equal(retopo.inspect(cage).links.get('6,7')?.length,2);
 assert.deepEqual(strip,original);
});

test('inserting a loop around a closed cuboid stays manifold and stops before triangles',()=>{
 const points=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
 const input={points,edges:[],faces:[[0,3,2,1],[4,5,6,7],[0,1,5,4],[3,7,6,2],[0,4,7,3],[1,2,6,5]]};
 const cage=retopo.insertQuadLoop(input,[1,5]);
 assert.equal(cage.faces.length,10);
 const topology=buildSculptConnectivity(Float32Array.from(cage.points.flat()),Uint32Array.from(retopo.quadPanels(cage)));
 assert.equal(topology.boundaryCount,0);
 assert.equal(topology.vertexCount-topology.edges.length+topology.faces.length,2);
 const triangle={...strip,faces:[strip.faces[0],[1,2,4],[2,5,4]]};
 assert.throws(()=>retopo.insertQuadLoop(triangle,[0,3]),/triangle/i);
});

test('off-center loop insertion follows selected edge direction consistently across all crossed quads',()=>{
 const a=retopo.insertQuadLoop(strip,[0,3],.25),b=retopo.insertQuadLoop(strip,[3,0],.25);
 for(const [cage,y] of [[a,.25],[b,.75]]){
  const inserted=cage.points.slice(strip.points.length);
  assert.equal(inserted.length,3);
  assert.ok(inserted.every(point=>point[1]===y));
  assert.deepEqual(new Set(inserted.map(point=>point[0])),new Set([0,1,2]));
  assert.equal(retopo.inspect(cage).winding,0);
 }
 assert.throws(()=>retopo.insertQuadLoop(strip,[0,3],1),/placement|between/i);
});
