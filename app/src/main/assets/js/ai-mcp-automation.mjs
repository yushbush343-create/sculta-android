// Gap 14: explicit-target and bounded editor operations. All model-generated
// inputs are untrusted data; do not dispatch arbitrary functions or scripts.
import {organization,visibleInScene} from './outliner.mjs';
import {stamp} from './history.mjs';
import {collectSceneItems} from './scene-tree.mjs';
import {readCapabilities,geometryResources} from './gap18-performance.mjs';
import {normalizeGraph,evaluateGraphAsync} from './pg-runtime.mjs';
import {geometryToGroup,disposePgGroup} from './pg-host.mjs';
import {splitForStudio} from './pg-export.mjs';
import {createPgWorkerClient} from './pg-worker-client.mjs';
import {registry as pgRegistry} from './pg-registry.mjs';
import {sequenceDuration,TIMEBASE} from './media-sequence.mjs';
import {sceneMetadataFor,ensureSceneMetadata} from './gap16-scene.mjs';
import {applyManagedSceneEdit} from './gap16-panel.mjs';
import {isAssetId,isHash} from './asset-library-contract.mjs';
import {validateRenderProductionSettings,restoreRenderQueue} from './render-production-ui.mjs';
import {renderCapabilities,renderProduction} from './render-production-host.mjs';
import {displayRGBA} from './render-compositor.mjs';
import {bytesToBase64} from './core.mjs';

const MAX_STEPS=64, MAX_COORD=1e6, DEG=Math.PI/180;
const text=(maxLength=128)=>({type:'string',maxLength,minLength:1});
const int=(minimum,maximum)=>({type:'integer',minimum,maximum});
const fail=(code,message)=>{const e=Error(message);e.code=code;throw e;};
const require=(ok,code,message)=>{if(!ok)fail(code,message);};
function parse(raw){
 require(typeof raw==='string'&&raw.length<=20000,'AI_INVALID','Use a JSON string with 1–64 transform steps.');
 let a;try{a=JSON.parse(raw);}catch{fail('AI_INVALID','Invalid transform JSON.');}
 require(Array.isArray(a)&&a.length>=1&&a.length<=MAX_STEPS,'AI_INVALID','Use 1–64 transform steps.');
 for(const s of a){
  require(s&&typeof s==='object'&&!Array.isArray(s)&&Object.keys(s).length===5&&['id','operation','x','y','z'].every(k=>Object.hasOwn(s,k)),'AI_INVALID','Each step needs id, operation, x, y and z only.');
  require(typeof s.id==='string'&&s.id.length>=1&&s.id.length<=128&&['move','rotate','scale'].includes(s.operation),'AI_INVALID','Invalid transform target or operation.');
  require([s.x,s.y,s.z].every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=10000&&(s.operation!=='scale'||n>0)),'AI_INVALID','Transform values must be finite, bounded and positive for scale.');
 }
 return a;
}
function viewFor(host){const v=host.view();require(v?.modelRoot,'AI_UNAVAILABLE','Build or open a scene first.');return v;}
function ready(v){
 require(v.modelRoot&&!v.fileScenePage&&v.componentMode==='object'&&!v.sculptMode&&!v.sculptStroke&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying&&!v.renderingFilm,'AI_BLOCKED','Close active tools, use Object mode and pause playback before batch editing.');
 require(!v.animationTracks?.size&&!v.importedClips?.length&&!v.riggedMeshes?.size,'AI_BLOCKED','Batches support independent static meshes without animation or rigs.');
 require(![...(v.modifierStacks?.values()??[])].some(stack=>stack.some(m=>m.live)),'AI_BLOCKED','Batches cannot edit scenes with live modifier dependencies.');
}
function eligible(v,o,allowHiddenSelf=false){
 require(o?.isMesh&&!o.isSkinnedMesh&&!o.isInstancedMesh&&!o.morphTargetInfluences?.length&&o.matrixAutoUpdate!==false&&o.parent&&v.modelRoot.getObjectByProperty('uuid',o.uuid)===o&&!o.children.some(n=>!n.userData?.componentOverlay),'AI_BLOCKED','Batch target must be a standalone static mesh.');
 for(let p=o;p;p=p.parent){require(!organization.get(p)?.locked&&(p.visible!==false||(allowHiddenSelf&&p===o))&&!p.isBone,'AI_BLOCKED','Batch target or ancestor is locked, hidden or animated.');if(p===v.modelRoot)break;}
}
function inheritedLocked(o){for(let p=o;p;p=p.parent)if(organization.get(p)?.locked)return true;return false;}
function state(mesh){return {mesh,parent:mesh.parent,position:mesh.position.clone(),quaternion:mesh.quaternion.clone(),rotation:mesh.rotation.clone(),scale:mesh.scale.clone()};}
const encode=s=>({id:s.mesh.uuid,parent:s.parent.uuid,position:s.position.toArray(),quaternion:s.quaternion.toArray(),rotation:s.rotation.toArray(),scale:s.scale.toArray()});
const finite=s=>s.position.toArray().every(v=>Number.isFinite(v)&&Math.abs(v)<=MAX_COORD)&&s.quaternion.toArray().every(Number.isFinite)&&s.scale.toArray().every(v=>Number.isFinite(v)&&Math.abs(v)<=MAX_COORD&&Math.abs(v)>=1e-8);
function stage(host,raw){
 const v=viewFor(host);require(!host.busy?.(),'AI_BLOCKED','Editor is busy.');ready(v);
 const steps=parse(raw),before=new Map(),after=new Map(),items=new Set(collectSceneItems(v.modelRoot).filter(x=>x.type==='Mesh').map(x=>x.id));
 for(const s of steps){
  require(items.has(s.id),'AI_STALE','Target mesh is missing. Refresh scene query.');
  const mesh=v.modelRoot.getObjectByProperty('uuid',s.id);eligible(v,mesh);
  if(!before.has(mesh)){before.set(mesh,state(mesh));after.set(mesh,state(mesh));}
  const next=after.get(mesh);
  if(s.operation==='move'){next.position.x+=s.x;next.position.y+=s.y;next.position.z+=s.z;}
  if(s.operation==='scale'){next.scale.x*=s.x;next.scale.y*=s.y;next.scale.z*=s.z;}
  if(s.operation==='rotate'){
   const e=next.rotation;
   e.set(e.x+s.x*DEG,e.y+s.y*DEG,e.z+s.z*DEG);next.quaternion.setFromEuler(e);
  }
  require(finite(next),'AI_INVALID','Transform would collapse or exceed scene limits.');
 }
 const past=[...before.values()],future=[...after.values()];
 // Include all target-local poses and ancestors' world-transform dependencies.
 // No persistence of raw project contents or secrets in the token.
 const fingerprint=JSON.stringify([v.modelRoot.uuid,steps,past.map(encode),past.map(s=>{const parents=[];for(let p=s.parent;p;p=p.parent){parents.push([p.uuid,p.position.toArray(),p.quaternion.toArray(),p.scale.toArray()]);if(p===v.modelRoot)break;}return parents;})]);
 return {v,steps,past,future,fingerprint};
}
async function tokenOf(s){require(globalThis.crypto?.subtle,'AI_UNAVAILABLE','Secure digest unavailable.');const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s.fingerprint));return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');}
export async function planBatch(host,raw){const s=stage(host,raw),token=await tokenOf(s);return {root:s.v.modelRoot.uuid,steps:s.steps.length,changes:s.future.map((p,i)=>({before:encode(s.past[i]),after:encode(p)})),token};}
function install(v,rows,prior){
 try{for(const s of rows){s.mesh.position.copy(s.position);s.mesh.rotation.copy(s.rotation);s.mesh.scale.copy(s.scale);s.mesh.updateWorldMatrix(true,true);}}
 catch(e){for(const old of prior){old.mesh.position.copy(old.position);old.mesh.rotation.copy(old.rotation);old.mesh.scale.copy(old.scale);old.mesh.updateWorldMatrix(true,true);}throw e;}
}
function publish(v){v.selectionBox?.update();v.studio?.update({});v.onEditChange?.(v.describeEditState?.());}
export async function applyBatch(host,raw,token,granted){
 require(typeof token==='string'&&/^[a-f0-9]{64}$/.test(token),'AI_INVALID','Request a current batch plan first.');
 const s=stage(host,raw),digest=await tokenOf(s);require(digest===token,'AI_STALE','Batch plan expired; preview changed objects again.');
 // No await between final validation and commit; verify target again after
 // asynchronous hashing so the user cannot change objects mid-validation.
 const current=stage(host,raw);require(current.v===s.v&&current.fingerprint===s.fingerprint,'AI_STALE','Scene changed during verification.');
 granted();
 if(current.past.every((p,i)=>p.position.equals(current.future[i].position)&&p.quaternion.equals(current.future[i].quaternion)&&p.scale.equals(current.future[i].scale)))return {changed:false,steps:s.steps.length,objects:0};
 const v=current.v;install(v,current.future,current.past);
 v.editHistory.push({kind:'ai-batch',root:v.modelRoot,past:current.past,future:current.future,direction:'undo',hadEdits:v.hasEdits});v.trimEditHistory();v.hasEdits=true;publish(v);host.checkpoint?.();
 return {changed:true,steps:s.steps.length,objects:current.future.length,undo:'one viewport history item'};
}
export function undoBatch(v,entry,source,destination){
 ready(v);require(entry.root===v.modelRoot,'AI_STALE','Restore original scene before undoing the batch.');
 const desired=entry.direction==='undo'?entry.past:entry.future;
 for(const s of desired){eligible(v,s.mesh);require(s.mesh.parent===s.parent,'AI_STALE','Batch target hierarchy changed.');}
 const prior=desired.map(s=>state(s.mesh));install(v,desired,prior);
 source.pop();destination.push(stamp({...entry,direction:entry.direction==='undo'?'redo':'undo'},entry));
 v.hasEdits=entry.direction==='undo'?Boolean(entry.hadEdits||v.editHistory.length||v.sculptUndoHistory?.length):true;publish(v);return true;
}
export function queryScene(host,{query='',offset=0,limit=50}={}){
 const v=viewFor(host);
 require(typeof query==='string'&&query.length<=160&&Number.isInteger(offset)&&offset>=0&&offset<=1000000&&Number.isInteger(limit)&&limit>=1&&limit<=100,'AI_INVALID','Invalid scene query page.');
 const key=query.trim().toLowerCase(),items=collectSceneItems(v.modelRoot),node=new Map();
 // Iterative lookup retains accuracy on deeply nested imported scenes.
 const stack=[v.modelRoot],seen=new Set();while(stack.length){const n=stack.pop();if(seen.has(n))continue;seen.add(n);node.set(n.uuid,n);for(const c of n.children)stack.push(c);}
 const filtered=items.filter(x=>[x.id,x.name,organization.get(node.get(x.id))?.group,...(sceneMetadataFor(node.get(x.id))?.tags??[])].some(s=>s?.toLowerCase().includes(key)));
 return {root:v.modelRoot.uuid,total:filtered.length,offset,next:offset+limit<filtered.length?offset+limit:null,selected:v.selectedObject?.uuid??null,
  items:filtered.slice(offset,offset+limit).map(x=>{const o=node.get(x.id),g=o.geometry,attrs=organization.get(o);return {id:x.id,name:x.name.slice(0,160),type:x.type,parent:o.parent?.uuid??null,depth:x.depth,visible:visibleInScene(o),locked:inheritedLocked(o),collection:attrs?.group??'',tags:sceneMetadataFor(o)?.tags??[],position:o.position.toArray(),quaternion:o.quaternion.toArray(),scale:o.scale.toArray(),vertices:g?.attributes?.position?.count??0,triangles:g?Math.floor((g.index?.count??g.attributes.position?.count??0)/3):0,skinned:!!o.isSkinnedMesh,instances:o.isInstancedMesh?o.count:0};})};
}
function capability(host){const v=host.view();return {engine:host.context?.getStatus?.()??{},workerClientAvailable:!!host.jobs,workerConfigured:host.jobs?.configuration?.().configured===true,platform:readCapabilities(globalThis,v?.renderer?.getContext?.()),scene:v?.modelRoot?geometryResources(v.modelRoot):null,submittedFrameGapsMs:v?.frameDiagnostics?.report?.()??null,batch:{maxSteps:MAX_STEPS,operations:['move','rotate','scale'],target:'independent static mesh UUID',requiresReview:true},assetLibrary:!!host.context?.aiAssetHost?.(),procedural:!!host.context?.aiProcedural?.(),media:!!host.context?.aiMediaHost?.(),limits:['No production GPU timing from browser diagnostics','No arbitrary code execution','MCP export caps remain in effect']};}
async function assets(host,args){const a=host.context?.aiAssetHost?.();require(a?.query,'AI_UNAVAILABLE','Asset library unavailable.');const result=await a.query(args);return {total:result.total,offset:result.offset,next:result.next,items:result.items.map(x=>({assetId:x.assetId,headRevisionId:x.headRevisionId,name:x.name,kind:x.kind,tags:x.tags,collection:x.collection,favorite:x.favorite}))};}
function media(host){const m=host.context?.aiMediaHost?.();require(m?.getSequence,'AI_UNAVAILABLE','Media workspace unavailable.');const d=m.getSequence();return {durationSeconds:sequenceDuration(d)/TIMEBASE,fps:d.fps,width:d.width,height:d.height,assets:d.assets.length,tracks:d.tracks.map(t=>({id:t.id,name:t.name,kind:t.kind,clips:t.clips.length}))};}
function procedural(host,graph){const p=host.context?.aiProcedural?.();require(p&&host.context?.aiLoadProcedural&&!p.busy&&!host.busy?.(),'AI_BLOCKED','Procedural editor unavailable or busy.');let next;try{next=normalizeGraph(graph,pgRegistry,{allowIncomplete:false});}catch(e){fail('AI_INVALID',e.message);}return next;}
// Existing Gap16 manager owns metadata writes, validation and ordered history.
// Plans use UUIDs and existing metadata, and do not create new stable IDs.
function metadataStage(host,raw){
 const v=viewFor(host);require(!host.busy?.(),'AI_BLOCKED','Editor is busy.');ready(v);
 let list;try{list=JSON.parse(raw);}catch{fail('AI_INVALID','Invalid metadata JSON.');}
 require(typeof raw==='string'&&raw.length<=20000&&Array.isArray(list)&&list.length>=1&&list.length<=64,'AI_INVALID','Use 1–64 metadata edits.');
 const validIds=new Set(collectSceneItems(v.modelRoot).filter(x=>x.type==='Mesh').map(x=>x.id)),seen=new Set(),items=[];
 const textValid=(x,max,empty=false)=>typeof x==='string'&&x.length<=max&&(empty||x.trim())&&!/[\u0000-\u001f\u007f]/.test(x);
 for(const row of list){
  require(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===2&&Object.hasOwn(row,'id')&&Object.hasOwn(row,'changes')&&typeof row.id==='string'&&validIds.has(row.id)&&!seen.has(row.id),'AI_INVALID','Missing, duplicate or unsupported metadata target.');seen.add(row.id);
  const o=v.modelRoot.getObjectByProperty('uuid',row.id);eligible(v,o,true);
  const c=row.changes;
  require(c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).length>0&&Object.keys(c).every(k=>['name','visible','collection','tags'].includes(k)),'AI_INVALID','Supported metadata: name, visible, collection, tags.');
  if(Object.hasOwn(c,'name'))require(textValid(c.name,120),'AI_INVALID','Invalid name.');
  if(Object.hasOwn(c,'visible'))require(typeof c.visible==='boolean','AI_INVALID','Invalid visibility.');
  if(Object.hasOwn(c,'collection'))require(textValid(c.collection,40,true),'AI_INVALID','Invalid collection.');
  if(Object.hasOwn(c,'tags'))require(Array.isArray(c.tags)&&c.tags.length<=24&&c.tags.every(t=>textValid(t,40)),'AI_INVALID','Invalid tags.');
  // GLB animations may refer to names, so require unique nonempty final names.
  const meta=sceneMetadataFor(o),before={name:o.name,visible:o.visible,collection:organization.get(o)?.group??'',tags:meta?.tags??[]};
  const after={...before,...c};if(c.name!==undefined)after.name=c.name.trim();if(c.collection!==undefined)after.collection=c.collection.trim();if(c.tags!==undefined)after.tags=[...new Set(c.tags.map(t=>t.trim()))];
  items.push({o,before,after,changes:c});
 }
 const names=new Map();for(const n of collectSceneItems(v.modelRoot)){const planned=items.find(i=>i.o.uuid===n.id);const name=planned?.after.name??n.name;names.set(name,(names.get(name)??0)+1);}
 for(const item of items)if(item.changes.name!==undefined)require(names.get(item.after.name)===1,'AI_INVALID','Rename targets to unique names.');
 const projection=items.map(i=>({id:i.o.uuid,parent:i.o.parent.uuid,before:i.before,after:i.after}));
 return {v,items,projection,fingerprint:JSON.stringify([v.modelRoot.uuid,list,projection])};
}
async function metadataPlan(host,raw){const s=metadataStage(host,raw);return {changes:s.projection,token:await tokenOf(s)};}
async function metadataApply(host,raw,token,granted){
 require(typeof token==='string'&&/^[a-f0-9]{64}$/.test(token),'AI_INVALID','Request current metadata plan first.');
 const s=metadataStage(host,raw);require(await tokenOf(s)===token,'AI_STALE','Metadata plan expired.');
 const c=metadataStage(host,raw);require(s.v===c.v&&s.fingerprint===c.fingerprint,'AI_STALE','Scene changed during metadata planning.');granted();
 const changed=applyManagedSceneEdit(c.v,c.items.map(i=>({id:ensureSceneMetadata(i.o).id,changes:i.changes})));if(changed)host.checkpoint?.();return {changed,objects:c.items.length};
}
function inspectObject(host,{id}){
 const v=viewFor(host),allowed=collectSceneItems(v.modelRoot).some(n=>n.id===id&&n.type==='Mesh');require(allowed,'AI_STALE','Mesh not found. Refresh scene query.');
 const o=v.modelRoot.getObjectByProperty('uuid',id),state=v.riggedMeshes?.get(o),slots=['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap','alphaMap','bumpMap','displacementMap'];
 const material=[o.material].flat(),geometry=o.geometry;
 require(material.length<=256,'AI_BLOCKED','Material count exceeds inspection budget.');
 return {id,name:o.name.slice(0,160),rigged:!!state||!!o.isSkinnedMesh,materialCount:material.length,
  materials:material.filter(Boolean).map(m=>({id:m.uuid,name:m.name.slice(0,160),type:m.type,color:m.color?'#'+m.color.getHexString():null,metalness:Number.isFinite(m.metalness)?m.metalness:null,roughness:Number.isFinite(m.roughness)?m.roughness:null,opacity:m.opacity,transparent:!!m.transparent,
   maps:slots.filter(slot=>m[slot]).map(slot=>{const t=m[slot],image=t.image;return {slot,width:image?.width??null,height:image?.height??null,colorSpace:t.colorSpace||'',channel:t.channel??0};})})),
  geometry:{vertices:geometry?.attributes.position?.count??0,triangles:Math.floor((geometry?.index?.count??geometry?.attributes.position?.count??0)/3),uv:!!geometry?.attributes.uv,skin:!!geometry?.attributes.skinIndex&&!!geometry?.attributes.skinWeight,shapeKeys:geometry?.morphAttributes.position?.length??0},
  bones:state?.rig?.bones?.slice(0,256).map(b=>({id:b.id,name:b.name,parentId:b.parentId}))??o.skeleton?.bones?.slice(0,256).map(b=>({id:b.uuid,name:b.name,parentId:b.parent?.isBone?b.parent.uuid:null}))??[],
  boneCount:state?.rig?.bones?.length??o.skeleton?.bones?.length??0};
}
function animationSummary(host,{offset=0,limit=50}={}){
 const v=viewFor(host),clips=v.importedClips??[];
 require(Number.isInteger(offset)&&offset>=0&&Number.isInteger(limit)&&limit>=1&&limit<=100,'AI_INVALID','Invalid animation page.');
 return {...v.describeAnimation(),totalClips:clips.length,offset,next:offset+limit<clips.length?offset+limit:null,clips:clips.slice(offset,offset+limit).map((c,i)=>({index:offset+i,name:c.name.slice(0,160),seconds:c.duration,tracks:c.tracks.length})),activeClip:v.importedClip??null};
}
function assetHost(host){const a=host.context?.aiAssetHost?.();require(a,'AI_UNAVAILABLE','Asset library unavailable.');return a;}
function assetId(value){require(isAssetId(value),'AI_INVALID','Invalid local asset ID.');return value;}
function page(rows,{offset=0,limit=50}={}){require(Number.isInteger(offset)&&offset>=0&&Number.isInteger(limit)&&limit>=1&&limit<=100,'AI_INVALID','Invalid metadata page.');return {total:rows.length,offset,next:offset+limit<rows.length?offset+limit:null,items:rows.slice(offset,offset+limit)};}
function revSummary(m){return {assetId:m.assetId,revisionId:m.revisionId,parentRevisionId:m.parentRevisionId,name:m.name,kind:m.kind,createdAt:m.createdAt,license:m.license,dependencies:m.dependencies.length,blobs:m.blobs.length,bytes:m.blobs.reduce((n,b)=>n+b.size,0)};}
async function assetHistory(host,args){const a=assetHost(host),rows=await a.history({assetId:assetId(args.assetId)});return page(rows.map(revSummary),args);}
async function assetDependencies(host,args){const a=assetHost(host);require(isHash(args.revisionId),'AI_INVALID','Invalid pinned revision hash.');const d=await a.dependencies({assetId:assetId(args.assetId),revisionId:args.revisionId});return {...page(d.manifests.map(revSummary),args),missingTotal:d.missing.length,missing:d.missing.slice(0,100)};}
async function assetRevision(host,args){
 const api=assetHost(host),id=assetId(args.assetId);require(isHash(args.revisionId),'AI_INVALID','Invalid revision hash.');
 const rows=await api.history({assetId:id}),m=rows.find(r=>r.assetId===id&&r.revisionId===args.revisionId);require(m,'AI_STALE','Pinned local revision not found.');
 return {...revSummary(m),blobDescriptors:m.blobs.map(({hash,size,mime,role})=>({hash,size,mime,role})),dependencyRefs:m.dependencies.map(({assetId,revisionId,role})=>({assetId,revisionId,role}))};
}
async function reverseAssets(host,args){
 const api=assetHost(host),id=assetId(args.assetId);require(isHash(args.revisionId),'AI_INVALID','Invalid revision hash.');
 // Validate exact local revision ownership, then report only metadata, never blobs.
 await assetRevision(host,args);return page(await api.reverseDependencies({assetId:id,revisionId:args.revisionId}),args);
}
function bakeStage(host){
 const view=viewFor(host),editor=host.context?.aiProcedural?.();require(editor?.getGraph&&!editor.busy&&!host.busy?.(),'AI_BLOCKED','Procedural editor unavailable or busy.');ready(view);
 const graph=proceduralGraph(editor.getGraph());return {view,graph,fingerprint:JSON.stringify([view.modelRoot.uuid,graph])};
}
function proceduralGraph(graph){try{return normalizeGraph(graph,pgRegistry,{allowIncomplete:false});}catch(e){fail('AI_INVALID',e.message);}}
async function evaluateBake(graph){
 // A dedicated worker avoids cancelling an unrelated editor preview. Terminate
 // it on completion/error and refuse excessive or multipart geometry atomically.
 const worker=typeof globalThis.Worker==='function'?createPgWorkerClient():null;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000),options={quality:'final',budget:{maxTriangles:20000,maxVertices:60000,maxBytes:12<<20,maxParts:128},signal:controller.signal};
 let result;try{result=worker?await worker.evaluate(graph,options):await evaluateGraphAsync(graph,pgRegistry,options);}finally{clearTimeout(timer);worker?.dispose();}
 require(result?.parts?.length===1,'AI_BLOCKED','Only single-part geometry can be inserted in one existing history action; use the procedural UI for assemblies.');
 const safe=splitForStudio(result);require(safe.parts.length===1,'AI_BLOCKED','Single mesh exceeds the 20,000 triangle insertion cap. Use the procedural UI.');return safe;
}
function geometrySummary(result){const p=result.parts[0];return {vertices:p.positions.length/3,triangles:p.indices.length/3};}
async function bakePlan(host){const s=bakeStage(host),token=await tokenOf(s),result=await evaluateBake(s.graph);const next=bakeStage(host);require(s.view===next.view&&s.fingerprint===next.fingerprint,'AI_STALE','Graph changed during preview.');return {...geometrySummary(result),token};}
async function bakeApply(host,{token},granted){
 require(typeof token==='string'&&/^[a-f0-9]{64}$/.test(token),'AI_INVALID','Request a current procedural bake plan.');
 const s=bakeStage(host);require(await tokenOf(s)===token,'AI_STALE','Procedural bake plan expired.');
 const result=await evaluateBake(s.graph),THREE=await import('../vendor/three/build/three.module.js'),group=geometryToGroup(THREE,result,{name:'Procedural insert',graph:s.graph});
 try{const next=bakeStage(host);require(s.view===next.view&&s.fingerprint===next.fingerprint,'AI_STALE','Graph or scene changed during evaluation.');granted();const mesh=group.children[0];mesh.name='Procedural insert';mesh.userData.scultaProcedural=structuredClone(group.userData.scultaProcedural);group.remove(mesh);let id;
  try{id=host.insertMesh(mesh,{provider:'sculta',model:'procedural graph',revision:'1',license:'original recipe',seed:s.graph.seed,settings:{operation:'additive-bake'}});}catch(e){group.add(mesh);throw e;}
  return {id,...geometrySummary(result),undo:'one inserted mesh'};
 }finally{disposePgGroup(group);}
}
function renderSummary(host){
 const m=host.context?.aiMediaHost?.();require(m?.getSettings,'AI_UNAVAILABLE','Production render workspace unavailable.');
 const stored=m.getSettings(),safe=validateRenderProductionSettings(stored),summarize=s=>({backend:s.backend,width:s.width,height:s.height,samples:s.samples,bounces:s.bounces,seed:s.seed,tone:s.tone,frameStart:s.frameStart,frameEnd:s.frameEnd});
 // The queue's native restore function maps interrupted jobs to queued. Report
 // live status separately from its sanitized reopen state; do not mutate it.
 const queue=restoreRenderQueue(stored.queue??[]).map((q,i)=>({id:q.id,mode:q.mode,status:stored.queue[i].status,reopenStatus:q.status,settings:summarize(q.settings)}));
 return {capabilities:renderCapabilities(host.view()),settings:summarize(safe),queue,compositorNodes:safe.graph?.nodes?.length??0};
}
function idlePreview(host){const v=viewFor(host);require(!host.busy?.()&&!v.fileScenePage&&!v.sculptMode&&!v.sculptStroke&&!v.paint&&!v.weights&&!v.retopo&&!v.animationPlaying&&!v.renderingFilm,'AI_BLOCKED','Close editing tools and pause playback first.');return v;}
function seekAnimation(host,{time},granted){
 require(Number.isFinite(time)&&time>=0&&time<=600,'AI_INVALID','Timeline time must be 0–600 seconds.');const v=idlePreview(host);require(v.seekAnimation,'AI_UNAVAILABLE','Animation timeline unavailable.');granted();const actual=v.seekAnimation(time);host.checkpoint?.();return {requestedTime:time,currentTime:actual,...v.describeAnimation()};
}
function renderOptions(args){
 const {width=160,height=120,samples=4,bounces=3,seed=1,backend='cpu'}=args;require([width,height,samples,bounces,seed].every(Number.isInteger)&&width>=16&&width<=512&&height>=16&&height<=512&&samples>=1&&samples<=16&&bounces>=1&&bounces<=6&&seed>=0&&seed<=2147483647&&['cpu','raster'].includes(backend)&&width*height*samples<=1024*1024,'AI_INVALID','Render budget: 16–512 px, 1–16 samples, 1–6 bounces, at most 1M pixel-samples.');return validateRenderProductionSettings({width,height,samples,bounces,seed,backend});
}
async function still(host,args,granted){
 const settings=renderOptions(args),v=idlePreview(host),root=v.modelRoot,ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),15000);
 try{
  granted();const result=await renderProduction(v,settings,{signal:ctl.signal,onProgress:()=>{try{granted();}catch{ctl.abort();}}});require(host.view()===v&&v.modelRoot===root&&!ctl.signal.aborted,'AI_STALE','Scene changed or render interrupted.');granted();
  const canvas=document.createElement('canvas');canvas.width=result.width;canvas.height=result.height;canvas.getContext('2d').putImageData(new ImageData(displayRGBA(result.passes.beauty,{tone:settings.tone,exposure:settings.exposure}),result.width,result.height),0,0);
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed.')),'image/png'));require(blob.size<=4*1024*1024,'AI_INVALID','PNG exceeds MCP response limit.');granted();return {mimeType:'image/png',encoding:'base64',data:bytesToBase64(new Uint8Array(await blob.arrayBuffer())),width:result.width,height:result.height,metadata:result.metadata};
 }finally{clearTimeout(timeout);}
}
const tool=(name,description,read,properties,required,run)=>({name,description,read,properties,required,run});
export const tools=[
 tool('ai_scene_query','Query existing scene objects by name, UUID, collection or tag; includes local transforms, hierarchy and mesh counts.',true,{query:{type:'string',maxLength:160},offset:int(0,1000000),limit:int(1,100)},[],queryScene),
 tool('ai_batch_plan','Validate and preview 1–64 explicit UUID transforms on independent static meshes, return before/after and digest. Does not edit.',true,{steps:text(20000)},['steps'],(h,a)=>planBatch(h,a.steps)),
 tool('ai_batch_apply','Apply the exact previously previewed UUID transform batch as one viewport undo/redo item; use its digest. Stale plans rejected.',false,{steps:text(20000),token:{type:'string',pattern:'^[a-f0-9]{64}$',maxLength:64}},['steps','token'],(h,a,g)=>applyBatch(h,a.steps,a.token,g)),
 tool('ai_editor_capability','Read actual editor, runtime and worker capability details; preview frame gaps are not GPU timings.',true,{},[],capability),
 tool('ai_asset_query','Query metadata of the local asset library, paginated. No upload or blob retrieval.',true,{query:{type:'string',maxLength:160},offset:int(0,1000000),limit:int(1,100)},[],assets),
 tool('ai_metadata_plan','Preview safe rename, visibility, collection and tags for up to 64 static mesh UUIDs; return review digest.',true,{updates:text(20000)},['updates'],(h,a)=>metadataPlan(h,a.updates)),
 tool('ai_metadata_apply','Apply the exact reviewed metadata plan to multiple static meshes as one existing editor history action.',false,{updates:text(20000),token:{type:'string',pattern:'^[a-f0-9]{64}$',maxLength:64}},['updates','token'],(h,a,g)=>metadataApply(h,a.updates,a.token,g)),
 tool('ai_object_inspect','Inspect explicit UUID mesh materials, map dimensions, geometry counts and skeleton without changing selection.',true,{id:text()},['id'],inspectObject),
 tool('ai_animation_summary','Read actual editor animation state and a page of imported animation clip metadata.',true,{offset:int(0,1000000),limit:int(1,100)},[],animationSummary),
 tool('ai_asset_history','Page through local immutable asset revision metadata; no blob data or raw provenance.',true,{assetId:text(),offset:int(0,1000000),limit:int(1,100)},['assetId'],assetHistory),
 tool('ai_asset_dependencies','Inspect a pinned local asset revision dependency closure and missing dependency references without recovering or uploading.',true,{assetId:text(),revisionId:{type:'string',pattern:'^[a-f0-9]{64}$',maxLength:64},offset:int(0,1000000),limit:int(1,100)},['assetId','revisionId'],assetDependencies),
 tool('ai_asset_revision','Inspect exact local revision immutable blob hashes, sizes, roles and dependency references, without blob bytes or raw provenance.',true,{assetId:text(),revisionId:{type:'string',pattern:'^[a-f0-9]{64}$',maxLength:64}},['assetId','revisionId'],assetRevision),
 tool('ai_asset_reverse_dependencies','Page local assets that reference an exact pinned immutable revision, no downloads or writes.',true,{assetId:text(),revisionId:{type:'string',pattern:'^[a-f0-9]{64}$',maxLength:64},offset:int(0,1000000),limit:int(1,100)},['assetId','revisionId'],reverseAssets),
 tool('ai_procedural_bake_plan','Evaluate the current real procedural graph for an additive single-mesh bake and return current digest. No scene mutation.',true,{},[],bakePlan),
 tool('ai_procedural_bake_apply','Insert one validated mesh from the exact current procedural graph without replacing the scene. Requires reviewed bake digest and supports one normal undo.',false,{token:{type:'string',pattern:'^[a-f0-9]{64}$',maxLength:64}},['token'],bakeApply),
 tool('ai_asset_usage','Read local asset library storage and quota counters.',true,{},[],h=>assetHost(h).usage()),
 tool('ai_animation_seek','Seek the actual selected animation timeline to a reviewed time in seconds; editor playhead and scene pose update without replacing keys.',false,{time:{type:'number',minimum:0,maximum:600}},['time'],seekAnimation),
 tool('ai_render_still','Render a bounded production still with actual CPU Monte Carlo or WebGL raster backend; returns PNG bytes, not a saved file. Does not modify authored settings.',true,{width:int(16,512),height:int(16,512),samples:int(1,16),bounces:int(1,6),seed:int(0,2147483647),backend:{type:'string',enum:['cpu','raster']}},[],still),
 tool('ai_render_summary','Read live saved production render configuration and validated queue status without starting rendering or reading media bytes.',true,{},[],renderSummary),
 tool('ai_media_summary','Summarize the current production media sequence, without accessing file contents.',true,{},[],media),
 // Graph load resets draft-local graph history, so approval and existing project
 // rollback are mandatory. The previous scene geometry itself is not replaced.
 tool('ai_procedural_load','Load a validated complete procedural graph into the live node editor. Does not bake or replace scene geometry.',false,{graph:text(1048576)},['graph'],(h,a,g)=>{const next=procedural(h,a.graph);g();h.context.aiLoadProcedural(next);return {nodes:next.nodes.length,edges:next.edges.length};})
];
