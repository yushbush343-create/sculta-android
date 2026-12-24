import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {FBXLoader} from '../app/src/main/assets/vendor/three/examples/jsm/loaders/FBXLoader.js';
import {binaryFbx} from '../app/src/main/assets/js/binary-fbx.mjs';
import {robloxAnimationReport,R15_JOINTS} from '../app/src/main/assets/js/roblox-animation.mjs';
import {runCinematicTool} from '../app/src/main/assets/js/cinematic-tools.mjs';
import {executeScultaTool,SCULTA_TOOLS} from '../app/src/main/assets/js/mcp-tools.mjs';

// acos of a dot near 1 turns Float32 rounding into 0.03 degrees, so measure the chord.
const degrees=(a,b)=>{a.normalize();b.normalize();if(a.dot(b)<0)b.set(-b.x,-b.y,-b.z,-b.w);
  return 4*Math.asin(Math.min(1,Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z,a.w-b.w)/2))*180/Math.PI;};
function rig(){
  const root=new T.Group(),bones={};
  const parent={HumanoidRootPart:'Root',LowerTorso:'HumanoidRootPart',UpperTorso:'LowerTorso',Head:'UpperTorso'};
  for(const side of ['Left','Right']) Object.assign(parent,{[side+'UpperArm']:'UpperTorso',[side+'LowerArm']:side+'UpperArm',[side+'Hand']:side+'LowerArm',
    [side+'UpperLeg']:'LowerTorso',[side+'LowerLeg']:side+'UpperLeg',[side+'Foot']:side+'LowerLeg'});
  for(const name of R15_JOINTS){const bone=new T.Bone();bone.name=name;bone.position.y=name==='Root'?0:.2;bones[name]=bone;(bones[parent[name]]??root).add(bone);}
  return {root,bones};
}
const times=seconds=>Array.from({length:Math.round(seconds*30)+1},(_,i)=>i/30);
const spin=(bone,seconds=1)=>new T.QuaternionKeyframeTrack(bone.uuid+'.quaternion',times(seconds),
  times(seconds).flatMap(t=>new T.Quaternion().setFromEuler(new T.Euler(Math.sin(t*3),t/2,0)).toArray()));
const slide=(bone,metres,seconds=1)=>new T.VectorKeyframeTrack(bone.uuid+'.position',[0,seconds],[0,.2,0,metres,.2,0]);
const report=(root,tracks,kind='avatar')=>robloxAnimationReport(root,[new T.AnimationClip('C',-1,tracks)],{kind});
const text=r=>r.warnings.join('\n');

test('an R15 clip read back from binary FBX keeps names, one take and the motion',()=>{
  const {root,bones}=rig(),clip=new T.AnimationClip('Wave',-1,[spin(bones.LeftUpperArm),spin(bones.Head),slide(bones.LowerTorso,.1)]);
  const bytes=binaryFbx(root,[clip,new T.AnimationClip('Other',-1,[spin(bones.Head)])],{selected:'Wave'});
  const loaded=new FBXLoader().parse(bytes.slice().buffer,'');
  assert.equal(loaded.animations.length,1);
  const byName=name=>loaded.getObjectByName(name);
  for(const name of R15_JOINTS) assert.ok(byName(name),name);
  const mixer=new T.AnimationMixer(loaded),action=mixer.clipAction(loaded.animations[0]);
  action.setLoop(T.LoopOnce);action.clampWhenFinished=true;action.play();
  const scale=bones.LeftHand.position.y/byName('LeftHand').position.y;
  const source=clip.tracks.map(t=>t.createInterpolant());
  for(const t of times(1)){
    mixer.setTime(t);
    for(const [i,name] of ['LeftUpperArm','Head'].entries())
      assert.ok(degrees(byName(name).quaternion.clone(),new T.Quaternion().fromArray(source[i].evaluate(Math.fround(t))))<=.01,name+' '+t);
    assert.ok(byName('LowerTorso').position.clone().multiplyScalar(scale).distanceTo(new T.Vector3().fromArray(source[2].evaluate(Math.fround(t))))<=1e-4);
    assert.ok(byName('Root').position.length()<=1e-4);
  }
});

test('avatar preflight states the published Marketplace animation pack limits',()=>{
  const {root,bones}=rig();
  assert.doesNotMatch(text(report(root,[spin(bones.Head,10),slide(bones.LowerTorso,.4,10)])),/Marketplace/);
  assert.match(text(report(root,[spin(bones.Head,10.1)])),/10 s/);
  assert.match(text(report(root,[slide(bones.LowerTorso,.43)])),/1\.5 studs.*LowerTorso/);
  assert.match(text(report(root,[slide(bones.LeftHand,.1)])),/only LowerTorso.*LeftHand/);
  assert.doesNotMatch(text(report(root,[spin(bones.Head,11),slide(bones.LeftHand,1)],'model')),/Marketplace/);
  assert.deepEqual(report(root,[spin(bones.Head,11)]).errors,[]);
});

test('preflight warns when a clip is too long for the binary FBX export',()=>{
  const {root,bones}=rig();
  const long=R15_JOINTS.map(name=>spin(bones[name],1000));
  assert.match(text(report(root,long,'model')),/500,000/);
  assert.throws(()=>binaryFbx(root,[new T.AnimationClip('C',-1,long)]),/Shorten/);
  assert.doesNotMatch(text(report(root,[spin(bones.Head,30)],'model')),/500,000/);
});

test('the MCP preflight is read-only and reports on the clip it names',async()=>{
  const {root,bones}=rig(),clips=['A','B'].map(n=>new T.AnimationClip(n,-1,[spin(bones.Head)]));
  const schema=SCULTA_TOOLS.find(t=>t.name==='sculta_roblox_animation_preflight');
  assert.equal(schema.annotations.readOnlyHint,true);
  assert.equal(schema.inputSchema.additionalProperties,false);
  const view={modelRoot:root};
  const run=args=>runCinematicTool(view,schema.name,args,undefined,undefined,clips);
  assert.match((await run({})).errors.join(),/one animation/);
  assert.deepEqual((await run({clip:'B',kind:'avatar'})).errors,[]);
});

test('MCP export can pick the one clip Studio takes per file',async()=>{
  const schema=SCULTA_TOOLS.find(t=>t.name==='sculta_export').inputSchema;
  assert.equal(schema.properties.clip.maxLength,128);
  assert.deepEqual(schema.required,['format']);
  const calls=[];
  const context={export:async(...args)=>{calls.push(args);return new Uint8Array(1);}};
  await executeScultaTool('sculta_export',{format:'fbx',clip:'Walk'},context);
  assert.deepEqual(calls,[['fbx','Walk']]);
  await assert.rejects(executeScultaTool('sculta_export',{format:'glb',clip:'Walk'},context),/FBX/);
});
