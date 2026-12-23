// Keeping clear and coming back to the asked heading (within 5 degrees) were fixed before the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';

const bone=(id,parentId,position)=>({id,name:id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
const rig=createRig([bone('hips',null,[0,1,0]),...[['L',.1],['R',-.1]].flatMap(([s,x])=>[bone('hip'+s,'hips',[x,0,0]),bone('knee'+s,'hip'+s,[0,-.46,.01]),bone('foot'+s,'knee'+s,[0,-.46,-.01])])]);
const path=(made)=>Array.from({length:Math.round(made.duration*30)+1},(_,k)=>sampleRigPose(rig,made.tracks,k/30)[0].transform.position);
const spec={segments:[{duration:8,speed:1.2}],avoid:true};
const gap=([x0,z0,x1,z1],p)=>Math.hypot(Math.max(x0-p[0],0,p[0]-x1),Math.max(z0-p[2],0,p[2]-z1));

test('walks round a box and a wall end, then carries on the way it was going',()=>{
  for(const obstacles of [[[-.3,2.5,.5,3.2]],[[-3,3,.2,3.2]],[[-.4,2,.1,2.4],[.3,4,1.2,4.5]]]){
    const made=proceduralMotion(rig,spec,{obstacles}),p=path(made);
    for(const box of obstacles) for(const q of p) assert.ok(gap(box,q)>=.15,`${JSON.stringify(box)} ${gap(box,q)} at ${q}`);
    assert.ok(p.at(-1)[2]>5,'got past: '+p.at(-1));
    assert.ok(Math.abs(made.report.yaw)<5*Math.PI/180,'heading '+made.report.yaw);
  }
});

test('stops where there is no way on, and is unchanged with nothing in the way',()=>{
  const trap=[[-2,1.5,2,1.7],[-2,-1,-1.8,1.7],[1.8,-1,2,1.7],[-2,-1.2,2,-1]];
  const made=proceduralMotion(rig,spec,{obstacles:trap});
  for(const box of trap) for(const q of path(made)) assert.ok(gap(box,q)>=.1,'into the trap wall '+q);
  assert.deepEqual(proceduralMotion(rig,spec,{obstacles:[[5,5,6,6]]}).tracks,proceduralMotion(rig,{segments:spec.segments}).tracks);
});
