import test from 'node:test';
import assert from 'node:assert/strict';
import {getGap5Fixtures} from './fixtures/gap5-fixtures.mjs';
import {worldRestMatrices,validateSkinBinding} from '../app/src/main/assets/js/rig-contract.mjs';
import {autoRigCreature} from '../app/src/main/assets/js/creature-autorig.mjs';
import {fitCreatureLandmarks,verifyLandmarkFit} from '../app/src/main/assets/js/ai-character-fit.mjs';
const fixtures=getGap5Fixtures();
for(const template of ['quadruped','spider'])test(template+' fits actual contact clusters and reduces foot landmark distance versus box template',()=>{
 const fixture=fixtures[template],base=autoRigCreature(fixture.mesh,{template});
 assert.ok(base.ok);
 const fit=fitCreatureLandmarks(fixture.mesh,template,base.value.extension.landmarks);
 assert.equal(fit.accepted,true,JSON.stringify(fit));
 const groundTruth=Object.fromEntries(fixture.rig.bones.map((b,i)=>[b.id,worldRestMatrices(fixture.rig)[i].slice(12,15)]));
 const error=landmarks=>Object.keys(landmarks).filter(id=>id.endsWith('_foot')).reduce((sum,id)=>sum+Math.hypot(...landmarks[id].map((x,i)=>x-groundTruth[id][i])),0);
 assert.ok(error(fit.joints)<error(base.value.extension.landmarks)*.55);
 const fitted=autoRigCreature(fixture.mesh,{template,manualLandmarks:fit.joints});
 assert.ok(fitted.ok);assert.ok(validateSkinBinding(fitted.value.binding,fitted.value.rig).ok);
 assert.equal(fitted.value.verification.wrongSideVertices,0);
 assert.equal(fitted.value.verification.disconnectedBones,0);
 console.log(template,{old:error(base.value.extension.landmarks),new:error(fit.joints),contacts:fit.metrics.contacts});
});
test('ambiguous ungrounded geometry and nonfinite/manual out-of-bounds joints do not receive false fit confidence',()=>{
 const a=fixtures.quadruped,base=autoRigCreature(a.mesh,{template:'quadruped'}).value.extension.landmarks;
 const degenerate={positions:Float32Array.from([0,0,0,0,1,0,0,0,1])};
 assert.equal(fitCreatureLandmarks(degenerate,'quadruped',base).accepted,false);
 const slab=[];for(let z=0;z<=20;z++)for(let x=0;x<=8;x++)for(let y of [0,1])slab.push(x/8-.5,y,z/10-1);
 assert.equal(fitCreatureLandmarks({positions:Float32Array.from(slab)},'quadruped',base).accepted,false);
 assert.throws(()=>verifyLandmarkFit(a.mesh,base,{fl_foot:[999,0,0]}),/bounds/i);
 assert.throws(()=>verifyLandmarkFit(a.mesh,base,{garbage:[0,0,0]}),/unknown/i);
 const moved=verifyLandmarkFit(a.mesh,base,{fl_foot:[.2,.04,.4]});
 assert.deepEqual(moved.fl_foot,[.2,.04,.4]);
});
test('AI editor proposal returns geometry measurements and editable overrides, rather than fixed template joints',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js'),{proposeRig}=await import('../app/src/main/assets/js/ai-character.mjs');
 for(const template of ['quadruped','spider']){
  const {mesh}=fixtures[template],g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(mesh.positions,3));g.setIndex(new T.BufferAttribute(mesh.indices,1));
  const selected=new T.Mesh(g),initial=proposeRig(selected,{type:'creature',template});
  assert.equal(initial.public.fit.accepted,true);assert.equal(initial.public.fit.contacts,template==='spider'?8:4);
  const id=template==='spider'?'leg1.L_foot':'fl_foot',p=initial.public.joints[id].slice();p[1]+=.01;
  const changed=proposeRig(selected,{type:'creature',template,landmarks:JSON.stringify({[id]:p})});
  assert.deepEqual(changed.public.joints[id],p);assert.equal(changed.public.verification.wrongSideVertices,0);
  assert.throws(()=>proposeRig(selected,{type:'creature',template,landmarks:'{"unknown":[0,0,0]}'}),/unknown/i);
 }
});
