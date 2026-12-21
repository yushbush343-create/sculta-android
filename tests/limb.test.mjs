import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {match,solve,soften,corrective,volumeWeight} from '../app/src/main/assets/js/limb.mjs';
function chain(){
 const bones=[new T.Bone(),new T.Bone(),new T.Bone()];
 bones[0].add(bones[1]); bones[1].add(bones[2]);
 bones[1].position.x=bones[2].position.x=1;
 return bones;
}
test('two-bone pole changes bend side without moving target and matching preserves twist',()=>{
 for(const sign of [1,-1]){
  const bones=chain();
  bones[0].rotation.x=.4;
  const r=solve(bones,[1,0,0],[0,sign,0]);
  assert.ok(r.error<1e-6);
  assert.ok(match(bones).pole[1]*sign>.99);
  const before=bones.map(b=>b.quaternion.clone());
  for(let i=0;i<30;i++){
   const {target,pole}=match(bones);
   solve(bones,target,pole);
  }
  assert.ok(before.every((q,i)=>q.angleTo(bones[i].quaternion)<1e-6));
 }
});
test('singular, unreachable and limited targets remain finite',()=>{
 const bones=chain();
 for(const x of [0,8,1.5]){
   solve(bones,[x,0,0],[1,0,0]);
   assert.ok(match(bones).target.every(Number.isFinite));
 }
 bones[1].userData.limit=15;
 assert.ok(solve(bones,[1,0,0],[0,1,0]).error>.1);
 assert.ok(Math.abs(bones[1].rotation.z)<=Math.PI/12+1e-6);
 assert.throws(()=>solve(bones,[NaN,0,0],[0,1,0]));
});
test('joint blending conserves weight, corrective expands radially and fades with distance',()=>{
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,.1,0,2,.1,0],3));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,0,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0],4));
 const zone={center:new T.Vector3(),axis:new T.Vector3(1,0,0),radius:.5,parent:0,child:1};
 soften(g,zone);
 assert.ok(g.attributes.skinWeight.getY(0)>0);
 assert.equal(g.attributes.skinWeight.getY(1),0);
 assert.ok(Math.abs(g.attributes.skinWeight.getX(0)+g.attributes.skinWeight.getY(0)-1)<1e-6);
 const delta=corrective(g,zone);
 assert.ok(delta.getY(0)>0);
 assert.equal(delta.getY(1),0);
});

test('rest-relative twist bounds do not cause the IK target to drift',()=>{
 const bones=chain();
 const rest=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),.3);
 const axis=new T.Vector3(1,0,0);
 const options=[{rest,max:20},{rest:new T.Quaternion(),max:0}];
 for(const sign of [-1,1]){
  bones[0].quaternion.copy(rest).multiply(new T.Quaternion().setFromAxisAngle(axis,sign*1.2));
  bones[1].quaternion.setFromAxisAngle(axis,sign*.8);
  const target=[1,1,.3],pole=[0,0,1];
  assert.ok(solve(bones,target,pole,options).error<1e-6);
  assert.ok(solve(bones,target,pole,options).error<1e-6);
  for(let i=0;i<2;i++){
    const relative=options[i].rest.clone().invert().multiply(bones[i].quaternion);
    const twist=(2*Math.atan2(relative.x,relative.w)+3*Math.PI)%(2*Math.PI)-Math.PI;
    assert.ok(Math.abs(twist)<=options[i].max*Math.PI/180+1e-6);
  }
 }
});

test('a local twist clamp never exceeds the hard Euler joint limit',()=>{
 const bones=chain(), rest=new T.Quaternion();
 bones[0].userData.limit=35;
 const solved=solve(bones,[.8,0,1],[0,0,1],[{rest,max:8}]);
 const {x,y,z}=bones[0].rotation,q=bones[0].quaternion;
 assert.ok(Math.max(Math.abs(x),Math.abs(y),Math.abs(z))<=T.MathUtils.degToRad(35)+1e-8,[x,y,z]);
 const twist=(2*Math.atan2(q.x,q.w)+3*Math.PI)%(2*Math.PI)-Math.PI;
 assert.ok(Math.abs(twist)<=T.MathUtils.degToRad(8)+1e-8,twist);
 assert.ok(Number.isFinite(solved.error)&&solved.error>0);
});

test('a four-segment live chain reaches its target and respects rest swing cones',async()=>{
 const {solveRigChain}=await import('../app/src/main/assets/js/limb.mjs');
 const make=()=>Array.from({length:5},()=>new T.Bone()).map((bone,i,bones)=>{
   if(i){bones[i-1].add(bone);bone.position.x=1;}
   return bone;
 });
 const free=make();
 assert.ok(solveRigChain(free,[2,1,1]).error<1e-4);
 assert.ok(solveRigChain(make(),[2,0,0]).error<1e-4);
 assert.ok(solveRigChain(make(),[0,0,0]).error<1e-4);
 assert.ok(Math.abs(solveRigChain(make(),[5,0,0]).error-1)<1e-7);
 const limited=make(),rest=new T.Quaternion();
 const result=solveRigChain(limited,[1,3,0],limited.slice(0,-1).map(()=>({rest,max:15})));
 assert.ok(result.error>.05);
 for (const bone of limited.slice(0,-1)) {
   const axis=new T.Vector3(1,0,0);
   assert.ok(axis.clone().applyQuaternion(bone.quaternion).angleTo(axis)<=Math.PI/12+1e-6);
 }
 const incompatible=make();
 incompatible[1].userData.limit=0;
 const nonzero=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/2);
 const before=incompatible.map(b=>b.quaternion.clone());
 assert.throws(()=>solveRigChain(incompatible,[1,3,0],[null,{rest:nonzero,max:5}]),/conflicts/);
 assert.ok(incompatible.every((b,i)=>b.quaternion.equals(before[i])));
});

test('new joint correctives follow swing, not axial roll, even with a rotated rest frame',()=>{
 const x=new T.Vector3(1,0,0),z=new T.Vector3(0,0,1);
 const home=new T.Quaternion().setFromAxisAngle(z,.35);
 const rest={restTransform:{quaternion:home.toArray()}}, cfg={amount:.8,axis:x.toArray()};
 const twist=new T.Quaternion().setFromAxisAngle(x,Math.PI/2);
 const bend=new T.Quaternion().setFromAxisAngle(z,Math.PI/4);
 assert.ok(volumeWeight(cfg,rest,home.clone().multiply(twist))<1e-8);
 assert.ok(Math.abs(volumeWeight(cfg,rest,home.clone().multiply(bend))- .4)<1e-8);
 assert.ok(Math.abs(volumeWeight(cfg,rest,home.clone().multiply(bend).multiply(twist))-.4)<1e-8);
 assert.ok(Math.abs(volumeWeight({amount:.8},rest,home.clone().multiply(twist))-.8)<1e-8,'legacy saved angular drive');
});

test('a bounded wider bend zone reduces compression on the child elbow without changing the bind pose',async()=>{
 const {createCharacter,rigCharacter,animateCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
 const {prepareSkinnedPoseInspection}=await import('../app/src/main/assets/js/skinned-pose-diagnostic.mjs');
 const {setVolume}=await import('../app/src/main/assets/js/limb.mjs');
 const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({name:'Child',bodyType:'child',facialDetails:false,hair:{strands:2}}))));
 const mesh=root.getObjectByName('Body'),bones=new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
 const state={bones,rig:{bones:mesh.userData.scultaOriginalRig}},chain=['shoulder.L','elbow.L','hand.L'].map(k=>bones.get(k));
 const inspect=prepareSkinnedPoseInspection(mesh);
 // With the Phase 3 elbow loops the manual shape clears 100 degrees
 // outright (3 compressed faces before the loops), so compare at 108.
 chain[1].rotation.z+=108*Math.PI/180;
 setVolume(mesh,state,chain,1);
 const local=inspect(false);
 setVolume(mesh,state,chain,1,{spread:1.5});
 const wide=inspect(false);
 assert.equal(mesh.userData.scultaVolume.spread,1.5);
 assert.equal(local.compressedFaces,6);assert.equal(wide.compressedFaces,3);
 assert.equal(wide.collapsedFaces,0);assert.equal(wide.compressedEdges,0);
 assert.throws(()=>setVolume(mesh,state,chain,1,{spread:2.1}),/corrective spread/i);
});

test('compare a proposed bend corrective without changing live mesh, rig, or existing morph',async()=>{
 const {createCharacter,rigCharacter,animateCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
 const {prepareSkinnedPoseInspection}=await import('../app/src/main/assets/js/skinned-pose-diagnostic.mjs');
 const {setVolume,compareVolumeCorrection,suggestVolumeCorrection}=await import('../app/src/main/assets/js/limb.mjs');
 const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({name:'Child',bodyType:'child',facialDetails:false,hair:{strands:2}}))));
 const mesh=root.getObjectByName('Body'),bones=new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
 const state={bones,rig:{bones:mesh.userData.scultaOriginalRig}},chain=['shoulder.L','elbow.L','hand.L'].map(k=>bones.get(k));
 // 110 degrees on the looped elbow (100 before the loops): the manual shape
 // leaves compression the suggestion can still reduce.
 chain[1].rotation.z+=110*Math.PI/180;
 setVolume(mesh,state,chain,1);
 const morph=mesh.geometry.morphAttributes.position[0],config=mesh.userData.scultaVolume;
 const inspection=prepareSkinnedPoseInspection(mesh),before=inspection(true);
 const comparison=compareVolumeCorrection(mesh,state,chain,1,{spread:1.5});
 assert.equal(comparison.current.compressedFaces,11);
 assert.equal(comparison.proposed.compressedFaces,8);
 const suggestion=suggestVolumeCorrection(mesh,state,chain);
 assert.ok(suggestion.proposed.compressedFaces<11);
 for(const key of ["compressedEdges","stretchedEdges","collapsedFaces"])assert.ok(suggestion.proposed[key]<=before[key]);
 assert.deepEqual(compareVolumeCorrection(mesh,state,chain,suggestion.amount,{spread:suggestion.spread}).proposed,suggestion.proposed);
 assert.deepEqual(inspection(true),before);
 assert.equal(mesh.geometry.morphAttributes.position[0],morph);
 assert.equal(mesh.userData.scultaVolume,config);
});
