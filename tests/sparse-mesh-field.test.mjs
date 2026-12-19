import test from 'node:test';
import assert from 'node:assert/strict';
import * as meshField from '../app/src/main/assets/js/sparse-mesh-field.mjs';

function cube(half=1.5,scale=1,origin=[0,0,0]){
 const positions=Float32Array.from([
  -half,-half,-half, half,-half,-half, half,half,-half, -half,half,-half,
  -half,-half,half, half,-half,half, half,half,half, -half,half,half,
 ],(x,i)=>x*scale+origin[i%3]);
 const indices=Uint32Array.from([0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5]);
 return {positions,indices};
}
const near=(actual,want)=>assert.ok(Math.abs(actual-want)<1e-6,`expected ${want}, got ${actual}`);

test('closed cube yields correct signed face, edge, and corner distances in a sparse band',()=>{
 const source=cube(),positions=source.positions.slice(),indices=source.indices.slice();
 const result=meshField.voxelizeSparseMesh(source,{band:1});
 const v=result.field;
 near(v.get(1,0,0),-.5);near(v.get(2,0,0),.5);near(v.get(-2,0,0),.5);
 near(v.get(2,2,0),Math.SQRT1_2);near(v.get(2,2,2),Math.sqrt(.75));
 assert.equal(v.get(0,0,0),undefined);
 assert.equal(v.get(3,0,0),undefined);
 assert.deepEqual(source.positions,positions);assert.deepEqual(source.indices,indices);
 assert.equal(result.voxelSize,1);assert.deepEqual(result.origin,[0,0,0]);
 assert.ok(result.triangleVisits>0&&result.windingEvaluations>0);
});

test('world origin and voxel size produce the same samples and global winding reversal preserves inside',()=>{
 const baseline=meshField.voxelizeSparseMesh(cube(1),{band:1});
 const origin=[10,-4,8],source=cube(1,2,origin);
 for(let i=0;i<source.indices.length;i+=3)[source.indices[i+1],source.indices[i+2]]=[source.indices[i+2],source.indices[i+1]];
 const result=meshField.voxelizeSparseMesh(source,{band:1,voxelSize:2,origin});
 assert.equal(result.field.get(1,0,0),0);
 assert.equal(result.field.get(0,0,0),-1);
 assert.deepEqual([...result.field.samples()],[...baseline.field.samples()]);
 assert.deepEqual(result.origin,origin);assert.notEqual(result.origin,origin);
 assert.equal(result.voxelSize,2);
});

test('sparse mesh-field builder rejects open solids and enforces both work budgets',()=>{
 const source=cube();
 assert.throws(()=>meshField.voxelizeSparseMesh({...source,indices:source.indices.slice(0,-3)}),/closed.*mesh/i);
 assert.throws(()=>meshField.voxelizeSparseMesh(source,{maxTriangleVisits:10}),/triangle visit budget/i);
 assert.throws(()=>meshField.voxelizeSparseMesh(source,{maxWindingEvaluations:10}),/winding budget/i);
 assert.throws(()=>meshField.voxelizeSparseMesh(source,{maxChunks:1}),/chunk budget/i);
 assert.throws(()=>meshField.voxelizeSparseMesh(source,{voxelSize:0}),/voxel size/i);
});

test('an oppositely wound nested shell retains an empty cavity inside the solid',()=>{
 const outer=cube(2.5),inner=cube(.5);
 const indices=Array.from(outer.indices);
 for(let i=0;i<inner.indices.length;i+=3)indices.push(8+inner.indices[i],8+inner.indices[i+2],8+inner.indices[i+1]);
 const mesh={positions:Float32Array.from([...outer.positions,...inner.positions]),indices:Uint32Array.from(indices)};
 const {field}=meshField.voxelizeSparseMesh(mesh,{band:1});
 near(field.get(0,0,0),.5);
 near(field.get(1,0,0),-.5);
 near(field.get(2,0,0),-.5);
 near(field.get(3,0,0),.5);
});

test('closed mesh to sparse field to reconstructed surface keeps grid-aligned bounds',async()=>{
 const {reconstructSparseSurface}=await import('../app/src/main/assets/js/sparse-sculpt-surface.mjs');
 const {buildSculptConnectivity}=await import('../app/src/main/assets/js/sculpt-connectivity.mjs');
 const input=cube(1.5),band=meshField.voxelizeSparseMesh(input,{voxelSize:.5,band:2,origin:[.5,0,0]});
 const result=reconstructSparseSurface(band.field,band);
 const p=result.positions;
 assert.equal(buildSculptConnectivity(p,result.indices).boundaryCount,0);
 assert.equal(new Set(result.indices).size,p.length/3);
 for(let k=0;k<3;k++){
  const axis=Array.from(p).filter((_,i)=>i%3===k);
  assert.equal(Math.min(...axis),-1.5);
  assert.equal(Math.max(...axis),1.5);
 }
});

test('bounded sparse signing reports completed blocks with deterministic field output',()=>{
 const mesh=cube(1.5),updates=[];
 const traced=meshField.voxelizeSparseMesh(mesh,{band:2,onProgress:event=>updates.push(event)});
 const plain=meshField.voxelizeSparseMesh(mesh,{band:2});
 assert.deepEqual([...traced.field.samples()],[...plain.field.samples()]);
 const sampling=updates.filter(p=>p.stage==='sample'),signing=updates.filter(p=>p.stage==='sign');
 assert.deepEqual(sampling[0],{stage:'sample',completed:0,total:12});
 assert.deepEqual(sampling.at(-1),{stage:'sample',completed:12,total:12});
 assert.deepEqual(signing[0],{stage:'sign',completed:0,total:traced.field.stats.chunks});
 assert.deepEqual(signing.at(-1),{stage:'sign',completed:traced.field.stats.chunks,total:traced.field.stats.chunks});
 assert.ok(sampling.length<=33&&signing.length<=33);
 assert.ok(updates.findIndex(p=>p.stage==='sign')>updates.findLastIndex(p=>p.stage==='sample'));
});

test('packed signed field preserves every value with fewer retained bytes for reconstruction',async()=>{
 const {reconstructSparseSurface}=await import('../app/src/main/assets/js/sparse-sculpt-surface.mjs');
 const input=cube(1.5),options={voxelSize:.1875,signMode:'scanline'};
 const dense=meshField.voxelizeSparseMesh(input,options);
 const compact=meshField.voxelizeSparseMesh(input,{...options,compactSignedBlocks:true});
 assert.ok(compact.compactedBlocks>0);
 assert.ok(compact.field.stats.allocatedBytes<dense.field.stats.allocatedBytes);
 assert.deepEqual([...compact.field.samples()],[...dense.field.samples()]);
 assert.deepEqual(reconstructSparseSurface(compact.field,compact),reconstructSparseSurface(dense.field,dense));
});

test('serial signing streams copied chunks through a single staging buffer',async()=>{
 const input=cube(1.5),options={voxelSize:.1875,signMode:'scanline'};
 const baseline=meshField.voxelizeSparseMesh(input,options),plan=meshField.prepareSparseField(input,options);
 const original=plan.field.chunks.bind(plan.field),buffers=new Set();
 plan.field.chunks=function*(...args){
  for(const block of original(...args)){buffers.add(block.values.buffer);yield block;}
 };
 const result=meshField.finishSparseField(plan);
 assert.equal(buffers.size,1);
 assert.deepEqual([...result.field.samples()],[...baseline.field.samples()]);
 const independent=[...result.field.chunks()];
 assert.equal(new Set(independent.map(block=>block.values.buffer)).size,independent.length);
});

test('isolated sparse sign tasks can complete out of order without changing field results',()=>{
 const mesh=cube(2.5),reference=meshField.voxelizeSparseMesh(mesh,{band:2});
 const plan=meshField.prepareSparseField(mesh,{band:2});
 const tasks=[...plan.field.chunks()].reverse();
 let evaluations=0;
 for(const task of tasks){
  const signed=meshField.signSparseBlock(task,plan.signTriangles);
  plan.field.applyBlockSigns(signed);
  evaluations+=signed.windingEvaluations;
 }
 assert.equal(evaluations,reference.windingEvaluations);
 assert.deepEqual([...plan.field.samples()],[...reference.field.samples()]);
});

test('scanline signing matches reference winding on rotated solids, thin walls, and nested shells',()=>{
 const outer=cube(2.5),inner=cube(.5);
 const nested={positions:Float32Array.from([...outer.positions,...inner.positions]),
  indices:Uint32Array.from([...outer.indices,...inner.indices.map((v,i)=>8+inner.indices[i%3===0?i:i%3===1?i+1:i-1])])};
 const rotated=cube(1.53);
 for(let i=0;i<rotated.positions.length;i+=3){
  const [x,y]=rotated.positions.subarray(i,i+2);
  rotated.positions[i]=x*.8-y*.6;rotated.positions[i+1]=x*.6+y*.8;
 }
 const thin=cube();
 for(let i=2;i<thin.positions.length;i+=3)thin.positions[i]*=.075;
 for(const mesh of [cube(1),nested,rotated,thin]){
  const opts={voxelSize:.25,origin:[.015,.035,.055],band:2};
  const baseline=meshField.voxelizeSparseMesh(mesh,opts);
  const fast=meshField.voxelizeSparseMesh(mesh,{...opts,signMode:'scanline'});
  assert.equal(fast.signMode,'scanline');
  assert.deepEqual([...fast.field.samples()],[...baseline.field.samples()]);
  assert.ok(fast.rayTriangleTests+fast.windingEvaluations<baseline.windingEvaluations/2);
 }
});

test('near-surface scanline fallback still obeys the solid-angle budget',()=>{
 const nearSurface=cube(1.000001);
 assert.throws(()=>meshField.voxelizeSparseMesh(nearSurface,{signMode:'scanline',band:1,maxWindingEvaluations:10}),/fallback winding budget/i);
 assert.throws(()=>meshField.voxelizeSparseMesh(nearSurface,{signMode:'unknown'}),/unknown sparse signing/i);
});

test('scanline signing picks the cheapest axis for a long thin solid without changing signs',()=>{
 const source=cube(1.4);
 for(let i=0;i<source.positions.length;i++)source.positions[i]*=[.45,2.5,.62][i%3];
 const opts={voxelSize:.16,origin:[.019,-.033,.043],band:2};
 const winding=meshField.voxelizeSparseMesh(source,opts);
 const fixed=meshField.voxelizeSparseMesh(source,{...opts,signMode:'scanline',scanAxis:'x'});
 const auto=meshField.voxelizeSparseMesh(source,{...opts,signMode:'scanline'});
 assert.equal(auto.scanAxis,'y');assert.equal(fixed.scanAxis,'x');
 assert.deepEqual([...auto.field.samples()],[...fixed.field.samples()]);
 assert.deepEqual([...auto.field.samples()],[...winding.field.samples()]);
 assert.ok(auto.rayTriangleTests<fixed.rayTriangleTests*.45);
 assert.throws(()=>meshField.voxelizeSparseMesh(source,{...opts,signMode:'scanline',scanAxis:'bad'}),/scanline axis/i);
});

test('a second scan direction resolves ambiguous rays without changing the signed field',()=>{
 const source=cube(1.53),voxelSize=.25,s=2**-17;
 const opts={voxelSize,origin:[0,-s*voxelSize,-s*Math.SQRT2*voxelSize],band:2};
 const winding=meshField.voxelizeSparseMesh(source,opts);
 const single=meshField.voxelizeSparseMesh(source,{...opts,signMode:'scanline',scanAxis:'x',scanAlternate:false});
 const retried=meshField.voxelizeSparseMesh(source,{...opts,signMode:'scanline',scanAxis:'x'});
 assert.ok(single.windingEvaluations>1000);
 assert.ok(retried.alternateQueries>0);
 assert.equal(retried.windingEvaluations,0);
 assert.deepEqual([...retried.field.samples()],[...single.field.samples()]);
 assert.deepEqual([...retried.field.samples()],[...winding.field.samples()]);
});
