// Tolerances were fixed before implementation: sampled values 1e-4 scene units (Float32 tracks),
// rotation angle 1e-3 rad, determinism and undo exact, reduction error at most the requested tolerance.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as N from '../app/src/main/assets/js/nla-core.mjs';
import * as C from '../app/src/main/assets/js/curve-core.mjs';
import * as L from '../app/src/main/assets/js/anim-asset.mjs';
import {createAnimationTrack} from '../app/src/main/assets/js/animation-core.mjs';
import {createProject,parseProject,serializeProject,updateProject} from '../app/src/main/assets/js/project-core.mjs';
import {nextAction} from '../app/src/main/assets/js/history.mjs';

const near=(a,b,tol=1e-4)=>assert.ok(Math.abs(a-b)<=tol,a+' != '+b);
const vec=(node,times,xs,mode=T.InterpolateLinear)=>new T.VectorKeyframeTrack(node+'.position',times,xs.flatMap(x=>[x,0,0]),mode);
const rot=(node,degrees)=>new T.QuaternionKeyframeTrack(node+'.quaternion',degrees.map((_,i)=>i),
  degrees.flatMap(d=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),T.MathUtils.degToRad(d)).toArray()));
const morph=(node,values)=>new T.NumberKeyframeTrack(node+'.morphTargetInfluences',[0,1],values);
const ramp=new T.AnimationClip('ramp',1,[vec('leg',[0,1],[0,10])]);
const clips=[ramp,
  new T.AnimationClip('wave',1,[vec('arm',[0,1],[1,3]),vec('leg',[0,1],[5,5]),morph('face',[0,1])]),
  new T.AnimationClip('turn',1,[rot('leg',[0,90])])];
const ref=i=>({index:i,name:clips[i].name});
const one=(patch={},clip=0)=>N.addStrip(N.addTrack(N.emptyNla()),'t1',{clip:ref(clip),out:clips[clip].duration,...patch});
const x=(doc,t,name='leg.position')=>N.compileNla(T,doc,clips).evaluate(t).get(name)[0];

test('speed, reverse, loop, ping-pong, holds and timing curve remap without touching the source',()=>{
  near(x(one({speed:2}),.25),5);
  near(x(one({reverse:true}),.25),7.5);
  near(x(one({repeat:2}),1.25),2.5);
  near(x(one({repeat:2,loop:'pingpong'}),1.25),7.5);
  const held=one({holdStart:.5,holdEnd:.5});
  near(N.nlaDuration(held),2);near(x(held,.25),0);near(x(held,1),5);near(x(held,1.75),10);
  near(x(one({curve:[{u:0,v:0},{u:.5,v:.8},{u:1,v:1}]}),.25),4);
  near(x(one({in:.2,out:.6}),.1),3);
  assert.deepEqual(Array.from(ramp.tracks[0].values),[0,0,0,10,0,0]);
});

test('source events are found at every remapped timeline time',()=>{
  const doc=one({repeat:2,loop:'pingpong',events:[{time:.25,name:'step'}]});
  assert.deepEqual(N.events(doc,0,2).map(e=>[+e.time.toFixed(6),e.name]),[[.25,'step'],[1.75,'step']]);
  const curved=one({curve:[{u:0,v:0,ease:[.42,0,.58,1]},{u:1,v:1}],events:[{time:.5,name:'mid'}]});
  near(N.events(curved,0,1)[0].time,.5);
  assert.equal(N.events(doc,.25,1).length,0);
});

test('move snaps, trim and split are exact windows, duplicate and remove work',()=>{
  let doc=one({repeat:3,loop:'pingpong',speed:1.5});
  const id=doc.tracks[0].strips[0].id;
  const before=N.compileNla(T,doc,clips);
  const samples=[0,.3,.9,1.1,1.7,1.99];
  const split=N.splitStrip(doc,id,.9);
  assert.equal(split.tracks[0].strips.length,2);
  const after=N.compileNla(T,split,clips);
  for(const t of samples) near(after.evaluate(t).get('leg.position')[0],before.evaluate(t).get('leg.position')[0]);
  const trimmed=N.trimStrip(doc,id,'start',.5);
  near(x(trimmed,.7),x(doc,.7));near(trimmed.tracks[0].strips[0].start,.5);
  near(N.nlaDuration(N.trimStrip(doc,id,'end',1)),1);
  doc=N.addMarker(doc,3,'beat');
  doc=N.moveStrips(doc,[id],2.96,{snap:.1});
  near(doc.tracks[0].strips[0].start,3);
  doc=N.duplicateStrips(doc,[id]);
  near(doc.tracks[0].strips[1].start,5);
  assert.equal(N.removeStrips(doc,[id]).tracks[0].strips.length,1);
  assert.throws(()=>N.splitStrip(one({blendIn:.5}),'s2',.25),/fade/);
});

test('layers: override, additive, masks, channel weights and crossfade without double transforms',()=>{
  const base=one({},0);
  const top=(mode,track={},strip={})=>{
    let d=N.updateTrack(N.addTrack(base),'t3',{mode,...track});
    return N.addStrip(d,'t3',{clip:ref(1),out:1,...strip});
  };
  near(x(top('override'),.5),5);
  // wave's leg never moves relative to its own first frame, so additive must leave the base alone.
  near(x(top('additive'),.5),5);
  near(x(top('additive'),.5,'arm.position'),2);
  near(x(top('override',{weight:.5}),1),7.5);
  near(x(top('override',{mask:['arm']}),1),10);
  const c=N.compileNla(T,top('override',{channels:{morph:0}}),clips);
  assert.equal(c.evaluate(1).has('face.morphTargetInfluences'),false);
  near(c.evaluate(1).get('leg.position')[0],5);
  // Masks use scene labels, not the node ids that change on reload.
  near(N.compileNla(T,top('override',{mask:['Arm']}),clips,id=>id==='arm'?'Arm':id).evaluate(1).get('leg.position')[0],10);
  const additive=N.addStrip(N.updateTrack(N.addTrack(base),'t3',{mode:'additive'}),'t3',{clip:ref(2),out:1,weight:.5});
  const q=new T.Quaternion().fromArray(N.compileNla(T,additive,clips).evaluate(1).get('leg.quaternion'));
  near(q.angleTo(new T.Quaternion()),Math.PI/4,1e-3);
  let cross=N.addStrip(base,'t1',{clip:ref(1),out:1,start:.5});
  cross=N.crossfade(cross,'s2','s3');
  near(x(cross,.75),7.5*.5+5*.5);
  // Abutting additive strips must not apply twice at the shared instant.
  let abut=N.updateTrack(N.addTrack(base),'t3',{mode:'additive'});
  abut=N.addStrip(abut,'t3',{clip:ref(0),out:1,repeat:2});
  const whole=x(abut,.75),parts=x(N.splitStrip(abut,abut.tracks[1].strips[0].id,.75),.75);
  near(parts,whole);
});

test('synchronized strips share the leader cycle; mute and solo select layers',()=>{
  let d=one({sync:'walk',repeat:2});
  d=N.addStrip(N.addTrack(d),'t3',{clip:ref(1),out:.5,sync:'walk',repeat:2,weight:.5});
  near(N.nlaDuration(d),2);
  near(N.sourceAt(d,d.tracks[1].strips[0],.5).time,.25);
  near(x(N.updateTrack(d,'t3',{mute:true}),.5),5);
  near(x(N.updateTrack(d,'t1',{solo:true}),.5),5);
});

test('bake matches evaluation, keeps steps and exact keys, and is deterministic',()=>{
  const step=new T.AnimationClip('step',1,[vec('leg',[0,.41,1],[0,4,4],T.InterpolateDiscrete)]);
  const doc=N.addStrip(N.addTrack(N.emptyNla()),'t1',{clip:{index:0,name:'step'},out:1,speed:1.3,repeat:3});
  const c=N.compileNla(T,doc,[step]);
  const bake=c.bake('Sequence: t');
  const s=bake.tracks[0].createInterpolant();
  for(const t of [0,.3,.32,.5,1,1.09,1.6,2.2]) near(s.evaluate(t)[0],c.evaluate(t).get('leg.position')[0]);
  const again=N.compileNla(T,JSON.parse(JSON.stringify(doc)),[step]).bake('Sequence: t');
  assert.deepEqual(again.tracks[0].values,bake.tracks[0].values);
  const order=[2,.1,1.7,0,.9];
  assert.deepEqual(order.map(t=>c.evaluate(t).get('leg.position')[0]),
    [...order].reverse().map(t=>c.evaluate(t).get('leg.position')[0]).reverse());
});

test('long timeline and repeated edits: 600 s bakes, 500 edits undo to the identical document',()=>{
  let doc=one({repeat:600});
  near(N.nlaDuration(doc),600);
  const bake=N.compileNla(T,doc,clips).bake('Sequence: long');
  near(bake.duration,600,1e-3);
  assert.ok(bake.tracks[0].times.every((t,i,a)=>!i||t>a[i-1]));
  near(bake.tracks[0].createInterpolant().evaluate(599.5)[0],5,1e-2);
  const view={},history=N.nlaHistory(view,()=>doc,v=>{doc=v;});
  const original=JSON.stringify(doc);
  for(let i=0;i<32;i++) history.commit(N.moveStrips(doc,['s2'],(i%5)*.01,{}));
  for(let i=0;i<32;i++) assert.ok(history.apply('undo'));
  assert.equal(JSON.stringify(doc),original);
  for(let i=0;i<500;i++){history.commit(N.moveStrips(doc,['s2'],.01,{}));history.apply('undo');history.apply('redo');}
  assert.ok(history.undo.length<=N.HISTORY);
  near(doc.tracks[0].strips[0].start,5);
  view.nlaHistory=history;
  assert.equal(nextAction({...view,editHistory:[],editRedoHistory:[],sculptUndoHistory:[],sculptRedoHistory:[],
    undoEdit(){},riggedMeshes:new Map()},'undo').scope,'timeline');
  assert.throws(()=>N.compileNla(T,one({repeat:600,speed:.5}),clips),/600 seconds/);
});

test('project round trip keeps the timeline; bad documents and missing sources are rejected',()=>{
  const doc=N.addMarker(one({repeat:2,curve:[{u:0,v:0},{u:1,v:1}],events:[{time:.1,name:'a'}]}),1,'m');
  const project=createProject({name:'n',script:'x',nlaDraft:doc});
  const back=parseProject(serializeProject(project));
  assert.deepEqual(back.nlaDraft,doc);
  assert.deepEqual(updateProject(back,{name:'o'}).nlaDraft,doc);
  assert.equal('nlaDraft' in createProject({name:'n',script:'x'}),false);
  for(const bad of [{...doc,version:2},{...doc,tracks:[{...doc.tracks[0],strips:[{...doc.tracks[0].strips[0],speed:0}]}]},
    {...doc,markers:[{time:-1,name:'x'}]}]) assert.throws(()=>N.validateNla(bad));
  assert.throws(()=>N.compileNla(T,doc,[]),/Missing source/);
});

test('multi-key shift, scale, offset, delete, continuity and reduction within tolerance',()=>{
  const track=vec('leg',[0,1,2,3],[0,1,2,3]);
  const moved=C.editKeys(T,track,{from:1,to:2},{shift:.5});
  assert.deepEqual(Array.from(moved.times),[0,1.5,2.5,3]);
  assert.throws(()=>C.editKeys(T,track,{from:1,to:2},{shift:1}),/distinct/);
  assert.deepEqual(Array.from(C.editKeys(T,track,{from:1,to:2},{scale:.5,pivot:1}).times),[0,1,1.5,3]);
  near(C.editKeys(T,track,{from:1,to:2},{offset:2,component:0}).values[3],3);
  assert.equal(C.editKeys(T,track,{from:1,to:2},{remove:true}).times.length,2);
  assert.equal(track.times.length,4);
  const times=Float32Array.from({length:101},(_,i)=>i/100);
  const noisy=vec('leg',times,Array.from(times,t=>Math.sin(t*6)));
  const small=C.reduceTrack(T,noisy,.01);
  assert.ok(small.times.length<30&&small.times.length>2);
  const s=small.createInterpolant();
  times.forEach((t,i)=>near(s.evaluate(t)[0],noisy.values[i*3],.01+1e-6));
  const q=rot('leg',[0,10,20]);q.values.set(q.values.slice(4,8).map(v=>-v),4);
  const fixed=C.continuity(T,q);
  assert.ok(fixed.values[7]>0);
  const native=createAnimationTrack('o',[0,1,2,3].map(time=>({time,transform:{position:[time,0,0]},...(time===2?{ease:[.4,0,.6,1]}:{})})));
  const reduced=C.reduceNative(native,.001);
  assert.deepEqual(reduced.keyframes.map(k=>k.time),[0,2,3]);
  assert.deepEqual(C.editNative(native,{from:1,to:3},{shift:1}).keyframes.map(k=>k.time),[0,2,3,4]);
});

test('library assets are portable, versioned, searchable and applied without edits to sources',()=>{
  const label=id=>({leg:'Leg',arm:'Arm',face:'Face'})[id];
  const asset=L.assetFromClip(clips[1],label,{name:'Wave',kind:'clip',tags:'greet, hand',category:'social'});
  const parsed=L.parseAssets(L.serializeAssets([asset]));
  assert.deepEqual(parsed,[asset]);
  assert.equal(L.search(parsed,'greet').length,1);assert.equal(L.search(parsed,'zebra').length,0);
  const {clip,missing}=L.clipFromAsset(T,parsed[0],new Map([['Leg','n1'],['Arm','n2']]),'Sequence: Wave');
  assert.deepEqual(clip.tracks.map(t=>t.name).sort(),['n1.position','n2.position']);
  assert.deepEqual(missing,['Face']);
  assert.throws(()=>L.clipFromAsset(T,asset,new Map(),'Sequence: x'),/No matching/);
  const pose=L.assetFromClip(clips[1],label,{name:'Held',kind:'pose',time:1});
  assert.deepEqual(pose.tracks[1].times,[0,1]);assert.deepEqual(pose.tracks[1].values.slice(0,3),[5,0,0]);
  const action=L.actionAsset(one(),{name:'Cut'});
  assert.equal(L.parseAssets(L.serializeAssets([action]))[0].nla.tracks.length,1);
  for(const bad of ['{}','{"format":"sculta-animation-assets","version":2,"assets":[]}',
    JSON.stringify({format:'sculta-animation-assets',version:1,assets:[{...asset,tracks:[{...asset.tracks[0],times:[1,0]}]}]}),
    JSON.stringify({format:'sculta-animation-assets',version:1,assets:[{...asset,image:'javascript:alert(1)'}]})])
    assert.throws(()=>L.parseAssets(bad));
});

test('retyping timing points keeps each segment ease, and any segment can be eased',()=>{
  const e=[.42,0,.58,1],f=[.1,.2,.3,.4];
  const old=[{u:0,v:0,ease:e},{u:.5,v:.8,ease:f},{u:1,v:1}];
  // Same times, new progress values: eases stay.
  assert.deepEqual(N.retypeCurve(old,'0:0 0.5:0.6 1:1'),[{u:0,v:0,ease:e},{u:.5,v:.6,ease:f},{u:1,v:1}]);
  // A moved point keeps its ease by position when the count is unchanged.
  assert.deepEqual(N.retypeCurve(old,'0:0 0.4:0.8 1:1')[1],{u:.4,v:.8,ease:f});
  // An inserted point has no ease; the others are matched by time.
  assert.deepEqual(N.retypeCurve(old,'0:0 0.25:0.5 0.5:0.8 1:1').map(p=>p.ease),[e,undefined,f,undefined]);
  assert.equal(N.retypeCurve(old,'  '),null);
  assert.deepEqual(N.retypeCurve(null,'0:0 1:1'),[{u:0,v:0},{u:1,v:1}]);
  near(x(one({curve:[{u:0,v:0},{u:.5,v:.5,ease:e},{u:1,v:1}]}),.625),5+5*.129,.02);
});
