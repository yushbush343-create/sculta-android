import {Vector3,Quaternion,Euler,MathUtils,Float32BufferAttribute,Object3D,Skeleton} from '../vendor/three/build/three.module.js';
import {bendShapeNames,bendWeights,validBendConfig} from './joint-bends.mjs';
import {read,write} from './character.mjs';
import {prepareSkinnedPoseInspection} from './skinned-pose-diagnostic.mjs';
import {solveChain,limitCone} from './ik.mjs';
import {bindFollowers,driveFollowers} from './followers.mjs';

const V=(...args)=>new Vector3(...args);
const clamp=MathUtils.clamp;

function perpendicular(axis,hint){
  const v=hint.clone().addScaledVector(axis,-hint.dot(axis));
  if(v.lengthSq()<1e-16) v.crossVectors(axis,Math.abs(axis.z)<.9?V(0,0,1):V(0,1,0));
  return v.normalize();
}

// Coordinates are offsets from the chain root in its parent's frame.
export function match([upper,mid,end]){
  if([upper,mid].some(b=>b.scale.distanceToSquared(V(1,1,1))>1e-10))
    throw Error('Restore unit bone scale before using IK.');
  const first=mid.position.clone().applyQuaternion(upper.quaternion);
  const last=end.position.clone().applyQuaternion(mid.quaternion).applyQuaternion(upper.quaternion);
  if(Math.min(first.length(),last.length())<1e-7) throw Error('Choose two nonzero bone lengths.');
  const target=first.clone().add(last);
  const axis=(target.lengthSq()<1e-16?first:target).clone().normalize();
  return {target:target.toArray(),pole:perpendicular(axis,first).toArray(),reach:first.length()+last.length()};
}

function aim(bone,local,direction,twist){
  const from=local.clone().normalize().applyQuaternion(bone.quaternion);
  bone.quaternion.premultiply(new Quaternion().setFromUnitVectors(from,direction.normalize())).normalize();
  const limit=bone.userData.limit;
  if(Number.isFinite(limit)&&limit>=0&&limit<180){
    const max=MathUtils.degToRad(limit),e=bone.rotation;
    e.set(...[e.x,e.y,e.z].map(v=>clamp(v,-max,max)));
  }
  if(twist?.rest&&Number.isFinite(twist.max)&&twist.max>=0&&twist.max<180){
    const axis=local.clone().normalize();
    const relative=twist.rest.clone().invert().multiply(bone.quaternion);
    const dot=V(relative.x,relative.y,relative.z).dot(axis);
    // Project the rest-relative rotation onto the segment axis. The
    // adjustment is local, so it does not displace the child.
    const angle=MathUtils.euclideanModulo(2*Math.atan2(dot,relative.w)+Math.PI,2*Math.PI)-Math.PI;
    const max=MathUtils.degToRad(twist.max);
    const candidate=bone.quaternion.clone()
      .multiply(new Quaternion().setFromAxisAngle(axis,clamp(angle,-max,max)-angle)).normalize();
    if(!Number.isFinite(limit)||limit<0||limit>=180){bone.quaternion.copy(candidate);return;}
    const angles=new Euler(), hardMax=MathUtils.degToRad(limit)+1e-9;
    const fits=q=>{
      angles.setFromQuaternion(q,bone.rotation.order);
      return Math.max(Math.abs(angles.x),Math.abs(angles.y),Math.abs(angles.z))<=hardMax;
    };
    if(fits(candidate)){bone.quaternion.copy(candidate);return;}
    // Shorten the rest-relative rotation while keeping the reduced twist.
    // If the original rest orientation is itself excluded, favor the hard stop.
    if(!fits(twist.rest)) return;
    const probe=new Quaternion();
    let low=0,high=1;
    for(let i=0;i<14;i++){
      const t=(low+high)/2;
      probe.slerpQuaternions(twist.rest,candidate,t);
      if(fits(probe)) low=t;
      else high=t;
    }
    bone.quaternion.slerpQuaternions(twist.rest,candidate,low);
  }
}

export function solve(chain,target,pole,twist=[]){
  if([target,pole].some(v=>!Array.isArray(v)||v.length!==3||!v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e10)))
    throw Error('Enter finite target and pole coordinates.');
  const [upper,mid,end]=chain;
  const current=match(chain);
  const a=mid.position.length(),b=end.position.length();
  const goal=V(...target);
  const axis=goal.length()>1e-9?goal.clone().normalize():mid.position.clone().normalize().applyQuaternion(upper.quaternion);
  const distance=clamp(goal.length(),Math.max(Math.abs(a-b),current.reach*1e-8),current.reach);
  const along=(a*a-b*b+distance*distance)/(2*distance);
  const height=Math.sqrt(Math.max(0,a*a-along*along));
  const side=V(...pole);
  const bend=perpendicular(axis,side.clone().cross(axis).lengthSq()<1e-14?V(...current.pole):side);
  const first=axis.clone().multiplyScalar(along).addScaledVector(bend,height);
  // Rotate from the current frame so matching an existing pose retains twist.
  aim(upper,mid.position,first,twist[0]);
  const second=axis.multiplyScalar(distance).applyQuaternion(upper.quaternion.clone().invert()).sub(mid.position);
  if(second.lengthSq()>1e-16) aim(mid,end.position,second,twist[1]);
  const result=match(chain);
  return {...result,error:goal.distanceTo(V(...result.target))};
}

// Express all joint positions in the chain root's parent axes.
export function chainPose(chain){
  const q=new Quaternion(),p=V(),points=[[0,0,0]];
  let reach=0;
  for(let i=0;i<chain.length-1;i++){
    const bone=chain[i],child=chain[i+1],len=child.position.length();
    if(!Number.isFinite(len)||len<1e-7||child.parent!==bone||bone.scale.distanceToSquared(V(1,1,1))>1e-10)
      throw Error('Choose adjacent, nonzero segments with unit bone scale.');
    q.multiply(bone.quaternion);
    p.add(child.position.clone().applyQuaternion(q));
    points.push(p.toArray());
    reach+=len;
  }
  return {points,reach,target:points.at(-1)};
}

export function solveRigChain(chain,target,cones=[]){
  const {points,reach}=chainPose(chain),goal=V(...target);
  const desired=solveChain(points,target,{iterations:48,tolerance:1e-6});
  const before=chain.map(b=>b.quaternion.clone()),q=new Quaternion(),p=V();
  try {
    for(let i=0;i<chain.length-1;i++){
      const bone=chain[i],offset=chain[i+1].position,setting=cones[i];
      const direction=V(...desired[i+1]).sub(p).applyQuaternion(q.clone().invert());
      if(direction.lengthSq()>1e-16){
        const rest=setting?.rest,max=setting?.max,local=offset.clone().normalize();
        const axis=rest&&max>=0&&max<180&&local.clone().applyQuaternion(rest);
        const radians=MathUtils.degToRad(max);
        if(axis) direction.fromArray(limitCone(direction.toArray(),axis.toArray(),radians));
        aim(bone,offset,direction);
        if(axis&&local.clone().applyQuaternion(bone.quaternion).angleTo(axis)>radians+1e-7){
          const hard=bone.userData.limit,angles=new Euler();
          const allowed=rotation=>{
            angles.setFromQuaternion(rotation,bone.rotation.order);
            return (!Number.isFinite(hard)||hard<0||hard>=180||
              Math.max(Math.abs(angles.x),Math.abs(angles.y),Math.abs(angles.z))<=MathUtils.degToRad(hard)+1e-9)&&
              local.clone().applyQuaternion(rotation).angleTo(axis)<=radians+1e-7;
          };
          if(!allowed(rest)) throw Error('Rest cone conflicts with a hard joint stop. Widen the cone or joint stop.');
          const candidate=bone.quaternion.clone(),trial=new Quaternion();
          let lo=0,hi=1;
          for(let j=0;j<14;j++){
            const t=(lo+hi)/2;
            if(allowed(trial.slerpQuaternions(rest,candidate,t))) lo=t; else hi=t;
          }
          bone.quaternion.slerpQuaternions(rest,candidate,lo);
        }
      }
      q.multiply(bone.quaternion);
      p.add(offset.clone().applyQuaternion(q));
    }
  } catch(error) {
    chain.forEach((bone,i)=>bone.quaternion.copy(before[i]));
    throw error;
  }
  return {target:p.toArray(),reach,error:p.distanceTo(goal)};
}

export function jointZone(mesh,chain){
  const {bones,boneInverses}=mesh.skeleton;
  const ids=chain.map(b=>bones.indexOf(b));
  const [start,center,end]=ids.map(i=>V().setFromMatrixPosition(boneInverses[i].clone().invert())
    .applyMatrix4(mesh.bindMatrix.clone().invert()));
  const radius=.48*Math.min(center.distanceTo(start),center.distanceTo(end));
  if(radius<1e-7) throw Error('Joint needs nonzero rest lengths.');
  return {center,axis:end.sub(center).normalize(),radius,parent:ids[0],child:ids[1]};
}

function eachVertex(g,{center,radius,parent,child},apply){
  const p=g.attributes.position,v=V();
  let count=0;
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i).sub(center);
    const falloff=1-v.length()/radius;
    if(falloff<=0) continue;
    const row=read(g,i),total=(row.get(parent)||0)+(row.get(child)||0);
    if(total<.01) continue;
    apply(i,v,falloff,total,row);
    count++;
  }
  if(!count) throw Error('No weighted vertices near this joint.');
}

// Blend the two adjacent influences without smoothing across unrelated parts.
export function soften(g,zone){
  eachVertex(g,zone,(i,v,f,total,row)=>{
    const ratio=clamp(.5+v.dot(zone.axis)/zone.radius,0,1);
    const w=MathUtils.lerp(row.get(zone.child)||0,total*ratio,f);
    row.set(zone.child,w);
    row.set(zone.parent,total-w);
    write(g,i,row);
  });
  g.attributes.skinWeight.needsUpdate=g.attributes.skinIndex.needsUpdate=true;
}

export function corrective(g,zone){
  const delta=new Float32BufferAttribute(new Float32Array(g.attributes.position.count*3),3);
  eachVertex(g,zone,(i,v,f,total)=>{
    v.addScaledVector(zone.axis,-v.dot(zone.axis)).multiplyScalar(.65*f*total);
    delta.setXYZ(i,v.x,v.y,v.z);
  });
  if(!delta.array.some(x=>Math.abs(x)>1e-9)) throw Error('No radial detail near this joint.');
  delta.name='Joint_volume';
  return delta;
}

export function validVolumeAxis(axis){
  return Array.isArray(axis)&&axis.length===3&&axis.every(Number.isFinite)&&Math.abs(Math.hypot(...axis)-1)<1e-5;
}

export function volumeWeight(config,rest,quaternion){
  const home=new Quaternion().fromArray(rest.restTransform.quaternion);
  // Old projects retain the angular behavior with which their animation was authored.
  let angle;
  if(config.axis){
    const before=V().fromArray(config.axis);
    const after=before.clone().applyQuaternion(quaternion);
    before.applyQuaternion(home);
    const alignment=before.dot(after);
    angle=Math.atan2(before.cross(after).length(),alignment);
  }else angle=quaternion.angleTo(home);
  return clamp(config.amount,0,1)*Math.min(1,angle/(Math.PI/2));
}

// Projects saved with the first generated body carry bend shapes on elbows and knees. They still play; new bodies
// bend on their painted weights alone.
export const autoVolumeName=id=>`Joint_volume_${id}`;
const isBend=config=>config?.sectors!==undefined;
export const autoVolumeNames=config=>isBend(config)?bendShapeNames(config):[autoVolumeName(config.id)];

// Weight of a legacy radial corrective at a pose: the radial bend weight,
// eased out past 120 degrees so it is gone by 135 (the largest clean weights
// measured in Blender for that shape).
export function autoVolumeWeight(config,rest,quaternion){
  const weight=volumeWeight(config,rest,quaternion);
  if(!weight)return 0;
  const home=new Quaternion().fromArray(rest.restTransform.quaternion);
  const before=V().fromArray(config.axis).applyQuaternion(home),after=V().fromArray(config.axis).applyQuaternion(quaternion);
  const degrees=Math.atan2(before.clone().cross(after).length(),before.dot(after))*180/Math.PI;
  return weight*(degrees<=120?1:degrees>=135?0:((135-degrees)/15)**2);
}
// Weights for every shape of one corrective config, in autoVolumeNames order.
export function autoVolumeWeights(config,rest,quaternion){
  return isBend(config)?bendWeights(config,rest,quaternion):[autoVolumeWeight(config,rest,quaternion)];
}
export function validAutoVolume(config,mesh){
  const named=autoVolumeNames(config).every(n=>Number.isInteger(mesh.morphTargetDictionary?.[n]));
  if(isBend(config))return validBendConfig(config)&&named;
  return typeof config?.id==='string'&&Number.isFinite(config.amount)&&config.amount>=0&&config.amount<=1&&
    validVolumeAxis(config.axis)&&(config.spread===undefined||validVolumeSpread(config.spread))&&named;
}

// Shape slots that belong to the automatic correctives, and whether a mesh's
// shapes are only those (so face tools may add expressions after them).
export function autoVolumeSlots(mesh){
  return (mesh.userData.scultaVolumes??[]).flatMap(c=>autoVolumeNames(c).map(n=>mesh.morphTargetDictionary?.[n])).filter(Number.isInteger);
}
export function onlyAutoVolumes(mesh){
  const count=mesh.morphTargetInfluences?.length??0;
  return count>0&&autoVolumeSlots(mesh).length===count;
}
export const CORRECTIVE_RECIPE=()=>['corrective',0,0,0,[0,0,0]];
// Shapes per mesh: up to 16 authored or facial shapes, plus bend correctives.
export const MAX_SHAPES=128,MAX_AUTHORED_SHAPES=48;

// A body and the clothes worn on the same bones share one set of bend weights.
export function withClothes(mesh){
  const out=[mesh],first=mesh.skeleton?.bones[0];
  let root=mesh;
  while(root.parent) root=root.parent;
  root.traverse(m=>{if(m!==mesh&&m.userData.scultaGarment&&m.skeleton?.bones[0]===first) out.push(m);});
  return out;
}
function driveAutoVolumes(mesh,state){
  for(const config of mesh.userData.scultaVolumes??[]){
    const bone=state.bones?.get(config.id),rest=state.rig?.bones?.find(b=>b.id===config.id);
    if(!bone||!rest)continue;
    const weights=autoVolumeWeights(config,rest,bone.quaternion);
    autoVolumeNames(config).forEach((n,i)=>{const slot=mesh.morphTargetDictionary?.[n];if(slot!==undefined)mesh.morphTargetInfluences[slot]=weights[i];});
  }
}

export function driveVolume(mesh,state){
  for(const m of withClothes(mesh)) driveAutoVolumes(m,state);
  const config=mesh.userData.scultaVolume;
  if(!config||mesh.morphTargetInfluences?.length!==1||!Number.isFinite(config.amount)) return;
  const bone=state.bones.get(config.id);
  const rest=state.rig.bones.find(b=>b.id===config.id);
  if(!bone||!rest) return;
  mesh.morphTargetInfluences[0]=volumeWeight(config,rest,bone.quaternion);
}

export function validVolumeSpread(value){
  return Number.isFinite(value)&&value>=.75&&value<=1.5;
}

function requireCorrectiveChain(mesh,state,chain){
  const valid=mesh?.isSkinnedMesh&&Array.isArray(chain)&&chain.length===3&&new Set(chain).size===3&&
    chain.every((b,i)=>b?.isBone&&mesh.skeleton.bones.includes(b)&&
      state?.bones?.get(b.userData.scultaBoneId)===b&&state.rig?.bones?.some(x=>x.id===b.userData.scultaBoneId)&&
      (!i||b.parent===chain[i-1]));
  if(!valid)throw Error('Choose a current supported rig and connected limb chain.');
}
export function setVolume(mesh,state,chain,amount,{spread=1}={}){
  if(!Number.isFinite(amount)||amount<0||amount>1)throw Error('Invalid corrective amount.');
  if(amount)requireCorrectiveChain(mesh,state,chain);
  if(!validVolumeSpread(spread))throw Error('Invalid corrective spread.');
  const g=mesh.geometry;
  if(mesh.userData.scultaVolumes)throw Error('This character already has automatic bend correctives.');
  if(mesh.morphTargetInfluences?.length&&!mesh.userData.scultaVolume)
    throw Error('Use a mesh without facial or imported morph targets.');
  const zone=amount?jointZone(mesh,chain):null;
  const delta=zone?corrective(g,{...zone,radius:zone.radius*spread}):null;
  let axis;
  if(delta){
    const end=state.rig.bones.find(b=>b.id===chain[2].userData.scultaBoneId);
    if(!end)throw Error('Missing joint end in the rest pose.');
    axis=V().fromArray(end.restTransform.position).normalize().toArray();
    if(!validVolumeAxis(axis))throw Error('Joint needs a nonzero rest axis.');
  }
  g.dispose();
  if(delta){
    g.morphTargetsRelative=true;
    g.morphAttributes.position=[delta];
    mesh.userData.scultaVolume={id:chain[1].userData.scultaBoneId,amount,axis,...(spread!==1?{spread}:{})};
    mesh.updateMorphTargets();
    driveVolume(mesh,state);
  }else{
    delete g.morphAttributes.position;
    delete mesh.userData.scultaVolume;
    mesh.morphTargetDictionary={};
    mesh.morphTargetInfluences=[];
  }
  g.computeBoundingSphere();
  g.computeBoundingBox();
}


function withVolumePreview(mesh,state,chain,review){
  requireCorrectiveChain(mesh,state,chain);
  const g=mesh.geometry,count=g.attributes.position.count;
  if(count>15000||(g.index?.count??count)/3>30000||mesh.skeleton.bones.length>128)
    throw Error('Bend comparison supports up to 15,000 vertices, 30,000 triangles and 128 bones.');
  if(mesh.userData.scultaVolumes)throw Error('This character already has automatic bend correctives.');
  if(mesh.morphTargetInfluences?.length&&!mesh.userData.scultaVolume)
    throw Error('Use a mesh without facial or imported morph targets.');
  const copy=mesh.clone(false),parts=new Map([[mesh,copy]]);
  for(const bone of mesh.skeleton.bones)parts.set(bone,bone.clone(false));
  for(const bone of mesh.skeleton.bones){
    const parent=parts.get(bone.parent);
    if(!parent)throw Error('The selected rig has bones outside its mesh.');
    parent.add(parts.get(bone));
  }
  copy.skeleton=new Skeleton(mesh.skeleton.bones.map(b=>parts.get(b)),mesh.skeleton.boneInverses.map(m=>m.clone()));
  if(mesh.parent){
    const basis=new Object3D();
    mesh.parent.updateWorldMatrix(true,false);
    basis.matrixAutoUpdate=false;basis.matrix.copy(mesh.parent.matrixWorld);basis.add(copy);
  }
  copy.geometry=g.clone();
  copy.userData={...mesh.userData};
  const bones=new Map(copy.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
  const copyState={...state,bones},copyChain=chain.map(b=>copy.skeleton.bones[mesh.skeleton.bones.indexOf(b)]);
  try{
    const inspect=prepareSkinnedPoseInspection(copy),current=inspect();
    const followers=bindFollowers(copy),bone=copyChain[1],home=new Quaternion().fromArray(state.rig.bones.find(x=>x.id===chain[1].userData.scultaBoneId)?.restTransform.quaternion??[0,0,0,1]);
    const pose=bone.quaternion.clone(),delta=home.clone().invert().multiply(pose).normalize();
    if(delta.w<0)delta.set(-delta.x,-delta.y,-delta.z,-delta.w);
    const length=Math.hypot(delta.x,delta.y,delta.z),axis=length>1e-8?new Vector3(delta.x,delta.y,delta.z).divideScalar(length):null;
    const angle=2*Math.atan2(length,delta.w);
    const at=(offset)=>{if(!offset)bone.quaternion.copy(pose);else if(axis)bone.quaternion.copy(home).multiply(new Quaternion().setFromAxisAngle(axis,clamp(angle+offset*Math.PI/180,0,Math.PI)));
      driveVolume(copy,copyState);driveFollowers(followers);return inspect();};
    return review(current,(amount,options,offsets=[0])=>{
      setVolume(copy,copyState,copyChain,amount,options);
      return offsets.length===1?at(offsets[0]):offsets.map(at);
    },offsets=>offsets.map(at));
  }finally{copy.geometry.dispose();}
}

export function compareVolumeCorrection(mesh,state,chain,amount,options){
  return withVolumePreview(mesh,state,chain,(current,measure)=>({current,proposed:measure(amount,options)}));
}

// Search a fixed grid at the current pose. Never trade an additional warning
// in one category for fewer warnings in another. Keep the weakest equal fit.
export function suggestVolumeCorrection(mesh,state,chain,{neighborDegrees=0}={}){
  if(!Number.isFinite(neighborDegrees)||neighborDegrees<0||neighborDegrees>20)throw Error('Neighbor pose interval must be 0–20 degrees.');
  return withVolumePreview(mesh,state,chain,(current,measure,baseline)=>{
    const offsets=neighborDegrees?[0,-neighborDegrees,neighborDegrees]:[0];
    const originals=neighborDegrees?baseline(offsets):[current];
    const keys=['collapsedFaces','compressedFaces','compressedEdges','stretchedEdges'];
    const score=report=>keys.reduce((sum,key)=>sum+report[key],0);
    if(!score(current))return null;
    let best=null;
    for(const amount of [.25,.5,.75,1])for(const spread of [1,1.25,.75,1.5]){
      const measured=measure(amount,{spread},offsets),all=neighborDegrees?measured:[measured],proposed=all[0];
      if(all.some((p,i)=>keys.some(key=>p[key]>originals[i][key]))||score(proposed)>=score(best?.proposed??current))continue;
      best={current,proposed,amount,spread,...(neighborDegrees?{samples:all.map((p,i)=>({offsetDegrees:offsets[i],current:originals[i],proposed:p}))}:{})};
      if(!score(proposed))return best;
    }
    return best;
  });
}
