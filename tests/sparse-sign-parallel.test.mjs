import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {mergeVertices} from '../app/src/main/assets/vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import {prepareSparseField,signSparseBlock,voxelizeSparseMesh} from '../app/src/main/assets/js/sparse-mesh-field.mjs';
import * as parallel from '../app/src/main/assets/js/sparse-sign-parallel.mjs';

function mesh(){
 const g=new T.BoxGeometry(2,2,2);g.deleteAttribute('normal');g.deleteAttribute('uv');
 const welded=mergeVertices(g);
 return {positions:welded.attributes.position.array,indices:Uint32Array.from(welded.index.array)};
}
class TestWorker extends EventTarget{
 constructor(corrupt=false){super();this.corrupt=corrupt;}
 postMessage(packet,transfer){
  this.sent=packet;
  const data=structuredClone(packet,{transfer});
  queueMicrotask(()=>{
   const blocks=data.blocks.map(block=>signSparseBlock(block,data.triangles));
   if(this.corrupt){
    const index=blocks[0].values.findIndex(Number.isFinite);
    blocks[0].values[index]+=2;
   }
   this.dispatchEvent(new MessageEvent('message',{data:{blocks}}));
  });
 }
 terminate(){this.closed=true;}
}

test('parallel block signing transfers owned arrays and matches the serial field',async()=>{
 const source=mesh(),plan=prepareSparseField(source),serial=voxelizeSparseMesh(source),ports=[];
 const completed=await parallel.signSparseField(plan,{hardwareConcurrency:8,minWinding:0,createWorker(){
  const p=new TestWorker();ports.push(p);return p;
 }});
 assert.equal(completed.signingWorkers,2);
 assert.equal(completed.windingEvaluations,serial.windingEvaluations);
 assert.deepEqual([...completed.field.samples()],[...serial.field.samples()]);
 assert.equal(ports.length,2);assert.ok(ports.every(p=>p.closed&&p.sent.blocks[0].values.byteLength===0));
});

test('parallel sign scheduling sends an independently owned triangle buffer to each shard',async()=>{
 const input=mesh(),options={voxelSize:.125,signMode:'scanline'};
 const expected=voxelizeSparseMesh(input,options),plan=prepareSparseField(input,options),buffers=[];
 const {signSparseBatch}=await import('../app/src/main/assets/js/sparse-sign-core.mjs');
 const result=await parallel.signSparseField(plan,{hardwareConcurrency:8,minScanSamples:0,
  runShard(blocks,triangles,settings){
   buffers.push(triangles.buffer);
   const data=structuredClone({blocks,triangles},{transfer:[triangles.buffer,...blocks.map(b=>b.values.buffer)]});
   return {promise:Promise.resolve(signSparseBatch(data.blocks,data.triangles,settings)),close(){}};
  }
 });
 assert.equal(result.signingWorkers,2);
 assert.equal(new Set(buffers).size,2);
 assert.ok(buffers.every(b=>b.byteLength===0));
 assert.ok(plan.signTriangles.byteLength>0,'Serial fallback retains its own source triangles.');
 assert.deepEqual([...result.field.samples()],[...expected.field.samples()]);
});

test('bad parallel magnitudes fall back atomically to serial signing',async()=>{
 const source=mesh(),opts={voxelSize:.24,origin:[.019,-.033,.043]},plan=prepareSparseField(source,opts),serial=voxelizeSparseMesh(source,opts),ports=[];
 const unsigned=[...plan.field.samples()];
 let fallbackStarted=false;
 const completed=await parallel.signSparseField(plan,{hardwareConcurrency:8,minWinding:0,onProgress({completed}){
  if(completed!==0||!ports.length)return;
  fallbackStarted=true;
  assert.deepEqual([...plan.field.samples()],unsigned,'A bad second shard must not apply any signs before fallback.');
 },createWorker(){
  const p=new TestWorker(ports.length===1);ports.push(p);return p;
 }});
 assert.equal(completed.signingWorkers,1);
 assert.equal(fallbackStarted,true);
 assert.deepEqual([...completed.field.samples()],[...serial.field.samples()]);
 assert.ok(ports.every(p=>p.closed));
});

test('small or low-core jobs do not create extra workers',async()=>{
 const source=mesh(),plan=prepareSparseField(source);
 const completed=await parallel.signSparseField(plan,{hardwareConcurrency:2,minWinding:0,createWorker(){
  assert.fail('low-core job must not spawn a worker');
 }});
 assert.equal(completed.signingWorkers,1);
});

test('parallel scanlines keep each primary ray with one worker and match serial signs',async()=>{
 const source=mesh(),opts={voxelSize:.12,origin:[.019,-.033,.043],signMode:'scanline',scanAxis:'x'};
 const plan=prepareSparseField(source,opts),serial=voxelizeSparseMesh(source,opts),shards=[];
 const {signSparseBatch}=await import('../app/src/main/assets/js/sparse-sign-core.mjs');
 const result=await parallel.signSparseField(plan,{hardwareConcurrency:8,minScanSamples:0,
  runShard(blocks,triangles,settings){
   assert.equal(settings.signMode,'scanline');assert.equal(settings.scanAxis,'x');
   shards.push(new Set(blocks.map(({origin:p})=>p[1]+':'+p[2])));
   return {promise:Promise.resolve(signSparseBatch(blocks,triangles,settings)),close(){}};
  }
 });
 assert.equal(result.signingWorkers,2);
 assert.equal(shards.length,2);
 assert.ok([...shards[0]].every(tile=>!shards[1].has(tile)));
 assert.deepEqual([...result.field.samples()],[...serial.field.samples()]);
 assert.equal(result.rayTriangleTests,serial.rayTriangleTests);
 assert.equal(result.windingEvaluations,serial.windingEvaluations);
});

test('a failed scanline shard falls back to the same serial reference',async()=>{
 const source=mesh(),opts={voxelSize:.12,signMode:'scanline'};
 const plan=prepareSparseField(source,opts),serial=voxelizeSparseMesh(source,opts);
 let starts=0,closed=0;
 const result=await parallel.signSparseField(plan,{hardwareConcurrency:8,minScanSamples:0,runShard(){
  starts++;return {promise:Promise.reject(Error('Scanline task failed')),close(){closed++;}};
 }});
 assert.equal(starts,2);assert.ok(closed>=2);
 assert.equal(result.parallelFallback,true);
 assert.equal(result.signingWorkers,1);
 assert.deepEqual([...result.field.samples()],[...serial.field.samples()]);
});

test('parallel winding balances large blocks first without changing the curved field',async()=>{
 const g=new T.TorusGeometry(1,.4,8,12);g.deleteAttribute('normal');g.deleteAttribute('uv');
 const welded=mergeVertices(g);
 const source={positions:welded.attributes.position.array,indices:Uint32Array.from(welded.index.array)};
 const opts={voxelSize:.12,origin:[0,-.033,.043]},plan=prepareSparseField(source,opts);
 const weights=[];
 const {signSparseBatch}=await import('../app/src/main/assets/js/sparse-sign-core.mjs');
 const result=await parallel.signSparseField(plan,{hardwareConcurrency:8,runShard(blocks,triangles,settings){
  weights.push(blocks.reduce((size,block)=>size+block.count,0));
  return {promise:Promise.resolve(signSparseBatch(blocks,triangles,settings)),close(){}};
 }});
 assert.equal(result.signingWorkers,2);
 assert.equal(weights[0]+weights[1],4065);
 assert.ok(Math.max(...weights)<=2040,'Expected winding shards to share the 4,065 samples evenly.');
 const serial=voxelizeSparseMesh(source,opts);
 assert.equal(result.windingEvaluations,serial.windingEvaluations);
 assert.deepEqual([...result.field.samples()],[...serial.field.samples()]);
});

for(const signMode of ['winding','scanline'])for(const corrupt of [false,true])
test(`bounded ${signMode} waves preserve serial signs, late corruption=${corrupt}`,async()=>{
 const source=mesh(),opts={voxelSize:.07,signMode},plan=prepareSparseField(source,opts);
 const serial=voxelizeSparseMesh(source,opts),sizes=[];
 const {signSparseBatch}=await import('../app/src/main/assets/js/sparse-sign-core.mjs');
 let active=0,peak=0;
 const result=await parallel.signSparseField(plan,{hardwareConcurrency:8,minWinding:0,minScanSamples:0,
  runShard(blocks,triangles,settings){
   sizes.push(blocks.length);peak=Math.max(peak,++active);
   const reply=signSparseBatch(blocks,triangles,settings);
   if(corrupt&&sizes.length===3)reply[0].values[reply[0].values.findIndex(Number.isFinite)]+=1;
   return {promise:Promise.resolve(reply),close(){active--;}};
  }});
 assert.ok(sizes.length>2&&Math.max(...sizes)<=32,JSON.stringify(sizes));
 assert.equal(peak,2);assert.equal(active,0);
 assert.equal(result.parallelFallback,corrupt);
 assert.deepEqual([...result.field.samples()],[...serial.field.samples()]);
 assert.equal(result.rayTriangleTests,serial.rayTriangleTests);
});
