// A rig whose shoulder is carried by a collarbone-lift follower (followers.mjs), as the generated person's is: reach and
// aim must hit on the posed skeleton, not only on the bones the planner keys. Reach 1 % of leg height, aim 2 degrees.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Quaternion,Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import {follow} from '../app/src/main/assets/js/followers.mjs';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';

const bone=(id,parentId,position)=>({id,name:id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
const rig=createRig([bone('hips',null,[0,1,0]),bone('clavicle','hips',[.05,.45,0]),bone('shoulder','clavicle',[.15,0,0]),bone('elbow','shoulder',[0,-.26,0]),bone('hand','elbow',[0,-.26,.01]),
  ...[['L',.1],['R',-.1]].flatMap(([s,x])=>[bone('hip'+s,'hips',[x,0,0]),bone('knee'+s,'hip'+s,[0,-.46,.01]),bone('foot'+s,'knee'+s,[0,-.46,-.01])])]);
const lift={id:'clavicleLift',parent:'clavicle',of:'shoulder',kind:'lift',side:1,up:.35,down:.12,forward:.22,rest:[0,0,0]};
// Forward kinematics as the viewport does it: the lift turns with the shoulder and carries it.
const posed=(tracks,t)=>{
  const local=new Map(sampleRigPose(rig,tracks,t).map(x=>[x.boneId??x.id,x.transform])),out=new Map();
  for(const b of rig.bones){
    const l=local.get(b.id),parent=out.get(b.parentId)??{p:new Vector3(),q:new Quaternion()},q=parent.q.clone(),own=new Quaternion(...l.quaternion);
    if(b.id===lift.of) q.multiply(follow(lift,own));
    out.set(b.id,{p:new Vector3(...l.position).applyQuaternion(q).add(parent.p),q:q.multiply(own)});
  }
  return id=>out.get(id).p;
};
const spec={segments:[{duration:3,speed:0}]},L=.92;

test('reaching hits the target although the shoulder moves as the arm rises',()=>{
  const target=[.35,1.55,.3];
  const at=posed(proceduralMotion(rig,{...spec,reach:[{bone:'hand',target}]},{followers:[lift]}).tracks,2);
  assert.ok(at('hand').distanceTo(new Vector3(...target))<.01*L,'off by '+at('hand').distanceTo(new Vector3(...target)));
});

test('aiming points the forearm from where the elbow really is',()=>{
  const target=new Vector3(.4,2.4,1.5);
  const at=posed(proceduralMotion(rig,{...spec,aim:[{bone:'hand',target:target.toArray()}]},{followers:[lift]}).tracks,2);
  const angle=at('hand').clone().sub(at('elbow')).angleTo(target.clone().sub(at('elbow')))*180/Math.PI;
  assert.ok(angle<2,'off by '+angle);
});
