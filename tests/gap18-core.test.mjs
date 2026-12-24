import test from 'node:test';
import assert from 'node:assert/strict';
import {FrameDiagnostics,PreviewGovernor,readCapabilities} from '../app/src/main/assets/js/gap18-performance.mjs';
import {ChunkGeometryStore,MemoryChunkBackend} from '../app/src/main/assets/js/gap18-chunks.mjs';
import {MeshJobPool,runMeshJob} from '../app/src/main/assets/js/gap18-jobs.mjs';

test('frame diagnostics retain bounded samples; interrupted/background frames do not pollute metrics',()=>{
 const d=new FrameDiagnostics(8);
 for(let i=0;i<20;i++) d.record(10+i);
 assert.deepEqual(d.report(),{samples:8,p50:25,p95:29,worst:29});
 assert.equal(d.record(5000),false);
 assert.deepEqual(d.report(),{samples:0,p50:null,p95:null,worst:null});
});
test('adaptive quality uses sustained windows and explicit quality preferences',()=>{
 const g=new PreviewGovernor({window:5,upAfter:3});
 for(let i=0;i<5;i++) g.record(33,60,true);
 assert.equal(g.scale,.8);
 for(let i=0;i<5;i++) g.record(33,60,true);
 assert.equal(g.scale,.64);
 for(let i=0;i<14;i++) g.record(8,60,true);
 assert.equal(g.scale,.64);
 g.record(8,60,true);assert.equal(g.scale,.8);
 g.record(12,60,false);assert.equal(g.scale,1);
});
test('capability detection never presents an unsupported API as a verified GPU',()=>{
 assert.equal(readCapabilities({navigator:{hardwareConcurrency:8},Worker:function(){}}).webGPUAvailable,false);
 assert.equal(readCapabilities({navigator:{gpu:{},hardwareConcurrency:8},Worker:function(){}}).webGPUAvailable,true);
 assert.equal(readCapabilities({navigator:{gpu:{},hardwareConcurrency:8},Worker:function(){}}).recommendedWorkers,4);
});
test('chunk store streams exact position slices and conflicting edits fail without partial publication',async()=>{
 const backend=new MemoryChunkBackend();
 const store=new ChunkGeometryStore(backend,{chunkVertices:4,cacheBytes:48});
 const positions=Float32Array.from({length:36},(_,i)=>i+.25);
 const first=await store.put('mesh',positions);
 const chunks=[];
 for await(const c of store.stream('mesh')) chunks.push(...c.positions);
 assert.deepEqual(chunks,Array.from(positions));
 assert.ok(store.stats().cacheBytes<=48);
 const second=await store.edit('mesh',first.version,[{offset:6,values:new Float32Array([99,98,97])}]);
 assert.equal(second.version,2);
 await assert.rejects(store.edit('mesh',first.version,[{offset:0,values:new Float32Array([0,0,0])}]),/conflict/i);
 const result=await store.read('mesh');assert.equal(result[6],99);assert.equal(result[9],9.25);
 const signal=AbortSignal.abort();await assert.rejects(store.edit('mesh',2,[{offset:0,values:new Float32Array([0,0,0])}],{signal}),/abort/i);
 assert.deepEqual(await store.read('mesh'),result);
});
test('chunk edits crossing boundaries retain exact values and reject non-finite coordinates',async()=>{
 const store=new ChunkGeometryStore(new MemoryChunkBackend(),{chunkVertices:2,cacheBytes:24});
 await store.put('m',Float32Array.from({length:12},(_,i)=>i));
 await store.edit('m',1,[{offset:3,values:new Float32Array([42,43,44,45,46,47])}]);
 assert.deepEqual(await store.read('m'),new Float32Array([0,1,2,42,43,44,45,46,47,9,10,11]));
 await assert.rejects(store.edit('m',2,[{offset:0,values:new Float32Array([NaN,0,0])}]),/finite/i);
 assert.equal((await store.read('m'))[0],0);
});
test('bounded job pool FIFO serial fallback preserves source ownership and validates malformed input',async()=>{
 const pool=new MeshJobPool({size:2,maxPending:4});
 const p=new Float32Array([0,0,0,1,0,0,0,1,0]),i=new Uint32Array([0,1,2]);
 const a=pool.submit('normals',{positions:p,indices:i});
 const b=pool.submit('bounds',{positions:p});
 assert.deepEqual(await a,runMeshJob('normals',{positions:p,indices:i}));
 assert.deepEqual(await b,runMeshJob('bounds',{positions:p}));
 assert.equal(p.byteLength,36);
 await assert.rejects(pool.submit('normals',{positions:p,indices:Uint32Array.of(0,1,8)}),/index/i);
 pool.dispose();
 await assert.rejects(pool.submit('bounds',{positions:p}),/closed/i);
});
test('queued/running cancellation releases capacity and cannot publish results',async()=>{
 const pool=new MeshJobPool({size:1,maxPending:2});
 const p=new Float32Array([0,0,0,1,0,0,0,1,0]);
 const ctl=new AbortController();
 const a=pool.submit('bounds',{positions:p},{signal:ctl.signal});ctl.abort();
 await assert.rejects(a,/abort/i);
 const b=await pool.submit('bounds',{positions:p});assert.deepEqual(b.max,[1,1,0]);pool.dispose();
});
test('job queue limits and parallel cancellation are transactional',async()=>{
 const pool=new MeshJobPool({size:1,maxPending:1,maxBytes:48});
 const p=new Float32Array([0,0,0,1,0,0,0,1,0]);const cap=new AbortController();
 const active=pool.submit('bounds',{positions:p},{signal:cap.signal});
 await assert.rejects(pool.submit('bounds',{positions:p}),/budget/i);
 cap.abort();await assert.rejects(active,/abort/i);
 assert.deepEqual(pool.stats(),{active:0,queued:0,bytes:0,workers:0});
 pool.dispose();
});
test('a competing store invalidates stream publication even when cached chunks were read',async()=>{
 const backend=new MemoryChunkBackend(),a=new ChunkGeometryStore(backend,{chunkVertices:1,cacheBytes:24}),b=new ChunkGeometryStore(backend);
 await a.put('m',new Float32Array([1,2,3,4,5,6]));
 await a.read('m');const iter=a.stream('m');
 assert.deepEqual((await iter.next()).value.positions,new Float32Array([1,2,3]));
 await b.edit('m',1,[{offset:3,values:new Float32Array([7,8,9])}]);
 await assert.rejects(iter.next(),/conflict/i);
 const positions=await a.read('m');assert.deepEqual(positions,new Float32Array([1,2,3,7,8,9]));
});
test('concurrent requests for same chunk do not inflate cached bytes',async()=>{
 const backend=new MemoryChunkBackend(),store=new ChunkGeometryStore(backend,{chunkVertices:1,cacheBytes:24});
 const m=await store.put('m',new Float32Array([1,2,3,4,5,6]));
 const replies=await Promise.all([store.chunk('m',m,0),store.chunk('m',m,0),store.chunk('m',m,0)]);
 assert.equal(store.stats().cacheBytes,12);assert.equal(store.stats().entries,1);
 assert.deepEqual(replies[0],new Float32Array([1,2,3]));
 replies[0][0]=99;assert.equal((await store.chunk('m',m,0))[0],1);
});
