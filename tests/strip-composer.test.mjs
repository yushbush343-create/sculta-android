import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {bakeStrips,isSequenceClip} from '../app/src/main/assets/js/strip-composer.mjs';

const track=(node,end,interpolation=T.InterpolateLinear)=>
  new T.VectorKeyframeTrack(node+'.position',[0,1],[0,0,0,end,0,0],interpolation);
const clip=(name,...tracks)=>new T.AnimationClip(name,1,tracks);
const move=(baked,time,index=0)=>baked.tracks[index].createInterpolant().evaluate(time)[0];
const near=(value,target)=>assert.ok(Math.abs(value-target)<.0001,[value,target].join(' != '));

test('overlap uses layer order, fade, speed and repeat without modifying the source',()=>{
  const a=clip('Walk',track('leg',4));
  const b=clip('Run',track('leg',8));
  const bake=bakeStrips(T,'Walk and run',[{clip:a,start:0,repeat:2},{clip:b,start:.5,speed:2,repeat:1.5,blendIn:.5}]);
  assert.ok(isSequenceClip(bake));
  near(bake.duration,2);
  near(move(bake,.25),1);
  assert.ok(Math.abs(move(bake,.75)-3.5)<.01);
  near(move(bake,1.5),2);
  near(move(bake,2),4);
  assert.deepEqual(Array.from(b.tracks[0].values),[0,0,0,8,0,0]);
});

test('target mask and zero weight do not introduce unrelated channels',()=>{
  const a=clip('Base',track('hand',5),track('foot',9));
  const b=clip('Overlay',track('hand',10),track('foot',30));
  const c=clip('Muted',track('head',10));
  const bake=bakeStrips(T,'Masked',[{clip:a,start:0},{clip:b,start:0,mask:['hand']},{clip:c,start:0,weight:0}]);
  near(move(bake,.5),5);
  near(move(bake,.5,1),4.5);
  assert.deepEqual(bake.tracks.map(t=>t.name),['hand.position','foot.position']);
});

test('stepped and loop boundaries do not visibly interpolate',()=>{
  const a=clip('Jump',track('leg',10,T.InterpolateDiscrete));
  const bake=bakeStrips(T,'Loop',[{clip:a,start:.1,repeat:2}]);
  near(move(bake,1.09),0);
  near(move(bake,1.1),0);
  near(move(bake,2.09),0);
  near(move(bake,bake.duration),10);
});

test('invalid timing and unsupported channels cannot modify a source',()=>{
  const a=clip('Base',track('hand',5));
  assert.throws(()=>bakeStrips(T,'Bad',[{clip:a,start:0,speed:0}]),/positive speed/);
  assert.throws(()=>bakeStrips(T,'Long',[{clip:a,start:60}]),/60 seconds/);
  assert.throws(()=>bakeStrips(T,'Empty',[{clip:a,start:0,weight:0}]),/visible animation/);
  assert.deepEqual(Array.from(a.tracks[0].values),[0,0,0,5,0,0]);
});

test('restored recipes use remapped channel targets, keep snapshots separate and preserve invalid draft fields', async()=>{
  const {captureStripDraft,restoreStripDraft}=await import('../app/src/main/assets/js/strip-draft.mjs');
  const source=clip('Wave',track('oldHand',5,T.InterpolateDiscrete));
  const strip={clip:source,source:'imported',mask:['oldHand'],start:0,speed:1,repeat:1,blendIn:0,blendOut:0,weight:NaN};
  const {metadata,clips}=captureStripDraft(T,{name:'Unfinished',items:[strip]});
  assert.equal(source.name,'Wave');
  assert.equal(metadata.items[0].weight,null);
  assert.equal(clips[0].name,'Sculta draft source 1');
  const rebound=clip(clips[0].name,track('newHand',5,T.InterpolateDiscrete));
  const loaded=restoreStripDraft(T,metadata,[rebound]);
  assert.deepEqual(loaded.items[0].mask,['newHand']);
  assert.equal(loaded.items[0].clip.name,'Wave');
  assert.equal(loaded.items[0].clip.tracks[0].getInterpolation(),T.InterpolateDiscrete);
  assert.ok(Number.isNaN(loaded.items[0].weight));
  assert.throws(()=>restoreStripDraft(T,metadata,[source]),/source is damaged/);
});

test('shifted, retimed stepped keys switch exactly on their baked boundary',()=>{
  const source=new T.VectorKeyframeTrack('leg.position',[0,.01,1],[0,0,0,6,0,0,8,0,0],T.InterpolateDiscrete);
  const baked=bakeStrips(T,'Shifted step',[{clip:clip('Step',source),start:.01,speed:1.7}]);
  const boundary=Math.fround(.01+source.times[1]/1.7);
  near(move(baked,boundary-.000002),0);
  near(move(baked,boundary),6);
  near(move(baked,boundary+.002),6);
});

test('adjacent stepped holds survive sequence baking even inside the guard interval',()=>{
  const source=new T.VectorKeyframeTrack('leg.position',[0,.5,.5000005,1],[0,0,0,3,0,0,6,0,0,8,0,0],T.InterpolateDiscrete);
  const baked=bakeStrips(T,'Adjacent keys',[{clip:clip('Step',source),start:0}]);
  near(move(baked,.50000025),3);
});
