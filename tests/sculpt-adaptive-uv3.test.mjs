import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {GLTFLoader} from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {GLTFExporter} from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import {ScultaViewport} from '../app/src/main/assets/js/viewport.mjs';

function fixture({channel=2,withThirdSet=true}={}){
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0],3));
 geometry.setIndex([0,1,2,0,2,3]);
 geometry.setAttribute('uv',new T.Float32BufferAttribute([.1,.1,.5,.1,.5,.5,.1,.5],2));
 geometry.setAttribute('uv1',new T.Float32BufferAttribute([.2,.2,.6,.2,.6,.6,.2,.6],2));
 if(withThirdSet)geometry.setAttribute('uv2',new T.Float32BufferAttribute([.25,.25,.75,.25,.75,.75,.25,.75],2));
 const material=new T.MeshStandardMaterial(),texture=new T.Texture();texture.channel=channel;material.map=texture;
 const mesh=new T.Mesh(geometry,material);
 const view=Object.assign(Object.create(ScultaViewport.prototype),{
  modifierStacks:new Map(),topologyByObject:new Map(),adaptiveDirtyTopology:new WeakSet(),
  replaceMeshBuffers(target,positions,indices,uv){
   target.geometry.setAttribute('position',new T.BufferAttribute(positions,3));
   target.geometry.setIndex(new T.BufferAttribute(indices,1));
   if(uv)target.geometry.setAttribute('uv',new T.BufferAttribute(uv,2));
   else target.geometry.deleteAttribute('uv');
  },
  updateSculptMaskDisplay(){},
 });
 return {view,mesh};
}

test('viewport refinement captures and installs UV2 and accepts channel-two textures',()=>{
 const {view,mesh}=fixture();
 assert.doesNotThrow(()=>view.requireAdaptiveMesh(mesh));
 const captured=view.adaptiveMeshData(mesh,{packed:true});
 assert.deepEqual(captured.uv2,mesh.geometry.attributes.uv2.array);
 const next={...captured,positions:captured.positions.slice(),indices:captured.indices.slice(),
  uv:captured.uv.slice(),uv1:captured.uv1.slice(),uv2:captured.uv2.slice()};
 const malformed={...next,uv2:next.uv2.slice()};malformed.uv2[0]=NaN;
 assert.throws(()=>view.applyAdaptiveMesh(mesh,malformed),/invalid adaptive UV buffers/i);
 next.uv2[0]+=.125;
 view.applyAdaptiveMesh(mesh,next);
 assert.deepEqual(mesh.geometry.attributes.uv2.array,next.uv2);
 const withoutThird={...next};delete withoutThird.uv2;
 view.applyAdaptiveMesh(mesh,withoutThird);
 assert.equal(mesh.geometry.getAttribute('uv2'),undefined);
});

test('GLB round-trip retains adaptive UV0, UV1 and UV2 attributes',async()=>{
 const scene=new T.Scene(),{mesh}=fixture({channel:2});mesh.material.map=null;scene.add(mesh);
 const NativeFileReader=globalThis.FileReader;
 class FileReaderShim{
  readAsArrayBuffer(blob){blob.arrayBuffer().then(result=>{this.result=result;this.onloadend?.();},error=>this.onerror?.(error));}
 }
 globalThis.FileReader=FileReaderShim;
 try{
  const glb=await new Promise((resolve,reject)=>new GLTFExporter().parse(scene,resolve,reject,{binary:true}));
  const loaded=await new Promise((resolve,reject)=>new GLTFLoader().parse(glb,'',resolve,reject));
  const geometry=loaded.scene.getObjectByProperty('isMesh',true).geometry;
  for(const name of ['uv','uv1','uv2'])
   assert.deepEqual(geometry.getAttribute(name).array,mesh.geometry.getAttribute(name).array,name);
 }finally{
  if(NativeFileReader===undefined)delete globalThis.FileReader;
  else globalThis.FileReader=NativeFileReader;
 }
});

test('GLB binds a channel-two base-color map to TEXCOORD_2',async()=>{
 const scene=new T.Scene(),{mesh}=fixture();
 mesh.material.map=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1);
 mesh.material.map.channel=2;scene.add(mesh);
 const prior={FileReader:globalThis.FileReader,ImageData:globalThis.ImageData,document:globalThis.document};
 class FileReaderShim{
  readAsArrayBuffer(blob){blob.arrayBuffer().then(result=>{this.result=result;this.onloadend?.();},error=>this.onerror?.(error));}
 }
 class ImageDataShim{constructor(data,width,height){this.data=data;this.width=width;this.height=height;}}
 globalThis.FileReader=FileReaderShim;globalThis.ImageData=ImageDataShim;
 globalThis.document={createElement(){return {width:1,height:1,
  getContext(){return {translate(){},scale(){},putImageData(){}};},
  toBlob(callback,type){callback(new Blob([new Uint8Array([1,2,3])],{type}));}};}};
 try{
  const glb=await new Promise((resolve,reject)=>new GLTFExporter().parse(scene,resolve,reject,{binary:true}));
  const jsonLength=new DataView(glb).getUint32(12,true);
  const json=JSON.parse(new TextDecoder().decode(glb.slice(20,20+jsonLength)).trim());
  assert.equal(json.meshes[0].primitives[0].attributes.TEXCOORD_2,3);
  assert.equal(json.materials[0].pbrMetallicRoughness.baseColorTexture.texCoord,2);
 }finally{
  for(const [key,value] of Object.entries(prior)){
   if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  }
 }
});

test('viewport refuses a texture channel without a matching consecutive UV attribute',()=>{
 const {view,mesh}=fixture({withThirdSet:false});
 assert.throws(()=>view.requireAdaptiveMesh(mesh),/textures on available UV sets/i);
 const invalid=fixture({channel:2,withThirdSet:true});
 invalid.mesh.geometry.deleteAttribute('uv1');
 assert.throws(()=>invalid.view.requireAdaptiveMesh(invalid.mesh),/indexed static mesh/i);
});
