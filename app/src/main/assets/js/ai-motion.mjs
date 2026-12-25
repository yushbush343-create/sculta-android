// Gap 14 editable motion adapter: constrained language → procedural clips, or
// reference motion from BVH/GLB/FBX and worker manifests → Gap6 cleanup.
import {createRig,validateRigAnimationTracks} from './rigging-core.mjs';
import {createAnimationTrack,animationDuration} from './animation-core.mjs';
import {invert,transformPoint,quatMultiply,quatFromAxisAngle} from './rig-contract.mjs';
import {semanticRoles,hipsOf,restFloor} from './motion-retarget.mjs';
import {worldOf,poseSampler,timeGrid} from './motion-core.mjs';
import {personWalk} from './gait.mjs';
import {loadMotion} from './motion-import.mjs';
import {reviewSprongBvh} from './ai-motion-sprong.mjs';
import {buildPerformance,checkRoundTrip} from './motion-studio.mjs';
import {lockFeet,slide} from './motion-feet.mjs';
import {extractRootMotion} from './motion-root.mjs';
import {keyStamp} from './channel-ownership.mjs';
import {auditRigTimeline} from './skinned-clip-audit.mjs';
import {poseSnapshot} from './skinned-pose-diagnostic.mjs';
import {active as facialClip} from './morph.mjs';
import {Euler,Quaternion,PropertyBinding} from '../vendor/three/build/three.module.js';
import {colliderBounds,validateCollider} from './physics-colliders.mjs';

const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const MAX_KEYS=100000,MAX_BONES=128;
export function motionIntent(prompt){
 need(typeof prompt==='string'&&prompt.length<=300,'Give a motion prompt (at most 300 characters).');
 const p=prompt.trim().toLowerCase().replace(/\s+/g,' ');
 if(p.includes(' then ')){
  const parts=p.split(' then ');
  need(parts.length>=2&&parts.length<=6,'Use two to six explicit stationary actions.');
  const sequence=parts.map(motionIntent);
  need(sequence.every(x=>['wave','idle'].includes(x.preset)),'Stationary sequence supports wave or idle/breathe only; walking sequences require a verified travelling planner.');
  return {preset:'sequence',speed:1,root:'keep',sequence};
 }
 const match=p.match(/^(walk|wave|idle|breathe|breathing idle)((?: (?:slowly|quickly|in place|left|right)){0,3})$/);
 need(match,'Supported local prompts: walk, wave, idle, breathe; slowly or quickly; walk in place; wave left or right. Arbitrary neural text-to-motion needs a verified learned provider.');
 const preset=['idle','breathe','breathing idle'].includes(match[1])?'idle':match[1];
 const modifiers=match[2].trim().match(/in place|slowly|quickly|left|right/g)??[];
 need(new Set(modifiers).size===modifiers.length,'Duplicate motion modifier.');
 need(!(modifiers.includes('slowly')&&modifiers.includes('quickly'))&&!(modifiers.includes('left')&&modifiers.includes('right')),'Conflicting motion modifiers.');
 need(!modifiers.includes('in place')||preset==='walk','In place only modifies walk.');
 need(!modifiers.some(v=>v==='left'||v==='right')||preset==='wave','Left or right only modifies wave.');
 return {preset,speed:modifiers.includes('slowly')?.7:modifiers.includes('quickly')?1.3:1,root:modifiers.includes('in place')?'in-place':'keep',...(preset==='wave'?{side:modifiers.includes('right')?'R':'L'}:{})};
}
// Reference JSON and worker motion share the strict interchange boundary.
// Native editor authoring defaults/numeric coercion are inappropriate here:
// malformed external data must not silently become another pose.
const motionObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const motionId=v=>typeof v==='string'&&v.length>0&&v.length<=128&&v.trim()===v;
function validateExternalTransform(t){
 need(motionObject(t),'Invalid motion transform.');
 for(const [field,size] of [['position',3],['quaternion',4],['scale',3]]){
  const v=t[field];
  need(Array.isArray(v)&&v.length===size&&v.every(x=>finite(x,-1e6,1e6)),'Invalid motion '+field+'.');
 }
 need(Math.hypot(...t.quaternion)>=1e-8,'Invalid motion zero quaternion.');
 need(t.scale.every(x=>Math.abs(x)>=1e-8),'Invalid motion collapsed scale.');
}
export function validateMotionPayload(data){
 need(data&&data.version===1&&motionObject(data.rig)&&Array.isArray(data.rig.bones)&&data.rig.bones.length>=1&&data.rig.bones.length<=MAX_BONES,'Invalid motion rig or version.');
 need(finite(data.fps,1,60),'Motion fps must be 1–60.');
 need(finite(data.duration,.01,120),'Motion duration must be up to 120 seconds.');
 for(const b of data.rig.bones){
  need(motionObject(b)&&motionId(b.id)&&(b.parentId==null||motionId(b.parentId))&&(b.name===undefined||typeof b.name==='string'&&b.name.length<=128),'Invalid motion bone or parent ID.');
  validateExternalTransform(b.restTransform);
 }
 need(Array.isArray(data.tracks)&&data.tracks.length>0&&data.tracks.length<=data.rig.bones.length,'Invalid motion tracks.');
 let size=0;
 for(const t of data.tracks){
  need(motionObject(t)&&motionId(t.objectId)&&Array.isArray(t.keyframes)&&t.keyframes.length>0&&t.keyframes.length<=10000,'Invalid motion track or key count.');
  size+=t.keyframes.length;need(size<=MAX_KEYS,'Motion key budget exceeded.');
  let previous=-1;
  for(const k of t.keyframes){
   need(motionObject(k)&&finite(k.time,0,data.duration+1e-6)&&k.time>previous,'Motion key times must increase in range.');
   previous=k.time;validateExternalTransform(k.transform);
   if(Object.hasOwn(k,'ease'))need(Array.isArray(k.ease)&&k.ease.length===4&&k.ease.every(x=>finite(x,0,1)),'Invalid motion easing curve.');
  }
 }
 const rig=createRig(data.rig.bones),tracks=validateRigAnimationTracks(rig,data.tracks);
 need(Math.abs(animationDuration(tracks)-data.duration)<1e-5,'Motion duration disagrees with tracks.');
 return {rig,tracks,duration:data.duration,fps:data.fps,warnings:[]};
}
export function selectMotionArtifact(status,id,name){
 need(status?.id===id&&status.state==='succeeded','Choose a successful matching motion job.');
 const asset=status.manifest?.assets?.find(a=>a.name===name&&a.kind==='motion');
 need(asset&&asset.mime==='application/json'&&Number.isInteger(asset.bytes)&&asset.bytes>0&&asset.bytes<=8*1024*1024&&/^[a-f0-9]{64}$/.test(asset.sha256),'Choose a successful bounded motion JSON asset.');
 return asset;
}
export async function verifyMotionArtifact(bytes,asset){
 need(bytes instanceof Uint8Array&&bytes.length===asset.bytes,'Motion artifact byte count changed.');
 const digest=await crypto.subtle.digest('SHA-256',bytes),actual=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
 need(actual===asset.sha256,'Motion artifact hash changed after manifest.');
 return validateMotionPayload(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
}
function generated(rig,intent){
 if(intent.preset==='sequence'){
  const clips=intent.sequence.map(action=>generated(rig,action));
  const ids=rig.bones.map(b=>b.id);
  const duration=clips.reduce((n,c)=>n+c.duration,0);
  const tracks=[...ids].map(id=>{
   const rest=rig.bones[rig.boneIndexById.get(id)].restTransform,keys=[];let offset=0;
   for(const c of clips){
    const track=c.tracks.find(t=>t.objectId===id);
    const source=track?.keyframes??[{time:0,transform:rest},{time:c.duration,transform:rest}];
    // All stationary local actions begin/end in rest; join once, never
    // create duplicate time keys or leave a previous action held.
    for(const key of source)if(!keys.length||key.time+offset>keys.at(-1).time+1e-8)keys.push({...key,time:key.time+offset});
    offset+=c.duration;
   }
   return createAnimationTrack(id,keys);
  });
  return {rig,tracks,duration,fps:30,warnings:['Local deterministic stationary sequence: '+intent.sequence.map(x=>x.preset+(x.side?' '+x.side:'')).join(' then ')+'. Editable bone keys with rest joins, not neural inference.']};
 }
 const roles=new Map([...semanticRoles(rig)].map(([id,role])=>[role,id])),get=role=>rig.bones[rig.boneIndexById.get(roles.get(role))];
 // Sculta's fitted humanoids have unrotated bind axes and canonical joint names.
 // Reuse the existing planted heel/toe IK gait instead of inventing another
 // walk cycle. Reference BVH/GLB handles noncanonical rig bases.
 if(intent.preset==='walk'&&['hips','spine','chest','neck','head','hip.L','knee.L','foot.L','hip.R','knee.R','foot.R'].every(id=>rig.boneIndexById.has(id))&&rig.bones.every(b=>Math.abs(b.restTransform.quaternion[3])>0.999999&&b.restTransform.scale.every(v=>Math.abs(v-1)<1e-6))){
  const at=worldOf(rig).positions,joints=rig.bones.map(b=>[b.id,b.parentId,at.get(b.id)]),foot=at.get('foot.L'),leg=at.get('hip.L')[1]-foot[1],ys=[...at.values()].map(p=>p[1]),height=Math.max(...ys)-Math.min(...ys)+leg*.08;
  if(leg>0.02){
   const heel=[foot[0],foot[1]-leg*.055,foot[2]-leg*.06],toe=at.get('toes.L')??[foot[0],foot[1]-leg*.055,foot[2]+leg*.16];
   const made=personWalk(joints,{heel,toe},height),duration=made.duration/intent.speed;
   const tracks=rig.bones.filter(b=>made.turns.has(b.id)||b.id===rig.rootId).map(b=>createAnimationTrack(b.id,made.times.map((time,i)=>{
    const rest=b.restTransform,q=made.turns.get(b.id)?.[i],pos=b.id===rig.rootId?made.places[i].toArray():rest.position;
    return {time:time/made.duration*duration,transform:{position:b.id===rig.rootId?[pos[0],pos[1],pos[2]+made.speed*time]:pos,quaternion:q?.toArray()??rest.quaternion,scale:rest.scale}};
   })));
   return {rig,tracks,duration,fps:(made.times.length-1)/duration,warnings:['Local fitted IK gait; heel/toe geometry estimated from skeletal joints. Not neural motion inference.']};
  }
 }
 const preset=intent.preset,duration=(preset==='wave'?2:preset==='idle'?3.6:1.2)/intent.speed,frames=Math.max(1,Math.round(duration*30)),tracks=[];
 const channel=(role,axis,curve,required=false)=>{
  const bone=get(role);if(!bone){need(!required,'Rig lacks '+role+'; use a compatible humanoid or captured reference.');return;}
  const {restTransform}=bone;
  tracks.push(createAnimationTrack(bone.id,Array.from({length:frames+1},(_,i)=>{const u=i/frames,angle=curve(u);return{time:u*duration,transform:{...restTransform,quaternion:quatMultiply(restTransform.quaternion,quatFromAxisAngle(axis,angle))}};})));
 };
 const w=(u,phase=0)=>Math.sin(2*Math.PI*(u+phase));
 if(preset==='wave'){
  const envelope=u=>Math.sin(Math.PI*u)**2;
  const side=intent.side??'L',sign=side==='R'?-1:1;
  channel('upperarm.'+side,[0,0,1],u=>sign*1.05*envelope(u),true);
  channel('forearm.'+side,[0,0,1],u=>sign*.5*w(3*u)*envelope(u),true);
  channel('head',[0,1,0],u=>sign*.08*envelope(u));
 }else if(preset==='idle'){
  channel('chest',[1,0,0],u=>-.025*(1-Math.cos(2*Math.PI*u))/2,true);
  channel('head',[0,1,0],u=>.015*w(u),true);
 }else{
  for(const [side,s] of [['L',1],['R',-1]]){
   channel('thigh.'+side,[1,0,0],u=>.35*s*w(u),true);
   channel('shin.'+side,[1,0,0],u=>.55*Math.max(0,-s*w(u)),true);
   channel('foot.'+side,[1,0,0],u=>-.14*s*w(u),true);
   channel('upperarm.'+side,[1,0,0],u=>-.25*s*w(u));
  }
  const hips=get('hips');need(hips,'No pelvis bone for walk.');
  const {restTransform}=hips,ys=[...worldOf(rig).positions.values()].map(p=>p[1]),height=Math.max(...ys)-Math.min(...ys);
  tracks.push(createAnimationTrack(hips.id,Array.from({length:frames+1},(_,i)=>{const u=i/frames;return {time:u*duration,transform:{...restTransform,position:[restTransform.position[0],restTransform.position[1]-.015*height*(1-Math.cos(4*Math.PI*u))/2,restTransform.position[2]+u*.55*height]}};})));
 }
 return {rig,tracks,duration,fps:frames/duration,warnings:['Local constrained procedural motion; not neural motion inference.']};
}
// Match native poseRig's authored XYZ joint limit convention. Constrain the
// stored tracks too, so export and round-trip do not bypass viewport limits.
function constrainTrackKeys(rig,tracks,jointLimits,report){
 if(jointLimits==null)return tracks;
 need(typeof jointLimits==='object'&&!Array.isArray(jointLimits),'Invalid joint limits.');
 for(const [id,value] of Object.entries(jointLimits))need(rig.boneIndexById.has(id)&&finite(value,0,180),'Invalid joint limit for '+id+'.');
 return tracks.map(t=>{
  const limit=Object.hasOwn(jointLimits,t.objectId)?jointLimits[t.objectId]:180;
  if(limit>=180)return t;
  const max=limit*Math.PI/180,q=new Quaternion(),e=new Euler(),clamp=v=>Math.max(-max,Math.min(max,v));let changed=0;
  const keys=t.keyframes.map(k=>{
   q.fromArray(k.transform.quaternion);e.setFromQuaternion(q,'XYZ');
   const x=clamp(e.x),y=clamp(e.y),z=clamp(e.z);
   if(Math.max(Math.abs(e.x-x),Math.abs(e.y-y),Math.abs(e.z-z))<1e-10)return k;
   changed++;q.setFromEuler(e.set(x,y,z,'XYZ'));
   return {...k,transform:{...k.transform,quaternion:q.toArray()}};
  });
  if(changed)report.push('Joint limits: '+t.objectId+' '+changed+' authored keys clamped to ±'+limit+'° per XYZ axis.');
  return changed?createAnimationTrack(t.objectId,keys,t.step):t;
 });
}
// Keep original contact spans; redetecting after a bad clamp would simply
// drop moving contacts and hide regressions. Twice-rate sampling catches
// errors between retained keys, without claiming continuous collision safety.
function finalContactAudit(motion,contacts,referenceFrame){
 const {rig}=motion, floor=restFloor(rig),rest=worldOf(rig).positions;
 const count=Math.min(9999,Math.max(1,Math.round(motion.duration*motion.fps*2)));
 need((count+1)*rig.bones.length<=MAX_KEYS*2,'Contact audit exceeds bounded sample budget.');
 const times=timeGrid(motion.duration,count/motion.duration),sample=poseSampler(motion);
 const parts=contacts.flatMap(c=>[c,c.toe].filter(Boolean));
 const positions=new Map(parts.map(c=>[c.boneId,[]]));
 for(const t of times){
  const now=worldOf(rig,sample(t)).positions;
  for(const c of parts)positions.get(c.boneId).push(now.get(c.boneId));
 }
 const feet=parts.map(c=>{
  const clearance=rest.get(c.boneId)[1]-floor,points=positions.get(c.boneId);
  const spans=c.contacts.map(([a,b])=>[Math.max(0,Math.ceil(a/motion.duration*count-1e-8)),Math.min(count,Math.floor(b/motion.duration*count+1e-8))]).filter(([a,b])=>a<=b);
  return {boneId:c.boneId,contacts:spans.length,drift:slide(points,spans).drift,
   penetration:Math.max(0,...points.map(p=>floor+clearance-p[1]))};
 });
 return {referenceFrame,samples:times.length,feet,maxDrift:Math.max(0,...feet.map(f=>f.drift)),maxPenetration:Math.max(0,...feet.map(f=>f.penetration))};
}
// Conservative sampled bone-segment vs expanded static world AABB audit.
// Expansion is an L-infinity envelope, not an exact capsule or deformed skin.
function segmentBox(a,b,box,radius){
 let lo=0,hi=1;
 for(let k=0;k<3;k++){
  const d=b[k]-a[k],min=box.min[k]-radius,max=box.max[k]+radius;
  if(Math.abs(d)<1e-12){if(a[k]<min||a[k]>max)return false;continue;}
  const u=(min-a[k])/d,v=(max-a[k])/d;
  lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));if(lo>hi)return false;
 }
 return true;
}
function auditStaticCollision(motion,options){
 const {scene,worldMatrix,radius=.02,reject=false,maxRootShift=0}=options;
 need(finite(maxRootShift,0,2),'Root collision relocation bound must be 0–2 world units.');
 need(scene&&Array.isArray(scene.bodies)&&Array.isArray(scene.colliders)&&scene.bodies.length<=4096&&scene.colliders.length<=4096,'Invalid physics scene for collision audit.');
 need(Array.isArray(worldMatrix)&&worldMatrix.length===16&&worldMatrix.every(Number.isFinite)&&finite(radius,0,1),'Invalid collision audit transform or margin.');
 const bodies=new Map(scene.bodies.map(b=>[b.id,b])),boxes=[],explicitOwners=new Set(scene.colliders.map(c=>c.bodyId));
 const add=(c,body)=>{
  if(c.sensor||c.shape!=='box')return;
  need(validateCollider(c,'static').ok,'Invalid static box collider '+c.id);
  const box=colliderBounds(c,body);
  need([...box.min,...box.max].every(Number.isFinite),'Invalid static collider transform.');
  boxes.push({id:c.id,...box});
 };
 for(const c of scene.colliders){const body=bodies.get(c.bodyId);if(body?.mode==='static')add(c,body);}
 for(const b of scene.bodies)if(b.mode==='static'&&b.shape==='box'&&!explicitOwners.has(b.id))add({id:b.id,shape:'box',halfExtents:b.size?.map(s=>s/2)},b);
 const {rig}=motion,edges=rig.bones.filter(b=>b.parentId),times=timeGrid(motion.duration,Math.min(motion.fps*2,9999/motion.duration));
 need(edges.length*times.length*Math.max(1,boxes.length)<=2000000,'Scene collision audit exceeds bounded sample/box budget.');
 // Cache sampled world segments once. Candidate offsets do not change
 // joint shapes or their horizontal travel relative to original foot plants.
 const sample=poseSampler(motion),segments=[];
 for(const time of times){
  const positions=worldOf(rig,sample(time)).positions;
  for(const b of edges)segments.push({time,boneId:b.id,a:transformPoint(worldMatrix,positions.get(b.parentId)),b:transformPoint(worldMatrix,positions.get(b.id))});
 }
 function measure(offset){
  let hits=0,first=null;
  for(const seg of segments){
   const a=seg.a.map((v,k)=>v+offset[k]),b=seg.b.map((v,k)=>v+offset[k]);
   for(const box of boxes)if(segmentBox(a,b,box,radius)){hits++;first??={time:seg.time,boneId:seg.boneId,colliderId:box.id};}
  }
  return {hits,first};
 }
 const before=measure([0,0,0]);let after=before,rootShift=[0,0,0],attempts=0;
 if(before.hits&&maxRootShift>0){
  // 8 directions x 4 distances, smallest displacement first. Bound total
  // work and report an unresolved collision rather than silently widening.
  need(segments.length*Math.max(1,boxes.length)*33<=4000000,'Root collision search exceeds bounded work budget.');
  outer:for(let ring=1;ring<=4;ring++)for(let dir=0;dir<8;dir++){
   const angle=dir*Math.PI/4,d=maxRootShift*ring/4,offset=[Math.cos(angle)*d,0,Math.sin(angle)*d];
   attempts++;const found=measure(offset);
   if(found.hits===0){rootShift=offset;after=found;break outer;}
  }
 }
 const result={...after,beforeHits:before.hits,rootShift,attempts,staticBoxes:boxes.length,samples:times.length,radius,method:'sampled bone segments against expanded static world AABBs, not skinned mesh or continuous collision; dynamic, sensor, non-box and self-collision excluded'};
 if(reject)need(!result.hits,'Motion intersects static collider '+before.first?.colliderId+' (sampled skeletal proxy); no safe bounded relocation found.');
 return result;
}
function relocateRoot(motion,worldMatrix,shift){
 if(!shift.some(Boolean))return motion;
 const origin=transformPoint(invert(worldMatrix),[0,0,0]),point=transformPoint(invert(worldMatrix),shift),delta=point.map((v,k)=>v-origin[k]);
 need(delta.every(Number.isFinite),'Cannot relocate root through singular world transform.');
 // Only a horizontal rig-space offset preserves ground/foot clearance.
 need(Math.abs(delta[1])<1e-7,'Horizontal world relocation would change rig floor clearance; use upright parent transform.');
 const {rig}=motion,root=rig.bones[rig.boneIndexById.get(rig.rootId)],track=motion.tracks.find(t=>t.objectId===root.id);
 const keys=(track?.keyframes??[0,motion.duration].map(time=>({time,transform:root.restTransform}))).map(k=>({...k,transform:{...k.transform,position:k.transform.position.map((v,i)=>v+delta[i])}}));
 need(motion.tracks.filter(t=>t.objectId!==root.id).reduce((sum,t)=>sum+t.keyframes.length,keys.length)<=MAX_KEYS,'Root relocation exceeds key budget.');
 const next=createAnimationTrack(root.id,keys,track?.step);
 return {...motion,tracks:validateRigAnimationTracks(rig,[...motion.tracks.filter(t=>t.objectId!==root.id),next])};
}

export async function prepareMotion(rig,args={}){
 const {prompt='wave',reference,root,footLock=false,overrides}=args;
 need(root==null||['keep','bone','in-place'].includes(root),'Unknown root motion mode.');
 need(rig.bones.length<=MAX_BONES,'Motion target exceeds bone budget.');
 const intent=reference?null:motionIntent(prompt);
 const mode=root??intent?.root??'keep';
 for(const key of ['maxFootDrift','maxFootPenetration'])if(args[key]!=null)need(footLock&&finite(args[key],0,1000),'Invalid '+key+' bound (enable foot lock and supply 0–1000 rig units).');
 need(args.maxFootDrift==null||mode!=='in-place','A planted drift bound requires travelling motion; in-place slides by design.');
 if(reference)need(reference.rig.bones.length<=MAX_BONES&&reference.duration<=120&&reference.fps<=60&&Math.round(reference.duration*reference.fps+1)*(reference.rig.bones.length+rig.bones.length)<=MAX_KEYS,'Reference retarget exceeds bounded frame or bone budget; trim/downsample first.');
 let result=reference?buildPerformance(reference,rig,{overrides,footLock,root:root==='in-place'?'inPlace':root??'keep',reduce:true}):generated(rig,intent);
 // Use the same cleanup as captured motion. Ground locking samples travelling
 // motion before optional in-place extraction, so drift metrics remain meaningful.
 if(!reference){
  const report=[...result.warnings];
  if(footLock&&intent.preset==='walk'){
   const out=lockFeet(result,{ground:()=>restFloor(rig)});
   result={...out.motion,contactReport:out.report};
   for(const f of out.report)report.push(f.boneId+': '+f.contacts.length+' contacts; slide '+f.before.drift.toFixed(4)+' → '+f.after.drift.toFixed(4)+' m.');
  }
  if(mode!=='keep'&&intent.preset==='walk')result=extractRootMotion(result,hipsOf(rig),{mode:mode==='in-place'?'inPlace':mode}).motion;
  result={...result,report};
 }
 need(result.tracks.reduce((s,t)=>s+t.keyframes.length,0)<=MAX_KEYS,'Generated motion exceeds key budget.');
 const report=[...(reference?.warnings??[]),...(result.report??[])],tracks=constrainTrackKeys(rig,result.tracks,args.jointLimits,report);
 let motion={...result,report,tracks:validateRigAnimationTracks(rig,tracks)};
 if(args.sceneCollision){
  const audit=auditStaticCollision(motion,args.sceneCollision);
  if(audit.rootShift.some(Boolean)){
   motion=relocateRoot(motion,args.sceneCollision.worldMatrix,audit.rootShift);
   const checked=auditStaticCollision(motion,{...args.sceneCollision,maxRootShift:0});
   need(checked.hits===0,'Relocated authored root did not clear sampled static collider.');
  }
  motion.collisionAudit=audit;
  report.push('Static collision proxy: '+audit.beforeHits+' → '+audit.hits+' sampled segment-box intersections across '+audit.staticBoxes+' boxes; '+audit.method+'.');
  if(audit.rootShift.some(Boolean))report.push('Proposed whole-clip horizontal root relocation '+audit.rootShift.map(v=>v.toFixed(4)).join(', ')+' world units; does not reroute path or alter articulation.');
 }
 if(footLock&&result.contactReport?.length){
  const contactAudit=finalContactAudit(motion,result.contactReport,mode==='in-place'?'in-place':'travelling');
  motion.contactAudit=contactAudit;
  report.push('Final sampled foot contact ('+contactAudit.referenceFrame+'): max planted drift '+contactAudit.maxDrift.toFixed(4)+', max ankle/toe floor-clearance proxy violation '+contactAudit.maxPenetration.toFixed(4)+' rig units; not mesh/obstacle collision.');
  if(mode==='in-place')report.push('In-place motion slides unless travelling displacement is restored.');
  if(args.maxFootDrift!=null){
   need(contactAudit.feet.some(f=>f.contacts>0),'Cannot verify drift bound without detected contacts.');
   need(contactAudit.maxDrift<=args.maxFootDrift,'Final planted drift exceeds configured bound.');
  }
  if(args.maxFootPenetration!=null)need(contactAudit.maxPenetration<=args.maxFootPenetration,'Final floor clearance exceeds configured penetration bound.');
 }else need(args.maxFootDrift==null&&args.maxFootPenetration==null,'Foot clearance bounds require a supported foot-lock motion.');

 return motion;
}
function selected(host){
 const v=host.view(),mesh=v?.selectedObject,state=v?.riggedMeshes?.get(mesh);
 need(v?.modelRoot&&mesh&&state&&!host.busy?.()&&v.componentMode==='object'&&!v.animationPlaying&&!v.paint&&!v.weights&&!v.sculptMode&&!v.retopo&&!v.renderingFilm,'Select an editable rig in Object mode and stop playback.');
 return {v,mesh,state};
}
const snapshotPose=state=>new Map([...state.bones].map(([id,bone])=>[id,Object.fromEntries(['position','quaternion','scale'].map(k=>[k,bone[k].toArray()]))]));
const setPose=(state,poses)=>{for(const [id,p] of poses){const b=state.bones.get(id);for(const [k,value] of Object.entries(p))b[k].fromArray(value);}};
function refresh(v){
 v.onAnimationChange(v.describeAnimation());v.onEditChange(v.describeEditState());
}
function install(v,state,tracks,poses,events,time){
 state.tracks=tracks;state.events=events;
 setPose(state,poses);v.animationCurrentTime=time;v.applyAnimationPose(time);
}
export function applyAiMotion(host,v,mesh,state,result,granted){
 const now=selected(host);need(now.v===v&&now.mesh===mesh&&now.state===state,'Rig selection changed; retry.');
 const tracks=new Map(validateRigAnimationTracks(state.rig,result.tracks).map(t=>[t.objectId,t]));
 const old=state.tracks,poses=snapshotPose(state),events=structuredClone(state.events??[]),time=v.animationCurrentTime??0,clip=v.importedClip;
 const entry={kind:'ai-motion',mesh,state,tracks:old,poses,events,time,clip,expected:keyStamp(tracks),expectedEvents:'[]',hadEdits:v.hasEdits};
 granted();
 try{v.releaseBakedClip?.();
 install(v,state,tracks,new Map(state.rig.bones.map(b=>[b.id,b.restTransform])),[],0);}
 catch(error){if(clip!==undefined&&v.importedClip!==clip)v.bindImportedClip(clip);install(v,state,old,poses,events,time);throw error;}
 v.editHistory.push(entry);v.trimEditHistory();v.hasEdits=true;refresh(v);host.checkpoint?.();
 return {tracks:tracks.size,keys:result.tracks.reduce((s,t)=>s+t.keyframes.length,0),duration:result.duration,report:result.report,contactAudit:result.contactAudit,collisionAudit:result.collisionAudit};
}
export function swapAiMotionHistory(v,entry){
 const {mesh,state}=entry;
 need(v.riggedMeshes.get(mesh)===state&&!v.animationPlaying&&keyStamp(state.tracks)===entry.expected&&JSON.stringify(state.events??[])===entry.expectedEvents,'Rig or animation keys/events changed since the AI motion edit.');
 const inverse={kind:'ai-motion',mesh,state,tracks:state.tracks,poses:snapshotPose(state),events:structuredClone(state.events??[]),time:v.animationCurrentTime??0,clip:v.importedClip,expected:keyStamp(entry.tracks),expectedEvents:JSON.stringify(entry.events),hadEdits:v.hasEdits};
 if(entry.clip!==undefined&&v.importedClip!==entry.clip)v.bindImportedClip(entry.clip);
 install(v,state,entry.tracks,entry.poses,entry.events,entry.time);return inverse;
}
async function prepareSelected(host,args,granted,reference){
 const {v,mesh,state}=selected(host),before=keyStamp(state.tracks);
 const readLimits=()=>Object.fromEntries([...state.bones].filter(([,bone])=>Number.isFinite(bone.userData?.limit)).map(([id,bone])=>[id,bone.userData.limit]));
 const collisionSnapshot=()=>{
  if(!args.checkStaticCollision)return undefined;
  const physics=globalThis.__gap7Physics?.host;
  need(physics?.getScene,'Static physics scene unavailable.');
  const parent=state.bones.get(state.rig.rootId)?.parent;
  need(parent?.matrixWorld,'Rig world transform unavailable.');
  // An authored skeleton proxy uses a single parent-space matrix; refuse
  // parent motion rather than claiming clearance for a different trajectory.
  const ancestors=new Set();
  for(let node=parent;node;node=node.parent){
   ancestors.add(node);
   const track=v.animationTracks?.get(v.animationObjectId?.(node,false));
   need(!track?.keyframes?.length,'Static collision audit cannot use an animated root ancestor.');
  }
  const clip=v.importedAction?.getClip();
  for(const track of clip?.tracks??[]){
   let binding;try{binding=PropertyBinding.parseTrackName(track.name);}catch{continue;}
   if(!['position','quaternion','rotation','scale','matrix'].includes(binding.propertyName))continue;
   // .bones[...] channels animate skeletal joints, not their root parent.
   if(binding.objectName)continue;
   const node=PropertyBinding.findNode(v.modelRoot,binding.nodeName);
   need(!ancestors.has(node),'Static collision audit cannot use an animated root ancestor.');
  }
  parent.updateWorldMatrix(true,false);
  return {scene:physics.getScene(),worldMatrix:parent.matrixWorld.toArray(),radius:args.collisionMargin??.02,maxRootShift:args.maxRootShift??0,reject:!args.preview};
 };
 const jointLimits=readLimits(),sceneCollision=collisionSnapshot(),result=await prepareMotion(state.rig,{...args,reference,jointLimits,sceneCollision});
 if(sceneCollision)need(JSON.stringify({...collisionSnapshot(),reject:sceneCollision.reject})===JSON.stringify(sceneCollision),'Static collision scene or rig transform changed; retry.');
 need(JSON.stringify(readLimits())===JSON.stringify(jointLimits),'Joint limits changed during preparation; retry.');
 need(keyStamp(state.tracks)===before,'Rig keys changed during preparation; retry.');
 if(args.preview===true)return {duration:result.duration,tracks:result.tracks.length,keys:result.tracks.reduce((s,t)=>s+t.keyframes.length,0),report:result.report,contactAudit:result.contactAudit,collisionAudit:result.collisionAudit};
 need(args.replace===true,'Explicitly approve replacing the selected rig keys.');
 return applyAiMotion(host,v,mesh,state,result,granted);
}

export async function diagnoseSelectedRig(host){
 const {v,mesh,state}=selected(host),root=v.modelRoot,clip=v.importedAction?.getClip(),trackStamp=keyStamp(state.tracks),unchanged=poseSnapshot(mesh,{world:true}),objectTracks=new Map();
 root.traverse(node=>{const id=v.animationObjectId(node,false),track=v.animationTracks.get(id);if(track)objectTracks.set(node,track);});
 const objectStamp=keyStamp(v.animationTracks),face=facialClip(mesh),faceStamp=JSON.stringify(face??null);
 const active=()=>host.view()===v&&v.modelRoot===root&&v.selectedObject===mesh&&!host.busy?.()&&!v.animationPlaying&&v.riggedMeshes.get(mesh)===state&&v.importedAction?.getClip()===clip&&keyStamp(state.tracks)===trackStamp&&keyStamp(v.animationTracks)===objectStamp&&JSON.stringify(facialClip(mesh)??null)===faceStamp&&unchanged();
 const result=await auditRigTimeline(root,mesh,state,clip,{active,objectTracks,facialClip:face,yieldFrame:()=>new Promise(resolve=>setTimeout(resolve,0))});
 need(active(),'Rig or scene changed while checking.');
 const g=mesh.geometry,skin=g.attributes.skinWeight,ids=g.attributes.skinIndex;
 let invalidWeights=0,maxWeightError=0;
 for(let i=0;i<skin.count;i++){
  const w=[skin.getX(i),skin.getY(i),skin.getZ(i),skin.getW(i)],indices=[ids.getX(i),ids.getY(i),ids.getZ(i),ids.getW(i)],error=Math.abs(w.reduce((a,b)=>a+b,0)-1);
  maxWeightError=Math.max(maxWeightError,error);
  if(!Number.isFinite(error)||error>1e-4||w.some((x,k)=>x<0||x>1||x>0&&(!Number.isInteger(indices[k])||indices[k]<0||indices[k]>=mesh.skeleton.bones.length)))invalidWeights++;
 }
 return {bones:state.rig.bones.length,vertices:skin.count,invalidWeights,maxWeightError,configuredJointLimits:state.rig.bones.filter(b=>Number.isFinite(state.bones.get(b.id)?.userData.limit)).length,...result,limitations:'Sampled selected body strain/floor, not full continuous cloth or scene collision proof.'};
}
export const tools=[
 {name:'ai_motion_intent',description:'Interpret supported constrained local motion prompt. Not neural inference.',read:true,properties:{prompt:{type:'string',maxLength:300}},required:['prompt'],run:(_host,args)=>motionIntent(args.prompt)},
 {name:'ai_motion_preview',description:'Preview procedural motion key count and cleanup metrics for selected rig, without mutation.',read:true,properties:{prompt:{type:'string',maxLength:300},root:{type:'string',enum:['keep','bone','in-place']},footLock:{type:'boolean'},checkStaticCollision:{type:'boolean'},collisionMargin:{type:'number',minimum:0,maximum:1},maxRootShift:{type:'number',minimum:0,maximum:2},maxFootDrift:{type:'number',minimum:0,maximum:1000},maxFootPenetration:{type:'number',minimum:0,maximum:1000}},required:['prompt'],run:(host,args)=>prepareSelected(host,{...args,preview:true},()=>{})},
 {name:'ai_motion_apply',description:'Apply editable procedural motion to selected rig. Replaces bone keys, requires explicit approval, supports undo/redo.',properties:{prompt:{type:'string',maxLength:300},root:{type:'string',enum:['keep','bone','in-place']},footLock:{type:'boolean'},checkStaticCollision:{type:'boolean'},collisionMargin:{type:'number',minimum:0,maximum:1},maxRootShift:{type:'number',minimum:0,maximum:2},maxFootDrift:{type:'number',minimum:0,maximum:1000},maxFootPenetration:{type:'number',minimum:0,maximum:1000},replace:{type:'boolean'}},required:['prompt','replace'],run:prepareSelected},
 {name:'ai_motion_worker_apply',description:'Apply verified motion JSON asset from succeeded worker job to selected rig through retargeting. Requires explicit replacement.',properties:{id:{type:'string'},asset:{type:'string'},root:{type:'string',enum:['keep','bone','in-place']},footLock:{type:'boolean'},checkStaticCollision:{type:'boolean'},collisionMargin:{type:'number',minimum:0,maximum:1},maxRootShift:{type:'number',minimum:0,maximum:2},maxFootDrift:{type:'number',minimum:0,maximum:1000},maxFootPenetration:{type:'number',minimum:0,maximum:1000},replace:{type:'boolean'}},required:['id','asset','replace'],run:async(host,args,granted)=>{
  need(args.replace===true,'Explicitly approve replacing the selected rig keys.');need(host.jobs,'Configure worker first.');
  const {v,mesh,state}=selected(host),prior=keyStamp(state.tracks),project=host.project(),jobs=host.jobs;
  const sameProject=()=>need(host.project()===project&&host.jobs===jobs,'Project or worker changed while reading motion.');
  const status=await jobs.status(args.id),asset=selectMotionArtifact(status,args.id,args.asset);sameProject();
  const reference=await verifyMotionArtifact(await jobs.download(args.id,args.asset,{expectedAsset:asset}),asset);sameProject();
  reference.warnings.push('Verified motion JSON bytes and structure only; not independent evidence of learned inference.');
  need(selected(host).state===state&&host.view()===v&&v.selectedObject===mesh&&keyStamp(state.tracks)===prior,'Selection or keys changed while downloading.');
  return prepareSelected(host,args,granted,reference);
 }},
 {name:'ai_motion_diagnose',description:'Read-only bounded isolated copy of actual rig timeline, checks skin weight normalization, joint limits, deformation strain and floor motion, including imported, authored and facial tracks.',read:true,run:diagnoseSelectedRig},
 {name:'ai_motion_verify',description:'Compare selected authored motion through real GLB and project track round trip.',read:true,run:async host=>{
  const {state}=selected(host),tracks=[...state.tracks.values()],duration=animationDuration(tracks);need(duration>0,'No authored motion to verify.');
  return checkRoundTrip({rig:state.rig,tracks,duration,fps:30});
 }}
];
// Prompt and seed -> configured worker -> BVH -> the same review and import path as a chosen file.
export async function generateWorkerMotion(jobs,{prompt,seed,seconds=4,project,signal,onStatus}){
 need(jobs,'Configure an AI worker first.');
 need(typeof prompt==='string'&&prompt.trim()&&prompt.length<=300,'Enter a motion prompt up to 300 characters.');
 need(Number.isInteger(seed)&&seed>=0&&seed<=2147483647,'Seed must be an integer from 0 to 2147483647.');
 need(finite(seconds,.5,10),'Seconds must be 0.5 to 10.');
 const provider=(await jobs.providers()).find(p=>p.operations?.includes('text-to-motion')&&p.available);
 need(provider,'The worker has no available text-to-motion provider.');
 const job=await jobs.submit({provider:provider.id,operation:'text-to-motion',input:{prompt,seconds},files:{},seed,project,idempotencyKey:crypto.randomUUID(),consent:true});
 const status=await jobs.wait(job.id,{signal,onStatus});
 need(status.id===job.id&&status.state==='succeeded',status.error??'Worker motion job '+status.state);
 const asset=status.manifest?.assets?.find(a=>a.name==='motion.bvh'&&a.kind==='motion');
 need(asset&&asset.bytes>0&&asset.bytes<=1024*1024,'Worker returned no bounded motion BVH.');
 const bytes=await jobs.download(job.id,asset.name,{signal,expectedAsset:asset});
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
 need(digest===asset.sha256,'Motion artifact hash changed after manifest.');
 const reviewed=await reviewSprongBvh(bytes),reference=validateMotionPayload(reviewed.motion);
 reference.warnings.push('Generated by the configured worker ('+provider.id+'); the editor cannot itself authenticate inference. Centimetres converted to metres.');
 return {reference,artifactSha256:asset.sha256,provider:provider.id};
}
function field(root,label,tag='input',values={}){const l=document.createElement('label'),f=document.createElement(tag);l.append(document.createTextNode(label+' '),f);Object.assign(f,values);root.append(l);return f;}
function action(root,title,fn,status){const b=document.createElement('button');b.type='button';b.textContent=title;root.append(b);b.onclick=async()=>{b.disabled=true;try{status.textContent=JSON.stringify(await fn(),null,2);}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};}
export function mount(root,host){
 const prompt=field(root,'Local motion prompt','input',{value:'wave',maxLength:300}),feet=field(root,'Lock feet during walk/reference','input',{type:'checkbox'}),mode=field(root,'Root','select');
 for(const x of ['prompt','keep','in-place','bone']){const o=document.createElement('option');o.value=o.textContent=x;mode.append(o);}
 const file=field(root,'Reference BVH, GLB, FBX','input',{type:'file',accept:'.bvh,.glb,.fbx,.gltf,.json'}),scale=field(root,'Reference scale','input',{type:'number',min:'0.0001',max:'1000',step:'any',value:'1'}),overrides=field(root,'Manual bone map (JSON)','textarea',{value:'{}',rows:3}),status=document.createElement('pre');status.style.whiteSpace='pre-wrap';
 const sprong=field(root,'Review external SprongMotion-format BVH (centimetres; origin unverified)','input',{type:'checkbox'});
 const drift=field(root,'Maximum planted drift (optional rig units)','input',{type:'number',min:'0',max:'1000',step:'any'}),penetration=field(root,'Maximum floor proxy penetration (optional rig units)','input',{type:'number',min:'0',max:'1000',step:'any'});
 const collision=field(root,'Check static physics boxes (skeletal proxy)','input',{type:'checkbox'}),margin=field(root,'Static collision margin (world units)','input',{type:'number',min:'0',max:'1',step:'any',value:'.02'});
 const relocate=field(root,'Maximum horizontal whole-clip relocation (world units; 0 disables)','input',{type:'number',min:'0',max:'2',step:'any',value:'0'});
 const options=()=>({maxRootShift:relocate.valueAsNumber,checkStaticCollision:collision.checked,collisionMargin:margin.valueAsNumber,prompt:prompt.value,root:mode.value==='prompt'?undefined:mode.value,footLock:feet.checked,maxFootDrift:drift.value===''?undefined:drift.valueAsNumber,maxFootPenetration:penetration.value===''?undefined:penetration.valueAsNumber});
 const confirmKeys=()=>{need(window.confirm('Replace currently authored bone keys? '+(collision.checked&&relocate.valueAsNumber>0?'Allow whole-clip horizontal root relocation up to '+relocate.valueAsNumber+' world units. ':'')+'Main Undo will restore them.'),'Cancelled.');};
 action(root,'Preview local motion',()=>prepareSelected(host,{...options(),preview:true},()=>{}),status);
 action(root,'Apply local motion',()=>{confirmKeys();return prepareSelected(host,{...options(),replace:true},()=>{});},status);
 root.append(document.createTextNode(' Reference input also accepts normalized editable motion JSON (scale 1).'));
 const seed=field(root,'Worker motion seed','input',{type:'number',min:'0',max:'2147483647',step:'1',value:'1'}),seconds=field(root,'Worker motion seconds','input',{type:'number',min:'0.5',max:'10',step:'any',value:'4'});
 action(root,'Generate motion on worker',async()=>{
  const request=options(),before=selected(host),keys=keyStamp(before.state.tracks),project=host.project();
  need(window.confirm('Send this motion prompt to the configured worker?'),'Motion generation cancelled.');
  const made=await generateWorkerMotion(host.jobs,{prompt:prompt.value,seed:seed.valueAsNumber,seconds:seconds.valueAsNumber,project,onStatus:s=>{status.textContent=s.state+' · '+s.message;}});
  need(host.project()===project&&selected(host).state===before.state&&keyStamp(before.state.tracks)===keys,'Project or selection changed while generating motion.');
  confirmKeys();const result=await prepareSelected(host,{...request,replace:true},()=>{},made.reference);
  return {...result,workerArtifact:{provider:made.provider,sha256:made.artifactSha256}};
 },status);
 action(root,'Retarget reference motion',async()=>{
  const f=file.files[0],reviewCandidate=sprong.checked;
  need(f&&f.size<=25*1024*1024,'Choose a reference motion file up to 25 MiB.');
  if(reviewCandidate)need(/\.bvh$/i.test(f.name)&&f.size<=1024*1024,'SprongMotion-format review requires a BVH file up to 1 MiB.');
  const mapping=JSON.parse(overrides.value);need(mapping&&typeof mapping==='object'&&!Array.isArray(mapping)&&Object.entries(mapping).length<=128&&Object.entries(mapping).every(([k,v])=>k.length<=128&&(v===null||typeof v==='string'&&v.length<=128)),'Invalid manual bone map.');
  const referenceScale=scale.valueAsNumber,request=options();
  if(!reviewCandidate)need(finite(referenceScale,.0001,1000),'Reference scale must be .0001–1000.');
  const before=selected(host),keys=keyStamp(before.state.tracks),project=host.project();
  const bytes=new Uint8Array(await f.arrayBuffer());
  if(!reviewCandidate&&/\.json$/i.test(f.name))need(bytes.length<=8*1024*1024&&referenceScale===1,'Editable motion JSON requires at most 8 MiB and reference scale 1.');
  const reviewed=reviewCandidate?await reviewSprongBvh(bytes):null;
  const reference=reviewed?validateMotionPayload(reviewed.motion):/\.json$/i.test(f.name)?validateMotionPayload(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))):await loadMotion(f.name,bytes,{fps:30,scale:referenceScale});
  if(reviewed)reference.warnings.push('External SprongMotion-format BVH compatibility only; origin and learned inference unverified. Centimetres converted to metres.');
  need(host.project()===project&&selected(host).state===before.state&&keyStamp(before.state.tracks)===keys,'Project or selection changed while reading reference.');
  confirmKeys();const result=await prepareSelected(host,{...request,replace:true,overrides:mapping},()=>{},reference);
  return reviewed?{...result,sourceReview:reviewed.proof}:result;
 },status);
 action(root,'Check combined rig deformation',()=>diagnoseSelectedRig(host),status);
 action(root,'Verify current animated rig',()=>tools.at(-1).run(host,{}),status);root.append(status);
}
