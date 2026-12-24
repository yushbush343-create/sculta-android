import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryChunkBackend,ChunkGeometryStore} from '../app/src/main/assets/js/gap18-chunks.mjs';
const positions=Float32Array.of(1,2,3,4,5,6);
const make=()=>{let time=1000;return {clock:()=>time,advance:ms=>time+=ms}};
test('expired private stage and committed temporary snapshot are reclaimed, permanent and live data survive',async()=>{
 const {clock,advance}=make(),backend=new MemoryChunkBackend({clock,leaseMs:100}),store=new ChunkGeometryStore(backend,{chunkVertices:1});
 await store.put('permanent',positions);await store.put('old-temp',positions,{temporary:true});
 await backend.beginStage('old-stage',2);await backend.stage('old-stage',0,positions.subarray(0,3));
 advance(80);await store.put('live-temp',positions,{temporary:true});await backend.beginStage('live-stage',2);await backend.stage('live-stage',0,positions.subarray(0,3));
 advance(21);
 const result=await backend.reclaimExpired();assert.deepEqual(result,{stages:1,temporaries:1,pages:3});
 assert.deepEqual(await store.read('permanent'),positions);assert.deepEqual(await store.read('live-temp'),positions);
 assert.equal(await backend.manifest('old-temp'),undefined);assert.equal(backend.stages.has('old-stage'),false);assert.ok(backend.stages.has('live-stage'));
 await assert.rejects(backend.stage('old-stage',1,positions.subarray(3)),/lease/i);
 await assert.rejects(backend.publishStage('m',0,{version:1,length:6,width:3,count:2},'old-stage'),/lease/i);
});
test('read and streamed write renew lease; stalled writer fenced after expiry even before cleanup',async()=>{
 const {clock,advance}=make(),backend=new MemoryChunkBackend({clock,leaseMs:100}),store=new ChunkGeometryStore(backend,{chunkVertices:1});
 await store.put('temp',positions,{temporary:true});const it=store.stream('temp');await it.next();advance(90);await it.next();advance(90);
 assert.deepEqual(await backend.reclaimExpired(),{stages:0,temporaries:0,pages:0});
 await backend.beginStage('s',2);await backend.stage('s',0,positions.subarray(0,3));advance(101);
 await assert.rejects(backend.stage('s',1,positions.subarray(3)),/lease/i);
 await assert.rejects(backend.publishStage('m',0,{version:1,length:6,width:3,count:2},'s'),/lease/i);
 await assert.rejects(store.read('temp'),/lease/i);
 assert.equal((await backend.reclaimExpired()).stages,1);
});
test('cached reader and in-flight transform cannot confuse deleted/recreated mesh at same version',async()=>{
 const backend=new MemoryChunkBackend(),a=new ChunkGeometryStore(backend,{chunkVertices:1}),b=new ChunkGeometryStore(backend,{chunkVertices:1});
 await a.put('aba',positions);await a.read('aba');const iter=a.stream('aba');await iter.next();
 await b.remove('aba',1);await b.put('aba',Float32Array.of(7,8,9,10,11,12));await assert.rejects(iter.next(),/conflict/i);
 assert.deepEqual(await a.read('aba'),Float32Array.of(7,8,9,10,11,12));
 await assert.rejects(a.transform('aba',1,async({index,positions})=>{if(index===0){await b.remove('aba',1);await b.put('aba',Float32Array.of(21,22,23,24,25,26));}return positions;}),/conflict/i);
 assert.deepEqual(await a.read('aba'),Float32Array.of(21,22,23,24,25,26));
});
