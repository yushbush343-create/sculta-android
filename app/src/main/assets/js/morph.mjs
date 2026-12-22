import {eachOriginalFaceDetail} from './original-face-motion.mjs';
import { bakeAnimationKeys } from './animation-core.mjs';
import {fittedSlots,validPoints,labels} from './performance-face.mjs';
import {volumeWeight,autoVolumeWeights,autoVolumeNames,withClothes,MAX_SHAPES} from './limb.mjs';
import {sampleRigPose} from './rigging-core.mjs';
import {followerTracks} from './followers.mjs';
import {bakeSprings,springTracks} from './springs.mjs';
import * as T from '../vendor/three/build/three.module.js';

export const faces=new WeakMap();
export function shape(g,preset,strength,center=.5,span=1,offset=[0,0,0],radius=.25) {
  g.computeBoundingBox();
  const p=g.attributes.position,box=g.boundingBox,size=box.getSize(new T.Vector3()),mid=box.getCenter(new T.Vector3());
  const out=new T.Float32BufferAttribute(new Float32Array(p.count*3),3);
  const h=size.y*span;
  if(!h) throw Error('Face region needs height.');
  for(let i=0;i<p.count;i++) {
    const x=(p.getX(i)-mid.x)/h,y=((p.getY(i)-box.min.y)/size.y-center)/span;
    const z=size.z?(p.getZ(i)-box.min.z)/size.z:1;
    const spot=(a,b,w,t)=>Math.exp(-(((Math.abs(x)-a)/w)**2+((y-b)/t)**2))*T.MathUtils.smoothstep(z,.45,.9);
    const mouth=spot(0,-.21,.21,.105);
    let dx=0,dy=0,dz=0;
    switch(preset) {
      case 'jaw': dy=-.12*spot(0,-.33,.28,.15); break;
      case 'blink': dy=(.11-y)*spot(.17,.11,.12,.09); break;
      case 'brow': dy=.07*spot(.17,.22,.14,.09); break;
      case 'smile': dy=.085*spot(.16,-.21,.09,.09); dx=x*.22*mouth; break;
      case 'round': dx=-x*.55*mouth; dz=.07*mouth; break;
      case 'custom': {
        const f=spot(0,0,radius,radius);
        [dx,dy,dz]=offset.map(n=>n*f);
        break;
      }
      default: throw Error('Unknown facial preset');
    }
    out.setXYZ(i,...[dx,dy,dz].map(v=>v*h*strength));
  }
  return out;
}

export function validate(data,count) {
  const fail=()=>{throw Error('Invalid facial clip data. Check target count and keys.');};
  if(!data||!Array.isArray(data.clips)||data.clips.length>16||!Number.isInteger(data.active)||!data.clips[data.active]) fail();
  if(!count||count>MAX_SHAPES||!Array.isArray(data.recipes)||data.recipes.length!==count) fail();
  const perf=data.performance;
  if(perf!==undefined&&(!validPoints(perf?.points)||!Number.isInteger(perf.start)||perf.start<0||perf.start+labels.length>count)) fail();
  const more=perf?.more;
  if(more!==undefined&&(!Number.isInteger(more?.start)||!Number.isInteger(more.count)||more.count<1||more.start<0||more.start+more.count>count||
     more.start<perf.start+labels.length&&more.start+more.count>perf.start)) fail();
  const fitted=new Set(fittedSlots(perf));
  for(const [i,recipe] of data.recipes.entries()) {
    if(fitted.has(i)){
      if(!Array.isArray(recipe)||recipe[0]!=='performance'||!Array.isArray(recipe[4])) fail();
      continue;
    }
    if(!Array.isArray(recipe)||recipe.length!==5||!['jaw','blink','brow','smile','round','custom','corrective'].includes(recipe[0])||
       !recipe.slice(1,4).every(Number.isFinite)||!Array.isArray(recipe[4])||recipe[4].length!==3||!recipe[4].every(Number.isFinite)) fail();
  }
  const names=new Set();
  for(const c of data.clips) {
    if(typeof c.name!=='string'||!c.name.trim()||names.has(c.name)||!Array.isArray(c.keyframes)||c.keyframes.length>1000) fail();
    names.add(c.name);
    let last=-1;
    for(const k of c.keyframes) {
      if(!Number.isFinite(k.time)||k.time<0||Math.fround(k.time)<=last||!Array.isArray(k.values)||k.values.length!==count||
        k.values.some(v=>!Number.isFinite(v)||v<0||v>1)) fail();
      last=Math.fround(k.time);
    }
  }
  return data;
}

export function sample(clip,time) {
  if(!clip?.keyframes.length) return null;
  const keys=clip.keyframes,i=keys.findIndex(k=>k.time>time);
  if(i<=0) return keys[i===0?0:keys.length-1].values.slice();
  const a=keys[i-1],b=keys[i],t=clip.step?0:(time-a.time)/(b.time-a.time);
  return a.values.map((v,j)=>v+(b.values[j]-v)*t);
}

export function active(mesh) {
  const data=faces.get(mesh);
  return data?.clips[data.active];
}

// Automatic correctives are driven by their joints, so exported weights must
// combine any facial values with the bend weight at each sampled time.
// shortcut: ignores per-bone rotation limits the viewport clamps to; add them if a generated rig gets limits.
// Bend shape weights are not linear in time between keys, so exports also
// sample every 1/30 s.
const BEND_RATE=30;
function denseTimes(times){
  const sorted=[...times].sort((a,b)=>a-b),out=new Set(sorted);
  for(let i=1;i<sorted.length;i++)for(let t=sorted[i-1]+1/BEND_RATE;t<sorted[i]-1e-6;t+=1/BEND_RATE)out.add(+t.toFixed(6));
  return out;
}
function correctiveTimes(mesh,s){
  const times=new Set();
  for(const c of mesh.userData.scultaVolumes??[]){
    const track=s.tracks.get(c.id);
    if(track?.keyframes.length)for(const k of bakeAnimationKeys(track))times.add(k.time);
  }
  return denseTimes(times);
}
function applyCorrectives(mesh,s,time,values){
  const pose=new Map(sampleRigPose(s.rig,[...s.tracks.values()],time).map(p=>[p.boneId,p.transform]));
  for(const c of mesh.userData.scultaVolumes){
    const rest=s.rig.bones.find(b=>b.id===c.id),pose_=pose.get(c.id);
    if(!rest||!pose_)continue;
    const weights=autoVolumeWeights(c,rest,new T.Quaternion().fromArray(pose_.quaternion));
    autoVolumeNames(c).forEach((n,i)=>{const slot=mesh.morphTargetDictionary?.[n];if(slot!==undefined)values[slot]=weights[i];});
  }
  return values;
}

// Imported clips (a generated character's motion) carry their own bone
// rotations; derive the corrective weights from those for each such clip.
function importedCorrectives(view,clip){
  const extra=[];
  for(const [mesh,s] of [...view.riggedMeshes??[]].flatMap(([m,s])=>withClothes(m).map(c=>[c,s]))){
    if(!mesh.userData.scultaVolumes||clip.tracks.some(t=>t.name.startsWith(mesh.uuid+'.morphTargetInfluences')||
      T.PropertyBinding.parseTrackName(t.name).nodeName===mesh.name&&t.name.includes('morphTargetInfluences')))continue;
    const sources=[];
    for(const c of mesh.userData.scultaVolumes){
      const bone=s.bones.get(c.id),rest=s.rig.bones.find(b=>b.id===c.id);
      const track=bone&&clip.tracks.find(t=>{const p=T.PropertyBinding.parseTrackName(t.name);
        return p.propertyName==='quaternion'&&(p.nodeName===bone.name||p.nodeName===bone.uuid);});
      if(track&&rest)sources.push({c,rest,at:track.createInterpolant()});
    }
    if(!sources.length)continue;
    // One track per corrective shape, so the clip leaves facial shapes alone.
    const q=new T.Quaternion();
    for(const {c,rest,at} of sources){
      const times=[...denseTimes(at.parameterPositions)].sort((a,b)=>a-b);
      const weights=times.map(t=>autoVolumeWeights(c,rest,q.fromArray(at.evaluate(t)).normalize()));
      autoVolumeNames(c).forEach((name,i)=>{
        const values=weights.map(w=>w[i]);
        if(mesh.morphTargetDictionary?.[name]!==undefined&&values.some(Boolean))
          extra.push(new T.NumberKeyframeTrack(`${mesh.uuid}.morphTargetInfluences[${name}]`,times,values));
      });
    }
  }
  return extra;
}

export function clips(view) {
  const shared=[],groups=new Map(),objects=new Map();
  function transform(node,track) {
    if(!track.keyframes.length) return;
    if(!node) throw Error('Missing animation target. Save a project to preserve tracks.');
    const keys=bakeAnimationKeys(track),times=keys.map(k=>k.time);
    for(const prop of ['position','quaternion','scale']) {
      const Type=prop==='quaternion'?T.QuaternionKeyframeTrack:T.VectorKeyframeTrack;
      shared.push(new Type(node.uuid+'.'+prop,times,keys.flatMap(k=>k.transform[prop]),track.step?T.InterpolateDiscrete:T.InterpolateLinear));
    }
  }
  view.modelRoot.traverse(m=>{
    if(m.userData.scultaAnimationId) objects.set(m.userData.scultaAnimationId,m);
    for(const clip of faces.get(m)?.clips||[]) {
      if(!clip.keyframes.length) continue;
      if(!groups.has(clip.name)) groups.set(clip.name,[]);
      const key = (node, values) => groups.get(clip.name).push(new T.NumberKeyframeTrack(node.uuid+'.morphTargetInfluences',
        clip.keyframes.map(k=>k.time),clip.keyframes.flatMap(k=>values(k.values)),clip.step?T.InterpolateDiscrete:T.InterpolateLinear));
      const rigged=m.userData.scultaVolumes&&view.riggedMeshes?.get(m);
      if(rigged){
        const times=[...new Set([...clip.keyframes.map(k=>k.time),...correctiveTimes(m,rigged)])].sort((a,b)=>a-b);
        groups.get(clip.name).push(new T.NumberKeyframeTrack(m.uuid+'.morphTargetInfluences',times,
          times.flatMap(t=>applyCorrectives(m,rigged,t,sample(clip,t))),clip.step?T.InterpolateDiscrete:T.InterpolateLinear));
      }else key(m, values => values);
      const performance = faces.get(m)?.performance;
      if (performance) eachOriginalFaceDetail(m, part => {
        const slots=fittedSlots(performance);
        if (part.morphTargetInfluences?.length === slots.length) key(part, values => slots.map(i => values[i]));
      });
    }
  });
  for(const [id,t] of view.animationTracks) transform(objects.get(id),t);
  for(const [mesh,s] of view.riggedMeshes){
    const from=shared.length;
    for(const [id,t] of s.tracks) transform(s.bones.get(id),t);
    const turns=new Map(shared.slice(from).filter(t=>t.name.endsWith('.quaternion')).map(t=>[t.name.slice(0,-11),t]));
    shared.push(...followerTracks(s.followers,bone=>turns.get(bone.uuid)));
    const loose=s.springs&&view.springTime(s);
    if(loose) shared.push(...springTracks(bakeSprings(mesh,t=>view.poseRig(mesh,s,t),loose)));
    for(const m of withClothes(mesh)) if(m.userData?.scultaVolumes&&!faces.get(m)?.clips.some(c=>c.keyframes.length)){
      const times=[...correctiveTimes(m,s)].sort((a,b)=>a-b),count=m.morphTargetInfluences.length;
      if(times.length)shared.push(new T.NumberKeyframeTrack(m.uuid+'.morphTargetInfluences',times,
        times.flatMap(t=>applyCorrectives(m,s,t,new Array(count).fill(0)))));
    }
    const config=mesh.userData?.scultaVolume;
    const volumeTrack=config&&s.tracks.get(config.id);
    const keys=volumeTrack&&bakeAnimationKeys(volumeTrack);
    if(!keys?.length) continue;
    const rest=s.rig.bones.find(b=>b.id===config.id);
    shared.push(new T.NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences',
      keys.map(k=>k.time),keys.map(k=>volumeWeight(config,rest,new T.Quaternion().fromArray(k.transform.quaternion))),s.tracks.get(config.id).step?T.InterpolateDiscrete:T.InterpolateLinear));
  }
  if(!groups.size&&shared.length) groups.set('Timeline',[]);
  const imported=(view.importedClips||[]).map(c=>{
    const extra=importedCorrectives(view,c),links=[...view.riggedMeshes??[]].flatMap(([,s])=>s.followers??[]);
    const own=new Map(c.tracks.map(t=>{const p=T.PropertyBinding.parseTrackName(t.name);return [p.nodeName+'.'+p.propertyName,t];}));
    // Motion of following bones is worked out again, because the bones that drive them may have been edited.
    const fresh=followerTracks(links,bone=>own.get(bone.uuid+'.quaternion')??own.get(bone.name+'.quaternion'));
    const stale=new Set(links.flatMap(({bone})=>['position','quaternion','scale'].flatMap(k=>[bone.uuid+'.'+k,bone.name+'.'+k])));
    return extra.length||fresh.length?Object.assign(new T.AnimationClip(c.name,c.duration,[...c.tracks.filter(t=>{const p=T.PropertyBinding.parseTrackName(t.name);return !stale.has(p.nodeName+'.'+p.propertyName);}),...extra,...fresh]),{userData:c.userData}):c;
  });
  return imported.concat([...groups].map(([name,tracks])=>new T.AnimationClip(name,-1,[...shared,...tracks])));
}
