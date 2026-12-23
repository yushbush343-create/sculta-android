import test from 'node:test';
import assert from 'node:assert/strict';
import * as storage from '../app/src/main/assets/js/sparse-sculpt-volume.mjs';

test('sparse signed distances address negative chunk faces and leave unsampled voxels unknown',()=>{
 const volume=new storage.SparseSculptVolume({maxChunks:6});
 for(const [x,d] of [[-9,-1],[-8,-.5],[-1,0],[0,.25],[7,.5],[8,1]])volume.set(x,0,0,d);
 assert.equal(volume.get(-9,0,0),-1);
 assert.equal(volume.get(-8,0,0),-.5);
 assert.equal(volume.get(-1,0,0),0);
 assert.equal(volume.get(0,0,0),.25);
 assert.equal(volume.get(7,0,0),.5);
 assert.equal(volume.get(8,0,0),1);
 assert.equal(volume.get(0,1,0),undefined);
 assert.equal(volume.get(1_000_000,-1_000_000,1_000_000),undefined);
 assert.deepEqual(volume.stats,{chunks:4,samples:6,allocatedBytes:4*8**3*4});
 assert.throws(()=>volume.set(0.25,0,0,1),/integer grid coordinates/i);
 assert.throws(()=>volume.set(0,0,0,Number.MAX_VALUE),/finite float32 distance/i);
});

test('sparse batch validates before writing and never exceeds the chunk budget',()=>{
 const field=new storage.SparseSculptVolume({maxChunks:2});
 field.set(0,0,0,.5);
 assert.throws(()=>field.writeBatch(Int32Array.from([0,0,0,-1,0,0,8,0,0]),Float32Array.from([1,2,3])),/chunk budget/i);
 assert.throws(()=>field.writeBatch(Int32Array.from([0,0,0,-1,0,0]),Float32Array.from([1,Infinity])),/finite float32 distance/i);
 assert.equal(field.get(0,0,0),.5);
 assert.equal(field.get(-1,0,0),undefined);
 assert.equal(field.get(8,0,0),undefined);
 assert.deepEqual(field.stats,{chunks:1,samples:1,allocatedBytes:2048});
 const xyz=Int32Array.from([0,0,0,8,0,-1,8,0,-1]),sdf=Float32Array.from([1,-1,0]);
 field.writeBatch(xyz,sdf);
 sdf.fill(10);
 assert.equal(field.get(0,0,0),1);
 assert.equal(field.get(8,0,-1),0);
 assert.deepEqual(field.stats,{chunks:2,samples:2,allocatedBytes:4096});
 assert.throws(()=>field.writeBatch(Int32Array.of(1,2),Float32Array.of(1)),/packed xyz/i);
 assert.throws(()=>new storage.SparseSculptVolume({maxChunks:4097}),/chunk budget/i);
});

test('sparse sample iteration is deterministic and deleting the last sample frees the chunk',()=>{
 const coordinates=[[7,-1,8,-.5],[8,0,8,1],[-1,-2,8,-.25],[-1,-2,-9,0]];
 const first=new storage.SparseSculptVolume({maxChunks:4}),second=new storage.SparseSculptVolume({maxChunks:4});
 for(const a of coordinates)first.set(...a);
 for(const a of [...coordinates].reverse())second.set(...a);
 const samples=[...first.samples()];
 assert.deepEqual(samples,[...second.samples()]);
 assert.deepEqual(new Set(samples.map(a=>a.join(':'))),new Set(coordinates.map(a=>a.join(':'))));
 samples[0][3]=23;
 assert.equal(first.get(-1,-2,-9),0);
 assert.equal(first.clear(-1,-2,-9),true);
 assert.equal(first.clear(-1,-2,-9),false);
 assert.equal(first.get(-1,-2,-9),undefined);
 assert.deepEqual(first.stats,{chunks:3,samples:3,allocatedBytes:6144});
 first.set(200,200,200,.25);
 assert.equal(first.stats.chunks,4);
});

test('sparse chunks expose sorted isolated snapshots for bounded block processing',()=>{
 const volume=new storage.SparseSculptVolume();
 volume.set(8,0,0,.5);volume.set(-1,-1,-1,-.25);volume.set(-8,-8,-8,0);
 const blocks=[...volume.chunks()];
 assert.deepEqual(blocks.map(b=>[b.origin,b.side,b.count]),[[[-8,-8,-8],8,2],[[8,0,0],8,1]]);
 assert.equal(blocks[0].values.length,512);assert.equal(blocks[0].values[0],0);
 assert.equal(blocks[0].values[511],-.25);assert.ok(Number.isNaN(blocks[0].values[1]));
 blocks[0].values[511]=1;
 assert.equal(volume.get(-1,-1,-1),-.25);
});

test('sign-only block commits cannot change magnitudes, occupancy or neighboring samples',()=>{
 const field=new storage.SparseSculptVolume();
 field.set(0,0,0,.25);field.set(1,0,0,.5);field.set(8,0,0,1);
 const first=[...field.chunks()][0];
 first.values[0]=-.25;first.values[1]=.75;
 assert.throws(()=>field.applyBlockSigns(first),/sample magnitude/i);
 assert.equal(field.get(0,0,0),.25,'invalid block must commit nothing');
 first.values[1]=.5;first.values[2]=0;
 assert.throws(()=>field.applyBlockSigns(first),/sample occupancy/i);
 first.values[2]=NaN;
 field.applyBlockSigns(first);
 assert.equal(field.get(0,0,0),-.25);
 assert.equal(field.get(1,0,0),.5);assert.equal(field.get(8,0,0),1);
 assert.equal(field.stats.samples,3);
});

test('minimum-distance writes retain the closest Float32 sample and enforce the chunk budget',()=>{
 const field=new storage.SparseSculptVolume({maxChunks:1});
 assert.equal(field.setMin(-1,-1,-1,1/3),true);
 assert.equal(field.setMin(-1,-1,-1,.8),false);
 assert.equal(field.setMin(-1,-1,-1,.33333334),false,'A Float32 tie is unchanged.');
 assert.equal(field.get(-1,-1,-1),Math.fround(1/3));
 assert.equal(field.setMin(-1,-1,-1,.25),true);
 assert.throws(()=>field.setMin(0,-1,-1,.1),/chunk budget/i);
 assert.throws(()=>field.setMin(-1,-1,-1,NaN),/finite Float32/i);
 assert.equal(field.get(-1,-1,-1),.25);
 assert.equal(field.stats.samples,1);
});

test('compact signed chunks cut allocation while preserving ordered reads and lazy edits',()=>{
 const field=new storage.SparseSculptVolume({maxChunks:4});
 for(const [x,y,z,d] of [[-8,-8,-8,-.45],[-1,-5,-2,0],[-8,-2,-3,.6],[1,2,3,-1],[7,7,7,3]])
  field.set(x,y,z,d);
 const before=field.stats,values=[...field.samples()],chunks=[...field.chunks()];
 assert.equal(field.compactSparseBlocks(),2);
 assert.equal(field.compactSparseBlocks(),0);
 assert.ok(field.stats.allocatedBytes<before.allocatedBytes*.2);
 assert.equal(field.stats.samples,before.samples);
 assert.deepEqual([...field.samples()],values);
 assert.deepEqual([...field.chunks()],chunks);
 assert.equal(field.get(-7,-8,-8),undefined);
 assert.equal(field.get(-1,-5,-2),0);
 assert.equal(field.setMin(-8,-8,-8,0),false);
 assert.ok(field.stats.allocatedBytes<before.allocatedBytes*.2);
 assert.equal(field.setMin(-8,-8,-8,-1),true);
 assert.equal(field.get(-8,-8,-8),-1);
 assert.equal(field.clear(7,7,7),true);
 assert.equal(field.clear(7,7,7),false);
 assert.equal(field.stats.samples,4);
});

test('compact chunks accept valid sign-only updates without widening or mutating on failure',()=>{
 const field=new storage.SparseSculptVolume();
 field.set(0,0,0,.25);field.set(7,7,7,-.75);
 field.compactSparseBlocks();
 const before=field.stats.allocatedBytes,snapshot=[...field.chunks()][0];
 snapshot.values[0]=-.25;snapshot.values[511]=.75;
 field.applyBlockSigns(snapshot);
 assert.equal(field.stats.allocatedBytes,before);
 assert.equal(field.get(0,0,0),-.25);
 assert.equal(field.get(7,7,7),.75);
 snapshot.values[0]=.25;snapshot.values[511]=.7;
 assert.throws(()=>field.applyBlockSigns(snapshot),/sample magnitude/i);
 assert.equal(field.get(0,0,0),-.25);
 assert.equal(field.get(7,7,7),.75);
});

test('read all eight cell corners from dense, packed, and cross-block field storage without filling unknowns',()=>{
 const field=new storage.SparseSculptVolume();
 for(const [x,y,z,d] of [[-8,-8,-8,-.45],[-7,-8,-8,0],[-7,-7,-7,.61],
   [-1,-1,-1,-.5],[0,-1,-1,0],[-1,0,0,.2],[0,0,0,1],[7,7,7,.7],[8,8,8,1]])
  field.set(x,y,z,d);
 const options=[[-8,-8,-8],[-1,-1,-1],[7,7,7],[16,16,16],[2147483646,0,0]],scratch=Array(8).fill(9);
 const expected=(x,y,z)=>Array.from({length:8},(_,i)=>field.get(x+(i&1),y+(i>>>1&1),z+(i>>>2)));
 for(const packed of [false,true]){
  if(packed)field.compactSparseBlocks();
  for(const p of options){
   assert.equal(field.readCell(...p,scratch),scratch);
   assert.deepEqual(scratch,expected(...p));
  }
 }
 assert.throws(()=>field.readCell(2147483647,0,0),/integer grid coordinates/i);
});

test('sign batches commit only after every dense and packed block is valid',()=>{
 const field=new storage.SparseSculptVolume({maxChunks:2});
 for(let i=0;i<257;i++)field.set(i%8,Math.floor(i/8)%8,Math.floor(i/64),.5);
 field.set(8,0,0,.25);
 assert.equal(field.compactSparseBlocks(),1);
 const original=[...field.samples()],storageBytes=field.stats.allocatedBytes;
 const [dense,packed]=Array.from(field.chunks(),block=>{
  block.values=block.values.map(value=>-value);
  return block;
 });
 assert.throws(()=>field.applyBatchSigns([dense,dense]),/duplicate/i);
 packed.values[0]=NaN;
 assert.throws(()=>field.applyBatchSigns([dense,packed]),/occupancy/i);
 assert.deepEqual([...field.samples()],original);
 packed.values[0]=-.25;
 field.applyBatchSigns([dense,packed]);
 assert.deepEqual([...field.samples()],original.map(([x,y,z,value])=>[x,y,z,-value]));
 assert.equal(field.stats.allocatedBytes,storageBytes);
});
