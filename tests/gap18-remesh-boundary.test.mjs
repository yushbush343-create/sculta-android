import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {loadSculta} from '../app/src/main/assets/engine/sculta-edge.mjs';
import {planRemesh,runRemesh,encodeRemeshAsset} from '../app/src/main/assets/js/remesh-core.mjs';
const engine=await loadSculta(new Response(await readFile(new URL('../app/src/main/assets/engine/sculta.wasm',import.meta.url))));
const mesh=g=>({positions:g.attributes.position.array,indices:g.index.array});
test('bounded binary GLB remesh transport uses exact normalized Float32 positions and checked indexed triangles',()=>{
 const p=mesh(new T.SphereGeometry(1,32,24)),plan=planRemesh([p],16,20000);
 const obj=encodeRemeshAsset(p,plan,'obj'),glb=encodeRemeshAsset(p,plan,'glb');
 assert.ok(glb.byteLength<obj.byteLength*.5,[obj.byteLength,glb.byteLength]);
 const d=new DataView(glb.buffer);assert.equal(d.getUint32(0,true),0x46546c67);assert.equal(d.getUint32(8,true),glb.length);
 assert.throws(()=>encodeRemeshAsset(p,plan,'unsafe'));
});
test('real pinned engine preserves authored geometry and mask/region remesh parity via binary and existing text transport',()=>{
 const p=mesh(new T.SphereGeometry(1,16,12));p.mask=Float32Array.from({length:p.positions.length/3},(_,i)=>(p.positions[i*3]+1)/2);
 p.faceIds=Uint8Array.from({length:p.indices.length/3},(_,i)=>i%3+1);
 const inputs=[p],baseline=p.positions.slice(),indices=p.indices.slice();
 const legacy=runRemesh(engine,inputs,16,20000,false,{transport:'obj'});
 const modern=runRemesh(engine,inputs,16,20000,false,{transport:'glb'});
 assert.ok(Math.abs(modern.originalVolume-legacy.originalVolume)<1e-9);assert.ok(Math.abs(modern.volume-legacy.volume)<1e-9);
 assert.deepEqual(modern.positions,legacy.positions);assert.deepEqual(modern.indices,legacy.indices);
 assert.deepEqual(modern.mask,legacy.mask);assert.deepEqual(modern.faceIds,legacy.faceIds);
 assert.deepEqual(p.positions,baseline);assert.deepEqual(p.indices,indices);
 assert.equal(modern.boundary.transport,'glb');assert.ok(modern.boundary.inputBytes<legacy.boundary.inputBytes);
});
test('binary transport fallback remains explicit; invalid selection fails before sending',()=>{
 const p=mesh(new T.BoxGeometry(2,1,3).translate(.2,.1,.3));
 const a=runRemesh(engine,[p],16,20000,true,{transport:'obj'}),b=runRemesh(engine,[p],16,20000,true,{transport:'auto'});
 assert.ok(Math.abs(a.originalVolume-b.originalVolume)<1e-6);assert.ok(Math.abs(a.volume-b.volume)<1e-6);
 assert.equal(a.indices.length,b.indices.length);
 assert.throws(()=>runRemesh(engine,[mesh(new T.PlaneGeometry())],16,20000),/solid/i);
});
test('automatic transport only selects binary for exact normalized input and preserves asymmetric local axes',()=>{
 const p=mesh(new T.BoxGeometry(2,1,3)),legacy=runRemesh(engine,[p],16,20000,false,{transport:'obj'});
 const auto=runRemesh(engine,[p],16,20000,false,{transport:'auto'});
 // Non-dyadic normalization (span=3) uses source Float64 text semantics.
 assert.equal(auto.boundary.transport,'obj');assert.deepEqual(auto.positions,legacy.positions);
 const exact=mesh(new T.BoxGeometry(2,1,4));
 const a=runRemesh(engine,[exact],16,20000,false,{transport:'obj'}),b=runRemesh(engine,[exact],16,20000,false,{transport:'auto'});
 assert.equal(b.boundary.transport,'glb');
 assert.deepEqual(b.positions,a.positions);assert.deepEqual(b.indices,a.indices);
 const ranges=[0,1,2].map(j=>Math.max(...b.positions.filter((v,i)=>i%3===j))-Math.min(...b.positions.filter((v,i)=>i%3===j)));
 assert.ok(ranges[2]>ranges[0]&&ranges[0]>ranges[1]);
});
test('actual standard remesh worker uses pinned WASM binary/legacy admission and transfers edited geometry',async()=>{
 const originalSelf=globalThis.self,originalFetch=globalThis.fetch,packets=[];
 globalThis.fetch=async url=>{
   if(url instanceof URL&&url.pathname.endsWith('/engine/sculta.wasm'))return new Response(await readFile(url));
   return originalFetch(url);
 };
 globalThis.self={navigator:{hardwareConcurrency:1},postMessage(data,transfer){
  if(data.error)throw Error(data.error);
  assert.ok(transfer.includes(data.positions.buffer));
  assert.ok(transfer.includes(data.indices.buffer));
  packets.push(structuredClone(data,{transfer}));
 }};
 try{
  await import('../app/src/main/assets/js/remesh-worker.mjs');
  for(const [geometry,mode] of [[new T.BoxGeometry(2,1,4),'glb'],[new T.BoxGeometry(2,1,3),'obj']]){
   const p=mesh(geometry),before=p.positions.slice(),indices=p.indices.slice();
   // Transfer-owned caller snapshot, analogous to actual WebView worker input.
   const input=structuredClone({parts:[{positions:before,indices}],resolution:16,budget:20000,preserve:false,method:'standard'},
     {transfer:[before.buffer,indices.buffer]});
   await self.onmessage({data:input});
   const result=packets.at(-1);assert.equal(result.boundary.transport,mode);
   const reference=runRemesh(engine,[p],16,20000,false,{transport:mode});
   assert.deepEqual(result.positions,reference.positions);assert.deepEqual(Array.from(result.indices),Array.from(reference.indices));
   assert.ok(result.normals.length===result.positions.length);
   assert.deepEqual(result.previewInputs[0].positions,p.positions);assert.deepEqual(result.previewInputs[0].indices,p.indices);
   assert.equal(input.parts[0].positions.byteLength,0);assert.equal(input.parts[0].indices.byteLength,0);
  }
 }finally{
   globalThis.fetch=originalFetch;
   if(originalSelf===undefined)delete globalThis.self;else globalThis.self=originalSelf;
 }
});
