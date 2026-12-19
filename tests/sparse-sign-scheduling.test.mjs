import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSparseField,voxelizeSparseMesh} from '../app/src/main/assets/js/sparse-mesh-field.mjs';
import {SparseSculptVolume} from '../app/src/main/assets/js/sparse-sculpt-volume.mjs';
import {signSparseField} from '../app/src/main/assets/js/sparse-sign-parallel.mjs';

test('a single Scanline tile takes the serial path without snapshotting worker blocks',async()=>{
 const source={
  positions:Float32Array.of(-4,-.25,-.25,4,-.25,-.25,4,.25,-.25,-4,.25,-.25,-4,-.25,.25,4,-.25,.25,4,.25,.25,-4,.25,.25),
  indices:Uint32Array.of(0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5)
 };
 const opts={voxelSize:.25,origin:[0,-.875,-.875],signMode:'scanline',scanAxis:'x'};
 const plan=prepareSparseField(source,opts),serial=voxelizeSparseMesh(source,opts);
 const chunks=plan.field.chunks;
 const observed=[...chunks.call(plan.field)];
 assert.ok(observed.length>1);
 assert.equal(new Set(observed.map(({origin})=>origin.slice(1).join(':'))).size,1);
 let allocated=0;
 const staging=new Set();
 plan.field.chunks=function*(options){
  for(const block of chunks.call(this,options)){
   if(options?.scratch)staging.add(block.values.buffer);
   else allocated+=block.values.byteLength;
   yield block;
  }
 };
 const result=await signSparseField(plan,{hardwareConcurrency:8,minScanSamples:0,runShard(){
  assert.fail('A single tile must not start a second worker.');
 }});
 assert.equal(result.signingWorkers,1);
 assert.equal(result.parallelFallback,false);
 assert.deepEqual([...result.field.samples()],[...serial.field.samples()]);
 assert.equal(result.rayTriangleTests,serial.rayTriangleTests);
 assert.equal(staging.size,1);
 assert.equal(allocated,0);
});


test('ray-tile detection uses perpendicular chunk coordinates on every axis',()=>{
 const field=new SparseSculptVolume();
 assert.equal(field.hasMultipleRayTiles(0),false);
 field.set(-8,-16,-24,1);field.set(0,-16,-24,1);
 assert.equal(field.hasMultipleRayTiles(0),false);
 assert.equal(field.hasMultipleRayTiles(1),true);
 assert.equal(field.hasMultipleRayTiles(2),true);
 field.set(-8,-8,-24,1);
 assert.equal(field.hasMultipleRayTiles(0),true);
 assert.throws(()=>field.hasMultipleRayTiles(3),/axis/i);
});
