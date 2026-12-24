// Bounded declarative object motion: keys relative to the selected local pose.
// Native animation-core owns validation, interpolation and export representation.
import {validateJsonData,assertStableId} from './gap1519-contract.mjs';
import {createAnimationTrack} from './animation-core.mjs';
const MAX_KEYS=32, MAX_TIME=60, BOUND=10000, SCALE_MIN=.0001;
const own=(o,k)=>Object.hasOwn(o,k);
function exact(o,fields,optional=[]){
 if(!o||typeof o!=='object'||Array.isArray(o)||fields.some(k=>!own(o,k))||Object.keys(o).some(k=>!fields.includes(k)&&!optional.includes(k)))throw Error('Invalid addon animation fields.');
}
function vec(a,n,min,max,label){
 if(!Array.isArray(a)||a.length!==n||a.some(x=>!Number.isFinite(x)||x<min||x>max))throw Error('Invalid animation '+label+' bounds.');
 return a;
}
function unit(a){
 vec(a,4,-1,1,'quaternion');const len=Math.hypot(...a);
 if(Math.abs(len-1)>1e-6)throw Error('Animation quaternion must be normalized.');
 return a.map(n=>n/len);
}
export function validateAddonMotion(input){
 const keys=validateJsonData(input,{maxBytes:16384,maxDepth:5,maxNodes:1024});
 if(!Array.isArray(keys)||keys.length<2||keys.length>MAX_KEYS)throw Error('Animation needs 2–32 keyframes.');
 let last=-1;
 for(const k of keys){
  exact(k,['time','offset','rotation','scale'],['ease']);
  if(!Number.isFinite(k.time)||k.time<0||k.time>MAX_TIME||Math.fround(k.time)<=last)throw Error('Animation key times must be sorted and uniquely exportable within 0–60 s.');
  vec(k.offset,3,-BOUND,BOUND,'offset');unit(k.rotation);vec(k.scale,3,SCALE_MIN,100,'scale');
  if(own(k,'ease'))vec(k.ease,4,0,1,'ease');
  last=Math.fround(k.time);
 }
 if(keys[0].time!==0)throw Error('Animation track must begin at time zero.');
 return keys;
}
export function validateAddonAnimationContext(input){
 const s=validateJsonData(input,{maxBytes:4096,maxDepth:5,maxNodes:128});
 exact(s,['root','target','parent','trackId','time','position','quaternion','scale']);
 for(const id of [s.root,s.target,s.parent,s.trackId])assertStableId(id);
 if(!Number.isFinite(s.time)||s.time<0||s.time>3600)throw Error('Invalid animation playhead.');
 vec(s.position,3,-BOUND,BOUND,'position');unit(s.quaternion);vec(s.scale,3,SCALE_MIN,BOUND,'scale');
 return s;
}
// Hamilton product q_base*q_relative: rotation in the selected object's local frame.
function product([x,y,z,w],[a,b,c,d]){
 const q=[w*a+x*d+y*c-z*b,w*b-x*c+y*d+z*a,w*c+x*b-y*a+z*d,w*d-x*a-y*b-z*c],len=Math.hypot(...q);
 return q.map(n=>n/len);
}
export function planAddonMotion(context,keys){
 const s=validateAddonAnimationContext(context);
 return createAnimationTrack(s.trackId,validateAddonMotion(keys).map(k=>{
  const position=s.position.map((n,i)=>n+k.offset[i]),scale=s.scale.map((n,i)=>n*k.scale[i]);
  vec(position,3,-BOUND,BOUND,'position');vec(scale,3,SCALE_MIN,BOUND,'scale');
  return {time:k.time,...(k.ease?{ease:k.ease}:{}),transform:{position,quaternion:product(unit(s.quaternion),unit(k.rotation)),scale}};
 }));
}
