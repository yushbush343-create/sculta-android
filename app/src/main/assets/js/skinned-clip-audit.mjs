import * as T from '../vendor/three/build/three.module.js';
import {prepareSkinnedPoseInspection} from './skinned-pose-diagnostic.mjs';
import {sampleAnimationTrack} from './animation-core.mjs';
import {driveVolume} from './limb.mjs';
import {driveFollowers} from './followers.mjs';
import {sample as sampleFace} from './morph.mjs';
import {isSequenceClip} from './strip-composer.mjs';

function rigShadow(root,mesh){
  const copies=new Map();
  function copy(node){
    if(!node)throw Error('The imported rig extends outside the scene.');
    if(copies.has(node))return copies.get(node);
    const clone=node===mesh?node.clone(false):node.isBone?new T.Bone():new T.Object3D();
    clone.name=node.name;
    clone.position.copy(node.position);clone.quaternion.copy(node.quaternion);clone.scale.copy(node.scale);
    clone.matrix.copy(node.matrix);clone.matrixAutoUpdate=node.matrixAutoUpdate;
    copies.set(node,clone);
    if(node!==root)copy(node.parent).add(clone);
    return clone;
  }
  const target=copy(mesh),bones=mesh.skeleton.bones.map(copy);
  target.skeleton=new T.Skeleton(bones,mesh.skeleton.boneInverses.map(m=>m.clone()));
  const rootCopy=copies.get(root);
  if(root.parent){
    // Freeze the ancestor basis without updating or reparenting live nodes.
    const outer=new T.Object3D(),local=new T.Matrix4();
    const parents=[];
    for(let node=root.parent;node;node=node.parent)parents.push(node);
    for(const node of parents.reverse()){
      if(!node.matrixWorldAutoUpdate)outer.matrix.copy(node.matrixWorld);
      else outer.matrix.multiply(node.matrixAutoUpdate
        ?local.compose(node.position,node.quaternion,node.scale):node.matrix);
    }
    outer.matrixAutoUpdate=false;
    outer.add(rootCopy);
  }
  return {copies,target,rootCopy};
}

function sampleTimes(duration,authored){
  const keys=new Set([0,duration]);
  for(const time of authored)if(time>0&&time<duration)keys.add(time);
  const unique=[...keys].sort((a,b)=>a-b),count=Math.min(unique.length,12);
  const samples=new Set();
  for(let i=0;i<count;i++)samples.add(unique[Math.round(i*(unique.length-1)/(count-1))]);
  for(let i=0;i<12;i++)samples.add(i*duration/11);
  return [...samples].sort((a,b)=>a-b);
}

function checkBudget(mesh){
  const g=mesh.geometry,p=g.attributes.position;
  if(p.count>15000||(g.index?.count??p.count)/3>30000||mesh.skeleton.bones.length>128)
    throw Error('Clip check supports up to 15,000 vertices, 30,000 triangles and 128 bones.');
}
const severity=r=>r.stretchedEdges+r.compressedEdges+r.collapsedFaces+r.compressedFaces;
async function scanPoses(target,times,apply,{active=()=>true,yieldFrame=()=>Promise.resolve()}){
  const inspect=prepareSkinnedPoseInspection(target);
  let peak,peakTime,risky=0,startWorldFloor,lowestWorldFloor=Infinity,worldFloorTime=0;
  for(const time of times){
    await yieldFrame();
    if(!active())throw Error('Clip check canceled.');
    apply(time);
    const {riskVertices,worldLowestY,...report}=inspect(false,true);
    startWorldFloor??=worldLowestY;
    if(worldLowestY<lowestWorldFloor){lowestWorldFloor=worldLowestY;worldFloorTime=time;}
    if(severity(report))risky++;
    if(!peak||severity(report)>severity(peak)||severity(report)===severity(peak)&&report.floorDrop>peak.floorDrop){
      peak=report;peakTime=time;
    }
  }
  return {peak,peakTime,samples:times.length,risky,worldFloorDrop:Math.max(0,startWorldFloor-lowestWorldFloor),worldFloorTime};
}

function importedSampler(root,{copies,rootCopy},mesh,clip){
  const tracks=[];
  const supported=new Set(['position','quaternion','scale','morphTargetInfluences']);
  let keys=0;
  for(const track of clip.tracks){
    const binding=T.PropertyBinding.parseTrackName(track.name);
    if(binding.objectName||!supported.has(binding.propertyName))continue;
    const node=T.PropertyBinding.findNode(root,binding.nodeName);
    const copy=copies.get(node);
    if(!copy||binding.propertyName==='morphTargetInfluences'&&node!==mesh)continue;
    keys+=track.times.length;
    if(keys>120000)throw Error('Clip check supports up to 120,000 matching keys.');
    const cloned=track.clone();
    cloned.name=copy.uuid+'.'+binding.propertyName+
      (binding.propertyIndex===undefined?'':'['+binding.propertyIndex+']');
    if(Object.hasOwn(track,'createInterpolant'))cloned.createInterpolant=track.createInterpolant;
    tracks.push(cloned);
  }
  if(!tracks.length)return null;
  const mixer=new T.AnimationMixer(rootCopy);
  const action=mixer.clipAction(new T.AnimationClip('Pose check',clip.duration,tracks)).setLoop(T.LoopOnce,1);
  action.clampWhenFinished=true;
  return {
    duration:clip.duration,
    authored:function*(){for(const t of tracks)yield* t.times;},
    apply(time){action.reset().play();mixer.setTime(time);},
    dispose(){mixer.stopAllAction();mixer.uncacheRoot(rootCopy);}
  };
}

function checkScope(root,mesh,options){
  if(!root||!mesh?.skeleton)throw Error('Choose a rigged mesh.');
  checkBudget(mesh);
  if(options.active?.()===false)throw Error('Clip check canceled.');
}

export async function auditImportedPoseClip(root,mesh,clip,options={}){
  checkScope(root,mesh,options);
  if(!Number.isFinite(clip?.duration)||clip.duration<=0)
    throw Error('Choose an imported or generated animation clip.');
  const shadow=rigShadow(root,mesh),source=importedSampler(root,shadow,mesh,clip);
  if(!source)throw Error('This clip has no supported motion channels on the selected rig.');
  try{return await scanPoses(shadow.target,sampleTimes(source.duration,source.authored()),source.apply,options);}
  finally{source.dispose();}
}

function nativeSampler({copies,target},state){
  const tracks=[],authored=[];
  const volume=state.rig&&(target.userData.scultaVolume||target.userData.scultaVolumes?.length)?{rig:state.rig,
    bones:new Map([...state.bones].map(([id,bone])=>[id,copies.get(bone)]))}:null;
  const links=(state.followers??[]).map(l=>({...l,bone:copies.get(l.bone),of:copies.get(l.of)}));
  let duration=0;
  for(const [id,track] of state.tracks){
    const source=state.bones.get(id),bone=copies.get(source);
    if(!bone||!track.keyframes.length)continue;
    if(authored.length+track.keyframes.length>4096)throw Error('Rig-key check supports up to 4,096 keys.');
    for(const key of track.keyframes){authored.push(key.time);duration=Math.max(duration,key.time);}
    tracks.push({track,bone,limit:source.userData.limit});
  }
  function apply(time){
    for(const {track,bone,limit} of tracks){
      const pose=sampleAnimationTrack(track,time);
      bone.position.fromArray(pose.position);
      bone.quaternion.fromArray(pose.quaternion);
      if(Number.isFinite(limit)){
        const max=T.MathUtils.degToRad(limit),e=bone.rotation;
        e.set(...[e.x,e.y,e.z].map(v=>T.MathUtils.clamp(v,-max,max)));
      }
      bone.scale.fromArray(pose.scale);
    }
    if(volume)driveVolume(target,volume);
    driveFollowers(links);
  }
  return {duration,authored,apply};
}

export async function auditNativeRigKeys(root,mesh,state,options={}){
  checkScope(root,mesh,options);
  if(!state?.tracks||!state.bones)throw Error('Select a mesh with authored rig keys.');
  const shadow=rigShadow(root,mesh),native=nativeSampler(shadow,state);
  if(!Number.isFinite(native.duration)||native.duration<=0)
    throw Error('Add a rig key after time zero before checking the timeline.');
  return scanPoses(shadow.target,sampleTimes(native.duration,native.authored),native.apply,options);
}

function facialSampler(target,clip){
  if(!clip)return null;
  const {keyframes}=clip,width=target.morphTargetInfluences?.length??0;
  if(!Array.isArray(keyframes)||keyframes.length>1000)throw Error('Invalid facial pose keys.');
  if(!keyframes.length)return null;
  if(!width||keyframes.some((key,i)=>!Number.isFinite(key.time)||key.time<0||
    i>0&&key.time<=keyframes[i-1].time||!Array.isArray(key.values)||key.values.length!==width||
    key.values.some(v=>!Number.isFinite(v)||v<0||v>1)))throw Error('Invalid facial pose keys.');
  const authored=keyframes.map(key=>key.time);
  return {count:authored.length,duration:authored.at(-1),authored,
    apply(time){target.morphTargetInfluences=sampleFace(clip,time);}};
}

function objectSampler({copies},objectTracks){
  const tracks=[],authored=[];
  let duration=0;
  for(const [source,track] of objectTracks??[]){
    const target=copies.get(source);
    if(!target||!track.keyframes?.length)continue;
    if(authored.length+track.keyframes.length>4096)throw Error('Object-key check supports up to 4,096 matching keys.');
    for(const key of track.keyframes){authored.push(key.time);duration=Math.max(duration,key.time);}
    tracks.push({target,track});
  }
  return {count:tracks.length,duration,authored,apply(time){
    for(const {target,track} of tracks){
      const pose=sampleAnimationTrack(track,time);
      if(!pose)continue;
      target.position.fromArray(pose.position);
      target.quaternion.fromArray(pose.quaternion);
      target.scale.fromArray(pose.scale);
    }
  }};
}

export async function auditRigTimeline(root,mesh,state,clip,options={}){
  checkScope(root,mesh,options);
  const shadow=rigShadow(root,mesh);
  const standalone=isSequenceClip(clip);
  const native=state?.tracks&&state.bones&&!standalone?nativeSampler(shadow,state):null;
  const objects=options.objectTracks&&!standalone?objectSampler(shadow,options.objectTracks):null;
  const face=!standalone?facialSampler(shadow.target,options.facialClip):null;
  const imported=Number.isFinite(clip?.duration)&&clip.duration>0?importedSampler(root,shadow,mesh,clip):null;
  try{
    const duration=Math.max(native?.duration??0,objects?.duration??0,face?.duration??0,imported?.duration??0);
    if(!Number.isFinite(duration)||duration<=0)
      throw Error('Add rig, object or facial keys, or choose a clip that animates the selected rig.');
    const authored=(function*(){
      if(imported)yield* imported.authored();
      if(objects)yield* objects.authored;
      if(face)yield* face.authored;
      if(native)yield* native.authored;
    })();
    const summary=await scanPoses(shadow.target,sampleTimes(duration,authored),time=>{
      imported?.apply(time);
      face?.apply(time);
      objects?.apply(time);
      native?.apply(time);
    },options);
    return {...summary,objectTrackCount:objects?.count??0,facialKeyCount:face?.count??0};
  }finally{imported?.dispose();}
}
