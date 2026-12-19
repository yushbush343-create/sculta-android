import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleAdaptiveMesh} from '../app/src/main/assets/js/adaptive-field-sampling.mjs';

const indices=Uint32Array.of(0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5);
const box=(half=1)=>Float32Array.of(-half,-half,-half,half,-half,-half,half,half,-half,-half,half,-half,
 -half,-half,half,half,-half,half,half,half,half,-half,half,half);
const signed=field=>[...field.samples()];
test('certified planar tiles replace exact mesh queries without changing any crossing or distance',()=>{
 const mesh={positions:box(),indices},opts={voxelSize:1/12,size:32};
 const normal=sampleAdaptiveMesh(mesh,opts),optimized=sampleAdaptiveMesh(mesh,{...opts,certifiedPlanes:true});
 assert.ok(optimized.stats.certifiedBlocks>0&&optimized.stats.analyticSamples>0);
 assert.ok(optimized.stats.exactSamples<normal.stats.exactSamples);
 assert.deepEqual(optimized.cells,normal.cells);
 const a=signed(optimized.field),b=signed(normal.field);
 assert.equal(a.length,b.length);
 for(let i=0;i<a.length;i++)assert.deepEqual(a[i],b[i]);
});
test('certified tiles do not assume outward signs on an inward-wound source',()=>{
 const inward=indices.slice();
 for(let i=0;i<inward.length;i+=3)[inward[i+1],inward[i+2]]=[inward[i+2],inward[i+1]];
 const mesh={positions:box(),indices:inward},opts={voxelSize:.125};
 const normal=sampleAdaptiveMesh(mesh,opts),optimized=sampleAdaptiveMesh(mesh,{...opts,certifiedPlanes:true});
 assert.equal(optimized.stats.certifiedBlocks,0);
 assert.deepEqual(signed(optimized.field),signed(normal.field));
});

test('certified planes skip a thin slab whose opposite wall is near the block size',()=>{
 const mesh={positions:box().map((v,i)=>i%3===2?v*.15:v),indices},opts={voxelSize:.125};
 const expected=sampleAdaptiveMesh(mesh,opts),result=sampleAdaptiveMesh(mesh,{...opts,certifiedPlanes:true});
 assert.equal(result.stats.certificateVisits,0);
 assert.equal(result.stats.certifiedBlocks,0);
 assert.deepEqual(result.cells,expected.cells);
 const a=signed(result.field),b=signed(expected.field);
 assert.equal(a.length,b.length);
 for(let i=0;i<a.length;i++)assert.deepEqual(a[i],b[i]);
});

test('certified coplanar quad patches reduce distance queries across source triangulation diagonals',()=>{
 const mesh={positions:box(),indices};
 const baseline=sampleAdaptiveMesh(mesh,{voxelSize:.125,certifiedPlanes:true});
 const paired=sampleAdaptiveMesh(mesh,{voxelSize:.125,certifiedPlanes:true,mergeCoplanarPairs:true});
 assert.ok(paired.stats.analyticSamples>baseline.stats.analyticSamples*1.25);
 assert.ok(paired.stats.exactSamples<baseline.stats.exactSamples);
 assert.deepEqual(paired.cells,baseline.cells);
 const a=signed(paired.field),b=signed(baseline.field);
 assert.equal(a.length,b.length);
 for(let i=0;i<a.length;i++)assert.deepEqual(a[i],b[i]);
});

test('coplanar pairing does not certify the missing area of a concave two-triangle patch',async()=>{
 const {createPlanarTileCertifier}=await import('../app/src/main/assets/js/adaptive-planar-tiles.mjs');
 const a=[0,0,1],b=[8,0,1],c=[2,4,1],d=[16,-.2,1];
 const pair=Float64Array.from([...a,...b,...c,...b,...a,...d]);
 const certify=createPlanarTileCertifier(pair,{mergeCoplanarPairs:true});
 assert.equal(certify([6,0,0],2),null);
});
