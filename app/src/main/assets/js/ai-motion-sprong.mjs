// Compatibility review for an external SprongMotion-format BVH artifact.
// No model loading, external code, network access, or trusted inference claim.
// Contract sourced from pinned runtime src/sm_motion.c and src/sm_pose.c.
import {parseBVH} from './bvh-motion.mjs';
import {motionFromObject} from './motion-import.mjs';
import {createRig,validateRigAnimationTracks} from './rigging-core.mjs';
import {semanticRoles} from './motion-retarget.mjs';

export const SPRONG_CANDIDATE=Object.freeze({
 model:'SegerEnd/SprongMotion-14M',
 modelRevision:'f1c84bf0819fc408fd27187c3ecfd323e3e9412c',
 modelFile:'SprongMotion-14M-v1.0-Q8_0.gguf',
 modelBytes:33337824,
 modelSha256:'68fbd311a0d7d75f60508b35254171583c85880e7e124140457b57ac84c5de9d',
 runtime:'SegerEnd/sprongmotion-runtime',
 runtimeRevision:'e11fe9ae04cefdf964345670eea0427e4d0049a3',
 license:'Apache-2.0'
});
// Runtime exports the motion skeleton in depth-first order, with an
// explicit zero-length terminal site at each leaf. Leave the IDs intact.
const entries=[
 ['pelvis',null,'hips'],['l_hip','pelvis','thigh.L'],['l_knee','l_hip','shin.L'],['l_ankle','l_knee','foot.L'],['l_foot','l_ankle','toe.L'],
 ['r_hip','pelvis','thigh.R'],['r_knee','r_hip','shin.R'],['r_ankle','r_knee','foot.R'],['r_foot','r_ankle','toe.R'],
 ['spine1','pelvis','spine1'],['spine2','spine1','spine2'],['spine3','spine2','spine3'],['neck','spine3','neck'],['head','neck','head'],
 ['l_collar','spine3','clavicle.L'],['l_shoulder','l_collar','upperarm.L'],['l_elbow','l_shoulder','forearm.L'],['l_wrist','l_elbow','hand.L'],
 ['r_collar','spine3','clavicle.R'],['r_shoulder','r_collar','upperarm.R'],['r_elbow','r_shoulder','forearm.R'],['r_wrist','r_elbow','hand.R']
];
const LEAF_COUNT=5, MAX_BYTES=1024*1024, EPS=1e-5;
const need=(ok,msg)=>{if(!ok)throw Error('SprongMotion: '+msg);};
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const rot='Zrotation Yrotation Xrotation';
const rootChannels='6 Xposition Yposition Zposition '+rot;
const childChannels='3 '+rot;
const hex=bytes=>Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');

export async function reviewSprongBvh(bytes){
 need(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=MAX_BYTES,'expected UTF-8 BVH bytes up to 1 MiB.');
 const raw=bytes.slice(); // hash and parse the same immutable copy
 let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(raw);}catch{throw Error('SprongMotion: invalid UTF-8.');}
 // Bound the candidate format before asking the shared BVH loader to allocate.
 // The generic loader continues to enforce exact row width, numeric syntax,
 // finite values, unique names and one complete hierarchy.
 const split=text.split(/\s+MOTION\s+/);need(split.length===2,'expected one MOTION section.');
 const head=split[1].match(/^Frames:\s+(\d+)\s+Frame\s+Time:\s+0\.05(?:0*)\s/);
 need(head&&Number(head[1])>=2&&Number(head[1])<=200,'expected 2–200 frames at 20 fps.');
 const frameCount=Number(head[1]);
 const joints=[...split[0].matchAll(/\b(ROOT|JOINT)\s+(\w+)/g)].map(m=>[m[1],m[2]]);
 need(joints.length===entries.length&&joints.every(([type,id],i)=>type===(i?'JOINT':'ROOT')&&id===entries[i][0]),'unexpected BVH joint names/order.');
 const channels=[...split[0].matchAll(/\bCHANNELS\s+([^\n\r{}]+)/g)].map(m=>m[1].trim().replace(/\s+/g,' '));
 need(channels.length===entries.length&&channels.every((c,i)=>c===(i?childChannels:rootChannels)),'unexpected BVH channel order.');
 const group=parseBVH(text,{scale:.01,up:'Y'}); // default upstream BVH scale is centimetres
 const animated=group.animations[0];
 need(animated.tracks.length===23&&Math.abs(animated.duration-(frameCount-1)/20)<EPS,'unexpected track count/duration.');
 let nEnds=0;
 const names=new Map(entries.map(e=>[e[0],e]));
 group.traverse(b=>{
  if(!b.isBone)return;
  const e=names.get(b.name),len=b.position.length();
  if(!e){
   need(/^EndSite_\d+$/.test(b.name)&&b.children.length===0&&len===0&&names.has(b.parent?.name)&&!entries.some(j=>j[1]===b.parent.name),'unexpected terminal site.');
   nEnds++;return;
  }
  need((b.parent?.isBone?b.parent.name:null)===e[1],'unexpected joint parent for '+b.name+'.');
  need(e[1]===null?len===0:len>=.0001&&len<=2,'collapsed or excessive joint offset.');
 });
 need(nEnds===LEAF_COUNT,'unexpected terminal count.');
 const parsed=motionFromObject(group,animated,{fps:20});
 const rig=createRig(parsed.rig.bones.filter(b=>names.has(b.id)).map(b=>({...b,name:names.get(b.id)[2]})));
 need(rig.bones.length===22,'incomplete candidate rig.');
 const tracks=validateRigAnimationTracks(rig,parsed.tracks.filter(t=>names.has(t.objectId)));
 need(tracks.length===22&&tracks.every(t=>t.keyframes.length===frameCount),'incomplete candidate motion.');
 for(const t of tracks)for(const k of t.keyframes)need(k.transform.position.every(v=>Math.abs(v)<=100),'excessive motion position.');
 // The names provide unambiguous semantic ankle (foot) versus distal foot
 // (toe) roles, unlike unmodified vendor joint names. End sites are inert
 // zero-length markers, not editable animated joints, so their removal leaves
 // all 22 original joint world transforms unchanged.
 const motion={version:1,rig:{bones:rig.bones},tracks,duration:parsed.duration,fps:parsed.fps};
 const proof={version:1,status:'external-format-compatible-origin-unverified',learnedInferenceVerified:false,
  modelCandidate:SPRONG_CANDIDATE.model,modelCandidateRevision:SPRONG_CANDIDATE.modelRevision,
  modelCandidateSha256:SPRONG_CANDIDATE.modelSha256,runtimeCandidateRevision:SPRONG_CANDIDATE.runtimeRevision,
  artifactSha256:hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',raw))),frames:frameCount,
  fps:parsed.fps,sourceBoneCount:rig.bones.length,mappedRoles:semanticRoles(rig).size,
  limitations:'External BVH format and numeric compatibility only. No model, runtime, license of the supplied motion or learned execution authenticated.'};
 return {motion,proof};
}
