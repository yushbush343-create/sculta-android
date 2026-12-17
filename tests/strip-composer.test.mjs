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
