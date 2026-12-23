import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {captureProjectMaterialGroups,restoreProjectMaterialGroups} from '../app/src/main/assets/js/project-material-groups.mjs';

function fixture(){
 const g=new T.PlaneGeometry(2,1,2,1),materials=[new T.MeshStandardMaterial(),new T.MeshStandardMaterial()];
 g.addGroup(0,6,1);g.addGroup(6,6,0);
 const mesh=new T.Mesh(g,materials),scene=new T.Group(),node=new T.Group();
 scene.add(node);node.name='Surface';node.position.x=2;
 const originalIndex=Array.from(g.index.array),associations=new Map([[node,{meshes:4,nodes:0}]]);
 for(let i=0;i<g.groups.length;i++){
  const group=g.groups[i],geometry=new T.BufferGeometry();
  for(const [name,attr] of Object.entries(g.attributes))geometry.setAttribute(name,attr);
  geometry.setIndex(new T.BufferAttribute(g.index.array.slice(group.start,group.start+group.count),1));
  const primitive=new T.Mesh(geometry,materials[group.materialIndex]);
  node.add(primitive);associations.set(primitive,{meshes:4,primitives:i});
 }
 node.userData.scultaMaterialGroups=captureProjectMaterialGroups(mesh);
 return {mesh,g,scene,node,originalIndex,associations};
}

test('valid static grouped projects restore logical mesh, face order, material slots and ordinary children',()=>{
 const {mesh,node,scene,associations,originalIndex}=fixture(),oldUUID=node.uuid;
 const child=new T.Object3D();child.name='User attachment';node.add(child);
 restoreProjectMaterialGroups(scene,associations,true);
 const restored=scene.children[0];
 assert.equal(restored.uuid,oldUUID);
 assert.equal(restored.position.x,2);
 assert.equal(child.parent,restored);
 assert.deepEqual(restored.material,mesh.material);
 assert.deepEqual(restored.geometry.groups,mesh.geometry.groups);
 assert.deepEqual(Array.from(restored.geometry.index.array),originalIndex);
});

test('malformed project groups are rejected and public imports do not interpret project group markers',()=>{
 const {scene,node,associations,g,mesh}=fixture();
 node.userData.scultaMaterialGroups.groups[1][0]=3;
 assert.throws(()=>restoreProjectMaterialGroups(scene,associations,true),/Invalid grouped material mesh/);
 assert.equal(scene.children[0],node);
 const other=fixture();
 restoreProjectMaterialGroups(other.scene,other.associations,false);
 assert.equal(other.scene.children[0],other.node);
 assert.equal(other.node.userData.scultaMaterialGroups,undefined);
 g.groups[1].start=3;
 assert.equal(captureProjectMaterialGroups(mesh),undefined);
});
