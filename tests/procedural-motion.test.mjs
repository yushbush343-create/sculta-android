// Procedural motion, measured on the baked rig tracks by independent forward kinematics (Gap 5 sampleRigPose + worldPoseMatrices).
// Tolerances were fixed before the implementation: planted drift <= 0.5% of leg height, ground penetration <= 0.5% of leg height.
import test from 'node:test';
import assert from 'node:assert/strict';
import {transformPoint,worldPoseMatrices} from '../app/src/main/assets/js/rig-contract.mjs';
import {createRig as makeRig,createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';
import {proceduralMotion,findLegs} from '../app/src/main/assets/js/procedural-motion.mjs';
import {secondaryMotion} from '../app/src/main/assets/js/procedural-secondary.mjs';
import {monster} from '../app/src/main/assets/js/monster.mjs';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';

const bone=(id,parentId,position)=>({id,name:id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
// A person in a T pose with straight legs, meters.
const biped=()=>makeRig([bone('hips',null,[0,1,0]),bone('spine','hips',[0,.2,0]),bone('chest','spine',[0,.2,0]),bone('neck','chest',[0,.2,0]),bone('head','neck',[0,.1,0]),
  ...[['.L',1],['.R',-1]].flatMap(([s,x])=>[bone('hip'+s,'hips',[.1*x,0,0]),bone('knee'+s,'hip'+s,[0,-.46,.01]),bone('foot'+s,'knee'+s,[0,-.46,-.01]),bone('toes'+s,'foot'+s,[0,-.06,.14]),
    bone('shoulder'+s,'chest',[.2*x,.1,0]),bone('elbow'+s,'shoulder'+s,[.28*x,0,0]),bone('hand'+s,'elbow'+s,[.25*x,0,0])])]);
const L=.92;
function fk(rig,tracks,t){
  const pose=new Map(sampleRigPose(rig,tracks,t).map(p=>[p.boneId,p.transform])),m=worldPoseMatrices(rig,pose);
  return {pose,at:(id,v=[0,0,0])=>transformPoint(m[rig.boneIndexById.get(id)],v),dir:(id,v)=>{const a=transformPoint(m[rig.boneIndexById.get(id)],v),b=transformPoint(m[rig.boneIndexById.get(id)],[0,0,0]);return a.map((x,i)=>x-b[i]);}};
}
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
// Drift of each contact point (ankle, heel or toe joint) over the time the planner says it is down, sampled between keys as well.
function drift(rig,made){
  let worst=0;
  for(const p of made.report.plants) for(let t=p.from;t<=p.to;t+=1/made.fps) worst=Math.max(worst,dist(fk(rig,made.tracks,Math.min(t,p.to)).at(p.bone,p.local),p.at));
  return worst;
}
const walk={segments:[{duration:1,speed:0},{duration:2,speed:1.3},{duration:1.5,speed:3.5},{duration:2.5,speed:0}]};

test('legs are found by shape, without names',()=>{
  assert.deepEqual(findLegs(biped()).map(l=>l.bones.join()).sort(),['hip.L,knee.L,foot.L','hip.R,knee.R,foot.R']);
});

test('idle, acceleration, run and stop keep planted feet still',()=>{
  const rig=biped(),made=proceduralMotion(rig,walk);
  assert.ok(made.report.steps>6,'steps '+made.report.steps);
  assert.ok(drift(rig,made)<=.005*L,'drift '+drift(rig,made));
  assert.ok(made.report.maxDrop<.3*L,'squats '+made.report.maxDrop);
  let last=null,prev=0;
  for(let t=0;t<=made.duration+1e-9;t+=1/30){
    const p=fk(rig,made.tracks,t);
    for(const f of ['foot.L','foot.R']) assert.ok(p.at(f)[1]>=.08-.005*L,`${f} under the ground at ${t}: ${p.at(f)[1]}`);
    const at=p.pose.get('hips').position;
    if(last){const v=Math.hypot(at[0]-last[0],at[2]-last[2])*30;assert.ok(Math.abs(v-prev)<=made.report.accel/30+.25,`speed jumps ${prev} to ${v} at ${t}`);prev=v;}
    last=at;
  }
  // Stands still at the start (the first step may begin before the body moves off) and after stopping, feet back under the hips.
  const a=fk(rig,made.tracks,0),b=fk(rig,made.tracks,.4),y=fk(rig,made.tracks,made.duration-.4),z=fk(rig,made.tracks,made.duration);
  assert.ok(dist(a.at('foot.L'),b.at('foot.L'))<1e-6&&dist(y.at('foot.L'),z.at('foot.L'))<1e-6);
  assert.ok(z.at('hips')[2]>4,'travelled');
  for(const [f,x] of [['foot.L',.1],['foot.R',-.1]]) assert.ok(Math.hypot(z.at(f)[0]-z.at('hips')[0]-x,z.at(f)[2]-z.at('hips')[2])<.1*L,'feet come home');
  for(const tr of made.tracks) for(let i=1;i<tr.keyframes.length;i++) assert.ok(tr.keyframes[i].transform.quaternion.reduce((s,v,k)=>s+v*tr.keyframes[i-1].transform.quaternion[k],0)>.8,'continuity '+tr.objectId);
});

test('turning in place steps round and ends at the asked heading',()=>{
  const rig=biped(),made=proceduralMotion(rig,{segments:[{duration:2,speed:0,turn:90},{duration:1.5,speed:0}]});
  const f=fk(rig,made.tracks,made.duration).dir('hips',[0,0,1]),yaw=Math.atan2(f[0],f[2])*180/Math.PI;
  assert.ok(made.report.steps>=2);const off=(yaw-made.report.yaw*180/Math.PI+540)%360-180;assert.ok(Math.abs(off)<3&&made.report.yaw*180/Math.PI>150,'yaw '+yaw);
  assert.ok(drift(rig,made)<=.005*L,'drift '+drift(rig,made));
});

test('slopes and stairs carry body and feet without sinking',()=>{
  for(const terrain of [{kind:'slope',angle:12,start:.5},{kind:'stairs',rise:.12,run:.35,start:.5}]){
    const rig=biped(),made=proceduralMotion(rig,{segments:[{duration:5,speed:.8}],terrain});
    assert.ok(drift(rig,made)<=.005*L,terrain.kind+' drift '+drift(rig,made));
    for(let t=0;t<=5;t+=1/30){const p=fk(rig,made.tracks,t);for(const f of ['foot.L','foot.R']){const at=p.at(f);assert.ok(at[1]-made.ground(at[0],at[2])>=.08-.01*L,`${terrain.kind} ${f} sinks at ${t}: ${at[1]-made.ground(at[0],at[2])}`);}}
    const end=fk(rig,made.tracks,5).at('hips');assert.ok(end[1]>1+.3,terrain.kind+' climbed '+end[1]);
  }
});

test('seeded variation repeats exactly and differs between seeds',()=>{
  const run=seed=>proceduralMotion(biped(),{segments:[{duration:3,speed:1.2}],seed,variation:1});
  assert.deepEqual(run(3).tracks,run(3).tracks);assert.notDeepEqual(run(3).tracks,run(4).tracks);
  const rig=biped(),made=run(5);assert.ok(drift(rig,made)<=.005*L);
});

test('look-at, reach, aim, balance and gestures',()=>{
  const rig=biped(),base={segments:[{duration:2,speed:0}]};
  const angle=(u,v)=>Math.acos(Math.min(1,u.reduce((s,x,i)=>s+x*v[i],0)/Math.hypot(...u)/Math.hypot(...v)))*180/Math.PI;
  const target=[1,1.8,2],look=fk(rig,proceduralMotion(rig,{...base,look:{target}}).tracks,2),head=look.at('head');
  assert.ok(angle(look.dir('head',[0,0,1]),target.map((v,i)=>v-head[i]))<2);
  const grip=[.45,1.2,.35],reach=fk(rig,proceduralMotion(rig,{...base,reach:[{bone:'hand.L',target:grip}]}).tracks,2);
  assert.ok(dist(reach.at('hand.L'),grip)<.01*L,'reach '+dist(reach.at('hand.L'),grip));
  const aimed=fk(rig,proceduralMotion(rig,{...base,aim:[{bone:'hand.R',target:[-.2,1.5,3]}]}).tracks,2),e=aimed.at('elbow.R');
  assert.ok(angle(aimed.at('hand.R').map((v,i)=>v-e[i]),[-.2,1.5,3].map((v,i)=>v-e[i]))<2);
  const lean={...base,reach:[{bone:'hand.L',target:[.2,1.2,.7]},{bone:'hand.R',target:[-.2,1.2,.7]}]},z=s=>fk(rig,proceduralMotion(rig,{...lean,balance:s}).tracks,2).at('hips')[2];
  assert.ok(z(1)<z(0)-.02,'hips move back under reaching arms');
  for(const gesture of ['wave','nod','flinch','shake']) assert.notDeepEqual(proceduralMotion(rig,{segments:[{duration:2,speed:0,gesture}]}).tracks,proceduralMotion(rig,base).tracks,gesture);
});

test('rejects what it cannot do',()=>{
  assert.throws(()=>proceduralMotion(biped(),{segments:[{duration:100,speed:1}]}),/60/);
  assert.throws(()=>proceduralMotion(biped(),{segments:[{duration:1,speed:NaN}]}),/speed/i);
  assert.throws(()=>proceduralMotion(makeRig([bone('a',null,[0,0,0]),bone('b','a',[0,1,0])]),{segments:[{duration:1,speed:1}]}),/legs/i);
  assert.throws(()=>proceduralMotion(biped(),{segments:[{duration:1,speed:1}],legs:[{bones:['hip.L','foot.R','knee.L']}]}),/chain/i);
});

test('quadruped, biped and eight-legged monsters walk, run and turn on planted feet',async()=>{
  for(const [kind,count] of [['Hound',4],['Demon',2],['Crawler',4],['Spider',8]]){
    const made0=await monster({kind,size:100,bulk:100,detail:'mobile'}),rig=makeRig(made0.animation.rigs[0].bones),legs=findLegs(rig);
    assert.equal(legs.length,count,kind+' legs '+legs.map(l=>l.bones.at(-1)));
    const made=proceduralMotion(rig,{segments:[{duration:1,speed:0},{duration:2,speed:.8},{duration:2,speed:2.5,turn:30},{duration:2,speed:0}]});
    const long=made.report.legHeight,d=drift(rig,made);
    console.log(`# ${kind}: ${made.report.steps} steps, leg ${long.toFixed(2)} m, drift ${(100*d/long).toFixed(3)}%, fewest planted ${made.report.minPlanted}, hip drop ${(made.report.maxDrop*1000).toFixed(0)} mm, short ${(made.report.short*1000).toFixed(1)} mm`);
    assert.ok(d<=.005*long,kind+' drift '+d);
    assert.ok(made.report.maxDrop<.3*long,kind+' squats '+made.report.maxDrop);
    // Walking keeps the body supported; trotting and running may leave the ground.
    if(count>2) assert.ok(proceduralMotion(rig,{segments:[{duration:3,speed:.4}]}).report.minPlanted>=count/2-1,kind);
    const tail=rig.bones.find(b=>/^Tail/.test(b.id));
    if(tail) assert.ok(made.tracks.find(t=>t.objectId===tail.id).keyframes.length>2,'tail moves');
  }
});

test('wings flap with a lag from root to tip and phases can be chosen',async()=>{
  const m=await monster({kind:'Demon',size:100,bulk:100,detail:'mobile',wings:'bat'}),rig=makeRig(m.animation.rigs[0].bones);
  const made=proceduralMotion(rig,{segments:[{duration:2,speed:0}],flap:{degrees:40,hz:2}});
  assert.ok(made.tracks.find(t=>t.objectId==='LeftWing').keyframes.length>2&&made.tracks.find(t=>t.objectId==='RightWing').keyframes.length>2);
  const legs=findLegs(rig).map((l,i)=>({bones:l.bones,phase:i*.25}));
  assert.notDeepEqual(proceduralMotion(rig,{segments:[{duration:2,speed:1}],legs}).tracks,proceduralMotion(rig,{segments:[{duration:2,speed:1}]}).tracks);
});

test('secondary motion trails loose chains, deterministically, into ordinary tracks',async()=>{
  const m=await monster({kind:'Hound',size:100,bulk:100,detail:'mobile'}),rig=makeRig(m.animation.rigs[0].bones),mesh=m.root.getObjectByName('Body');
  m.root.updateMatrixWorld(true);
  const bones=new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b])),made=proceduralMotion(rig,{segments:[{duration:1,speed:1},{duration:1,speed:0}],tail:0});
  const before=mesh.skeleton.bones.map(b=>b.quaternion.toArray());
  const run=()=>secondaryMotion(mesh,bones,rig,made.tracks,made.duration);
  const out=run();
  assert.deepEqual(out.tracks,run().tracks);assert.deepEqual(mesh.skeleton.bones.map(b=>b.quaternion.toArray()),before,'scene untouched');
  assert.ok(out.loose.length&&out.loose.every(id=>/Tail|Tentacle|Hem/.test(id)));
  assert.equal(out.tracks.length,made.tracks.length);
  assert.ok(out.tracks.find(t=>t.objectId===out.loose[0]).keyframes.length>30);
  assert.throws(()=>secondaryMotion(mesh,bones,biped(),[],1),/loose/i);
});

test('Gap 5 constraints apply before the feet are planted',()=>{
  const rig=biped(),spec={segments:[{duration:2,speed:1}],constraints:[{id:'c',type:'rotationLimit',boneId:'spine',params:{minX:0,maxX:0,minY:0,maxY:0,minZ:0,maxZ:0}}],balance:0};
  const made=proceduralMotion(rig,{...spec,segments:[{duration:2,speed:0,gesture:'flinch'}]});
  for(const k of made.tracks.find(t=>t.objectId==='spine').keyframes) assert.ok(Math.abs(k.transform.quaternion[3])>1-1e-6,'spine held');
  assert.ok(drift(rig,proceduralMotion(rig,spec))<=.005*L);
});

// Set from what a sprinting foot can do at 30 keys a second: no joint may change its step relative to the body by more than
// 0.4 leg heights in one key, and a tail tip by no more than 0.15.
test('changes of gait move no joint in a jump',async()=>{
  const trip=[[.8,0,0],[2.5,1.1,0],[2.2,3.2,0],[2,1,60],[1.5,0,0],[2,0,90],[1,0,0]].map(([duration,speed,turn])=>({duration,speed,turn}));
  for(const kind of ['Hound','Crawler']){
    const rig=makeRig((await monster({kind,size:100,bulk:100,detail:'mobile'})).animation.rigs[0].bones),made=proceduralMotion(rig,{segments:trip,variation:.2});
    const frames=Array.from({length:361},(_,k)=>{const p=fk(rig,made.tracks,k/30),root=p.at(rig.bones[0].id);return rig.bones.map(b=>p.at(b.id).map((v,c)=>v-root[c]));});
    for(let k=1;k<360;k++) rig.bones.forEach((b,i)=>{
      const jump=Math.hypot(...frames[k][i].map((v,c)=>frames[k+1][i][c]-2*v+frames[k-1][i][c]))/made.report.legHeight;
      assert.ok(jump<=(/^Tail/.test(b.id)?.15:.4),`${kind} ${b.id} jumps ${jump.toFixed(2)} leg heights at key ${k}`);
    });
  }
});


// The same tail in the same places, once with rest bones unturned and once with every one turned: the joints must follow the
// same paths. Tolerance fixed before the implementation: 0.1 mm.
test('loose chains with turned rest bones trail like unturned ones; swing and gravity change the result',()=>{
  const half=Math.SQRT1_2,turned=[0,half,0,half],back=[0,-half,0,half];
  const spin=(q,v)=>new THREE.Vector3(...v).applyQuaternion(new THREE.Quaternion(...q)).toArray();
  const run=(rest,options)=>{
    // World places at rest are the same either way; only the frames the offsets are written in differ.
    const world=[[0,1,0],[0,0,-.2],[0,-.05,-.2],[0,-.05,-.2]],ids=['hips','Tail1','Tail2','Tail3'];
    const bones=ids.map((id,i)=>({id,name:id,parentId:ids[i-1]??null,restTransform:{position:i<2?world[i]:spin(rest===turned?back:[0,0,0,1],world[i]),quaternion:i===1?rest:[0,0,0,1],scale:[1,1,1]}}));
    const rig=createRig(bones),made=new Map(bones.map(b=>{const o=new THREE.Bone();o.name=o.userData.scultaBoneId=b.id;o.position.fromArray(b.restTransform.position);o.quaternion.fromArray(b.restTransform.quaternion);return [b.id,o];}));
    bones.forEach(b=>b.parentId&&made.get(b.parentId).add(made.get(b.id)));
    const g=new THREE.BoxGeometry(.05,.05,.05);g.translate(0,1,.5);const n=g.attributes.position.count;
    g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Uint16Array(4*n),4));g.setAttribute('skinWeight',new THREE.Float32BufferAttribute(Float32Array.from({length:4*n},(_,i)=>i%4?0:1),4));
    const mesh=new THREE.SkinnedMesh(g),root=new THREE.Group();mesh.add(made.get('hips'));root.add(mesh);root.updateMatrixWorld(true);mesh.bind(new THREE.Skeleton([...made.values()]));
    const tracks=[{objectId:'hips',keyframes:[0,.5,1].map((time,i)=>({time,transform:{position:[[0,1,0],[.3,1,0],[0,1,0]][i],quaternion:[[0,0,0,1],[Math.sin(.4),0,0,Math.cos(.4)],[0,0,0,1]][i],scale:[1,1,1]}}))}];
    const out=secondaryMotion(mesh,made,rig,tracks,1,options),path=[];
    for(let t=0;t<=1;t+=1/15){const p=fk(rig,out.tracks,t);path.push(p.at('Tail2'),p.at('Tail3'));}
    return path;
  };
  const plain=run([0,0,0,1]),other=run(turned);
  assert.ok(Math.max(...plain.map((p,i)=>dist(p,other[i])))<1e-4,'apart '+Math.max(...plain.map((p,i)=>dist(p,other[i]))));
  assert.ok(plain.some((p,i)=>i>1&&dist(p,plain[i%2])>.02),'the tail moves');
  // Gravity acts where the body has tilted from its modelled shape, so the hips nod as well as sway.
  for(const options of [{swing:.95},{gravity:1}]) assert.ok(Math.max(...run(turned,options).map((p,i)=>dist(p,other[i])))>.005,JSON.stringify(options));
});

// Penetration <= 2% of leg height, walking swing >= 35 degrees and foot roll -8/+20 degrees were fixed before the change;
// the planted-lag bound was read off the fixed planner (the old one reached 0.58 here).
const pitch=(p,id)=>{const d=p.dir(id,[0,0,1]);return -Math.atan2(d[1],Math.hypot(d[0],d[2]))*180/Math.PI;};
const samples=(rig,made,fn)=>{for(let t=0;t<=made.duration;t+=1/60) fn(fk(rig,made.tracks,t),t);};

test('a walking foot lands on its heel and leaves over its toes, and the arms swing',()=>{
  const rig=biped(),made=proceduralMotion(rig,{segments:[{duration:4,speed:1.1}]});
  let up=0,down=0,most=0,least=0;
  samples(rig,made,p=>{up=Math.min(up,pitch(p,'foot.L'));down=Math.max(down,pitch(p,'foot.L'));
    const a=p.at('elbow.L'),s=p.at('shoulder.L'),swing=Math.atan2(a[2]-s[2],s[1]-a[1])*180/Math.PI;most=Math.max(most,swing);least=Math.min(least,swing);});
  assert.ok(up<-8&&down>20,`foot pitch ${up} ${down}`);
  assert.ok(most-least>=35,'arm swing '+(most-least));
  assert.ok(made.report.plants.some(p=>p.bone==='toes.L'),'the toes hold the ground while the heel lifts');
  assert.ok(drift(rig,made)<=.005*L,'drift '+drift(rig,made));
});

test('shins and feet stay out of stair and block edges',()=>{
  for(const [rise,run] of [[.12,.35],[-.12,.35],[.22,2]]){
    const rig=biped(),made=proceduralMotion(rig,{segments:[{duration:6,speed:.9}],terrain:{kind:'stairs',rise,run,start:rise===.22?1.2:.5}});
    samples(rig,made,(p,t)=>{for(const s of ['.L','.R']){
      const k=p.at('knee'+s),f=p.at('foot'+s);
      for(const q of [f,p.at('toes'+s),p.at('toes'+s,[0,0,.07]),...[1/3,2/3].map(u=>f.map((v,i)=>v+(k[i]-v)*u))]) assert.ok(made.ground(q[0],q[2])-q[1]<=.02*L,`rise ${rise}: ${s} ${made.ground(q[0],q[2])-q[1]} inside at ${t}`);
    }});
    assert.ok(drift(rig,made)<=.005*L,'drift '+drift(rig,made));
  }
});

test('setting off and speeding up, no planted foot is left far behind',()=>{
  for(const segments of [[{duration:2,speed:1.1},{duration:2.5,speed:3.5}],[{duration:.8,speed:0},{duration:3,speed:1.1}]]){
    const rig=biped(),made=proceduralMotion(rig,{segments});
    for(const c of made.report.plants) for(let t=c.from;t<=c.to;t+=1/30){const p=fk(rig,made.tracks,t),s=c.bone.slice(-2),lag=p.at('hip'+s)[2]-p.at('foot'+s)[2];assert.ok(lag<=.45*L,`${c.bone} ${lag/L} behind at ${t}`);}
  }
});
