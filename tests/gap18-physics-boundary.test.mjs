import test from 'node:test';
import assert from 'node:assert/strict';
import Jolt from 'jolt-physics/wasm-compat';
import {createWorld} from '../app/src/main/assets/js/physics-core.mjs';
const J=await Jolt();
const config={fps:120,bodies:[{id:'Body',position:[0,3,0]},{id:'Ground',motion:'static',position:[0,-.5,0],size:[20,.5,20]}]};
test('targeted transform snapshot matches all-body snapshot without querying unused body transforms',()=>{
 const w=createWorld(J,config);
 try{
  for(let i=0;i<30;i++){
   w.step();
   const a=w.transforms(),all=w.readMetrics();
   const b=w.transform('Body'),targeted=w.readMetrics();
   assert.deepEqual(b,a.get('Body'));
   assert.equal(targeted.bodyReads-all.bodyReads,1);
   assert.equal(targeted.wasmCalls-all.wasmCalls,9);
  }
  assert.throws(()=>w.transform('NotFound'),/unknown/i);
 }finally{w.dispose()}
});
