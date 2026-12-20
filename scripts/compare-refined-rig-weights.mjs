import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {startLevels,subdivide,predictPositions} from '../app/src/main/assets/js/multires.mjs';
import {refineCharacterWeights} from './refine-character-weights.mjs';

const rows=[];
const compareFit=process.argv.includes("--fit-four");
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
// Fit four weights using isolated +/- 90-degree training transforms.
if(compareFit){
const trained={joints:packs[0].joints.slice(),weights:packs[0].weights.slice()};
const training=[];
for(const key of ['shoulder','elbow','hip','knee','spine','neck']){
 for(const bone of body.skeleton.bones.filter(b=>b.userData.scultaBoneId?.split('.')[0]===key)){
  const rest=bone.quaternion.clone();
  for(const angle of [-Math.PI/2,Math.PI/2]){
   bone.quaternion.copy(rest);bone.rotateZ(angle);
   root.updateMatrixWorld(true);body.skeleton.update();
   training.push(matrices.map((_,i)=>new T.Matrix4().fromArray(body.skeleton.boneMatrices,16*i)));
  }
  bone.quaternion.copy(rest);
 }
}
const delta=[new T.Vector3(),new T.Vector3(),new T.Vector3(),new T.Vector3()];
const gram=new Float64Array(16),fit=new Float64Array(4),update=new Float64Array(4),rank=[];
for(let v=0;v<position.count;v++){
 if(fields.reduce((n,a)=>n+(a[v]>0),0)<=4)continue;
 bind.fromBufferAttribute(position,v).applyMatrix4(body.bindMatrix);
 const targets=training.map(pose=>{
  const target=new T.Vector3();let total=0;
  fields.forEach((field,k)=>{if(field[v]>0){target.addScaledVector(point.copy(bind).applyMatrix4(pose[k]),field[v]);total+=field[v];}});
  return target.divideScalar(total);
 });
 const support=fields.map((f,k)=>f[v]>0?k:-1).filter(k=>k>=0);
 const rows=training.map((pose,p)=>support.map(j=>bind.clone().applyMatrix4(pose[j]).sub(targets[p])));
 const size=support.length,terms=new Float64Array(size*size);
 for(const row of rows)for(let a=0;a<size;a++)for(let b=0;b<size;b++)terms[a*size+b]+=row[a].dot(row[b]);
 let best=Infinity;
 for(let a=0;a<size-3;a++)for(let b=a+1;b<size-2;b++)for(let c=b+1;c<size-1;c++)for(let d=c+1;d<size;d++){
  const ids=[a,b,c,d];
  let scale=0,total=0;
  for(let i=0;i<4;i++){
   for(let j=0;j<4;j++)gram[i*4+j]=terms[ids[i]*size+ids[j]];
   scale+=gram[i*4+i];fit[i]=fields[support[ids[i]]][v];total+=fit[i];
  }
  if(!(scale>0))continue;
  for(let i=0;i<4;i++)fit[i]/=total;
  for(let step=0;step<48;step++){
   for(let i=0;i<4;i++){let g=0;for(let j=0;j<4;j++)g+=gram[4*i+j]*fit[j];update[i]=fit[i]-g/scale;}
   rank.length=0;rank.push(...update);rank.sort((a,b)=>b-a);
   let sum=0,cut=0;
   for(let i=0;i<4;i++){sum+=rank[i]; const t=(sum-1)/(i+1);if(rank[i]>t)cut=t;else break;}
   for(let i=0;i<4;i++)fit[i]=Math.max(0,update[i]-cut);
  }
  let loss=0;for(let i=0;i<4;i++)for(let j=0;j<4;j++)loss+=fit[i]*gram[i*4+j]*fit[j];
  if(loss<best){
   best=loss;for(let i=0;i<4;i++){trained.joints[4*v+i]=support[ids[i]];trained.weights[4*v+i]=fit[i];}
  }
 }
}
packs.push(trained);slots.push(4);
}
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
   return {...(i===2?{method:"fit-four-weights"}:{}),slots:slots[i],maxMm:values.at(-1),p95Mm:values[Math.floor(.95*values.length)]};
  });
  rows.push({bodyType,id,degrees,stats});
  for(const [bone,neutral] of resets)bone.quaternion.copy(neutral);
}
}
assert.equal(rows.length,96);
if(compareFit)assert.ok(rows.every(r=>r.stats[2].maxMm<22), 'fitted four-weight peak regressed in the held-out pose set');
if(compareFit)assert.ok(rows.filter(r=>r.stats[2].maxMm+.01<r.stats[0].maxMm).length>=75, 'joint selection should improve at least 75 held-out poses');
assert.ok(rows.every(r=>r.stats[1].maxMm<.01), "eight slots must match dense within 0.01 mm in the sampled poses");
assert.ok(rows.find(r=>r.bodyType==='average'&&r.id==="shoulder.L"&&r.degrees===120).stats[0].maxMm>10, "fixture must expose the four-slot shoulder error");
console.log(JSON.stringify(rows,null,2));
