import test from 'node:test';
import assert from 'node:assert/strict';
import {validateImportAsync,ImportPreflight} from '../app/src/main/assets/js/gap15-import-async.mjs';
const obj=new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
function fakeWorker(){
  return {terminated:false,postMessage(message,transfers){this.message=message;this.transfers=transfers;},terminate(){this.terminated=true;},emit(data){this.onmessage?.({data});}};
}
test('worker owns transferred private bytes, not caller bytes; progress monotonic and final valid report',async()=>{
  const worker=fakeWorker(),progress=[];
  const p=validateImportAsync(obj,'mesh.obj',{workerFactory:()=>worker,onProgress:x=>progress.push(x)});
  assert.notEqual(worker.message.bytes.buffer,obj.buffer);
  assert.deepEqual(worker.transfers,[worker.message.bytes.buffer]);
  const {id}=worker.message;
  worker.emit({id,progress:20,stage:'parse'});
  worker.emit({id,progress:15,stage:'old'});
  worker.emit({id:id+1,progress:80,stage:'stale'});
  worker.emit({id,report:{format:'obj',mode:'native',bytes:obj.length,triangles:1}});
  assert.equal((await p).triangles,1);assert.equal(worker.terminated,true);
  assert.deepEqual(progress.map(x=>x.percent),[0,20,100]);
  assert.equal(progress.at(-1).stage,'validated');
});
test('abort terminates the worker and rejects late completion before caller can publish',async()=>{
  const worker=fakeWorker(),controller=new AbortController;
  const p=validateImportAsync(obj,'mesh.obj',{workerFactory:()=>worker,signal:controller.signal});
  const callback=worker.onmessage;controller.abort();assert.equal(worker.terminated,true);
  callback({data:{id:worker.message.id,report:{format:'obj',mode:'native',bytes:obj.length,triangles:1}}});
  await assert.rejects(p,e=>e.name==='AbortError');
});
test('new preflight invalidates older work and stale result cannot replace the winning import',async()=>{
  const jobs=[],gate=new ImportPreflight({workerFactory:()=>{const w=fakeWorker();jobs.push(w);return w;}});
  const first=gate.check(obj,'old.obj');const old=jobs[0].onmessage,id=jobs[0].message.id;
  const second=gate.check(obj,'new.obj');
  await assert.rejects(first,e=>e.name==='AbortError');
  old({data:{id,report:{format:'obj',mode:'native',bytes:obj.length,triangles:99}}});
  jobs[1].emit({id:jobs[1].message.id,report:{format:'obj',mode:'native',bytes:obj.length,triangles:1}});
  assert.equal((await second).triangles,1);
});
test('small bounded CPU fallback does not silently permit invalid input',async()=>{
  assert.equal((await validateImportAsync(obj,'mesh.obj',{workerFactory:null})).triangles,1);
  await assert.rejects(validateImportAsync(new Uint8Array(16),'bad.glb',{workerFactory:null}),/GLB/);
  await assert.rejects(validateImportAsync(new Uint8Array(2*1024*1024),'big.glb',{workerFactory:null}),/worker.*large/i);
});
test('malformed worker output fails closed and transport errors reject without unsafe fallback for big files',async()=>{
  const worker=fakeWorker();const p=validateImportAsync(obj,'mesh.obj',{workerFactory:()=>worker});
  worker.emit({id:worker.message.id,report:{format:'obj',bytes:99}});
  await assert.rejects(p,/worker response/i);
  const second=fakeWorker(),q=validateImportAsync(new Uint8Array(2*1024*1024),'mesh.glb',{workerFactory:()=>second});second.onerror({});
  await assert.rejects(q,/worker.*large/i);
});
