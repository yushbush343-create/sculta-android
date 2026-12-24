import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {looseChains,secondaryMotion} from '../app/src/main/assets/js/procedural-secondary.mjs';
import {createRig} from '../app/src/main/assets/js/rigging-core.mjs';
import {monster} from '../app/src/main/assets/js/monster.mjs';

const at=p=>({position:p,quaternion:[0,0,0,1],scale:[1,1,1]});
// A rigged mesh with one vertex on each named bone.
function rigged(list){
  const bones=list.map(([id,parentId,position])=>({id,name:id,parentId,restTransform:at(position)})),rig=createRig(bones);
  const made=new Map(bones.map(b=>{const o=new T.Bone();o.name=o.userData.scultaBoneId=b.id;o.position.fromArray(b.restTransform.position);return [b.id,o];}));
  for(const b of bones) if(b.parentId) made.get(b.parentId).add(made.get(b.id));
  const g=new T.BufferGeometry(),n=bones.length;
  g.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(3*n),3));g.setAttribute('normal',new T.Float32BufferAttribute(Float32Array.from({length:3*n},(_,i)=>i%3===2?1:0),3));
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(Uint16Array.from({length:4*n},(_,i)=>i%4?0:i/4),4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(Float32Array.from({length:4*n},(_,i)=>i%4?0:1),4));
  const mesh=new T.SkinnedMesh(g),root=new T.Group();mesh.add(made.get(bones[0].id));root.add(mesh);root.updateMatrixWorld(true);mesh.bind(new T.Skeleton([...made.values()]));
  return {mesh,rig,bones:made};
}
const body=[['Hips',null,[0,1,0]],['Spine','Hips',[0,.3,0]],['LeftUpLeg','Hips',[.1,0,0]],['LeftLeg','LeftUpLeg',[0,-.45,0]],['LeftFoot','LeftLeg',[0,-.45,0]],
  ['LeftArm','Spine',[.2,0,0]],['LeftForeArm','LeftArm',[0,-.3,0]],['LeftHandRing1','LeftForeArm',[0,-.3,0]],['LeftHandRing2','LeftHandRing1',[0,-.05,0]],['Head','Spine',[0,.3,0]]];
const extra=[['Ponytail1','Head',[0,0,-.1]],['Ponytail2','Ponytail1',[0,-.1,0]],['Cape_01','Spine',[0,0,-.1]],['Cape_02','Cape_01',[0,-.2,0]],['Cape_03','Cape_02',[0,-.2,0]]];
const ids=chains=>chains.map(c=>c.map(b=>b.id).join()).sort();

test('custom-named loose chains are found by shape, body bones never',()=>{
  const {mesh,rig,bones}=rigged([...body,...extra]);
  assert.deepEqual(ids(looseChains(mesh,rig)),['Cape_01,Cape_02,Cape_03','Ponytail1,Ponytail2']);
  const tracks=[{objectId:'Hips',keyframes:[0,.5,1].map((time,i)=>({time,transform:at([[0,1,0],[.4,1,0],[0,1,0]][i])}))}];
  const out=secondaryMotion(mesh,bones,rig,tracks,1);
  assert.equal(out.loose.length,5);
  assert.ok(out.tracks.find(t=>t.objectId==='Cape_02').keyframes.some(k=>Math.abs(k.transform.quaternion[3])<.9999),'it swings');
});
test('a part chosen by hand works with any names, branches included; a body bone is refused',()=>{
  const {mesh,rig}=rigged([['b0',null,[0,1,0]],['b1','b0',[0,.3,0]],['b2','b1',[0,0,-.1]],['b3','b2',[.1,-.1,0]],['b4','b2',[-.1,-.1,0]]]);
  assert.deepEqual(looseChains(mesh,rig),[],'nothing is guessed on a rig with no recognised trunk');
  assert.deepEqual(ids(looseChains(mesh,rig,'b1')),['b1,b2','b3','b4']);
  assert.throws(()=>looseChains(mesh,rig,'b0'),/body bone/);
  const human=rigged(body);assert.throws(()=>looseChains(human.mesh,human.rig,'LeftArm'),/body bone/);
});
test('no generated creature has a body bone taken',async()=>{
  for(const kind of ['Hound','Crawler','Spider','Demon','Faceless','Spectre']){
    let made;try{made=await monster({kind,size:100,bulk:100,detail:'mobile'});}catch(error){assert.fail(kind+': '+error.message);}
    const mesh=made.root.getObjectByName('Body'),rig=createRig(made.animation.rigs[0].bones);
    const taken=looseChains(mesh,rig).flat().map(b=>b.name).filter(n=>!/^(left|right)?(tail|tentacle|hem|hair|skirt|ear|antenna|accessory|chain)/i.test(n));
    assert.deepEqual(taken,[],kind);
  }
});
