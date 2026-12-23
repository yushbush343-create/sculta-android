import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {PreviewInstances} from '../app/src/main/assets/js/gap18-instances.mjs';
function scene(){
 const root=new T.Group(),g=new T.BoxGeometry(),m=new T.MeshStandardMaterial(),meshes=[];
 for(let i=0;i<5;i++){const mesh=new T.Mesh(g,m);mesh.position.set(i*2,0,0);root.add(mesh);meshes.push(mesh);}
 root.updateMatrixWorld(true);return {root,g,m,meshes};
}
test('batching only emits matching static unselected objects; restores authored scene after draw',()=>{
 const {root,g,meshes}=scene(),b=new PreviewInstances(T);
 let calls=0;
 b.render(root,meshes[0],()=>{
   const batch=root.children.find(x=>x.isInstancedMesh);assert.equal(batch.count,4);assert.equal(batch.geometry,g);
   assert.equal(meshes[0].visible,true);assert.ok(meshes.slice(1).every(m=>!m.visible));
   const m=new T.Matrix4();batch.getMatrixAt(0,m);assert.equal(m.elements[12],2);calls=1;
 });
 assert.equal(calls,1);assert.equal(root.children.length,5);assert.ok(meshes.every(m=>m.visible));assert.equal(b.stats().drawsAvoided,3);
 b.dispose();
});
test('batching preserves locked selection affordances and independent materials, skips unsafe objects',()=>{
 const {root,meshes}=scene(),b=new PreviewInstances(T);
 meshes[0].material=meshes[0].material.clone();meshes[1].scale.x=-1;meshes[2].visible=false;
 b.render(root,null,()=>{assert.equal(root.children.filter(x=>x.isInstancedMesh).length,0);});
 b.dispose();
});
test('batch visibility and authored hierarchy survive a renderer error',()=>{
 const {root,meshes}=scene(),b=new PreviewInstances(T);
 assert.throws(()=>b.render(root,null,()=>{throw Error('driver failure');}),/driver/);
 assert.ok(meshes.every(m=>m.visible));assert.equal(root.children.length,5);
 b.dispose();
});
