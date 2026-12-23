// Bones that take over part of another bone's turn. Sculta drives them live and writes their motion into every export,
// so ordinary four-bone skinning keeps joints full. Half-angle bones follow Kavan, Collins and O'Sullivan,
// "Automatic Linearization of Nonlinear Skinning" (2009).
import {InterpolateDiscrete,Quaternion,QuaternionKeyframeTrack,Vector3,VectorKeyframeTrack} from '../vendor/three/build/three.module.js';

const KINDS=['half','twist','roll','lift','flex'],RATE=30;
const part=(q,share)=>new Quaternion().slerp(q.w<0?new Quaternion(-q.x,-q.y,-q.z,-q.w):q,share);
function split(q,[x,y,z]){
  const d=q.x*x+q.y*y+q.z*z,twist=new Quaternion(d*x,d*y,d*z,q.w);
  if(twist.lengthSq()<1e-12) twist.identity(); else twist.normalize();
  return {swing:q.clone().multiply(twist.clone().invert()),twist};
}
const angleOf=q=>2*Math.atan2(Math.hypot(q.x,q.y,q.z),Math.abs(q.w));

// How much longer a muscle gets when its joint turns. Over a joint it winds up like a rope, otherwise it runs straight.
export function lengthChange({from,to,wrap},q){
  if(!wrap) return new Vector3(...to).applyQuaternion(q).distanceTo(new Vector3(...from))-Math.hypot(...to.map((v,i)=>v-from[i]));
  const angle=2*Math.atan2(q.x*wrap[0]+q.y*wrap[1]+q.z*wrap[2],q.w);
  return wrap[3]*(angle>Math.PI?angle-2*Math.PI:angle<-Math.PI?angle+2*Math.PI:angle);
}
// How far a flex bone slides out. The belly keeps its volume, so it thickens by the root of how much it shortens.
export const swell=(def,q)=>def.girth*(Math.sqrt(def.belly/Math.min(1.8*def.belly,Math.max(.55*def.belly,def.belly+lengthChange(def,q))))-1);
export function follow(def,q){
  if(def.kind==='half') return part(q,def.share);
  if(def.kind==='flex') return new Quaternion();
  if(def.kind==='lift'){
    const {swing}=split(q,[1,0,0]),s=swing.w<0?-1:1,l=Math.hypot(swing.x,swing.y,swing.z),k=l<1e-9?2:angleOf(swing)/l*s;
    const y=swing.y*k*def.forward,z=swing.z*k*(swing.z*k*def.side>0?def.up:def.down),a=Math.hypot(y,z);
    return a<1e-9?new Quaternion():new Quaternion().setFromAxisAngle(new Vector3(0,y/a,z/a),a);
  }
  const {swing,twist}=split(q,def.axis),shared=part(twist,def.share);
  return def.kind==='twist'?shared:swing.multiply(shared);
}

const keyOf=bone=>bone.userData.scultaBoneId??bone.name;
const unitAxis=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite)&&Math.abs(Math.hypot(...a)-1)<1e-5;
export function validFollowers(list,bones){
  if(!Array.isArray(list)||!list.length||list.length>64) return false;
  const names=new Set(bones.map(keyOf)),ids=new Set(list.map(d=>d?.id)),small=v=>Number.isFinite(v)&&Math.abs(v)<=1,spot=v=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<10);
  return ids.size===list.length&&list.every(d=>KINDS.includes(d?.kind)&&names.has(d.id)&&names.has(d.of)&&!ids.has(d.of)&&
    (['half','lift','flex'].includes(d.kind)||unitAxis(d.axis))&&Array.isArray(d.rest)&&d.rest.length===3&&d.rest.every(Number.isFinite)&&typeof d.parent==='string'&&names.has(d.parent)&&
    (d.kind==='lift'?[d.side,d.up,d.down,d.forward].every(small):d.kind==='flex'?unitAxis(d.dir)&&small(d.girth)&&d.belly>0&&d.belly<10&&(d.wrap?d.wrap.length===4&&unitAxis(d.wrap.slice(0,3))&&small(d.wrap[3]):spot(d.from)&&spot(d.to)):small(d.share)));
}
export function bindFollowers(mesh){
  const list=mesh.userData.scultaFollowers;
  if(!list) return [];
  const bones=new Map(mesh.skeleton.bones.map(b=>[keyOf(b),b]));
  return list.map(def=>({def,bone:bones.get(def.id),of:bones.get(def.of)}));
}
const place=(def,q)=>{const out=swell(def,q);return def.rest.map((v,i)=>v+def.dir[i]*out);};
export function driveFollowers(links){
  for(const link of links??[]){
    if(link.def.kind==='flex') link.bone.position.fromArray(place(link.def,link.of.quaternion));
    else link.bone.quaternion.copy(follow(link.def,link.of.quaternion));
  }
}
// A joint that moves takes the bones along that turn around it.
export function movePivot(links,id,from,to){
  for(const {def,bone} of links??[]) if(def.of===id&&['half','roll'].includes(def.kind)&&def.rest.every((v,i)=>Math.abs(v-from[i])<1e-6)) bone.position.fromArray(def.rest=to.slice());
}

// Motion of the followers, from the rotation track of each driving bone.
export function followerTracks(links,trackOf){
  const out=[];
  for(const link of links??[]){
    const source=trackOf(link.of);
    if(!source) continue;
    const at=source.createInterpolant(),stepped=source.getInterpolation?.()===InterpolateDiscrete,times=new Set(source.times);
    if(!stepped) for(let t=source.times[0];t<source.times.at(-1);t+=1/RATE) times.add(Math.fround(t));
    const list=[...times].sort((a,b)=>a-b),q=new Quaternion(),turns=list.map(t=>q.fromArray(at.evaluate(t)).normalize().clone());
    let last=null;
    if(link.def.kind==='flex') out.push(new VectorKeyframeTrack(link.bone.uuid+'.position',list,turns.flatMap(v=>place(link.def,v))));
    else out.push(new QuaternionKeyframeTrack(link.bone.uuid+'.quaternion',list,turns.flatMap(v=>{const f=follow(link.def,v);if(last&&f.dot(last)<0) f.set(-f.x,-f.y,-f.z,-f.w);last=f;return f.toArray();})));
    if(stepped) out.at(-1).setInterpolation(InterpolateDiscrete);
  }
  return out;
}
