import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.core.js';
import {RAGDOLL_LIMITS,simulateRagdoll} from '../app/src/main/assets/js/ragdoll-sim.mjs';

const limb=(a,b,r)=>Array.from({length:40},(_,i)=>{ const t=(i%10)/9,w=i*Math.PI/2; return [a[0]+(b[0]-a[0])*t+r*Math.cos(w),a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t+r*Math.sin(w)]; });
const person=(k=1)=>{
  const list=[['root',null,[0,0,0]],['hips','root',[0,.95,0],[0,1.15,0],.13],['chest','hips',[0,1.15,0],[0,1.45,0],.14],['head','chest',[0,1.5,0],[0,1.75,0],.09]];
  for(const [s,x] of [['l',1],['r',-1]]) list.push(['thigh_'+s,'hips',[x*.1,.92,0],[x*.1,.5,0],.07],['shin_'+s,'thigh_'+s,[x*.1,.5,0],[x*.1,.09,0],.05],['foot_'+s,'shin_'+s,[x*.1,.09,0],[x*.1,.04,.2],.035],['upperarm_'+s,'chest',[x*.2,1.42,0],[x*.24,1.14,0],.05],['forearm_'+s,'upperarm_'+s,[x*.24,1.14,0],[x*.26,.88,0],.04]);
  return list.map(([id,parentId,a,b,r])=>({id,name:id,parentId,position:a.map(n=>n*k),quaternion:[0,0,0,1],points:b?limb(a,b,r).map(p=>p.map(n=>n*k)):[]}));
};
const spot=(f,id)=>new T.Vector3(...f.pose.get(id).position);

test('a standing person falls to the floor in one piece',()=>{
  for(const k of [1,.05]) {
    const bones=person(k),{frames,limbs,floor}=simulateRagdoll(bones,{seconds:5,push:1}),end=frames.at(-1);
    assert.equal(limbs.length,13); assert.equal(frames[0].time,0);
    for(const b of bones) assert.ok(spot(frames[0],b.id).distanceTo(new T.Vector3(...b.position))<1e-6*k);
    assert.ok(spot(end,'head').y<.7*k,'head '+spot(end,'head').y/k);
    for(const f of frames) for(const b of bones) {
      if(!limbs.includes(b.id)) continue;
      assert.ok(spot(f,b.id).y>floor-.06*k,b.id+' '+spot(f,b.id).y/k);
      const up=bones.find(o=>o.id===b.parentId); if(!up||!limbs.includes(up.id)) continue;
      const long=new T.Vector3(...b.position).distanceTo(new T.Vector3(...up.position)); assert.ok(Math.abs(spot(f,b.id).distanceTo(spot(f,up.id))-long)<.05*k,`${b.id} came loose at ${f.time}`);
    }
  }
});
test('knees and elbows never fold the wrong way',()=>{
  for(const direction of [0,90,180]) for(const f of simulateRagdoll(person(),{seconds:4,push:2,direction,limp:1}).frames) for(const [id,sign] of [['shin_l',1],['shin_r',1],['forearm_l',-1],['forearm_r',-1]]) {
    const up={shin_l:'thigh_l',shin_r:'thigh_r',forearm_l:'upperarm_l',forearm_r:'upperarm_r'}[id],q=new T.Quaternion(...f.pose.get(up).quaternion).invert().multiply(new T.Quaternion(...f.pose.get(id).quaternion));
    assert.ok(2*Math.atan2(q.x,q.w)*sign>-.45,`${id} ${2*Math.atan2(q.x,q.w)} at ${f.time}`);
  }
});
test('it lands on things in the way and says what is wrong',()=>{
  const table={positions:[-2,.6,-2,2,.6,-2,2,.6,-.25,-2,.6,-.25],indices:[0,2,1,0,3,2]};
  const {frames}=simulateRagdoll(person(),{seconds:4,push:2,direction:180,obstacles:[table]}); assert.ok(spot(frames.at(-1),'chest').y>.3);
  assert.throws(()=>simulateRagdoll([{id:'a',name:'a',parentId:null,position:[0,0,0],quaternion:[0,0,0,1],points:[]}]),/moves no part/);
});

const chain=n=>Array.from({length:n},(_,i)=>{ const x=i*4/n; return {id:'b'+i,name:'b'+i,parentId:i?'b'+(i-1):null,position:[x,1,0],quaternion:[0,0,0,1],points:Array.from({length:8},(_,k)=>[x+4/n*(k%4)/3,1+.04*(k<4?1:-1),0])}; });
const spider=(legs,parts)=>{ const list=[{id:'root',name:'body',parentId:null,position:[0,1,0],quaternion:[0,0,0,1],points:limb([0,1,0],[0,1.3,0],.2)}]; for(let l=0;l<legs;l++) { const w=l*2*Math.PI/legs,at=k=>[(.2+k*.3)*Math.cos(w),1,(.2+k*.3)*Math.sin(w)]; for(let i=0;i<parts;i++) list.push({id:`l${l}_${i}`,name:`l${l}_${i}`,parentId:i?`l${l}_${i-1}`:'root',position:at(i),quaternion:[0,0,0,1],points:limb(at(i),at(i+1),.04)}); } return list; };
test('more than 40 limbs keep every limb, joint and contact; bigger rigs share limbs instead of losing them',()=>{
  const many=spider(16,5),{frames,limbs,joints,drift,floor}=simulateRagdoll(many,{seconds:3,push:1});
  assert.equal(limbs.length,81); assert.equal(joints,80); assert.ok(drift<=.03,'joints apart '+drift);
  for(const f of frames) for(const b of many) { assert.ok(spot(f,b.id).y>floor-.1,b.id); assert.ok(f.pose.get(b.id).quaternion.every(Number.isFinite)); }
  for(let i=1;i<frames.length;i++) for(const b of many) assert.ok(spot(frames[i],b.id).distanceTo(spot(frames[i-1],b.id))<.6,`${b.id} jumps at ${frames[i].time}`);
  assert.ok(simulateRagdoll(spider(40,5),{seconds:1}).limbs.length<=RAGDOLL_LIMITS.limbs);
  const tail=chain(120),out=simulateRagdoll(tail,{seconds:3}); assert.ok(out.limbs.length>10,'limbs '+out.limbs.length);
  assert.ok(new Set(tail.map(b=>out.frames.at(-1).pose.get(b.id).quaternion.join())).size>10,'the tail stays stiff'); assert.ok(tail.every(b=>spot(out.frames.at(-1),b.id).y>out.floor-.1));
});
test('it falls on past ten seconds and carries on the motion it had',()=>{
  const hill={positions:[-400,0,3,400,0,3,400,-500,-500,-400,-500,-500],indices:[0,1,2,0,2,3]};
  const long=simulateRagdoll(person(),{seconds:20,push:2,limp:1,obstacles:[hill]}); assert.ok(long.frames.at(-1).time>10,'lasted '+long.frames.at(-1).time); assert.ok(long.frames.every((f,i)=>Math.abs(f.time-i/24)<1e-9)); assert.ok(long.drift<=.03);
  const moving=person().map(b=>({...b,before:{position:[b.position[0],b.position[1],b.position[2]-3/24],quaternion:b.quaternion,seconds:1/24}}));
  const go=list=>{ const f=simulateRagdoll(list,{seconds:1}).frames; return (spot(f[2],'chest').z-spot(f[0],'chest').z)*12; };
  assert.ok(go(moving)>2.3&&go(moving)<3.7,'speed '+go(moving)); assert.ok(go(person())<.5);
});
