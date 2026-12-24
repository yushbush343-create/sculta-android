import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject} from '../app/src/main/assets/js/project-core.mjs';
import {captureAssembly,inspectAssembly,mergeAssemblyBytes} from '../app/src/main/assets/js/asset-assembly.mjs';
import {emptyNla} from '../app/src/main/assets/js/nla-core.mjs';

function glb(node,id){
  const bin=new Uint8Array(64);new Float32Array(bin.buffer,0,9).set([0,0,0,1,0,0,0,1,0]);new Float32Array(bin.buffer,36,1).set([0]);
  const doc={asset:{version:'2.0'},buffers:[{byteLength:64}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:4},{buffer:0,byteOffset:40,byteLength:12}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'},{bufferView:1,componentType:5126,count:1,type:'SCALAR'},{bufferView:2,componentType:5126,count:1,type:'VEC3'}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{name:node,mesh:0,extras:{scultaAnimationId:id}}],
    animations:[{name:'Walk',samplers:[{input:1,output:2}],channels:[{sampler:0,target:{node:0,path:'translation'}}]}],scenes:[{nodes:[0]}],scene:0};
  const json=new TextEncoder().encode(JSON.stringify(doc)),n=(json.length+3)&~3,out=new Uint8Array(28+n+64),v=new DataView(out.buffer);
  [0x46546c67,2,out.length,n,0x4e4f534a].forEach((x,i)=>v.setUint32(i*4,x,true));out.fill(32,20,20+n);out.set(json,20);v.setUint32(20+n,64,true);v.setUint32(24+n,0x004e4942,true);out.set(bin,28+n);return out;
}
const camera=id=>({id,keys:[{time:0,position:[0,1,5],target:[0,0,0],focal:50,focus:null,ease:'linear'}]});
const extras=()=>({
  nlaDraft:{...emptyNla(),next:3,tracks:[{id:'t1',name:'Base',group:'',mode:'override',weight:1,mute:false,solo:false,lock:false,mask:['Body'],channels:{},strips:[{id:'s2',clip:{index:0,name:'Walk'}}]}]},
  cinematic:{version:1,duration:5,fps:24,path:'smooth',audio:null,cameras:[camera('cam1')],shots:[{camera:'cam1',start:0}]},
  procedural:{version:1,saved:[{name:'Stroll',settings:{segments:[{duration:1}]}}]},
  physicsScene:{schema:'sculta.physics-scene',version:1,bodies:[{id:'b1',targetId:'prop'}],constraints:[{id:'c1',bodyA:'b1'}]},
  workspace:{position:[0,0,5],target:[0,0,0],vfx:{emitters:[{id:'sparks'}]}}
});
const asset=(node,data,name)=>captureAssembly(createProject({name,script:'cube 1',...data},{id:name,now:'2026-12-24T00:00:00Z'}),glb(node,'prop')).bytes;
// The base keeps its own stable IDs; the incoming copy is namespaced.
const baseAsset=data=>captureAssembly(createProject({name:'base',script:'cube 1',...data},{id:'base',now:'2026-12-24T00:00:00Z'}),glb('Floor','floor')).bytes;
const insert=(baseData,data)=>{const r=mergeAssemblyBytes(baseAsset(baseData),asset('Body',data,'prop'),{instanceId:'copy1'});return {skipped:r.skipped,project:inspectAssembly(r.bytes).project};};

test('an empty project receives the asset data, pointing at the inserted copy',()=>{
  const {project,skipped}=insert({},extras());
  assert.deepEqual(skipped,[]);
  const [track]=project.nlaDraft.tracks;
  assert.deepEqual(track.strips[0].clip,{index:1,name:'copy1:Walk'});
  assert.deepEqual(track.mask,['copy1Body']);
  assert.equal(project.physicsScene.bodies[0].targetId,'copy1:prop');
  assert.equal(project.cinematic.cameras.length,1);
  assert.equal(project.procedural.saved.length,1);
  assert.equal(project.workspace.vfx.emitters[0].id,'sparks');
});

test('existing data is combined with the incoming data, not replaced',()=>{
  const {project,skipped}=insert(extras(),extras());
  assert.equal(project.nlaDraft.tracks.length,2);
  assert.equal(new Set(project.nlaDraft.tracks.flatMap(t=>[t.id,t.strips[0].id])).size,4);
  assert.deepEqual(project.nlaDraft.tracks[0].strips[0].clip,{index:0,name:'Walk'});
  assert.deepEqual(project.cinematic.cameras.map(c=>c.id),['cam1','cam1_2']);
  assert.deepEqual(project.procedural.saved.map(s=>s.name),['Stroll','Stroll_2']);
  assert.deepEqual(project.physicsScene.bodies.map(b=>b.id),['b1','copy1:b1']);
  assert.equal(project.physicsScene.constraints[1].bodyA,'copy1:b1');
  assert.deepEqual(project.workspace.vfx.emitters.map(e=>e.id),['sparks','sparks_2']);
  assert.match(skipped.join(),/camera cuts/);
});

test('what cannot fit is reported and the project copy stays',()=>{
  const full={...extras(),cinematic:{version:1,duration:5,fps:24,path:'smooth',audio:null,cameras:Array.from({length:16},(_,i)=>camera('c'+i)),shots:[]}};
  const {project,skipped}=insert(full,extras());
  assert.equal(project.cinematic.cameras.length,16);
  assert.match(skipped.join(),/camera sequence \(.*16 cameras/);
});
