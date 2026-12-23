// Playback of the bend shapes stored in projects saved with the first generated body.
import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {driveVolume,autoVolumeName,autoVolumeNames,setVolume,validAutoVolume} from '../app/src/main/assets/js/limb.mjs';
import {bendShapeName,angleWeight} from '../app/src/main/assets/js/joint-bends.mjs';
import {Float32BufferAttribute,Quaternion,Vector3,Group,AnimationClip,QuaternionKeyframeTrack} from '../app/src/main/assets/vendor/three/build/three.module.js';

const FLEX=[0,-1,0],turn=(axis,deg)=>new Quaternion().setFromAxisAngle(new Vector3(...axis),deg*Math.PI/180);
const saved={id:'elbow.L',amount:1,sectors:8,angles:[60,105,150],axis:[1,0,0],flex:FLEX};
function body(config=saved){
  const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({hair:{strands:2}}))));
  const mesh=root.getObjectByName('Body'),g=mesh.geometry,n=g.attributes.position.count;
  const state={bones:new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b])),rig:{bones:mesh.userData.scultaOriginalRig}};
  g.morphTargetsRelative=true;
  g.morphAttributes.position=['Smile',...autoVolumeNames(config)].map(name=>Object.assign(new Float32BufferAttribute(new Float32Array(n*3).fill(.001),3),{name}));
  mesh.updateMorphTargets();mesh.morphTargetInfluences[0]=.4;mesh.userData.scultaVolumes=[config];
  return {mesh,state};
}

test('saved bend shapes rest when straight, follow flexion and ignore twist',()=>{
  const {mesh,state}=body(),elbow=state.bones.get('elbow.L'),home=elbow.quaternion.clone(),w=name=>mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]];
  const bend=(axis,deg)=>{elbow.quaternion.copy(home).multiply(turn(axis,deg));driveVolume(mesh,state);},others=()=>mesh.morphTargetInfluences.slice(1);
  assert.ok(validAutoVolume(saved,mesh));
  bend(FLEX,0);assert.ok(others().every(v=>v===0));
  bend(FLEX,60);
  assert.ok(Math.abs(w(bendShapeName('elbow.L',0,60))-angleWeight([60,105,150],0,60))<1e-6);
  assert.ok(Object.keys(mesh.morphTargetDictionary).filter(n=>n!=='Smile'&&w(n)>0).every(n=>n.startsWith('Joint_bend_elbow.L_0_')));
  bend(FLEX,150);assert.ok(w(bendShapeName('elbow.L',0,150))>.9);
  bend([1,0,0],70);assert.ok(others().every(x=>Math.abs(x)<1e-9),'twist adds nothing');
  assert.equal(w('Smile'),.4,'authored shapes keep their weight');
  assert.throws(()=>setVolume(mesh,state,null,0),/automatic/i);
});

test('projects saved with radial correctives keep driving them',()=>{
  const old={id:'elbow.L',amount:1,axis:[1,0,0],spread:1.25},{mesh,state}=body(old);
  assert.deepEqual(autoVolumeNames(old),[autoVolumeName('elbow.L')]);
  assert.ok(validAutoVolume(old,mesh));
  state.bones.get('elbow.L').quaternion.multiply(turn([0,0,1],45));driveVolume(mesh,state);
  assert.ok(Math.abs(mesh.morphTargetInfluences[1]-.5)<1e-6,'half at 45 degrees');
});

test('exported clips carry saved bend weights from imported motion',async()=>{
  const {clips}=await import('../app/src/main/assets/js/morph.mjs'),{mesh,state}=body(),elbow=state.bones.get('elbow.L');
  const bent=elbow.quaternion.clone().multiply(turn(FLEX,60)).toArray();
  const wave=new AnimationClip('wave',1,[new QuaternionKeyframeTrack(elbow.name+'.quaternion',[0,1],[...elbow.quaternion.toArray(),...bent])]);
  const root=new Group();root.add(mesh);
  const out=clips({modelRoot:root,riggedMeshes:new Map([[mesh,{...state,tracks:new Map()}]]),animationTracks:new Map(),importedClips:[wave]}).find(c=>c.name==='wave');
  const track=out.tracks.find(t=>t.name===`${mesh.uuid}.morphTargetInfluences[${bendShapeName('elbow.L',0,60)}]`);
  assert.ok(track&&track.times.length>=30&&track.values[0]===0);
  assert.ok(Math.abs(track.values.at(-1)-angleWeight([60,105,150],0,60))<1e-5);
});
