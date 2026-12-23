import test from 'node:test';
import assert from 'node:assert/strict';
import {createRig,sampleRigPose,trackCacheSize,TRACK_CACHE_KEYS} from '../app/src/main/assets/js/rigging-core.mjs';

const at=x=>({position:[x,0,0],quaternion:[0,0,0,1],scale:[1,1,1]});
const rig=createRig([{id:'a',parentId:null,restTransform:at(0)},{id:'b',parentId:'a',restTransform:at(1)}]);
const track=(id,keys)=>({objectId:id,keyframes:keys.map(([time,x])=>({time,transform:at(x)}))});
const x=(tracks,time,bone=0)=>sampleRigPose(rig,tracks,time)[bone].transform.position[0];

test('cached samples match, including unsorted input, and results do not alias the cache',()=>{
  const tracks=[track('a',[[1,10],[0,0]])];
  assert.equal(x(tracks,.5),5);
  const pose=sampleRigPose(rig,tracks,0);
  pose[0].transform.position[0]=99;
  assert.equal(x(tracks,0),0);
  assert.equal(x(tracks,.5,1),1);
});
test('a replaced or resized keyframe list, step or ID is picked up',()=>{
  const t=track('a',[[0,0],[1,10]]);
  assert.equal(x([t],.5),5);
  t.keyframes.push({time:2,transform:at(30)});
  assert.equal(x([t],2),30);
  t.step=true;
  assert.equal(x([t],.5),0);
  t.step=false;t.keyframes=track('a',[[0,4]]).keyframes;
  assert.equal(x([t],.5),4);
  t.objectId='b';
  assert.equal(x([t],.5,1),4);
});
test('bad tracks are still rejected on every call',()=>{
  const good=track('a',[[0,0]]),dup=track('a',[[0,1]]),stranger=track('zz',[[0,0]]),bad=track('a',[[0,0],[0,1]]);
  for(let i=0;i<2;i++){
    assert.throws(()=>sampleRigPose(rig,[good,dup],0),/Duplicate/);
    assert.throws(()=>sampleRigPose(rig,[stranger],0),/not a bone/);
    assert.throws(()=>sampleRigPose(rig,[bad],0),/duplicate keyframe/);
    assert.throws(()=>sampleRigPose(rig,[null],0),/target ID/);
    assert.throws(()=>sampleRigPose(rig,{},0),/at most/);
  }
  assert.throws(()=>sampleRigPose(rig,[good],NaN),/finite/);
});
test('the cache stays inside its keyframe budget',()=>{
  const many=Array.from({length:10000},(_,k)=>[k/10,k]);
  for(let i=0;i<TRACK_CACHE_KEYS/10000+3;i++) sampleRigPose(rig,[track('a',many)],0);
  assert.ok(trackCacheSize().keys<=TRACK_CACHE_KEYS,JSON.stringify(trackCacheSize()));
  assert.ok(trackCacheSize().keys>TRACK_CACHE_KEYS-10001);
});
test('one long rig over the budget stays compiled from frame to frame',()=>{
  const bones=Array.from({length:24},(_,i)=>({id:'n'+i,parentId:i?'n'+(i-1):null,restTransform:at(0)}));
  const long=createRig(bones),keys=Array.from({length:5000},(_,k)=>[k/30,k]);
  const tracks=bones.map(b=>track(b.id,keys));
  // Age out what the earlier tests left in the shared cache.
  const small=()=>{for(let i=0;i<4;i++) sampleRigPose(rig,[track('a',[[0,0]])],0);};
  small();
  sampleRigPose(long,tracks,0);
  const kept=trackCacheSize(); // the last few one-key poses are still there too
  assert.ok(kept.tracks>=24&&kept.keys>=120000,'all of the rig in use is kept '+JSON.stringify(kept));
  // Once other rigs have been posed for a while, the excess is released.
  small();
  assert.ok(trackCacheSize().keys<=TRACK_CACHE_KEYS,JSON.stringify(trackCacheSize()));
});
