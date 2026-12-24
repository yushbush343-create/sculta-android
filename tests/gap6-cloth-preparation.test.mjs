import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {baseMesh} from '../app/src/main/assets/js/bases.mjs';
import {fit,defaults,capture} from '../app/src/main/assets/js/wardrobe.mjs';
import * as cloth from '../app/src/main/assets/js/cloth-bake.mjs';

function fixture(loop=true){
  const mesh=baseMesh({kind:'human',width:100,legs:100,head:100}),root=new T.Group();root.add(mesh);
  const state=fit(mesh,{...defaults,hair:'none',fabric:'cotton'}),track={keyframes:[{time:0},{time:0.4}]},rig={tracks:new Map([['root',track]])};
  const pose=t=>{mesh.position.z=loop?.3*Math.sin(2*Math.PI*t/.4):t;mesh.updateMatrixWorld(true);};
  const view={modelRoot:root,riggedMeshes:new Map([[mesh,rig]]),animationTracks:new Map(),springTime:()=>.4,applyAnimationPose:pose,animationCurrentTime:.1,animationStartedAt:0};
  pose(.1);
  return {mesh,root,state,rig,pose,view};
}
const live=({mesh,state})=>({position:mesh.position.toArray(),time:state.time,accumulator:state.accumulator,
 particles:state.parts.map(p=>({points:p.points.map(v=>v.toArray()),previous:p.previous.map(v=>v.toArray()),last:p.last.elements.slice(),geometry:p.mesh.geometry.attributes.position.array.slice()}))});
const one={stepLimit:1};
function slice(view){return cloth.prepareClothPlayback(view,one);}
function finish(view){
 let result,steps=0;
 do{result=slice(view);assert.ok(++steps<200,'preparation terminates');}while(result.pending);
 return steps;
}

test('cold playback advances only a bounded slice and leaves the live pose and particle velocities unchanged between frames',()=>{
 const f=fixture();const before=live(f);let count=0;const pose=f.view.applyAnimationPose;
 f.view.applyAnimationPose=t=>{count++;pose(t);};
 let r=slice(f.view);
 assert.equal(r.pending,true);assert.ok(r.progress<1);assert.ok(count<=2,'first slice did not finish the entire clip');assert.deepEqual(live(f),before);
 let old=r.progress;
 for(let i=0;i<4;i++){r=slice(f.view);assert.equal(r.pending,true);assert.ok(r.progress>=old);old=r.progress;assert.deepEqual(live(f),before);}
});

test('completed sliced bake yields exact original sync result, and repeat playback is immediately ready',()=>{
 const f=fixture();const before=live(f);const steps=finish(f.view);assert.ok(steps>5);assert.deepEqual(live(f),before);
 const wanted=cloth.bakeCloth(f.mesh,f.state,f.pose,.4);f.pose(.1);cloth.showCloth(f.mesh,f.state,wanted,.1);const expect=capture(f.mesh,f.state);
 assert.ok(cloth.playCloth(f.view,false).has(f.mesh));assert.deepEqual(capture(f.mesh,f.state),expect);
 assert.deepEqual(slice(f.view),{pending:false,progress:1});
});

test('stop cancels partial preparation, an edited track restarts it, and an exported clip stays exact',()=>{
 const f=fixture(false);const before=live(f);
 for(let i=0;i<8;i++)slice(f.view);
 cloth.cancelClothPreparation(f.view);assert.deepEqual(live(f),before);
 const first=slice(f.view).progress;for(let i=0;i<7;i++)slice(f.view);
 f.rig.tracks.set('root',{...f.rig.tracks.get('root')});
 const restarted=slice(f.view);assert.equal(restarted.progress,first);assert.equal(restarted.pending,true);
 assert.deepEqual(live(f),before);assert.equal(cloth.playCloth(f.view,false).size,0);
 finish(f.view);assert.deepEqual(live(f),before);assert.ok(cloth.playCloth(f.view,false).has(f.mesh));
 const expected=cloth.bakeCloth(f.mesh,f.state,f.pose,.4);f.pose(.1);cloth.showCloth(f.mesh,f.state,expected,.1);const drape=capture(f.mesh,f.state);
 const out=cloth.exportCloth(f.view,[new T.AnimationClip('Timeline',.4,[])]);assert.equal(out.skip.size,1);out.undo();
 assert.ok(cloth.playCloth(f.view,false).has(f.mesh));assert.deepEqual(capture(f.mesh,f.state),drape);
});

test('pending work across an authored object-track edit is discarded and stale preview cannot be shown',()=>{
 const f=fixture();for(let i=0;i<7;i++)slice(f.view);
 const initial=live(f);
 f.view.animationTracks.set('body',{keyframes:[{time:0},{time:.4}]});
 const restart=slice(f.view);assert.equal(restart.progress,slice(fixture().view).progress);
 assert.deepEqual(live(f),initial);assert.equal(cloth.playCloth(f.view,false).size,0);
 finish(f.view);assert.ok(cloth.playCloth(f.view,false).has(f.mesh));
});

test('the actual solver remains deterministic through multiple prepared outfits and a cached export',()=>{
 const a=fixture(false),b=fixture(true);a.root.add(b.mesh);a.view.riggedMeshes.set(b.mesh,b.rig);
 const pose=t=>{a.pose(t);b.pose(t);};a.view.applyAnimationPose=pose;pose(.1);
 const beforeA=live(a),beforeB=live(b);
 let ready,turns=0;
 do{ready=slice(a.view);assert.ok(++turns<200);assert.deepEqual(live(a),beforeA);assert.deepEqual(live(b),beforeB);}while(ready.pending);
 const wantedA=cloth.bakeCloth(a.mesh,a.state,pose,.4),wantedB=cloth.bakeCloth(b.mesh,b.state,pose,.4);pose(.1);
 cloth.showCloth(a.mesh,a.state,wantedA,.1);cloth.showCloth(b.mesh,b.state,wantedB,.1);
 const expectedA=capture(a.mesh,a.state),expectedB=capture(b.mesh,b.state);
 assert.equal(cloth.playCloth(a.view,false).size,2);assert.deepEqual(capture(a.mesh,a.state),expectedA);assert.deepEqual(capture(b.mesh,b.state),expectedB);
 let called=0;const old=a.view.applyAnimationPose;a.view.applyAnimationPose=t=>{called++;old(t);};
 const out=cloth.exportCloth(a.view,[new T.AnimationClip('Timeline',.4,[])]);assert.equal(out.skip.size,2);out.undo();
 assert.equal(called,0,'export reused both exact cached bakes rather than synchronously repeating body solves');
});
