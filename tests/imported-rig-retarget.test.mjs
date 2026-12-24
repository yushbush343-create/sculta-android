import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createRig} from '../app/src/main/assets/js/rigging-core.mjs';
import {retargetViewportRig} from '../app/src/main/assets/js/gap5-rig-host.mjs';
import {extractImportedRetargetSource} from '../app/src/main/assets/js/gap15-imported-rig.mjs';
function fixture(){
 const root=new T.Group(),source=new T.SkinnedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial());source.name='ThirdParty';root.add(source);source.position.set(2,0,0);
 const hips=new T.Bone(),head=new T.Bone();hips.name='hips';head.name='head';head.position.y=1;hips.add(head);source.add(hips);root.updateMatrixWorld(true);
 source.bind(new T.Skeleton([hips,head]));
 const position=new T.VectorKeyframeTrack(hips.uuid+'.position',[0,.437,1],[0,0,0,0,0,1,0,0,2]);
 const turn=new T.QuaternionKeyframeTrack(head.uuid+'.quaternion',[0,1],[0,0,0,1,0,0,Math.SQRT1_2,Math.SQRT1_2]);
 const clip=new T.AnimationClip('Walk',1,[position,turn]);
 return {root,source,hips,head,clip};
}
test('conventional imported skin source derives rest from inverse bind, not currently posed joints, and samples separate TRS',()=>{
 const f=fixture();f.hips.position.z=8;f.head.quaternion.setFromAxisAngle(new T.Vector3(1,0,0),.9);f.root.updateMatrixWorld(true);
 const data=extractImportedRetargetSource(f.root,f.source,f.clip,{sampleRate:30});
 assert.deepEqual(data.rig.bones.map(b=>b.name),['hips','head']);assert.deepEqual(data.rig.bones[0].restTransform.position,[0,0,0]);
 assert.ok(data.tracks[0].keyframes.some(k=>k.time===f.clip.tracks[0].times[1]));
 assert.deepEqual(data.tracks[0].keyframes.at(-1).transform.position,[0,0,2]);assert.ok(Math.abs(data.tracks[1].keyframes.at(-1).transform.quaternion[2]-Math.SQRT1_2)<1e-6);
 assert.equal(f.hips.position.z,8);assert.ok(Math.abs(f.head.quaternion.x-Math.sin(.45))<1e-6);
});
test('malformed/nonlocal imported skeleton or duplicate bone tracks fail, not silently approximate',()=>{
 const f=fixture();f.source.skeleton.boneInverses[0].elements[0]=NaN;assert.throws(()=>extractImportedRetargetSource(f.root,f.source,f.clip),/inverse bind/i);
 const g=fixture();g.clip.tracks.push(g.clip.tracks[0].clone());assert.throws(()=>extractImportedRetargetSource(g.root,g.source,g.clip),/duplicate/i);
});
test('live target editable rig receives a conventional imported source animation without binding source to editor',()=>{
 const f=fixture(),target=new T.Mesh();target.name='Target';f.root.add(target);
 const rig=createRig([{id:'hips',position:[0,0,0]},{id:'head',parentId:'hips',position:[0,2,0]}]);const state={rig,tracks:new Map()};
 const view={modelRoot:f.root,selectedObject:target,riggedMeshes:new Map([[target,state]]),importedClips:[f.clip],componentMode:'object',finishWeightPaint(){},seekAnimation(){},animationCurrentTime:0};
 const result=retargetViewportRig(view,{sourceMeshId:f.source.uuid,clipIndex:0});assert.equal(result.mappedCount,2);assert.equal(result.sourceClip,'Walk');assert.equal(view.riggedMeshes.has(f.source),false);
 assert.deepEqual(state.tracks.get('hips').keyframes.at(-1).transform.position,[0,0,4]);
});
