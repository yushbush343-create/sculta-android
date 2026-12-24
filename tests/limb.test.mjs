import './human-base.mjs';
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
 chain[1].rotation.z+=130*Math.PI/180;
 setVolume(mesh,state,chain,1);
 const local=inspect(false);
 setVolume(mesh,state,chain,1,{spread:1.5});
 const wide=inspect(false);
 assert.equal(mesh.userData.scultaVolume.spread,1.5);
 assert.ok(wide.compressedFaces<=local.compressedFaces,`${wide.compressedFaces} ${local.compressedFaces}`);
 assert.ok(wide.collapsedFaces<=local.collapsedFaces);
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
 chain[1].rotation.z+=130*Math.PI/180;
 setVolume(mesh,state,chain,1);
 const morph=mesh.geometry.morphAttributes.position[0],config=mesh.userData.scultaVolume;
 const inspection=prepareSkinnedPoseInspection(mesh),before=inspection(true);
 const comparison=compareVolumeCorrection(mesh,state,chain,1,{spread:1.5});
 const suggestion=suggestVolumeCorrection(mesh,state,chain);
 assert.ok(suggestion.proposed.compressedFaces<=before.compressedFaces);
 for(const key of ["compressedEdges","stretchedEdges","collapsedFaces"])assert.ok(suggestion.proposed[key]<=before[key]);
 assert.deepEqual(compareVolumeCorrection(mesh,state,chain,suggestion.amount,{spread:suggestion.spread}).proposed,suggestion.proposed);
 assert.deepEqual(inspection(true),before);
 assert.equal(mesh.geometry.morphAttributes.position[0],morph);
 assert.equal(mesh.userData.scultaVolume,config);
});

test('multi-pose corrective suggestions never worsen adjacent sampled poses and preserve live parameters',async()=>{
 const {createCharacter,rigCharacter,animateCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
 const {suggestVolumeCorrection}=await import('../app/src/main/assets/js/limb.mjs');
 const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({detail:'light',rig:'light',hair:{strands:2}}))));
 const mesh=root.getObjectByName('Body'),bones=new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
 const state={bones,rig:{bones:mesh.userData.scultaOriginalRig}},chain=['shoulder.L','elbow.L','hand.L'].map(k=>bones.get(k));
 chain[1].quaternion.setFromAxisAngle(new T.Vector3(0,1,0),150*Math.PI/180);
 const before=chain[1].quaternion.toArray(),result=suggestVolumeCorrection(mesh,state,chain,{neighborDegrees:10});
 assert.ok(result&&result.samples.length===3);
 console.log('corrective sweep',result.amount,result.spread,result.samples.map(s=>[s.offsetDegrees,s.current.compressedFaces,s.proposed.compressedFaces]));
 for(const sample of result.samples)for(const key of ['collapsedFaces','compressedFaces','compressedEdges','stretchedEdges'])
  assert.ok(sample.proposed[key]<=sample.current[key],key);
 assert.ok(result.proposed.compressedFaces<result.current.compressedFaces);
 assert.deepEqual(chain[1].quaternion.toArray(),before);assert.equal(mesh.userData.scultaVolume,undefined);
});

test('corrective replacement validates live limb identity and malformed values before changing geometry or morphs',async()=>{
 const {createCharacter,rigCharacter,animateCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
 const {setVolume,suggestVolumeCorrection}=await import('../app/src/main/assets/js/limb.mjs');
 const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({detail:'light',rig:'light',hair:{strands:2}}))));
 const mesh=root.getObjectByName('Body'),bones=new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
 const state={bones,rig:{bones:mesh.userData.scultaOriginalRig}},left=['shoulder.L','elbow.L','hand.L'].map(k=>bones.get(k)),right=['shoulder.R','elbow.R','hand.R'].map(k=>bones.get(k));
 setVolume(mesh,state,left,1);
 const old=mesh.userData.scultaVolume,shape=mesh.geometry.morphAttributes.position[0];
 for(const value of [NaN,Infinity,-1,1.01])assert.throws(()=>setVolume(mesh,state,right,value),/amount/i);
 assert.throws(()=>setVolume(mesh,state,[left[0],right[1],right[2]],1),/limb|chain/i);
 assert.throws(()=>suggestVolumeCorrection(mesh,state,right,{neighborDegrees:NaN}),/interval/i);
 assert.throws(()=>suggestVolumeCorrection(mesh,{...state,bones:new Map()},right,{neighborDegrees:10}),/limb|chain|state/i);
 assert.equal(mesh.userData.scultaVolume,old);assert.equal(mesh.geometry.morphAttributes.position[0],shape);
 setVolume(mesh,state,right,.5);
 assert.equal(mesh.userData.scultaVolume.id,'elbow.R');
 assert.notEqual(mesh.geometry.morphAttributes.position[0],shape);
 assert.equal(mesh.geometry.morphAttributes.position.length,1);
 assert.equal(mesh.morphTargetInfluences.length,1);
});
