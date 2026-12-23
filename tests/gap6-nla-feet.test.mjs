// G6.10 foot-phase sync, on the generated creatures' own Walk and Run clips.
// Tolerance, set before implementation: foot plants within 0.05 of a cycle.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {monster} from '../app/src/main/assets/js/monster.mjs';
import * as N from '../app/src/main/assets/js/nla-core.mjs';
import {detectPlants} from '../app/src/main/assets/js/nla-feet.mjs';

const TOL=.05,apart=(a,b)=>Math.abs(((a-b)%1+1.5)%1-.5);
const near=(actual,wanted)=>assert.ok(actual.length===wanted.length&&actual.every((v,i)=>apart(v,wanted[i])<=TOL),actual+' != '+wanted);
const phases=(root,clip)=>detectPlants(T,root,clip).times.map(t=>t/clip.duration);

test('timing marks map one cycle onto another and events follow',()=>{
  const clip=new T.AnimationClip('c',1,[new T.VectorKeyframeTrack('a.position',[0,1],[0,0,0,10,0,0])]);
  const strip=(sync,plants,events=[])=>({clip:{index:0,name:'c'},out:1,sync,plants,events});
  let doc=N.addStrip(N.addTrack(N.emptyNla()),'t1',strip('g',[0,.5]));
  doc=N.addStrip(N.addTrack(doc),'t3',strip('g',[.2,.6],[{time:.6,name:'right'}]));
  const [lead,follow]=doc.tracks.map(t=>t.strips[0]);
  for(const [t,s] of [[0,.2],[.25,.4],[.5,.6],[.75,.9],[.9,.08]]) assert.ok(Math.abs(N.sourceAt(doc,follow,t).time-s)<1e-9,t+' '+N.sourceAt(doc,follow,t).time);
  assert.equal(N.sourceAt(doc,lead,.25).time,.25);
  assert.deepEqual(N.events(doc,0,1).map(e=>[+e.time.toFixed(6),e.name]),[[.5,'right']]);
  // Different mark counts, or none on the leader, leave the follower unwarped.
  const plain=N.updateStrips(doc,['s2'],{plants:[]});
  assert.equal(N.sourceAt(plain,plain.tracks[1].strips[0],.25).time,.25);
  assert.throws(()=>N.validateNla(N.updateStrips(doc,['s2'],{plants:[-1]})));
});

test('a named leg is stretched so its stance matches the leader, other channels follow the landings',()=>{
  const strip=(plants,limbs)=>({clip:{index:0,name:'c'},out:1,sync:'g',plants,limbs});
  const leg=(name,land,lift)=>({nodes:[name,name+'Shin'],land,lift});
  let doc=N.addStrip(N.addTrack(N.emptyNla()),'t1',strip([0,.5],[leg('L',0,.6),leg('R',.5,.1)]));
  doc=N.addStrip(N.addTrack(doc),'t3',strip([0,.5],[leg('L',0,.3),leg('R',.5,.8)]));
  const follow=N.validateNla(JSON.parse(JSON.stringify(doc))).tracks[1].strips[0],at=(t,node)=>+N.sourceAt(doc,follow,t,node).time.toFixed(6);
  assert.deepEqual([at(0,'L'),at(.6,'L'),at(.3,'L'),at(.8,'LShin')],[0,.3,.15,.65]);
  assert.deepEqual([at(.5,'R'),at(.1,'R')],[.5,.8]);
  assert.equal(at(.6,'Spine'),.6);
  for(const [t,node] of [[.6,'L'],[.1,'R']]) assert.ok(N.timelineTimes(doc,follow,at(t,node),node).some(v=>Math.abs(v-t)<1e-6));
});

test('walk and run of a four-legged creature plant the same feet at the same time once synced',async()=>{
  const made=await monster({kind:'Hound',size:100,bulk:100,detail:'mobile'});
  const {root}=made,walk=made.clips.find(c=>c.name==='Walk'),run=made.clips.find(c=>c.name==='Run');
  const clips=[walk,run],before=root.getObjectByName('LeftFoot').quaternion.clone();
  const w=detectPlants(T,root,walk),r=detectPlants(T,root,run);
  assert.deepEqual(w.feet,['LeftFoot','RightFoot']);
  assert.ok(root.getObjectByName('LeftFoot').quaternion.equals(before),'detection left the scene posed');
  // As authored in gait.mjs: the hind feet alternate at a walk and land close together at a run.
  near(phases(root,walk),[0,.5]);near(phases(root,run),[0,.88]);
  const strip=(clip,plants)=>({clip:{index:clips.indexOf(clip),name:clip.name},out:clip.duration,sync:'gait',plants});
  const timeline=(walkPlants,runPlants)=>{
    let doc=N.addStrip(N.addTrack(N.emptyNla()),'t1',strip(walk,walkPlants));
    doc=N.addStrip(N.addTrack(doc),'t3',strip(run,runPlants));
    return N.compileNla(T,N.updateTrack(doc,'t1',{mute:true}),clips).bake('Sequence: run');
  };
  const synced=timeline(w.times,r.times),plain=timeline([],[]);
  assert.ok(Math.abs(synced.duration-walk.duration)<1e-4);
  near(phases(root,synced),phases(root,walk));
  assert.ok(apart(phases(root,plain)[1],phases(root,walk)[1])>.2,'the check cannot tell synced from unsynced');
  assert.throws(()=>detectPlants(T,new T.Group(),walk),/left and right foot/);
});

test('a time on, or a rounding step from, a foot mark maps onto the matching mark',()=>{
  const strip=plants=>({clip:{index:0,name:'c'},out:1,sync:'g',plants});
  const base=N.addStrip(N.addTrack(N.addStrip(N.addTrack(N.emptyNla()),'t1',strip([0,.5]))),'t3',strip([.2,.6]));
  for(let n=1;n<200;n++){
    const doc=N.updateStrips(base,[base.tracks[0].strips[0].id],{plants:[0,n/200]}),follow=doc.tracks[1].strips[0];
    const mark=(((n/200)%1)+1)%1;
    for(const d of [-2,-1,0,1,2]){
      const t=mark+d*2**-53,got=N.sourceAt(doc,follow,t).time;
      assert.ok(apart(got,.6)<1e-9,`mark ${n/200}, step ${d}: ${got}`);
    }
  }
});
