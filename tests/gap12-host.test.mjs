import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAssetHost} from '../app/src/main/assets/js/asset-library-host.mjs';
import {createMemoryAssetLibrary} from '../app/src/main/assets/js/asset-library-store.mjs';
import {createMotionAsset} from '../app/src/main/assets/js/asset-library-motion.mjs';
test('host captures motion JSON, preserves it through portable export and applies exact parsed motion',async()=>{
 const rig={bones:[{id:'root',name:'Root',parentId:null,restTransform:{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}}]};
 const pose=[{boneId:'root',transform:{position:[0,2,0],quaternion:[0,0,0,1],scale:[1,1,1]}}];
 const lib=createMemoryAssetLibrary(),received=[];
 const host=createAssetHost({openStore:async()=>lib,captureMotion:async(kind,name)=>createMotionAsset({kind,name,rig,pose}),restoreMotion:async(m,o)=>{received.push([m,o]);return true;}});
 const item=await host.saveMotion('pose','Lift');assert.equal(item.kind,'pose');assert.deepEqual(item.payloadRoles,['animation']);
 const pkg=await host.exportPackage(item);const lib2=createMemoryAssetLibrary(),target=createAssetHost({openStore:async()=>lib2,restoreMotion:async(m,o)=>{received.push([m,o]);return true;}});
 await target.importBytes(pkg);const saved=(await target.query()).items[0];await target.applyMotion(saved,{allowRetarget:false});assert.deepEqual(received[0][0].pose,pose);assert.equal(received[0][1].allowRetarget,false);
});
test('project rig marker metadata survives serialization, legacy projects retain default absence',async()=>{
 const {createProject,serializeProject,parseProject}=await import('../app/src/main/assets/js/project-core.mjs');
 const bone={id:'root',name:'Root',parentId:null,restTransform:{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}};
 const events=[{time:2,name:'step'},{time:0,name:'start'}];
 const project=createProject({name:'Markers',script:'// fixture',rigs:[{meshObjectId:'mesh',bones:[bone],tracks:[],events}]});
 assert.deepEqual(parseProject(serializeProject(project)).rigs[0].events,[events[1],events[0]]);
 assert.throws(()=>createProject({name:'Invalid',script:'// fixture',rigs:[{meshObjectId:'mesh',bones:[bone],tracks:[],events:[{time:-1,name:'bad'}]}]}),/outside clip/);
 assert.equal(createProject({name:'Old',script:'// fixture',rigs:[{meshObjectId:'mesh',bones:[bone],tracks:[]}]}).rigs[0].events,undefined);
});
function glb(node,id){
  const bin=new Uint8Array(64);new Float32Array(bin.buffer,0,9).set([0,0,0,1,0,0,0,1,0]);new Float32Array(bin.buffer,36,1).set([0]);
  const doc={asset:{version:'2.0'},buffers:[{byteLength:64}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:4},{buffer:0,byteOffset:40,byteLength:12}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'},{bufferView:1,componentType:5126,count:1,type:'SCALAR'},{bufferView:2,componentType:5126,count:1,type:'VEC3'}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{name:node,mesh:0,extras:{scultaAnimationId:id}}],
    animations:[{name:'Walk',samplers:[{input:1,output:2}],channels:[{sampler:0,target:{node:0,path:'translation'}}]}],scenes:[{nodes:[0]}],scene:0};
  const json=new TextEncoder().encode(JSON.stringify(doc)),n=(json.length+3)&~3,out=new Uint8Array(28+n+64),v=new DataView(out.buffer);
  [0x46546c67,2,out.length,n,0x4e4f534a].forEach((x,i)=>v.setUint32(i*4,x,true));out.fill(32,20,20+n);out.set(json,20);v.setUint32(20+n,64,true);v.setUint32(24+n,0x004e4942,true);out.set(bin,28+n);return out;
}
test('saving a new revision of a character keeps the motion stored with it',async()=>{
 const {createProject,packProject}=await import('../app/src/main/assets/js/project-core.mjs');
 const {createRevision,hashBytes}=await import('../app/src/main/assets/js/asset-library-contract.mjs');
 const project=createProject({name:'Hero',script:'// fixture',objects:[]});
 const packageBytes=packProject(project,glb('Hero','hero'));
 const lib=createMemoryAssetLibrary(),host=createAssetHost({openStore:async()=>lib,snapshot:async()=>({packageBytes})});
 const first=await host.save({name:'Hero',kind:'character'}),old=(await host.history(first))[0];
 const rig={bones:[{id:'root',name:'Root',parentId:null,restTransform:{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}}]};
 const bytes=new TextEncoder().encode(JSON.stringify(createMotionAsset({kind:'rig',name:'Hero',rig}))),hash=await hashBytes(bytes);
 const blobs=[...old.blobs,{hash,size:bytes.length,mime:'application/json',role:'animation'}];
 await lib.saveRevision(await createRevision({...old,blobs,parentRevisionId:old.revisionId}),new Map([[hash,bytes]]),{expectedHead:old.revisionId});
 const saved=await host.saveRevision(first);
 assert.ok(saved.payloadRoles.includes('animation'));
});
