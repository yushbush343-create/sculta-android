import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inspectWasm, reviewPinnedRelease, RELEASE_PINS, REQUIRED_EXPORTS} from '../scripts/gap14-sprong-wasm-preflight.mjs';

// Pure structural synthetic WASM: return-only function bodies; never run.
const leb=n=>{const b=[];do{let c=n%128;n=Math.floor(n/128);if(n)c|=128;b.push(c);}while(n);return b;};
const text=s=>[...leb(s.length),...Buffer.from(s)];
const sec=(id,payload)=>[id,...leb(payload.length),...payload];
const wasm=(memory=[1,1,2],{unexpected=false,start=false,missing=false}={})=>{
 const exports=REQUIRED_EXPORTS.filter(e=>e!=='memory').filter((e,i)=>!missing||i!==0).flatMap(e=>[...text(e),0,unexpected?1:0]);
 const memoryImport=memory===null;
 const chunks=[[0,97,115,109,1,0,0,0],sec(1,[1,0x60,0,0])];
 if(unexpected)chunks.push(sec(2,[1,...text('env'),...text('unexpected'),0,0]));
 if(memoryImport)chunks.push(sec(2,[1,...text('env'),...text('memory'),2,1,1,2]));
 chunks.push(sec(3,[1,0]));if(!memoryImport)chunks.push(sec(5,[1,...memory]));
 chunks.push(sec(7,[...leb(REQUIRED_EXPORTS.length-(missing?1:0)),...text('memory'),2,0,...exports]));
 if(start)chunks.push(sec(8,[0]));
 chunks.push(sec(10,[1,2,0,0x0b]));return new Uint8Array(chunks.flat());
};

test('static read-only ABI/memory preflight accepts a bounded synthetic binary without claiming inference or provenance',()=>{
 const raw=wasm(),r=inspectWasm(raw);
 assert.equal(r.structurallyCompatible,true);assert.equal(r.memory.maximumPages,2);assert.equal(r.memory.maximumBytes,131072);
 assert.equal(r.inferenceVerified,false);assert.equal(r.instantiated,false);
 assert.equal(r.sha256,createHash('sha256').update(raw).digest('hex'));
});
test('rejects oversized/unbounded/shared/imported memory, hidden start, side-effect capability and missing exports',()=>{
 for(const raw of [wasm([1,1,...leb(32768)]),wasm([0,1]),wasm([3,1,2]),wasm(null),wasm([1,1,2],{unexpected:true}),wasm([1,1,2],{start:true}),wasm([1,1,2],{missing:true})]){
  assert.equal(inspectWasm(raw).structurallyCompatible,false);
 }
});
test('rejects corrupted/truncated or oversized files and never trusts an unknown artifact identity',()=>{
 const raw=wasm();assert.equal(inspectWasm(raw.slice(0,-1)).structurallyCompatible,false);
 assert.throws(()=>inspectWasm(new Uint8Array(1024*1024+1)),/1 MiB/);
 const out=reviewPinnedRelease(raw,'sprongmotion.wasm');assert.equal(out.pinnedArtifactVerified,false);assert.equal(out.eligibleForExecution,false);
 assert.throws(()=>reviewPinnedRelease(raw,'other'),/Unknown pinned/);assert.equal(RELEASE_PINS['sprongmotion.wasm'].bytes,128217);
});
