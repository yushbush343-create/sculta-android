import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { reviewSprongBvh, SPRONG_CANDIDATE } from '../app/src/main/assets/js/ai-motion-sprong.mjs';
import { validateMotionPayload, prepareMotion, generateWorkerMotion } from '../app/src/main/assets/js/ai-motion.mjs';
import { semanticRoles } from '../app/src/main/assets/js/motion-retarget.mjs';
import { worldOf, poseSampler } from '../app/src/main/assets/js/motion-core.mjs';
import { createRig } from '../app/src/main/assets/js/rigging-core.mjs';

// Synthetic fixture of the documented BVH *format*. Not model output, no
// model assets or training material. Real importer and retargeting exercised.
const rows = [
 ['pelvis',null,[0,0,0]],['l_hip','pelvis',[10,0,0]],['l_knee','l_hip',[0,-44,0]],['l_ankle','l_knee',[0,-44,0]],['l_foot','l_ankle',[0,-4,12]],
 ['r_hip','pelvis',[-10,0,0]],['r_knee','r_hip',[0,-44,0]],['r_ankle','r_knee',[0,-44,0]],['r_foot','r_ankle',[0,-4,12]],
 ['spine1','pelvis',[0,18,0]],['spine2','spine1',[0,15,0]],['spine3','spine2',[0,16,0]],['neck','spine3',[0,13,0]],['head','neck',[0,14,0]],
 ['l_collar','spine3',[9,5,0]],['l_shoulder','l_collar',[11,0,0]],['l_elbow','l_shoulder',[30,0,0]],['l_wrist','l_elbow',[26,0,0]],
 ['r_collar','spine3',[-9,5,0]],['r_shoulder','r_collar',[-11,0,0]],['r_elbow','r_shoulder',[-30,0,0]],['r_wrist','r_elbow',[-26,0,0]]
];
function bv(n=10){
 function joint([id,parent,p]){
  const children=rows.filter(r=>r[1]===id);
  return `${parent?'JOINT':'ROOT'} ${id}\n{\nOFFSET ${p.join(' ')}\nCHANNELS ${parent?3:6} ${parent?'':'Xposition Yposition Zposition '}Zrotation Yrotation Xrotation\n${children.length?children.map(joint).join('\n'):'End Site { OFFSET 0 0 0 }'}\n}`;
 }
 const motion=Array.from({length:n},(_,f)=>{const values=Array(69).fill(0);values[1]=92;values[2]=f*2;values[3+3*15]=f*5;return values.join(' ');});
 return `HIERARCHY\n${joint(rows[0])}\nMOTION\nFrames: ${n}\nFrame Time: 0.05\n${motion.join('\n')}\n`;
}
const bytes=s=>new TextEncoder().encode(s);

test('actual BVH loader converts pinned ABI to metres, distinguishes ankle/foot, strips inert end sites and preserves provenance uncertainty',async()=>{
 const text=bv(),{motion,proof}=await reviewSprongBvh(bytes(text));
 const normalized=validateMotionPayload(motion),roles=semanticRoles(normalized.rig);
 assert.equal(motion.rig.bones.length,22);assert.equal(motion.tracks.length,22);
 assert.equal(roles.get('l_ankle'),'foot.L');assert.equal(roles.get('l_foot'),'toe.L');assert.equal(roles.get('r_ankle'),'foot.R');assert.equal(roles.get('r_foot'),'toe.R');
 assert.equal(roles.get('l_shoulder'),'upperarm.L');assert.equal(roles.get('l_collar'),'clavicle.L');
 assert.ok(Math.abs(motion.duration-.45)<1e-6);assert.ok(Math.abs(motion.fps-20)<1e-5);
 const sample=poseSampler(normalized),initial=worldOf(normalized.rig,sample(0)),final=worldOf(normalized.rig,sample(motion.duration));
 assert.ok(Math.abs(initial.positions.get('pelvis')[1]-.92)<1e-6);assert.ok(Math.abs(final.positions.get('pelvis')[2]-.18)<1e-6);
 const ankle=initial.positions.get('l_ankle'),toe=initial.positions.get('l_foot');
 assert.ok(Math.abs((toe[2]-ankle[2])-.12)<1e-6);
 assert.equal(proof.artifactSha256,createHash('sha256').update(text).digest('hex'));assert.equal(proof.learnedInferenceVerified,false);assert.equal(proof.modelCandidate,SPRONG_CANDIDATE.model);
 assert.equal(proof.frames,10);assert.equal(proof.sourceBoneCount,22);assert.equal(proof.mappedRoles,21); // intermediate spine2 unassigned but remains animated
 const moving=motion.tracks.find(t=>t.objectId==='l_shoulder');assert.ok(Math.abs(moving.keyframes.at(-1).transform.quaternion[2]-Math.sin(45*Math.PI/360))<1e-6);
});
test('compatible synthesized fixture retargets via actual Gap6/14 editable pipeline',async()=>{
 const {motion}=await reviewSprongBvh(bytes(bv()));const source=validateMotionPayload(motion);
 const target=createRig(source.rig.bones.map(b=>({...b,id:b.id,restTransform:b.restTransform})));
 const prepared=await prepareMotion(target,{reference:source,root:'keep',footLock:false});
 assert.ok(prepared.tracks.length>=17);assert.ok(prepared.tracks.every(t=>t.keyframes.length>0));
 assert.ok(prepared.tracks.some(t=>t.objectId==='pelvis'&&t.keyframes.at(-1).transform.position[2]>.15));
});
test('rejects incompatible skeleton, unit and timing declarations, malformed numbers and over-budget clips before retarget',async()=>{
 const raw=bv();const cases=[raw.replace('l_foot','other'),raw.replace('l_foot','r_foot'),raw.replace('0 -44 0','0 0 0'),raw.replace('OFFSET 0 0 0','OFFSET 0 1 0'),raw.replace('Zrotation Yrotation Xrotation','Xrotation Yrotation Zrotation'),raw.replace('0.05','0.04'),raw.replace('Frames: 10','Frames: 1000000'),raw.replace('Frames: 10','Frames: 9'),bv(202),raw.replace('0 92 0','0 92 NaN'),raw.replace('0 92 0','0 99999999 0'),raw+'0',raw.replace('End Site { OFFSET 0 0 0 }','End Site { OFFSET 0 0 1 }')];
 for(const x of cases) await assert.rejects(reviewSprongBvh(bytes(x)),/SprongMotion|BVH/);
 await assert.rejects(reviewSprongBvh(new Uint8Array(1024*1024+1)),/SprongMotion/);
});

test('worker generation sends prompt and seed, imports only the hash-matching BVH',async()=>{
 const data=bytes(bv()),sha256=createHash('sha256').update(data).digest('hex');let sent;
 const jobs=(digest)=>({providers:async()=>[{id:'sprong-motion',available:true,operations:['text-to-motion']}],
  submit:async r=>{sent=r;return {id:'j1'};},
  wait:async()=>({id:'j1',state:'succeeded',manifest:{assets:[{name:'motion.bvh',kind:'motion',mime:'text/x-bvh',bytes:data.length,sha256:digest}]}}),
  download:async()=>data});
 const request={prompt:'a person walks forward',seed:7,project:'p'};
 const made=await generateWorkerMotion(jobs(sha256),request);
 assert.deepEqual([sent.operation,sent.seed,sent.input,sent.consent],['text-to-motion',7,{prompt:request.prompt,seconds:4},true]);
 assert.equal(made.artifactSha256,sha256);assert.equal(made.reference.tracks.length,23-1);
 await assert.rejects(generateWorkerMotion(jobs('0'.repeat(64)),request),/hash changed/);
 await assert.rejects(generateWorkerMotion(jobs(sha256),{...request,seed:-1}),/Seed/);
});
