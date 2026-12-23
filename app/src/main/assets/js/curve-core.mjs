// Multi-key editing, key reduction and quaternion continuity. Every function returns a new track.
import {createAnimationTrack,sampleAnimationTrack} from './animation-core.mjs';

const EDGE=1e-5;
const inside=(t,{from,to})=>t>=from-EDGE&&t<=to+EDGE;
const retime=(t,range,{shift=0,scale=1,pivot=range.from})=>inside(t,range)?pivot+(t-pivot)*scale+shift:t;

function order(items,time){
  items.sort((a,b)=>time(a)-time(b));
  if(!items.length) throw Error('Keep at least one key.');
  if(!items.every((v,i)=>Number.isFinite(time(v))&&time(v)>=0&&time(v)<=3600&&(!i||Math.fround(time(v))>Math.fround(time(items[i-1])))))
    throw Error('Keys must stay distinct and between 0 and 3600 seconds.');
  return items;
}
function check({shift=0,scale=1,offset=0}){
  if(![shift,scale,offset].every(Number.isFinite)||scale<=0) throw Error('Enter finite values and a positive scale.');
}

export function continuity(THREE,track){
  const next=track.clone(),n=next.getValueSize();
  if(!next.name.endsWith('.quaternion')) return next;
  const cubic=track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline===true,width=cubic?n/3:n;
  for(let i=1;i<next.times.length;i++){
    const at=i*n+(cubic?width:0),prev=at-n;
    let dot=0;
    for(let c=0;c<4;c++) dot+=next.values[at+c]*next.values[prev+c];
    if(dot<0) for(let c=i*n;c<(i+1)*n;c++) next.values[c]*=-1;
  }
  return next;
}

export function editKeys(THREE,track,range,change){
  check(change);
  const n=track.getValueSize(),cubic=track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline===true;
  const {offset=0,component=0,remove,interpolation}=change;
  if(cubic&&(offset||remove||interpolation||change.scale&&change.scale!==1))
    throw Error('Cubic spline tracks support time shifting only here.');
  if(offset&&track.name.endsWith('.quaternion')) throw Error('Edit rotations key by key; offsets do not apply to quaternions.');
  if(!Number.isInteger(component)||component<0||component>=n) throw Error('Choose a component.');
  const keys=[];
  track.times.forEach((t,i)=>{
    if(remove&&inside(t,range)) return;
    const value=Array.from(track.values.subarray(i*n,(i+1)*n));
    if(offset&&inside(t,range)) value[component]+=offset;
    keys.push({time:retime(t,range,change),value});
  });
  order(keys,k=>k.time);
  const next=track.clone();
  next.times=Float32Array.from(keys,k=>k.time);
  next.values=new track.values.constructor(keys.flatMap(k=>k.value));
  if(interpolation) next.setInterpolation(interpolation);
  return next;
}

// Greedy split at the worst key until every removed key is within tolerance.
function keep(count,pinned,error){
  const kept=new Set([0,count-1,...pinned]),stack=[];
  const marks=[...kept].sort((a,b)=>a-b);
  for(let i=1;i<marks.length;i++) stack.push([marks[i-1],marks[i]]);
  while(stack.length){
    const [a,b]=stack.pop();
    let worst=0,at=0;
    for(let i=a+1;i<b;i++){
      const e=error(a,b,i);
      if(e>worst){worst=e;at=i;}
    }
    if(worst>1){kept.add(at);stack.push([a,at],[at,b]);}
  }
  return [...kept].sort((a,b)=>a-b);
}
const tolerance=v=>Number.isFinite(v)&&v>0?v:(()=>{throw Error('Enter a positive tolerance.');})();
const angle=(a,b)=>2*Math.acos(Math.min(1,Math.abs(a.reduce((s,v,i)=>s+v*b[i],0))/(Math.hypot(...a)*Math.hypot(...b))));

// Tolerance is in scene units, or radians for rotations.
export function reduceTrack(THREE,track,limit){
  tolerance(limit);
  if(track.getInterpolation()!==THREE.InterpolateLinear||track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline)
    throw Error('Key reduction needs a linear track.');
  const n=track.getValueSize(),rotation=track.name.endsWith('.quaternion'),times=track.times;
  const at=i=>Array.from(track.values.subarray(i*n,(i+1)*n));
  const qa=new THREE.Quaternion(),qb=new THREE.Quaternion();
  const kept=keep(times.length,[],(a,b,i)=>{
    const f=(times[i]-times[a])/(times[b]-times[a]),va=at(a),vb=at(b),v=at(i);
    if(rotation) return angle(qa.fromArray(va).slerp(qb.fromArray(vb),f).toArray(),v)/limit;
    return Math.max(...v.map((x,c)=>Math.abs(va[c]+(vb[c]-va[c])*f-x)))/limit;
  });
  const next=track.clone();
  next.times=Float32Array.from(kept,i=>times[i]);
  next.values=new track.values.constructor(kept.flatMap(at));
  return next;
}

// Native keys hold a whole transform, so all three parts must be within tolerance.
export function reduceNative(track,limit){
  tolerance(limit);
  const keys=track.keyframes;
  if(track.step) throw Error('Key reduction needs a linear track.');
  if(keys.length<3) return track;
  // Keys on either side of a Bézier segment stay, so the curve keeps its shape.
  const pinned=keys.flatMap((k,i)=>k.ease?[i,Math.min(i+1,keys.length-1)]:[]);
  const kept=keep(keys.length,pinned,(a,b,i)=>{
    const sample=sampleAnimationTrack({objectId:track.objectId,keyframes:[keys[a],keys[b]]},keys[i].time),v=keys[i].transform;
    const far=part=>Math.max(...v[part].map((x,c)=>Math.abs(sample[part][c]-x)));
    return Math.max(far('position'),far('scale'),angle(sample.quaternion,v.quaternion))/limit;
  });
  return createAnimationTrack(track.objectId,kept.map(i=>keys[i]));
}

export function editNative(track,range,change){
  check(change);
  const {offset=0,component=0,remove,part='position'}=change;
  if(offset&&(part==='quaternion'||!['position','scale'].includes(part)||![0,1,2].includes(component)))
    throw Error('Offsets apply to position or scale X, Y or Z.');
  const keys=[];
  for(const key of track.keyframes){
    if(remove&&inside(key.time,range)) continue;
    const next=structuredClone(key);
    if(offset&&inside(key.time,range)) next.transform[part][component]+=offset;
    next.time=retime(key.time,range,change);
    keys.push(next);
  }
  order(keys,k=>k.time);
  return createAnimationTrack(track.objectId,keys,change.step??track.step);
}
