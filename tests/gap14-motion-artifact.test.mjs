import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as motion from '../app/src/main/assets/js/ai-motion.mjs';
const rest={position:[0,1,0],quaternion:[0,0,0,1],scale:[1,1,1]};
const fixture=()=>structuredClone({version:1,rig:{bones:[{id:'hips',parentId:null,restTransform:rest}]},fps:30,duration:1,
 tracks:[{objectId:'hips',step:true,keyframes:[{time:0,transform:rest,ease:[.2,.3,.4,.5]},{time:1,transform:{...rest,position:[0,1,1]}}]}]});
test('normalized editable motion preserves valid sparse legacy keys, step and ease',()=>{
 const result=motion.validateMotionPayload(fixture());
 assert.equal(result.tracks[0].step,true);
 assert.deepEqual(result.tracks[0].keyframes,fixture().tracks[0].keyframes);
});
test('motion rejects numeric coercion, absent transforms, pathological scale and reordered keys before retargeting',()=>{
 for(const mutate of [
  d=>delete d.rig.bones[0].restTransform,
  d=>d.rig.bones[0].id=42,
  d=>d.rig.bones[0].restTransform.position[0]='0',
  d=>d.rig.bones[0].restTransform.scale[1]=0,
  d=>d.tracks[0].keyframes[1].transform.position[0]=null,
  d=>delete d.tracks[0].keyframes[1].transform.quaternion,
  d=>d.tracks[0].keyframes[1].transform.position[2]=1e100,
  d=>d.tracks[0].keyframes[1].transform.scale[0]=0,
  d=>d.tracks[0].keyframes.reverse(),
  d=>d.tracks[0].keyframes[1].time=0,
  d=>d.tracks[0].keyframes[0].ease=null
 ]){
   const value=fixture();mutate(value);
   assert.throws(()=>motion.validateMotionPayload(value),/motion|key|invalid|scale/i);
 }
});
test('worker motion bytes must agree with the original succeeded job and asset envelope',async()=>{
 const bytes=new TextEncoder().encode(JSON.stringify(fixture()));
 const asset={name:'motion.json',kind:'motion',mime:'application/json',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 const status={id:'job-1',state:'succeeded',manifest:{assets:[asset]}};
 assert.equal(motion.selectMotionArtifact(status,'job-1','motion.json'),asset);
 assert.deepEqual((await motion.verifyMotionArtifact(bytes,asset)).tracks[0].keyframes,fixture().tracks[0].keyframes);
 assert.throws(()=>motion.selectMotionArtifact(status,'wrong-job','motion.json'),/motion|job/i);
 assert.throws(()=>motion.selectMotionArtifact({...status,manifest:{assets:[{...asset,mime:'image/png'}]}},'job-1','motion.json'),/motion/i);
 const substitute=fixture();substitute.tracks[0].keyframes[1].transform.position[2]=2;
 const replaced=new TextEncoder().encode(JSON.stringify(substitute));
 assert.equal(replaced.length,bytes.length);
 await assert.rejects(motion.verifyMotionArtifact(replaced,asset),/hash|changed/i);
 await assert.rejects(motion.verifyMotionArtifact(bytes.slice(0,-1),asset),/byte/i);
});
test('actual worker motion apply rejects a stale project before downloading or mutation',async()=>{
 const tool=motion.tools.find(x=>x.name==='ai_motion_worker_apply'),mesh={},state={tracks:new Map()},view={modelRoot:{},selectedObject:mesh,componentMode:'object',riggedMeshes:new Map([[mesh,state]])};
 let project='original',downloads=0,granted=0;
 const asset={name:'motion.json',kind:'motion',mime:'application/json',bytes:100,sha256:'a'.repeat(64)};
 const host={view:()=>view,project:()=>project,jobs:{
  status:async()=>{project='another';return {id:'job-1',state:'succeeded',manifest:{assets:[asset]}};},
  download:async()=>{downloads++;return new Uint8Array(100);}
 }};
 await assert.rejects(tool.run(host,{id:'job-1',asset:'motion.json',replace:true},()=>granted++),/project/i);
 assert.equal(downloads,0);assert.equal(granted,0);assert.equal(state.tracks.size,0);
});
test('matching worker reference payload becomes editable native rig keys and undo restores them',async()=>{
 const {createRig}=await import('../app/src/main/assets/js/rigging-core.mjs');
 const rig=createRig([{id:'hips',position:[0,1,0]},{id:'chest',parentId:'hips',position:[0,.5,0]},{id:'head',parentId:'chest',position:[0,.4,0]},{id:'foot.L',parentId:'hips',position:[.2,-.9,0]},{id:'foot.R',parentId:'hips',position:[-.2,-.9,0]}]);
 const data=fixture();data.rig.bones=rig.bones;
 const bytes=new TextEncoder().encode(JSON.stringify(data)),asset={name:'motion.json',kind:'motion',mime:'application/json',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 const status={id:'job-1',state:'succeeded',manifest:{assets:[asset]}};
 const mesh={},vector=values=>({fromArray(a){values=a.slice();},toArray(){return values.slice();}}),
 state={rig,bones:new Map(rig.bones.map(b=>[b.id,Object.fromEntries(Object.entries(b.restTransform).map(([k,a])=>[k,vector(a)]))])),tracks:new Map()};
 const v={modelRoot:{},componentMode:'object',riggedMeshes:new Map([[mesh,state]]),selectedObject:mesh,editHistory:[],editRedoHistory:[],trimEditHistory(){},applyAnimationPose(){},releaseBakedClip(){},onAnimationChange(){},describeAnimation(){},onEditChange(){},describeEditState(){}};
 let project='p1',granted=0;
 const host={project:()=>project,view:()=>v,jobs:{status:async()=>status,download:async()=>bytes}};
 const tool=motion.tools.find(x=>x.name==='ai_motion_worker_apply'),args={id:'job-1',asset:'motion.json',replace:true};
 // Switch project during transfer; a valid hash alone does not authorize use.
 host.jobs.download=async()=>{project='p2';return bytes;};
 await assert.rejects(tool.run(host,args,()=>granted++),/project/i);
 assert.equal(granted,0);assert.equal(state.tracks.size,0);
 host.jobs.download=async()=>bytes;
 const result=await tool.run(host,args,()=>granted++);
 assert.equal(granted,1);assert.ok(result.keys>0);assert.equal(result.duration,1);
 assert.ok(result.report.some(s=>s.includes('not independent evidence of learned inference')));
 assert.ok(state.tracks.get('hips').keyframes.some(k=>k.transform.position[2]>.9));
 motion.swapAiMotionHistory(v,v.editHistory[0]);
 assert.equal(state.tracks.size,0);
});
