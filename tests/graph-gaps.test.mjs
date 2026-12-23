import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {bakeGraph} from '../app/src/main/assets/js/clip-graph.mjs';
import {compileDraft} from '../app/src/main/assets/js/compile-draft.mjs';
import {graphDraft,resolveClips,inputsOf} from '../app/src/main/assets/js/graph-draft.mjs';
import {channelKeys,channelOwners} from '../app/src/main/assets/js/channel-ownership.mjs';
import {documentFromProject,projectChangesFromDocument} from '../app/src/main/assets/js/animation-project.mjs';
import {serializeAnimationDocument,parseAnimationDocument} from '../app/src/main/assets/js/animation-document.mjs';
import {createProject,updateProject,serializeProject,parseProject} from '../app/src/main/assets/js/project-core.mjs';

// Tolerances are fixed here, before implementation.
const EPS=1e-5;
const near=(a,b,m)=>assert.ok(Math.abs(a-b)<=EPS,`${m??''} ${a} != ${b}`);
const ramp=(name,duration,from,to)=>new T.AnimationClip(name,duration,[
  new T.NumberKeyframeTrack('u1.value',[0,duration],[from,to]),
  new T.NumberKeyframeTrack('u2.value',[0,duration],[from*2,to*2])]);
const still=(x,d=2)=>ramp('c'+x,d,x,x);
const at={x:0,y:0};
const clipNode=(id,clip,extra={})=>({id,type:'clip',clip,...at,...extra});
const draft=(nodes,extra={})=>({version:1,name:'Mix',duration:2,fps:30,output:nodes.at(-1).id,nodes,...extra});
const channel=(clip,i=0)=>[...clip.tracks[i].values];
// Saved drafts are always 30 FPS; a coarser bake keeps hand-checked frame values short.
const bake=({fps,...d},clips,map)=>bakeGraph({...compileDraft({...d,fps:30},map),fps},clips);

test('loop timing repeats a clip; phase sync blends cycle lengths',()=>{
  const clips=[ramp('walk',1,0,1),ramp('run',.5,0,1)];
  const looped=channel(bake(draft([clipNode('a',0,{sync:'loop'})],{fps:4}),clips));
  assert.deepEqual(looped,[0,.25,.5,.75,0,.25,.5,.75,0]);
  const space={id:'s',type:'space',px:'speed',xs:[0,1],rows:[['a','b']],phase:true,...at};
  const d=draft([clipNode('a',0),clipNode('b',1),space],{duration:1.5,fps:4,parameters:{speed:.5}});
  // cycle = .5*1 + .5*.5 = .75 s; both clips are at the same phase, so output equals phase.
  [...channel(bake(d,clips))].forEach((v,i)=>near(v,(i*.25/.75)%1,'frame '+i));
});

test('1D and 2D spaces hit knots exactly and clamp outside',()=>{
  const clips=[0,10,20,30].map(x=>still(x));
  const nodes=['a','b','c','d'].map(clipNode);
  const one=p=>channel(bake(draft([...nodes,{id:'s',type:'space',px:'p',xs:[-1,0,2],rows:[['a','b','c']],...at}],
    {parameters:{p}}),clips))[0];
  for(const [p,v] of [[-9,0],[-1,0],[-.5,5],[0,10],[1,15],[2,20],[9,20]])near(one(p),v,'x='+p);
  const two=(p,q)=>channel(bake(draft([...nodes,{id:'s',type:'space',px:'p',py:'q',xs:[0,1],ys:[0,1],
    rows:[['a','b'],['c','d']],...at}],{parameters:{p,q}}),clips))[0];
  for(const [p,q,v] of [[0,0,0],[1,0,10],[0,1,20],[1,1,30],[.5,.5,15],[5,-5,10]])near(two(p,q),v,`${p},${q}`);
});

const states={id:'m',type:'states',inputs:['a','b','c'],initial:'a',...at,
  transitions:[{from:'a',to:'b',exit:0,duration:1,when:{param:'speed',op:'>=',value:1}},
    {from:'b',to:'c',exit:0,duration:.5,when:{param:'speed',op:'>',value:1}}],
  events:[{time:.5,param:'speed',value:1},{time:1,param:'speed',value:2}]};
const stateDraft=(m=states)=>draft([clipNode('a',0),clipNode('b',1),clipNode('c',2),m],{parameters:{speed:0},duration:2});

test('authored state graph: conditions, interruption and no discontinuity',()=>{
  const clips=[0,10,20].map(x=>still(x));
  const v=channel(bake({...stateDraft(),fps:30},clips));
  near(v[0],0);near(v[15],0);near(v[30],5);near(v.at(-1),20);
  // Steepest possible slope is 10/s before the interruption plus 20/0.5 s after it.
  for(let i=1;i<v.length;i++)assert.ok(Math.abs(v[i]-v[i-1])<=50/30+EPS,'jump at frame '+i);
});

test('a state graph that never fires still feeds downstream nodes',()=>{
  const m={...states,events:[]};
  const d=stateDraft(m);
  d.nodes.push({id:'z',type:'blend',a:'m',b:'b',weight:.5,...at});
  d.output='z';
  near(channel(bake(d,[0,10,20].map(x=>still(x))))[0],5);
  const old=draft([clipNode('a',0),clipNode('b',1),
    {id:'m',type:'machine',a:'a',b:'b',start:1,exit:1.5,stop:1.8,duration:.1,...at},
    {id:'z',type:'blend',a:'m',b:'b',weight:.5,...at}],{duration:1.2});
  near(channel(bake(old,[still(0),still(10)]))[0],5);
});

test('draft validates new node types and reports dangling inputs',()=>{
  const d=stateDraft();
  assert.deepEqual(graphDraft(d).graphDraft,d);
  assert.deepEqual(inputsOf(states),['a','b','c']);
  for(const bad of [{...states,inputs:['a','zz']},{...states,initial:'zz'},{...states,transitions:'x'},
    {...states,events:[{time:'x',param:'speed',value:1}]}])
    assert.throws(()=>graphDraft(stateDraft(bad)),/graph/i);
  const space={id:'s',type:'space',px:0,xs:[0,1],rows:[['a','zz']],...at};
  assert.throws(()=>graphDraft(draft([clipNode('a',0),space])),/graph/i);
  assert.throws(()=>graphDraft(draft([clipNode('a',0)],{parameters:{speed:'fast'}})),/graph/i);
});

test('errors name the failing node',()=>{
  const d=draft([clipNode('a',0),{id:'m',type:'blend',a:'a',b:'m',weight:.5,...at}]);
  assert.throws(()=>bake(d,[still(0)]),e=>e.node==='m'&&/cycle/i.test(e.message));
});

test('clip references follow the clip, not its position',()=>{
  const clips=[ramp('walk',1,0,1),ramp('run',.5,0,1)];
  const stamped=resolveClips(draft([clipNode('a',0),clipNode('b',1),{id:'m',type:'blend',a:'a',b:'b',weight:0,...at}]),clips);
  const moved=resolveClips(stamped,[clips[1],ramp('new',3,0,1),clips[0]]);
  assert.deepEqual(moved.nodes.slice(0,2).map(n=>n.clip),[2,0]);
  assert.throws(()=>bake(resolveClips(stamped,[clips[1]]),[clips[1]]),/walk/);
});

test('masks persist as node names and survive new UUIDs',()=>{
  const scene=()=>{const root=new T.Group();for(const n of ['hip','arm','arm']){const o=new T.Object3D();o.name=n;root.add(o);}return root;};
  const tracks=root=>root.children.map(o=>o.uuid+'.position');
  const one=scene(),two=scene();
  const keys=[...channelKeys(one,tracks(one)).keys()];
  assert.deepEqual(keys,['hip.position','arm.position','arm#2.position']);
  assert.deepEqual([...channelKeys(two,tracks(two)).keys()],keys);
  const clip=x=>new T.AnimationClip('c'+x,2,tracks(two).map(n=>new T.VectorKeyframeTrack(n,[0],[x,0,0])));
  const d=draft([clipNode('a',0),clipNode('b',1),{id:'m',type:'blend',a:'a',b:'b',weight:1,mask:['arm#2.position'],...at}]);
  const result=bake(d,[clip(0),clip(10)],channelKeys(two,tracks(two)));
  assert.deepEqual(result.tracks.map(t=>t.values[0]),[0,0,10]);
  assert.throws(()=>bake(d,[clip(0),clip(10)],channelKeys(one,[])),/mask/i);
});

test('one writer per channel: keys override imported clips, sequences suppress keys',()=>{
  const input={clip:['hip.position','arm.quaternion'],facial:['face.morphTargetInfluences'],
    object:['hip.position','prop.scale'],rig:['arm.quaternion']};
  const live=channelOwners(input);
  assert.equal(live.owners.get('hip.position'),'object');
  assert.equal(live.owners.get('arm.quaternion'),'rig');
  assert.deepEqual(live.overridden,['hip.position','arm.quaternion']);
  assert.deepEqual(live.suppressed,[]);
  const baked=channelOwners({...input,sequence:true});
  assert.equal(baked.owners.get('hip.position'),'clip');
  assert.equal(baked.owners.has('prop.scale'),false);
  assert.deepEqual(baked.suppressed,['face.morphTargetInfluences','hip.position','prop.scale','arm.quaternion']);
});

const pose=x=>({position:[x,0,0],quaternion:[0,0,0,1],scale:[1,1,1]});
const track=id=>({objectId:id,keyframes:[{time:0,transform:pose(1),ease:[0,0,1,1]},{time:1,transform:pose(2)}],step:true});
test('project animation round-trips through the v1 document, legacy and new',()=>{
  const rigs=[{meshObjectId:'body',bones:[{id:'root',name:'Root',parentId:null,restTransform:pose(0)},
    {id:'hand',name:'Hand',parentId:'root',restTransform:pose(3)}],tracks:[track('hand')]}];
  const fresh=createProject({name:'New',script:'box(1,1,1)',animationTracks:[track('prop')],rigs});
  const legacy=parseProject(JSON.stringify({...fresh,version:3,rigs:undefined}));
  for(const project of [fresh,legacy]){
    const doc=parseAnimationDocument(serializeAnimationDocument(documentFromProject(project)));
    const blank=updateProject(project,{animationTracks:[],rigs:project.rigs.map(r=>({...r,tracks:[]}))});
    const back=parseProject(serializeProject(updateProject(blank,projectChangesFromDocument(blank,doc))));
    assert.deepEqual(back.animationTracks,project.animationTracks);
    assert.deepEqual(back.rigs,project.rigs);
  }
  assert.equal(documentFromProject(fresh).bones.length,2);
  const doc=documentFromProject(fresh);
  assert.throws(()=>projectChangesFromDocument(legacy,doc),/rig/i);
  assert.throws(()=>projectChangesFromDocument(fresh,
    {...doc,morphTracks:[{objectId:'body',morphId:'smile',keyframes:[]}]}),/morph/i);
});
