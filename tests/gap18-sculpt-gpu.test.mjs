import test from 'node:test';
import assert from 'node:assert/strict';
import {computeSculptDabGPU,validateSculptDabInput} from '../app/src/main/assets/js/gap18-sculpt-gpu.mjs';
import {applySelectedGPUDab} from '../app/src/main/assets/js/gap18-live-gpu-sculpt.mjs';
import {beginSculptStroke,applySculptBrushSample} from '../app/src/main/assets/js/sculpt-core.mjs';
import {MeshJobPool} from '../app/src/main/assets/js/gap18-jobs.mjs';
import * as THREE from 'three';
const input=()=>({positions:Float32Array.of(0,0,0,.5,0,0,1,0,0,0,.25,0),vertexMask:Float32Array.of(0,.5,0,1),center:[0,0,0],normal:[0,0,1],radius:1,strength:.5,pressure:.8,brush:'draw',falloff:'smooth',geometryRadius:2});
function expected(x){const positions=x.positions.slice();applySculptBrushSample({...x,positions,stroke:beginSculptStroke('test')});return positions;}
test('GPU unavailable/failure/protected-output mismatch faithfully use existing CPU draw and crease brush',async()=>{
 for(const brush of ['draw','crease'])for(const kernel of [null,()=>{throw Error('Failed allocation')},x=>new Float32Array(x.positions.length).fill(100)]){
  const x={...input(),brush},before=x.positions.slice();
  const result=await computeSculptDabGPU(x,{kernel});
  assert.equal(result.backend,'cpu');assert.deepEqual(result.positions,expected(x));assert.deepEqual(x.positions,before);
  assert.deepEqual([...result.positions.slice(6)],[1,0,0,0,.25,0]);
 }
});
test('bounded GPU dab input rejects unsupported semantics, nonfinite values and malformed masks',()=>{
 for(const patch of [{brush:'grab'},{radius:0},{center:[1,0,Infinity]},{pressure:1.1},{normal:[0,0,0]},{positions:Float32Array.of(0,NaN,0)},{vertexMask:Float32Array.of(0,2,0,0)},{vertexMask:Float32Array.of(0)}])
  assert.throws(()=>validateSculptDabInput({...input(),...patch}));
});
test('worker pool fallback returns authored position copy, cancellation rejects and does not detach inputs',async()=>{
 const x=input(),pool=new MeshJobPool({size:1,workerFactory:null}),controller=new AbortController();
 try{
 const result=await pool.submit('sculpt-dab-gpu',x);assert.deepEqual(result.positions,expected(x));
 const pending=pool.submit('sculpt-dab-gpu',x,{signal:controller.signal});controller.abort();
 await assert.rejects(pending,e=>e.name==='AbortError');assert.deepEqual(x.positions,input().positions);
 }finally{pool.dispose()}
});
function fixture(){
 const x=input(),geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.BufferAttribute(x.positions,3));geometry.setIndex([0,1,3,1,2,3]);
 const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial());mesh.userData.scultaMask=x.vertexMask;
 const root=new THREE.Group();root.add(mesh);const history=[];
 const v={selectedObject:mesh,modelRoot:root,componentMode:'object',animationTracks:new Map(),riggedMeshes:new Set(),
  geometryShared:()=>false,refreshSculptVertices(_m,ids){assert.ok(ids.length);geometry.attributes.position.needsUpdate=true;geometry.computeVertexNormals();},
  recordSculptEdit(e){history.push(e);return true},onEditChange(){},describeEditState(){return {}},history};
 return {v,x,mesh,geometry};
}
test('live application commits a single changed-vertices sculpt history and respects masks',async()=>{
 const {v,x,geometry}=fixture(),reference=expected(x),result=await applySelectedGPUDab(v,x,{submit:async(_op,data)=>computeSculptDabGPU(data,{kernel:null})});
 assert.equal(result.changedVertices,2);assert.equal(v.history.length,1);assert.deepEqual(geometry.attributes.position.array,reference);assert.deepEqual([...v.history[0].vertexIndices],[0,1]);
 assert.deepEqual([...v.history[0].before],[0,0,0,.5,0,0]);
});
test('live stale edit, cancellation and history rejection never overwrite source',async()=>{
 for(const mode of ['change','abort','history']){
  const {v,x,geometry}=fixture(),before=x.positions.slice(),control=new AbortController();
  if(mode==='history')v.recordSculptEdit=()=>false;
  const pending=applySelectedGPUDab(v,x,{signal:control.signal,submit:async(_op,data)=>{
   const result=await computeSculptDabGPU(data,{kernel:null});
   if(mode==='change')geometry.attributes.position.array[0]=.25;
   if(mode==='abort')control.abort();
   return result;
  }});
  await assert.rejects(pending);if(mode==='change')before[0]=.25;
  assert.deepEqual(geometry.attributes.position.array,before);assert.equal(v.history.length,0);
 }
});
test('worker result cannot change a fully protected vertex or publish stale mask edits',async()=>{
 for(const mode of ['protected','mask']){
  const {v,x,geometry,mesh}=fixture(),original=x.positions.slice();
  await assert.rejects(applySelectedGPUDab(v,x,{submit:async(_op,data)=>{
    const result=await computeSculptDabGPU(data,{kernel:null});
    if(mode==='protected')result.positions[11]=.4;
    else mesh.userData.scultaMask[0]=1;
    return result;
  }}),/protected|changed/i);
  assert.deepEqual(geometry.attributes.position.array,original);assert.equal(v.history.length,0);
 }
});
