// Posed skins for tests/auto-volume-blender.py: six presets, left elbow and
// knee, bent in anatomical flexion, about local z and halfway between two
// baked direction sectors, at 120, 135 and 150 degrees, with and without
// the Phase 3 bend shapes. One JSON line per pose; `limb` lists the faces
// of that limb near the joint, so contacts with other parts (a hand
// reaching the head) can be told apart from the joint's own skin.
// Run: node scripts/auto-volume-poses.mjs > /tmp/poses.jsonl
import {jointFixture,jointRegion,poseJoint,FLEX,LOCAL_Z} from './joint-deformation.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

const between=joint=>FLEX[joint].map((f,i)=>Math.cos(Math.PI/8)*f+Math.sin(Math.PI/8)*LOCAL_Z[i]);
for(const bodyType of Object.keys(BODY_TYPES))for(const corrected of [false,true]){
  const fx=jointFixture(bodyType,{correctives:corrected?'auto':'none'});
  for(const joint of ['elbow.L','knee.L']){
    const limb=[...jointRegion(fx,joint).limbFaces];
    for(const [bend,axis] of [['flex',FLEX[joint]],['z',LOCAL_Z],['between',between(joint)]])for(const degrees of [120,135,150]){
      const {positions}=poseJoint(fx,joint,axis,degrees);
      console.log(JSON.stringify({bodyType,corrected,joint,bend,degrees,positions:Array.from(positions,x=>+x.toFixed(6)),indices:Array.from(fx.indices),limb}));
    }
  }
}
