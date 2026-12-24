import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {baseMesh} from '../app/src/main/assets/js/bases.mjs';
import {outfit,fit,defaults,skinOutfits} from '../app/src/main/assets/js/wardrobe.mjs';
import {bakeCloth,clothMeshes,showCloth,CLOTH_SECONDS} from '../app/src/main/assets/js/cloth-bake.mjs';

const made=(hair='none')=>{
  const mesh=baseMesh({kind:'human',width:100,legs:100,head:100}),root=new T.Group();root.add(mesh);
  return {mesh,root,state:fit(mesh,{...defaults,hair,fabric:'cotton'})};
};
// The body runs forward and back, ending where it began; or only forward.
const run=(mesh,loop=true)=>t=>{mesh.position.z=loop?.6*Math.sin(Math.PI*t):t;mesh.updateMatrixWorld(true);};
const drape=state=>state.parts.map(p=>p.mesh.geometry.attributes.position.array.slice());
const far=(a,b)=>Math.max(...a.map((x,n)=>x.reduce((m,v,i)=>Math.max(m,Math.abs(v-b[n][i])),0)));

test('two bakes of one clip are identical, the cloth moves, and the live cloth is left alone',()=>{
  const {mesh,state}=made('cards'),live=drape(state);
  const one=bakeCloth(mesh,state,run(mesh),2),two=bakeCloth(mesh,state,run(mesh),2);
  assert.equal(one.frames.length,61);
  assert.deepEqual(one,two);
  assert.ok(far(one.frames[0],one.frames[15])>.02,'cloth moved');
  run(mesh)(0);assert.ok(far(drape(state),live)<1e-6);
});
test('a looping clip ends where it starts; a one-way clip does not',()=>{
  const {mesh,state}=made(),loop=bakeCloth(mesh,state,run(mesh),2),once=bakeCloth(mesh,state,run(mesh,false),2);
  assert.equal(loop.loop,true);assert.ok(far(loop.frames[0],loop.frames.at(-1))<1e-6);
  assert.equal(once.loop,false);assert.ok(far(once.frames[0],once.frames.at(-1))>.01);
  assert.equal(bakeCloth(mesh,state,run(mesh),CLOTH_SECONDS+1),null);
});
test('the drape at a time does not depend on the frames drawn before it',()=>{
  const {mesh,state}=made('curves'),pose=run(mesh),baked=bakeCloth(mesh,state,pose,2);
  const at=times=>{for(const t of times){pose(t);showCloth(mesh,state,baked,t);}return drape(state);};
  assert.ok(far(at([1.3]),at(Array.from({length:79},(_,i)=>i/60)))<=1e-6);
});
test('exported morph targets put every vertex where the editor shows it',()=>{
  const {mesh,state}=made('cards'),pose=run(mesh),baked=bakeCloth(mesh,state,pose,1);
  const shown=[10,30].map(k=>{pose(baked.times[k]);showCloth(mesh,state,baked,baked.times[k]);mesh.updateMatrixWorld(true);
    return state.parts.map(p=>{const a=p.mesh.geometry.attributes.position,v=new T.Vector3();return Array.from({length:a.count},(_,i)=>v.fromBufferAttribute(a,i).applyMatrix4(p.mesh.matrix).toArray()).flat();});});
  const out=clothMeshes(mesh,state,baked,pose);
  assert.equal(outfit(mesh),undefined,'the live parts are out of the scene');
  skinOutfits(mesh,out.parts)();
  const mixer=new T.AnimationMixer(mesh);mixer.clipAction(new T.AnimationClip('c',-1,out.tracks)).setLoop(T.LoopOnce).play().clampWhenFinished=true;
  [10,30].forEach((k,n)=>{
    mixer.setTime(baked.times[k]);
    mesh.children.filter(c=>c.morphTargetInfluences).forEach((copy,part)=>{
      const {position}=copy.geometry.attributes,morphs=copy.geometry.morphAttributes.position,v=new T.Vector3(),want=shown[n][part];
      let worst=0;
      for(let i=0;i<position.count;i++){
        v.fromBufferAttribute(position,i);
        copy.morphTargetInfluences.forEach((w,m)=>{if(w) v.addScaledVector(new T.Vector3().fromBufferAttribute(morphs[m],i),w);});
        worst=Math.max(worst,Math.hypot(v.x-want[3*i],v.y-want[3*i+1],v.z-want[3*i+2]));
      }
      assert.ok(worst<=1e-4,'key '+k+' part '+part+': '+worst);
    });
  });
  out.undo();
  assert.equal(outfit(mesh),state);
});
