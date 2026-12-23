import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {cinematicData,normalize,sample,focalToFov,fovToFocal,addKey,removeKey,setShot,removeShot,addCamera,
  removeCamera,frame,bake,audioTime,empty,ease} from '../app/src/main/assets/js/cinematic.mjs';
import {lodDivisor,createAnimationLod} from '../app/src/main/assets/js/animation-lod.mjs';
import {robloxAnimationReport,R15_JOINTS} from '../app/src/main/assets/js/roblox-animation.mjs';
import {runCinematicTool} from '../app/src/main/assets/js/cinematic-tools.mjs';

// Tolerances fixed before implementation: analytic camera math 1e-9, matrices 1e-6.
const near=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<=tol,a+' != '+b);
const nearAll=(a,b,tol)=>a.forEach((v,i)=>near(v,b[i],tol));
const key=(time,x,extra={})=>({time,position:[x,1,5],target:[x,1,0],focal:35,focus:null,ease:'linear',...extra});
const seq=(extra={})=>({version:1,duration:4,fps:24,path:'linear',audio:null,
  cameras:[{id:'a',keys:[key(0,0),key(2,4,{focal:70,focus:3})]},{id:'b',keys:[key(0,10)]}],
  shots:[{camera:'a',start:0},{camera:'b',start:2}],...extra});

test('focal length and vertical field of view use a 24 mm sensor',()=>{
  near(focalToFov(12),90);
  near(focalToFov(50),2*Math.atan(12/50)*180/Math.PI);
  near(fovToFocal(focalToFov(85)),85);
});

test('keys interpolate, easing shapes time and hold steps',()=>{
  let s=sample(seq(),1);
  nearAll(s.position,[2,1,5]);
  near(s.focal,52.5);
  near(s.focus,(5+3)/2); // blank focus means the target distance, here 5
  for(const [name,value] of [['linear',.25],['in',.0625],['out',.4375],['inout',.15625],['hold',0]]) near(ease(name,.25),value);
  const held=seq();held.cameras[0].keys[0].ease='hold';
  near(sample(held,1.999).position[0],0);
});

test('shots cut hard at their start and clamp outside the sequence',()=>{
  assert.equal(sample(seq(),1.999999).camera,'a');
  assert.equal(sample(seq(),2).camera,'b');
  near(sample(seq(),2).position[0],10);
  near(sample(seq(),-3).position[0],0);
  assert.equal(sample(seq(),99).camera,'b');
});

test('smooth paths pass through keys without a corner',()=>{
  const s=seq({path:'smooth',shots:[{camera:'a',start:0}],
    cameras:[{id:'a',keys:[key(0,0),key(1,1),key(2,4),key(3,9)]}]});
  near(sample(s,1).position[0],1);near(sample(s,2).position[0],4);
  const h=1e-5,left=(sample(s,1).position[0]-sample(s,1-h).position[0])/h,right=(sample(s,1+h).position[0]-sample(s,1).position[0])/h;
  near(left,right,1e-3);
  near(sample({...s,path:'linear'},1.5).position[0],2.5);
});

test('invalid sequences are rejected and never partly applied',()=>{
  for(const [change,pattern] of [
    [{version:2},/version/],[{duration:0},/duration/],[{duration:601},/duration/],[{fps:25},/frame rate/],[{path:'x'},/path/],
    [{cameras:[{id:'a',keys:[]}]},/key/],[{cameras:[{id:'a',keys:[key(0,0)]},{id:'a',keys:[key(0,0)]}]},/unique/],
    [{cameras:[{id:'a',keys:[key(0,0),key(0,1)]}]},/time/],
    [{cameras:[{id:'a',keys:[key(0,0,{position:[0,1,NaN]})]}]},/position/],
    [{cameras:[{id:'a',keys:[key(0,0,{target:[0,1,5]})]}]},/target/],
    [{cameras:[{id:'a',keys:[key(0,0,{focal:2})]}]},/focal/],
    [{cameras:[{id:'a',keys:[key(0,0,{focus:0})]}]},/focus/],
    [{cameras:[{id:'a',keys:[key(0,0,{ease:'bounce'})]}]},/easing/],
    [{shots:[{camera:'z',start:0}]},/camera/],[{shots:[{camera:'a',start:1}]},/first shot/],
    [{shots:[{camera:'a',start:0},{camera:'b',start:0}]},/shot start/],
    [{shots:[{camera:'a',start:0},{camera:'b',start:4}]},/shot start/],
    [{audio:{offset:-1,duration:2,name:'x'}},/audio/]
  ]) assert.throws(()=>normalize(seq(change)),pattern,JSON.stringify(change));
  assert.deepEqual(cinematicData(null),{});
  assert.deepEqual(cinematicData(seq()).cinematic,normalize(seq()));
});

test('editing returns new validated sequences',()=>{
  let s=empty();
  assert.equal(s.cameras.length,0);
  s=addCamera(s,key(0,0));
  assert.deepEqual(s.shots,[{camera:'cam1',start:0}]);
  s=addCamera(s,key(0,3));
  assert.equal(s.cameras[1].id,'cam2');
  const before=JSON.stringify(s);
  const cut=setShot(s,1.02,'cam2');
  near(cut.shots[1].start,1.0); // snapped to the 24 fps grid
  assert.equal(JSON.stringify(s),before);
  assert.equal(setShot(cut,1,'cam1').shots.length,2);
  assert.equal(removeShot(cut,1).shots.length,1);
  assert.throws(()=>removeShot(cut,0),/first shot/);
  const keyed=addKey(cut,'cam1',key(2,8));
  assert.equal(keyed.cameras[0].keys.length,2);
  assert.equal(addKey(keyed,'cam1',key(2,9)).cameras[0].keys.length,2);
  assert.equal(removeKey(keyed,'cam1',2).cameras[0].keys.length,1);
  assert.throws(()=>removeKey(cut,'cam1',0),/key/);
  const gone=removeCamera(cut,'cam1');
  assert.deepEqual(gone.cameras.map(c=>c.id),['cam2']);
  assert.deepEqual(gone.shots,[{camera:'cam2',start:0}]);
  assert.deepEqual(removeCamera(gone,'cam2').shots,[]);
});

test('framing fits a sphere into the narrower field of view',()=>{
  for(const aspect of [.5,1,2]){
    const {position,target}=frame([1,2,3],2,50,aspect,[0,0,1]);
    const camera=new T.PerspectiveCamera(focalToFov(50),aspect,.01,1000);
    camera.position.fromArray(position);camera.lookAt(...target);camera.updateMatrixWorld();
    const d=camera.position.distanceTo(new T.Vector3(...target));
    const v=camera.fov*Math.PI/360,h=Math.atan(Math.tan(v)*aspect);
    near(Math.asin(2/d),Math.min(v,h),1e-9);
  }
});

test('audio offset maps the sequence clock to audio time',()=>{
  const s=seq({audio:{name:'line.wav',offset:1,duration:2}});
  assert.equal(audioTime(s,.5),null);
  near(audioTime(s,1.5),.5);
  assert.equal(audioTime(s,3),null);
  assert.equal(audioTime(seq(),1),null);
});

test('baking samples every frame, reports progress and cancels',async()=>{
  const out=await bake(seq(),{chunk:10});
  assert.equal(out.frames.length,4*24+1);
  near(out.frames[24].position[0],2);
  assert.equal(out.frames[48].camera,'b');
  const controller=new AbortController();let calls=0;
  await assert.rejects(bake(seq(),{chunk:10,signal:controller.signal,onProgress:()=>{if(++calls===2) controller.abort();}}),/cancel/i);
  assert.equal(calls,2);
});

test('animation LOD lowers the update rate for small and off-screen content only',()=>{
  assert.deepEqual([.5,.25,.2,.1,.05,.01,0].map(lodDivisor),[1,1,2,2,4,8,8]);
  const root=new T.Group(),mesh=new T.Mesh(new T.BoxGeometry(1,2,1),new T.MeshBasicMaterial());
  root.add(mesh);
  const camera=new T.PerspectiveCamera(40,1,.1,1000);
  const view={modelRoot:root,camera};
  const count=distance=>{
    camera.position.set(0,0,distance);camera.lookAt(0,0,0);camera.updateMatrixWorld();
    const lod=createAnimationLod();
    return Array.from({length:16},()=>lod.due(view)).filter(Boolean).length;
  };
  assert.equal(count(5),16);
  assert.equal(count(200),2);
  camera.position.set(0,0,5);camera.lookAt(0,0,10);camera.updateMatrixWorld();
  const lod=createAnimationLod();
  assert.equal(Array.from({length:16},()=>lod.due(view)).filter(Boolean).length,2); // behind the camera still updates
});

function rig(names){
  const root=new T.Group();let parent=root;
  for(const name of names){const bone=new T.Bone();bone.name=name;parent.add(bone);parent=bone;}
  return root;
}
const track=(root,name,prop,times,values)=>new (prop==='quaternion'?T.QuaternionKeyframeTrack:T.VectorKeyframeTrack)(
  root.getObjectByName(name).uuid+'.'+prop,times,values);
const still=[0,0,0,1,0,0,0,1];

test('Roblox preflight accepts an in-place 30 fps R15 clip',()=>{
  const root=rig(R15_JOINTS);
  const clip=new T.AnimationClip('Wave',-1,[track(root,'Head','quaternion',[0,1/30],still)]);
  const report=robloxAnimationReport(root,[clip],{kind:'avatar'});
  assert.deepEqual(report.errors,[]);
  assert.match(report.warnings.join('\n'),/Studio import is unverified/);
});

test('Roblox preflight names what will be lost or refused',()=>{
  const root=rig(['Root','Arm']);
  const a=new T.AnimationClip('A',-1,[
    track(root,'Root','position',[0,.05],[0,0,0,1,0,0]),
    track(root,'Arm','scale',[0,.05],[1,1,1,2,2,2]),
    new T.NumberKeyframeTrack(root.uuid+'.morphTargetInfluences',[0,.05],[0,1])
  ]);
  const b=a.clone();b.name='B';
  assert.match(robloxAnimationReport(root,[a,b]).errors.join('\n'),/one animation/);
  const model=robloxAnimationReport(root,[a,b],{clip:'A'});
  assert.deepEqual(model.errors,[]);
  const text=model.warnings.join('\n');
  for(const pattern of [/30 fps/,/scale/i,/Morph/,/Root moves/]) assert.match(text,pattern);
  const avatar=robloxAnimationReport(root,[a],{kind:'avatar'}).errors.join('\n');
  assert.match(avatar,/Root moves/);assert.match(avatar,/LowerTorso/);
  assert.match(robloxAnimationReport(rig(['Root','Root']),[new T.AnimationClip('C',-1,[])]).errors.join('\n'),/unique/);
  assert.match(robloxAnimationReport(root,[]).errors.join('\n'),/No animation/);
  assert.match(robloxAnimationReport(root,[a],{clip:'Z'}).errors.join('\n'),/Select an available/);
});

test('MCP cinematic commands validate, respect revocation and bake',async()=>{
  let saved=0;
  const view={modelRoot:new T.Group(),cinematic:null,hasEdits:false};
  const run=(name,args,granted=()=>{})=>runCinematicTool(view,name,args,granted,()=>saved++);
  await assert.rejects(run('sculta_cinematic_set',{sequence:'{'}),/JSON/);
  await assert.rejects(run('sculta_cinematic_set',{sequence:JSON.stringify(seq({fps:1}))}),/frame rate/);
  await assert.rejects(run('sculta_cinematic_set',{sequence:JSON.stringify(seq())},()=>{throw Error('Access changed.');}),/Access/);
  assert.equal(view.cinematic,null);assert.equal(saved,0);
  await run('sculta_cinematic_set',{sequence:JSON.stringify(seq())});
  assert.equal(view.cinematic.shots.length,2);assert.equal(view.hasEdits,true);assert.equal(saved,1);
  assert.equal((await run('sculta_cinematic_inspect',{time:2})).sample.camera,'b');
  assert.equal((await run('sculta_cinematic_bake',{})).frames.length,97);
  await run('sculta_cinematic_set',{sequence:'null'});
  assert.equal(view.cinematic,null);
  await assert.rejects(run('sculta_cinematic_bake',{}),/No camera sequence/);
});
