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
