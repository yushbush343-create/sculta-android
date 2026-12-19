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

import {runTopologyJob} from '../app/src/main/assets/js/sculpt-topology-worker.mjs';

for(const key of ['position','index','uv3','normalized color']){
 test('adaptive refine preserves a concurrent unversioned edit to '+key,async()=>{
  const {view,mesh}=fixture();
  const g=mesh.geometry=new T.PlaneGeometry(2,2,4,4);
  for(const name of ["uv1","uv2"])g.setAttribute(name,g.attributes.uv.clone());
  g.setAttribute('uv3',g.attributes.uv2.clone());
  g.setAttribute('color',new T.Uint8BufferAttribute(new Uint8Array(g.attributes.position.count*4).fill(255),4,true));
  const attr=key==='index'?g.index:g.attributes[key==='normalized color'?'color':key];
  const value=key==='normalized color'?128:key==='index'?2:.125;
  Object.assign(view,{recordSculptEdit(){},onEditChange(){},describeEditState(){},selectedObject:mesh,sculptMode:true,sculptSettings:{mode:'sculpt',symmetry:[]},
   adaptiveAnchor:{mesh,position:[0,0,0],radius:.6},
   adaptiveWorker:{async run(source,options){
    const input=structuredClone(source);
    const result=runTopologyJob({mesh:input,options});
    assert.ok(result.operations);
    attr.array[0]=value;
    return {...result,input};
   }}});
  const before=g.index;
  await assert.rejects(view.refineLastSculptStroke(),{name:'AbortError'});
  assert.equal(g.index,before);
  assert.equal(attr.array[0],value);
  assert.equal(view.adaptiveJob,null);
 });
}

for(const [field,corrupt] of [
 ['color',data=>{data.colors=new Float32Array(12);data.colors[2]=NaN;}],
 ['mask',data=>{data.mask=Float32Array.of(0,0,0,1.1);}],
 ['UV',data=>{delete data.uv1;}],
]){
 test('reject malformed adaptive '+field+' before replacing geometry',()=>{
  const {view,mesh}=fixture(),position=mesh.geometry.attributes.position;
  const data=view.adaptiveMeshData(mesh);
  corrupt(data);
  assert.throws(()=>view.applyAdaptiveMesh(mesh,data),new RegExp('Invalid adaptive '+field));
  assert.equal(mesh.geometry.attributes.position,position);
 });
}

import {createSculptTopologyDelta} from '../app/src/main/assets/js/sculpt-dyntopo.mjs';

for(const direction of ['undo','redo']){
 test('adaptive '+direction+' leaves newly added morph targets and history untouched',()=>{
  const {view,mesh}=fixture(),g=mesh.geometry;
  const live=view.adaptiveMeshData(mesh),other=structuredClone(live);
  other.positions[0]=.125;
  const delta=direction==='undo'?createSculptTopologyDelta(other,live):createSculptTopologyDelta(live,other);
  const entry={mesh,adaptiveDelta:delta},from=[entry],to=[];
  Object.assign(view,{onEditChange(){},describeEditState(){}});
  const attr=g.attributes.position;
  g.morphAttributes.position=[attr.clone()];
  assert.throws(()=>view.restoreSculptEdit(direction,from,to),/indexed static mesh/);
  assert.equal(g.attributes.position,attr);
  assert.equal(from[0],entry);
  assert.equal(to.length,0);
 });
}

import {applySculptTopologyDelta} from '../app/src/main/assets/js/sculpt-dyntopo.mjs';

test('near-limit four-UV collapse fits one undo entry with exact shifted attributes',()=>{
 const g=new T.PlaneGeometry(2,2,140,140);
 const positions=g.attributes.position.array,indices=Uint32Array.from(g.index.array);
 const n=positions.length/3;
 const before={positions,indices,mask:new Float32Array(n),
  colors:Float32Array.from({length:n*4},(_,i)=>i/(4*n))};
 for(const key of ['uv','uv1','uv2','uv3'])before[key]=g.attributes.uv.array.slice();
 const {mesh:after,operations}=runTopologyJob({mesh:before,options:{
  center:[0,0,0],radius:.15,targetLength:.08,maxOperations:4}});
 assert.ok(operations>0&&after.positions.length<positions.length);
 const delta=createSculptTopologyDelta(before,after,{maxBytes:1024*1024});
 assert.deepEqual(applySculptTopologyDelta(after,delta,'before'),before);
 assert.deepEqual(applySculptTopologyDelta(before,delta,'after'),after);
 after.uv3[after.uv3.length-1]=.125;
 assert.throws(()=>applySculptTopologyDelta(after,delta,'before'),/no longer matches.*uv3/);
});

test('adaptive tangent frames regenerate for UV0 and custom source frames restore on undo',async()=>{
 const {view,mesh}=fixture({channel:0});
 const g=mesh.geometry=new T.PlaneGeometry(2,2,4,4);
 g.computeTangents();
 const tangent=g.attributes.tangent;
 for(let i=0;i<tangent.count;i++)tangent.setXYZW(i,0,1,0,-1);
 const original=tangent.array.slice();
 const history=[],redo=[];
 Object.assign(view,{selectedObject:mesh,sculptMode:true,sculptSettings:{mode:'sculpt',symmetry:[]},
  adaptiveAnchor:{mesh,position:[0,0,0],radius:.6},onEditChange(){},describeEditState(){},
  recordSculptEdit(e){history.push(e);},
  adaptiveWorker:{async run(source,options){
   const input=structuredClone(source);
   return {...runTopologyJob({mesh:input,options}),input};
  }}});
 await view.refineLastSculptStroke();
 assert.equal(g.attributes.tangent.count,g.attributes.position.count);
 const after=g.attributes.tangent.array.slice();
 assert.ok(after.length>original.length);
 assert.equal(after[0],1);
 view.restoreSculptEdit('undo',history,redo);
 assert.deepEqual(g.attributes.tangent.array,original);
 view.restoreSculptEdit('redo',redo,history);
 assert.deepEqual(g.attributes.tangent.array,after);
 mesh.material.normalMap=new T.Texture();
 mesh.material.normalMap.channel=1;
 assert.throws(()=>view.requireAdaptiveMesh(mesh),/tangent/i);
});

test('unindexed triangle corners refine privately and undo restores exact unindexed data',async()=>{
 const {view,mesh}=fixture({channel:0});
 const g=mesh.geometry=new T.PlaneGeometry(2,2,4,4).toNonIndexed();
 const original=g.attributes.position.array.slice(),uv=g.attributes.uv.array.slice();
 const history=[],redo=[];
 view.replaceMeshBuffers=ScultaViewport.prototype.replaceMeshBuffers;
 Object.assign(view,{selectedObject:mesh,sculptMode:true,sculptSettings:{mode:'sculpt',symmetry:[]},
  adaptiveAnchor:{mesh,position:[0,0,0],radius:.6},onEditChange(){},describeEditState(){},
  recordSculptEdit(e){history.push(e);},
  adaptiveWorker:{async run(source,options){
   assert.equal(g.index,null);
   assert.equal(source.positions.length,25*3);
   const input=structuredClone(source);
   return {...runTopologyJob({mesh:input,options}),input};
  }}});
 await view.refineLastSculptStroke();
 const refined=g.index.array.slice();
 assert.ok(refined.length>96);
 view.restoreSculptEdit('undo',history,redo);
 assert.equal(g.index,null);
 assert.deepEqual(g.attributes.position.array,original);
 assert.deepEqual(g.attributes.uv.array,uv);
 view.restoreSculptEdit('redo',redo,history);
 assert.deepEqual(g.index.array,refined);
});
