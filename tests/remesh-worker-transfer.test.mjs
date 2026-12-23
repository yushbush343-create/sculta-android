import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';

test('remesh transfers worker-owned mask and face-set buffers with the render mesh',async()=>{
 const originalSelf=globalThis.self;
 let packet;
 const entries=[];
 globalThis.self={postMessage(data, transfer){
  if(!data.positions){if(data.error)throw Error(data.error);return;}
  for(const key of ['positions','indices','normals','mask','faceIds']){
   const view=data[key];
   entries.push({key,buffer:view.buffer,length:view.byteLength,transferred:transfer.includes(view.buffer)});
  }
  for(const {positions,indices} of data.previewInputs){
   assert.ok(transfer.includes(positions.buffer));
   assert.ok(transfer.includes(indices.buffer));
  }
  packet=structuredClone(data,{transfer});
 }};
 try{
  await import('../app/src/main/assets/js/remesh-worker.mjs');
  const geometry=new BoxGeometry(2,2,2);
  const positions=geometry.attributes.position.array,indices=Uint32Array.from(geometry.index.array);
  const previewPositions=positions.slice(),previewIndices=indices.slice();
  const data=structuredClone({method:'sparse',resolution:16,budget:8000,parts:[{
   positions:previewPositions,indices:previewIndices,mask:new Float32Array(positions.length/3).fill(.25),
   faceIds:Uint8Array.from({length:indices.length/3},(_,i)=>Math.floor(i/2)+1)
  }]},{transfer:[previewPositions.buffer,previewIndices.buffer]});
  await self.onmessage({data});
  assert.equal(data.parts[0].positions.byteLength,0);
  assert.equal(data.parts[0].indices.byteLength,0);
  assert.deepEqual(packet.previewInputs,[{positions,indices}]);
  assert.ok(packet);
  for(const {key,buffer,length,transferred} of entries){
   assert.ok(transferred,key+' must be transferred');
   assert.equal(buffer.byteLength,0);
   assert.equal(packet[key].byteLength,length);
  }
  assert.equal(new Set(packet.faceIds).size,6);
  assert.ok(packet.mask.every(v=>Math.abs(v-.25)<1e-6));
  assert.equal(positions.byteLength,24*3*4,'The input stays intact.');
 }finally{
  if(originalSelf===undefined)delete globalThis.self;else globalThis.self=originalSelf;
 }
});
