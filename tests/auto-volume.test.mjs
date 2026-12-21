import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {addAutoVolumes,driveVolume,autoVolumeName,autoVolumeNames,setVolume,corrective,jointZone,validAutoVolume,AUTO_VOLUME_CHAINS} from '../app/src/main/assets/js/limb.mjs';
import {bendShapeName,BEND_FLEXION,angleWeight} from '../app/src/main/assets/js/joint-bends.mjs';
import {Float32BufferAttribute,Quaternion,Vector3,Group,AnimationClip,QuaternionKeyframeTrack} from '../app/src/main/assets/vendor/three/build/three.module.js';

// Phase 3 bend shapes: 4 joints x 8 directions x 3 angles. The count-based
// strain test that used to live here (1,055 -> 662 warnings over 336 poses
// for the radial shapes) flagged the outer elbow skin stretching over the
// joint, which is what keeps its volume; tests/joint-bends.test.mjs replaces
// it with geometric defect checks. History: docs/gap3.md.
function body(bodyType){
  const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType,facialDetails:false,hair:{strands:2}}))));
  const mesh=root.getObjectByName('Body');
  const state={bones:new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b])),rig:{bones:mesh.userData.scultaOriginalRig}};
  return {mesh,state};
}
const JOINTS=['elbow.L','elbow.R','knee.L','knee.R'];
const allNames=()=>JOINTS.flatMap(id=>[0,1,2,3,4,5,6,7].flatMap(k=>[60,105,150].map(a=>bendShapeName(id,k,a))));
const turn=(axis,deg)=>new Quaternion().setFromAxisAngle(new Vector3(...axis),deg*Math.PI/180);

test('bend shapes are named per joint, direction and angle, and rest when straight',()=>{
  const {mesh,state}=body('average'),rest=Float32Array.from(mesh.geometry.attributes.position.array);
  addAutoVolumes(mesh,state);
  assert.deepEqual(Object.keys(mesh.morphTargetDictionary),allNames());
  assert.ok(mesh.userData.scultaVolumes.every(c=>validAutoVolume(c,mesh)));
  driveVolume(mesh,state);
  assert.ok(mesh.morphTargetInfluences.every(w=>w===0),'no corrective at the rest pose');
  assert.deepEqual(mesh.geometry.attributes.position.array,rest,'baking leaves the rest mesh alone');
  const bones=[...state.bones.values()];
  assert.ok(bones.every(b=>{const r=state.rig.bones.find(x=>x.id===b.userData.scultaBoneId);return !r||b.quaternion.equals(new Quaternion().fromArray(r.restTransform.quaternion));}),
    'the skeleton is back in its pose after baking');
});

test('anatomical flexion drives the flexion shapes; other directions use their two nearest sectors',()=>{
  const {mesh,state}=body('average');
  addAutoVolumes(mesh,state);
  const elbow=state.bones.get('elbow.L'),home=elbow.quaternion.clone(),w=name=>mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]];
  const bend=(axis,deg)=>{elbow.quaternion.copy(home).multiply(turn(axis,deg));driveVolume(mesh,state);};
  bend(BEND_FLEXION['elbow.L'],60);
  assert.ok(Math.abs(w(bendShapeName('elbow.L',0,60))-angleWeight([60,105,150],0,60))<1e-6);
  assert.ok(Math.abs(w(bendShapeName('elbow.L',0,105))-angleWeight([60,105,150],1,60))<1e-6);
  const active=Object.keys(mesh.morphTargetDictionary).filter(n=>w(n)>0);
  assert.ok(active.every(n=>n.startsWith('Joint_bend_elbow.L_0_')),`only flexion shapes: ${active}`);
  bend(BEND_FLEXION['elbow.L'],150);
  assert.ok(w(bendShapeName('elbow.L',0,150))>.9,'deep flexion uses the 150 degree shape');
  // Halfway between sectors 0 and 1 both contribute, decomposed on their axes.
  const f=new Vector3(...BEND_FLEXION['elbow.L']),e2=new Vector3(1,0,0).cross(f),mid=f.clone().add(e2.clone().multiplyScalar(Math.tan(Math.PI/8))).normalize();
  bend(mid.toArray(),105);
  const a=w(bendShapeName('elbow.L',0,105)),b=w(bendShapeName('elbow.L',1,105));
  assert.ok(Math.abs(a-b)<1e-6&&a>.45,`${a} ${b}`);
  assert.ok(Object.keys(mesh.morphTargetDictionary).filter(n=>!n.includes('elbow.L')).every(n=>w(n)===0),'each joint drives only its own shapes');
  // Twisting the forearm alone is not a bend.
  bend([1,0,0],70);
  assert.ok(mesh.morphTargetInfluences.every(x=>Math.abs(x)<1e-9),'twist adds no corrective');
});

test('bend shapes append after existing shapes and keep their weights',()=>{
  const {mesh,state}=body('average'),g=mesh.geometry,n=g.attributes.position.count;
  const smile=new Float32BufferAttribute(new Float32Array(n*3),3);smile.name='Smile';
  g.morphTargetsRelative=true;g.morphAttributes.position=[smile];mesh.updateMorphTargets();mesh.morphTargetInfluences[0]=.4;
  addAutoVolumes(mesh,state);
  assert.equal(mesh.morphTargetDictionary.Smile,0);
  assert.equal(mesh.morphTargetInfluences[0],.4);
  assert.equal(mesh.morphTargetInfluences.length,1+4*24);
  assert.throws(()=>addAutoVolumes(mesh,state),/already/i);
  assert.throws(()=>setVolume(mesh,state,null,0),/automatic/i);
});

test('projects saved with radial correctives keep driving them',()=>{
  const {mesh,state}=body('average'),g=mesh.geometry;
  const chain=AUTO_VOLUME_CHAINS[0],zone=jointZone(mesh,chain.map(id=>state.bones.get(id)));
  const delta=corrective(g,{...zone,radius:zone.radius*1.25});delta.name=autoVolumeName('elbow.L');
  g.morphTargetsRelative=true;g.morphAttributes.position=[delta];mesh.updateMorphTargets();
  const end=state.rig.bones.find(b=>b.id==='hand.L');
  mesh.userData.scultaVolumes=[{id:'elbow.L',amount:1,axis:new Vector3().fromArray(end.restTransform.position).normalize().toArray(),spread:1.25}];
  assert.deepEqual(autoVolumeNames(mesh.userData.scultaVolumes[0]),[autoVolumeName('elbow.L')]);
  assert.ok(validAutoVolume(mesh.userData.scultaVolumes[0],mesh));
  const elbow=state.bones.get('elbow.L');
  elbow.quaternion.multiply(turn([0,0,1],45));driveVolume(mesh,state);
  assert.ok(Math.abs(mesh.morphTargetInfluences[0]-.5)<1e-6,'legacy radial weight: half at 45 degrees');
});

test('exported clips carry bend weights from imported motion and editable bone keys',async()=>{
  const {clips}=await import('../app/src/main/assets/js/morph.mjs');
  const {mesh,state}=body('average');
  addAutoVolumes(mesh,state);
  const elbow=state.bones.get('elbow.L'),flex=bendShapeName('elbow.L',0,60),n=mesh.morphTargetInfluences.length;
  const bent=elbow.quaternion.clone().multiply(turn(BEND_FLEXION['elbow.L'],60)).toArray();
  const wave=new AnimationClip('wave',1,[new QuaternionKeyframeTrack(elbow.name+'.quaternion',[0,1],[...elbow.quaternion.toArray(),...bent])]);
  const root=new Group();root.add(mesh);
  const view={modelRoot:root,riggedMeshes:new Map([[mesh,{...state,tracks:new Map()}]]),animationTracks:new Map(),importedClips:[wave]};
  const out=clips(view).find(c=>c.name==='wave');
  const track=out.tracks.find(t=>t.name===`${mesh.uuid}.morphTargetInfluences[${flex}]`);
  assert.ok(track,'imported clip gains a per-shape corrective track');
  assert.ok(!out.tracks.some(t=>t.name===mesh.uuid+'.morphTargetInfluences'),'and no whole-array track that would reset facial shapes');
  assert.ok(track.times.length>=30,'bend weights are sampled densely, not only at keys');
  assert.equal(track.values[0],0,'straight at the start');
  assert.ok(Math.abs(track.values.at(-1)-angleWeight([60,105,150],0,60))<1e-5,'flexion shape at 60 degrees');
  assert.ok(!out.tracks.some(t=>t.name.includes('Joint_bend_knee.L')),'unmoved joints add nothing');
  const rest=state.rig.bones.find(b=>b.id==='elbow.L').restTransform;
  const editable={objectId:'elbow.L',keyframes:[{time:0,transform:structuredClone(rest)},{time:1,transform:{...structuredClone(rest),quaternion:bent}}]};
  const view2={...view,importedClips:[],riggedMeshes:new Map([[mesh,{...state,tracks:new Map([['elbow.L',editable]])}]])};
  const t2=clips(view2).flatMap(c=>c.tracks).find(t=>t.name===mesh.uuid+'.morphTargetInfluences');
  const slot=mesh.morphTargetDictionary[flex];
  assert.ok(t2&&Math.abs(t2.values[(t2.times.length-1)*n+slot]-angleWeight([60,105,150],0,60))<1e-5,'editable bend drives the exported corrective');
});

test('the headless FBX path adds bend shapes and bakes their weights from the clip',async()=>{
  const {exportCharacterBinaryFbx}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
  const character=animateCharacter(rigCharacter(createCharacter({bodyType:'average',facialDetails:false,hair:{strands:2}})));
  const plain=buildCharacterExport(character);
  assert.equal(plain.root.getObjectByName('Body').morphTargetInfluences,undefined,'the editor path stays without shapes');
  const {root,clips}=buildCharacterExport(character,{correctives:true}),mesh=root.getObjectByName('Body');
  assert.deepEqual(Object.keys(mesh.morphTargetDictionary),allNames());
  // The stock wave swings the left forearm 0.5 radian each way about local z:
  // sectors 6 and 2 for the left elbow, at 28.6 / 60 of the 60 degree shape.
  const peak=name=>Math.max(0,...(clips[0].tracks.find(t=>t.name===`${mesh.uuid}.morphTargetInfluences[${name}]`)?.values??[]));
  for(const k of [2,6])assert.ok(Math.abs(peak(bendShapeName('elbow.L',k,60))-.5/(Math.PI/3))<1e-3,`wave drives elbow sector ${k}`);
  assert.ok(!clips[0].tracks.some(t=>t.name.includes('Joint_bend_knee.L')),'still knees add nothing');
  const bytes=new TextDecoder('latin1').decode(exportCharacterBinaryFbx(character));
  assert.ok(bytes.includes(bendShapeName('elbow.L',6,60)),'FBX carries the bend channel');
});
