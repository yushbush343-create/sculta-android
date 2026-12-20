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

// Without correctives, 72 poses (six presets, left elbow and knee at 30-120
// degrees) gave 152 strain warnings and 6-17 compressed faces at 120 degrees.
test('automatic elbow and knee correctives reduce bend strain without a worse category',()=>{
  let before=0,after=0;
  for(const bodyType of Object.keys(BODY_TYPES)){
    const plain=body(bodyType),fixed=body(bodyType);
    assert.equal(addAutoVolumes(fixed.mesh,fixed.state),true);
    const a=prepareSkinnedPoseInspection(plain.mesh),b=prepareSkinnedPoseInspection(fixed.mesh);
    for(const joint of ['elbow.L','knee.L','elbow.R','knee.R'])for(const deg of [30,60,90,100,110,120]){
      for(const s of [plain,fixed])s.state.bones.get(joint).rotation.z+=deg*Math.PI/180;
      driveVolume(fixed.mesh,fixed.state);
      const r0=a(true),r1=b(true);
      for(const k of keys)assert.ok(r1[k]<=r0[k],`${bodyType} ${joint} ${deg}: ${k} ${r0[k]} -> ${r1[k]}`);
      before+=keys.reduce((s,k)=>s+r0[k],0);after+=keys.reduce((s,k)=>s+r1[k],0);
      if(deg===120&&bodyType!=='child')assert.ok(r1.compressedFaces<=2,`${bodyType} ${joint} 120: ${r1.compressedFaces}`);
      for(const s of [plain,fixed])s.state.bones.get(joint).rotation.z-=deg*Math.PI/180;
    }
  }
  assert.ok(after<before*.35,`warnings ${before} -> ${after}`);
});

test('correctives are named, rest when straight, and leave the bind pose alone',()=>{
  const {mesh,state}=body('average'),rest=Float32Array.from(mesh.geometry.attributes.position.array);
  addAutoVolumes(mesh,state);
  assert.deepEqual(Object.keys(mesh.morphTargetDictionary),['elbow.L','elbow.R','knee.L','knee.R'].map(autoVolumeName));
  driveVolume(mesh,state);
  assert.ok(mesh.morphTargetInfluences.every(w=>w===0),'no corrective at the rest pose');
  assert.deepEqual(mesh.geometry.attributes.position.array,rest);
  state.bones.get('elbow.L').rotation.z+=Math.PI/2;driveVolume(mesh,state);
  assert.ok(Math.abs(mesh.morphTargetInfluences[mesh.morphTargetDictionary[autoVolumeName('elbow.L')]]-1)<1e-6);
  assert.equal(mesh.morphTargetInfluences[mesh.morphTargetDictionary[autoVolumeName('knee.L')]],0,'each joint drives only its own shape');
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
