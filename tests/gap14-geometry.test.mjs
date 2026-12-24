import test from 'node:test';
import assert from 'node:assert/strict';
import * as geo from '../app/src/main/assets/js/ai-geometry.mjs';
const tetra={positions:[0,0,0,1,0,0,0,1,0,0,0,1],indices:[0,2,1,0,1,3,0,3,2,1,2,3]};
test('closed oriented tetrahedron has no bad edges or isolated vertices',()=>{
  const m=geo.diagnoseMesh(tetra);
  assert.equal(m.boundaryEdges,0);assert.equal(m.nonManifoldEdges,0);assert.equal(m.windingEdges,0);
  assert.equal(m.degenerateTriangles,0);assert.equal(m.connectedComponents,1);
  assert.equal(m.disconnectedVertexFans,0);
});
test('degeneracy, duplicate faces, boundary, non-manifold edges and isolated vertices are counted',()=>{
  const m=geo.diagnoseMesh({positions:[...tetra.positions,2,0,0,2,4,0],indices:[...tetra.indices,0,1,2,0,1,4]});
  assert.equal(m.duplicateTriangles,1);assert.equal(m.degenerateTriangles,1);
  assert.ok(m.nonManifoldEdges>0);assert.equal(m.isolatedVertices,1);
});
test('triangles sharing just one point create disconnected fans and components',()=>{
  const m=geo.diagnoseMesh({positions:[0,0,0,1,0,0,0,1,0,0,-1,0,-1,0,0],indices:[0,1,2,0,3,4]});
  assert.equal(m.disconnectedVertexFans,1);
  assert.equal(m.connectedComponents,2);
});
test('repair removes duplicate and degenerate triangles and compacts unreferenced attributes',()=>{
  const p={positions:[...tetra.positions,2,0,0,3,0,0],indices:[...tetra.indices,0,1,2,0,1,4],colors:new Array(18).fill(.7)};
  const clean=geo.repairMesh(p);
  assert.deepEqual(clean.mesh.positions,tetra.positions);
  assert.deepEqual(clean.mesh.indices,tetra.indices);
  assert.deepEqual(clean.mesh.colors,new Array(12).fill(.7));
  assert.equal(clean.after.degenerateTriangles,0);assert.equal(clean.after.duplicateTriangles,0);
  assert.equal(clean.after.boundaryEdges,0);assert.equal(clean.before.nonManifoldEdges>0,true);
  assert.equal(p.indices.length,18); // non-destructive
});
test('nonfinite positions and out-of-range indices are rejected',()=>{
  assert.throws(()=>geo.diagnoseMesh({positions:[0,0,NaN],indices:[]}),/finite/);
  assert.throws(()=>geo.diagnoseMesh({positions:tetra.positions,indices:[0,1,4]}),/index/i);
});
test('detects intersections between nonadjacent triangles and explicitly bounds larger scans',()=>{
  const data={positions:[-1,0,-1,1,0,-1,0,0,1,0,-1,0,0,1,0,0,1,2],indices:[0,1,2,3,4,5]};
  const hit=geo.diagnoseMesh(data);
  assert.equal(hit.intersectionPairs,1);
  assert.equal(hit.intersectionsChecked,true);
  const many={positions:[...tetra.positions],indices:Array.from({length:2001},(_,i)=>[0,1,2]).flat()};
  assert.equal(geo.diagnoseMesh(many).intersectionsChecked,false);
});
test('coplanar intersecting disjoint triangles are detected',()=>{
  const d={positions:[0,0,0,3,0,0,0,3,0,1,0.1,0,2,0.1,0,1,1,0],indices:[0,1,2,3,4,5]};
  assert.equal(geo.diagnoseMesh(d).intersectionPairs,1);
});
test('selected geometry repair produces a separate copy and does not mutate source attributes',async()=>{
  const T=await import('three');
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([...tetra.positions,2,0,0],3));
  g.setIndex([...tetra.indices,0,1,2,0,1,4]);
  const mesh=new T.Mesh(g,new T.MeshStandardMaterial());
  mesh.name='Damaged';
  const data=geo.selectedMeshData(mesh);
  const repair=geo.repairMesh(data);
  assert.equal(repair.after.triangles,4);
  assert.equal(mesh.geometry.index.count,18);
  assert.equal(repair.mesh.name,'Damaged repaired');
  mesh.material.map=new T.Texture();
  assert.throws(()=>geo.selectedMeshData(mesh,{repair:true}),/material|texture/i);
});
const openCube={positions:[0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1],indices:[0,2,1,0,3,2,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]};
test('conservative native cap closes one planar loop without changing source vertices or colors',async()=>{
  const data={...openCube,colors:Array(24).fill(.5)};
  const r=await geo.fillSingleHole(data);
  assert.equal(r.before.boundaryEdges,4);
  assert.equal(r.after.boundaryEdges,0);
  assert.equal(r.after.windingEdges,0);
  assert.equal(r.after.intersectionPairs,0);
  assert.equal(r.addedTriangles,2);
  assert.deepEqual(r.mesh.positions,data.positions);
  assert.deepEqual(r.mesh.colors,data.colors);
  assert.equal(data.indices.length,30);
});
test('cap refuses UV or rig buffers, warped rims, and multiple boundary loops',async()=>{
  await assert.rejects(()=>geo.fillSingleHole({...openCube,uvs:Array(16).fill(0)}),/UV|attribute/i);
  const warped={...openCube,positions:openCube.positions.slice()};warped.positions[6*3+2]=1.3;
  await assert.rejects(()=>geo.fillSingleHole(warped),/planar/i);
  await assert.rejects(()=>geo.fillSingleHole({...openCube,indices:openCube.indices.slice(6)}),/one boundary/i);
});
