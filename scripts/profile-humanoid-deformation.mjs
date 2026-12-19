// Rest-space skeletal bend diagnostics for the six procedural templates.
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {prepareSkinnedPoseInspection} from '../app/src/main/assets/js/skinned-pose-diagnostic.mjs';

for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
 const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({
  name:'Bend audit',bodyType,facialDetails:false,hair:{strands:2}
 }))));
 const mesh=root.getObjectByName('Body'),inspect=prepareSkinnedPoseInspection(mesh),neutral=inspect(true);
 const actions=[];
 for(const [joint,degree] of [['elbow.L',60],['elbow.L',100],['knee.L',60],['knee.L',100]]){
  const bone=mesh.skeleton.bones.find(b=>b.userData.scultaBoneId===joint||b.name===joint);
  assert.ok(bone,joint);
  const rest=bone.quaternion.clone();
  bone.rotation.z+=degree*Math.PI/180;
  const pose=inspect(true);
  let moved=0;
  for(let i=0;i<pose.positions.length;i+=3)
   if(Math.hypot(...[0,1,2].map(k=>pose.positions[i+k]-neutral.positions[i+k]))>.002)moved++;
  assert.ok(moved>8);
  actions.push({joint,degree,moved,collapsed:pose.collapsedFaces,compressed:pose.compressedFaces,
   overlong:pose.stretchedEdges,tiny:pose.compressedEdges});
  bone.quaternion.copy(rest);
  assert.deepEqual(inspect(true).positions,neutral.positions);
 }
 assert.equal(neutral.collapsedFaces,0);
 console.log(JSON.stringify({bodyType,vertices:neutral.vertexCount,actions}));
}
