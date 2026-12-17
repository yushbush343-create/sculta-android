import * as T from '../vendor/three/build/three.module.js';
import {createAnimationTrack} from './animation-core.mjs';

export function propertyOf(t){
  return T.PropertyBinding.parseTrackName(t.name).propertyName;
}

function rotation(values){
  if(!Array.isArray(values)||values.length!==4||!values.every(Number.isFinite)||Math.hypot(...values)<1e-7)
    throw Error('Invalid rotation.');
  return new T.Quaternion().fromArray(values).normalize();
}

function edit(samples,property,{key,time,value,component,step,remove,duplicate}){
  if(!samples[key]) throw Error('Select a key.');
  if(remove){
    if(samples.length===1) throw Error('Keep at least one key.');
    samples.splice(key,1);
  }else{
    if(!Number.isFinite(time)||time<0||time>3600||!Number.isFinite(Math.fround(value)))
      throw Error('Enter a time from 0 to 3600 seconds and a finite value.');
    const sample=structuredClone(samples[key]);
    if(!duplicate) samples.splice(key,1);
    if(samples.length>=10000) throw Error('Track key limit reached.');
    const v=sample.transform[property];
    if(!Number.isInteger(component)||component<0||component>=v.length) throw Error('Choose a component.');
    v[component]=value;
    if(property==='quaternion') sample.transform[property]=rotation(v).toArray();
    if(property==='scale'&&v.some(n=>Math.abs(n)<1e-7)) throw Error('Scale cannot be zero.');
    sample.time=time;
    samples.push(sample);
  }
  samples.sort((a,b)=>a.time-b.time);
  if(samples.some((s,i)=>i&&Math.fround(s.time)<=Math.fround(samples[i-1].time))) throw Error('Keys must have distinct times.');
  return samples;
}

export function editTransform(track,change){
  const keys=edit(structuredClone(track.keyframes),change.property,change);
  return createAnimationTrack(track.objectId,keys,change.remove?track.step:change.step);
}

export const isCubicChannel = track =>
  track?.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline === true;

function tangentIndices(track,key,component){
  if(!isCubicChannel(track)) throw Error('Select an imported cubic-spline track.');
  const width=track.getValueSize()/3;
  if(!Number.isInteger(width)||width<1||!Number.isInteger(key)||key<0||key>=track.times.length||
     !Number.isInteger(component)||component<0||component>=width) throw Error('Choose a key and component.');
  const start=key*width*3+component;
  return [start,start+2*width];
}

export function cubicTangents(track,key,component){
  return tangentIndices(track,key,component).map(i=>track.values[i]);
}

export function editCubicTangents(track,{key,component,incoming,outgoing}){
  const [a,b]=tangentIndices(track,key,component);
  if(![incoming,outgoing].every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v))))
    throw Error('Enter finite incoming and outgoing slopes.');
  const before=key>0?track.times[key]-track.times[key-1]:0;
  const after=key+1<track.times.length?track.times[key+1]-track.times[key]:0;
  if(![incoming*before,outgoing*after].every(v=>Number.isFinite(Math.fround(v))))
    throw Error('A slope is too large for the neighboring key interval.');
  const next=track.clone();
  next.values[a]=incoming;
  next.values[b]=outgoing;
  return next;
}

export function editChannel(track,change){
  if(isCubicChannel(track)) throw Error('Use the tangent controls for imported cubic spline tracks.');
  const property=propertyOf(track),width=track.getValueSize();
  const samples=Array.from(track.times,(time,i)=>({time,transform:{
    [property]:Array.from(track.values.subarray(i*width,(i+1)*width))
  }}));
  const keys=edit(samples,property,change);
  const step=change.remove?track.getInterpolation()===T.InterpolateDiscrete:change.step;
  return new track.constructor(track.name,keys.map(s=>s.time),keys.flatMap(s=>s.transform[property]),
    step?T.InterpolateDiscrete:T.InterpolateLinear);
}

// Carry rotation relative to each source bind frame, leaving target lengths intact.
function row(id,rest,samples,step=false){
  const inverse=rotation(rest).invert();
  return {id,step,keys:samples.map(([time,q,ease])=>({time,delta:inverse.clone().multiply(rotation(q)).toArray(),...(ease?{ease:ease.slice()}:{})}))};
}

export function poseRows(state,animated=false){
  const rows=[];
  for(const {id,restTransform} of state.rig.bones){
    const track=state.tracks.get(id);
    if(animated&&!track?.keyframes.length) continue;
    const samples=animated?track.keyframes.map(k=>[k.time,k.transform.quaternion,k.ease]):
      [[0,state.bones.get(id).quaternion.toArray()]];
    rows.push(row(id,restTransform.quaternion,samples,track?.step));
  }
  return rows;
}

export function importedRows(mesh,clip){
  const {bones,boneInverses}=mesh.skeleton,rows=[];
  for(const track of clip.tracks){
    const {propertyName,nodeName}=T.PropertyBinding.parseTrackName(track.name);
    if(propertyName!=='quaternion') continue;
    const i=bones.findIndex(b=>b.name===nodeName||b.uuid===nodeName);
    if(i<0) continue;
    if(track.getValueSize()!==4) throw Error('Cubic rotation transfer is unsupported.');
    const bone=bones[i],parent=bones.indexOf(bone.parent);
    const local=boneInverses[i].clone().invert();
    if(parent>=0) local.premultiply(boneInverses[parent]);
    else local.premultiply(mesh.bindMatrix.clone().invert());
    const q=new T.Quaternion();
    local.decompose(new T.Vector3(),q,new T.Vector3());
    rows.push(row(bone.userData.scultaBoneId||bone.name,q.toArray(),
      Array.from(track.times,(time,k)=>[time,Array.from(track.values.slice(4*k,4*k+4))]),
      track.getInterpolation()===T.InterpolateDiscrete));
  }
  return rows;
}

const canonical=name=>name.toLowerCase().replace(/[ ._-]/g,'');
export function transfer(state,rows,amount,animated){
  if(!Array.isArray(rows)||!Number.isFinite(amount)||amount<0||amount>1) throw Error('Invalid blend.');
  const pending=new Map();
  for(const {id,name,restTransform} of state.rig.bones){
    const matches=rows.filter(r=>r.id===id||[id,name].some(n=>canonical(n)===canonical(r.id)));
    if(matches.length!==1) continue;
    const source=matches[0],bone=state.bones.get(id);
    const keys=source.keys.map(({time,delta,ease})=>{
      const q=rotation(restTransform.quaternion).multiply(rotation(delta));
      const result=(animated?rotation(restTransform.quaternion):bone.quaternion.clone()).slerp(q,amount);
      if(Number.isFinite(bone.userData.limit)&&bone.userData.limit<180){
        const max=T.MathUtils.degToRad(bone.userData.limit);
        const e=new T.Euler().setFromQuaternion(result);
        result.setFromEuler(e.set(...[e.x,e.y,e.z].map(v=>T.MathUtils.clamp(v,-max,max))));
      }
      return {time,transform:{...restTransform,quaternion:result.toArray()},...(ease?{ease}:{})};
    });
    if(!keys.length) throw Error('Empty motion.');
    pending.set(id,createAnimationTrack(id,keys,source.step));
  }
  if(!pending.size) throw Error('No matching bones. Use compatible names and local axes.');
  for(const [id,t] of pending){
    if(animated) state.tracks.set(id,t);
    else state.bones.get(id).quaternion.fromArray(t.keyframes[0].transform.quaternion);
  }
  return pending.size;
}
