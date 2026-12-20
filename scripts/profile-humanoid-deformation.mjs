// Rest-space skeletal bend diagnostics for the six procedural templates.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {prepareSkinnedPoseInspection} from '../app/src/main/assets/js/skinned-pose-diagnostic.mjs';

import {setVolume,driveVolume,suggestVolumeCorrection} from '../app/src/main/assets/js/limb.mjs';
const meshOutput=process.env.SCULTA_BEND_MESH_JSON;
const samples=[];
const sweep=process.argv.includes('--sweep');
const deep=process.argv.includes('--deep-spread');
const compare=sweep||deep||process.argv.includes('--corrective');

for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
 const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({
  name:'Bend audit',bodyType,facialDetails:false,hair:{strands:2}
 }))));
 const mesh=root.getObjectByName('Body'),inspect=prepareSkinnedPoseInspection(mesh),neutral=inspect(true);
 const actions=[],bones=new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
 const state={bones,rig:{bones:mesh.userData.scultaOriginalRig}};
 const fixtures=deep?[100,110,120].flatMap(degree=>[['elbow.L',degree],['knee.L',degree]]):
   [['elbow.L',60],['elbow.L',100],['knee.L',60],['knee.L',100]];
 for(const [joint,degree] of fixtures){
  const bone=mesh.skeleton.bones.find(b=>b.userData.scultaBoneId===joint||b.name===joint);
  assert.ok(bone,joint);
  const rest=bone.quaternion.clone();
  bone.rotation.z+=degree*Math.PI/180;
  const pose=inspect(true);
  if(meshOutput)samples.push({bodyType,joint,degree,positions:Array.from(pose.positions),
   indices:Array.from(mesh.geometry.index.array),neutral:Array.from(neutral.positions)});
  let moved=0;
  for(let i=0;i<pose.positions.length;i+=3)
   if(Math.hypot(...[0,1,2].map(k=>pose.positions[i+k]-neutral.positions[i+k]))>.002)moved++;
  assert.ok(moved>8);
  actions.push({joint,degree,moved,collapsed:pose.collapsedFaces,compressed:pose.compressedFaces,
   overlong:pose.stretchedEdges,tiny:pose.compressedEdges});
  if(compare&&(degree===100||deep)){
   const parent=joint.startsWith('elbow')?'shoulder.L':'hip.L';
   const end=joint.startsWith('elbow')?'hand.L':'foot.L';
   const chain=[bones.get(parent),bone,bones.get(end)];
   if(process.argv.includes('--suggest')){
    const start=performance.now(),match=suggestVolumeCorrection(mesh,state,chain);
    const result=match?.proposed??pose;
    for(const key of ['collapsedFaces','compressedFaces','compressedEdges','stretchedEdges'])assert.ok(result[key]<=pose[key]);
    actions.at(-1).suggestion={ms:performance.now()-start,amount:match?.amount,spread:match?.spread,compressed:result.compressedFaces,tiny:result.compressedEdges};
    assert.deepEqual(inspect(true).positions,pose.positions);
   }
   try{
    setVolume(mesh,state,chain,1);driveVolume(mesh,state);
    const corrected=inspect(true);
    const metrics=report=>({collapsed:report.collapsedFaces,compressed:report.compressedFaces,
     overlong:report.stretchedEdges,tiny:report.compressedEdges});
    actions.at(-1).corrected=metrics(corrected);
    if(deep)actions.at(-1).spreads=[.75,1,1.25,1.5].map(spread=>{
     setVolume(mesh,state,chain,1,{spread});
     return {spread,...metrics(inspect(false))};
    });
    if(sweep)actions.at(-1).sweep=[.25,.5,.75,1].map(amount=>{
     mesh.userData.scultaVolume.amount=amount;driveVolume(mesh,state);
     return {amount,...metrics(inspect(false))};
    });
   }catch(error){actions.at(-1).correctiveUnavailable=error.message;}
   if(mesh.userData.scultaVolume)setVolume(mesh,state,chain,0);
  }
  bone.quaternion.copy(rest);
  assert.deepEqual(inspect(true).positions,neutral.positions);
 }
 assert.equal(neutral.collapsedFaces,0);
 console.log(JSON.stringify({bodyType,vertices:neutral.vertexCount,actions}));
}

if(meshOutput)writeFileSync(meshOutput,JSON.stringify(samples));
