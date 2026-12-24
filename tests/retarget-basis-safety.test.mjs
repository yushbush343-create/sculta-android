import test from 'node:test';
import assert from 'node:assert/strict';
import {createRig} from '../app/src/main/assets/js/rigging-core.mjs';
import {buildRetargetMap,retargetPose,retargetClip,previewRetarget,compareLiveVsBaked} from '../app/src/main/assets/js/retarget.mjs';
import {quatFromAxisAngle} from '../app/src/main/assets/js/rig-contract.mjs';
const tr=(position=[0,0,0],quaternion=[0,0,0,1])=>({position,quaternion,scale:[1,1,1]});
function fixture(){
 const src=createRig([{id:'hips',restTransform:tr([0,0,0])},{id:'head',parentId:'hips',restTransform:tr([0,0,1])}]);
 const dst=createRig([{id:'hips',restTransform:tr([0,0,0])},{id:'head',parentId:'hips',restTransform:tr([0,2,0])}]);
 const basisCorrection=quatFromAxisAngle([1,0,0],-Math.PI/2),map=buildRetargetMap(src,dst,{scaleRatio:2}).value;
 const pose={hips:tr([.5,1,2])};const tracks=[{objectId:'hips',keyframes:[{time:0,transform:tr()},{time:1,transform:pose.hips}]}];
 return {src,dst,map,pose,tracks,basisCorrection};
}
const close=(a,b)=>assert.ok(Math.hypot(...a.map((v,i)=>v-b[i]))<1e-6,`${a} != ${b}`);
test('basis correction rotates root translation before scaling or in-place projection and previews correct displacement',()=>{
 const {src,dst,map,pose,tracks,basisCorrection}=fixture(),options={basisCorrection};
 for(const [rootPolicy,want] of [['scaled',[1,4,-2]],['preserveSource',[.5,2,-1]],['inPlace',[0,4,0]],['none',[0,0,0]]]){
  const live=retargetPose(src,dst,pose,map,{...options,rootPolicy});assert.equal(live.ok,true);close(live.value.hips.position,want);
  const baked=retargetClip(src,dst,tracks,map,{...options,rootPolicy});assert.equal(baked.ok,true);close(baked.value.tracks.find(t=>t.objectId==='hips').keyframes.at(-1).transform.position,want);
  const cmp=compareLiveVsBaked(src,dst,tracks,baked.value.tracks,map,{...options,rootPolicy});assert.equal(cmp.ok,true);assert.ok(cmp.value.maxPosError<1e-6);
 }
 const preview=previewRetarget(src,dst,tracks,map,options);assert.equal(preview.ok,true);assert.ok(preview.value.maxEndpointError<1e-6,JSON.stringify(preview.value));
});
test('stale, duplicate, root-mismatched maps and malformed basis reject safely',()=>{
 const {src,dst,map,pose,tracks}=fixture();
 for(const bad of [{...map,mappings:[...map.mappings,{sourceId:'ghost',targetId:'hips'}]},{...map,mappings:[...map.mappings,map.mappings[0]]},{...map,targetRootId:'head'},{...map,scaleRatio:-2}]){
  assert.equal(retargetPose(src,dst,pose,bad).ok,false);assert.equal(retargetClip(src,dst,tracks,bad).ok,false);assert.equal(previewRetarget(src,dst,tracks,bad).ok,false);
 }
 for(const basisCorrection of [[0,0,0,0],[0,0,0,Infinity],[],null])assert.equal(retargetPose(src,dst,pose,map,{basisCorrection}).ok,basisCorrection===null);
 assert.equal(retargetPose(src,dst,pose,map,{rootPolicy:'typo'}).ok,false);
 assert.equal(retargetPose(src,dst,pose,map,{scaleRatio:-1}).ok,false);
});
test('invalid hierarchy and malformed source tracks return structured failures; huge bake rejected before sampling',()=>{
 const {src,dst,map,pose,tracks}=fixture();
 const broken={bones:[...src.bones,{id:'loop',parentId:'loop',restTransform:tr()}]};
 assert.equal(buildRetargetMap(broken,dst).ok,false);assert.equal(retargetPose(broken,dst,pose,map).ok,false);
 const invalidTrack=[{objectId:'ghost',keyframes:tracks[0].keyframes}];
 assert.equal(retargetClip(src,dst,invalidTrack,map).ok,false);assert.equal(previewRetarget(src,dst,invalidTrack,map).ok,false);
 const long=[{...tracks[0],keyframes:[tracks[0].keyframes[0],{...tracks[0].keyframes[1],time:3600}]}];
 assert.equal(retargetClip(src,dst,long,map,{sampleRate:120}).ok,false);
 assert.equal(previewRetarget(src,dst,tracks,map,{sampleCount:1e8}).ok,false);
 assert.equal(compareLiveVsBaked(src,dst,tracks,tracks,map,{sampleCount:Infinity}).ok,false);
});

test('live retarget host copies selected source rig motion onto selected target only, refuses overwrite unless explicit',async()=>{
 const {src,dst,tracks,basisCorrection}=fixture();
 const {retargetViewportRig}=await import('../app/src/main/assets/js/gap5-rig-host.mjs');
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const scene=new T.Group(),source=new T.Mesh(),target=new T.Mesh();source.name='Source rig';target.name='Target rig';scene.add(source,target);
 const srcState={rig:src,tracks:new Map(tracks.map(t=>[t.objectId,t]))};
 const dstState={rig:dst,tracks:new Map()};const calls=[];
 const viewport={modelRoot:scene,selectedObject:target,riggedMeshes:new Map([[source,srcState],[target,dstState]]),componentMode:'object',
  finishWeightPaint(){calls.push('finish');},seekAnimation(t){calls.push(t);},animationCurrentTime:.45,hasEdits:false};
 const args={sourceMeshId:source.uuid,basisCorrection,scaleRatio:2};
 const reply=retargetViewportRig(viewport,args);assert.equal(reply.targetMeshId,target.uuid);assert.equal(dstState.tracks.size,2);assert.equal(reply.frameCount,31);
 close(dstState.tracks.get('hips').keyframes.at(-1).transform.position,[1,4,-2]);assert.deepEqual([...srcState.tracks.values()],tracks);assert.equal(viewport.hasEdits,true);
 assert.deepEqual(calls,['finish',0]);assert.throws(()=>retargetViewportRig(viewport,args),/already.*tracks/i);
 assert.throws(()=>retargetViewportRig(viewport,{...args,sourceMeshId:target.uuid}),/different/i);
 const before=dstState.tracks;viewport.seekAnimation=()=>{throw Error('test seek failure')};
 assert.throws(()=>retargetViewportRig(viewport,{...args,replace:true}),/test seek failure/);assert.equal(dstState.tracks,before);
});

if(process.env.RETARGET_FBX_FIXTURE){
 const {src,dst,map,tracks,basisCorrection}=fixture();
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {binaryFbx}=await import('../app/src/main/assets/js/binary-fbx.mjs');
 const {writeFileSync}=await import('node:fs');
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,2,0],3));g.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,1],2));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,0,0,0,0,1,0,0,0],4));g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));g.computeVertexNormals();
 const m=new T.SkinnedMesh(g,new T.MeshStandardMaterial());m.name='TargetMesh';const bones=new Map();
 for(const b of dst.bones){const bone=new T.Bone();bone.name=b.id;bone.position.fromArray(b.restTransform.position);bone.quaternion.fromArray(b.restTransform.quaternion);bones.set(b.id,bone);(bones.get(b.parentId)??m).add(bone);}
 m.updateMatrixWorld(true);m.bind(new T.Skeleton([...bones.values()]));
 const baked=retargetClip(src,dst,tracks,map,{basisCorrection});assert.equal(baked.ok,true);
 const keys=baked.value.tracks.flatMap(track=>['position','quaternion','scale'].map(property=>new (property==='quaternion'?T.QuaternionKeyframeTrack:T.VectorKeyframeTrack)(bones.get(track.objectId).uuid+'.'+property,track.keyframes.map(k=>k.time),track.keyframes.flatMap(k=>k.transform[property]))));
 writeFileSync(process.env.RETARGET_FBX_FIXTURE,binaryFbx(m,[new T.AnimationClip('BasisRetarget',1,keys)]));
}

test('retarget preserves exact off-grid stepped timing and bounded cubic authored keys',async()=>{
 const {src,dst,map,basisCorrection}=fixture(),{sampleAnimationTrack}=await import('../app/src/main/assets/js/animation-core.mjs');
 const stepped=[{objectId:'hips',step:true,keyframes:[{time:0,transform:tr()},{time:.437,transform:tr([0,0,1])},{time:1,transform:tr([0,0,1])}]}];
 const result=retargetClip(src,dst,stepped,map,{basisCorrection,sampleRate:10});assert.equal(result.ok,true);
 const track=result.value.tracks.find(t=>t.objectId==='hips');assert.equal(track.step,true);
 assert.ok(track.keyframes.some(k=>k.time===.437));close(sampleAnimationTrack(track,.4369).position,[0,0,0]);close(sampleAnimationTrack(track,.437).position,[0,2,0]);
 const cubic=[{objectId:'hips',keyframes:[{time:0,ease:[.15,.9,.6,1],transform:tr()},{time:.437,transform:tr([0,0,1])},{time:1,transform:tr([0,0,0])}]}];
 const curve=retargetClip(src,dst,cubic,map,{basisCorrection,sampleRate:30});assert.equal(curve.ok,true);
 const baked=curve.value.tracks.find(t=>t.objectId==='hips');assert.ok(baked.keyframes.some(k=>k.time===.437));
 const metrics=compareLiveVsBaked(src,dst,cubic,curve.value.tracks,map,{basisCorrection,sampleCount:61});assert.equal(metrics.ok,true);assert.ok(metrics.value.maxPosError<.015,JSON.stringify(metrics.value));
});

test('retarget mixed stepped ancestor plus smooth descendant does not smear the jump over a frame',async()=>{
 const {src,dst,map,basisCorrection}=fixture(),{sampleAnimationTrack}=await import('../app/src/main/assets/js/animation-core.mjs');
 const tracks=[{objectId:'hips',step:true,keyframes:[{time:0,transform:tr()},{time:.437,transform:tr([0,0,1])}]},{objectId:'head',keyframes:[{time:0,transform:tr([0,0,1])},{time:1,transform:tr([0,0,1],quatFromAxisAngle([0,0,1],.5))}]}];
 const baked=retargetClip(src,dst,tracks,map,{basisCorrection,sampleRate:10});assert.equal(baked.ok,true);
 const root=baked.value.tracks.find(t=>t.objectId==='hips');assert.equal(root.step,undefined);
 close(sampleAnimationTrack(root,.4369).position,[0,0,0]);close(sampleAnimationTrack(root,.437).position,[0,2,0]);
});
