// Roblox animation preflight. Sources checked 2026-12-23 (create.roblox.com/docs):
// art/modeling/specifications (one animation track per exported file, frozen bind pose),
// art/characters/export-avatar-animations-from-maya (R15 joint names, avatar animations cannot move the character),
// animation/editor (30 frames per second by default), reference/engine/classes/Pose (a CFrame, matched by name).
// No official maximum clip length was found, so none is enforced.
import * as T from '../vendor/three/build/three.module.js';

export const R15_JOINTS=['Root','HumanoidRootPart','LowerTorso','UpperTorso','Head',
  ...['Left','Right'].flatMap(side=>['UpperArm','LowerArm','Hand','UpperLeg','LowerLeg','Foot'].map(part=>side+part))];
const EPSILON=1e-4;

export function robloxAnimationReport(root,clips,{clip='',kind='model'}={}){
  const errors=[],warnings=[];
  const done=()=>({errors:[...new Set(errors)],warnings:[...new Set(warnings)]});
  if(!clips.length){errors.push('No animation to export.');return done();}
  const chosen=clip?clips.find(c=>c.name===clip):clips.length===1?clips[0]:null;
  if(!chosen){
    errors.push(clip?'Select an available clip.':'Studio imports one animation per file. Select one clip.');
    return done();
  }
  const bones=[];
  root.traverse(o=>{if(o.isBone) bones.push(o);});
  const names=bones.map(b=>b.name);
  if(!bones.length) errors.push('No skeleton. Roblox animations drive joints by name.');
  if(names.some(n=>!n)||new Set(names).size!==names.length) errors.push('Bone names must be present and unique.');
  if(kind==='avatar'){
    const missing=R15_JOINTS.filter(n=>!names.includes(n));
    if(missing.length) errors.push('Avatar animation needs R15 joint names. Missing: '+missing.join(', ')+'.');
  }
  for(const track of chosen.tracks){
    const {nodeName,propertyName}=T.PropertyBinding.parseTrackName(track.name);
    const node=T.PropertyBinding.findNode(root,nodeName);
    if(track.times.some(t=>Math.abs(t*30-Math.round(t*30))>.01))
      warnings.push('Some keys fall between frames at 30 fps and will be resampled.');
    if(propertyName==='morphTargetInfluences'){
      warnings.push('Morph tracks are not Roblox joint animation. Move expressions onto bones first.');
    }else if(!node?.isBone){
      warnings.push('Object tracks outside the skeleton are not part of a Roblox animation: '+(node?.name||nodeName)+'.');
    }else if(propertyName==='scale'){
      if(track.values.some((v,i)=>Math.abs(v-node.scale.getComponent(i%3))>EPSILON))
        warnings.push('Bone scale keys are lost: a Roblox Pose holds a CFrame only.');
    }else if(propertyName==='position'&&!node.parent?.isBone){
      const moves=track.values.some((v,i)=>Math.abs(v-track.values[i%3])>EPSILON);
      if(moves) (kind==='avatar'?errors:warnings).push('Root moves: '+node.name+'. Avatar animations cannot move a character; bake it in place and move the character in game.');
    }
  }
  warnings.push('Studio import is unverified. Camera, focus and audio are not part of the animation.');
  return done();
}
