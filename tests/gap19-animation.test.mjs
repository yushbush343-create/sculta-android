import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {sealAddon,createAddonRegistry,createMacroRecorder} from '../app/src/main/assets/js/gap19-sdk.mjs';
import * as hostModule from '../app/src/main/assets/js/gap19-host.mjs';
import {sampleAnimationTrack} from '../app/src/main/assets/js/animation-core.mjs';
const transform=(offset=[0,0,0],rotation=[0,0,0,1],scale=[1,1,1])=>({offset,rotation,scale});
const keys=()=>[{time:0,...transform()},{time:1,...transform([0,1,0],[0,0,1,0],[1,2,1])},{time:2,...transform()}];
const manifest=(keysOverride=keys())=>({schema:1,sdk:1,id:'example.bounce',version:'1.0.0',name:'Bounce',permissions:{'animation.edit':'Add an object transform track'},dependencies:{},operators:[{id:'run',label:'Bounce',steps:[{op:'animation-track',keys:keysOverride}]}],nodes:[]});
const context=()=>({root:'scene',target:'target',parent:'parent',trackId:'motion-id',time:.5,position:[3,2,1],quaternion:[0,0,0,1],scale:[2,3,4]});
async function install(r,m=manifest()) {
 const token=await r.prepare(await sealAddon(m));r.install(token,{confirmDigest:token.sha256,grant:Object.keys(m.permissions)});
}
test('preview plans bounded local transform keys without mutating the scene',async()=>{
 const r=createAddonRegistry(),m=manifest(),state=context();await install(r,m);
 let applied=0;
 const host={animationSnapshot:()=>state,animationApply:(track,before)=>{applied++;assert.deepEqual(before,state);return track;}};
 const p=r.preview(m.id,'run',state,host);
 assert.equal(applied,0);assert.equal(p.animation.objectId,'motion-id');
 assert.deepEqual(p.animation.keyframes[1].transform,{position:[3,3,1],quaternion:[0,0,1,0],scale:[2,6,4]});
 assert.deepEqual(sampleAnimationTrack(r.commit(p,host),.5).position,[3,2.5,1]);assert.equal(applied,1);
});
test('requires exact reviewed permission and rejects ambiguous, excessive or unsafe recipes',async()=>{
 const m=manifest();
 await assert.rejects(sealAddon({...m,permissions:{'scene.transform':'Move'}}),/permission/i);
 for(const invalid of [
   [{time:0,...transform()}],
   [{time:0,...transform()},{time:0,...transform()}],
   [{time:1,...transform()},{time:2,...transform()}],
   [{time:0,...transform()},{time:1,...transform([Infinity,0,0])}],
   [{time:0,...transform()},{time:1,...transform([0,0,0],[0,0,0,0])}],
   [{time:0,...transform()},{time:1,...transform([0,0,0],[0,0,0,1],[-1,1,1])}],
   [{time:0,...transform()},{time:61,...transform()}],
   [{time:0,...transform()},{time:1,...transform()},{time:1+1e-10,...transform()}],
   [...Array.from({length:33},(_,i)=>({time:i,...transform()}))],
 ])await assert.rejects(sealAddon(manifest(invalid)));
 const r=createAddonRegistry();await install(r);
 assert.throws(()=>r.preview(m.id,'run',{...context(),position:[10000,10000,0]},{}),/bound/i);
 await assert.rejects(sealAddon({...m,permissions:{...m.permissions,'scene.transform':'Move'},operators:[{id:'run',label:'Mix',steps:[m.operators[0].steps[0],{op:'move',values:[1,0,0]}]}]}),/single|mix/i);
 const rec=createMacroRecorder();rec.start();assert.throws(()=>rec.record(m.operators[0].steps[0]),/record|group/i);
});
test('animation plans cannot commit after timeline, selection, consent or cancellation changes',async()=>{
 const r=createAddonRegistry(),m=manifest();await install(r,m);const original=context();let state=original,applied=0;
 const host={animationSnapshot:()=>state,animationApply:()=>{applied++;}};
 let p=r.preview(m.id,'run',original,host);state={...original,time:.6};assert.throws(()=>r.commit(p,host),/animation|scene|stale/i);
 state=original;p=r.preview(m.id,'run',original,host);const abort=new AbortController();
 assert.throws(()=>r.commit(p,{...host,animationSnapshot:()=>{abort.abort();return state;}},abort.signal),/cancel/i);
 p=r.preview(m.id,'run',original,host);assert.throws(()=>r.commit(p,{...host,animationSnapshot:()=>{r.revoke(m.id,'animation.edit');return state;}}),/stale|permission/i);assert.equal(applied,0);
});
function editorFixture(){
 const root=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial()),other=mesh.clone();root.add(mesh,other);mesh.position.set(3,2,1);mesh.scale.set(2,3,4);
 const view={modelRoot:root,selectedObject:mesh,componentMode:'object',modifierStacks:new Map(),riggedMeshes:new Map(),animationTracks:new Map(),importedClips:[],animationCurrentTime:.5,animationPlaying:false,editHistory:[],hasEdits:false,
  trimEditHistory(){},onEditChange(){},describeEditState(){return{};},onAnimationChange(){},describeAnimation(){return{};}};
 return {root,mesh,other,view};
}
test('real mesh and track are edited once, main history restores exact prior pose and playback',async()=>{
 const {mesh,other,view}=editorFixture(),r=createAddonRegistry();await install(r);
 const snap=hostModule.snapshotAddonAnimation(view),host={animationSnapshot:()=>hostModule.snapshotAddonAnimation(view),animationApply:(track,before)=>hostModule.applyAddonAnimation(view,track,before)};
 assert.equal(view.animationTracks.size,0);assert.equal(mesh.userData.scultaAnimationId,undefined);
 r.commit(r.preview('example.bounce','run',snap,host),host);
 assert.equal(view.editHistory.length,1);assert.equal(view.animationTracks.size,1);assert.equal(mesh.userData.scultaAnimationId,snap.trackId);
 assert.deepEqual(mesh.position.toArray(),[3,2.5,1]);assert.deepEqual(other.position.toArray(),[0,0,0]);
 assert.throws(()=>host.animationSnapshot(),/track|animation/i);
 const entry=view.editHistory.pop(),inverse=hostModule.swapAddonAnimationHistory(view,entry);
 assert.equal(view.animationTracks.size,0);assert.deepEqual(mesh.position.toArray(),[3,2,1]);assert.deepEqual(mesh.scale.toArray(),[2,3,4]);
 view.animationCurrentTime=1;
 const undo=hostModule.swapAddonAnimationHistory(view,inverse);
 assert.deepEqual(mesh.position.toArray(),[3,3,1]);assert.deepEqual(mesh.scale.toArray(),[2,6,4]);assert.equal(view.animationTracks.size,1);
 view.animationTracks.get(snap.trackId).keyframes[1].transform.position[1]=9;
 assert.throws(()=>hostModule.swapAddonAnimationHistory(view,undo),/track|changed|stale/i);assert.equal(view.animationTracks.get(snap.trackId).keyframes[1].transform.position[1],9);
});
test('native host disallows duplicate track IDs, active playback, rig and hierarchy conflicts',()=>{
 const {mesh,other,view}=editorFixture();
 mesh.userData.scultaAnimationId=other.userData.scultaAnimationId='duplicate';
 assert.throws(()=>hostModule.snapshotAddonAnimation(view),/duplicate|ambiguous/i);
 delete other.userData.scultaAnimationId;
 view.animationPlaying=true;assert.throws(()=>hostModule.snapshotAddonAnimation(view),/pause|playback|animation/i);view.animationPlaying=false;
 view.importedClips=[{}];assert.throws(()=>hostModule.snapshotAddonAnimation(view),/clip|animation/i);view.importedClips=[];
 mesh.add(new THREE.Object3D());assert.throws(()=>hostModule.snapshotAddonAnimation(view),/standalone|hierarchy/i);
});

test('motion recipes refuse changing coordinate frames or an animated ancestor after preview',()=>{
 const {mesh,root,view}=editorFixture(),group=new THREE.Group();root.add(group);
 const before=hostModule.snapshotAddonAnimation(view);group.add(mesh);
 assert.notEqual(hostModule.snapshotAddonAnimation(view).parent,before.parent);
 group.userData.scultaAnimationId='parent-motion';view.animationTracks.set('parent-motion',{objectId:'parent-motion',keyframes:[]});
 assert.throws(()=>hostModule.snapshotAddonAnimation(view),/parent|ancestor|hierarchy/i);
});

test('final native timeline detects independently edited track before undo, while unrelated tracks remain untouched',async()=>{
 const {view,mesh,other}=editorFixture(),r=createAddonRegistry();await install(r);
 const unrelated={objectId:'another',keyframes:[{time:0,transform:{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}}]};
 other.userData.scultaAnimationId='another';view.animationTracks.set('another',unrelated);
 const host={animationSnapshot:()=>hostModule.snapshotAddonAnimation(view),animationApply:(track,before)=>hostModule.applyAddonAnimation(view,track,before)};
 const p=r.preview('example.bounce','run',host.animationSnapshot(),host);r.commit(p,host);
 const entry=view.editHistory.at(-1);hostModule.swapAddonAnimationHistory(view,entry);assert.equal(view.animationTracks.get('another'),unrelated);assert.equal(view.animationTracks.size,1);
});
