// Controls of a face made of bones: every slider value comes back from the pose it made, one side at a time where the bones have sides.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRig} from '../app/src/main/assets/js/rigging-core.mjs';
import {createFaceRigConfig,evaluateFaceRigPose,faceControlsFromPose,availableFaceControls} from '../app/src/main/assets/js/face-rig.mjs';
import {faceBones} from '../app/src/main/assets/js/face-performance.mjs';

const rigOf=names=>createRig([{id:'head',name:'head',parentId:null},...names.map(n=>({id:n,name:n,parentId:'head'}))]);
const ALL=['jaw','eye.L','eye.R','brow.L','brow.R','cheek.L','cheek.R','lid_upper.L','lid_upper.R','lid_lower.L','lid_lower.R','lip_upper','lip_lower','lip_corner.L','lip_corner.R'];
const configOf=rig=>createFaceRigConfig(rig,faceBones(rig)).value;
const posed=(rig,controls)=>new Map(Object.entries(evaluateFaceRigPose(rig,configOf(rig),{controls}).value.pose));
const moved=(rig,pose)=>[...pose].filter(([id,t])=>{const r=rig.bones.find(b=>b.id===id).restTransform;return [...t.position,...t.quaternion].some((x,i)=>Math.abs(x-[...r.position,...r.quaternion][i])>1e-9);}).map(([id])=>id);

test('every control comes back from the pose it made',()=>{
  const rig=rigOf(ALL),config=configOf(rig);
  const want={jawOpen:.6,smileL:.8,smileR:.2,frown:.3,pucker:.4,blinkL:1,blinkR:.25,browRaiseL:-.5,browRaiseR:.9,cheekL:.7,cheekR:.1,gazeYaw:-.6,gazePitch:.5};
  assert.deepEqual(availableFaceControls(config),Object.keys(want));
  const got=faceControlsFromPose(rig,config,posed(rig,want));
  for(const [k,v] of Object.entries(want)) assert.ok(Math.abs(got[k]-v)<1e-6,`${k}: ${got[k]} not ${v}`);
  for(const [k,v] of Object.entries(faceControlsFromPose(rig,config,new Map()))) assert.equal(v,0,k);
});

test('one-sided controls move their own side only',()=>{
  const rig=rigOf(ALL);
  for(const [control,bone] of [['smileL','lip_corner.L'],['smileR','lip_corner.R'],['browRaiseL','brow.L'],['browRaiseR','brow.R'],['cheekL','cheek.L'],['cheekR','cheek.R']])
    assert.deepEqual(moved(rig,posed(rig,{[control]:1})).filter(id=>!id.startsWith('lip_upper')&&!id.startsWith('lip_lower')),[bone],control);
});

test('only controls that have a bone are offered',()=>{
  const rig=rigOf(['jaw','eye.L','eye.R']);
  assert.deepEqual(availableFaceControls(configOf(rig)),['jawOpen','gazeYaw','gazePitch']);
  assert.deepEqual(availableFaceControls(configOf(rigOf([]))),[]);
});
