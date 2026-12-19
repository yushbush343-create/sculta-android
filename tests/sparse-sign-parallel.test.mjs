import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {mergeVertices} from '../app/src/main/assets/vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import {prepareSparseField,signSparseBlock,voxelizeSparseMesh} from '../app/src/main/assets/js/sparse-mesh-field.mjs';
import * as parallel from '../app/src/main/assets/js/sparse-sign-parallel.mjs';

function mesh(){
 const g=new T.BoxGeometry(2,2,2);g.deleteAttribute('normal');g.deleteAttribute('uv');
 const welded=mergeVertices(g);
 return {positions:welded.attributes.position.array,indices:Uint32Array.from(welded.index.array)};
}
class TestWorker extends EventTarget{
 constructor(corrupt=false){super();this.corrupt=corrupt;}
 postMessage(packet,transfer){
  this.sent=packet;
  const data=structuredClone(packet,{transfer});
  queueMicrotask(()=>{
   const blocks=data.blocks.map(block=>signSparseBlock(block,data.triangles));
   if(this.corrupt){
    const index=blocks[0].values.findIndex(Number.isFinite);
    blocks[0].values[index]+=2;
   }
   this.dispatchEvent(new MessageEvent('message',{data:{blocks}}));
  });
 }
 terminate(){this.closed=true;}
}

test('parallel block signing transfers owned arrays and matches the serial field',async()=>{
 const source=mesh(),plan=prepareSparseField(source),serial=voxelizeSparseMesh(source),ports=[];
 const completed=await parallel.signSparseField(plan,{hardwareConcurrency:8,minWinding:0,createWorker(){
  const p=new TestWorker();ports.push(p);return p;
 }});
 assert.equal(completed.signingWorkers,2);
 assert.equal(completed.windingEvaluations,serial.windingEvaluations);
 assert.deepEqual([...completed.field.samples()],[...serial.field.samples()]);
 assert.equal(ports.length,2);assert.ok(ports.every(p=>p.closed&&p.sent.blocks[0].values.byteLength===0));
});

test('bad parallel magnitudes fall back atomically to serial signing',async()=>{
 const source=mesh(),plan=prepareSparseField(source),serial=voxelizeSparseMesh(source),ports=[];
 const completed=await parallel.signSparseField(plan,{hardwareConcurrency:8,minWinding:0,createWorker(){
  const p=new TestWorker(ports.length===1);ports.push(p);return p;
 }});
 assert.equal(completed.signingWorkers,1);
 assert.deepEqual([...completed.field.samples()],[...serial.field.samples()]);
 assert.ok(ports.every(p=>p.closed));
});

test('small or low-core jobs do not create extra workers',async()=>{
 const source=mesh(),plan=prepareSparseField(source);
 const completed=await parallel.signSparseField(plan,{hardwareConcurrency:2,minWinding:0,createWorker(){
  assert.fail('low-core job must not spawn a worker');
 }});
 assert.equal(completed.signingWorkers,1);
});
