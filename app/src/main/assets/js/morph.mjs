import {eachOriginalFaceDetail} from './original-face-motion.mjs';
import { bakeAnimationKeys } from './animation-core.mjs';
import {validPoints,labels} from './performance-face.mjs';
import {volumeWeight} from './limb.mjs';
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
  if(!count||count>16||!Array.isArray(data.recipes)||data.recipes.length!==count) fail();
  const perf=data.performance;
  if(perf!==undefined&&(!validPoints(perf?.points)||!Number.isInteger(perf.start)||perf.start<0||perf.start+labels.length>count)) fail();
  for(const [i,recipe] of data.recipes.entries()) {
    if(perf&&i>=perf.start&&i<perf.start+labels.length){
      if(!Array.isArray(recipe)||recipe[0]!=='performance'||!Array.isArray(recipe[4])) fail();
      continue;
    }
    if(!Array.isArray(recipe)||recipe.length!==5||!['jaw','blink','brow','smile','round','custom'].includes(recipe[0])||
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
      key(m, values => values);
      const performance = faces.get(m)?.performance;
      if (performance) eachOriginalFaceDetail(m, part => {
        if (part.morphTargetInfluences?.length === labels.length) key(part, values => values.slice(performance.start, performance.start+labels.length));
      });
    }
  });
  for(const [id,t] of view.animationTracks) transform(objects.get(id),t);
  for(const [mesh,s] of view.riggedMeshes){
    for(const [id,t] of s.tracks) transform(s.bones.get(id),t);
    const config=mesh.userData?.scultaVolume;
    const volumeTrack=config&&s.tracks.get(config.id);
    const keys=volumeTrack&&bakeAnimationKeys(volumeTrack);
    if(!keys?.length) continue;
    const rest=s.rig.bones.find(b=>b.id===config.id);
    shared.push(new T.NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences',
      keys.map(k=>k.time),keys.map(k=>volumeWeight(config,rest,new T.Quaternion().fromArray(k.transform.quaternion))),s.tracks.get(config.id).step?T.InterpolateDiscrete:T.InterpolateLinear));
  }
  if(!groups.size&&shared.length) groups.set('Timeline',[]);
  return (view.importedClips || []).concat([...groups].map(([name,tracks])=>new T.AnimationClip(name,-1,[...shared,...tracks])));
}
