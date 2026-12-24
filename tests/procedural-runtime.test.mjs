// Tolerances are in docs/gap6-behaviour.md and were written before the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import {behaviourMachine,compileBehaviour} from '../app/src/main/assets/js/procedural-behaviour.mjs';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';
import {transformPoint,worldPoseMatrices} from '../app/src/main/assets/js/rig-contract.mjs';

const bone=(id,parentId,position)=>({id,name:id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
const rig=createRig([bone('hips',null,[0,1,0]),...[['L',.1],['R',-.1]].flatMap(([s,x])=>[bone('hip'+s,'hips',[x,0,0]),bone('knee'+s,'hip'+s,[0,-.46,.01]),bone('foot'+s,'knee'+s,[0,-.46,-.01])])]);
const graph=[
  {name:'walk',duration:2,speed:1.2,next:'look:1, walk:2',on:'hit=flinch, door=look',pos:[4,4]},
  {name:'look',duration:1,speed:0,gesture:'nod',next:'walk'},
  {name:'flinch',duration:.8,speed:0,gesture:'flinch',next:'back'},
];
// The centre of this biped's feet starts at x = 0, z = 0.
const door={event:'door',box:[-1,2,1,3]};

test('a machine stepped a frame at a time plays what the baker plays',()=>{
  const events=[['hit',.5],['nothing',1.7],['door',4.25],['hit',4.5]];
  for(let seed=1;seed<=20;seed++){
    const spec={segments:graph,seed,length:12,events:events.map(e=>e.join('@')).join()};
    const machine=behaviourMachine(spec),got=[];let e=0;
    for(let k=0;k<720;k++){
      const t=k/60;
      while(e<events.length&&events[e][1]<=t+1e-9) machine.raise(events[e++][0]);
      for(const s of machine.advance(1/60)) got.at(-1)?.visit===s.visit?got.at(-1).duration+=s.duration:got.push(s);
    }
    const want=compileBehaviour(spec);
    assert.deepEqual(got.map(s=>s.name),want.map(s=>s.name),'seed '+seed);
    got.forEach((s,i)=>assert.ok(Math.abs(s.duration-want[i].duration)<1e-6,`seed ${seed} step ${i}: ${s.duration} ${want[i].duration}`));
  }
});

test('a machine says where it is and whether an event was taken',()=>{
  const machine=behaviourMachine({segments:graph});
  assert.equal(machine.state.name,'walk');
  assert.equal(machine.raise('nothing'),false);
  assert.equal(machine.raise('hit'),true);
  assert.equal(machine.state.name,'flinch');
});

const spec={segments:graph.map(s=>s.name==='walk'?{...s,next:'walk'}:s),length:8};
const hips=(made,t)=>sampleRigPose(rig,made.tracks,t)[0].transform.position;

test('walking into a volume raises its event when the body crosses the face',()=>{
  const plain=proceduralMotion(rig,spec),made=proceduralMotion(rig,spec,{triggers:[door]});
  let crossed=null;for(let t=0;t<8&&crossed===null;t+=1/120) if(hips(plain,t)[2]>=2) crossed=t;
  const [first]=made.report.events;
  assert.equal(first.event,'door');assert.equal(made.report.events.length,1);
  assert.ok(Math.abs(first.at-crossed)<=.05,`${first.at} ${crossed}`);
  assert.equal(made.report.path[1],'look');
  for(const [i,tr] of made.tracks.entries()) for(const [k,key] of tr.keyframes.entries()){
    if(key.time>first.at-1.5) break;
    const other=plain.tracks[i].keyframes[k].transform;
    for(const part of ['position','quaternion']) key.transform[part].forEach((v,j)=>assert.ok(Math.abs(v-other[part][j])<1e-6,`${tr.objectId} ${key.time}`));
  }
});

test('a behaviour that listens to nothing is unchanged by volumes',()=>{
  const plain={segments:[{duration:4,speed:1.2}]};
  assert.deepEqual(proceduralMotion(rig,plain,{triggers:[door]}).tracks,proceduralMotion(rig,plain).tracks);
});

test('being stopped by an obstacle raises “blocked” once',()=>{
  const wall=[[-4,2,4,2.2]];
  const made=proceduralMotion(rig,{segments:[{name:'walk',duration:2,speed:1.2,next:'walk',on:'blocked=look'},{name:'look',duration:2,speed:0,gesture:'shake',next:'end'}],length:12,avoid:true},{obstacles:wall});
  assert.deepEqual(made.report.events.map(e=>e.event),['blocked']);
  assert.deepEqual(made.report.path.slice(-1),['look']);
});

// The motion-matching measurement: what the generator does across reactions.
test('benchmark: reactions stay planted and continuous, and bake faster than real time',()=>{
  const busy={segments:spec.segments,events:'hit@1, door@3, hit@3.4, door@6',length:20,seed:3};
  const start=performance.now(),made=proceduralMotion(rig,busy),seconds=(performance.now()-start)/1000;
  const L=.92;let drift=0,turn=0;
  for(const p of made.report.plants) for(let t=p.from;t<=p.to;t+=1/made.fps){
    const pose=new Map(sampleRigPose(rig,made.tracks,Math.min(t,p.to)).map(x=>[x.boneId,x.transform]));
    drift=Math.max(drift,Math.hypot(...transformPoint(worldPoseMatrices(rig,pose)[rig.boneIndexById.get(p.bone)],p.local).map((v,i)=>v-p.at[i])));
  }
  for(const tr of made.tracks) for(let i=1;i<tr.keyframes.length;i++){
    const dot=Math.abs(tr.keyframes[i].transform.quaternion.reduce((n,v,k)=>n+v*tr.keyframes[i-1].transform.quaternion[k],0));
    turn=Math.max(turn,2*Math.acos(Math.min(1,dot))*180/Math.PI);
  }
  console.log(`drift ${(100*drift/L).toFixed(3)} % of leg height, joint turn ${turn.toFixed(1)}° per key, bake ${seconds.toFixed(2)} s for ${made.duration} s`);
  assert.ok(drift<=.005*L,'drift '+drift);assert.ok(turn<=45,'turn '+turn);assert.ok(seconds<=made.duration,'time '+seconds);
});
