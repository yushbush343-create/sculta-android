import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createAnimationTrack,sampleAnimationTrack,upsertKeyframe} from '../app/src/main/assets/js/animation-core.mjs';
import {editChannel,editTransform,transfer,poseRows} from '../app/src/main/assets/js/motion.mjs';
const keys=[0,1,2].map(time=>({time,transform:{position:[time,0,0]}}));
test('step evaluation holds until exact key, including after upsert',()=>{
 const t=upsertKeyframe(createAnimationTrack('id',keys,true),keys[1]);
 assert.equal(sampleAnimationTrack(t,.75).position[0],0);
 assert.equal(sampleAnimationTrack(t,1).position[0],1);
 const moved=editTransform(t,{key:1,time:1.2,component:0,value:4,step:true,property:'position'});
 assert.equal(sampleAnimationTrack(moved,1.3).position[0],4);
 assert.equal(t.keyframes[1].time,1);
});
test('imported key edits reorder complete samples without mutating the source',()=>{
 const t=new T.VectorKeyframeTrack('Cube.position',[0,1],[0,0,0,1,2,3]);
 const change={key:0,time:2,component:1,value:5,step:true};
 const next=editChannel(t,change);
 assert.deepEqual([...next.values],[1,2,3,0,5,0]);
 assert.equal(next.getInterpolation(),T.InterpolateDiscrete);
 assert.deepEqual([...t.times],[0,1]);
 assert.throws(()=>editChannel(t,{...change,time:1.000000001}));
 assert.throws(()=>editChannel(t,{...change,value:Infinity}));
 assert.equal(editChannel(next,{key:0,remove:true}).times.length,1);
});
test('quaternion samples normalize and zero quaternions are rejected',()=>{
 const t=new T.QuaternionKeyframeTrack('A.quaternion',[0],[0,0,0,1]);
 const edit={key:0,time:0,component:2,value:1};
 assert.ok(Math.abs(editChannel(t,edit).values[3]-Math.SQRT1_2)<1e-6);
 assert.throws(()=>editChannel(t,{...edit,component:3,value:0}));
});
test('retarget pose relative to rest and blend without copying source limb length',()=>{
 const bone=new T.Bone();
 bone.position.x=3;
 const rest={position:[3,0,0],quaternion:[0,0,0,1],scale:[1,1,1]};
 const state={bones:new Map([['elbow.L',bone]]),rig:{bones:[{id:'elbow.L',restTransform:rest}]},tracks:new Map()};
 bone.rotation.z=Math.PI/2;
 const rows=poseRows(state);
 bone.rotation.z=0;
 transfer(state,rows,.5,false);
 assert.ok(Math.abs(bone.rotation.z-Math.PI/4)<1e-6);
 assert.equal(bone.position.x,3);
 transfer(state,rows,1,true);
 assert.deepEqual(state.tracks.get('elbow.L').keyframes[0].transform.position,[3,0,0]);
 assert.throws(()=>transfer(state,[{...rows[0],id:'missing'}],1,true));
});

test('cubic tangent editing changes only the requested component and keeps the interpolant',async()=>{
 const {cubicTangents,editCubicTangents}=await import('../app/src/main/assets/js/motion.mjs');
 const t=new T.VectorKeyframeTrack('Box.position',[0,1],new Float32Array(18));
 const factory=t.createInterpolant=function(){};
 factory.isInterpolantFactoryMethodGLTFCubicSpline=true;
 const edited=editCubicTangents(t,{key:1,component:2,incoming:3.25,outgoing:-2});
 assert.deepEqual(cubicTangents(t,1,2),[0,0]);
 assert.deepEqual(cubicTangents(edited,1,2),[3.25,-2]);
 assert.equal(edited.createInterpolant,factory);
 assert.deepEqual([...edited.times], [0,1]);
 assert.deepEqual([...edited.values.entries()].filter(([,v])=>v!==0),[[11,3.25],[17,-2]]);
 assert.throws(()=>cubicTangents(edited,1.5,2),/Choose/);
 assert.throws(()=>editCubicTangents(t,{key:1,component:0,incoming:1e50,outgoing:0}),/finite/);
 const slow=t.clone();
 slow.times[1]=3600;
 assert.throws(()=>editCubicTangents(slow,{key:1,component:0,incoming:1e38,outgoing:0}),/too large/);
});
