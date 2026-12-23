import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {GLTFExporter} from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import {GLTFLoader} from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {captureAssembly,inspectAssembly,mergeAssemblyBytes} from '../app/src/main/assets/js/asset-assembly.mjs';
import {createProject} from '../app/src/main/assets/js/project-core.mjs';
import {createRevision,hashBytes} from '../app/src/main/assets/js/asset-library-contract.mjs';
import {createMemoryAssetLibrary} from '../app/src/main/assets/js/asset-library-store.mjs';
import {bindLinkedAssembly,listLinkedAssemblies,makeLinkedUnique,resolveLinkedSource,refreshStandaloneLink} from '../app/src/main/assets/js/asset-library-links.mjs';
if(!globalThis.FileReader)globalThis.FileReader=class{readAsArrayBuffer(b){b.arrayBuffer().then(x=>{this.result=x;this.onloadend?.({target:this})},e=>this.onerror?.(e))}};
async function fixture(){const root=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());root.name='Cube';root.userData.scultaAnimationId='cube';const bytes=new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true})),a=captureAssembly(createProject({name:'Fixture',script:'cube 1'}),bytes),hash=await hashBytes(a.bytes),m=await createRevision({assetId:'fixture',name:'Fixture',kind:'assembly',blobs:[{hash,size:a.bytes.length,mime:'application/octet-stream',role:'assembly'}]}),store=createMemoryAssetLibrary();await store.saveRevision(m,new Map([[hash,a.bytes]]),{expectedHead:null});return{a,m,store,hash}}
test('linked source remains exact pinned revision across additive merge, GLB reopen and make unique',async()=>{
 const {a,m,store,hash}=await fixture(),bound=await bindLinkedAssembly(store,m,{instanceId:'linked1'}),links=listLinkedAssemblies(bound.bytes);
 assert.equal(links.length,1);assert.equal(links[0].revisionId,m.revisionId);assert.equal(links[0].assemblyHash,hash);
 const merged=mergeAssemblyBytes(a.bytes,bound.bytes,{instanceId:'linked1'});assert.equal(listLinkedAssemblies(merged.bytes).length,1);
 const data=inspectAssembly(merged.bytes),gl=await new GLTFLoader().parseAsync(data.scene.buffer.slice(data.scene.byteOffset,data.scene.byteOffset+data.scene.byteLength),'');let linked=0;gl.scene.traverse(o=>{if(o.userData.scultaLinkedAsset?.instanceId==='linked1')linked++});assert.equal(linked,1);
 const detached=makeLinkedUnique(merged.bytes,'linked1');assert.equal(listLinkedAssemblies(detached.bytes).length,0);assert.equal(inspectAssembly(detached.bytes).summary.triangles,data.summary.triangles);
 assert.deepEqual((await resolveLinkedSource(store,links[0])).bytes,a.bytes);
});
test('standalone refresh rejects scene changes, and explicit refresh can repin untouched snapshot',async()=>{
 const {m,store}=await fixture(),bound=await bindLinkedAssembly(store,m,{instanceId:'linked2'}),newer=await createRevision({...m,parentRevisionId:m.revisionId,name:'Newer'});await store.saveRevision(newer,new Map(),{expectedHead:m.revisionId});
 const changed=makeLinkedUnique(bound.bytes,'linked2');await assert.rejects(refreshStandaloneLink(store,changed.bytes,'linked2',newer.revisionId),/linked/i);
 const result=await refreshStandaloneLink(store,bound.bytes,'linked2',newer.revisionId);assert.equal(listLinkedAssemblies(result.bytes)[0].revisionId,newer.revisionId);
});
test('linked extras survive actual Three GLTF re-export and refuse dirty standalone refresh',async()=>{
 const {m,store}=await fixture(),linked=await bindLinkedAssembly(store,m,{instanceId:'link3'}),data=inspectAssembly(linked.bytes);
 const gltf=await new GLTFLoader().parseAsync(data.scene.buffer.slice(data.scene.byteOffset,data.scene.byteOffset+data.scene.byteLength),'');
 const group=gltf.scene.getObjectByName('Linked Fixture')??gltf.scene.children.find(o=>o.userData.scultaLinkedAsset);
 assert(group?.userData.scultaLinkedAsset);group.position.x=2;
 const raw=new Uint8Array(await new GLTFExporter().parseAsync(gltf.scene,{binary:true,onlyVisible:false}));
 const dirty=captureAssembly(data.project,raw);assert.equal(listLinkedAssemblies(dirty.bytes)[0].revisionId,m.revisionId);
 await assert.rejects(refreshStandaloneLink(store,dirty.bytes,'link3',m.revisionId),/untouched|local edits|serialization/i);
});
