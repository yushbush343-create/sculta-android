import * as T from '../vendor/three/build/three.module.js';
import {createRig,validateRigAnimationTracks} from './rigging-core.mjs';

const finite=a=>a.every(Number.isFinite);
const validMatrix=m=>m?.isMatrix4&&finite(m.elements)&&Math.abs(m.determinant())>1e-12;
const fail=message=>{throw Error(message);};
/** Derive a read-only conventional GLB skin rig from inverse binds; never use
 * current animated joint local transforms as the rest pose. Only contiguous
 * single-root joint hierarchies and TRS (no shear) are accepted. */
export function extractImportedRetargetSource(root,mesh,clip,{sampleRate=30}={}){
 if(!root||!mesh?.isSkinnedMesh||!clip||!Number.isFinite(clip.duration)||clip.duration<=0||!Number.isFinite(sampleRate)||sampleRate<1||sampleRate>120)fail('Choose an imported skeletal animation clip and valid sample rate.');
 const {bones,boneInverses}=mesh.skeleton??{};
 if(!Array.isArray(bones)||!bones.length||bones.length>256||boneInverses?.length!==bones.length||new Set(bones).size!==bones.length||!boneInverses.every(validMatrix))fail('Invalid imported inverse bind matrices.');
 if(!Array.isArray(clip.tracks)||clip.tracks.length>10000)fail('Imported animation track budget exceeded.');
 const set=new Set(bones),roots=bones.filter(b=>!set.has(b.parent));
 if(roots.length!==1||!roots[0].parent||bones.some(b=>!b.isBone||root.getObjectById(b.id)!==b))fail('Imported skin must have one contiguous root and scene-owned bones.');
 root.updateWorldMatrix(true,true);
 if(!validMatrix(roots[0].parent.matrixWorld))fail('Invalid imported root parent basis.');
 const byBone=new Map(bones.map((b,i)=>[b,{id:'joint-'+i,restWorld:boneInverses[i].clone().invert(),tracks:new Map()}]));
 const records=[];
 for(const bone of bones){
   if(!set.has(bone.parent)&&bone!==roots[0])fail('Noncontiguous imported joint parent.');
   const row=byBone.get(bone),parent=byBone.get(bone.parent),basis=parent?.restWorld??roots[0].parent.matrixWorld;
   const local=basis.clone().invert().multiply(row.restWorld),p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();local.decompose(p,q,s);
   const rebuilt=new T.Matrix4().compose(p,q,s),diff=Math.max(...rebuilt.elements.map((v,i)=>Math.abs(v-local.elements[i])));
   if(!finite([...p.toArray(),...q.toArray(),...s.toArray()])||s.toArray().some(x=>x<=0)||diff>1e-5)fail('Imported inverse bind yields non-TRS or reflected rest transform.');
   row.rest={position:p.toArray(),quaternion:q.toArray(),scale:s.toArray()};records.push({id:row.id,name:bone.name||row.id,parentId:parent?.id??null,restTransform:row.rest});
 }
 const rig=createRig(records),rows=[];
 let any=false,sourceKeyCount=0;
 for(const track of clip.tracks){
   const {nodeName,propertyName,propertyIndex}=T.PropertyBinding.parseTrackName(track.name);
   const node=T.PropertyBinding.findNode(root,nodeName),row=byBone.get(node);
   if(!row)continue;
   if(!['position','quaternion','scale'].includes(propertyName)||propertyIndex!==undefined)fail('Unsupported imported bone animation property.');
   if(row.tracks.has(propertyName))fail('Duplicate imported bone animation track.');
   const width=propertyName==='quaternion'?4:3;
   if(!track.times?.length||track.times.length>10000||!finite(track.times)||track.times.some((t,i)=>t<0||t>clip.duration+1e-5||i&&t<=track.times[i-1])||!finite(track.values))fail('Invalid imported bone animation samples.');
   sourceKeyCount+=track.times.length;if(sourceKeyCount>120000)fail('Imported source key budget exceeded.');
   const interpolant=track.createInterpolant();if(interpolant.resultBuffer.length!==width)fail('Invalid imported bone animation width.');
   row.tracks.set(propertyName,{track,interpolant});any=true;
 }
 if(!any)fail('The chosen clip contains no animation for the source skin.');
 // Parent/ancestor animation outside the skin changes the coordinate basis;
 // this source extraction intentionally refuses rather than silently losing it.
 const parentChain=new Set();for(let p=roots[0].parent;p;p=p.parent)parentChain.add(p);
 for(const track of clip.tracks){const {nodeName,propertyName}=T.PropertyBinding.parseTrackName(track.name);if(parentChain.has(T.PropertyBinding.findNode(root,nodeName))&&['position','quaternion','scale'].includes(propertyName))fail('Imported animated ancestor outside skin unsupported; bake hierarchy first.');}
 for(const row of byBone.values()){
   if(!row.tracks.size)continue;
   const animated=[...row.tracks.values()],allStep=animated.every(t=>t.track.getInterpolation()===T.InterpolateDiscrete),timeSet=new Set([0,clip.duration]);
   const count=Math.ceil(clip.duration*sampleRate);if(count>10000)fail('Imported animation exceeds sample budget.');
   // Retarget's whole-track step flag can preserve all-step TRS directly.
   // Mixed channels sample exact authored keys and a near-jump preceding time.
   if(!allStep)for(let i=0;i<count;i++)timeSet.add(i/sampleRate);
   for(const {track} of animated)for(const [i,time] of track.times.entries()){
     timeSet.add(time);
     if(!allStep&&track.getInterpolation()===T.InterpolateDiscrete&&i>0){const before=time- Math.max(1e-7,Math.abs(time)*1e-7);if(before>track.times[i-1])timeSet.add(before);}
   }
   if(timeSet.size>10000)fail('Imported animation exceeds track sample budget.');
   const keyframes=[...timeSet].sort((a,b)=>a-b).map(time=>{
     const transform={};for(const key of ['position','quaternion','scale']){const item=row.tracks.get(key);transform[key]=item?Array.from(item.interpolant.evaluate(time)):row.rest[key].slice();if(!finite(transform[key]))fail('Non-finite imported interpolated bone value.');}
     if(transform.scale.some(x=>x<=0))fail('Imported animated scale must stay positive.');return {time,transform};
   });
   rows.push({objectId:row.id,keyframes,...(allStep?{step:true}:{})});
   if(rows.reduce((sum,r)=>sum+r.keyframes.length,0)>120000)fail('Imported animation exceeds total source sample budget.');
 }
 return {rig,tracks:validateRigAnimationTracks(rig,rows),sourceClip:clip.name||'Imported clip'};
}
