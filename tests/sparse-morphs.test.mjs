import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {GLTFLoader} from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {GLTFExporter} from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import { sparseMorphs, rootlessSkins } from '../app/src/main/assets/js/sparse-morphs.mjs';

function scene(){
 const n=100,base=Float32Array.from({length:n*3},(_,i)=>Math.sin(i)*.3);
 const local=base.slice(),dense=base.slice(),flat=base.slice();
 for(const v of [3,17,40,41,99])local[v*3+1]+=.01*(v+1);
 for(let i=0;i<dense.length;i++)dense[i]+=.002;
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.BufferAttribute(base,3));
 g.setIndex(Array.from({length:(n-2)*3},(_,i)=>i%3?Math.floor(i/3)+i%3:0));
 g.morphAttributes.position=[local,dense,flat].map(a=>new T.BufferAttribute(a,3));
 const mesh=new T.Mesh(g,new T.MeshBasicMaterial());
 mesh.updateMorphTargets();
 const root=new T.Scene();root.add(mesh);
 return {root,mesh,base,local,dense};
}
async function roundTrip(root,plugin){
 const prior=globalThis.FileReader;
 globalThis.FileReader=class{readAsArrayBuffer(blob){blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.();});}};
 try{
  const exporter=new GLTFExporter();
  if(plugin)exporter.register(plugin);
  const glb=await exporter.parseAsync(root,{binary:true});
  const length=new DataView(glb).getUint32(12,true);
  const json=JSON.parse(new TextDecoder().decode(glb.slice(20,20+length)).trim());
  const loaded=await new GLTFLoader().parseAsync(glb,'');
  return {glb,json,geometry:loaded.scene.getObjectByProperty('isMesh',true).geometry};
 }finally{if(prior===undefined)delete globalThis.FileReader;else globalThis.FileReader=prior;}
}

test('mostly-zero morph targets export as sparse accessors and load back unchanged',async()=>{
 const {root,base,local,dense}=scene();
 const plain=await roundTrip(root),sparse=await roundTrip(root,sparseMorphs);
 const [a,b,c]=sparse.json.meshes[0].primitives[0].targets.map(t=>sparse.json.accessors[t.POSITION]);
 assert.equal(a.bufferView,undefined);
 assert.equal(a.sparse.count,5);
 assert.deepEqual([a.min[1]<=0,a.max[1]>=.01*100-1e-6],[true,true]);
 assert.equal(b.sparse,undefined,'a target that moves every vertex stays dense');
 // glTF needs at least one sparse entry, so an unmoved target keeps one zero.
 assert.equal(c.sparse.count,1);
 assert.equal(sparse.json.accessors[sparse.json.meshes[0].primitives[0].attributes.POSITION].sparse,undefined);
 assert.ok(sparse.glb.byteLength<plain.glb.byteLength-2000,`${sparse.glb.byteLength} vs ${plain.glb.byteLength}`);
 const loaded=sparse.geometry.morphAttributes.position,expected=[local,dense,base];
 assert.equal(sparse.geometry.morphTargetsRelative,true);
 for(let k=0;k<3;k++)
  for(let i=0;i<base.length;i++)assert.ok(Math.abs(loaded[k].array[i]-(expected[k][i]-base[i]))<1e-7,`target ${k} value ${i}`);
});

test('a skin does not name the hips as its root when the Root bone sits above them',async()=>{
  const mesh=new T.SkinnedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial()),hips=new T.Bone(),root=new T.Bone(),n=mesh.geometry.attributes.position.count;
  mesh.geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(n*4),4));
  mesh.geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(Array.from({length:n*4},(_,i)=>i%4?0:1),4));
  mesh.add(root);root.add(hips);mesh.bind(new T.Skeleton([hips,root]));
  const {json}=await roundTrip(new T.Scene().add(mesh),rootlessSkins);
  assert.equal(json.skins[0].joints.length,2);
  assert.ok(!('skeleton' in json.skins[0]));
});
