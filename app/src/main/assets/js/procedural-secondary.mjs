// Loose chains (tails, tentacles, hems, hair, ears, accessories) trail a rig's motion through the Gap 3 spring bake, and the
// result is written back as ordinary rig tracks.
import {Quaternion,Vector3} from '../vendor/three/build/three.module.js';
import {bakeSprings,prepareSprings} from './springs.mjs';
import {compileAnimationTrack,createAnimationTrack} from './animation-core.mjs';

const LOOSE=/^(left|right)?(tail|tentacle|hem|hair|skirt|ear|antenna|accessory|chain)/i;

// bones: Map of rig bone id to the three.js bone of `mesh`.
export function secondaryMotion(mesh,bones,rig,tracks,duration,{swing=.5,gravity=.15}={}){
  if(!(duration>0&&duration<=60)) throw Error('Secondary motion needs a clip of up to 60 seconds.');
  if(!(swing>0&&swing<=1&&gravity>=0&&gravity<=1)) throw Error('Swing is above 0 and at most 1, gravity 0 to 1.');
  const byId=new Map(rig.bones.map(b=>[b.id,b])),kids=id=>rig.bones.filter(b=>b.parentId===id&&LOOSE.test(b.name));
  const chains=rig.bones.filter(b=>LOOSE.test(b.name)&&b.parentId&&!LOOSE.test(byId.get(b.parentId).name)).slice(0,48).map(first=>{
    const list=[first];for(let next;(next=kids(list.at(-1).id)[0]);) list.push(next);
    // The tip carries on as the last link does; it is written in the last bone's own axes.
    const end=list.at(-1).restTransform,tip=new Vector3(...end.position).applyQuaternion(new Quaternion(...end.quaternion).invert()).toArray();
    return {ids:list.map(b=>b.id),parent:first.parentId,rest:list.map(b=>[...b.restTransform.position]),tip,swing,gravity};
  });
  if(!chains.length||chains.some(c=>c.ids.some(id=>!bones.has(id))||!bones.has(c.parent))) throw Error('No loose chains on this rig (names starting with Tail, Tentacle, Hem, Hair, Skirt, Ear, Antenna, Accessory or Chain).');
  const keyed=new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId??b.name,b]));
  if(chains.some(c=>c.ids.some(id=>!keyed.has(id)))) throw Error('Loose bones are not part of this mesh skeleton.');
  const samplers=tracks.filter(t=>t.keyframes.length&&bones.has(t.objectId)).map(t=>[bones.get(t.objectId),compileAnimationTrack(t)]);
  const kept=[...bones.values()].map(b=>[b,b.position.clone(),b.quaternion.clone(),b.scale.clone()]);
  let baked;
  try{
    baked=bakeSprings(mesh,t=>{for(const [b,at] of samplers){const p=at(t);b.position.fromArray(p.position);b.quaternion.fromArray(p.quaternion);b.scale.fromArray(p.scale??[1,1,1]);}},duration,prepareSprings(mesh,{chains}));
  }finally{for(const [b,p,q,s] of kept){b.position.copy(p);b.quaternion.copy(q);b.scale.copy(s);}mesh.parent?.updateMatrixWorld(true);}
  const idOf=new Map([...bones].map(([id,b])=>[b,id])),made=new Map(baked.bones.map(({bone,times,turns})=>{
    const id=idOf.get(bone)??bone.userData.scultaBoneId??bone.name,position=[...byId.get(id).restTransform.position];
    return [id,createAnimationTrack(id,Array.from(times,(time,k)=>({time,transform:{position,quaternion:Array.from(turns.slice(4*k,4*k+4)),scale:[1,1,1]}})))];
  }));
  return {loose:[...made.keys()],tracks:[...tracks.filter(t=>!made.has(t.objectId)),...made.values()]};
}
