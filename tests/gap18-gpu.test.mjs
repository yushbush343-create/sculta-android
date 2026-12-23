import test from 'node:test';
import assert from 'node:assert/strict';
import {computeGeometryNormals,geometryGPUInput,assembleNormals} from '../app/src/main/assets/js/gap18-gpu.mjs';
import {runMeshJob,MeshJobPool} from '../app/src/main/assets/js/gap18-jobs.mjs';
const positions=new Float32Array([0,0,0,1,0,0,0,1,0,0,0,1]),indices=new Uint32Array([0,1,2,0,3,1]);
test('packed GPU face inputs preserve corner ordering',()=>{
 const packed=geometryGPUInput(positions,indices);
 assert.deepEqual([...packed],[0,0,0,1,0,0,0,1,0,0,0,0,0,0,1,1,0,0]);
 assert.deepEqual(assembleNormals(4,indices,new Float32Array([0,0,1,0,1,0])),runMeshJob('normals',{positions,indices}).normals);
});
test('GPU absence or failed allocation falls back to CPU with explicit backend label',async()=>{
 for(const kernel of [null,()=>{throw Error('GPU failed.');}]){
   const result=await computeGeometryNormals({positions,indices},{kernel});
   assert.equal(result.backend,'cpu');assert.deepEqual(result.normals,runMeshJob('normals',{positions,indices}).normals);
 }
});
test('unsupported geometry input is rejected before GPU or CPU execution',async()=>{
 await assert.rejects(computeGeometryNormals({positions,indices:Uint32Array.of(0,1,100)},{kernel:null}),/index/i);
});
test('GPU geometry jobs integrate through bounded pool and preserve caller buffers',async()=>{
 const pool=new MeshJobPool({size:1});
 const r=await pool.submit('normals-gpu',{positions,indices});
 assert.deepEqual(r.normals,runMeshJob('normals',{positions,indices}).normals);assert.equal(r.backend,'cpu');
 assert.equal(positions.byteLength,48);pool.dispose();
});
