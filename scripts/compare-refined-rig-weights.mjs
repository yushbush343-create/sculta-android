import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {startLevels,subdivide,predictPositions} from '../app/src/main/assets/js/multires.mjs';
import {refineCharacterWeights} from './refine-character-weights.mjs';

const rows=[];
const presets=['average','slim','athletic','heavy','petite','child'];
for(const bodyType of presets){
const character=animateCharacter(rigCharacter(createCharacter({bodyType,detailHands:true,hair:{strands:1}})));
const {root}=buildCharacterExport(character);
const body=root.getObjectByName('Body'),source=body.geometry,rest=source.clone();
const joints=source.attributes.skinIndex.array,weights=source.attributes.skinWeight.array;
rest.deleteAttribute('skinIndex');rest.deleteAttribute('skinWeight');
const state=startLevels(rest,undefined,{characterRest:true});
subdivide(state,'smooth');subdivide(state,'smooth');
const slots=[4,8];
const packs=slots.map(n=>refineCharacterWeights(state,joints,weights,character.rig.bones.length,{slots:n}));
const geometry=state.levels[state.active].geometry;
body.geometry=geometry;
const position=geometry.attributes.position,boneCount=character.rig.bones.length;
// Store dense fields only in this offline audit. No runtime GPU layout change.
const fields=Array.from({length:boneCount},(_,joint)=>{
 const seed=new Float32Array(rest.attributes.position.count*3);
 for(let i=0;i<weights.length;i++)if(joints[i]===joint)seed[3*(i>>2)]+=weights[i];
 let field=seed;
 for(const level of state.levels.slice(1))field=predictPositions(field,level.pairs,level.smooth);
 return Float32Array.from({length:position.count},(_,i)=>field[i*3]);
});
const bind=new T.Vector3(),point=new T.Vector3(),dense=new T.Vector3(),packed=new T.Vector3();
const matrices=fields.map(()=>new T.Matrix4());
const poses=[
  ...['elbow.L','knee.L','shoulder.L','hip.L'].flatMap(id=>[60,100,120].map(degrees=>({id,degrees,turns:[[id,degrees]]}))),
  {id:'reach.L',degrees:100,turns:[['shoulder.L',100],['elbow.L',-75]]},
  {id:'reach.R',degrees:100,turns:[['shoulder.R',-100],['elbow.R',75]]},
  {id:'crouch.L',degrees:105,turns:[['hip.L',-85],['knee.L',105]]},
  {id:'crouch.R',degrees:105,turns:[['hip.R',85],['knee.R',-105]]}
];
for(const {id,degrees,turns} of poses){
 const resets=[];
 for(const [key,angle] of turns){
  const bone=body.skeleton.bones.find(b=>b.userData.scultaBoneId===key);
  assert.ok(bone,key);resets.push([bone,bone.quaternion.clone()]);
  bone.rotateZ(angle*Math.PI/180);
 }
  root.updateMatrixWorld(true);body.skeleton.update();
  matrices.forEach((m,k)=>m.fromArray(body.skeleton.boneMatrices,16*k));
  const errors=packs.map(()=>[]);
  for(let i=0;i<position.count;i++){
   bind.fromBufferAttribute(position,i).applyMatrix4(body.bindMatrix);
   dense.set(0,0,0);let total=0;
   fields.forEach((field,k)=>{
    const w=field[i];
    if(w>0){dense.addScaledVector(point.copy(bind).applyMatrix4(matrices[k]),w);total+=w;}
   });
   dense.divideScalar(total).applyMatrix4(body.bindMatrixInverse);
   packs.forEach((pack,j)=>{
    packed.set(0,0,0);
    for(let k=0;k<slots[j];k++){
     const index=i*slots[j]+k,w=pack.weights[index];
     if(w>0)packed.addScaledVector(point.copy(bind).applyMatrix4(matrices[pack.joints[index]]),w);
    }
    errors[j].push(1000*packed.applyMatrix4(body.bindMatrixInverse).distanceTo(dense));
   });
  }
  const stats=errors.map((values,i)=>{
   values.sort((a,b)=>a-b);
   return {slots:slots[i],maxMm:values.at(-1),p95Mm:values[Math.floor(.95*values.length)]};
  });
  rows.push({bodyType,id,degrees,stats});
  for(const [bone,neutral] of resets)bone.quaternion.copy(neutral);
}
}
assert.equal(rows.length,96);
assert.ok(rows.every(r=>r.stats[1].maxMm<.01), "eight slots must match dense within 0.01 mm in the sampled poses");
assert.ok(rows.find(r=>r.bodyType==='average'&&r.id==="shoulder.L"&&r.degrees===120).stats[0].maxMm>10, "fixture must expose the four-slot shoulder error");
console.log(JSON.stringify(rows,null,2));
