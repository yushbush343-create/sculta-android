import test from 'node:test';import assert from 'node:assert/strict';
import {Group,Mesh,BoxGeometry,MeshBasicMaterial} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {ensureSceneMetadata,sceneMetadataFor,updateSceneMetadata,restoreSceneMetadata} from '../app/src/main/assets/js/gap16-scene.mjs';
import {planExternalLink,applyExternalLink} from '../app/src/main/assets/js/gap16-linked-project.mjs';
function fixture(){
 const parent=new Group(),target=new Mesh(new BoxGeometry(),new MeshBasicMaterial({color:0x4444ff})),source=new Mesh(new BoxGeometry(),new MeshBasicMaterial({color:0xff0000}));
 parent.add(target);target.position.x=3;source.position.y=10;
 const view={modelRoot:parent,componentMode:'object',modifierStacks:new Map(),riggedMeshes:new Map(),entries:[],swapSurfaces(rows){const r=rows[0];this.entries.push({geometry:r.mesh.geometry,link:sceneMetadataFor(r.mesh)?.linkedProject});r.mesh.geometry=r.geometry;updateSceneMetadata(r.mesh,{linkedProject:r.linkedProject});}};
 const ref={version:1,projectId:'source-p',objectId:'source-m',sha256:'f'.repeat(64),byteLength:256,label:'Source',geometryHash:'a'.repeat(64)};
 return {view,target,source,ref};
}
test('project-only link schema round trips and rejects unsafe URI or invalid stable identity',()=>{
 const {target,ref}=fixture();updateSceneMetadata(target,{linkedProject:ref});
 const meta=sceneMetadataFor(target);assert.deepEqual(meta.linkedProject,ref);
 const reopened={userData:{scultaSceneManagement:meta}};restoreSceneMetadata(reopened,true);assert.deepEqual(sceneMetadataFor(reopened),meta);
 assert.throws(()=>updateSceneMetadata(target,{linkedProject:{...ref,projectId:'../../bad'}}),/invalid/i);
 assert.throws(()=>updateSceneMetadata(target,{linkedProject:{...ref,url:'https://external.example/'}}),/unsupported|invalid/i);
});
test('linked project geometry update retains target transform and material with undo metadata, forbids unrelated source replacement',async()=>{
 const {view,target,source,ref}=fixture(),old=target.geometry,material=target.material;
 source.geometry.translate(.25,.5,.75);
 const candidate=await planExternalLink(view,target,source,ref,{currentProjectId:'host-p'});
 applyExternalLink(view,target,candidate);
 assert.equal(target.position.x,3);assert.equal(target.material,material);
 assert.deepEqual(target.geometry.attributes.position.array,source.geometry.attributes.position.array);
 assert.equal(view.entries[0].geometry,old);const link=sceneMetadataFor(target).linkedProject;
 assert.equal(link.projectId,'source-p');
 await assert.rejects(planExternalLink(view,target,source,{...ref,projectId:'wrong'},{currentProjectId:'host-p'}),/source identity/i);
 await assert.rejects(planExternalLink(view,target,source,{...ref,projectId:'host-p'},{currentProjectId:'host-p'}),/self-reference/i);
});
test('async local edit after staging is rejected and old geometry and link preserved',async()=>{
 const {view,target,source,ref}=fixture(),old=target.geometry;
 const plan=await planExternalLink(view,target,source,ref,{currentProjectId:'host-p'});
 target.geometry.attributes.position.setX(0,999);
 assert.throws(()=>applyExternalLink(view,target,plan),/changed/i);
 assert.equal(target.geometry,old);assert.equal(target.geometry.attributes.position.getX(0),999);
 assert.equal(sceneMetadataFor(target)?.linkedProject,undefined);
});
test('actual external binary project validation selects stable indexed mesh and exact project snapshot, not a script',async()=>{
 const {inspectExternalProject,extractExternalMesh,gatherExternalPins,preparePortablePins}=await import('../app/src/main/assets/js/gap16-linked-project.mjs');
 const {createProject,packProject}=await import('../app/src/main/assets/js/project-core.mjs');
 const {sha256,createProjectBundle}=await import('../app/src/main/assets/js/gap16-storage.mjs');
 const layout=new Float32Array([0,0,0,1,0,0,0,1,0,0,0,1,0,0,1,0,0,1]);
 const raw=new Uint8Array(80);raw.set(new Uint8Array(layout.buffer));new Uint16Array(raw.buffer,72,3).set([0,1,2]);
 const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Source mesh',mesh:0,extras:{scultaAnimationId:'sculta-inert-id',scultaSceneManagement:{version:1,id:'source-m',tags:[],links:[]}}}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2}]}],buffers:[{byteLength:80}],bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:36},{buffer:0,byteOffset:72,byteLength:6}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]},{bufferView:1,componentType:5126,count:3,type:'VEC3'},{bufferView:2,componentType:5123,count:3,type:'SCALAR'}]};
 const json=new TextEncoder().encode(JSON.stringify(doc)),pad=Math.ceil(json.length/4)*4,glb=new Uint8Array(28+pad+raw.length),v=new DataView(glb.buffer);
 v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,glb.length,true);v.setUint32(12,pad,true);v.setUint32(16,0x4e4f534a,true);glb.fill(32,20,20+pad);glb.set(json,20);v.setUint32(20+pad,raw.length,true);v.setUint32(24+pad,0x004e4942,true);glb.set(raw,28+pad);
 const project=packProject(createProject({name:'External source',script:'invalid script intentionally never executed'},{id:'source-p'}),glb);
 const record=await inspectExternalProject(project);assert.equal(record.projectId,'source-p');assert.equal(record.sha256,await sha256(project));assert.deepEqual(record.candidates,[{id:'source-m',index:0,label:'Source mesh'}]);
 const source=await extractExternalMesh(record,'source-m');assert.equal(source.mesh.geometry.attributes.position.count,3);source.dispose();
 const targetDoc=structuredClone(doc);
 targetDoc.nodes[0].extras.scultaSceneManagement.linkedProject={version:1,projectId:'source-p',objectId:'source-m',sha256:record.sha256,byteLength:project.length,label:record.label,geometryHash:'a'.repeat(64)};
 const targetJson=new TextEncoder().encode(JSON.stringify(targetDoc)),targetPad=Math.ceil(targetJson.length/4)*4,targetGlb=new Uint8Array(28+targetPad+raw.length),tv=new DataView(targetGlb.buffer);
 tv.setUint32(0,0x46546c67,true);tv.setUint32(4,2,true);tv.setUint32(8,targetGlb.length,true);tv.setUint32(12,targetPad,true);tv.setUint32(16,0x4e4f534a,true);targetGlb.fill(32,20,20+targetPad);targetGlb.set(targetJson,20);tv.setUint32(20+targetPad,raw.length,true);tv.setUint32(24+targetPad,0x004e4942,true);targetGlb.set(raw,28+targetPad);
 const host=packProject(createProject({name:'Host',script:'box(1,1,1)'},{id:'host-p'}),targetGlb);
 await assert.rejects(gatherExternalPins(host,()=>undefined),/missing/i);
 const pins=await gatherExternalPins(host,()=>({bytes:project,bundle:false}));
 assert.equal(pins.length,1);
 const prepared=await preparePortablePins(host,pins);assert.equal(prepared[0].projectId,'source-p');
 await assert.rejects(preparePortablePins(project,pins),/unexpected/i);
 const bundled=await createProjectBundle(project,{projectId:'source-p'});
 const b=await inspectExternalProject(bundled,{bundle:true});assert.equal(b.projectId,record.projectId);assert.deepEqual(b.candidates,record.candidates);
});
