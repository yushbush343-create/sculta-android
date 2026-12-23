import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraGlbInWorker} from '../app/src/main/assets/js/cinematic-export.mjs';

const sequence={audio:{name:'a.wav',offset:0,duration:1,data:'AAAA'}};
function fake(reply){
  const worker={ended:0,terminate(){this.ended++;},postMessage(message){this.sent=message;queueMicrotask(()=>reply(this));}};
  return worker;
}
test('the worker gets the sequence without audio bytes and is closed after its answer',async()=>{
  const worker=fake(w=>w.onmessage({data:{bytes:new Uint8Array([1]),zoom:false}}));
  assert.deepEqual(await cameraGlbInWorker(sequence,{aspect:2},()=>worker),{bytes:new Uint8Array([1]),zoom:false});
  assert.equal(worker.sent.sequence.audio.data,undefined);
  assert.equal(worker.sent.options.aspect,2);
  assert.equal(worker.ended,1);
});
test('an export error and a worker that fails to load both reject and close it',async()=>{
  for(const [reply,message] of [[w=>w.onmessage({data:{error:'Add a camera first.'}}),/Add a camera/],
      [w=>w.onerror({message:''}),/Camera export failed/]]){
    const worker=fake(reply);
    await assert.rejects(cameraGlbInWorker(sequence,{},()=>worker),message);
    assert.equal(worker.ended,1);
  }
});
