import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {auditImportedPoseClip} from '../app/src/main/assets/js/skinned-clip-audit.mjs';

function fixture(){
 const scene=new T.Group(),g=new T.PlaneGeometry(1,1),b0=new T.Bone(),b1=new T.Bone();
 b1.name='elbow';b1.position.x=1;b0.add(b1);
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));
 const mesh=new T.SkinnedMesh(g);scene.add(mesh);mesh.add(b0);
 scene.updateMatrixWorld(true);mesh.bind(new T.Skeleton([b0,b1]));
 const clip=new T.AnimationClip('Strain spike',1,[
   new T.VectorKeyframeTrack(b1.uuid+'.position',[0,.137,1],[1,0,0,4,0,0,1,0,0],T.InterpolateDiscrete),
   new T.VectorKeyframeTrack(b0.uuid+'.scale',[0,1],[1,1,1,1,1,1])]);
 return {scene,mesh,b0,b1,clip};
}

test('bounded clip audit catches a risky authored key on an isolated copy and leaves the live rig untouched',async()=>{
 const {scene,mesh,b1,clip}=fixture(),before=mesh.geometry.attributes.position.array.slice();
 b1.position.y=.33;
 const out=await auditImportedPoseClip(scene,mesh,clip,{yieldFrame:async()=>{}});
 assert.equal(out.peakTime,clip.tracks[0].times[1]);
 assert.ok(out.peak.stretchedEdges>0);
 assert.ok(out.samples>=3&&out.samples<=24);
 assert.deepEqual(b1.position.toArray(),[1,.33,0]);
 assert.deepEqual(mesh.geometry.attributes.position.array,before);
});
test('no relevant clip channels and canceled audits fail without editing the source',async()=>{
 const {scene,mesh,b1,clip}=fixture();
 const unrelated=new T.AnimationClip('No rig motion',1,[new T.VectorKeyframeTrack('unknown.position',[0,1],[0,0,0,0,0,0])]);
 await assert.rejects(auditImportedPoseClip(scene,mesh,unrelated),/no supported motion/i);
 await assert.rejects(auditImportedPoseClip(scene,mesh,clip,{active:()=>false}),/canceled/i);
 assert.equal(b1.position.x,1);
});

test('native rig audit detects a stepped keyed pose at its exact authored time without moving live bones',async()=>{
 const {scene,mesh,b1}=fixture();
 const {auditNativeRigKeys}=await import('../app/src/main/assets/js/skinned-clip-audit.mjs');
 const key=(time,x)=>({time,transform:{position:[x,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}});
 const state={bones:new Map([['elbow',b1]]),tracks:new Map([['elbow',{objectId:'elbow',
   step:true,keyframes:[key(0,1),key(.137,4),key(1,1)]}]])};
 const data=await auditNativeRigKeys(scene,mesh,state);
 assert.equal(data.peakTime,.137);
 assert.ok(data.peak.stretchedEdges>0);
 assert.deepEqual(b1.position.toArray(),[1,0,0]);
 assert.equal(state.tracks.get('elbow').keyframes.length,3);
});

test('native scan includes a bend-driven volume corrective on the shadow rig, not on the live mesh',async()=>{
 const {scene,mesh,b1}=fixture(),g=mesh.geometry;
 g.morphTargetsRelative=true;
 g.morphAttributes.position=[new T.Float32BufferAttribute([0,0,0,0,0,0,5,0,0,0,0,0],3)];
 mesh.updateMorphTargets();
 mesh.userData.scultaVolume={id:'elbow',amount:1,axis:[1,0,0]};
 const {auditNativeRigKeys}=await import('../app/src/main/assets/js/skinned-clip-audit.mjs');
 const home=[0,0,0,1],bend=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/2).toArray();
 const key=(time,quaternion)=>({time,transform:{position:[1,0,0],quaternion,scale:[1,1,1]}});
 const state={rig:{bones:[{id:'elbow',restTransform:{quaternion:home}}]},
   bones:new Map([['elbow',b1]]),tracks:new Map([['elbow',{objectId:'elbow',
     step:true,keyframes:[key(0,home),key(.2,bend),key(.4,home)]}]])};
 const data=await auditNativeRigKeys(scene,mesh,state);
 assert.equal(data.peakTime,.2);
 assert.ok(data.peak.stretchedEdges>0);
 assert.deepEqual(mesh.morphTargetInfluences,[0]);
 assert.deepEqual(b1.quaternion.toArray(),home);
});

test('combined rig audit matches live precedence when editor keys override imported movement',async()=>{
 const {scene,mesh,b1,clip}=fixture();
 const {auditRigTimeline}=await import('../app/src/main/assets/js/skinned-clip-audit.mjs');
 const rest={position:[1,0,0],quaternion:[0,0,0,1],scale:[1,1,1]};
 const state={bones:new Map([['elbow',b1]]),tracks:new Map([['elbow',{objectId:'elbow',
    keyframes:[{time:0,transform:rest},{time:1,transform:rest}]}]])};
 const only=await auditImportedPoseClip(scene,mesh,clip);
 assert.ok(only.peak.stretchedEdges>0);
 const combined=await auditRigTimeline(scene,mesh,state,clip);
 assert.equal(combined.peak.stretchedEdges,0);
 assert.equal(combined.risky,0);
 assert.deepEqual(b1.position.toArray(),rest.position);
});

test('clip scan reports an actual world-space dip independently of skin strain',async()=>{
 const {scene,mesh,b1}=fixture();
 scene.position.y=3;
 const clip=new T.AnimationClip('Moving platform',1,[new T.VectorKeyframeTrack(scene.uuid+'.position',
   [0,.4,1],[0,3,0,0,1.75,0,0,3,0],T.InterpolateDiscrete)]);
 const out=await auditImportedPoseClip(scene,mesh,clip);
 assert.equal(out.risky,0);
 assert.equal(out.peak.floorDrop,0);
 assert.ok(Math.abs(out.worldFloorDrop-1.25)<1e-8);
 assert.equal(out.worldFloorTime,clip.tracks[0].times[1]);
 assert.equal(scene.position.y,3);
 assert.equal(b1.position.x,1);
});

test('a whole-rig rise has no downward drift from the clip start',async()=>{
 const {scene,mesh}=fixture();
 const clip=new T.AnimationClip('Lift',1,[new T.VectorKeyframeTrack(scene.uuid+'.position',[0,1],[0,4,0,0,5,0])]);
 const out=await auditImportedPoseClip(scene,mesh,clip);
 assert.equal(out.worldFloorDrop,0);
 assert.equal(out.worldFloorTime,0);
});

test('combined audit applies editor object keys after imported root motion',async()=>{
 const {scene,mesh,b1}=fixture();
 const {auditRigTimeline}=await import('../app/src/main/assets/js/skinned-clip-audit.mjs');
 scene.position.y=2;
 const imported=new T.AnimationClip('Imported drop',1,[new T.VectorKeyframeTrack(scene.uuid+'.position',
   [0,.3,1],[0,2,0,0,1.2,0,0,2,0],T.InterpolateDiscrete)]);
 const key=(time,y)=>({time,transform:{position:[0,y,0],quaternion:[0,0,0,1],scale:[1,1,1]}});
 const track={objectId:'Root edit',step:true,keyframes:[key(0,2),key(.45,1.5),key(1,2)]};
 const unrelated=new T.Group();scene.add(unrelated);
 const out=await auditRigTimeline(scene,mesh,null,imported,{objectTracks:new Map([[scene,track],
   [unrelated,{...track,keyframes:[key(0,2),key(9,-20)]}]])});
 assert.equal(out.objectTrackCount,1);
 assert.equal(out.risky,0);
 assert.ok(Math.abs(out.worldFloorDrop-.5)<1e-8);
 assert.equal(out.worldFloorTime,.45);
 assert.equal(scene.position.y,2);
 assert.equal(b1.position.x,1);
});

test('object-only combined audit ignores animation tracks on unrelated siblings',async()=>{
 const {scene,mesh}=fixture();
 const {auditRigTimeline}=await import('../app/src/main/assets/js/skinned-clip-audit.mjs');
 const sibling=new T.Group();scene.add(sibling);
 const track={objectId:'unrelated',keyframes:[0,1].map(time=>({time,
   transform:{position:[0,time,0],quaternion:[0,0,0,1],scale:[1,1,1]}}))};
 await assert.rejects(auditRigTimeline(scene,mesh,null,null,{objectTracks:new Map([[sibling,track]])}),/add .*key|choose .*clip/i);
 const result=await auditRigTimeline(scene,mesh,null,null,{objectTracks:new Map([[scene,track]])});
 assert.equal(result.objectTrackCount,1);
 assert.equal(result.worldFloorDrop,0);
 assert.equal(scene.position.y,0);
});

test('combined audit reads the selected mesh’s authored facial keys before checking shape strain',async()=>{
 const {scene,mesh}=fixture();
 const {auditRigTimeline}=await import('../app/src/main/assets/js/skinned-clip-audit.mjs');
 const g=mesh.geometry;
 g.morphTargetsRelative=true;
 g.morphAttributes.position=[new T.Float32BufferAttribute([0,0,0,3,0,0,0,0,0,0,0,0],3)];
 mesh.updateMorphTargets();
 const imported=new T.AnimationClip('Neutral face',1,[new T.NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences',[0,1],[0,0])]);
 const facialClip={name:'Authored shape',step:true,keyframes:[{time:0,values:[0]},{time:.137,values:[1]},{time:1,values:[0]}]};
 const result=await auditRigTimeline(scene,mesh,null,imported,{facialClip});
 assert.equal(result.facialKeyCount,3);
 assert.equal(result.peakTime,.137);
 assert.ok(result.peak.stretchedEdges>0);
 assert.deepEqual(mesh.morphTargetInfluences,[0]);
 const outside=await auditImportedPoseClip(scene,mesh,imported);
 assert.equal(outside.risky,0);
 const malformed={...facialClip,keyframes:[{time:0,values:[0,1]}]};
 await assert.rejects(auditRigTimeline(scene,mesh,null,imported,{facialClip:malformed}),/invalid facial pose keys/i);
 assert.deepEqual(mesh.morphTargetInfluences,[0]);
});

test('world floor sampling honors rotated and scaled ancestors above the clip root',async()=>{
 const {scene,mesh}=fixture(),container=new T.Group();
 container.add(scene);
 container.scale.y=2;
 const clip=new T.AnimationClip('Dip in a transformed group',1,[new T.VectorKeyframeTrack(scene.uuid+'.position',
   [0,.4,1],[0,0,0,0,-.75,0,0,0,0],T.InterpolateDiscrete)]);
 let report=await auditImportedPoseClip(scene,mesh,clip);
 assert.equal(report.worldFloorDrop,1.5);
 assert.equal(report.worldFloorTime,clip.tracks[0].times[1]);
 container.rotation.z=Math.PI/2;
 report=await auditImportedPoseClip(scene,mesh,clip);
 assert.ok(report.worldFloorDrop<1e-12);
 assert.equal(scene.position.y,0);
});

test('a compression-only keyed pose counts as strain at its exact off-grid time',async()=>{
 const {scene,mesh,b0}=fixture();
 mesh.geometry.attributes.skinIndex.array.fill(0);
 const key=new T.VectorKeyframeTrack(b0.uuid+'.scale',[0,.137,.15,1],
  [1,1,1,1,.33,1,1,1,1,1,1,1],T.InterpolateDiscrete);
 const clip=new T.AnimationClip('Compression only',1,[key]);
 const audited=await auditImportedPoseClip(scene,mesh,clip);
 assert.equal(audited.peakTime,key.times[1]);
 assert.equal(audited.peak.compressedFaces,2);
 assert.equal(audited.peak.collapsedFaces,0);
 assert.equal(audited.peak.compressedEdges,0);
 assert.equal(audited.peak.stretchedEdges,0);
 assert.ok(audited.risky>0);
 assert.deepEqual(b0.scale.toArray(),[1,1,1]);
});

test('native audit drives named automatic corrective shapes like actual playback',async()=>{
 const {scene,mesh,b1}=fixture(),g=mesh.geometry;
 g.morphTargetsRelative=true;
 const shape=new T.Float32BufferAttribute([0,0,0,0,0,0,5,0,0,0,0,0],3);shape.name='Joint_volume_elbow';
 g.morphAttributes.position=[shape];mesh.updateMorphTargets();
 mesh.userData.scultaVolumes=[{id:'elbow',amount:1,axis:[1,0,0]}];
 const {auditNativeRigKeys}=await import('../app/src/main/assets/js/skinned-clip-audit.mjs');
 const {driveVolume}=await import('../app/src/main/assets/js/limb.mjs');
 const {inspectSkinnedPose}=await import('../app/src/main/assets/js/skinned-pose-diagnostic.mjs');
 const home=[0,0,0,1],bend=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/2).toArray();
 const key=(time,quaternion)=>({time,transform:{position:[1,0,0],quaternion,scale:[1,1,1]}});
 const state={rig:{bones:[{id:'elbow',restTransform:{quaternion:home}}]},bones:new Map([['elbow',b1]]),
  tracks:new Map([['elbow',{objectId:'elbow',step:true,keyframes:[key(0,home),key(.2,bend),key(.4,home)]}]])};
 b1.quaternion.fromArray(bend);driveVolume(mesh,state);assert.ok(mesh.morphTargetInfluences[0]>0);
 const live=inspectSkinnedPose(mesh);
 b1.quaternion.fromArray(home);driveVolume(mesh,state);assert.equal(mesh.morphTargetInfluences[0],0);
 const isolated=await auditNativeRigKeys(scene,mesh,state);
 assert.equal(isolated.peakTime,.2);
 assert.equal(isolated.peak.stretchedEdges,live.stretchedEdges);
 assert.equal(isolated.peak.maxStretch,live.maxStretch);
 assert.deepEqual(mesh.morphTargetInfluences,[0]);assert.deepEqual(b1.quaternion.toArray(),home);
});
