// Serializable rig, pose and editable animation assets. Existing Sculta rig and
// retarget kernels remain the authority for transform and hierarchy semantics.
import {createRig,validateRigAnimationTracks} from './rigging-core.mjs';
import {EASES,createEditableTrack,sampleEditable} from './animation-editor.mjs';
import {createAnimationTrack,animationDuration} from './animation-core.mjs';
import {buildRetargetMap,retargetClip,retargetPose} from './retarget.mjs';
const copy=structuredClone;
const kindSet=new Set(['rig','pose','animation']);
function named(x){if(typeof x!=='string'||!x.trim()||x.length>128)throw Error('Motion asset requires a name.');return x.trim();}
function checkedRig(rig){return createRig(rig?.bones??rig);}
function exactRig(a,b){return a.bones.length===b.bones.length&&a.bones.every(x=>{const y=b.bones[b.boneIndexById.get(x.id)];return !!y&&x.parentId===y.parentId&&['position','quaternion','scale'].every(k=>x.restTransform[k].every((v,i)=>Math.abs(v-y.restTransform[k][i])<1e-7));});}
function validatedRows(rows,rig){
 if(!Array.isArray(rows)||rows.length>256)throw Error('Invalid pose rows.');
 const seen=new Set();
 return rows.map(p=>{
   if(!rig.boneIndexById.has(p.boneId)||seen.has(p.boneId))throw Error('Pose has unknown or duplicate bone '+p.boneId);
   seen.add(p.boneId);
   return {boneId:p.boneId,transform:createAnimationTrack(p.boneId,[{time:0,transform:p.transform}]).keyframes[0].transform};
 });
}
function tracksFor(raw,rig){
 if(!Array.isArray(raw)||!raw.length)throw Error('Animation asset needs editable tracks.');
 const validated=validateRigAnimationTracks(rig,raw.map(x=>x.track??x));
 return validated.map((track,i)=>{
   if(!track.keyframes.length)throw Error('Empty motion track.');
   const curves=raw[i].curves??{};
   if(!curves||Array.isArray(curves)||typeof curves!=='object'||Object.keys(curves).length>track.keyframes.length)throw Error('Invalid animation curves.');
   for(const [t,c] of Object.entries(curves)){
     if(!track.keyframes.some(k=>Math.abs(k.time-Number(t))<1e-6)||!c||['out','in'].some(k=>!Array.isArray(c[k])||c[k].length!==2||c[k].some(v=>!Number.isFinite(v)||v<0||v>1)))throw Error('Invalid animation curve handles.');
   }
   return {track,curves:copy(curves)};
 });
}
export function createMotionAsset({kind,name,rig,tracks=[],pose=[],events=[],loop=false}={}){
 if(!kindSet.has(kind))throw Error('Unknown motion asset kind.');
 const source=checkedRig(rig),base={version:1,kind,name:named(name),rig:{bones:copy(source.bones)}};
 if(kind==='rig')return base;
 if(kind==='pose'){base.pose=validatedRows(pose,source);if(!base.pose.length)throw Error('Pose is empty.');return base;}
 base.tracks=tracksFor(tracks,source);
 base.duration=animationDuration(base.tracks.map(x=>x.track));
 if(base.duration>120)throw Error('Motion clips are limited to 120 seconds.');
 base.events=validateMotionEvents(events,base.duration);
 base.loop=loop===true;return base;
}
export function rigCompatibility(asset,targetRig,{overrides={}}={}){
 const source=checkedRig(asset.rig),target=checkedRig(targetRig),exact=exactRig(source,target);
 if(exact)return {exact:true,mapped:source.bones.length,unmapped:[],warnings:[]};
 const built=buildRetargetMap(source,target,{overrides,useLandmarks:false});
 if(!built.ok)return {exact:false,mapped:0,unmapped:source.bones.map(b=>b.id),warnings:built.issues??[]};
 const map=built.value,ids=new Set(map.mappings.map(x=>x.sourceId));
 const needed=asset.kind==='animation'?asset.tracks.map(t=>(t.track??t).objectId):asset.kind==='pose'?asset.pose.map(p=>p.boneId):source.bones.map(b=>b.id);
 const unmapped=needed.filter(id=>!ids.has(id));
 const sourceBy=new Map(source.bones.map(b=>[b.id,b])),targetBy=new Map(target.bones.map(b=>[b.id,b])),mapping=new Map(map.mappings.map(m=>[m.sourceId,m.targetId]));
 // Require mapped parent relationships for the actually animated chains.
 const incompatible=needed.filter(id=>{
   const a=sourceBy.get(id),b=targetBy.get(mapping.get(id));
   return a&&b&&(a.parentId===null?b.parentId!==null:mapping.get(a.parentId)!==b.parentId);
 });
 return {exact:false,mapped:map.mappings.length,unmapped,incompatible,warnings:map.warnings??[],map};
}
export function applyMotionAsset(input,targetRig,{allowRetarget=false,overrides={},sampleRate=30}={}){
 if(input?.version!==1)throw Error('Unsupported motion asset version.');
 const asset=createMotionAsset(input),source=checkedRig(asset.rig),target=checkedRig(targetRig),compatibility=rigCompatibility(asset,target,{overrides});
 if(asset.kind==='rig'){
   if(!compatibility.exact)throw Error('Rig asset does not replace a different existing rig.');
   return {mode:'exact',rig:copy(asset.rig),compatibility};
 }
 if(compatibility.exact)return {mode:'exact',...(asset.kind==='pose'?{pose:copy(asset.pose)}:{tracks:copy(asset.tracks),events:copy(asset.events),duration:asset.duration,loop:asset.loop}),compatibility};
 if(!allowRetarget)throw Error('Rig differs; explicitly enable retargeting.');
 if(compatibility.unmapped.length||compatibility.incompatible?.length||!compatibility.map)throw Error('Cannot map required bone chains safely.');
 if(asset.kind==='pose'){
   const result=retargetPose(source,target,asset.pose,compatibility.map);
   if(!result.ok)throw Error('Pose retarget failed.');
   const keep=new Set(asset.pose.map(row=>compatibility.map.mappings.find(m=>m.sourceId===row.boneId)?.targetId));
   return {mode:'retargeted',pose:Object.entries(result.value).filter(([id])=>keep.has(id)).map(([boneId,transform])=>({boneId,transform})),compatibility};
 }
 if(!Number.isFinite(sampleRate)||sampleRate<1||sampleRate>60||Math.ceil(asset.duration*sampleRate)*target.bones.length>200000)throw Error('Retarget bake exceeds sample budget.');
 // Bake source Bézier curves before retargeting, because the core solver accepts
 // native tracks, not the editor curve side-table.
 const native=asset.tracks.map(t=>{
   const count=Math.ceil(asset.duration*sampleRate),times=Array.from({length:count+1},(_,i)=>Math.min(asset.duration,i/sampleRate));
   return createAnimationTrack(t.track.objectId,times.map(time=>({time,transform:sampleEditable(t,time)})),t.track.step);
 });
 const result=retargetClip(source,target,native,compatibility.map,{sampleRate});
 if(!result.ok)throw Error('Animation retarget failed.');
 return {mode:'retargeted',duration:result.value.duration,tracks:result.value.tracks.map(track=>({track,curves:{}})),events:copy(asset.events),loop:asset.loop,compatibility};
}

// Adapter for existing live rig states. Validate all target data before touching
// bones/tracks. The host owns its existing undo checkpoint and UI refresh.
export function applyMotionToRigState(asset,state,options={}){
 if(!state?.rig||!(state.bones instanceof Map)||!(state.tracks instanceof Map))throw Error('Select an editable rig.');
 const result=applyMotionAsset(asset,state.rig,options);
 if(asset.kind==='rig')return result;
 if(asset.kind==='pose'){
   const pending=result.pose.map(row=>{const bone=state.bones.get(row.boneId);
     if(!bone||['position','quaternion','scale'].some(k=>typeof bone[k]?.fromArray!=='function'))throw Error('Missing live bone '+row.boneId);
     return {bone,transform:row.transform};});
   for(const {bone,transform} of pending)for(const k of ['position','quaternion','scale'])bone[k].fromArray(transform[k]);
 }else{
   const pending=result.tracks.map(t=>{
     if(!state.bones.has(t.track.objectId))throw Error('Missing live bone '+t.track.objectId);
     // Native tracks preserve Bézier timing through equivalent handles; exact
     // editable side table is returned separately for hosts with curve support.
     const frames=t.track.keyframes.map((k,i)=>{
       const next=t.track.keyframes[i+1];
       if(!next)return k;
       const a=t.curves[String(k.time)],b=t.curves[String(next.time)];
       if(!a&&!b)return k;
       const out=(a??EASES.linear).out,inn=(b??EASES.linear).in;
       // Editable hold segments use both zero handles; native Bézier does not.
       // Add an exact sparse near-end hold key when representing this segment.
       return {...k,ease:[...out,...inn]};
     });
     // True hold segments need a key immediately preceding the next transition
     // because native whole-track step would alter other curves.
     for(let i=frames.length-2;i>=0;i--){
       const a=frames[i],b=frames[i+1];
       if(a.ease?.every(v=>v===0)&&b.time-a.time>1e-6){
         frames[i]={...a};delete frames[i].ease;
         frames.splice(i+1,0,{time:b.time-Math.min(1e-5,(b.time-a.time)*.001),transform:a.transform});
       }
     }
     return createAnimationTrack(t.track.objectId,frames,t.track.step);
   });
   for(const t of pending)state.tracks.set(t.objectId,t);
   state.events=copy(result.events??[]);
 }
 return result;
}

// Capture the exact native rest rig, current pose, or editable keyed tracks.
// Actual clip events may be supplied by the host, never invented.
export function captureMotionFromRigState(state,{kind='animation',name,events,loop=false}={}){
 if(!state?.rig||!(state.bones instanceof Map)||!(state.tracks instanceof Map))throw Error('Select an editable rig.');
 const options={kind,name,rig:state.rig,events:events??state.events??[],loop};
 if(kind==='pose') options.pose=state.rig.bones.map(def=>{
   const bone=state.bones.get(def.id);
   if(!bone||['position','quaternion','scale'].some(k=>typeof bone[k]?.toArray!=='function'))throw Error('Missing live bone '+def.id);
   return {boneId:def.id,transform:Object.fromEntries(['position','quaternion','scale'].map(k=>[k,bone[k].toArray()]))};
 });
 if(kind==='animation') options.tracks=[...state.tracks.values()].filter(t=>Array.isArray(t.keyframes)&&t.keyframes.length).map(track=>({track,curves:{}}));
 return createMotionAsset(options);
}
export function captureMotionFromViewport(view,options){
 if(view?.animationPlaying)throw Error('Pause playback before capturing a reusable motion asset.');
 if(view?.componentMode!=='object'||view.weights?.drawing)throw Error('Finish the current edit and use Object mode.');
 const state=view.riggedMeshes?.get(view.selectedObject);
 return captureMotionFromRigState(state,options);
}

// Marker metadata is deliberately inert. Events are authored only as names and
// times, not executable callbacks or scripts.
export function validateMotionEvents(events=[],duration=0){
 if(!Number.isFinite(duration)||duration<0||!Array.isArray(events)||events.length>1024)throw Error('Invalid animation events.');
 return events.map(e=>{
   if(!e||!Number.isFinite(e.time)||e.time<0||e.time>duration)throw Error('Animation event outside clip.');
   return {time:e.time,name:named(e.name)};
 }).sort((a,b)=>a.time-b.time||a.name.localeCompare(b.name));
}
export function setMotionEvents(state,events){
 if(!(state?.tracks instanceof Map))throw Error('Select an editable rig.');
 const duration=animationDuration([...state.tracks.values()]);
 const result=validateMotionEvents(events,duration);state.events=result;return result;
}
