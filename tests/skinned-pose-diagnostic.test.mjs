import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as diagnosis from '../app/src/main/assets/js/skinned-pose-diagnostic.mjs';

test('current-pose inspection measures actual skinned vertex strains without changing the rig or rest mesh',()=>{
 const p=Float32Array.of(0,0,0,1,0,0,1,1,0,0,1,0),indices=[0,1,2,0,2,3];
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.BufferAttribute(p,3));
 g.setIndex(indices);
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,0,0,0,1,0,0,0,0,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));
 const mesh=new T.SkinnedMesh(g,new T.MeshStandardMaterial()),root=new T.Bone(),edge=new T.Bone();
 mesh.add(root);root.add(edge);edge.position.x=1;
 mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([root,edge]));
 const before=diagnosis.inspectSkinnedPose(mesh);
 assert.equal(before.stretchedEdges,0);assert.equal(before.floorDrop,0);
 edge.position.x=3.2;
 const after=diagnosis.inspectSkinnedPose(mesh);
 assert.ok(after.stretchedEdges>=2);
 assert.equal(after.vertexCount,4);assert.equal(after.triangleCount,2);
 assert.equal(edge.position.x,3.2);
 assert.deepEqual([...g.attributes.position.array],[0,0,0,1,0,0,1,1,0,0,1,0]);
 assert.throws(()=>diagnosis.inspectSkinnedPose(new T.Mesh(g)),/rigged mesh/i);
});

test('snapshot clears after a real pose edit or weight attribute update but survives moving the entire mesh',()=>{
 const mesh=new T.SkinnedMesh(new T.BoxGeometry()),bone=new T.Bone();
 mesh.geometry.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0],4));
 mesh.add(bone);mesh.bind(new T.Skeleton([bone]));
 const snapshot=diagnosis.poseSnapshot(mesh);
 mesh.position.z=4;
 assert.equal(snapshot(),true);
 bone.quaternion.setFromAxisAngle(new T.Vector3(1,0,0),.2);
 assert.equal(snapshot(),false);
 const again=diagnosis.poseSnapshot(mesh);
 mesh.geometry.attributes.skinWeight.needsUpdate=true;
 assert.equal(again(),false);
});

test('pose inspection reuses one matrix per bone and matches Three exactly with morphs and packed weights',()=>{
 const g=new T.PlaneGeometry(2,2,12,12),count=g.attributes.position.count;
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(Uint16Array.from({length:count*4},(_,i)=>i%4===1?1:0),4));
 g.setAttribute('skinWeight',new T.Uint8BufferAttribute(Uint8Array.from({length:count*4},(_,i)=>[96,159,0,0][i%4]),4,true));
 g.morphTargetsRelative=true;
 g.morphAttributes.position=[new T.Float32BufferAttribute(Float32Array.from({length:count*3},(_,i)=>i%13*.002),3)];
 const mesh=new T.SkinnedMesh(g),root=new T.Bone(),tip=new T.Bone();
 root.add(tip);mesh.add(root);tip.position.y=.4;
 mesh.updateMatrixWorld(true);
 mesh.bind(new T.Skeleton([root,tip]));
 mesh.morphTargetInfluences[0]=.37;
 root.rotation.z=.42;tip.rotation.x=-.65;tip.scale.set(1.1,.8,1.05);
 mesh.updateMatrixWorld(true);
 const expected=new Float64Array(count*3),v=new T.Vector3();
 for(let i=0;i<count;i++)mesh.getVertexPosition(i,v).toArray(expected,i*3);
 let products=0;
 const multiply=T.Matrix4.prototype.multiplyMatrices;
 T.Matrix4.prototype.multiplyMatrices=function(a,b){
  if(mesh.skeleton.boneInverses.includes(b))products++;
  return multiply.call(this,a,b);
 };
 try{
  const result=diagnosis.inspectSkinnedPose(mesh);
  assert.deepEqual(result.positions,expected);
  assert.equal(products,2);
 }finally{T.Matrix4.prototype.multiplyMatrices=multiply;}
});

test('clip snapshot detects transformed ancestors and manual matrices while local markers follow the rig',()=>{
 const scene=new T.Group(),container=new T.Group(),mesh=new T.SkinnedMesh(new T.BoxGeometry()),bone=new T.Bone();
 scene.add(container);container.add(mesh);mesh.add(bone);mesh.bind(new T.Skeleton([bone]));
 const local=diagnosis.poseSnapshot(mesh),scan=diagnosis.poseSnapshot(mesh,{world:true});
 container.rotation.z=.7;
 assert.equal(local(),true);
 assert.equal(scan(),false);
 container.matrixAutoUpdate=false;
 const manual=diagnosis.poseSnapshot(mesh,{world:true});
 container.matrix.elements[13]-=.3;
 assert.equal(manual(),false);
 const reparented=diagnosis.poseSnapshot(mesh,{world:true});
 scene.add(mesh);
 assert.equal(reparented(),false);
 assert.equal(local(),true);
});
