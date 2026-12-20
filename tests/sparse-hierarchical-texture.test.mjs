import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,CapsuleGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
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

test('hierarchical mixed capsule retries regular extraction only when it fits the triangle budget',async()=>{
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
 assert.equal(tight.poleUvFallback,undefined);
 assert.equal(limited.poleUvFallback,undefined);
 assert.deepEqual(limited.indices,tight.indices);
 assert.deepEqual(limited.uv,tight.uv);
 assert.equal(tight.indices.length/3,1164);
 assert.equal(tight.mixedCells.coarseCells,0);
 assert.ok(Math.abs(mixed.volume-regular.volume)<1e-6);
 assert.equal(regular.wrappedUvCollapsedFaces,0);
 assert.equal(mixed.wrappedUvCollapsedFaces,0);
 assert.ok(tight.wrappedUvCollapsedFaces>0);
});
