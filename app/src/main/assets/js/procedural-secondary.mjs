// Loose chains (tails, tentacles, hems, hair, ears, accessories) trail a rig's motion through the Gap 3 spring bake, and the
// result is written back as ordinary rig tracks.
import {Quaternion,Vector3} from '../vendor/three/build/three.module.js';
import {bakeSprings,prepareSprings} from './springs.mjs';
import {compileAnimationTrack,createAnimationTrack} from './animation-core.mjs';

const LOOSE=/^(left|right)?(tail|tentacle|hem|hair|skirt|ear|antenna|accessory|chain)/i;
// A word of a bone name that says it is part of the body itself, which must never dangle.
const BODY=/^(hips?|pelvis|root|armature|spine|chest|torso|waist|abdomen|neck|head|jaw|eye|brow|lid|lip|tongue|teeth|mouth|nose|cheek|face|clavicle|collar|shoulder|scapula|arm|forearm|upperarm|lowerarm|elbow|wrist|hand|palm|finger|thumb|index|middle|pinky|leg|upleg|upperleg|lowerleg|thigh|knee|shin|calf|ankle|foot|toe|heel|paw|claw|hoof|twist|roll|ik|pole|ctrl|target|wing)s?$/;
const words=name=>name.replace(/^mixamorig\d*:?/i,'').replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase().split(/[^a-z]+/);
const isBody=bone=>words(bone.name).some(w=>BODY.test(w));

// Which bones dangle, as lists from the first to the last. from: the first bone of one loose part, chosen by hand. Otherwise
// by name, and on a rig whose trunk is recognised also by shape: two or more skinned bones in a row, ending free, none of
// them named as body.
export function looseChains(mesh,rig,from){
  const byId=new Map(rig.bones.map(b=>[b.id,b])),kids=new Map(rig.bones.map(b=>[b.id,[]]));
  for(const b of rig.bones) kids.get(b.parentId)?.push(b);
  if(from!==undefined){
    const start=byId.get(from);
    if(!start?.parentId||isBody(start)) throw Error('Select the first bone of the loose part, not a body bone.');
    const out=[],walk=first=>{
      const list=[first];while(kids.get(list.at(-1).id).length===1) list.push(kids.get(list.at(-1).id)[0]);
      out.push(list);kids.get(list.at(-1).id).forEach(walk);
    };
    walk(start);return out;
  }
  const next=id=>kids.get(id).find(b=>LOOSE.test(b.name));
  const out=rig.bones.filter(b=>LOOSE.test(b.name)&&b.parentId&&!LOOSE.test(byId.get(b.parentId).name)).map(first=>{
    const list=[first];for(let b;(b=next(list.at(-1).id));) list.push(b);return list;
  });
  if(!rig.bones.some(b=>words(b.name).some(w=>/^(hips?|pelvis|spine|chest|torso)$/.test(w)))) return out;
  const taken=new Set(out.flat()),skinned=new Set(),{skinIndex:j,skinWeight:w}=mesh.geometry.attributes;
  for(let i=0;i<j.count;i++) for(let k=0;k<4;k++) if(w.getComponent(i,k)>0){const b=mesh.skeleton.bones[j.getComponent(i,k)];skinned.add(b.userData.scultaBoneId??b.name);}
  const free=b=>b.parentId&&!isBody(b)&&!LOOSE.test(b.name)&&!taken.has(b);
  for(const leaf of rig.bones.filter(b=>free(b)&&!kids.get(b.id).length)){
    const list=[leaf];for(let up;(up=byId.get(list[0].parentId))&&free(up)&&kids.get(up.id).length===1;) list.unshift(up);
    if(list.length>1&&list.some(b=>skinned.has(b.id))) out.push(list);
  }
  return out;
}

// bones: Map of rig bone id to the three.js bone of `mesh`.
export function secondaryMotion(mesh,bones,rig,tracks,duration,{swing=.5,gravity=.15,from}={}){
  if(!(duration>0&&duration<=60)) throw Error('Secondary motion needs a clip of up to 60 seconds.');
  if(!(swing>0&&swing<=1&&gravity>=0&&gravity<=1)) throw Error('Swing is above 0 and at most 1, gravity 0 to 1.');
  const byId=new Map(rig.bones.map(b=>[b.id,b]));
  const chains=looseChains(mesh,rig,from).slice(0,48).map(list=>{
    // The tip carries on as the last link does; it is written in the last bone's own axes.
    const end=list.at(-1).restTransform,tip=new Vector3(...end.position).applyQuaternion(new Quaternion(...end.quaternion).invert()).toArray();
    return {ids:list.map(b=>b.id),parent:list[0].parentId,rest:list.map(b=>[...b.restTransform.position]),tip,swing,gravity};
  });
  if(chains.reduce((n,c)=>n+c.ids.length,0)>160) throw Error('Too many loose bones at once (160 at most). Select one part.');
  if(!chains.length||chains.some(c=>c.ids.some(id=>!bones.has(id))||!bones.has(c.parent))) throw Error('No loose chains on this rig. Select the first bone of the loose part, or name it Tail, Hem, Hair, Skirt, Ear, Accessory or Chain.');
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
