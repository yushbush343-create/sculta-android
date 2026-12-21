// Posed skins for tests/auto-volume-blender.py: six presets, left elbow and
// knee, bent about local z and in anatomical flexion at 120 and 135 degrees,
// with and without the automatic bend correctives. One JSON line per pose.
// Run: node scripts/auto-volume-poses.mjs > /tmp/poses.jsonl
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {prepareSkinnedPoseInspection} from '../app/src/main/assets/js/skinned-pose-diagnostic.mjs';
import {addAutoVolumes,driveVolume} from '../app/src/main/assets/js/limb.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import {Quaternion,Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';

const BENDS={'elbow.L':{z:[0,0,1],flex:[0,-1,0]},'knee.L':{z:[0,0,1],flex:[1,0,0]}};
for(const bodyType of Object.keys(BODY_TYPES))for(const corrected of [false,true])
  for(const [joint,axes] of Object.entries(BENDS))for(const [bend,axis] of Object.entries(axes))for(const degrees of [120,135]){
    const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType,facialDetails:false,hair:{strands:2}}))));
    const mesh=root.getObjectByName('Body');
    const state={bones:new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b])),rig:{bones:mesh.userData.scultaOriginalRig}};
    const inspect=prepareSkinnedPoseInspection(mesh);
    if(corrected)addAutoVolumes(mesh,state);
    state.bones.get(joint).quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(...axis),degrees*Math.PI/180));
    driveVolume(mesh,state);
    console.log(JSON.stringify({bodyType,corrected,joint,bend,degrees,positions:Array.from(inspect(true).positions),indices:Array.from(mesh.geometry.index.array)}));
  }
