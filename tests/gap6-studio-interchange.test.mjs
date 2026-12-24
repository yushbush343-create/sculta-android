import test from 'node:test';
import assert from 'node:assert/strict';
import {binaryFbx} from '../app/src/main/assets/js/binary-fbx.mjs';
import {motionToObject} from '../app/src/main/assets/js/motion-export.mjs';
import {loadMotion} from '../app/src/main/assets/js/motion-import.mjs';
import {compareMotion} from '../app/src/main/assets/js/motion-core.mjs';
import {createRig} from '../app/src/main/assets/js/rigging-core.mjs';
import {createAnimationDocument,serializeAnimationDocument,parseAnimationDocument} from '../app/src/main/assets/js/animation-document.mjs';

// 60 bones, 60 s at 30 fps: every bone turns, the root also travels.
function take(){
  const rig=createRig(Array.from({length:60},(_,i)=>({id:'b'+i,name:'b'+i,parentId:i?'b'+((i-1)>>1):null,
    restTransform:{position:i?[i%2?.08:-.08,.12,0]:[0,1,0],quaternion:[0,0,0,1],scale:[1,1,1]}})));
  const tracks=rig.bones.map((b,i)=>({objectId:b.id,keyframes:Array.from({length:1801},(_,f)=>{
    const t=f/30,a=Math.sin(t*1.7+i)*.6,c=Math.cos(t*.9+i*.3)*.4;
    const q=[Math.sin(a/2)*.8,Math.sin(c/2)*.5,Math.sin(a*c/2),Math.cos(a/2)],l=Math.hypot(...q);
    return {time:t,transform:{position:i?b.restTransform.position:[Math.sin(t)*2,1,t*.1],quaternion:q.map(v=>v/l),scale:[1,1,1]}};
  })}));
  return {rig,tracks,duration:60,fps:30};
}

test('a 60 bone, 60 s take keeps timing and world motion through binary FBX and back',async t=>{
  const motion=take(),{object,clip,ids}=motionToObject(motion,'Long');
  const bytes=binaryFbx(object,[clip]);
  t.diagnostic((bytes.length/1048576).toFixed(2)+' MiB');
  const loaded=await loadMotion('long.fbx',bytes);
  assert.ok(Math.abs(loaded.duration-60)<=1e-5,String(loaded.duration));
  const result=compareMotion(motion,loaded,{idMap:ids,times:Array.from({length:601},(_,i)=>i/10)});
  assert.equal(result.bones,60);
  assert.ok(result.maxPosition<=1e-4&&result.maxAngleDeg<=.05,JSON.stringify(result));
});

test('the animation file holds that take exactly',()=>{
  const motion=take();
  const doc=createAnimationDocument({
    bones:motion.rig.bones.map(b=>({objectId:'m',boneId:b.id,parentId:b.parentId,bind:b.restTransform,rest:b.restTransform})),
    boneTracks:motion.tracks.map(t=>({objectId:'m',boneId:t.objectId,keyframes:t.keyframes}))});
  const text=serializeAnimationDocument(doc);
  assert.ok(Buffer.byteLength(text)<=25*1024*1024,String(text.length));
  const back=parseAnimationDocument(text);
  for(const [i,track] of motion.tracks.entries()){
    assert.equal(back.boneTracks[i].keyframes.length,1801);
    for(const f of [0,1,900,1800]){
      const a=track.keyframes[f],b=back.boneTracks[i].keyframes[f];
      assert.equal(b.time,a.time);
      for(const name of ['position','quaternion','scale']) a.transform[name].forEach((v,c)=>assert.ok(Math.abs(v-b.transform[name][c])<=1e-12));
    }
  }
});
