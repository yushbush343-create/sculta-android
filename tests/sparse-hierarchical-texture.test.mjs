import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,CapsuleGeometry,TorusGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {runSparsePreviewInWorker} from '../app/src/main/assets/js/sparse-remesh.mjs';

test('hierarchical mixed cells project two UVs without moving colors or labels into another material region',async()=>{
 const g=new BoxGeometry(2,2,2),p=g.attributes.position.array,baseUv=g.attributes.uv.array;
 const materialIds=Uint8Array.from({length:g.index.count/3},(_,i)=>Math.floor(i/2)%2);
 const layer=(scale,inset)=>Float32Array.from(baseUv,(v,i)=>i%2?v:((Math.floor(i/8)%2)+inset+scale*v)/2);
 const part={positions:p,indices:g.index.array,materialCount:2,materialIds,uv:layer(.9,.05),uvAlt:layer(.8,.1),
  mask:new Float32Array(p.length/3).fill(.45),colors:new Float32Array(p.length/3*4).fill(.65)};
 const out=await runSparsePreviewInWorker([part],16,1300,true,{hierarchicalField:true,mixedCells:true});
 assert.equal(out.indices.length/3,1164);
 assert.equal(out.colors.length,out.positions.length/3*4);
 assert.ok(out.colors.every(v=>Math.abs(v-.65)<1e-5));
 assert.ok(out.mask.every(v=>Math.abs(v-.45)<1e-5));
 assert.equal(new Set(out.materialIds).size,2);
 for(let i=0;i<out.indices.length;i++){
  const v=out.indices[i],material=out.materialIds[Math.floor(i/3)];
  assert.equal(Math.floor(2*out.uv[2*v]),material);
  assert.equal(Math.floor(2*out.uvAlt[2*v]),material);
 }
});

test('hierarchical mixed capsule fits regular extraction or keeps the warned mesh if projection work is exhausted',async()=>{
 const g=new CapsuleGeometry(.5,1,6,24),{position,uv}=g.attributes;
 for(let i=0;i<position.array.length;i++)
  if(Math.abs(position.array[i])<1e-7)position.array[i]=0;
 const uvAlt=Float32Array.from(uv.array,(v,i)=>i%2?v:1-v);
 const part={positions:position.array,indices:g.index.array,uv:uv.array,uvAlt};
 const regular=await runSparsePreviewInWorker([part],16,32000,true,{hierarchicalField:true});
 const mixed=await runSparsePreviewInWorker([part],16,32000,true,{hierarchicalField:true,mixedCells:true});
 const tight=await runSparsePreviewInWorker([part],16,1200,true,{hierarchicalField:true,mixedCells:true});
 const limited=await runSparsePreviewInWorker([part],16,32000,true,{hierarchicalField:true,mixedCells:true,projectionBudget:200000});
 assert.equal(regular.indices.length/3,3028);
 assert.equal(mixed.poleUvFallback,true);
 assert.deepEqual(mixed.positions,regular.positions);
 assert.deepEqual(mixed.indices,regular.indices);
 assert.deepEqual(mixed.uv,regular.uv);
 assert.deepEqual(mixed.uvAlt,regular.uvAlt);
 const starved=await runSparsePreviewInWorker([part],16,1200,true,{hierarchicalField:true,mixedCells:true,projectionBudget:150000});
 assert.equal(tight.poleUvFallback,true);
 assert.equal(limited.poleUvFallback,undefined);
 assert.deepEqual(limited.indices,starved.indices);
 assert.deepEqual(limited.uv,starved.uv);
 assert.equal(tight.indices.length/3,1164);
 assert.equal(starved.mixedCells.coarseCells,0);
 assert.equal(tight.rawTriangles,3028);
 assert.equal(starved.wrappedUvCollapsedFaces,92);
 assert.equal(tight.wrappedUvStretchFaces,0);
 assert.ok(tight.sampleDeviation<.002);
 assert.ok(Math.abs(mixed.volume-regular.volume)<1e-6);
 assert.equal(regular.wrappedUvCollapsedFaces,0);
 assert.equal(mixed.wrappedUvCollapsedFaces,0);
 assert.equal(tight.wrappedUvCollapsedFaces,0);
});

test('tight mixed pole extraction preserves both UV sets and RGBA without increasing the preview size',async()=>{
 const g=new CapsuleGeometry(.5,1,6,24),{position,uv}=g.attributes;
 const positions=position.array.map(x=>Math.abs(x)<1e-7?0:x);
 const part={positions,indices:g.index.array,uv:uv.array,uvAlt:uv.array.map((v,i)=>i%2?v:1-v),
  mask:new Float32Array(position.count).fill(.35),colors:new Float32Array(position.count*4).fill(.7)};
 const preview=projectionBudget=>runSparsePreviewInWorker([part],16,1200,true,
  {hierarchicalField:true,mixedCells:true,projectionBudget});
 const out=await preview();
 assert.equal(out.wrappedUvCollapsedFaces,0);
 assert.equal(out.wrappedUvStretchFaces,0);
 assert.ok(out.indices.length/3<=1164);
 assert.ok(out.uvAlt.every((v,i)=>Math.abs(v-(i%2?out.uv[i]:1-out.uv[i]))<1e-6));
 assert.ok(out.mask.every(x=>Math.abs(x-.35)<1e-6));
 assert.ok(out.colors.every(x=>Math.abs(x-.7)<1e-6));
 assert.ok(Math.abs(out.volume-out.originalVolume)<1e-5);
});

for(const channel of ['mask','red','alpha']){
 test('mixed resolution protects a narrow '+channel+' transition without disabling distant merges',async()=>{
  const g=new BoxGeometry(2,2,2,8,8,8),{position}=g.attributes;
  const part={positions:position.array,indices:g.index.array};
  const width=channel==='mask'?1:4,offset=channel==='alpha'?3:0;
  const values=new Float32Array(position.count*width);
  values[40*width+offset]=1;
  const field=channel==='mask'?'mask':'colors';
  part[field]=values;
  const result=await runSparsePreviewInWorker([part],16,4000,true,{mixedCells:true,signMode:'scanline'});
  assert.ok(result.mixedCells.protectedCells>0&&result.mixedCells.coarseCells>0);
  assert.ok(Math.max(...result[field])>.7);
 });
}

test('mixed torus keeps its hole and eliminates wrapped UV collapses in both sampling paths',async()=>{
 const g=new TorusGeometry(.73,.27,12,28),{position,uv}=g.attributes;
 const part={positions:position.array.map(x=>Math.abs(x)<1e-7?0:x),indices:g.index.array,
  uv:uv.array,uvAlt:uv.array.map((v,i)=>i%2?v:1-v)};
 for(const hierarchicalField of [false,true]){
  const out=await runSparsePreviewInWorker([part],24,hierarchicalField?3400:32000,true,{hierarchicalField,mixedCells:true,signMode:'scanline'});
  assert.equal(out.wrappedUvCollapsedFaces,0);
  assert.equal(out.wrappedUvStretchFaces,0);
  assert.equal(out.indices.length/3,3328);
  assert.ok(out.sampleDeviation<.002);
  assert.ok(Math.abs(out.volume-out.originalVolume)<1e-5);
 }
});

test('oblique mixed transitions preserve the signed shell, mirrored UV channels and region pairs',async()=>{
 const {closedShellSignature}=await import('../app/src/main/assets/js/sparse-adaptive-density.mjs');
 const g=new BoxGeometry(2,1.5,1,6,6,6).rotateY(.31).translate(-2.3,.7,1.1);
 const {position,uv}=g.attributes;
 const materialIds=Uint8Array.from({length:g.index.count/3},(_,i)=>Math.floor(i/72)%2);
 const faceIds=materialIds.map(x=>x+5);
 const part={positions:position.array,indices:g.index.array,uv:uv.array,
  uvAlt:uv.array.map((v,i)=>i%2?v:1-v),faceIds,materialIds,materialCount:2};
 for(const hierarchicalField of [true,false]){
  const result=await runSparsePreviewInWorker([part],24,12000,true,{mixedCells:true,signMode:'scanline',hierarchicalField});
  assert.ok(result.mixedCells.fineCells>0&&result.mixedCells.coarseCells>0);
  assert.ok(result.faceIds.every((v,i)=>v===result.materialIds[i]+5));
  assert.equal(new Set(result.materialIds).size,2);
  assert.ok(result.uvAlt.every((v,i)=>Math.abs(v-(i%2?result.uv[i]:1-result.uv[i]))<1e-6));
  const ids=new Map(),points=[],idx=result.indices.map(v=>{
   const point=result.positions.slice(v*3,v*3+3),key=point.join(',');
   if(!ids.has(key)){ids.set(key,ids.size);points.push(...point);}
   return ids.get(key);
  });
  assert.equal(closedShellSignature(Float32Array.from(points),idx),'2:1');
  assert.ok(Math.abs(result.volume-3)<1e-5);
 }
});
