import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openStreamCache,CacheFrameStream} from '../app/src/main/assets/js/gap15-stream-cache.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const encoder=new TextEncoder();
function glb({external=false,source='fixture.abc',digest='a'.repeat(64),provenance=true,morph=false,requiredExtension=false}={}){
 const doc={asset:{version:'2.0'},buffers:[{byteLength:36,...(external?{uri:'https://example.invalid/mesh.bin'}:{})}],bufferViews:[{buffer:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};
 if(provenance)doc.nodes[0].extras={scultaSourceId:'source:fixture',scultaSourceReference:JSON.stringify({schema:'sculta-interchange/1',sourceName:source,format:'abc',sha256:digest})};
 if(morph)doc.meshes[0].primitives[0].targets=[{POSITION:0}];if(requiredExtension){doc.extensionsUsed=['EXT_mesh_gpu_instancing'];doc.nodes[0].extensions={EXT_mesh_gpu_instancing:{attributes:{TRANSLATION:0}}};}
 const raw=encoder.encode(JSON.stringify(doc)),size=(raw.length+3)&~3,b=new Uint8Array(20+size+8+36),v=new DataView(b.buffer);v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,b.length,true);v.setUint32(12,size,true);v.setUint32(16,0x4e4f534a,true);b.fill(32,20,20+size);b.set(raw,20);v.setUint32(20+size,36,true);v.setUint32(24+size,0x004e4942,true);return b;
}
function make(frames=[glb(),glb(),glb()],modify=()=>{}){
 let offset=0;
 const manifest={schema:'sculta-stream-cache/1',source:{name:'fixture.abc',sha256:'a'.repeat(64)},startFrame:1,fps:24,frames:frames.map((bytes,i)=>{const row={frame:i+1,offset,length:bytes.length,sha256:sha(bytes)};offset+=bytes.length;return row;})};modify(manifest);
 const meta=encoder.encode(JSON.stringify(manifest)),header=new Uint8Array(12);header.set(encoder.encode('SCACHE1\0'));new DataView(header.buffer).setUint32(8,meta.length,true);
 return new Blob([header,meta,...frames]);
}
test('cache reads header/index then only selected slices and exposes exact frame time',async()=>{
 const blob=make(),reads=[];
 const source={size:blob.size,slice(start,end){reads.push([start,end]);return blob.slice(start,end);}};
 const cache=await openStreamCache(source);assert.equal(reads.length,2);assert.equal(cache.manifest.frames.length,3);assert.equal(cache.time(2),2/24);
 const f=await cache.read(2);assert.equal(reads.length,3);assert.equal(f.report.triangles,1);assert.equal(f.report.vertices,3);assert.equal(f.bytes.length,glb().length);
 assert.throws(()=>cache.time(3),/frame/i);
});
test('cache index rejects traversal, overlap, trailing data, malformed hashes, unsafe json and budgets',async()=>{
 for(const modify of [m=>m.source.name='../x.abc',m=>m.frames[1].offset=0,m=>m.frames[0].length=1e8,m=>m.frames[0].sha256='oops',m=>m.frames[2].frame=8,m=>m.fps=0,m=>m.frames[0].prototype={}])await assert.rejects(openStreamCache(make(undefined,modify)));
 await assert.rejects(openStreamCache(new Blob([make(),new Uint8Array(4)])),/length/i);
});
test('stream frame validates SHA and native GLB before decoding without following URLs',async()=>{
 const cache=await openStreamCache(make([glb(),glb({external:true})]));await cache.read(0);await assert.rejects(cache.read(1),/external/i);
 const broken=await openStreamCache(make(undefined,m=>m.frames[0].sha256='0'.repeat(64)));await assert.rejects(broken.read(0),/digest/i);
});
test('stream replacement, cancellation, stale decode disposal and resident frame bounds',async()=>{
 const cache=await openStreamCache(make()),disposed=[],published=[],pending=[];
 const stream=new CacheFrameStream({decode:async f=>new Promise(resolve=>pending.push(()=>resolve({id:f.index}))),dispose:f=>disposed.push(f.id),publish:f=>published.push(f.id)});
 stream.attach(cache);
 const a=stream.seek(0);while(!pending.length)await new Promise(r=>setTimeout(r,1));
 const b=stream.seek(1);while(pending.length<2)await new Promise(r=>setTimeout(r,1));
 pending[1]();assert.equal(await b,true);pending[0]();assert.equal(await a,false);assert.deepEqual(published,[1]);assert.deepEqual(disposed,[0]);
 const c=stream.seek(2);while(pending.length<3)await new Promise(r=>setTimeout(r,1));pending[2]();assert.equal(await c,true);assert.deepEqual(disposed,[0,1]);
 stream.close();assert.deepEqual(disposed,[0,1,2]);
});


test('cache refuses mismatched or missing per-frame provenance, nonstatic morphs and unadmitted extensions',async()=>{
 for(const [options,pattern] of [[{source:'other.abc'},/provenance/i],[{digest:'b'.repeat(64)},/provenance/i],[{provenance:false},/provenance/i],[{morph:true},/static/i],[{requiredExtension:true},/extension/i]]){
   const cache=await openStreamCache(make([glb(),glb(options)]));await cache.read(0);await assert.rejects(cache.read(1),pattern);
 }
});
