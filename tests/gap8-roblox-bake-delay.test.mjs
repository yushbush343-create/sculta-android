import test from "node:test";
import assert from "node:assert/strict";
import { normalizeAsset } from "../app/src/main/assets/js/vfx-contract.mjs";
import { mapToRoblox } from "../app/src/main/assets/js/vfx-roblox.mjs";
import { bakeDescriptor } from '../app/src/main/assets/js/vfx-roblox.mjs';
test('explicit flipbook for delayed one-shot includes late emission and its actual bounds',()=>{
  const a=normalizeAsset({id:'late',duration:1,loop:false,emitters:[{
    id:'late',loop:false,delay:1.5,duration:.5,shape:{type:'point'},spawn:{rate:0,bursts:[{time:0,count:1}]},
    init:{size:[.8,.8],speed:[0,0],lifetime:[.5,.5]}
  }]});
  const d=bakeDescriptor(a,'emitter:late');
  assert.ok(d.duration>=2);
  assert.ok(d.frames.some(f=>f.time>1.5&&f.time<2));
  assert.ok(d.camera.width>=.8);
  const m=mapToRoblox(a,{flipbooks:['emitter:late']});
  assert.equal(m.emitters[0].cycle,d.playTime);
});
test('an invalid graph cannot silently be advertised as a valid exact bake',()=>{
 const a=normalizeAsset({id:'bad',emitters:[{id:'bad',graph:{version:1,nodes:[{id:'x',type:'unknown'}]}}]});
 const m=mapToRoblox(a);
 assert.ok(m.losses.some(l=>l.feature==='graph'&&/invalid/i.test(l.detail)));
 assert.equal(m.bakes.length,0);
 assert.throws(()=>mapToRoblox(a,{flipbooks:['emitter:bad']}),/invalid.*graph/i);
});
test('delayed one-shot beyond the supported 20-second flipbook cannot silently disappear',()=>{
 const a=normalizeAsset({id:'late',duration:1,loop:false,emitters:[{id:'e',loop:false,delay:21,duration:1}]});
 assert.throws(()=>bakeDescriptor(a,'emitter:e'),/20 second flipbook limit/);
});
