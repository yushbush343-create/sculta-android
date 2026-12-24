import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import {translateSelectedPaged} from '../app/src/main/assets/js/gap18-live-paged.mjs';
import {MemoryChunkBackend} from '../app/src/main/assets/js/gap18-chunks.mjs';
import {applySculptHistoryEntry} from '../app/src/main/assets/js/sculpt-core.mjs';
function fixture(){
 const mesh=new THREE.Mesh(new THREE.PlaneGeometry(5,5,24,24),new THREE.MeshStandardMaterial()),root=new THREE.Group();root.add(mesh);
 const backend=new MemoryChunkBackend(),history=[];
 const view={modelRoot:root,selectedObject:mesh,componentMode:'object',geometryShared:()=>false,
   recordSculptEdit:e=>{history.push(e);return true;},refreshSculptVertices:(m,ids)=>{m.geometry.attributes.position.needsUpdate=true;m.geometry.computeBoundingBox();},
   describeEditState:()=>({}),onEditChange:()=>{}};
 return {mesh,view,backend,history};
}
test('selected static local mesh translate uses streamed edit and existing exact sculpt undo/redo without replacing normals, UVs or index',async()=>{
 const {mesh,view,backend,history}=fixture(),g=mesh.geometry,p=g.attributes.position,original=p.array.slice(),uv=g.attributes.uv,idx=g.index;
 const expected=original.slice();for(let i=0;i<expected.length;i+=3)expected[i]+=0.5;
 const report=await translateSelectedPaged(view,[0.5,0,0],{openBackend:()=>backend,cacheBytes:1024,chunkVertices:50});
 assert.equal(report.vertices,p.count);assert.ok(report.chunks>1);assert.ok(report.peakCacheBytes<=1024);assert.equal(backend.manifests.size,0);
 assert.deepEqual(p.array,expected);assert.equal(g.attributes.uv,uv);assert.equal(g.index,idx);assert.equal(history.length,1);
 applySculptHistoryEntry(p.array,history[0],'undo');assert.deepEqual(p.array,original);
 applySculptHistoryEntry(p.array,history[0],'redo');assert.deepEqual(p.array,expected);
});
test('cancellation and stale state do not mutate live geometry or history; mask and shared input rejected',async()=>{
 const {mesh,view,backend,history}=fixture(),p=mesh.geometry.attributes.position,original=p.array.slice();
 const ctl=new AbortController();await assert.rejects(translateSelectedPaged(view,[0.25,0,0],{openBackend:()=>backend,chunkVertices:50,signal:ctl.signal,onProgress:()=>ctl.abort()}),{name:'AbortError'});
 await assert.rejects(translateSelectedPaged(view,[0.25,0,0],{openBackend:()=>backend,chunkVertices:50,onProgress:()=>{p.needsUpdate=true;}}),/changed/i);
 mesh.userData.scultaMask=Float32Array.of(1);await assert.rejects(translateSelectedPaged(view,[1,0,0],{openBackend:()=>backend}),/mask/i);delete mesh.userData.scultaMask;
 view.geometryShared=()=>true;await assert.rejects(translateSelectedPaged(view,[1,0,0],{openBackend:()=>backend}),/independent/i);
 assert.deepEqual(p.array,original);assert.equal(history.length,0);assert.equal(backend.manifests.size,0);assert.equal(backend.stages.size,0);
});
