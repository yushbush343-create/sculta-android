import * as T from '../vendor/three/build/three.module.js';
import {preparePoseGeometry} from './character.mjs';

const maxVertices=100000,maxTriangles=200000;
export function prepareSkinnedPoseInspection(mesh){
  if(!mesh?.isSkinnedMesh||!mesh.skeleton)throw Error('Select a rigged mesh.');
  const g=mesh.geometry,p=g.attributes.position;
  const indexCount=g.index?.count??p?.count;
  if(!p?.count||!indexCount||indexCount%3)throw Error('The rigged mesh needs triangles.');
  if(p.count>maxVertices||indexCount/3>maxTriangles)throw Error('Pose check supports up to 100,000 vertices and 200,000 triangles.');
  const rest=new Float64Array(p.count*3),positions=new Float64Array(p.count*3),v=new T.Vector3();
  for(let i=0;i<p.count;i++)v.fromBufferAttribute(p,i).toArray(rest,i*3);
  const indices=g.index?.array??Uint32Array.from({length:p.count},(_,i)=>i);
  const measure=preparePoseGeometry(rest,indices),originalRig=mesh.skeleton;
  const stock=mesh.getVertexPosition===T.SkinnedMesh.prototype.getVertexPosition&&
    mesh.applyBoneTransform===T.SkinnedMesh.prototype.applyBoneTransform;
  const palette=stock?originalRig.bones.map(()=>new T.Matrix4()):null;
  const boneIds=new T.Vector4(),weights=new T.Vector4(),base=new T.Vector3(),scratch=new T.Vector3();
  function readWithPalette(i,skinIndex,skinWeight){
    // Keep Three's morph evaluation and the same influence order and matrix
    // operations. Only the bone-world × inverse-bind product moves out.
    T.Mesh.prototype.getVertexPosition.call(mesh,i,v);
    boneIds.fromBufferAttribute(skinIndex,i);weights.fromBufferAttribute(skinWeight,i);
    base.copy(v).applyMatrix4(mesh.bindMatrix);
    v.set(0,0,0);
    for(let j=0;j<4;j++){
      const weight=weights.getComponent(j);
      if(weight!==0)v.addScaledVector(scratch.copy(base).applyMatrix4(palette[boneIds.getComponent(j)]),weight);
    }
    return v.applyMatrix4(mesh.bindMatrixInverse);
  }
  return (includePositions=false,includeWorldFloor=false)=>{
    mesh.parent?.updateWorldMatrix(true,false);
    mesh.updateMatrixWorld(true);
    const rig=mesh.skeleton,{skinIndex,skinWeight}=g.attributes;
    for(const bone of rig.bones)bone.updateWorldMatrix(true,false);
    const fast=palette&&rig===originalRig&&palette.length===rig.bones.length&&skinIndex&&skinWeight&&
      mesh.getVertexPosition===T.SkinnedMesh.prototype.getVertexPosition&&
      mesh.applyBoneTransform===T.SkinnedMesh.prototype.applyBoneTransform;
    if(fast)for(let i=0;i<palette.length;i++)palette[i].multiplyMatrices(rig.bones[i].matrixWorld,rig.boneInverses[i]);
    const world=includeWorldFloor?mesh.matrixWorld.elements:null;
    let worldLowestY=Infinity;
    for(let i=0;i<p.count;i++){
      (fast?readWithPalette(i,skinIndex,skinWeight):mesh.getVertexPosition(i,v)).toArray(positions,i*3);
      if(world)worldLowestY=Math.min(worldLowestY,world[1]*v.x+world[5]*v.y+world[9]*v.z+world[13]);
    }
    if(world&&!Number.isFinite(worldLowestY))throw Error('Invalid world height on the sampled rig.');
    return {...measure(positions),...(includePositions?{positions:positions.slice()}:{}),
      ...(world?{worldLowestY}:{}),vertexCount:p.count,triangleCount:indexCount/3};
  };
}

export function inspectSkinnedPose(mesh){
  return prepareSkinnedPoseInspection(mesh)(true);
}

export function poseSnapshot(mesh,{world=false,animatedPose=true}={}){
  const attributes=[mesh.geometry.index,mesh.geometry.attributes.position,
    mesh.geometry.attributes.skinIndex,mesh.geometry.attributes.skinWeight,
    ...(mesh.geometry.morphAttributes.position??[])];
  const versions=attributes.map(attr=>attr?.version??attr?.data?.version);
  const rig=mesh.skeleton, bones=rig.bones.slice(), morphs=(mesh.morphTargetInfluences??[]).slice();
  const pose=bones.map(b=>[b.parent,b.position.clone(),b.quaternion.clone(),b.scale.clone()]);
  const nodes=new Map();
  if(world)for(const source of [mesh,...bones]){
    for(let node=source;node&&!nodes.has(node);node=node.parent){
      const {parent,matrixAutoUpdate,position,quaternion,scale,matrix}=node;
      nodes.set(node,{parent,matrixAutoUpdate,position:position.clone(),quaternion:quaternion.clone(),
        scale:scale.clone(),matrix:matrixAutoUpdate?null:matrix.clone()});
    }
  }
  function sameWorld(){
    for(const [node,saved] of nodes){
      if(node.parent!==saved.parent||node.matrixAutoUpdate!==saved.matrixAutoUpdate||
        (saved.matrix?!node.matrix.equals(saved.matrix):
          !node.position.equals(saved.position)||!node.quaternion.equals(saved.quaternion)||!node.scale.equals(saved.scale)))
        return false;
    }
    return true;
  }
  return ()=>{
    const g=mesh.geometry,live=[g.index,g.attributes.position,g.attributes.skinIndex,
      g.attributes.skinWeight,...(g.morphAttributes.position??[])];
    const m=mesh.morphTargetInfluences??[];
    return mesh.skeleton===rig&&rig.bones.length===bones.length&&sameWorld()&&
      live.length===attributes.length&&live.every((a,i)=>a===attributes[i]&&(a?.version??a?.data?.version)===versions[i])&&
      m.length===morphs.length&&(!animatedPose||m.every((w,i)=>w===morphs[i]))&&
      bones.every((b,i)=>b===rig.bones[i]&&b.parent===pose[i][0]&&(!animatedPose||
        b.position.equals(pose[i][1])&&b.quaternion.equals(pose[i][2])&&b.scale.equals(pose[i][3])));
  };
}
