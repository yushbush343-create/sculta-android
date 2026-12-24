// Gap 14 editable motion adapter: constrained language → procedural clips, or
// reference motion from BVH/GLB/FBX and worker manifests → Gap6 cleanup.
import {createRig,validateRigAnimationTracks} from './rigging-core.mjs';
import {createAnimationTrack,animationDuration} from './animation-core.mjs';
import {quatMultiply,quatFromAxisAngle} from './rig-contract.mjs';
import {semanticRoles,hipsOf,restFloor} from './motion-retarget.mjs';
import {worldOf} from './motion-core.mjs';
import {personWalk} from './gait.mjs';
import {loadMotion} from './motion-import.mjs';
import {buildPerformance,checkRoundTrip} from './motion-studio.mjs';
import {lockFeet} from './motion-feet.mjs';
import {extractRootMotion} from './motion-root.mjs';
import {keyStamp} from './channel-ownership.mjs';
import {auditRigTimeline} from './skinned-clip-audit.mjs';
import {poseSnapshot} from './skinned-pose-diagnostic.mjs';
import {active as facialClip} from './morph.mjs';

const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const MAX_KEYS=100000,MAX_BONES=128;
export function motionIntent(prompt){
 need(typeof prompt==='string'&&prompt.length<=300,'Give a motion prompt (at most 300 characters).');
 const p=prompt.trim().toLowerCase();
 const match=p.match(/^(walk|wave|idle|breathe|breathing idle)(?: (slowly|quickly|in place)){0,2}$/);
 need(match,'Supported local prompts: walk, wave, idle, breathe, optionally slowly, quickly or in place. Arbitrary neural text-to-motion needs a configured worker.');
 const preset=['idle','breathe','breathing idle'].includes(match[1])?'idle':match[1];
 return {preset,speed:p.includes('slowly')?.7:p.includes('quickly')?1.3:1,root:p.includes('in place')?'in-place':'keep'};
}
export function validateMotionPayload(data){
 need(data&&data.version===1&&data.rig&&Array.isArray(data.rig.bones)&&data.rig.bones.length<=MAX_BONES,'Invalid motion rig or version.');
 need(finite(data.fps,1,60),'Motion fps must be 1–60.');
 need(finite(data.duration,.01,120),'Motion duration must be up to 120 seconds.');
 need(Array.isArray(data.tracks)&&data.tracks.length>0&&data.tracks.length<=MAX_BONES,'Invalid motion tracks.');
 let size=0;for(const t of data.tracks){need(Array.isArray(t?.keyframes)&&t.keyframes.length>0,'Empty motion track.');size+=t.keyframes.length;need(size<=MAX_KEYS,'Motion key budget exceeded.');for(const k of t.keyframes)need(finite(k?.time,0,data.duration+1e-6),'Key time exceeds duration.');}
 const rig=createRig(data.rig.bones),tracks=validateRigAnimationTracks(rig,data.tracks);
 need(Math.abs(animationDuration(tracks)-data.duration)<1e-5,'Motion duration disagrees with tracks.');
 return {rig,tracks,duration:data.duration,fps:data.fps,warnings:[]};
}
function generated(rig,intent){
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
  channel('upperarm.L',[0,0,1],u=>1.05*envelope(u),true);
  channel('forearm.L',[0,0,1],u=>.5*w(3*u)*envelope(u),true);
  channel('head',[0,1,0],u=>.08*envelope(u));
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
export async function prepareMotion(rig,args={}){
 const {prompt='wave',reference,root,footLock=false,overrides}=args;
 need(root==null||['keep','bone','in-place'].includes(root),'Unknown root motion mode.');
 need(rig.bones.length<=MAX_BONES,'Motion target exceeds bone budget.');
 const intent=reference?null:motionIntent(prompt);
 if(reference)need(reference.rig.bones.length<=MAX_BONES&&reference.duration<=120&&reference.fps<=60&&Math.round(reference.duration*reference.fps+1)*(reference.rig.bones.length+rig.bones.length)<=MAX_KEYS,'Reference retarget exceeds bounded frame or bone budget; trim/downsample first.');
 let result=reference?buildPerformance(reference,rig,{overrides,footLock,root:root==='in-place'?'inPlace':root??'keep',reduce:true}):generated(rig,intent);
 // Use the same cleanup as captured motion. Ground locking samples travelling
 // motion before optional in-place extraction, so drift metrics remain meaningful.
 if(!reference){
  const report=[...result.warnings];
  if(footLock&&intent.preset==='walk'){
   const out=lockFeet(result,{ground:()=>restFloor(rig)});
   result=out.motion;
   for(const f of out.report)report.push(f.boneId+': '+f.contacts.length+' contacts; slide '+f.before.drift.toFixed(4)+' → '+f.after.drift.toFixed(4)+' m.');
  }
  const mode=root??intent.root;
  if(mode!=='keep'&&intent.preset==='walk')result=extractRootMotion(result,hipsOf(rig),{mode:mode==='in-place'?'inPlace':mode}).motion;
  result={...result,report};
 }
 need(result.tracks.reduce((s,t)=>s+t.keyframes.length,0)<=MAX_KEYS,'Generated motion exceeds key budget.');
 return {...result,tracks:validateRigAnimationTracks(rig,result.tracks)};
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
 return {tracks:tracks.size,keys:result.tracks.reduce((s,t)=>s+t.keyframes.length,0),duration:result.duration,report:result.report};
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
 const result=await prepareMotion(state.rig,{...args,reference});
 need(keyStamp(state.tracks)===before,'Rig keys changed during preparation; retry.');
 if(args.preview===true)return {duration:result.duration,tracks:result.tracks.length,keys:result.tracks.reduce((s,t)=>s+t.keyframes.length,0),report:result.report};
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
 {name:'ai_motion_intent',description:'Interpret supported constrained local motion prompt. Not neural inference.',read:true,properties:{prompt:{type:'string'}},required:['prompt'],run:(_host,args)=>motionIntent(args.prompt)},
 {name:'ai_motion_preview',description:'Preview procedural motion key count and cleanup metrics for selected rig, without mutation.',read:true,properties:{prompt:{type:'string'},root:{type:'string',enum:['keep','bone','in-place']},footLock:{type:'boolean'}},required:['prompt'],run:(host,args)=>prepareSelected(host,{...args,preview:true},()=>{})},
 {name:'ai_motion_apply',description:'Apply editable procedural motion to selected rig. Replaces bone keys, requires explicit approval, supports undo/redo.',properties:{prompt:{type:'string'},root:{type:'string',enum:['keep','bone','in-place']},footLock:{type:'boolean'},replace:{type:'boolean'}},required:['prompt','replace'],run:prepareSelected},
 {name:'ai_motion_worker_apply',description:'Apply verified motion JSON asset from succeeded worker job to selected rig through retargeting. Requires explicit replacement.',properties:{id:{type:'string'},asset:{type:'string'},root:{type:'string',enum:['keep','bone','in-place']},footLock:{type:'boolean'},replace:{type:'boolean'}},required:['id','asset','replace'],run:async(host,args,granted)=>{
  need(args.replace===true,'Explicitly approve replacing the selected rig keys.');need(host.jobs,'Configure worker first.');
  const {v,mesh,state}=selected(host),prior=keyStamp(state.tracks);
  const status=await host.jobs.status(args.id),asset=status.manifest?.assets?.find(a=>a.name===args.asset&&a.kind==='motion');
  need(status.state==='succeeded'&&asset&&asset.bytes<=8*1024*1024,'Choose a successful bounded motion asset.');
  const bytes=await host.jobs.download(args.id,args.asset),reference=validateMotionPayload(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
  need(selected(host).state===state&&host.view()===v&&v.selectedObject===mesh&&keyStamp(state.tracks)===prior,'Selection or keys changed while downloading.');
  return prepareSelected(host,args,granted,reference);
 }},
 {name:'ai_motion_diagnose',description:'Read-only bounded isolated copy of actual rig timeline, checks skin weight normalization, joint limits, deformation strain and floor motion, including imported, authored and facial tracks.',read:true,run:diagnoseSelectedRig},
 {name:'ai_motion_verify',description:'Compare selected authored motion through real GLB and project track round trip.',read:true,run:async host=>{
  const {state}=selected(host),tracks=[...state.tracks.values()],duration=animationDuration(tracks);need(duration>0,'No authored motion to verify.');
  return checkRoundTrip({rig:state.rig,tracks,duration,fps:30});
 }}
];
function field(root,label,tag='input',values={}){const l=document.createElement('label'),f=document.createElement(tag);l.append(document.createTextNode(label+' '),f);Object.assign(f,values);root.append(l);return f;}
function action(root,title,fn,status){const b=document.createElement('button');b.type='button';b.textContent=title;root.append(b);b.onclick=async()=>{b.disabled=true;try{status.textContent=JSON.stringify(await fn(),null,2);}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};}
export function mount(root,host){
 const prompt=field(root,'Local motion prompt','input',{value:'wave',maxLength:300}),feet=field(root,'Lock feet during walk/reference','input',{type:'checkbox'}),mode=field(root,'Root','select');
 for(const x of ['keep','in-place','bone']){const o=document.createElement('option');o.value=o.textContent=x;mode.append(o);}
 const file=field(root,'Reference BVH, GLB, FBX','input',{type:'file',accept:'.bvh,.glb,.fbx,.gltf'}),scale=field(root,'Reference scale','input',{type:'number',min:'0.0001',max:'1000',step:'any',value:'1'}),overrides=field(root,'Manual bone map (JSON)','textarea',{value:'{}',rows:3}),status=document.createElement('pre');status.style.whiteSpace='pre-wrap';
 const options=()=>({prompt:prompt.value,root:mode.value,footLock:feet.checked});
 const confirmKeys=()=>{need(window.confirm('Replace currently authored bone keys? Main Undo will restore them.'),'Cancelled.');};
 action(root,'Preview local motion',()=>prepareSelected(host,{...options(),preview:true},()=>{}),status);
 action(root,'Apply local motion',()=>{confirmKeys();return prepareSelected(host,{...options(),replace:true},()=>{});},status);
 action(root,'Retarget reference motion',async()=>{
  const f=file.files[0];need(f&&f.size<=25*1024*1024,'Choose a reference motion file up to 25 MiB.');
  const mapping=JSON.parse(overrides.value);need(mapping&&typeof mapping==='object'&&!Array.isArray(mapping)&&Object.entries(mapping).length<=128&&Object.entries(mapping).every(([k,v])=>k.length<=128&&(v===null||typeof v==='string'&&v.length<=128)),'Invalid manual bone map.');
  need(finite(scale.valueAsNumber,.0001,1000),'Reference scale must be .0001–1000.');
  const before=selected(host),keys=keyStamp(before.state.tracks),reference=await loadMotion(f.name,new Uint8Array(await f.arrayBuffer()),{fps:30,scale:scale.valueAsNumber});
  need(selected(host).state===before.state&&keyStamp(before.state.tracks)===keys,'Selection changed while reading reference.');
  confirmKeys();return prepareSelected(host,{...options(),replace:true,overrides:mapping},()=>{},reference);
 },status);
 action(root,'Check combined rig deformation',()=>diagnoseSelectedRig(host),status);
 action(root,'Verify current animated rig',()=>tools.at(-1).run(host,{}),status);root.append(status);
}
