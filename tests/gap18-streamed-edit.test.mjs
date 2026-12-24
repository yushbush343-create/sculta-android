import test from 'node:test';
import assert from 'node:assert/strict';
import {ChunkGeometryStore,MemoryChunkBackend} from '../app/src/main/assets/js/gap18-chunks.mjs';

const values=Float32Array.from({length:3000},(_,i)=>i/4);
class MeteredBackend extends MemoryChunkBackend {
  constructor(){super();this.maxWrite=0;}
  async stage(id,index,positions){this.maxWrite=Math.max(this.maxWrite,positions.byteLength);return super.stage(id,index,positions);}
  async commit(id,expected,manifest,updates){this.maxWrite=Math.max(this.maxWrite,[...updates.values()].reduce((n,p)=>n+p.byteLength,0));return super.commit(id,expected,manifest,updates);}
}
test('streamed replacement writes one bounded chunk at a time and preserves exact values on subsequent edit',async()=>{
 const backend=new MeteredBackend(),store=new ChunkGeometryStore(backend,{chunkVertices:25,cacheBytes:600});
 const first=await store.put('mesh',values);
 assert.equal(backend.maxWrite,300,'put must not stage an entire mesh in RAM');
 const second=await store.transform('mesh',first.version,({positions})=>{for(let i=0;i<positions.length;i+=3)positions[i]+=2;return positions;});
 assert.equal(second.version,2);assert.equal(backend.maxWrite,300);
 const expected=values.slice();for(let i=0;i<expected.length;i+=3)expected[i]+=2;
 assert.deepEqual(await store.read('mesh'),expected);
 await store.edit('mesh',2,[{offset:75,values:new Float32Array([1,2,3])}]);expected.set([1,2,3],75);
 assert.deepEqual(await store.read('mesh'),expected);
 assert.equal(backend.manifests.size,1);assert.equal(backend.chunks.size,1);assert.equal(backend.stages.size,0);
 await store.remove('mesh',3);assert.equal(backend.chunks.size,0);
});
test('cancelled or malformed transform never replaces CAS target; staged chunks removed',async()=>{
 const backend=new MemoryChunkBackend(),store=new ChunkGeometryStore(backend,{chunkVertices:25,cacheBytes:300});
 await store.put('m',values);const ctl=new AbortController();
 await assert.rejects(store.transform('m',1,({index,positions})=>{if(index===5)ctl.abort();positions[0]=42;return positions;},{signal:ctl.signal}),{name:'AbortError'});
 await assert.rejects(store.transform('m',1,({index,positions})=>{if(index===6)positions[0]=NaN;return positions;}),/finite/i);
 assert.deepEqual(await store.read('m'),values);assert.equal((await backend.manifest('m')).version,1);
 assert.equal(backend.manifests.size,1);assert.equal(backend.chunks.size,1);assert.equal(backend.stages.size,0);
});
test('competing edit wins; streamed transform cannot clobber it or leave stages',async()=>{
 const backend=new MemoryChunkBackend(),a=new ChunkGeometryStore(backend,{chunkVertices:25}),b=new ChunkGeometryStore(backend);
 await a.put('m',values);
 await assert.rejects(a.transform('m',1,async({index,positions})=>{if(index===4)await b.edit('m',1,[{offset:0,values:new Float32Array([9,8,7])}]);return positions;}),/conflict/i);
 const expected=values.slice();expected.set([9,8,7]);assert.deepEqual(await a.read('m'),expected);
 assert.equal(backend.manifests.size,1);assert.equal(backend.chunks.size,1);assert.equal(backend.stages.size,0);
});
