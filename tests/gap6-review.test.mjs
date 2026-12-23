import test from 'node:test';
import assert from 'node:assert/strict';
import {createAnimationDocument,serializeAnimationDocument,parseAnimationDocument} from '../app/src/main/assets/js/animation-document.mjs';

const transform={position:[0.123456789,1.23456789,-0.987654321],quaternion:[0,0,0,1],scale:[1,1,1]};

// A 17-bone, 40 s take at 30 fps: what motion capture stores on a rig and the project keeps.
test('the animation file holds the bone keys a project holds',()=>{
  const bones=Array.from({length:17},(_,i)=>({objectId:'mesh',boneId:'b'+i,parentId:i?'b0':null,bind:transform,rest:transform}));
  const keyframes=Array.from({length:1201},(_,i)=>({time:i/30,transform}));
  const doc=createAnimationDocument({bones,boneTracks:bones.map(({objectId,boneId})=>({objectId,boneId,keyframes}))});
  const text=serializeAnimationDocument(doc);
  assert.equal(parseAnimationDocument(text).boneTracks[16].keyframes.length,1201);
  assert.ok(text.length<=25*1024*1024);
});
