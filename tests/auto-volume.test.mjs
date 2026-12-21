import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {prepareSkinnedPoseInspection} from '../app/src/main/assets/js/skinned-pose-diagnostic.mjs';
import {addAutoVolumes,driveVolume,autoVolumeName,setVolume} from '../app/src/main/assets/js/limb.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import {Float32BufferAttribute} from '../app/src/main/assets/vendor/three/build/three.module.js';

const keys=['collapsedFaces','compressedFaces','compressedEdges','stretchedEdges'];
function body(bodyType){
  const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType,facialDetails:false,hair:{strands:2}}))));
  const mesh=root.getObjectByName('Body');
  const state={bones:new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b])),rig:{bones:mesh.userData.scultaOriginalRig}};
  return {mesh,state};
}

// Two bend directions per joint (about local z, which the stock wave and
// local-z posing use, and anatomical flexion: forearm toward the front, shin
// toward the back), six presets, both sides, 30-135 degrees.
const FLEX={'elbow.L':[0,-1,0],'elbow.R':[0,1,0],'knee.L':[1,0,0],'knee.R':[1,0,0]};
test('automatic correctives reduce bend strain in every direction without a worse category',async()=>{
  const {Quaternion,Vector3}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
  let before=0,after=0;
  for(const bodyType of Object.keys(BODY_TYPES)){
    const plain=body(bodyType),fixed=body(bodyType);
    assert.equal(addAutoVolumes(fixed.mesh,fixed.state),true);
    const a=prepareSkinnedPoseInspection(plain.mesh),b=prepareSkinnedPoseInspection(fixed.mesh);
    for(const joint of ['elbow.L','knee.L','elbow.R','knee.R'])for(const axis of [[0,0,1],FLEX[joint]])for(const deg of [30,60,90,100,110,120,135]){
      const turn=new Quaternion().setFromAxisAngle(new Vector3(...axis),deg*Math.PI/180);
      const rest=[plain,fixed].map(s=>s.state.bones.get(joint).quaternion.clone());
      for(const s of [plain,fixed])s.state.bones.get(joint).quaternion.multiply(turn);
      driveVolume(fixed.mesh,fixed.state);
      const r0=a(true),r1=b(true);
      for(const k of keys)assert.ok(r1[k]<=r0[k],`${bodyType} ${joint} ${axis} ${deg}: ${k} ${r0[k]} -> ${r1[k]}`);
      before+=keys.reduce((s,k)=>s+r0[k],0);after+=keys.reduce((s,k)=>s+r1[k],0);
      if(deg===120&&bodyType!=='child')assert.ok(r1.compressedFaces<=2,`${bodyType} ${joint} ${axis} ${deg}: ${r1.compressedFaces}`);
      [plain,fixed].forEach((s,i)=>s.state.bones.get(joint).quaternion.copy(rest[i]));
    }
  }
  // 1,055 -> 662 over 336 poses; past 120 degrees the corrective eases out.
  assert.ok(after<before*.66,`warnings ${before} -> ${after}`);
});

test('correctives are named, rest when straight, and ease out before the crease skin meets',async()=>{
  const {Quaternion,Vector3}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
  const {mesh,state}=body('average'),rest=Float32Array.from(mesh.geometry.attributes.position.array);
  addAutoVolumes(mesh,state);
  assert.deepEqual(Object.keys(mesh.morphTargetDictionary),['elbow.L','elbow.R','knee.L','knee.R'].map(autoVolumeName));
  driveVolume(mesh,state);
  assert.ok(mesh.morphTargetInfluences.every(w=>w===0),'no corrective at the rest pose');
  assert.deepEqual(mesh.geometry.attributes.position.array,rest);
  const elbow=state.bones.get('elbow.L'),home=elbow.quaternion.clone(),w=id=>mesh.morphTargetInfluences[mesh.morphTargetDictionary[autoVolumeName(id)]];
  const bend=(axis,deg)=>{elbow.quaternion.copy(home).multiply(new Quaternion().setFromAxisAngle(new Vector3(...axis),deg*Math.PI/180));driveVolume(mesh,state);return w('elbow.L');};
  for(const axis of [[0,0,1],FLEX['elbow.L']]){
    assert.ok(Math.abs(bend(axis,45)-.5)<1e-6,'half weight at 45 degrees');
    assert.ok(Math.abs(bend(axis,120)-1)<1e-6,'full weight through 120 degrees, in any bend direction');
    // Largest intersection-free weights measured in Blender: 0.5 at 125, 0.25 at 130, 0 at 135 degrees.
    assert.ok(bend(axis,125)<=.5&&bend(axis,130)<=.25&&bend(axis,135)===0&&bend(axis,150)===0,'eased out by 135 degrees');
  }
  assert.equal(w('knee.L'),0,'each joint drives only its own shape');
});

test('correctives append after existing shapes and keep their weights',()=>{
  const {mesh,state}=body('average'),g=mesh.geometry,n=g.attributes.position.count;
  const smile=new Float32BufferAttribute(new Float32Array(n*3),3);smile.name='Smile';
  g.morphTargetsRelative=true;g.morphAttributes.position=[smile];mesh.updateMorphTargets();mesh.morphTargetInfluences[0]=.4;
  addAutoVolumes(mesh,state);
  assert.equal(mesh.morphTargetDictionary.Smile,0);
  assert.equal(mesh.morphTargetInfluences[0],.4);
  assert.equal(mesh.morphTargetInfluences.length,5);
  assert.throws(()=>addAutoVolumes(mesh,state),/already/i);
  assert.throws(()=>setVolume(mesh,state,null,0),/automatic/i);
});

test('exported clips carry corrective weights from imported motion and editable bone keys',async()=>{
  const {clips}=await import('../app/src/main/assets/js/morph.mjs');
  const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
  const {mesh,state}=body('average');
  addAutoVolumes(mesh,state);
  const elbow=state.bones.get('elbow.L'),slot=mesh.morphTargetDictionary[autoVolumeName('elbow.L')],n=mesh.morphTargetInfluences.length;
  const bent=elbow.quaternion.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(...FLEX['elbow.L']),Math.PI/2)).toArray();
  const wave=new T.AnimationClip('wave',1,[new T.QuaternionKeyframeTrack(elbow.name+'.quaternion',[0,1],[...elbow.quaternion.toArray(),...bent])]);
  const root=new T.Group();root.add(mesh);
  const view={modelRoot:root,riggedMeshes:new Map([[mesh,{...state,tracks:new Map()}]]),animationTracks:new Map(),importedClips:[wave]};
  const out=clips(view).find(c=>c.name==='wave'),track=out.tracks.find(t=>t.name===mesh.uuid+'.morphTargetInfluences');
  const track2=out.tracks.find(t=>t.name===`${mesh.uuid}.morphTargetInfluences[${autoVolumeName('elbow.L')}]`);
  assert.ok(track2,'imported clip gains a per-shape corrective track');
  assert.ok(!track,'and no whole-array track that would reset facial shapes');
  assert.equal(track2.values[0],0,'straight at the start');
  assert.ok(Math.abs(track2.values.at(-1)-1)<1e-5,'full corrective at 90 degrees');
  assert.ok(!out.tracks.some(t=>t.name.includes(autoVolumeName('knee.L'))),'unmoved joints add nothing');
  // Editable keys on the same joint feed the timeline track.
  const rest=state.rig.bones.find(b=>b.id==='elbow.L').restTransform;
  const editable={objectId:'elbow.L',keyframes:[{time:0,transform:structuredClone(rest)},{time:1,transform:{...structuredClone(rest),quaternion:bent}}]};
  const view2={...view,importedClips:[],riggedMeshes:new Map([[mesh,{...state,tracks:new Map([['elbow.L',editable]])}]])};
  const t2=clips(view2).flatMap(c=>c.tracks).find(t=>t.name===mesh.uuid+'.morphTargetInfluences');
  assert.ok(t2&&Math.abs(t2.values[(t2.times.length-1)*n+slot]-1)<1e-5,'editable bend drives the exported corrective');
});

test('the headless FBX path adds correctives and bakes their weights from the clip',async()=>{
  const {exportCharacterBinaryFbx}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
  const character=animateCharacter(rigCharacter(createCharacter({bodyType:'average',facialDetails:false,hair:{strands:2}})));
  const plain=buildCharacterExport(character);
  assert.equal(plain.root.getObjectByName('Body').morphTargetInfluences,undefined,'the editor path stays without shapes');
  const {root,clips}=buildCharacterExport(character,{correctives:true}),mesh=root.getObjectByName('Body');
  assert.deepEqual(Object.keys(mesh.morphTargetDictionary),['elbow.L','elbow.R','knee.L','knee.R'].map(autoVolumeName));
  const elbow=clips[0].tracks.find(t=>t.name===`${mesh.uuid}.morphTargetInfluences[${autoVolumeName('elbow.L')}]`);
  // The stock wave swings the left forearm by 0.5 radian: 28.6 / 90 of full weight.
  assert.ok(elbow&&Math.abs(Math.max(...elbow.values)-.5/(Math.PI/2))<1e-3,'wave drives the elbow corrective');
  assert.ok(!clips[0].tracks.some(t=>t.name.includes(autoVolumeName('knee.L'))),'still knees add nothing');
  const bytes=new TextDecoder('latin1').decode(exportCharacterBinaryFbx(character));
  assert.ok(bytes.includes('Joint_volume_elbow.L'),'FBX carries the corrective channel');
});
