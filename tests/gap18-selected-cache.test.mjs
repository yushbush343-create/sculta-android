import test from 'node:test';
import assert from 'node:assert/strict';
import {cacheSelectedGeometry} from '../app/src/main/assets/js/gap18-selected-cache.mjs';
import {MemoryChunkBackend} from '../app/src/main/assets/js/gap18-chunks.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
function fake(){
 const root=new T.Group(),mesh=new T.Mesh(new T.PlaneGeometry(10,10,80,80),new T.MeshStandardMaterial());root.add(mesh);
 return {view:{modelRoot:root,selectedObject:mesh},mesh,backend:new MemoryChunkBackend()};
}
test('live selected mesh position streams byte-exactly under cache budget and remains untouched',async()=>{
 const {view,mesh,backend}=fake(),original=mesh.geometry.attributes.position.array.slice();
 const report=await cacheSelectedGeometry(view,{openBackend:()=>backend,cacheBytes:4096,chunkVertices:256});
 assert.equal(report.vertices,mesh.geometry.attributes.position.count);assert.equal(report.bytes,original.byteLength);
 assert.ok(report.peakCacheBytes<=4096);assert.ok(report.chunks>1);assert.deepEqual(mesh.geometry.attributes.position.array,original);
 assert.equal(backend.manifests.size,0,'temporary snapshot should be cleaned up');
});
test('rejects unsafe geometry selection, interrupted streams and stale scene',async()=>{
 const {view,mesh,backend}=fake();view.selectedObject=null;
 await assert.rejects(cacheSelectedGeometry(view,{openBackend:()=>backend}),/select/i);view.selectedObject=mesh;
 const ctl=new AbortController();ctl.abort();
 await assert.rejects(cacheSelectedGeometry(view,{openBackend:()=>backend,signal:ctl.signal}),/abort/i);
 await assert.rejects(cacheSelectedGeometry(view,{openBackend:()=>backend,chunkVertices:256,onProgress:()=>{mesh.geometry.attributes.position.needsUpdate=true;}}),/changed/i);
 assert.equal(backend.manifests.size,0);
});
