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
 assert.throws(()=>splitSculptEdge(square(),1,3)); assert.throws(()=>splitSculptEdge({...square(),uv:new Float32Array(8)},0,1),/unsupported topology attributes/i);
});

import { collapseSculptEdge } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('collapse boundary edge compacts mesh and preserves mask',()=>{
 const mesh=square(); mesh.mask=new Float32Array([0,1,0,0]); const out=collapseSculptEdge(mesh,0,1);
 assert.equal(out.positions.length,9); assert.equal(out.indices.length,3); assert.equal(out.mask[0],.5); assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,3); assert.equal(mesh.positions.length,12);
});
test('reject boundary pinch, nonexistent edge and tetrahedron collapse',()=>{
 assert.throws(()=>collapseSculptEdge(square(),0,2),/interior collapse touches boundary/i); assert.throws(()=>collapseSculptEdge(square(),1,3),/edge does not exist/i);
 assert.throws(()=>collapseSculptEdge({positions:new Float32Array([0,0,0,1,0,0,0,1,0,0,0,1]),indices:new Uint32Array([0,2,1,0,1,3,1,2,3,2,0,3])},0,1),/duplicate (face|triangle)/i);
});

test('collapse rejects a midpoint that flips a surviving triangle',()=>{
 const mesh={positions:new Float32Array([0,0,0,4,0,0,1,1,0,1,-1,0]),indices:new Uint32Array([0,1,2,0,2,3])};
 assert.throws(()=>collapseSculptEdge(mesh,0,1),/invert or degenerate/);
});
test('split then collapse a boundary segment retains valid connectivity',()=>{
 const split=splitSculptEdge(square(),0,1);const out=collapseSculptEdge(split,0,4);assert.equal(out.indices.length,6);assert.equal(buildSculptConnectivity(out.positions,out.indices).boundaryCount,4);
});

import { flipSculptEdge } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('flip interior diagonal without changing vertex attributes or boundary',()=>{
 const mesh=square(); mesh.mask=new Float32Array([0,.2,.4,1]); const out=flipSculptEdge(mesh,0,2); const t=buildSculptConnectivity(out.positions,out.indices);
 assert.equal(t.boundaryCount,4);assert.ok(t.edges.some(e=>e.a===1&&e.b===3));assert.ok(!t.edges.some(e=>e.a===0&&e.b===2));assert.deepEqual(out.mask,mesh.mask);assert.deepEqual(out.positions,mesh.positions);
});
test('flip rejects boundary and concave quadrilateral',()=>{
 assert.throws(()=>flipSculptEdge(square(),0,1)); const mesh=square();mesh.positions.set([.2,.2,0],6);assert.throws(()=>flipSculptEdge(mesh,0,2));
});

import { relaxSculptMesh } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('tangential relaxation moves irregular interior vertex while preserving boundary and mask',()=>{
 const mesh={positions:new Float32Array([0,0,0,1,0,0,1,1,0,0,1,0,.2,.4,0]),indices:new Uint32Array([0,1,4,1,2,4,2,3,4,3,0,4]),mask:new Float32Array(5)};
 const out=relaxSculptMesh(mesh,1);assert.deepEqual(out.positions.slice(0,12),mesh.positions.slice(0,12));assert.deepEqual(out.positions.slice(12),new Float32Array([.5,.5,0]));mesh.mask[4]=1;assert.deepEqual(relaxSculptMesh(mesh,1).positions,mesh.positions);
});

import { tessellateSculptRegion } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('local tessellation splits long edges within budget and leaves distant region unchanged',()=>{
 const mesh=square(); const out=tessellateSculptRegion(mesh,{center:[.5,.5,0],radius:.3,targetLength:.6,maxOperations:1});
 assert.equal(out.operations,1);assert.equal(out.mesh.positions.length,15);assert.equal(out.mesh.indices.length,12);assert.equal(mesh.positions.length,12);
 const far=tessellateSculptRegion(mesh,{center:[10,10,0],radius:.3,targetLength:.6,maxOperations:2});assert.equal(far.operations,0);assert.deepEqual(far.mesh.indices,mesh.indices);
});
test('local tessellation respects protected vertices and rejects invalid budgets',()=>{
 const mesh=square();mesh.mask=new Float32Array(4).fill(1);const options={center:[.5,.5,0],radius:2,targetLength:.3,maxOperations:2};assert.equal(tessellateSculptRegion(mesh,options).operations,0);assert.throws(()=>tessellateSculptRegion(mesh,{...options,maxOperations:-1}));
});

test('local tessellation collapses a short boundary edge',()=>{
 const mesh=square();mesh.positions[3]=.1;const out=tessellateSculptRegion(mesh,{center:[.05,0,0],radius:.1,targetLength:1,maxOperations:1});assert.equal(out.operations,1);assert.equal(out.mesh.positions.length,9);assert.equal(buildSculptConnectivity(out.mesh.positions,out.mesh.indices).boundaryCount,3);
});

import { improveSculptEdges } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('quality pass flips a poor diagonal but leaves equal quality square alone',()=>{
 const mesh=square();mesh.positions.set([2,1,0],6);const opts={center:[.5,.5,0],radius:3,maxOperations:2};
 const out=improveSculptEdges(mesh,opts);assert.equal(out.operations,1);assert.ok(buildSculptConnectivity(out.mesh.positions,out.mesh.indices).edges.some(e=>e.a===1&&e.b===3));assert.equal(improveSculptEdges(square(),opts).operations,0);
});
test('quality pass protects masks and distant regions',()=>{
 const mesh=square();mesh.positions.set([2,1,0],6);const opts={center:[.5,.5,0],radius:3,maxOperations:2};mesh.mask=new Float32Array([0,1,0,0]);assert.equal(improveSculptEdges(mesh,opts).operations,0);delete mesh.mask;assert.equal(improveSculptEdges(mesh,{...opts,center:[100,0,0]}).operations,0);
});

import { SculptTopologyHistory } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('topology history restores exact buffers and isolates caller mutations',()=>{
 const mesh=square(), h=new SculptTopologyHistory(mesh);const split=splitSculptEdge(mesh,0,2);h.commit(split);split.positions[0]=99;assert.equal(h.current().positions[0],0);assert.deepEqual(h.undo().indices,mesh.indices);assert.equal(h.redo().positions.length,15);h.undo();h.commit(splitSculptEdge(mesh,0,1));assert.equal(h.redo(),null);
});
test('invalid topology commit is atomic and history is bounded',()=>{
 const mesh=square(),h=new SculptTopologyHistory(mesh,1);assert.throws(()=>h.commit({...mesh,indices:new Uint32Array([0,0,1])}));assert.deepEqual(h.current().indices,mesh.indices);h.commit(splitSculptEdge(mesh,0,1));h.commit(splitSculptEdge(mesh,0,2));assert.ok(h.undo());assert.equal(h.undo(),null);
});

test('history byte budget evicts oldest snapshots and rejects oversized current mesh atomically',()=>{
 const mesh=square(), split=splitSculptEdge(mesh,0,2),h=new SculptTopologyHistory(mesh,8,179);h.commit(split);assert.equal(h.undo(),null);assert.equal(h.retainedBytes,108);assert.equal(h.current().positions.length,15);const larger=splitSculptEdge(split,0,1);const tiny=new SculptTopologyHistory(mesh,8,80);assert.throws(()=>tiny.commit(larger));assert.deepEqual(tiny.current().indices,mesh.indices);
});

test('adaptive pass reports connectivity builds and reuses validated candidate topology',()=>{
 const out=tessellateSculptRegion(square(),{center:[.5,.5,0],radius:.3,targetLength:.6,maxOperations:1});assert.equal(out.operations,1);assert.equal(out.connectivityBuilds,1);
 const mesh=square();mesh.positions.set([2,1,0],6);const flip=improveSculptEdges(mesh,{center:[.5,.5,0],radius:3,maxOperations:2});assert.equal(flip.operations,1);assert.equal(flip.connectivityBuilds,1);
});

import { SculptFlipConnectivity } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('local flip connectivity matches full rebuild and rejects invalid flips atomically',()=>{
 const mesh=square(),local=new SculptFlipConnectivity(mesh);local.flip(0,2);const out=local.current(),expected=flipSculptEdge(mesh,0,2);assert.deepEqual(out.indices,expected.indices);const t=buildSculptConnectivity(out.positions,out.indices);assert.deepEqual(local.halfEdges().twin,t.twin);assert.deepEqual(local.halfEdges().origin,t.origin);assert.throws(()=>local.flip(0,1));assert.deepEqual(local.current().indices,out.indices);local.flip(1,3);const restored=local.current();assert.deepEqual(local.halfEdges().twin,buildSculptConnectivity(restored.positions,restored.indices).twin);
});

test('adaptive quality pass flips two disconnected patches with one connectivity build',()=>{
 const a=square();a.positions.set([2,1,0],6);const p=new Float32Array([...a.positions,...Array.from(a.positions,(x,i)=>i%3===0?x+4:x)]);const mesh={positions:p,indices:new Uint32Array([...a.indices,...Array.from(a.indices,x=>x+4)])};const out=improveSculptEdges(mesh,{center:[3,0,0],radius:10,maxOperations:4});assert.equal(out.operations,2);assert.equal(out.connectivityBuilds,1);assert.deepEqual(out.mesh.indices,flipSculptEdge(flipSculptEdge(mesh,0,2),4,6).indices);assert.deepEqual(mesh.indices,new Uint32Array([0,1,2,0,2,3,4,5,6,4,6,7]));
});

test('local split updates boundary and interior connectivity with interpolated masks',()=>{
 const mesh=square();mesh.mask=new Float32Array([0,.5,1,0]);const local=new SculptFlipConnectivity(mesh);local.split(0,2);local.split(0,1);const out=local.current(),ref=splitSculptEdge(splitSculptEdge(mesh,0,2),0,1);assert.deepEqual(out.positions,ref.positions);assert.deepEqual(out.mask,ref.mask);const t=buildSculptConnectivity(out.positions,out.indices);assert.deepEqual(local.halfEdges().twin,t.twin);assert.deepEqual(local.halfEdges().origin,t.origin);const canonical=m=>Array.from({length:m.indices.length/3},(_,i)=>Array.from(m.indices.slice(i*3,i*3+3)).sort().join(':')).sort();assert.deepEqual(canonical(out),canonical(ref));assert.throws(()=>local.split(0,99));assert.deepEqual(local.current(),out);
});

test('adaptive split batch uses one connectivity build and preserves valid topology',()=>{
 const mesh=square(),out=tessellateSculptRegion(mesh,{center:[.5,.5,0],radius:2,targetLength:.2,maxOperations:6});assert.equal(out.operations,6);assert.equal(out.connectivityBuilds,1);assert.equal(out.mesh.positions.length,30);assert.doesNotThrow(()=>buildSculptConnectivity(out.mesh.positions,out.mesh.indices));assert.equal(mesh.positions.length,12);
});

test('collapse cannot erase an isolated triangle component or modify a masked neighboring face in adaptive mode',()=>{
 const mesh={positions:new Float32Array([0,0,0,.1,0,0,0,1,0,4,0,0,5,0,0,4,1,0]),indices:new Uint32Array([0,1,2,3,4,5])};assert.throws(()=>collapseSculptEdge(mesh,0,1),/would orphan a vertex/i);const masked=square();masked.positions[3]=.1;masked.mask=new Float32Array([0,0,1,0]);const out=tessellateSculptRegion(masked,{center:[.05,0,0],radius:.1,targetLength:1,maxOperations:1});assert.equal(out.operations,0);
});

import { SculptStableFaces } from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('stable face slots preserve unaffected IDs and update vertex incidence',()=>{
 const slots=new SculptStableFaces(square());assert.deepEqual(slots.replace([0],[[1,2,0]]),[2]);assert.deepEqual(slots.face(1),[0,2,3]);assert.deepEqual(slots.incident(1),[2]);assert.equal(slots.face(0),null);assert.throws(()=>slots.replace([99],[]));assert.deepEqual(slots.incident(1),[2]);
});

test('stable vertex retirement rejects referenced vertices and preserves other IDs',()=>{
 const slots=new SculptStableFaces(square());assert.throws(()=>slots.retireVertex(1));slots.replace([0],[]);slots.retireVertex(1);assert.throws(()=>slots.incident(1));assert.throws(()=>slots.replace([],[[0,1,3]]));assert.deepEqual(slots.face(1),[0,2,3]);assert.deepEqual(slots.incident(2),[1]);assert.throws(()=>slots.retireVertex(1));
});

test('rejected masked collapse candidates reuse one validation and leave the mesh unchanged',()=>{
 const positions=[],indices=[],mask=[];
 for(let row=0;row<2;row++)for(let i=0;i<32;i++){positions.push(i/10,row*.8,0);mask.push(row);}
 for(let i=0;i<31;i++)indices.push(i,i+1,33+i,i,33+i,32+i);
 const mesh={positions:Float32Array.from(positions),indices:Uint32Array.from(indices),mask:Float32Array.from(mask)};
 const before={positions:mesh.positions.slice(),indices:mesh.indices.slice(),mask:mesh.mask.slice()};
 const out=tessellateSculptRegion(mesh,{center:[1.55,0,0],radius:2,targetLength:1,maxOperations:1});
 assert.equal(out.operations,0);assert.equal(out.mesh,mesh);assert.deepEqual(mesh,before);
 assert.equal(out.connectivityBuilds,1);
});

const squareWithIsland=()=>({positions:Float32Array.from([...square().positions,3,0,0,4,0,0,3,1,0]),indices:Uint32Array.from([...square().indices,4,5,6])});
for(const [name,face,reason] of [
 ['duplicate face',[2,1,0],/duplicate face/i],
 ['inconsistent winding',[0,1,3],/inconsistent winding/i],
 ['third face on an edge',[0,2,4],/non.manifold edge/i],
 ['disconnected vertex fan',[0,5,4],/disconnected vertex fan/i],
]){
 test('stable patch rejects '+name+' atomically',()=>{
  const slots=new SculptStableFaces(squareWithIsland());
  const previous=Array.from({length:7},(_,i)=>slots.incident(i));
  assert.throws(()=>slots.replace([],[face]),reason);
  assert.deepEqual(Array.from({length:7},(_,i)=>slots.incident(i)),previous);
  assert.deepEqual(slots.replace([0,1],[[0,1,3],[1,2,3]]),[3,4]);
  assert.deepEqual(slots.face(2),[4,5,6]);
  assert.deepEqual(slots.incident(4),[2]);
 });
}

function unorderedTriangles(mesh){
 return Array.from({length:mesh.indices.length/3},(_,i)=>Array.from(mesh.indices.slice(3*i,3*i+3)).sort((a,b)=>a-b).join(':')).sort();
}
test('incremental stable collapse matches reference geometry and mask through consecutive edits',()=>{
 const mesh=square();mesh.mask=Float32Array.from([.2,.6,.4,.9]);
 mesh.positions=Float32Array.from([...mesh.positions,3,0,0,4,0,0,4,1,0,3,1,0]);
 mesh.indices=Uint32Array.from([...mesh.indices,4,5,6,4,6,7]);
 mesh.mask=Float32Array.from([...mesh.mask,.8,.2,.1,1]);
 const local=new SculptStableFaces(mesh);
 local.collapse(0,1);assert.deepEqual(local.face(2),[4,5,6]);assert.throws(()=>local.incident(1),/invalid vertex/i);
 local.collapse(4,5);
 const actual=local.current(), expected=collapseSculptEdge(collapseSculptEdge(mesh,0,1),3,4);
 assert.deepEqual(actual.positions,expected.positions);
 assert.deepEqual(actual.mask,expected.mask);
 assert.deepEqual(unorderedTriangles(actual),unorderedTriangles(expected));
 buildSculptConnectivity(actual.positions,actual.indices);
 assert.equal(mesh.positions[0],0);
});
test('incremental stable collapse refuses unsafe bridge and orphan without changing face IDs or geometry',()=>{
 const mesh=squareWithIsland(),local=new SculptStableFaces(mesh);
 assert.throws(()=>local.collapse(0,2),/interior collapse touches boundary/i);
 assert.throws(()=>local.collapse(4,5),/would orphan a vertex/i);
 assert.deepEqual(local.current(),mesh);
 assert.deepEqual(local.face(2),[4,5,6]);
});

test('adaptive batch mixes collapse and split without rebuilding connectivity',()=>{
 const mesh={positions:Float32Array.from([0,0,0,.1,0,0,1,1,0,0,1,0,4,0,0,6,0,0,5,1,0]),
  indices:Uint32Array.from([0,1,2,0,2,3,4,5,6]),mask:new Float32Array(7)};
 const out=tessellateSculptRegion(mesh,{center:[2.5,.5,0],radius:6,targetLength:1,maxOperations:2});
 const expected=splitSculptEdge(collapseSculptEdge(mesh,0,1),3,4);
 assert.equal(out.operations,2);assert.equal(out.connectivityBuilds,1);
 assert.deepEqual(out.mesh.positions,expected.positions);assert.deepEqual(out.mesh.mask,expected.mask);
 assert.deepEqual(unorderedTriangles(out.mesh),unorderedTriangles(expected));
 buildSculptConnectivity(out.mesh.positions,out.mesh.indices);
});

test('adaptive scheduling examines the grid once, then only affected incident edges',()=>{
 const n=32,positions=[],indices=[];
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)positions.push(x,y,0);
 for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
  const i=y*n+x;indices.push(i,i+1,i+n+1,i,i+n+1,i+n);
 }
 const mesh={positions:Float32Array.from(positions),indices:Uint32Array.from(indices)};
 const edgeCount=buildSculptConnectivity(mesh.positions,mesh.indices).edges.length;
 const opt={center:[16,16,0],radius:2,targetLength:.45,maxOperations:6};
 const out=tessellateSculptRegion(mesh,opt);
 assert.equal(out.operations,6);assert.equal(out.connectivityBuilds,1);
 assert.ok(out.candidateEdgesExamined>=edgeCount&&out.candidateEdgesExamined<edgeCount+400,
  'expected one full scan plus local edge checks, got '+out.candidateEdgesExamined);
 assert.equal(out.mesh.positions.length,mesh.positions.length+18);
 buildSculptConnectivity(out.mesh.positions,out.mesh.indices);
 assert.deepEqual(tessellateSculptRegion(mesh,opt),out);
});

import * as dyn from '../app/src/main/assets/js/sculpt-dyntopo.mjs';
test('delta history retains small sparse changes without a second full mesh',()=>{
 const positions=[],indices=[];
 for(let i=0;i<256;i++){
  const x=i*2, a=i*3;positions.push(x,0,0,x+1,0,0,x,1,0);indices.push(a,a+1,a+2);
 }
 const m={positions:Float32Array.from(positions),indices:Uint32Array.from(indices)};
 const bytes=m.positions.byteLength+m.indices.byteLength;
 const h=new dyn.SculptTopologyDeltaHistory(m,8,bytes+400);
 const next={...m,positions:m.positions.slice()};next.positions[5]=.25;
 h.commit(next);assert.ok(h.retainedBytes<bytes+400);assert.deepEqual(h.undo(),m);
 assert.deepEqual(h.redo(),next);next.positions[5]=0;assert.equal(h.current().positions[5],.25);
});
test('delta history handles index resizing and mask creation, invalid edits and redo invalidation',()=>{
 const m=square(),h=new dyn.SculptTopologyDeltaHistory(m,3,1024);
 const smaller=collapseSculptEdge(m,0,1);
 const split=splitSculptEdge({...m,mask:Float32Array.from([0,.5,1,.25])},0,2);
 h.commit(smaller);h.commit(split);assert.deepEqual(h.undo(),smaller);assert.deepEqual(h.undo(),m);
 assert.equal(h.undo(),null);
 assert.throws(()=>h.commit({...m,indices:Uint32Array.from([0,0,2])}),/must reference three distinct vertices/i);
 assert.deepEqual(h.current(),m);assert.deepEqual(h.redo(),smaller);assert.deepEqual(h.redo(),split);
 h.undo();h.commit(m);assert.equal(h.redo(),null);assert.deepEqual(h.current(),m);
});
test('delta history evicts across byte and entry budgets without corrupting current state',()=>{
 const m=square(), bigger=splitSculptEdge(m,0,1);
 const tight=new dyn.SculptTopologyDeltaHistory(m,1,110);
 tight.commit(bigger);
 assert.deepEqual(tight.current(),bigger);assert.equal(tight.undo(),null);assert.ok(tight.retainedBytes<=110);
 const h=new dyn.SculptTopologyDeltaHistory(m,1,2048);
 h.commit(bigger);h.commit(m);
 assert.deepEqual(h.undo(),bigger);assert.equal(h.undo(),null);assert.deepEqual(h.redo(),m);
});

test('adaptive capacity bounds preserve the input when every split would overflow',()=>{
 const mesh=square(), opt={center:[.5,.5,0],radius:2,targetLength:.35,maxOperations:4};
 for(const caps of [{maxVertices:4},{maxTriangles:2},{maxTriangles:3,maxVertices:4}]){
  const out=tessellateSculptRegion(mesh,{...opt,...caps});
  assert.equal(out.operations,0);
  assert.equal(out.mesh,mesh);
  assert.equal(out.budgetLimited,true);
 }
 assert.throws(()=>tessellateSculptRegion(mesh,{...opt,maxVertices:3}),/already exceeds/i);
 assert.throws(()=>tessellateSculptRegion(mesh,{...opt,maxTriangles:.5}),/capacity/i);
});

test('an accepted collapse makes capacity available for a later split',()=>{
 const mesh={positions:Float32Array.from([0,0,0,.1,0,0,1,1,0,0,1,0,4,0,0,6,0,0,5,1,0]),indices:Uint32Array.from([0,1,2,0,2,3,4,5,6])};
 const out=tessellateSculptRegion(mesh,{center:[2.5,.5,0],radius:6,targetLength:1,maxOperations:2,maxVertices:7,maxTriangles:3});
 assert.equal(out.operations,2);
 assert.equal(out.mesh.positions.length/3,7);
 assert.equal(out.mesh.indices.length/3,3);
 buildSculptConnectivity(out.mesh.positions,out.mesh.indices);
});

test('adaptive split and collapse interpolate normalized RGB without modifying the source',()=>{
 const mesh={...square(),colors:Float32Array.from([1,0,0,0,1,0,0,0,1,1,1,1])};
 const split=tessellateSculptRegion(mesh,{center:[.5,.5,0],radius:.15,targetLength:.4,maxOperations:1});
 assert.equal(split.operations,1);
 assert.deepEqual(Array.from(split.mesh.colors.slice(-3)),[.5,0,.5]);
 assert.deepEqual(split.mesh.colors.slice(0,12),mesh.colors);
 const local=new SculptStableFaces(mesh);
 local.collapse(0,1);
 assert.deepEqual(Array.from(local.current().colors),[.5,.5,0,0,0,1,1,1,1]);
 assert.deepEqual(Array.from(mesh.colors.slice(0,3)),[1,0,0]);
 assert.throws(()=>new SculptStableFaces({...mesh,colors:new Float32Array(9)}),/RGB colors/i);
 assert.throws(()=>new SculptStableFaces({...mesh,colors:Float32Array.from([...mesh.colors.slice(0,11),NaN])}),/RGB colors/i);
 assert.throws(()=>splitSculptEdge(mesh,0,2),/unsupported topology attributes/i);
});

test('delta history restores RGB alongside topology and masks',()=>{
 const mesh={...square(),colors:Float32Array.from([1,0,0,0,1,0,0,0,1,1,1,1]),mask:new Float32Array(4)};
 const next=tessellateSculptRegion(mesh,{center:[.5,.5,0],radius:.15,targetLength:.4,maxOperations:1}).mesh;
 const history=new dyn.SculptTopologyDeltaHistory(mesh);
 history.commit(next);
 assert.deepEqual(history.undo(),mesh);assert.deepEqual(history.redo(),next);
});

function uvGrid(){
 const positions=[],uv=[],indices=[];
 for(let y=0;y<5;y++)for(let x=0;x<5;x++){positions.push(x,y,0);uv.push(x/4,y/4);}
 for(let y=0;y<4;y++)for(let x=0;x<4;x++){const i=y*5+x;indices.push(i,i+1,i+6,i,i+6,i+5);}
 return {positions:Float32Array.from(positions),indices:Uint32Array.from(indices),uv:Float32Array.from(uv)};
}
test('adaptive UV interpolation preserves the existing chart and blocks open-boundary edits',()=>{
 const mesh=uvGrid();
 const opt={center:[1.5,1.5,0],radius:.21,targetLength:.36,maxOperations:1};
 const split=tessellateSculptRegion(mesh,opt);
 assert.equal(split.operations,1);assert.deepEqual(split.mesh.uv.slice(0,50),mesh.uv);
 assert.deepEqual(Array.from(split.mesh.uv.slice(-2)),[.375,.375]);
 const edge=tessellateSculptRegion(mesh,{...opt,center:[.5,0,0]});
 assert.equal(edge.operations,0);assert.equal(edge.mesh,mesh);
 const local=new SculptStableFaces(mesh);
 assert.throws(()=>local.split(0,1),/UV boundary/i);
 assert.throws(()=>local.collapse(0,1),/UV boundary/i);
 const history=new dyn.SculptTopologyDeltaHistory(mesh);
 history.commit(split.mesh);assert.deepEqual(history.undo(),mesh);assert.deepEqual(history.redo(),split.mesh);
});

test('adaptive UV collapse interpolates interior coordinates and rejects degenerate UV charts atomically',()=>{
 const mesh=uvGrid(),local=new SculptStableFaces(mesh);
 local.collapse(6,7);
 const out=local.current();
 assert.deepEqual(Array.from(out.uv.slice(12,14)),[.375,.25]);
 assert.deepEqual(Array.from(out.positions.slice(18,21)),[1.5,1,0]);
 assert.deepEqual(Array.from(out.uv.slice(0,10)),Array.from(mesh.uv.slice(0,10)));
 buildSculptConnectivity(out.positions,out.indices);
 const flat={...mesh,uv:new Float32Array(mesh.uv.length)},unsafe=new SculptStableFaces(flat);
 assert.throws(()=>unsafe.split(6,12),/degenerate UV/i);
 assert.throws(()=>unsafe.collapse(6,7),/degenerate UV/i);
 assert.deepEqual(unsafe.current(),flat);
 assert.throws(()=>new SculptStableFaces({...mesh,uv:new Float32Array(49)}),/UV coordinates/i);
 assert.throws(()=>splitSculptEdge(mesh,6,12),/unsupported topology attributes/i);
});

test('adaptive UV refine preserves both sides of a coincident seam between tiled charts',()=>{
 const tile=uvGrid();
 const mesh={
  positions:Float32Array.from([...tile.positions,...tile.positions.map((v,i)=>i%3===0?v+4:v)]),
  indices:Uint32Array.from([...tile.indices,...tile.indices.map(i=>i+25)]),
  uv:Float32Array.from([...tile.uv,...tile.uv.map((v,i)=>i%2===0?2-v:v)]),
 };
 const seam=Array.from({length:5},(_,i)=>[4+5*i,25+5*i]).flat();
 const out=tessellateSculptRegion(mesh,{center:[4,2,0],radius:1.2,targetLength:.4,maxOperations:6});
 assert.ok(out.operations>0);
 for(const i of seam){
  assert.deepEqual(out.mesh.positions.slice(3*i,3*i+3),mesh.positions.slice(3*i,3*i+3));
  assert.deepEqual(out.mesh.uv.slice(2*i,2*i+2),mesh.uv.slice(2*i,2*i+2));
 }
 assert.equal(buildSculptConnectivity(out.mesh.positions,out.mesh.indices).boundaryCount,32);
});

test('adaptive RGBA interpolation preserves alpha during split, collapse and history',()=>{
 const mesh={...square(),colors:Float32Array.from([1,0,0,.25,0,1,0,.5,0,0,1,.75,1,1,1,1])};
 const opt={center:[.5,.5,0],radius:.15,targetLength:.4,maxOperations:1};
 const out=tessellateSculptRegion(mesh,opt);
 assert.equal(out.operations,1);
 assert.deepEqual(Array.from(out.mesh.colors.slice(-4)),[.5,0,.5,.5]);
 const local=new SculptStableFaces(mesh);local.collapse(0,1);
 assert.deepEqual(Array.from(local.current().colors.slice(0,4)),[.5,.5,0,.375]);
 const history=new dyn.SculptTopologyDeltaHistory(mesh);history.commit(out.mesh);
 assert.deepEqual(history.undo(),mesh);assert.deepEqual(history.redo(),out.mesh);
 assert.throws(()=>new SculptStableFaces({...mesh,colors:Float32Array.from([...mesh.colors.slice(0,15),1.5])}),/RGBA/);
});

test('topology delta budget counts both directions and rejects a mesh before applying',()=>{
 const before=square(),after={...before,positions:before.positions.slice()};
 after.positions[0]=.125;
 const original=before.positions.slice();
 assert.throws(()=>dyn.createSculptTopologyDelta(before,after,{maxBytes:95}),/undo budget/i);
 assert.deepEqual(before.positions,original);
 const delta=dyn.createSculptTopologyDelta(before,after,{maxBytes:96});
 assert.deepEqual(dyn.applySculptTopologyDelta(before,delta,'after'),after);
 assert.deepEqual(dyn.applySculptTopologyDelta(after,delta,'before'),before);
});
test('topology delta budget is shared across geometry, mask, RGB and all UV fields',()=>{
 const before={...square(),mask:new Float32Array(4),colors:new Float32Array(12),uv:new Float32Array(8),
  uv1:new Float32Array(8),uv2:new Float32Array(8)};
 const after={...before,mask:new Float32Array(4).fill(1),colors:new Float32Array(12).fill(.75),
  uv:new Float32Array(8).fill(.5),uv1:new Float32Array(8).fill(.25),uv2:new Float32Array(8).fill(.75)};
 // 32 mask bytes + 96 RGB bytes + 192 UV bytes, including both directions.
 assert.throws(()=>dyn.createSculptTopologyDelta(before,after,{maxBytes:319}),/undo budget/i);
 const delta=dyn.createSculptTopologyDelta(before,after,{maxBytes:320});
 assert.deepEqual(dyn.applySculptTopologyDelta(before,delta,'after'),after);
 assert.throws(()=>dyn.createSculptTopologyDelta(before,after,{maxBytes:-1}),/invalid topology delta budget/i);
});

test('topology undo and redo refuse source buffer drift without mutating the mesh',()=>{
 const before=square(), after=splitSculptEdge(before,0,2);
 const delta=dyn.createSculptTopologyDelta(before,after);
 const wrongUndo={...after,positions:after.positions.slice()};
 wrongUndo.positions[0]=.25;
 const original=wrongUndo.positions.slice();
 assert.throws(()=>dyn.applySculptTopologyDelta(wrongUndo,delta,'before'),/no longer matches/i);
 assert.deepEqual(wrongUndo.positions,original);
 const wrongRedo={...before,indices:before.indices.slice()};
 wrongRedo.indices.reverse();
 assert.throws(()=>dyn.applySculptTopologyDelta(wrongRedo,delta,'after'),/no longer matches/i);
 assert.throws(()=>dyn.applySculptTopologyDelta({...before,mask:new Float32Array(4)},delta,'after'),/no longer matches/i);
 assert.deepEqual(dyn.applySculptTopologyDelta(after,delta,'before'),before);
 assert.deepEqual(dyn.applySculptTopologyDelta(before,delta,'after'),after);
});

test('adaptive dual UV sets interpolate separately and protect orientation in both',()=>{
 const base=uvGrid(),mesh={...base,uv1:base.uv.map((v,i)=>i%2?1+v:1-v)};
 const opt={center:[1.5,1.5,0],radius:.21,targetLength:.36,maxOperations:1};
 const out=tessellateSculptRegion(mesh,opt);
 assert.equal(out.operations,1);
 assert.deepEqual(Array.from(out.mesh.uv.slice(-2)),[.375,.375]);
 assert.deepEqual(Array.from(out.mesh.uv1.slice(-2)),[.625,1.375]);
 const history=new dyn.SculptTopologyDeltaHistory(mesh);
 history.commit(out.mesh);assert.deepEqual(history.undo(),mesh);assert.deepEqual(history.redo(),out.mesh);
 const flat={...mesh,uv1:new Float32Array(mesh.uv1.length)};
 const stable=new SculptStableFaces(flat);
 assert.throws(()=>stable.split(6,12),/degenerate UV/i);
 assert.deepEqual(stable.current(),flat);
 const {uv,...withoutBase}=mesh;
 assert.throws(()=>new SculptStableFaces(withoutBase),/UV set 0/i);
});

test('adaptive third UV set interpolates, validates orientation, and survives delta undo/redo',()=>{
 const base=uvGrid(),mesh={...base,uv1:base.uv.map((v,i)=>i%2?1+v:1-v),
  uv2:base.uv.map(v=>.25+.5*v)};
 const options={center:[1.5,1.5,0],radius:.21,targetLength:.36,maxOperations:1};
 const split=tessellateSculptRegion(mesh,options);
 assert.equal(split.operations,1);
 assert.deepEqual(Array.from(split.mesh.uv2.slice(-2)),[.4375,.4375]);
 const history=new dyn.SculptTopologyDeltaHistory(mesh);
 history.commit(split.mesh);assert.deepEqual(history.undo(),mesh);assert.deepEqual(history.redo(),split.mesh);
 const local=new SculptStableFaces(mesh);local.collapse(6,7);
 assert.deepEqual(Array.from(local.current().uv2.slice(12,14)),[.4375,.375]);
 const flat={...mesh,uv2:new Float32Array(mesh.uv2.length)};
 assert.throws(()=>new SculptStableFaces(flat).split(6,12),/degenerate UV/i);
 assert.throws(()=>new SculptStableFaces({...mesh,uv2:new Float32Array(49)}),/UV coordinates/i);
 const {uv1,...missingSecondSet}=mesh;
 assert.throws(()=>new SculptStableFaces(missingSecondSet),/UV set 1/i);
});

test('topology history refuses changed indices outside every saved delta block',()=>{
 const positions=[],indices=[];
 for(let i=0;i<24;i++){
  const x=i*2,v=i*3;
  positions.push(x,0,0,x+1,0,0,x,.75,0);
  indices.push(v,v+1,v+2);
 }
 const before={positions:Float32Array.from(positions),indices:Uint32Array.from(indices)};
 const after=splitSculptEdge(before,69,70),delta=dyn.createSculptTopologyDelta(before,after);
 const indexDelta=delta.find(([key])=>key==='indices')[1];
 assert.ok(indexDelta.runs.every(run=>run.start>2),'drift must occur outside retained blocks');
 const drift={...after,indices:after.indices.slice()};
 drift.indices[0]=after.positions.length/3-1;
 assert.throws(()=>dyn.applySculptTopologyDelta(drift,delta,'before'),/indices.*no longer matches|no longer matches.*indices/i);
 const driftRedo={...before,indices:before.indices.slice()};
 driftRedo.indices.set([1,2,0]); // Still a valid face, but not the recorded index layout.
 assert.throws(()=>dyn.applySculptTopologyDelta(driftRedo,delta,'after'),/indices.*no longer matches|no longer matches.*indices/i);
 assert.deepEqual(dyn.applySculptTopologyDelta(after,delta,'before'),before);
 assert.deepEqual(dyn.applySculptTopologyDelta(before,delta,'after'),after);
});

test('seeded textured brush sequences keep valid topology and rewind every retained state',()=>{
 for(const seed of [663,1049,4919]){
  // Deterministic test data, not a production random source.
  let word=seed;
  const random=()=>((word=(Math.imul(word,1664525)+1013904223)>>>0)/2**32);
  const n=8,positions=[],indices=[],uv=[],uv1=[],uv2=[],colors=[],mask=[];
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
   positions.push(x,y,(random()-.5)*.1);
   uv.push(x/(n-1),y/(n-1));uv1.push(1-x/(n-1),y/(n-1));
   uv2.push(.125+.5*x/(n-1),.125+.5*y/(n-1));
   colors.push(x/(n-1),y/(n-1),.25,.75);
   mask.push(x===3&&y===3?.75:0);
  }
  for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
   const v=y*n+x;indices.push(v,v+1,v+n+1,v,v+n+1,v+n);
  }
  let mesh={positions:Float32Array.from(positions),indices:Uint32Array.from(indices),uv:Float32Array.from(uv),
   uv1:Float32Array.from(uv1),uv2:Float32Array.from(uv2),colors:Float32Array.from(colors),mask:Float32Array.from(mask)};
  const protectedId=3*n+3,protectedPoint=mesh.positions.slice(3*protectedId,3*protectedId+3);
  const limit=16000,history=new dyn.SculptTopologyDeltaHistory(mesh,24,limit),snapshots=[mesh];
  let splits=0,collapses=0;
  for(let i=0;i<24;i++){
   const center=[2+random()*3,2+random()*3,0],targetLength=i%2===0?.42:1.9;
   const out=tessellateSculptRegion(mesh,{center,radius:1.4,targetLength,maxOperations:3});
   if(!out.operations)continue;
   const a=out.mesh.positions.length-mesh.positions.length;
   if(a>0)splits++;
   if(a<0)collapses++;
   mesh=out.mesh;
   const topo=buildSculptConnectivity(mesh.positions,mesh.indices);
   assert.equal(topo.boundaryCount,4*(n-1));
   const marked=mesh.mask.findIndex(w=>w===.75);
   assert.ok(marked>=0);
   assert.deepEqual(mesh.positions.slice(marked*3,marked*3+3),protectedPoint);
   assert.deepEqual(history.commit(mesh),mesh);
   assert.ok(history.retainedBytes<=limit);
   snapshots.push(mesh);
  }
  assert.ok(splits>0&&collapses>0,'fixture must contain incremental splits and collapses');
  let depth=0;
  while(true){
   const state=history.undo();
   if(!state)break;
   assert.deepEqual(state,snapshots[snapshots.length-2-depth]);
   assert.ok(history.retainedBytes<=limit);
   depth++;
  }
  assert.ok(depth>=2&&depth<snapshots.length-1,'fixture must evict older history but keep a suffix');
  for(let i=snapshots.length-depth;i<snapshots.length;i++)assert.deepEqual(history.redo(),snapshots[i]);
  assert.equal(history.redo(),null);
 }
});

test('stable adaptive topology inherits face sets on splits and rejects a collapse that moves a set boundary',()=>{
 const input={...square(),faceIds:Uint8Array.of(7,3)};
 const local=new SculptStableFaces(input);
 assert.throws(()=>local.collapse(0,1),/face set boundary/i);
 assert.deepEqual(local.current(),input);
 local.split(0,2);
 const result=local.current();
 assert.deepEqual(result.faceIds,Uint8Array.of(7,7,3,3));
 assert.equal(buildSculptConnectivity(result.positions,result.indices).boundaryCount,4);
 const single=new SculptStableFaces({...square(),faceIds:Uint8Array.of(7,7)});
 single.collapse(0,1);
 assert.deepEqual(single.current().faceIds,Uint8Array.of(7));
 assert.throws(()=>new SculptStableFaces({...input,faceIds:Uint8Array.of(3)}),/face sets/i);
});

test('restricted face sets keep their exact triangles while nearby visible edges refine',()=>{
 const input={...square(),faceIds:Uint8Array.of(7,3)};
 const guarded=new SculptStableFaces(input,{protectedFaceIds:[3]});
 assert.throws(()=>guarded.split(0,2),/protected face set/i);
 assert.deepEqual(guarded.current(),input);
 guarded.split(0,1);
 const out=guarded.current(),protectedFace=Array.from(out.faceIds).indexOf(3);
 assert.equal(out.faceIds.filter(id=>id===3).length,1);
 assert.deepEqual(out.indices.slice(protectedFace*3,protectedFace*3+3),input.indices.slice(3));
 assert.deepEqual(out.positions.slice(0,12),input.positions);
 assert.throws(()=>new SculptStableFaces(input,{protectedFaceIds:[99]}),/protected face set/i);
});

test('adaptive edits preserve independent material and face-set labels without collapsing a material border',()=>{
 const input={...square(),faceIds:Uint8Array.of(3,3),materialIds:Uint8Array.of(0,1)};
 const stable=new SculptStableFaces(input);
 assert.throws(()=>stable.collapse(0,1),/material boundary/i);
 assert.deepEqual(stable.current(),input);
 stable.split(0,2);
 const changed=stable.current();
 assert.deepEqual(changed.faceIds,Uint8Array.of(3,3,3,3));
 assert.deepEqual(changed.materialIds,Uint8Array.of(0,0,1,1));
 const protectedMesh=new SculptStableFaces({...input,faceIds:Uint8Array.of(3,5)},{protectedFaceIds:[5]});
 assert.throws(()=>protectedMesh.split(0,2),/protected face set/i);
 assert.throws(()=>new SculptStableFaces({...input,materialIds:Uint8Array.of(0,8)}),/material groups/i);
});

test('verify rounded layer midpoints cannot flatten or reverse a split triangle',async()=>{
 const {validateSculptPositionWinding}=await import('../app/src/main/assets/js/sculpt-dyntopo.mjs');
 const p=new Float32Array([0,0,0,1,1,0,2,2.000000238,0]),i=new Uint32Array([0,1,2]);
 assert.doesNotThrow(()=>validateSculptPositionWinding(p,p.slice(),i,1));
 const q=p.slice();q[7]=2;
 assert.throws(()=>validateSculptPositionWinding(p,q,i,1),/flatten or reverse/);
 q[7]=1.999999881;
 assert.throws(()=>validateSculptPositionWinding(p,q,i,1),/flatten or reverse/);
});

test('mesh packing keeps ordered attribute spans around nonadjacent retired slots',()=>{
 const mesh={
  positions:new Float32Array([0,0,0,9,9,9,1,0,0,1,1,0,8,8,8,0,1,0]),
  indices:new Uint32Array([0,2,3,0,3,5]),
  uv:new Float32Array([0,0,.1,.2,1,0,1,1,.3,.4,0,1]),
  uv1:new Float32Array([0,0,.1,.2,2,0,2,2,.3,.4,0,2]),
  mask:Float32Array.from([0,.5,.25,.5,.25,1]),
  colors:Float32Array.from({length:24},(_,i)=>i/32),
  faceIds:Uint8Array.of(3,14),materialIds:Uint8Array.of(1,4)
 };
 const local=new SculptStableFaces(mesh);
 assert.deepEqual(local.current(),mesh);
 local.retireVertex(1);local.retireVertex(4);
 const output=local.current();
 for(const [key,width] of [['positions',3],['uv',2],['uv1',2],['mask',1],['colors',4]])
  assert.deepEqual(output[key],Float32Array.from([0,2,3,5].flatMap(i=>Array.from(mesh[key].subarray(i*width,(i+1)*width)))));
 assert.deepEqual(output.indices,square().indices);
 assert.deepEqual(output.faceIds,mesh.faceIds);
 assert.deepEqual(output.materialIds,mesh.materialIds);
 output.positions.fill(-1);output.colors.fill(-1);output.uv1.fill(-1);
 assert.deepEqual(local.current().positions,square().positions);
 assert.ok(local.current().colors.every(v=>v>=0)&&local.current().uv1.every(v=>v>=0));
});

test('candidate enumeration visits each edge once without building per-vertex neighbor maps',()=>{
 const mesh=square(),local=new SculptStableFaces(mesh);
 const original=Map.prototype.set;
 let neighborWrites=0;
 Map.prototype.set=function(key,value){
  if(Number.isInteger(key)&&Number.isInteger(value))neighborWrites++;
  return original.call(this,key,value);
 };
 let full,incremental;
 try{
  full=local.candidates([[.5,.5,0]],2,.3);
  incremental=local.candidates([[.5,.5,0]],2,.3,new Set([0,2]));
 }finally{Map.prototype.set=original;}
 assert.equal(neighborWrites,0);
 assert.equal(full.examined,5);
 assert.equal(incremental.examined,5);
 assert.deepEqual(incremental.candidates.map(v=>[v.a,v.b]).sort(),[[0,1],[0,2],[0,3],[1,2],[2,3]]);
});

test('topology undo refuses position drift outside the stored delta blocks',()=>{
 const positions=[],indices=[];
 for(let i=0;i<24;i++){
  const v=positions.length/3,x=i*3;
  positions.push(x,0,0,x+1,0,0,x,1,0);indices.push(v,v+1,v+2);
 }
 const before={positions:Float32Array.from(positions),indices:Uint32Array.from(indices)};
 const after=splitSculptEdge(before,69,70),delta=dyn.createSculptTopologyDelta(before,after);
 const drift={...after,positions:after.positions.slice()};
 drift.positions[0]+=.125;
 assert.throws(()=>dyn.applySculptTopologyDelta(drift,delta,'before'),/no longer matches.*positions/i);
 assert.deepEqual(dyn.applySculptTopologyDelta(after,delta,'before'),before);
});

test('topology history detects out-of-band paint, UV and label edits outside retained blocks',()=>{
 const count=96,before={positions:new Float32Array(count*3),indices:Uint32Array.of(0,1,2),
  mask:new Float32Array(count),colors:new Float32Array(count*4),uv:new Float32Array(count*2),
  uv1:new Float32Array(count*2),faceIds:Uint8Array.of(1),materialIds:Uint8Array.of(0)};
 const after={...before,positions:before.positions.slice()};after.positions[200]=.125;
 const delta=dyn.createSculptTopologyDelta(before,after);
 for(const key of ['mask','colors','uv','uv1','faceIds','materialIds']){
  const values=after[key].slice();values[0]=1-values[0];
  const drift={...after,[key]:values};
  assert.throws(()=>dyn.applySculptTopologyDelta(drift,delta,'before'),new RegExp('no longer matches.*'+key));
 }
 assert.deepEqual(dyn.applySculptTopologyDelta(after,delta,'before'),before);
});

test('shifted history tails round-trip in either direction across block boundaries',()=>{
 for(const at of [0,1,31,32,33,64,95,96]){
  const a=Float32Array.from({length:96},(_,i)=>i===80?-0:i);
  const b=Float32Array.from([...a.slice(0,at),-.5,...a.slice(at)]);
  for(const [from,to] of [[a,b],[b,a]]){
   const before={...square(),mask:from},after={...square(),mask:to};
   const delta=dyn.createSculptTopologyDelta(before,after);
   const bytes=delta.flatMap(([,field])=>field.runs).reduce((total,run)=>
    total+run.before.byteLength+run.after.byteLength,0);
   assert.ok(bytes<=4*63);
   assert.throws(()=>dyn.createSculptTopologyDelta(before,after,{maxBytes:bytes-1}),/undo budget/);
   assert.deepEqual(dyn.applySculptTopologyDelta(before,delta,'after'),after);
   assert.deepEqual(dyn.applySculptTopologyDelta(after,delta,'before'),before);
  }
 }
});

test('small index values pack into unsigned shorts without truncating larger mesh history',()=>{
 for(const max of [65535,65536]){
  const before=square(),after=square();
  after.indices[0]=max;
  const delta=dyn.createSculptTopologyDelta(before,after);
  const run=delta.find(([key])=>key==='indices')[1].runs[0];
  assert.equal(run.after.BYTES_PER_ELEMENT,max===65535?2:4);
  assert.deepEqual(dyn.applySculptTopologyDelta(before,delta,'after'),after);
  assert.deepEqual(dyn.applySculptTopologyDelta(after,delta,'before'),before);
 }
});

test('initial brush scan reuses validated edges and discards them on any topology patch',()=>{
 const local=new SculptStableFaces(square()),read=Map.prototype.get;
 let lookups=0,initial;
 try{
  Map.prototype.get=function(id){lookups++;return read.call(this,id);};
  initial=local.candidates([[.5,.5,0]],2,.3);
 }finally{Map.prototype.get=read;}
 assert.equal(lookups,0);
 const edges=result=>result.candidates.map(({a,b})=>[a,b]).sort();
 assert.deepEqual(edges(initial),edges(local.candidates([[.5,.5,0]],2,.3)));
 const edited=new SculptStableFaces(square());
 edited.split(0,2);
 const updated=edited.candidates([[.5,.5,0]],2,.3);
 assert.equal(updated.examined,8);
 assert.ok(!edges(updated).some(([a,b])=>a===0&&b===2));
});
