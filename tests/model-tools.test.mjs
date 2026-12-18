import test from 'node:test';
import assert from 'node:assert/strict';
import {editMesh} from '../app/src/main/assets/js/model-tools.mjs';
import {buildMeshTopology} from '../app/src/main/assets/js/mesh-edit-core.mjs';
const positions=[0,0,0, 1,0,0, 1,1,0, 0,1,0];
const indices=[0,1,2,0,2,3], uv=[0,0,1,0,1,1,0,1];
const square={positions,indices,uv};
const edit=(operation,ids,options={})=>editMesh(square,{operation,ids,...options});

test('loop slice shares diagonal intersection and interpolates UVs',()=>{
  const m=edit('loop',[0],{axis:0,fraction:.5});
  assert.equal(m.indices.length,18);
  assert.equal(m.positions.length,21);
  for(let i=0;i<7;i++) assert.deepEqual([...m.uv.slice(2*i,2*i+2)],[m.positions[i*3],m.positions[i*3+1]]);
  assert.deepEqual(indices,[0,1,2,0,2,3]);
});
test('knife links edge midpoints, splits both sides and rejects disconnected pairs',()=>{
  const m=edit('knife',[0,2],{fraction:.5});
  assert.equal(m.indices.length,15);
  assert.ok(buildMeshTopology(m.positions,m.indices).edges.some(e=>e.a===4&&e.b===5));
  assert.throws(()=>edit('knife',[0,3]),/same triangle/);
});
test('dissolve a vertex and triangulate its closed ring',()=>{
  const m=editMesh({positions:[...positions,.5,.5,0],indices:[0,1,4,1,2,4,2,3,4,3,0,4],uv:[...uv,.5,.5]},
    {operation:'dissolve',ids:[4]});
  assert.equal(m.positions.length,12);
  assert.equal(m.indices.length,6);
  assert.deepEqual([...m.uv],uv);
  assert.throws(()=>edit('dissolve',[0]));
});
test('merge respects UV seams and rejects a collapse of the entire mesh',()=>{
  const split={positions:[...positions,0,0,0],indices:[0,1,2,4,2,3],uv:[...uv,0,0]};
  const op={operation:'merge',ids:[0,4],distance:.01};
  assert.equal(editMesh(split,op).positions.length,12);
  split.uv[8]=1;
  assert.throws(()=>editMesh(split,op),/UV/);
  assert.throws(()=>editMesh({positions,indices},{...op,ids:[0,1,2,3],distance:4}));
});
test('bridge disjoint boundary edges and fill a missing tetrahedron face',()=>{
  const m=editMesh({positions:[0,0,0,1,0,0,0,-1,0,1,1,0,0,1,0,0,2,0],indices:[0,1,2,3,4,5]},
    {operation:'bridge',ids:[0,3]});
  assert.equal(m.indices.length,12);
  const cap=editMesh({positions:[0,0,0,1,0,0,0,1,0,0,0,1],indices:[0,1,3,1,2,3,2,0,3]},
    {operation:'fill',ids:[0]});
  assert.ok(buildMeshTopology(cap.positions,cap.indices).edges.every(e=>e.faces.length===2));
  assert.throws(()=>edit('fill',[2]));
});
test('snap and proportional move affect only intended vertices',()=>{
  const m=edit('snap',[2],{distance:.6});
  assert.equal(m.positions[6],Math.fround(1.2));
  const moved=edit('soft',[0],{distance:1.2,delta:[0,0,1]});
  assert.equal(moved.positions[2],1);
  assert.ok(moved.positions[5]>0&&moved.positions[5]<1);
  assert.equal(moved.positions[8],0);
});
test('repair winding and reject invalid triangles',()=>{
  const m=editMesh({...square,indices:[0,1,2,0,3,2]},{operation:'normals'});
  assert.deepEqual([...m.indices],[0,1,2,0,2,3]);
  assert.throws(()=>edit('snap',[1],{distance:4}));
  assert.throws(()=>editMesh({...square,indices:[0,1,2,2,1,0]},{operation:'normals'}));
});
test('reject a bridge that reuses an existing edge and a cap over a flat sheet',()=>{
  assert.throws(()=>edit('fill',[0]));
  assert.throws(()=>edit('bridge',[0,3]));
});
test('reject merging two shells at just one point',()=>{
  assert.throws(()=>editMesh({positions:[0,0,0,1,0,0,0,1,0, 0,0,0,-1,0,0,0,-1,0],
    indices:[0,1,2,3,4,5]},{operation:'merge',ids:[0,3],distance:.01}),/fan/);
});
test('repair outward winding of an inverted tetrahedron',()=>{
  const m=editMesh({positions:[0,0,0,1,0,0,0,1,0,0,0,1],indices:[0,3,1,1,3,2,2,3,0,0,1,2]},{operation:'normals'});
  assert.deepEqual([...m.indices],[0,1,3,1,2,3,2,0,3,0,2,1]);
});

test('cleanup removes duplicate and collapsed faces and orphan points without welding UV seams',()=>{
 const input={positions:[...positions,0,0,0,9,9,9],indices:[...indices,2,1,0,0,0,1,4,1,2],uv:[...uv,0,0,1,1]};
 const result=editMesh(input,{operation:'cleanup'});
 assert.deepEqual([...result.indices],indices);
 assert.deepEqual([...result.uv],uv);
 assert.deepEqual([...result.positions],positions);
 input.uv[8]=.5;
 assert.equal(editMesh(input,{operation:'cleanup'}).positions.length,15);
});

test('separate non-manifold junctions without dropping triangles',()=>{
 const result=editMesh({positions:[...positions,0,0,1],indices:[...indices,0,2,4],uv:[...uv,1,1]},{operation:'separate'});
 assert.equal(result.indices.length,9);
 assert.ok(result.topology.edges.every(e=>e.faces.length<=2));
 assert.equal(result.uv.length,result.positions.length/3*2);
});
