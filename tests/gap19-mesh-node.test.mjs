import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as geometry from '../app/src/main/assets/js/gap19-mesh-node.mjs';
import {sealAddon,createAddonRegistry} from '../app/src/main/assets/js/gap19-sdk.mjs';
import * as hostModule from '../app/src/main/assets/js/gap19-host.mjs';
import {buildMeshTopology} from '../app/src/main/assets/js/mesh-edit-core.mjs';
const fixture=()=>({type:'mesh-group',title:'Double block',members:[
 {id:'box',op:'box',size:[2,4,2]},
 {id:'shift',op:'translate',input:'box',offset:[4,0,0]},
 {id:'join',op:'join',inputs:['box','shift']}
],output:'join',material:{color:'#697d87',roughness:.55}});
const manifest=(g=fixture())=>({schema:1,sdk:1,id:'example.meshgroup',version:'1.0.0',name:'Double block',permissions:{'nodes.geometry':'Insert reviewed generated geometry'},dependencies:{},operators:[{id:'make',label:'Create mesh',steps:[{op:'mesh-group-insert',node:'shape'}]}],nodes:[{id:'shape',label:'Double block',graph:g}]});
async function install(r,m=manifest()) {const p=await r.prepare(await sealAddon(m));r.install(p,{confirmDigest:p.sha256,grant:Object.keys(m.permissions)});}
function viewFixture(){
 const modelRoot=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());modelRoot.add(mesh);
 const view={modelRoot,selectedObject:mesh,componentMode:'object',editHistory:[],sculptUndoHistory:[],insertLibraryMesh(m){this.modelRoot.add(m);this.editHistory.push({kind:'insert',mesh:m});}};
 return {view,mesh};
}
test('typed mesh DAG joins real native geometry with correct counts, bounding box, UV and material',()=>{
 const report=geometry.previewMeshGroup(fixture());assert.deepEqual(report,{vertices:48,triangles:24,bounds:{min:[-1,-2,-1],max:[5,2,1]}});
 const mesh=geometry.buildMeshGroup(fixture());try{
 assert.equal(mesh.geometry.attributes.position.count,48);assert.equal(mesh.geometry.attributes.uv.count,48);
 assert.equal(mesh.geometry.attributes.normal.count,48);assert.equal(mesh.geometry.index.count,72);
 assert.equal(mesh.material.color.getHexString(),'697d87');
 assert.equal(buildMeshTopology(mesh.geometry.attributes.position.array,mesh.geometry.index.array).faces.length,24);
 }finally{mesh.geometry.dispose();mesh.material.dispose();}
});
test('unsupported op, cyclic, dead, missing edges, wrong field, excessive duplication and degenerate scales fail before allocation',()=>{
 const bad=[{...fixture(),members:[{id:'box',op:'run',code:'unsafe'}],output:'box'},
  {...fixture(),members:[{id:'box',op:'translate',input:'box',offset:[0,0,0]}],output:'box'},
  {...fixture(),output:'box'},
  {...fixture(),members:[...fixture().members.slice(0,2),{id:'join',op:'join',inputs:['box','unknown']}]},
  {...fixture(),members:[{id:'box',op:'box',size:[2,4,2],url:'https://invalid'}],output:'box'},
  {...fixture(),members:[{id:'box',op:'box',size:[2,4,2]},{id:'scale',op:'scale',input:'box',factor:[1,0,1]}],output:'scale'}];
 let members=[{id:'a',op:'sphere',radius:1,segments:64,rings:32}];
 for(let i=0;i<7;i++){const input=members.at(-1).id;members.push({id:'b'+i,op:'join',inputs:[input,input]});}
 bad.push({...fixture(),members,output:members.at(-1).id});
 for(const g of bad)assert.throws(()=>geometry.validateMeshGroup(g));
});
test('graph permission and exact referenced node guard; insertion preview is inert and stale scene/provenance is rejected',async()=>{
 const m=manifest(),r=createAddonRegistry();await install(r);assert.equal(r.meshNode(m.id,'shape').output,'join');
 await assert.rejects(sealAddon({...m,permissions:{'nodes.material':'Wrong'}}),/permission/i);
 await assert.rejects(sealAddon({...m,operators:[{id:'make',label:'Make',steps:[{op:'mesh-group-insert',node:'missing'}]}]}),/node|contribution/i);
 const {view}=viewFixture();const context=hostModule.snapshotAddonInsertion(view);
 const host={insertionSnapshot:()=>hostModule.snapshotAddonInsertion(view),insertionApply:(g,before)=>hostModule.applyAddonInsertion(view,g,before)};
 const p=r.preview(m.id,'make',context,host);assert.equal(view.modelRoot.children.length,1);assert.equal(p.meshGroup.report.triangles,24);
 view.selectedObject=null;assert.throws(()=>r.commit(p,host),/scene|selection|context/i);assert.equal(view.modelRoot.children.length,1);
 const good=r.preview(m.id,'make',host.insertionSnapshot(),host);r.commit(good,host);assert.equal(view.modelRoot.children.length,2);assert.equal(view.editHistory[0].kind,'insert');
 const next=r.preview(m.id,'make',host.insertionSnapshot(),host);r.revoke(m.id,'nodes.geometry');assert.throws(()=>r.commit(next,host),/stale|permission/i);
});
test('transform chain keeps bounds finite and supports deterministic sphere, cylinder and rotated nonuniform dimensions',()=>{
 const g={...fixture(),members:[
  {id:'sphere',op:'sphere',radius:1,segments:16,rings:8},{id:'scale',op:'scale',input:'sphere',factor:[1,2,1]},
  {id:'cylinder',op:'cylinder',radius:.5,height:2,segments:12},
  {id:'rotate',op:'rotate',input:'cylinder',degrees:[0,0,90]},
  {id:'move',op:'translate',input:'rotate',offset:[3,0,0]},
  {id:'join',op:'join',inputs:['scale','move']}],output:'join'};
 const a=geometry.previewMeshGroup(g),b=geometry.previewMeshGroup(g);assert.deepEqual(a,b);
 assert.ok(Math.abs(a.bounds.min[1]+2)<1e-6);assert.ok(Math.abs(a.bounds.max[0]-4)<1e-6);assert.ok(a.triangles>200);
});

test('excessive compounding scale cannot publish collapsed Float32 triangles or near-zero geometry',()=>{
 const g={...fixture(),members:[{id:'box',op:'box',size:[1,1,1]},{id:'move',op:'translate',input:'box',offset:[100,0,0]},{id:'first',op:'scale',input:'move',factor:[.01,.01,.01]},{id:'second',op:'scale',input:'first',factor:[.01,.01,.01]},{id:'third',op:'scale',input:'second',factor:[.01,.01,.01]},{id:'last',op:'translate',input:'third',offset:[100,0,0]}],output:'last'};
 assert.throws(()=>geometry.previewMeshGroup(g),/degenerate|collapse|triangle/i);
});
test('separate live revision changes invalidate a mesh insertion plan even at history cap',async()=>{
 const {view}=viewFixture(),r=createAddonRegistry(),m=manifest();await install(r,m);
 let revision=10;
 const host={insertionSnapshot:()=>hostModule.snapshotAddonInsertion(view,revision),insertionApply:(g,before)=>hostModule.applyAddonInsertion(view,g,before,revision)};
 const p=r.preview(m.id,'make',host.insertionSnapshot(),host);revision++;
 assert.throws(()=>r.commit(p,host),/scene|revision/i);
});
