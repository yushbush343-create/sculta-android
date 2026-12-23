import test from 'node:test';
import assert from 'node:assert/strict';
import {createRig} from '../app/src/main/assets/js/rigging-core.mjs';
import {createMotionAsset,applyMotionAsset,rigCompatibility} from '../app/src/main/assets/js/asset-library-motion.mjs';
const rig=()=>createRig([{id:'root',position:[0,0,0]},{id:'arm',parentId:'root',position:[0,1,0]}]);
const transform={position:[0,1,0],quaternion:[0,0,Math.SQRT1_2,Math.SQRT1_2],scale:[1,1,1]};
const track={objectId:'arm',keyframes:[{time:0,transform:{...transform,quaternion:[0,0,0,1]}},{time:1,transform}]};
test('motion assets preserve exact editable clip curve and timing when rig matches',()=>{
 const a=createMotionAsset({kind:'animation',name:'Reach',rig:rig(),tracks:[{track,curves:{'0':{out:[.42,0],in:[.58,1]}}}],events:[{time:.75,name:'reach'}]});
 const result=applyMotionAsset(JSON.parse(JSON.stringify(a)),rig());
 assert.equal(result.mode,'exact');assert.deepEqual(result.tracks,a.tracks);assert.deepEqual(result.events,a.events);
});
test('pose snapshot validates target bone IDs and returns exact transform for matching rig',()=>{
 const asset=createMotionAsset({kind:'pose',name:'Raised',rig:rig(),pose:[{boneId:'arm',transform}]});
 assert.deepEqual(applyMotionAsset(asset,rig()).pose.find(p=>p.boneId==='arm').transform,transform);
 assert.throws(()=>createMotionAsset({kind:'pose',name:'Invalid',rig:rig(),pose:[{boneId:'missing',transform}]}),/bone/i);
});
test('changed rest rig requires explicit retarget and rejects unmapped targets',()=>{
 const src=createMotionAsset({kind:'animation',name:'Reach',rig:rig(),tracks:[track]});
 const dst=createRig([{id:'root',position:[0,0,0]},{id:'arm',parentId:'root',position:[0,2,0]}]);
 assert.equal(rigCompatibility(src,dst).exact,false);
 assert.throws(()=>applyMotionAsset(src,dst),/retarget/i);
 const out=applyMotionAsset(src,dst,{allowRetarget:true,sampleRate:10});
 assert.equal(out.mode,'retargeted');assert.ok(out.tracks.some(t=>t.track.objectId==='arm'));
 assert.throws(()=>applyMotionAsset(src,createRig([{id:'root'}]),{allowRetarget:true}),/map|bone/i);
});
test('motion asset rig and clip validation rejects invalid timings, events and unknown transforms',()=>{
 assert.throws(()=>createMotionAsset({kind:'animation',name:'Missing',rig:rig(),tracks:[{...track,objectId:'bad'}]}));
 assert.throws(()=>createMotionAsset({kind:'animation',name:'Bad event',rig:rig(),tracks:[track],events:[{time:2,name:'late'}]}));
 assert.throws(()=>createMotionAsset({kind:'rig',name:'Invalid',rig:{bones:[{id:'a',parentId:'b'}]}}));
});
test('motion apply state transaction changes actual bones and preserves untouched animation on rejection',async()=>{
 const {applyMotionToRigState}=await import('../app/src/main/assets/js/asset-library-motion.mjs');
 const target=rig(),nodes=new Map(target.bones.map(b=>[b.id,{
   position:{value:[...b.restTransform.position],fromArray(a){this.value=[...a];}},quaternion:{value:[...b.restTransform.quaternion],fromArray(a){this.value=[...a];}},scale:{value:[...b.restTransform.scale],fromArray(a){this.value=[...a];}}
 }]));
 const state={rig:target,bones:nodes,tracks:new Map()};
 const p=createMotionAsset({kind:'pose',name:'Raised',rig:target,pose:[{boneId:'arm',transform}]});
 applyMotionToRigState(p,state);assert.deepEqual(nodes.get('arm').quaternion.value,transform.quaternion);
 const a=createMotionAsset({kind:'animation',name:'Reach',rig:target,tracks:[track]});
 applyMotionToRigState(a,state);assert.equal(state.tracks.size,1);assert.equal(state.tracks.get('arm').keyframes.at(-1).time,1);
 const prior=structuredClone([...state.tracks]);assert.throws(()=>applyMotionToRigState({...a,tracks:[{track:{objectId:'missing',keyframes:track.keyframes}}]},state));assert.deepEqual([...state.tracks],prior);
});
test('native application preserves both neighboring editable curve handles',async()=>{
 const {applyMotionToRigState}=await import('../app/src/main/assets/js/asset-library-motion.mjs');
 const {sampleEditable}=await import('../app/src/main/assets/js/animation-editor.mjs');
 const {sampleAnimationTrack}=await import('../app/src/main/assets/js/animation-core.mjs');
 const target=rig(),state={rig:target,bones:new Map(target.bones.map(b=>[b.id,{}])),tracks:new Map()};
 const input=createMotionAsset({kind:'animation',name:'Curve',rig:target,tracks:[{track,curves:{'0':{out:[.12,.88],in:[.6,.4]},'1':{out:[.5,.6],in:[.87,.99]}}}]});
 applyMotionToRigState(input,state);
 const a=sampleEditable(input.tracks[0],.25).quaternion,b=sampleAnimationTrack(state.tracks.get('arm'),.25).quaternion;
 assert.ok(Math.max(...a.map((v,i)=>Math.abs(v-b[i])))<1e-6);
});
test('capture live selected rig/pose/animation snapshots without mutating native state',async()=>{
 const {captureMotionFromRigState,captureMotionFromViewport}=await import('../app/src/main/assets/js/asset-library-motion.mjs');
 const target=rig(),mesh={},state={rig:target,bones:new Map(target.bones.map(b=>[b.id,{
   position:{toArray:()=>[...b.restTransform.position]},quaternion:{toArray:()=>b.id==='arm'?[...transform.quaternion]:[0,0,0,1]},scale:{toArray:()=>[1,1,1]}
 }])),tracks:new Map([['arm',track]])};
 const view={selectedObject:mesh,riggedMeshes:new Map([[mesh,state]]),animationPlaying:false,componentMode:'object'};
 const pose=captureMotionFromViewport(view,{kind:'pose',name:'Pose'});
 assert.deepEqual(pose.pose.find(p=>p.boneId==='arm').transform,transform);
 const asset=captureMotionFromRigState(state,{kind:'animation',name:'Move',events:[{time:.5,name:'touch'}]});
 assert.equal(asset.tracks[0].track.objectId,'arm');assert.equal(asset.events.length,1);
 assert.deepEqual(captureMotionFromViewport(view,{kind:'rig',name:'Rig'}).rig.bones,target.bones);
 state.tracks.clear();assert.equal(asset.tracks.length,1);
 assert.throws(()=>captureMotionFromRigState(state,{kind:'animation',name:'Empty'}),/tracks/);
 assert.throws(()=>captureMotionFromViewport({...view,animationPlaying:true},{kind:'pose',name:'Playing'}),/pause/i);
});
test('native marker authoring, capture and application preserve timed event names without dispatch',async()=>{
 const {validateMotionEvents,setMotionEvents,captureMotionFromRigState,applyMotionToRigState}=await import('../app/src/main/assets/js/asset-library-motion.mjs');
 const target=rig(),state={rig:target,bones:new Map(target.bones.map(b=>[b.id,{}])),tracks:new Map([['arm',track]])};
 setMotionEvents(state,[{time:.7,name:'Footstep'},{time:.15,name:'Signal'}]);
 const asset=captureMotionFromRigState(state,{kind:'animation',name:'Eventful'});
 assert.deepEqual(asset.events,[{time:.15,name:'Signal'},{time:.7,name:'Footstep'}]);
 state.events=[];applyMotionToRigState(JSON.parse(JSON.stringify(asset)),state);assert.deepEqual(state.events,asset.events);
 assert.throws(()=>setMotionEvents(state,[{time:1.2,name:'Late'}]),/outside/i);assert.deepEqual(state.events,asset.events);
 assert.throws(()=>validateMotionEvents([{time:.2,name:''}],1));assert.throws(()=>validateMotionEvents([{time:NaN,name:'Bad'}],1));
});
