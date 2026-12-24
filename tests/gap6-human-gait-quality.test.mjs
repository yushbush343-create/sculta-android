// Kinematic gates chosen for the actual 14-second procedural QA itinerary before modifying the gait.
// These are not photorealism acceptance; they detect visible stiff hands, upright sprint and pivot shuffle.
import test from 'node:test';
import assert from 'node:assert/strict';
import './human-base.mjs';
import {createCharacter,rigCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import {sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';
import {transformPoint,worldPoseMatrices} from '../app/src/main/assets/js/rig-contract.mjs';

const person=rigCharacter(createCharacter({rig:'full'}));
const rig=person.rig;
const trip=[[.8,0],[2.5,1.1],[2.2,3.2],[2,6],[2,1,60],[1.5,0],[2,0,90],[1,0]].map(([duration,speed,turn=0])=>({duration,speed,turn}));
const made=proceduralMotion(rig,{segments:trip,seed:1,variation:.2},{followers:person.followers??[]});
const L=made.report.legHeight;
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0),mag=a=>Math.hypot(...a),norm=a=>a.map(v=>v/mag(a)),rad=a=>a*180/Math.PI;
const at=t=>{
  const pose=new Map(sampleRigPose(rig,made.tracks,t).map(p=>[p.boneId,p.transform])),m=worldPoseMatrices(rig,pose);
  return {pose,p:(id,v=[0,0,0])=>transformPoint(m[rig.boneIndexById.get(id)],v)};
};
const mean=a=>a.reduce((n,v)=>n+v,0)/a.length;
const times=(a,b)=>Array.from({length:Math.round((b-a)*30)+1},(_,i)=>a+i/30);
const angle=(a,b)=>rad(Math.acos(Math.min(1,Math.max(-1,dot(norm(a),norm(b))))));

test('sprint leans the trunk forward while keeping the gaze and arms controlled',()=>{
  const lean=[],hand=[],bend=[],walk=[];
  for(const t of times(5.7,7.35)){
    const {p}=at(t),forward=norm(sub(p('hips',[0,0,1]),p('hips'))),body=sub(p('neck'),p('hips'));
    lean.push(rad(Math.atan2(dot(body,forward),body[1])));
    for(const s of ['.L','.R']){
      hand.push((p('hand'+s)[1]-p('shoulder'+s)[1])/L);
      bend.push(angle(sub(p('elbow'+s),p('shoulder'+s)),sub(p('hand'+s),p('elbow'+s))));
    }
  }
  for(const t of times(1.5,3.1)){const {p}=at(t),body=sub(p('neck'),p('hips'));walk.push(rad(Math.atan2(body[2],body[1])));}
  console.log({sprintLean:mean(lean),maxHandHeight:Math.max(...hand),bend:[Math.min(...bend),Math.max(...bend)],walkLean:mean(walk)});
  assert.ok(mean(lean)>=20&&mean(lean)<=30,'sprint lean '+mean(lean));
  assert.ok(mean(walk)<9,'walking over-lean '+mean(walk));
  assert.ok(Math.max(...hand)<=-.10,'hand rises above shoulder '+Math.max(...hand));
  assert.ok(Math.min(...bend)>=45&&Math.max(...bend)<=110&&Math.max(...bend)-Math.min(...bend)>=15,'runner elbow angle');
});
test('full rig fingers relax and curl more in a run, without clenched overfolds',()=>{
  const curl=t=>['.L','.R'].map(s=>{
    const {p}=at(t),a=sub(p('index2'+s),p('index1'+s)),b=sub(p('index3'+s),p('index2'+s));return angle(a,b);
  });
  const rest=mean(curl(0)),walk=mean(curl(2.2)),run=mean(curl(6.15));
  console.log({restCurl:rest,walkCurl:walk,runCurl:run});
  assert.ok(rest>=12&&rest<=45,'relaxed curl '+rest);
  assert.ok(run>=walk+8&&run<=65,'runner curl '+run+' walking '+walk);
});
test('turn-in-place uses deliberate alternating support and controlled foot yaw',()=>{
  const support=[],yawSkew=[],clearance=[],stride=[];
  for(const t of times(11.2,12.85)){
    const {p}=at(t),heading=sub(p('hips',[0,0,1]),p('hips'));
    const contacts=['.L','.R'].filter(s=>made.report.plants.some(c=>c.bone.endsWith(s)&&t>=c.from-1e-6&&t<=c.to+1e-6));
    support.push(contacts.length);
    for(const s of ['.L','.R']){
      const foot=sub(p('foot'+s,[0,0,1]),p('foot'+s));
      if(contacts.includes(s)) yawSkew.push(angle([heading[0],0,heading[2]],[foot[0],0,foot[2]]));
      clearance.push((p('foot'+s)[1]-at(0).p('foot'+s)[1])/L);
    }
    const side=norm(sub(p('hips',[1,0,0]),p('hips')));
    stride.push(dot(sub(p('foot.L'),p('foot.R')),side)/L);
  }
  console.log({supportMin:Math.min(...support),maxYaw:Math.max(...yawSkew),lift:Math.max(...clearance),crossing:Math.min(...stride)});
  assert.ok(support.every(n=>n>=1),'loss of both supports on pivot');
  assert.ok(Math.max(...yawSkew)<=70,'planted foot twists too far '+Math.max(...yawSkew));
  assert.ok(Math.max(...clearance)>=.145,'heel never clears enough to visibly step');
  assert.ok(Math.min(...stride)>=.035,'legs cross in place');
});
test('sprint toe-off and landing do not create a one-frame knee or ankle kick',()=>{
  const poses=times(5.6,7.6).map(t=>at(t)),worst={knee:0,foot:0};
  for(let i=1;i<poses.length-1;i++)for(const side of ['.L','.R'])for(const part of ['knee','foot']){
    const id=part+side,a=poses[i-1].p(id),b=poses[i].p(id),c=poses[i+1].p(id);
    worst[part]=Math.max(worst[part],mag(sub(sub(c,b),sub(b,a)))/L);
  }
  console.log('sprint velocity-change per 30Hz sample / leg height',worst);
  assert.ok(worst.knee<=.24,'knee kick '+worst.knee);
  assert.ok(worst.foot<=.19,'ankle kick '+worst.foot);
  // Maintain existing foot locking and the airborne interval, rather than damp all motion.
  let drift=0;
  for(const contact of made.report.plants)for(let t=contact.from;t<contact.to+1e-7;t+=1/30){
    drift=Math.max(drift,mag(sub(at(t).p(contact.bone,contact.local),contact.at))/L);
  }
  assert.ok(drift<=.005,'plant drift '+drift);
  assert.ok(times(5.6,7.4).filter(t=>['.L','.R'].every(s=>!made.report.plants.some(c=>c.bone.endsWith(s)&&t>=c.from-1e-7&&t<=c.to+1e-7))).length>=5);
});
