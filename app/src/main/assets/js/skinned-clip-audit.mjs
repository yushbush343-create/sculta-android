import * as T from '../vendor/three/build/three.module.js';
import {inspectSkinnedPose} from './skinned-pose-diagnostic.mjs';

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
  return {copies,target,rootCopy:copies.get(root)};
}

function sampleTimes(clip,tracks){
  const keys=new Set([0,clip.duration]);
  for(const track of tracks)for(const time of track.times)
    if(time>0&&time<clip.duration)keys.add(time);
  const unique=[...keys].sort((a,b)=>a-b),count=Math.min(unique.length,12);
  const samples=new Set();
  for(let i=0;i<count;i++)samples.add(unique[Math.round(i*(unique.length-1)/(count-1))]);
  for(let i=0;i<12;i++)samples.add(i*clip.duration/11);
  return [...samples].sort((a,b)=>a-b);
}

export async function auditImportedPoseClip(root,mesh,clip,{active=()=>true,yieldFrame=()=>Promise.resolve()}={}){
  if(!root||!mesh?.skeleton||!Number.isFinite(clip?.duration)||clip.duration<=0)
    throw Error('Choose a rigged mesh and an imported or generated animation clip.');
  const g=mesh.geometry,p=g.attributes.position;
  if(p.count>15000||(g.index?.count??p.count)/3>30000||mesh.skeleton.bones.length>128)
    throw Error('Clip check supports up to 15,000 vertices, 30,000 triangles and 128 bones.');
  if(!active())throw Error('Clip check canceled.');
  const {copies,target,rootCopy}=rigShadow(root,mesh),tracks=[];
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
  if(!tracks.length)throw Error('This clip has no supported motion channels on the selected rig.');
  const mixer=new T.AnimationMixer(rootCopy);
  const action=mixer.clipAction(new T.AnimationClip('Pose check',clip.duration,tracks)).setLoop(T.LoopOnce,1);
  action.clampWhenFinished=true;
  const times=sampleTimes(clip,tracks),severity=r=>r.stretchedEdges+r.compressedEdges+r.collapsedFaces;
  let peak,peakTime,risky=0;
  try{
    for(const time of times){
      await yieldFrame();
      if(!active())throw Error('Clip check canceled.');
      action.reset().play();
      mixer.setTime(time);
      const {positions,riskVertices,...report}=inspectSkinnedPose(target);
      if(severity(report))risky++;
      if(!peak||severity(report)>severity(peak)||severity(report)===severity(peak)&&report.floorDrop>peak.floorDrop){
        peak=report;peakTime=time;
      }
    }
  }finally{mixer.stopAllAction();mixer.uncacheRoot(rootCopy);}
  return {peak,peakTime,samples:times.length,risky};
}
