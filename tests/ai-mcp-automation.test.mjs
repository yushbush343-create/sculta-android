import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {organization} from '../app/src/main/assets/js/outliner.mjs';
import {stamp} from '../app/src/main/assets/js/history.mjs';
import {planBatch,applyBatch,undoBatch,queryScene,tools} from '../app/src/main/assets/js/ai-mcp-automation.mjs';
const fixture=()=>{
 const root=new THREE.Group(),a=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial()),b=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());
 a.name='First';b.name='Second';b.position.set(3,4,5);root.add(a,b);
 const v={modelRoot:root,selectedObject:b,componentMode:'object',sceneItems:[a,b].map(o=>({id:o.uuid,name:o.name,type:'Mesh'})),editHistory:[],editRedoHistory:[],modifierStacks:new Map(),riggedMeshes:new Map(),animationTracks:new Map(),hasEdits:false,
 trimEditHistory(){stamp(this.editHistory.at(-1));this.editRedoHistory=[];},onEditChange(){},describeEditState(){return{};}};
 const host={view:()=>v,busy:()=>false,checkpoint:()=>{host.checkpoints++},checkpoints:0};
 return {host,v,a,b};
};
const spec=(a,b)=>JSON.stringify([{id:a.uuid,operation:'move',x:1,y:2,z:3},{id:b.uuid,operation:'scale',x:2,y:3,z:4},{id:a.uuid,operation:'rotate',x:0,y:90,z:0}]);
test('plan is read-only, apply atomically edits two real meshes with one undo/redo item and unchanged selection', async()=>{
 const {host,v,a,b}=fixture(),steps=spec(a,b),before=a.quaternion.toArray();
 const plan=await planBatch(host,steps);assert.equal(plan.changes.length,2);assert.equal(plan.steps,3);assert.equal(plan.token.length,64);
 assert.deepEqual(a.position.toArray(),[0,0,0]);assert.deepEqual(b.scale.toArray(),[1,1,1]);assert.equal(v.editHistory.length,0);
 let review=0;await applyBatch(host,steps,plan.token,()=>review++);assert.equal(review,1);assert.equal(host.checkpoints,1);
 assert.deepEqual(a.position.toArray(),[1,2,3]);assert.deepEqual(b.scale.toArray(),[2,3,4]);assert.equal(v.selectedObject,b);assert.equal(v.editHistory.length,1);
 const changed=a.quaternion.toArray();assert.notDeepEqual(before,changed);
 undoBatch(v,v.editHistory.at(-1),v.editHistory,v.editRedoHistory);assert.deepEqual(a.position.toArray(),[0,0,0]);assert.deepEqual(b.scale.toArray(),[1,1,1]);assert.deepEqual(a.quaternion.toArray(),before);assert.equal(v.selectedObject,b);
 undoBatch(v,v.editRedoHistory.at(-1),v.editRedoHistory,v.editHistory);assert.deepEqual(a.position.toArray(),[1,2,3]);assert.deepEqual(a.quaternion.toArray(),changed);assert.deepEqual(b.scale.toArray(),[2,3,4]);
});
test('rejects stale preview, locked and invalid nested arguments, busy editor and revoked approval without mutation',async()=>{
 const {host,v,a,b}=fixture(),steps=spec(a,b),plan=await planBatch(host,steps);
 a.position.x=9;await assert.rejects(applyBatch(host,steps,plan.token,()=>{}),e=>e.code==='AI_STALE');a.position.x=0;
 organization.set(b,{locked:true});await assert.rejects(planBatch(host,steps),e=>e.code==='AI_BLOCKED');organization.delete(b);
 for(const bad of [JSON.stringify([{id:a.uuid,operation:'scale',x:0,y:1,z:1}]),JSON.stringify([{id:a.uuid,operation:'move',x:1,y:1,z:1,approved:true}]),JSON.stringify([{id:'nonexistent',operation:'move',x:1,y:1,z:1}]),'[null]','[]'])await assert.rejects(planBatch(host,bad));
 host.busy=()=>true;await assert.rejects(applyBatch(host,steps,plan.token,()=>{}),e=>e.code==='AI_BLOCKED');host.busy=()=>false;
 await assert.rejects(applyBatch(host,steps,plan.token,()=>{throw Error('Access changed.')}),/Access changed/);
 assert.equal(v.editHistory.length,0);assert.deepEqual(a.position.toArray(),[0,0,0]);assert.deepEqual(b.scale.toArray(),[1,1,1]);
});
test('transaction rollback restores all prior matrices after a mid-commit exception',async()=>{
 const {host,v,a,b}=fixture(),steps=spec(a,b),plan=await planBatch(host,steps);
 const copy=b.scale.copy;let failed=false;b.scale.copy=function(s){if(!failed){failed=true;throw Error('Injected transform failure');}return copy.call(this,s);};
 await assert.rejects(applyBatch(host,steps,plan.token,()=>{}),/Injected transform failure/);
 assert.deepEqual(a.position.toArray(),[0,0,0]);assert.deepEqual(a.quaternion.toArray(),[0,0,0,1]);assert.deepEqual(b.scale.toArray(),[1,1,1]);assert.equal(v.editHistory.length,0);assert.equal(v.hasEdits,false);
});
test('query gives bounded scene UUIDs, exact counts, lock and visibility, not arbitrary userData',()=>{
 const {host,v,a,b}=fixture();organization.set(b,{locked:true});a.userData={secret:'not returned',componentOverlay:false};
 const q=queryScene(host,{limit:1});assert.equal(q.total,2);assert.equal(q.next,1);assert.equal(q.items[0].vertices,24);assert.equal(q.items[0].triangles,12);assert.equal(q.selected,b.uuid);assert.equal(JSON.stringify(q).includes('secret'),false);
 const second=queryScene(host,{query:'Second'});assert.equal(second.items[0].locked,true);assert.equal(second.items[0].id,b.uuid);
});
test('reject dynamic scenes and child hierarchies rather than pretending safe atomicity',async()=>{
 const {host,v,a,b}=fixture(),steps=spec(a,b);v.modifierStacks.set('other',[{live:true}]);await assert.rejects(planBatch(host,steps),/live modifier/i);v.modifierStacks.clear();
 a.add(new THREE.Group());await assert.rejects(planBatch(host,steps),/standalone/i);
});
test('tool descriptors mark plans reads and apply review-required',()=>{
 assert.equal(tools.find(t=>t.name==='ai_batch_plan').read,true);assert.equal(tools.find(t=>t.name==='ai_batch_apply').read,false);
});
test('sequential Euler deltas exactly use editor rotation order rather than quaternion re-decomposition',async()=>{
 const {host,a}=fixture();a.rotation.set(0,Math.PI*.75,0,'ZYX');
 const expected=a.rotation.clone();expected.x+=Math.PI/4;expected.z+=Math.PI/6;
 const steps=JSON.stringify([{id:a.uuid,operation:'rotate',x:45,y:0,z:0},{id:a.uuid,operation:'rotate',x:0,y:0,z:30}]);
 const plan=await planBatch(host,steps);await applyBatch(host,steps,plan.token,()=>{});assert.deepEqual(a.rotation.toArray(),expected.toArray());
});
test('asset query uses real host store, caps metadata and never returns private blob payload',async()=>{
 const {createAssetHost}=await import('../app/src/main/assets/js/asset-library-host.mjs');const {createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs');const {createRevision,createAssetId,hashBytes}=await import('../app/src/main/assets/js/asset-library-contract.mjs');
 const library=createMemoryAssetLibrary(),bytes=new Uint8Array([1,2,3]),hash=await hashBytes(bytes),assetId=createAssetId(),manifest=await createRevision({version:1,assetId,name:'Brick',kind:'assembly',createdAt:'2025-01-01T00:00:00Z',blobs:[{hash,size:bytes.length,mime:'application/octet-stream',role:'assembly'}],dependencies:[],license:'CC0-1.0'});
 await library.saveRevision(manifest,new Map([[hash,bytes]]),{expectedHead:null});const asset=createAssetHost({openStore:async()=>library});const result=await tools.find(t=>t.name==='ai_asset_query').run({context:{aiAssetHost:()=>asset}},{query:'Brick'});
 assert.equal(result.total,1);assert.equal(result.items[0].assetId,assetId);assert(!Object.hasOwn(result.items[0],'blobs'));
});

test('explicit mesh material read covers all slots without changing selection or leaking raw textures',async()=>{
 const {host,v,a,b}=fixture();const first=new THREE.MeshStandardMaterial({color:'#224488',metalness:.3,roughness:.6}),second=new THREE.MeshStandardMaterial({color:'#107020',roughness:.2});first.map=new THREE.DataTexture(new Uint8Array([9,8,7,255]),1,1);first.map.name='Test map';a.material=[first,second];
 const result=await tools.find(t=>t.name==='ai_object_inspect').run(host,{id:a.uuid});assert.equal(result.id,a.uuid);assert.equal(result.materials.length,2);assert.equal(result.materials[0].metalness,.3);assert.equal(result.materials[0].maps[0].slot,'map');assert.equal(result.materials[0].maps[0].width,1);assert(!JSON.stringify(result).includes('[9,8,7,255]'));assert.equal(v.selectedObject,b);assert.equal(result.rigged,false);
});

test('metadata batch uses live Gap16 hierarchy history and rejects duplicate/locked/stale edits',async()=>{
 const {host,v,a,b}=fixture(),run=(n,args,g)=>tools.find(t=>t.name===n).run(host,args,g);
 v.onSceneChange=()=>{};v.setSelection=o=>{v.selectedObject=o;};
 const raw=JSON.stringify([{id:a.uuid,changes:{name:'A revised',collection:'Props',tags:['stone']}},{id:b.uuid,changes:{name:'B revised',visible:false}}]);
 const plan=await run('ai_metadata_plan',{updates:raw});assert.equal(plan.changes.length,2);assert.equal(a.name,'First');let grants=0;await run('ai_metadata_apply',{updates:raw,token:plan.token},()=>grants++);assert.equal(grants,1);assert.equal(a.name,'A revised');assert.equal(b.visible,false);assert.equal(v.editHistory.length,1);
 const {undoManagedSceneEdit}=await import('../app/src/main/assets/js/gap16-panel.mjs');undoManagedSceneEdit(v,v.editHistory.at(-1),v.editHistory,v.editRedoHistory);assert.equal(a.name,'First');assert.equal(b.visible,true);
 await assert.rejects(run('ai_metadata_plan',{updates:'[{"id":"missing","changes":{"name":"Bad"}}]'}));await assert.rejects(run('ai_metadata_plan',{updates:JSON.stringify([{id:a.uuid,changes:{name:'A'}},{id:a.uuid,changes:{name:'B'}}])}));
 const p2=await run('ai_metadata_plan',{updates:raw});organization.set(a,{locked:true});await assert.rejects(run('ai_metadata_apply',{updates:raw,token:p2.token},()=>{}));assert.equal(a.name,'First');
});

test('asset revisions and dependency reports use local real manifest and bounded metadata',async()=>{
 const {createAssetHost}=await import('../app/src/main/assets/js/asset-library-host.mjs');const {createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs');const {createRevision,createAssetId,hashBytes}=await import('../app/src/main/assets/js/asset-library-contract.mjs');
 const library=createMemoryAssetLibrary(),bytes=new Uint8Array([1,2,3]),hash=await hashBytes(bytes),assetId=createAssetId(),manifest=await createRevision({version:1,assetId,name:'Brick',kind:'assembly',createdAt:'2025-01-01T00:00:00Z',blobs:[{hash,size:bytes.length,mime:'application/octet-stream',role:'assembly'}],dependencies:[],license:'CC0-1.0',provenance:{private:'do not leak'}});
 await library.saveRevision(manifest,new Map([[hash,bytes]]),{expectedHead:null});const asset=createAssetHost({openStore:async()=>library}),host={context:{aiAssetHost:()=>asset}},run=(n,args)=>tools.find(t=>t.name===n).run(host,args);
 const rev=await run('ai_asset_history',{assetId,limit:1});assert.equal(rev.total,1);assert.equal(rev.items[0].revisionId,manifest.revisionId);assert(!JSON.stringify(rev).includes('private'));
 const deps=await run('ai_asset_dependencies',{assetId,revisionId:manifest.revisionId});assert.equal(deps.total,1);assert.equal(deps.missingTotal,0);assert.equal(deps.items[0].assetId,assetId);assert(!JSON.stringify(deps).includes('private'));
 const usage=await run('ai_asset_usage',{});assert.equal(usage.assetCount,1);assert.equal(usage.blobCount,1);await assert.rejects(run('ai_asset_history',{assetId:'__proto__'}));
});
test('metadata can explicitly show a hidden object, preserving lock and transform policies',async()=>{
 const {host,v,a}=fixture();a.visible=false;v.onSceneChange=()=>{};v.setSelection=o=>{v.selectedObject=o;};
 const run=(n,args,g)=>tools.find(t=>t.name===n).run(host,args,g),updates=JSON.stringify([{id:a.uuid,changes:{visible:true}}]);
 const p=await run('ai_metadata_plan',{updates});await run('ai_metadata_apply',{updates,token:p.token},()=>{});assert.equal(a.visible,true);
 organization.set(v.modelRoot,{locked:true});assert.equal(queryScene(host,{query:'First'}).items[0].locked,true);await assert.rejects(run('ai_metadata_plan',{updates}));
});
test('exact local asset revision inspection reports hashes and structure without blob contents or unrelated revisions',async()=>{
 const {createAssetHost}=await import('../app/src/main/assets/js/asset-library-host.mjs');const {createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs');const {createRevision,createAssetId,hashBytes}=await import('../app/src/main/assets/js/asset-library-contract.mjs');
 const library=createMemoryAssetLibrary(),bytes=new Uint8Array([12,34,56]),hash=await hashBytes(bytes),assetId=createAssetId(),manifest=await createRevision({version:1,assetId,name:'Fixture',kind:'assembly',createdAt:'2025-01-01T00:00:00Z',blobs:[{hash,size:bytes.length,mime:'application/octet-stream',role:'assembly'}],dependencies:[],license:'CC0-1.0',provenance:{secret:'private'}});
 await library.saveRevision(manifest,new Map([[hash,bytes]]),{expectedHead:null});const asset=createAssetHost({openStore:async()=>library}),host={context:{aiAssetHost:()=>asset}},run=(n,args)=>tools.find(t=>t.name===n).run(host,args);
 const result=await run('ai_asset_revision',{assetId,revisionId:manifest.revisionId});assert.equal(result.revisionId,manifest.revisionId);assert.equal(result.blobDescriptors[0].hash,hash);assert.equal(result.blobDescriptors[0].size,3);assert(!JSON.stringify(result).includes('private'));assert(!JSON.stringify(result).includes('[12,34,56]'));
 await assert.rejects(run('ai_asset_revision',{assetId:createAssetId(),revisionId:manifest.revisionId}));assert.equal((await run('ai_asset_reverse_dependencies',{assetId,revisionId:manifest.revisionId})).total,0);
});

test('procedural bake inserts actual single-part graph geometry only after grant, never changes original scene on rejected budget or stale input',async()=>{
 const {host,v}=fixture();let checkpoints=0;host.insertMesh=(mesh)=>{v.modelRoot.add(mesh);checkpoints++;return mesh.uuid;};
 const graph={version:1,seed:7,nodes:[{id:'b',type:'box',x:0,y:0,params:{width:2,height:4,depth:6}}],edges:[],output:['b','geometry']};host.context={aiProcedural:()=>({getGraph:()=>graph,busy:false})};
 const run=(n,args,g)=>tools.find(t=>t.name===n).run(host,args,g),preview=await run('ai_procedural_bake_plan',{});assert.equal(preview.triangles,12);assert.equal(checkpoints,0);
 await assert.rejects(run('ai_procedural_bake_apply',{token:preview.token},()=>{throw Error('Denied');}),/Denied/);assert.equal(checkpoints,0);
 const result=await run('ai_procedural_bake_apply',{token:preview.token},()=>{});assert.equal(result.triangles,12);assert.equal(v.modelRoot.getObjectByProperty('uuid',result.id).geometry.index.count,36);assert.equal(checkpoints,1);
 graph.nodes[0].params.width=3;await assert.rejects(run('ai_procedural_bake_apply',{token:preview.token},()=>{}),/expired/i);assert.equal(checkpoints,1);
});
test('production render summary reads authored render queue, excludes arbitrary metadata and leaves settings unchanged',async()=>{
 const queue=[{id:1,mode:'still',status:'queued',settings:{backend:'cpu',width:320,height:240,samples:8,bounces:4,seed:1}}],settings={backend:'cpu',width:320,height:240,samples:8,bounces:4,seed:1,queue,private:'never returned'};
 const host={view:()=>({}),context:{aiMediaHost:()=>({getSettings:()=>settings})}};const run=tools.find(t=>t.name==='ai_render_summary');const snap=await run.run(host,{});assert.equal(snap.settings.width,320);assert.equal(snap.queue[0].id,1);assert.equal(snap.queue[0].settings.samples,8);assert.equal(snap.capabilities.compute,false);assert(!JSON.stringify(snap).includes('never returned'));assert.deepEqual(settings.queue,queue);
});
test('animation seek is reviewed and updates actual editor playhead only when idle',async()=>{
 const {host,v}=fixture();v.animationCurrentTime=0;v.seekAnimation=t=>{v.animationCurrentTime=Math.min(t,30);return v.animationCurrentTime;};v.describeAnimation=()=>({currentTime:v.animationCurrentTime,duration:3});
 const run=tools.find(t=>t.name==='ai_animation_seek').run;await assert.rejects(async()=>run(host,{time:3},()=>{throw Error('Declined');}),/Declined/);assert.equal(v.animationCurrentTime,0);
 let granted=0;const result=await run(host,{time:2},()=>granted++);assert.equal(result.currentTime,2);assert.equal(granted,1);v.animationPlaying=true;await assert.rejects(async()=>run(host,{time:1},()=>{}),/pause/i);assert.equal(v.animationCurrentTime,2);
});
test('production still request rejects nonfinite, malformed and oversized parameters before renderer allocation',async()=>{
 const {host}=fixture();const run=tools.find(t=>t.name==='ai_render_still').run;
 for(const req of [{width:513,height:64},{width:64,height:64,samples:0},{width:64,height:64,backend:'invalid'},{width:64,height:64,samples:NaN}])await assert.rejects(run(host,req,()=>{}));
});
test('explicit component tools select bounded IDs on real mesh and reject changed geometry',async()=>{
 const {host,v,b}=fixture();v.componentSelections={vertex:new Set(),edge:new Set(),face:new Set()};
 v.setComponentMode=m=>{v.componentMode=m;for(const s of Object.values(v.componentSelections))s.clear();};
 v.refreshComponentOverlay=()=>{};v.updateSelectionMetadata=()=>{};
 v.applyModelTool=(op,o)=>{assert.equal(op,'refine');assert.deepEqual([...v.componentSelections.face],[0]);return o.preview?14:14;};
 const run=(name,args,g=()=>{})=>tools.find(t=>t.name===name).run(host,args,g);
 const q=await run('ai_component_query',{id:b.uuid,mode:'face',limit:2});
 assert.equal(q.total,12);assert.equal(q.items.length,2);
 await assert.rejects(run('ai_component_select',{id:b.uuid,mode:'vertex',ids:'[0]',token:q.token}),e=>e.code==='AI_STALE');
 await run('ai_component_select',{id:b.uuid,mode:'face',ids:'[0]',token:q.token});
 assert.deepEqual([...v.componentSelections.face],[0]);
 const plan=await run('ai_model_plan',{id:b.uuid,operation:'refine',minEdge:.1});
 assert.equal(plan.afterTriangles,14);
 b.geometry.attributes.position.array[0]+=.5;
 await assert.rejects(run('ai_model_apply',{id:b.uuid,operation:'refine',minEdge:.1,token:plan.token}),e=>e.code==='AI_STALE');
});
test('layer edits use explicit target and reviewed digest, reject concurrent changes',async()=>{
 const {host,v,b}=fixture();v.sculptMode=true;
 let action=null;v.editLayer=(a,value)=>{action=[a,value];};
 const run=(name,args,g=()=>{})=>tools.find(t=>t.name===name).run(host,args,g);
 const q=await run('ai_layer_query',{id:b.uuid});assert.equal(q.items.length,0);
 await assert.rejects(run('ai_layer_apply',{id:b.uuid,action:'add',token:q.token},()=>{throw Error('Denied')}),/Denied/);
 assert.equal(action,null);
 await run('ai_layer_apply',{id:b.uuid,action:'add',token:q.token});assert.deepEqual(action,['add',undefined]);
 b.geometry.attributes.position.array[0]+=.4;
 await assert.rejects(run('ai_layer_apply',{id:b.uuid,action:'add',token:q.token}),e=>e.code==='AI_STALE');
});
test('local asset metadata writes are pinned to expected head and recheck grant in host',async()=>{
 const {host}=fixture(),id='00000000-0000-4000-8000-000000000001',revisionId='a'.repeat(64);
 let saved=false;host.context={aiAssetHost:()=>({updateMetadata:async(item,changes,opts)=>{assert.equal(item.assetId,id);assert.equal(opts.expectedHead,revisionId);opts.granted();saved=true;return {assetId:id,headRevisionId:revisionId,name:'Asset',favorite:changes.favorite};}})};
 const run=tools.find(t=>t.name==='ai_asset_favorite').run;
 await assert.rejects(run(host,{assetId:id,revisionId,favorite:true},()=>{throw Error('revoked')}),/revoked/);assert.equal(saved,false);
 const result=await run(host,{assetId:id,revisionId,favorite:true},()=>{});assert.equal(result.favorite,true);assert.equal(saved,true);
});
test('reviewed explicit material plan excludes multi-slot material and rejects stale changes',async()=>{
 const {host,v,b}=fixture();b.material=new THREE.MeshStandardMaterial({color:0x112233});
 v.describeMaterial=()=>({color:'#'+b.material.color.getHexString(),metalness:b.material.metalness,roughness:b.material.roughness,opacity:1,transparent:false,emissive:'#000000',emissiveIntensity:0});
 v.updateMaterial=change=>{b.material.color.set(change.color);return v.describeMaterial();};
 const run=(name,args,g=()=>{})=>tools.find(t=>t.name===name).run(host,args,g);
 const a={id:b.uuid,color:'#ff0000'},p=await run('ai_material_plan',a);
 assert.equal(p.after.color,'#ff0000');assert.equal(v.describeMaterial().color,'#112233');
 b.material.roughness=.4;await assert.rejects(run('ai_material_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
 const q=await run('ai_material_plan',a);await run('ai_material_apply',{...a,token:q.token});assert.equal(v.describeMaterial().color,'#ff0000');
 b.material=[b.material,b.material.clone()];await assert.rejects(run('ai_material_plan',a),e=>e.code==='AI_BLOCKED');
});
test('native object track key add/delete preserves unrelated keys and rejects stale preview',async()=>{
 const {host,v,b}=fixture();b.material=new THREE.MeshStandardMaterial();v.animationCurrentTime=0;v.onAnimationChange=()=>{};v.describeAnimation=()=>({});
 const run=(name,args,g=()=>{})=>tools.find(t=>t.name===name).run(host,args,g);
 const a={id:b.uuid,action:'add',time:0},p=await run('ai_keyframe_plan',a);
 assert.equal(p.afterKeys,1);assert.equal(v.animationTracks.size,0);
 await run('ai_keyframe_apply',{...a,token:p.token});assert.equal(v.animationTracks.size,1);
 const next={id:b.uuid,action:'add',time:1},q=await run('ai_keyframe_plan',next);
 await run('ai_keyframe_apply',{...next,token:q.token});
 assert.equal(v.animationTracks.get(b.userData.scultaAnimationId).keyframes.length,2);
 const del={id:b.uuid,action:'delete',time:0},r=await run('ai_keyframe_plan',del);assert.equal(r.afterKeys,1);
 await run('ai_keyframe_apply',{...del,token:r.token});
 assert.deepEqual(v.animationTracks.get(b.userData.scultaAnimationId).keyframes.map(k=>k.time),[1]);
 await assert.rejects(run('ai_keyframe_apply',{...next,token:q.token}));
});
test('reviewed multi-dab stroke rejects stale geometry and invalid input before native stroke; settings restored',async()=>{
 const {host,v,b}=fixture();v.sculptMode=true;v.sculptSettings={brush:'draw',mode:'sculpt',radius:1,strength:.5};
 v.camera=new THREE.PerspectiveCamera();v.camera.updateMatrixWorld();
 v.canvas={getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})};
 v.sculptUndoHistory=[];const original=v.sculptSettings;let dabs=0;
 v.sculptHitFromEvent=()=>({mesh:b,localPoint:new THREE.Vector3(),hit:{faceIndex:0}});
 v.updateSculptSettings=s=>{v.sculptSettings=s;};v.beginSculptPointer=()=>{v.sculptStroke={meshId:b.uuid};dabs++};
 v.applySculptPointer=()=>{dabs++};v.finishSculptPointer=()=>{v.sculptStroke=null;v.sculptUndoHistory.push({});return true;};
 v.cancelActiveSculptStroke=()=>{v.sculptStroke=null;};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g);
 const a={id:b.uuid,points:'[[0.4,0.5,0.8],[0.5,0.5,1]]',brush:'draw',radius:1,strength:.5};
 const p=await run('ai_stroke_plan',a);assert.equal(p.hits,2);assert.equal(dabs,0);
 await assert.rejects(run('ai_stroke_apply',{...a,token:p.token},()=>{throw Error('revoked')}),/revoked/);assert.equal(dabs,0);
 b.position.x+=1;await assert.rejects(run('ai_stroke_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
 const q=await run('ai_stroke_plan',a);await run('ai_stroke_apply',{...a,token:q.token});assert.equal(dabs,2);assert.equal(v.sculptSettings,original);
 await assert.rejects(run('ai_stroke_plan',{...a,points:'[[2,0,1]]'}),e=>e.code==='AI_INVALID');
});
test('reviewed rig key edits preserve other bones, reject stale transform and native history restores',async()=>{
 const {host,v,b}=fixture();v.animationCurrentTime=0;v.onAnimationChange=()=>{};v.describeAnimation=()=>{};
 const bone=new THREE.Bone(),other=new THREE.Bone();bone.name='Bone';other.name='Other';bone.add(other);b.add(bone);b.isSkinnedMesh=true;
 const state={rig:{bones:[{id:'bone',name:'Bone',parentId:null},{id:'other',name:'Other',parentId:'bone'}]},bones:new Map([['bone',bone],['other',other]]),tracks:new Map(),activeBoneId:'other'};
 v.riggedMeshes.set(b,state);v.updateRigPose=()=>{};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g);
 const a={id:b.uuid,bone:'bone',action:'add',time:0};const p=await run('ai_rig_key_plan',a);
 assert.equal(p.afterKeys,1);assert.equal(state.tracks.size,0);
 await run('ai_rig_key_apply',{...a,token:p.token});assert.equal(state.tracks.size,1);assert.equal(state.activeBoneId,'other');
 const del={...a,action:'delete'},q=await run('ai_rig_key_plan',del);
 bone.position.x=1;await assert.rejects(run('ai_rig_key_apply',{...del,token:q.token}),e=>e.code==='AI_STALE');bone.position.x=0;
 await run('ai_rig_key_apply',{...del,token:q.token});assert.equal(state.tracks.size,0);
 const {swapReviewedRigHistory}=await import('../app/src/main/assets/js/ai-mcp-automation.mjs');
 const inverse=swapReviewedRigHistory(v,v.editHistory.at(-1));assert.equal(state.tracks.size,1);
 swapReviewedRigHistory(v,inverse);assert.equal(state.tracks.size,0);assert.equal(state.activeBoneId,'other');
});
test('reviewed native rig pose clamps limit and preserves active bone through history',async()=>{
 const {host,v,b}=fixture();v.animationCurrentTime=0;v.onAnimationChange=()=>{};v.describeAnimation=()=>{};
 const bone=new THREE.Bone(),other=new THREE.Bone();bone.userData.limit=45;bone.add(other);b.add(bone);b.isSkinnedMesh=true;
 const state={rig:{bones:[{id:'bone',parentId:null},{id:'other',parentId:'bone'}]},bones:new Map([['bone',bone],['other',other]]),tracks:new Map(),activeBoneId:'other'};
 v.riggedMeshes.set(b,state);v.updateRigPose=()=>{};v.setActiveRigBoneRotation=degrees=>state.bones.get(state.activeBoneId).quaternion.setFromEuler(new THREE.Euler(...degrees.map(x=>Math.PI/180*Math.max(-45,Math.min(45,x)))));
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g);
 const a={id:b.uuid,bone:'bone',x:90,y:0,z:0},p=await run('ai_rig_pose_plan',a);assert.equal(p.appliedDegrees[0],45);
 await run('ai_rig_pose_apply',{...a,token:p.token});assert.equal(state.activeBoneId,'other');assert.ok(Math.abs(bone.rotation.x-Math.PI/4)<1e-6);
 const {swapReviewedRigHistory}=await import('../app/src/main/assets/js/ai-mcp-automation.mjs');const inverse=swapReviewedRigHistory(v,v.editHistory.at(-1));assert.ok(Math.abs(bone.rotation.x)<1e-6);swapReviewedRigHistory(v,inverse);assert.ok(Math.abs(bone.rotation.x-Math.PI/4)<1e-6);
});
test('reviewed rigid-body steps preview actual solver and apply native host undo with stale rejection',async()=>{
 const {host,v}=fixture();
 const {createGap7PhysicsHost}=await import('../app/src/main/assets/js/gap7-physics-host.mjs');
 const phys=createGap7PhysicsHost(()=>v);
 host.context={aiPhysicsHost:()=>phys};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g);
 const start=phys.getScene(),p=await run('ai_physics_step_plan',{steps:12});
 assert.ok(p.dynamicBodies[0].position[1]<start.bodies[1].position[1]);assert.deepEqual(phys.getScene(),start);
 const args={steps:12,token:p.token};await assert.rejects(run('ai_physics_step_apply',args,()=>{throw Error('revoked')}),/revoked/);assert.deepEqual(phys.getScene(),start);
 await run('ai_physics_step_apply',args);assert.ok(phys.getScene().bodies[1].position[1]<start.bodies[1].position[1]);
 await assert.rejects(run('ai_physics_step_apply',args),e=>e.code==='AI_STALE');
 assert.equal(phys.undo().ok,true);assert.deepEqual(phys.getScene(),start);
});
test('reviewed VFX emitter edits use native editor transaction, stale token rejected',async()=>{
 const {host}=fixture(),{getPreset}=await import('../app/src/main/assets/js/vfx-presets.mjs'),{VFX_PRESETS}=await import('../app/src/main/assets/js/vfx-presets.mjs');
 let asset=getPreset(VFX_PRESETS[0].id);let commits=0;
 host.context={aiVfxEditor:()=>({getAsset:()=>asset,commit:next=>{asset=next;commits++;return true;}})};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g);
 const id=asset.emitters[0].id,a={id,rate:17,enabled:false};
 const p=await run('ai_vfx_emitter_plan',a);
 assert.equal(p.after.spawn.rate,17);assert.equal(commits,0);
 await assert.rejects(run('ai_vfx_emitter_apply',{...a,token:p.token},()=>{throw Error('revoked')}),/revoked/);
 await run('ai_vfx_emitter_apply',{...a,token:p.token});assert.equal(commits,1);assert.equal(asset.emitters[0].enabled,false);
 await assert.rejects(run('ai_vfx_emitter_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
});
test('reviewed VFX timeline changes use native normalized key tracks and preserve other fields',async()=>{
 const {host}=fixture(),{getPreset,VFX_PRESETS}=await import('../app/src/main/assets/js/vfx-presets.mjs');
 let asset=getPreset(VFX_PRESETS[0].id);host.context={aiVfxEditor:()=>({getAsset:()=>asset,commit:next=>{asset=next;return true;}})};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g),a={id:asset.emitters[0].id,path:'spawn.rate',action:'add',time:0,value:'7'};
 const p=await run('ai_vfx_key_plan',a);assert.equal(p.afterKeys,1);
 await run('ai_vfx_key_apply',{...a,token:p.token});assert.equal(asset.timeline.tracks.find(t=>t.emitter===a.id&&t.path===a.path).keys[0].value,7);
 await assert.rejects(run('ai_vfx_key_plan',{...a,path:'__proto__.x'}),e=>e.code==='AI_INVALID');
 const b={...a,time:0.25,value:'11'},q=await run('ai_vfx_key_plan',b);assert.equal(q.afterKeys,2);
 await run('ai_vfx_key_apply',{...b,token:q.token});await assert.rejects(run('ai_vfx_key_apply',{...b,token:q.token}),e=>e.code==='AI_STALE');
 const del={id:a.id,path:a.path,action:'delete',time:0};const r=await run('ai_vfx_key_plan',del);await run('ai_vfx_key_apply',{...del,token:r.token});assert.equal(r.afterKeys,1);
});
test('reviewed skin weight brush previews cloned geometry and native keyed mesh undo',async()=>{
 const {host,v,b}=fixture();v.animationCurrentTime=0;v.describeAnimation=()=>{};
 const bone=new THREE.Bone(),other=new THREE.Bone();bone.userData.scultaBoneId='bone';other.userData.scultaBoneId='other';b.add(bone);b.add(other);b.isSkinnedMesh=true;b.computeBoundingSphere=()=>{};b.computeBoundingBox=()=>{};
 const n=b.geometry.attributes.position.count,idx=new Uint16Array(n*4),weights=new Float32Array(n*4);
 for(let k=0;k<n;k++)weights[k*4]=1;
 b.geometry.setAttribute('skinIndex',new THREE.BufferAttribute(idx,4));b.geometry.setAttribute('skinWeight',new THREE.BufferAttribute(weights,4));
 v.riggedMeshes.set(b,{rig:{rootId:'bone'},bones:new Map([['bone',bone],['other',other]]),skeleton:{bones:[bone,other]},tracks:new Map()});
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g),a={id:b.uuid,bone:'other',x:0,y:0,z:0,radius:2,strength:1,mode:'add'};
 const p=await run('ai_weight_brush_plan',a);assert.ok(p.changedVertices>0);assert.equal(weights[0],1);
 await run('ai_weight_brush_apply',{...a,token:p.token});assert.notDeepEqual(Array.from(weights),Array.from({length:n*4},(_,i)=>i%4===0?1:0));
 const {swapReviewedWeightHistory}=await import('../app/src/main/assets/js/ai-mcp-automation.mjs');const inverse=swapReviewedWeightHistory(v,v.editHistory.at(-1));assert.equal(weights[0],1);
 swapReviewedWeightHistory(v,inverse);assert.ok(v.editHistory.length===1);
});
test('reviewed existing SFX cue configuration never generates or plays audio',async()=>{
 const {host}=fixture(),{getPreset,VFX_PRESETS}=await import('../app/src/main/assets/js/vfx-presets.mjs');
 let asset={...getPreset(VFX_PRESETS[0].id),sfx:[{id:'cue',sound:'wind',time:0,gain:.5,pitch:1,enabled:true}]};host.context={aiVfxEditor:()=>({getAsset:()=>asset,commit:next=>{asset=next;return true;}})};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g),a={id:'cue',gain:.25,pitch:1.2,enabled:false};
 const p=await run('ai_sfx_cue_plan',a);assert.equal(p.after.gain,.25);assert.equal(p.after.sound,'wind');
 await run('ai_sfx_cue_apply',{...a,token:p.token});assert.equal(asset.sfx[0].enabled,false);
 await assert.rejects(run('ai_sfx_cue_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
});
test('reviewed native UV atlas preview is read-only and rejects stale source',async()=>{
 const {host,v,b}=fixture();b.material=new THREE.MeshStandardMaterial();let calls=0;host.context={unwrap:()=>{calls++;return {parts:1};}};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g),a={id:b.uuid,size:256};
 const p=await run('ai_uv_atlas_plan',a);assert.ok(p.islands>=1);assert.equal(calls,0);
 await assert.rejects(run('ai_uv_atlas_apply',{...a,token:p.token},()=>{throw Error('revoked')}),/revoked/);
 b.position.x+=1;await assert.rejects(run('ai_uv_atlas_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');b.position.x-=1;
 await run('ai_uv_atlas_apply',{...a,token:p.token});assert.equal(calls,1);
});
test('reviewed production render queue changes preserve settings, graph and other jobs',async()=>{
 const {host}=fixture();let saved={queue:[]};
 host.context={aiRenderPanel:()=>({getSettings:()=>saved,applyQueue:next=>{saved={...saved,queue:next};}})};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g);
 const a={action:'add',mode:'still',width:128,height:96,samples:4},p=await run('ai_render_queue_plan',a);
 assert.equal(p.after.length,1);assert.equal(saved.queue.length,0);assert.equal(p.after[0].settings.width,128);
 await run('ai_render_queue_apply',{...a,token:p.token});assert.equal(saved.queue.length,1);
 await assert.rejects(run('ai_render_queue_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
 const b={action:'remove',jobId:saved.queue[0].id},q=await run('ai_render_queue_plan',b);
 await run('ai_render_queue_apply',{...b,token:q.token});assert.equal(saved.queue.length,0);
});
test('portable asset MCP export and import preserve exact package data without arbitrary files',async()=>{
 const {host}=fixture(),{createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs'),{createRevision,hashBytes}=await import('../app/src/main/assets/js/asset-library-contract.mjs'),{createAssetHost}=await import('../app/src/main/assets/js/asset-library-host.mjs');
 const source=createMemoryAssetLibrary(),target=createMemoryAssetLibrary(),payload=Uint8Array.of(1,2,3),hash=await hashBytes(payload);
 const m=await createRevision({assetId:'portable-fixture',name:'Portable fixture',kind:'assembly',createdAt:'2026-01-01T00:00:00.000Z',blobs:[{hash,size:payload.length,mime:'application/octet-stream',role:'scene'}],dependencies:[],metadata:{},license:'unknown',provenance:{},parentRevisionId:null});
 await source.saveRevision(m,new Map([[hash,payload]]),{expectedHead:null});
 host.context={aiAssetHost:()=>createAssetHost({openStore:async()=>source})};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g);
 const pack=await run('ai_asset_package_export',{assetId:m.assetId,revisionId:m.revisionId});assert.ok(pack.data.length>0);
 host.context.aiAssetHost=()=>createAssetHost({openStore:async()=>target});
 const p=await run('ai_asset_package_plan',{data:pack.data});assert.equal(p.assetId,m.assetId);
 await assert.rejects(run('ai_asset_package_import',{data:pack.data,token:p.token},()=>{throw Error('revoked')}),/revoked/);
 assert.equal(await target.getAsset(m.assetId),null);
 await run('ai_asset_package_import',{data:pack.data,token:p.token});assert.equal((await target.getAsset(m.assetId)).headRevisionId,m.revisionId);
});
test('reviewed compositor graph edits validate actual graph and preserve history',async()=>{
 const {host}=fixture(),{defaultCompositorGraph,createCompositorHistory}=await import('../app/src/main/assets/js/render-compositor.mjs');const h=createCompositorHistory();
 host.context={aiRenderPanel:()=>({getSettings:()=>({graph:h.value,queue:[]}),applyGraph:next=>h.set(next)})};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g),original=defaultCompositorGraph(),next={...original,nodes:[...original.nodes,{id:'grade',type:'grade',inputs:{image:'beauty'},params:{exposure:1}}],output:'grade'},a={graph:JSON.stringify(next)};
 const p=await run('ai_compositor_plan',a);assert.equal(p.afterNodes,2);assert.deepEqual(h.value,original);
 await run('ai_compositor_apply',{...a,token:p.token});assert.equal(h.value.output,'grade');
 await assert.rejects(run('ai_compositor_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
 h.undo();assert.deepEqual(h.value,original);
});
test('reviewed procedural graph mutation preserves editor-native history commit',async()=>{
 const {host}=fixture();let graph={version:1,seed:5,nodes:[{id:'b',type:'box',params:{width:2,height:4,depth:6}}],edges:[],output:['b','geometry']};
 host.context={aiProcedural:()=>({getGraph:()=>graph,commitReviewed:next=>{graph=next;return graph;}})};
 const a={id:'b',params:'{"width":3,"height":4,"depth":6}'},run=(n,x,g=()=>{})=>tools.find(t=>t.name===n).run(host,x,g);
 const p=await run('ai_procedural_node_plan',a);assert.equal(p.after.width,3);assert.equal(graph.nodes[0].params.width,2);
 await run('ai_procedural_node_apply',{...a,token:p.token});assert.equal(graph.nodes[0].params.width,3);
 await assert.rejects(run('ai_procedural_node_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
});
test('reviewed face extrude/inset and edge bevel route native topology kernels',async()=>{
 const {host,v,b}=fixture();v.componentMode='face';v.componentSelections={vertex:new Set(),edge:new Set(),face:new Set([0])};v.applyFaceOperation=(op,d)=>{assert.equal(op,'extrude');assert.equal(d,.1);return {selectedFaces:1};};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g),a={id:b.uuid,operation:'extrude',distance:.1};
 const p=await run('ai_face_edit_plan',a);assert.ok(p.afterTriangles>p.beforeTriangles);
 await assert.rejects(run('ai_face_edit_apply',{...a,token:p.token},()=>{throw Error('revoked')}),/revoked/);
 await run('ai_face_edit_apply',{...a,token:p.token});
 v.componentSelections.face.add(1);await assert.rejects(run('ai_face_edit_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
});
test('native modifier stack preview and apply use bounded evaluator without mutation',async()=>{
 const {host,v,b}=fixture();v.modifierSequence=0;v.baseMeshesByObject=new Map();v.selectedModifierStack=()=>v.modifierStacks.get(b.uuid)??[];
 v.addModifier=type=>{const modifier={id:'modifier-1',type,enabled:true,count:2,axis:'x',offset:2};v.modifierStacks.set(b.uuid,[modifier]);return modifier;};
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g),a={id:b.uuid,action:'add',type:'array'};
 const p=await run('ai_modifier_plan',a);assert.equal(p.afterTriangles,24);assert.equal(v.selectedModifierStack().length,0);
 await run('ai_modifier_apply',{...a,token:p.token});assert.equal(v.selectedModifierStack().length,1);
 await assert.rejects(run('ai_modifier_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');
});
test('reviewed two bone IK previews on isolated chain and native history restores pose',async()=>{
 const {host,v,b}=fixture();v.animationCurrentTime=0;v.updateRigPose=()=>{};v.onAnimationChange=()=>{};v.describeAnimation=()=>{};b.isSkinnedMesh=true;
 const bones=[0,1,2].map(i=>{const bone=new THREE.Bone();bone.userData.scultaBoneId='b'+i;return bone;});b.add(bones[0]);bones[0].add(bones[1]);bones[1].add(bones[2]);bones[1].position.y=1;bones[2].position.y=1;
 const state={rig:{bones:bones.map((_,i)=>({id:'b'+i,restTransform:{quaternion:[0,0,0,1]}}))},bones:new Map(bones.map((x,i)=>['b'+i,x])),tracks:new Map(),activeBoneId:'b0'};
 v.riggedMeshes.set(b,state);
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g),a={id:b.uuid,end:'b2',segments:2,x:1,y:1,z:0,poleX:0,poleY:0,poleZ:1};
 const p=await run('ai_ik_plan',a);assert.ok(p.error<1e-5);assert.deepEqual(bones[0].quaternion.toArray(),[0,0,0,1]);
 await run('ai_ik_apply',{...a,token:p.token});assert.notDeepEqual(bones[0].quaternion.toArray(),[0,0,0,1]);
 const {swapReviewedRigHistory}=await import('../app/src/main/assets/js/ai-mcp-automation.mjs');const inverse=swapReviewedRigHistory(v,v.editHistory.at(-1));assert.deepEqual(bones[0].quaternion.toArray(),[0,0,0,1]);swapReviewedRigHistory(v,inverse);
});
test('native export preflight reports target-specific mesh validation without exposing animation buffers',async()=>{
 const {host,v,b}=fixture();v.importedClips=[];v.animationTracks=new Map();v.exportAnimationClips=()=>[];
 const run=(n,a,g=()=>{})=>tools.find(t=>t.name===n).run(host,a,g);
 const report=await run('ai_export_preflight',{format:'glb'});assert.ok(Array.isArray(report.errors));assert.ok(report.rows[0].includes('24 triangles'));assert.ok(!('animations' in report));
 assert.throws(()=>run('ai_export_preflight',{format:'evil'}),e=>e.code==='AI_INVALID');
});
test('reviewed physical collider body shape reaches actual solver and native physics history',async()=>{
 const {host,v}=fixture(),{createGap7PhysicsHost}=await import('../app/src/main/assets/js/gap7-physics-host.mjs');
 const physics=createGap7PhysicsHost(()=>v);host.context={aiPhysicsHost:()=>physics};
 const a={id:'crate_1',shape:'sphere',radius:.5},run=(n,x,g=()=>{})=>tools.find(t=>t.name===n).run(host,x,g);
 const p=await run('ai_physics_body_plan',a);assert.equal(p.after.shape,'sphere');assert.equal(p.after.radius,.5);assert.equal(physics.getScene().bodies[1].shape,'box');
 await run('ai_physics_body_apply',{...a,token:p.token});assert.equal(physics.getScene().bodies[1].shape,'sphere');
 await assert.rejects(run('ai_physics_body_apply',{...a,token:p.token}),e=>e.code==='AI_STALE');assert.equal(physics.undo().ok,true);assert.equal(physics.getScene().bodies[1].shape,'box');
});
