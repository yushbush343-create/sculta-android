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
