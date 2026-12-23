import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {faces} from '../app/src/main/assets/js/morph.mjs';
import {createAnimationTrack} from '../app/src/main/assets/js/animation-core.mjs';
import {captureAnimation,applyAnimation,channelReport} from '../app/src/main/assets/js/animation-file.mjs';
import {serializeAnimationDocument,parseAnimationDocument} from '../app/src/main/assets/js/animation-document.mjs';

const EPS=1e-5; // fixed before implementation
const pose=x=>({position:[x,0,0],quaternion:[0,0,0,1],scale:[1,1,1]});

function scene(){
  const root=new T.Group(),box=new T.Mesh(),face=new T.Mesh();
  box.name='Box';face.name='Face';
  box.userData.scultaAnimationId='obj-box';face.userData.scultaAnimationId='obj-face';
  face.morphTargetDictionary={Smile:0,Blink:1};face.morphTargetInfluences=[0,0];
  root.add(box,face);
  faces.set(face,{active:0,recipes:[1,2].map(()=>['custom',1,.5,1,[0,0,0]]),
    clips:[{name:'Talk',step:false,keyframes:[{time:0,values:[0,1]},{time:1,values:[.25,.5]}]},{name:'Idle',keyframes:[]}]});
  const rig={bones:[{id:'root',name:'Root',parentId:null,restTransform:pose(0)}],rootId:'root'};
  const bone=new T.Bone();bone.name='Root';
  const view={modelRoot:root,importedClips:[],importedClip:0,animationCurrentTime:0,
    animationTracks:new Map([['obj-box',createAnimationTrack('obj-box',[{time:0,transform:pose(1)},{time:1,transform:pose(2)}])]]),
    riggedMeshes:new Map(),
    animationObjectId:o=>o.userData.scultaAnimationId||null,
    exportAnimationState(){return {tracks:[...this.animationTracks.values()],currentTime:0,rigs:[...this.riggedMeshes].map(([m,s])=>
      ({meshObjectId:this.animationObjectId(m),bones:s.rig.bones,tracks:[...s.tracks.values()]}))};},
    seekAnimation(){}};
  view.riggedMeshes.set(face,{rig,bones:new Map([['root',bone]]),
    tracks:new Map([['root',createAnimationTrack('root',[{time:.5,transform:pose(3)}])]])});
  return {view,box,face,bone};
}
const snapshot=view=>JSON.stringify([view.exportAnimationState(),[...view.modelRoot.children].map(m=>faces.get(m)?.clips)]);

test('object, bone and morph keys survive save, edit and load; undo restores',()=>{
  const {view,face}=scene();
  const {doc,skipped}=captureAnimation(view);
  assert.equal(skipped,0);
  assert.deepEqual(doc.morphTracks.map(t=>t.morphId),['Smile','Blink']);
  const text=serializeAnimationDocument(doc),saved=snapshot(view);
  view.animationTracks=new Map();
  view.riggedMeshes.get(face).tracks=new Map();
  faces.get(face).clips[0].keyframes=[{time:0,values:[1,1]}];
  const edited=snapshot(view);
  const {undo}=applyAnimation(view,parseAnimationDocument(text));
  assert.equal(snapshot(view),saved);
  assert.equal(faces.get(face).clips[1].name,'Idle');
  undo();
  assert.equal(snapshot(view),edited);
});

test('morph tracks with their own times are merged onto one facial timeline',()=>{
  const {view,face}=scene(),{doc}=captureAnimation(view);
  doc.morphTracks=[{objectId:'obj-face',morphId:'Blink',keyframes:[{time:0,value:0},{time:2,value:1}]},
    {objectId:'obj-face',morphId:'Smile',keyframes:[{time:1,value:.5}]}];
  applyAnimation(view,doc);
  const keys=faces.get(face).clips[0].keyframes;
  assert.deepEqual(keys.map(k=>k.time),[0,1,2]);
  [[.5,0],[.5,.5],[.5,1]].forEach((v,i)=>v.forEach((x,j)=>assert.ok(Math.abs(keys[i].values[j]-x)<=EPS)));
});

test('a document that does not fit is refused and changes nothing',()=>{
  const {view}=scene(),{doc}=captureAnimation(view),before=snapshot(view);
  const bad=change=>{const d=structuredClone(doc);change(d);assert.throws(()=>applyAnimation(view,d));assert.equal(snapshot(view),before);};
  bad(d=>{d.animationTracks[0].objectId='gone';});
  bad(d=>{d.bones[0].rest.position=[9,0,0];});
  bad(d=>{d.morphTracks[0].morphId='Frown';});
  bad(d=>{d.morphTracks[1].keyframes[0].value=2;});
  bad(d=>{d.morphTracks[1].step=true;});
});

test('undo is refused after keys change again, and lost targets are counted',()=>{
  const {view,box}=scene(),{doc}=captureAnimation(view);
  const {undo}=applyAnimation(view,doc);
  view.animationTracks.set('obj-box',createAnimationTrack('obj-box',[{time:0,transform:pose(7)}]));
  assert.throws(undo,/changed/);
  box.removeFromParent();
  assert.equal(captureAnimation(view).skipped,1);
});

test('keys that override an imported clip are named',()=>{
  const {view,box,bone}=scene();
  view.modelRoot.add(bone);
  view.importedClips=[new T.AnimationClip('walk',1,[new T.VectorKeyframeTrack(box.uuid+'.position',[0],[0,0,0]),
    new T.QuaternionKeyframeTrack(bone.uuid+'.quaternion',[0],[0,0,0,1])])];
  assert.deepEqual(channelReport(view).overridden.sort(),['Box.position ← object keys','Root.quaternion ← rig keys']);
  view.importedClips[0].name='Sequence: walk';
  assert.ok(channelReport(view).suppressed.includes('Box.position'));
  assert.equal(channelReport(view).overridden.length,0);
});
