// Gap 14: explicit-target and bounded editor operations. All model-generated
// inputs are untrusted data; do not dispatch arbitrary functions or scripts.
import {atlas as nativeAtlas} from './atlas.mjs';
import {Vector3,Quaternion} from '../vendor/three/build/three.module.js';
import {solve as solveNativeLimb,solveRigChain as solveNativeChain} from './limb.mjs';
import {createWeightBrush} from './character.mjs';
import {fallbackWeightBone} from './weights.mjs';
import {normalizeTimeline as normalizeVfxTimeline,isAnimatable as isVfxAnimatable,upsertKey as upsertVfxKey} from './vfx-timeline.mjs';
import {tidy as tidyVfx,sectionProblems as vfxProblems,freeId as freeVfxId} from './vfx-editor-state.mjs';
import {createWorldFromPhysicsScene,syncWorldToScene} from './physics-panel.mjs';
import {sculptBrushDefinition,SCULPT_BRUSH_LIBRARY} from './sculpt-brush-library.mjs';
import {SCULPT_FALLOFFS} from './sculpt-core.mjs';
import {deformDefaults} from './deform-modifiers.mjs';
import {applyReviewedObjectTrack} from './gap19-host.mjs';
import {createAnimationTrack,upsertKeyframe} from './animation-core.mjs';
import {updateMaterialSettings} from './material-core.mjs';
import {createModifier,updateModifier,moveModifier,removeModifier,evaluateModifierStack} from './modifier-core.mjs';
import {buildMeshTopology,extrudeSelectedFaces,insetSelectedFaces,bevelSelectedEdges} from './mesh-edit-core.mjs';
import {layersFor,changeLayers} from './sculpt-layers.mjs';
import {faces} from './morph.mjs';
import {regions} from './regions.mjs';
import {levelsFor} from './multires.mjs';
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
import {displayRGBA,validateCompositorGraph} from './render-compositor.mjs';
import {preflight as nativeExportPreflight} from './preflight.mjs';
import {parseAssetPackage} from './asset-library-package.mjs';
import {bytesToBase64,base64ToBytes} from './core.mjs';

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
// Explicit indices are valid only on the exact geometry and editor selection
// inspected by the caller. No synthetic pointer events or unrestricted tool dispatch.
function componentStage(host,id){
 const v=idlePreview(host);eligible(v,v.modelRoot.getObjectByProperty('uuid',id));
 const mesh=v.modelRoot.getObjectByProperty('uuid',id),g=mesh.geometry;
 require(collectSceneItems(v.modelRoot).some(i=>i.id===id&&i.type==='Mesh'),'AI_BLOCKED','Choose an authored scene mesh, not an editor overlay.');
 require(!v.animationTracks?.size&&!v.importedClips?.length&&!v.riggedMeshes?.size&&
 ![...(v.modifierStacks?.values()??[])].some(s=>s.some(m=>m.live)),'AI_BLOCKED','Component edits require a static scene without live modifier targets.');
 require(g?.index&&g.index.count<=300000&&g.attributes.position.count<=100000&&
 !Array.isArray(mesh.material)&&!g.morphAttributes.position?.length&&
 Object.keys(g.attributes).every(k=>['position','normal','uv'].includes(k))&&
 !g.attributes.position.isInterleavedBufferAttribute&&!g.attributes.uv?.isInterleavedBufferAttribute&&
 !g.attributes.position.normalized&&!g.attributes.uv?.normalized&&
 !v.modifierStacks.get(id)?.length&&!levelsFor.has(mesh)&&!regions.has(g)&&!faces.has(mesh)&&!layersFor.has(mesh),
 'AI_BLOCKED','Choose an independent indexed static mesh within the 100,000 triangle/vertex cap; finish modifiers, layers and shape keys.');
 let shared=false;v.modelRoot.traverse(o=>{if(o!==mesh&&o.geometry===g&&!o.userData.componentOverlay)shared=true;});
 require(!shared,'AI_BLOCKED','Use an independent mesh without shared geometry.');
 const selection=Object.fromEntries(Object.entries(v.componentSelections??{}).map(([m,s])=>[m,[...s]]));
 const fingerprint=JSON.stringify([v.modelRoot.uuid,id,g.uuid,v.selectedObject?.uuid,v.componentMode,selection,
 Array.from(g.attributes.position.array),Array.from(g.index.array),g.attributes.uv?Array.from(g.attributes.uv.array):null,mesh.userData.scultaMask?Array.from(mesh.userData.scultaMask):null]);
 return {v,mesh,g,selection,fingerprint};
}
function componentRows(s,mode){
 require(['vertex','edge','face'].includes(mode),'AI_INVALID','Choose vertex, edge or face.');
 const {g}=s, t=buildMeshTopology(g.attributes.position.array,g.index.array);
 if(mode==='vertex')return Array.from({length:t.vertexCount},(_,id)=>({id,position:Array.from(g.attributes.position.array.slice(id*3,id*3+3))}));
 if(mode==='edge')return t.edges.map((e,id)=>({id,vertices:[e.a,e.b],adjacentFaces:e.faces.length}));
 return t.faces.map((vertices,id)=>({id,vertices}));
}
async function componentQuery(host,a){
 const s=componentStage(host,a.id),rows=componentRows(s,a.mode),token=await tokenOf({fingerprint:JSON.stringify([s.fingerprint,a.mode])});
 require(componentStage(host,a.id).fingerprint===s.fingerprint,'AI_STALE','Mesh or selection changed during inspection.');
 return {...page(rows,a),token,mode:a.mode,selected:s.v.selectedObject===s.mesh?s.selection[a.mode]??[]:[]};
}
async function componentSelect(host,a,granted){
 const s=componentStage(host,a.id),rows=componentRows(s,a.mode);
 let ids;try{ids=JSON.parse(a.ids);}catch{fail('AI_INVALID','Invalid component ID JSON.');}
 require(Array.isArray(ids)&&ids.length<=512&&new Set(ids).size===ids.length&&ids.every(i=>Number.isSafeInteger(i)&&i>=0&&i<rows.length),'AI_INVALID','Choose up to 512 unique component IDs from the inspected geometry.');
 require(await tokenOf({fingerprint:JSON.stringify([s.fingerprint,a.mode])})===a.token&&componentStage(host,a.id).fingerprint===s.fingerprint,'AI_STALE','Mesh, mode or selection changed; inspect again.');
 granted();
 const v=s.v;if(v.selectedObject!==s.mesh)v.setSelection(s.mesh);
 v.setComponentMode(a.mode);for(const id of ids)v.componentSelections[a.mode].add(id);
 v.refreshComponentOverlay();v.updateSelectionMetadata();v.onEditChange(v.describeEditState());
 return {id:a.id,mode:a.mode,selected:ids};
}
function modelStage(host,a){
 const s=componentStage(host,a.id),v=s.v;
 require(v.selectedObject===s.mesh,'AI_STALE','Explicit target must be the currently selected mesh.');
 const op=a.operation, required={refine:'face',ring:'edge',slide:'edge',loop:'edge',knife:'edge',dissolve:'vertex',merge:'vertex',bridge:'edge',fill:'edge'};
 require(['normals','cleanup','separate','snap','soft',...Object.keys(required)].includes(op),'AI_INVALID','Unsupported native modeling operation.');
 require(!required[op]||v.componentMode===required[op],'AI_INVALID','Select the required component type first.');
 require(v.componentMode!=='object'||['normals','cleanup','separate'].includes(op),'AI_INVALID','Select components first.');
 const options={minEdge:a.minEdge??0,distance:a.distance??.1,axis:a.axis??0,fraction:a.fraction??.5,delta:[a.x??0,a.y??0,a.z??0]};
 require(options.minEdge>=0&&options.distance>0&&[0,1,2].includes(options.axis)&&options.fraction>0&&options.fraction<1&&[options.minEdge,options.distance,...options.delta].every(n=>Number.isFinite(n)&&Math.abs(n)<=10000),'AI_INVALID','Modeling parameters are outside safe bounds.');
 s.fingerprint=JSON.stringify([s.fingerprint,op,options]);
 return {...s,op,options};
}
async function modelPlan(host,a){
 const s=modelStage(host,a),afterTriangles=s.v.applyModelTool(s.op,{...s.options,preview:true}),token=await tokenOf(s);
 require(modelStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Mesh or selection changed during preview.');
 return {beforeTriangles:s.g.index.count/3,afterTriangles,token};
}
async function modelApply(host,a,granted){
 const s=modelStage(host,a);
 require(await tokenOf(s)===a.token&&modelStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Mesh, selection or operation changed; preview again.');
 granted();const triangles=s.v.applyModelTool(s.op,s.options);host.checkpoint?.();
 return {id:a.id,operation:s.op,triangles,undo:'one viewport history item'};
}
const componentMode={type:'string',enum:['vertex','edge','face']},digest={type:'string',pattern:'^[a-f0-9]{64}$',maxLength:64};
const modelArgs={id:text(),operation:{type:'string',enum:['normals','cleanup','separate','refine','ring','slide','loop','knife','dissolve','merge','bridge','fill','snap','soft']},minEdge:{type:'number',minimum:0,maximum:10000},distance:{type:'number',minimum:.000001,maximum:10000},axis:int(0,2),fraction:{type:'number',minimum:.000001,maximum:.999999},x:{type:'number',minimum:-10000,maximum:10000},y:{type:'number',minimum:-10000,maximum:10000},z:{type:'number',minimum:-10000,maximum:10000}};
function layerStage(host,id){
 const v=viewFor(host),mesh=v.modelRoot.getObjectByProperty('uuid',id);
 eligible(v,mesh);require(mesh===v.selectedObject&&v.sculptMode&&!host.busy?.()&&!v.sculptStroke&&!v.paint&&!v.retopo&&!v.weights&&!v.animationPlaying&&!v.renderingFilm,'AI_BLOCKED','Select the target in Sculpt mode and finish the active stroke.');
 const g=mesh.geometry,level=levelsFor.get(mesh),state=layersFor.get(mesh);
 require(g?.index&&g.attributes.position.count<=40000&&(!level||level.active===level.levels.length-1)&&!v.geometryShared?.(mesh),'AI_BLOCKED','Use an independent indexed mesh of at most 40,000 vertices at its highest subdivision.');
 const fingerprint=JSON.stringify([v.modelRoot.uuid,id,g.uuid,Array.from(g.attributes.position.array),Array.from(g.index.array),mesh.userData.scultaMask?Array.from(mesh.userData.scultaMask):null,
 level?.active,state?.active,state?Array.from(state.base):null,state?.items.map(({delta,...meta})=>[meta,Array.from(delta)])]);
 return {v,mesh,state,fingerprint};
}
function layerSummary(s){return {active:s.state?.active??null,items:s.state?.items.map(({delta,...meta},index)=>({index,name:meta.name??'Layer '+(index+1),opacity:meta.opacity,locked:!!meta.locked,hasDetail:delta.some(Boolean)}))??[]};}
async function layerQuery(host,{id}){
 const s=layerStage(host,id),token=await tokenOf(s);require(layerStage(host,id).fingerprint===s.fingerprint,'AI_STALE','Layer stack changed during inspection.');return {...layerSummary(s),token};
}
async function layerApply(host,a,granted){
 const s=layerStage(host,a.id);
 const {action}=a;let value;
 const expected={select:'index',rename:'name',opacity:'opacity',lock:'locked',move:'direction'}[action];
 require(['select','rename','opacity','lock','move','add','duplicate','toggleVisibility','splitMask','mirrorX','merge','remove','bake'].includes(action),'AI_INVALID','Unknown native layer action.');
 require(['index','name','opacity','locked','direction'].every(k=>k===expected?Object.hasOwn(a,k):!Object.hasOwn(a,k)),'AI_INVALID','Supply only the action-specific argument.');
 if(expected)value=a[expected];
 // Preview using the native pure layer kernel before any editor mutation. Bake
 // has no kernel call, so check its own constraints here.
 if(action==='bake')require(s.state&&!s.state.items.some(i=>i.locked),'AI_INVALID','Unlock existing layers before baking.');
 else changeLayers(s.state,s.mesh.geometry.attributes.position.array,action,action==='splitMask'?s.mesh.userData.scultaMask:action==='mirrorX'?Uint32Array.from(s.mesh.geometry.index.array):value);
 require(await tokenOf(s)===a.token&&layerStage(host,a.id).fingerprint===s.fingerprint,'AI_STALE','Mesh or layer stack changed; inspect again.');
 granted();s.v.editLayer(action,value);host.checkpoint?.();
 return {...layerSummary({state:layersFor.get(s.mesh)}),undo:action==='select'?'selection only':'native sculpt history item'};
}
function assetWriteArgs(host,a,granted){
 const api=assetHost(host),id=assetId(a.assetId);
 require(isHash(a.revisionId),'AI_INVALID','Supply the expected current immutable head revision.');
 return {api,item:{assetId:id,headRevisionId:a.revisionId},options:{expectedHead:a.revisionId,granted}};
}
function assetWriteSummary(a){return {assetId:a.assetId,headRevisionId:a.headRevisionId,name:a.name,favorite:a.favorite,pinnedRevisionId:a.pinnedRevisionId??null};}
async function assetFavorite(host,a,granted){const {api,item,options}=assetWriteArgs(host,a,granted);require(typeof a.favorite==='boolean','AI_INVALID','Expected a boolean favorite flag.');return assetWriteSummary(await api.updateMetadata(item,{favorite:a.favorite},options));}
async function assetPin(host,a,granted){const {api,item,options}=assetWriteArgs(host,a,granted);require(a.unpin===true?!a.pinRevision:isHash(a.pinRevision),'AI_INVALID','Specify exactly one revision to pin or unpin=true.');return assetWriteSummary(await api.pin(item,a.unpin?null:a.pinRevision,options));}
async function assetRollback(host,a,granted){const {api,item,options}=assetWriteArgs(host,a,granted);require(isHash(a.restoreRevision)&&a.restoreRevision!==a.revisionId,'AI_INVALID','Choose a different immutable revision from asset history.');const result=await api.rollback(item,a.restoreRevision,options);return {...assetWriteSummary(result.asset),restoredFrom:a.restoreRevision};}
function materialStage(host,a){
 const v=idlePreview(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id);
 eligible(v,mesh);require(v.selectedObject===mesh&&v.componentMode==='object','AI_BLOCKED','Select the explicit target in Object mode.');
 const m=mesh.material;require(m&&(m.isMeshStandardMaterial||m.isMeshPhysicalMaterial)&&!Array.isArray(m),'AI_BLOCKED','Choose a single-slot standard or physical material; no implicit material conversion or multiple slots.');
 const changes=Object.fromEntries(Object.entries(a).filter(([k])=>k!=='id'&&k!=='token'));
 require(Object.keys(changes).length>0,'AI_INVALID','Provide at least one material property.');
 const before=v.describeMaterial(),after=updateMaterialSettings(before,changes);
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,m.uuid,m.version,before,changes]);
 return {v,before,after,changes,fingerprint};
}
async function materialPlan(host,a){const s=materialStage(host,a),token=await tokenOf(s);require(materialStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Material changed during preview.');return {before:s.before,after:s.after,token};}
async function materialApply(host,a,granted){const s=materialStage(host,a);require(await tokenOf(s)===a.token&&materialStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Material or selection changed; preview again.');granted();const after=s.v.updateMaterial(s.changes);host.checkpoint?.();return {id:a.id,after,undo:'one native viewport history item'};}
const colorCode={type:'string',pattern:'^#[0-9a-fA-F]{6}$',maxLength:7},unit={type:'number',minimum:0,maximum:1},materialArgs={id:text(),color:colorCode,metalness:unit,roughness:unit,opacity:unit,transparent:{type:'boolean'},emissive:colorCode,emissiveIntensity:{type:'number',minimum:0,maximum:8}};
function keyframeStage(host,a){
 const v=idlePreview(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id);
 eligible(v,mesh);require(mesh===v.selectedObject&&v.componentMode==='object'&&!v.importedMixer&&!v.importedClips?.length&&!v.hasWardrobe&&!v.riggedMeshes?.size&&mesh.material?.isMeshStandardMaterial&&!Array.isArray(mesh.material)&&![...(v.modifierStacks?.values()??[])].some(x=>x.some(m=>m.live)),'AI_BLOCKED','Select a standalone standard-material static mesh without rigs, cloth, imports or live modifiers.');
 const id=mesh.userData.scultaAnimationId??'sculta-'+mesh.uuid;let duplicate=false;
 v.modelRoot.traverse(o=>{if(o!==mesh&&o.userData.scultaAnimationId===id)duplicate=true;});
 require(!duplicate,'AI_BLOCKED','Duplicate animation target ID.');
 for(let p=mesh.parent;p;p=p.parent){require(!p.isMesh&&!p.isBone&&!v.animationTracks.has(p.userData.scultaAnimationId),'AI_BLOCKED','Animated or mesh parent unsupported.');if(p===v.modelRoot)break;}
 const before=structuredClone(v.animationTracks.get(id)??null),pose={position:mesh.position.toArray(),quaternion:mesh.quaternion.toArray(),scale:mesh.scale.toArray()};
 require(Number.isFinite(a.time)&&a.time>=0&&a.time<=3600&&['add','delete'].includes(a.action),'AI_INVALID','Specify add or delete at a finite time from 0 to 3600 seconds.');
 let next;
 if(a.action==='add')next=upsertKeyframe(before??createAnimationTrack(id),{time:a.time,transform:pose});
 else {require(before?.keyframes.some(k=>k.time===a.time),'AI_INVALID','No key at that exact time.');const remaining=before.keyframes.filter(k=>k.time!==a.time);next=remaining.length?createAnimationTrack(id,remaining,before.step):null;}
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,id,mesh.parent.uuid,v.animationCurrentTime,before,pose,a.action,a.time]);
 return {v,mesh,before,next,fingerprint};
}
async function keyframePlan(host,a){const s=keyframeStage(host,a),token=await tokenOf(s);require(keyframeStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Track changed during preview.');return {beforeKeys:s.before?.keyframes.length??0,afterKeys:s.next?.keyframes.length??0,token};}
async function keyframeApply(host,a,granted){const s=keyframeStage(host,a);require(await tokenOf(s)===a.token&&keyframeStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Track, pose or playhead changed; preview again.');granted();const result=applyReviewedObjectTrack(s.v,s.mesh,s.before,s.next);host.checkpoint?.();return {...result,undo:'one native viewport history item'};}
const keyframeArgs={id:text(),action:{type:'string',enum:['add','delete']},time:{type:'number',minimum:0,maximum:3600}};
// Use the actual viewport stroke path with a bounded ordered trajectory. The
// review binds camera, target transform and vertex/normal/mask buffers, so the
// same screen-space path cannot silently affect another view or edited mesh.
function strokeStage(host,a){
 const v=viewFor(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id);eligible(v,mesh);
 require(mesh===v.selectedObject&&v.sculptMode&&v.componentMode==='object'&&!host.busy?.()&&!v.sculptStroke&&!v.shapeDrag&&!v.adaptiveJob&&!v.paint&&!v.retopo&&!v.weights&&!v.animationPlaying&&!v.renderingFilm&&!v.importedClips?.length&&!v.riggedMeshes?.size&&!v.animationTracks?.size&&!v.modifierStacks.get(a.id)?.length,'AI_BLOCKED','Select the static target in Sculpt mode and finish current edits.');
 const g=mesh.geometry,position=g.attributes.position,normal=g.attributes.normal;
 require(g.index&&Number.isSafeInteger(g.index.count)&&g.index.count<=240000&&g.index.count%3===0&&Number.isSafeInteger(position.count)&&position.count<=40000&&position.itemSize===3&&position.array.length===3*position.count&&position.array.every(Number.isFinite)&&(!normal||normal.itemSize===3&&normal.count===position.count&&normal.array.every(Number.isFinite))&&(!mesh.userData.scultaMask||mesh.userData.scultaMask.length===position.count&&mesh.userData.scultaMask.every(n=>Number.isFinite(n)&&n>=0&&n<=1))&&!v.geometryShared?.(mesh)&&!faces.has(mesh)&&!levelsFor.has(mesh)&&!layersFor.has(mesh)&&!regions.has(g)&&!position.isInterleavedBufferAttribute&&!normal?.isInterleavedBufferAttribute,'AI_BLOCKED','Choose an independent static indexed mesh without multires, shape keys, face sets or sculpt layers (40k vertices).');
 require(typeof a.points==='string'&&a.points.length<=8192,'AI_INVALID','Stroke point payload exceeds budget.');let points;try{points=JSON.parse(a.points);}catch{fail('AI_INVALID','Points must be JSON arrays [x,y,pressure].');}
 require(Array.isArray(points)&&points.length>=1&&points.length<=32&&points.every(p=>Array.isArray(p)&&p.length===3&&p.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1)),'AI_INVALID','Supply 1–32 normalized [x,y,pressure] triples.');
 const settings={brush:a.brush,mode:a.mode??'sculpt',radius:a.radius,strength:a.strength,falloff:a.falloff??'smooth',symmetry:a.symmetry?[...a.symmetry]:[],alpha:a.alpha??'round',curve:a.curve??'linear',spacing:a.spacing??.12,rotation:1};
 require(sculptBrushDefinition(settings.brush)&&['sculpt','paint','erase'].includes(settings.mode)&&Number.isFinite(settings.radius)&&settings.radius>=.01&&settings.radius<=100&&Number.isFinite(settings.strength)&&settings.strength>0&&settings.strength<=1&&SCULPT_FALLOFFS.includes(settings.falloff)&&settings.symmetry.every(x=>['x','y','z'].includes(x))&&new Set(settings.symmetry).size===settings.symmetry.length&&['round','ring','ridges','soft'].includes(settings.alpha)&&['soft','linear','firm','smooth'].includes(settings.curve)&&Number.isFinite(settings.spacing)&&settings.spacing>=.05&&settings.spacing<=1,'AI_INVALID','Invalid native sculpt settings.');
 const rect=v.canvas.getBoundingClientRect();require([rect.left,rect.top,rect.width,rect.height].every(Number.isFinite)&&rect.width>0&&rect.height>0,'AI_BLOCKED','Open the viewport.');
 v.camera.updateMatrixWorld();mesh.updateWorldMatrix(true,false);
 const events=points.map(([x,y,pressure])=>({clientX:rect.left+x*rect.width,clientY:rect.top+y*rect.height,pointerType:'pen',pressure,pointerId:-1}));
 const hits=events.map(e=>v.sculptHitFromEvent(e));
 require(hits[0]?.mesh===mesh&&hits.every(h=>h?.mesh===mesh),'AI_INVALID','Every sample must hit the selected mesh in the current viewport.');
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,g.uuid,mesh.matrixWorld.toArray(),v.camera.matrixWorld.toArray(),v.camera.projectionMatrix.toArray(),rect.width,rect.height,Array.from(position.array),normal?Array.from(normal.array):null,Array.from(g.index.array),mesh.userData.scultaMask?Array.from(mesh.userData.scultaMask):null,points,settings]);
 return {v,mesh,events,hits,settings,fingerprint};
}
async function strokePlan(host,a){const s=strokeStage(host,a),token=await tokenOf(s);require(strokeStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Sculpt surface or view changed during preview.');return {hits:s.hits.length,token,settings:s.settings,localPoints:s.hits.map(h=>h.localPoint.toArray())};}
async function strokeApply(host,a,granted){
 const s=strokeStage(host,a);require(await tokenOf(s)===a.token,'AI_STALE','Sculpt surface or view changed; preview again.');
 const current=strokeStage(host,a);require(current.fingerprint===s.fingerprint,'AI_STALE','Sculpt surface changed during validation.');
 granted();const v=current.v,previous=v.sculptSettings,auto=v.onAdaptiveStrokeReady,history=v.sculptUndoHistory.length;
 try{
  // The native UI's optional auto-refine can start a separate asynchronous edit.
  // Turn it off for this single reviewed stroke; restore it in all cases.
  v.onAdaptiveStrokeReady=()=>{};
  v.updateSculptSettings(current.settings);
  v.beginSculptPointer(current.events[0]);require(v.sculptStroke?.meshId===current.mesh.uuid,'AI_BLOCKED','Could not begin a native stroke.');
  for(const event of current.events.slice(1))v.applySculptPointer(event);
  granted();const changed=v.finishSculptPointer();if(changed)host.checkpoint?.();
  return {id:a.id,changed,historyItems:v.sculptUndoHistory.length-history};
 }finally{v.cancelActiveSculptStroke();v.sculptSettings=previous;v.onAdaptiveStrokeReady=auto;}
}
const strokeArgs={id:text(),points:text(8192),brush:{type:'string',enum:SCULPT_BRUSH_LIBRARY.map(b=>b.id)},mode:{type:'string',enum:['sculpt','paint','erase']},radius:{type:'number',minimum:.01,maximum:100},strength:unit,falloff:{type:'string',enum:SCULPT_FALLOFFS},symmetry:{type:'string',enum:['','x','y','z','xy','xz','yz','xyz']},alpha:{type:'string',enum:['round','ring','ridges','soft']},curve:{type:'string',enum:['soft','linear','firm','smooth']},spacing:{type:'number',minimum:.05,maximum:1}};
function rigKeyStage(host,a){
 const v=idlePreview(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id),state=v.riggedMeshes.get(mesh);
 require(mesh===v.selectedObject&&mesh?.isSkinnedMesh&&state&&v.componentMode==='object'&&!v.importedMixer&&!v.importedClips?.length&&!v.hasWardrobe&&!state.springs&&!state.followers?.length,'AI_BLOCKED','Select a native editable rig in Object mode without imported clips, cloth, springs or followers.');
 for(let p=mesh;p;p=p.parent){require(!organization.get(p)?.locked&&p.visible!==false,'AI_BLOCKED','Rig is locked or hidden.');if(p===v.modelRoot)break;}
 const bone=state.bones.get(a.bone);require(bone,'AI_INVALID','Unknown explicit bone ID.');
 require(Number.isFinite(a.time)&&a.time>=0&&a.time<=3600&&['add','delete'].includes(a.action),'AI_INVALID','Specify add or delete at a finite key time.');
 const before=structuredClone(state.tracks.get(a.bone)??null),pose={position:bone.position.toArray(),quaternion:bone.quaternion.toArray(),scale:bone.scale.toArray()};
 let next;
 if(a.action==='add')next=upsertKeyframe(before??createAnimationTrack(a.bone),{time:a.time,transform:pose});
 else{require(before?.keyframes.some(k=>k.time===a.time),'AI_INVALID','No exact key at that time.');const remaining=before.keyframes.filter(k=>k.time!==a.time);next=remaining.length?createAnimationTrack(a.bone,remaining,before.step):null;}
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,a.bone,bone.uuid,state.activeBoneId,v.animationCurrentTime,before,pose,state.rig.bones.map(b=>[b.id,b.parentId]),a.action,a.time]);
 return {v,mesh,state,bone,boneId:a.bone,before,next,fingerprint};
}
async function rigKeyPlan(host,a){const s=rigKeyStage(host,a),token=await tokenOf(s);require(rigKeyStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Rig changed during preview.');return {beforeKeys:s.before?.keyframes.length??0,afterKeys:s.next?.keyframes.length??0,token};}
function installRigKey(state,id,track){if(track)state.tracks.set(id,structuredClone(track));else state.tracks.delete(id);}
export function swapReviewedRigHistory(v,entry){
 const {mesh,state,boneId}=entry,bone=state.bones.get(boneId);
 if(entry.kind==='ai-rig-ik'){
  require(v.riggedMeshes.get(mesh)===state&&v.modelRoot.getObjectByProperty('uuid',mesh.uuid)===mesh&&!v.animationPlaying&&entry.chain.every((b,i)=>state.bones.get(b.userData.scultaBoneId)===b&&JSON.stringify(b.quaternion.toArray())===JSON.stringify(entry.expected[i])),'AI_STALE','IK history no longer matches the live rig.');
  const inverse={...entry,prior:entry.expected,expected:entry.prior,hadEdits:v.hasEdits};entry.chain.forEach((b,i)=>b.quaternion.fromArray(entry.prior[i]));v.updateRigPose(mesh,state);return inverse;
 }
 if(entry.kind==='ai-rig-pose'){
  require(v.riggedMeshes.get(mesh)===state&&v.modelRoot.getObjectByProperty('uuid',mesh.uuid)===mesh&&bone===entry.bone&&!v.animationPlaying&&JSON.stringify(bone.quaternion.toArray())===JSON.stringify(entry.expected),'AI_STALE','Rig pose history no longer matches the target.');
  const inverse={...entry,prior:bone.quaternion.toArray(),expected:entry.prior,hadEdits:v.hasEdits};
  bone.quaternion.fromArray(entry.prior);v.updateRigPose(mesh,state);return inverse;
 }
 require(v.riggedMeshes.get(mesh)===state&&v.modelRoot.getObjectByProperty('uuid',mesh.uuid)===mesh&&bone===entry.bone&&!v.animationPlaying&&JSON.stringify(state.tracks.get(boneId)??null)===JSON.stringify(entry.expected),'AI_STALE','Rig key history no longer matches the live track.');
 const inverse={...entry,prior:structuredClone(state.tracks.get(boneId)??null),expected:structuredClone(entry.prior),hadEdits:v.hasEdits};
 installRigKey(state,boneId,entry.prior);return inverse;
}
async function rigKeyApply(host,a,granted){
 const s=rigKeyStage(host,a);require(await tokenOf(s)===a.token&&rigKeyStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Rig track, pose or playhead changed; preview again.');
 granted();const entry={kind:'ai-rig-key',mesh:s.mesh,state:s.state,bone:s.bone,boneId:a.bone,prior:s.before,expected:s.next,hadEdits:s.v.hasEdits};
 installRigKey(s.state,a.bone,s.next);s.v.editHistory.push(entry);s.v.trimEditHistory();s.v.hasEdits=true;s.v.onAnimationChange(s.v.describeAnimation());publish(s.v);host.checkpoint?.();
 return {id:a.id,bone:a.bone,keys:s.next?.keyframes.length??0,undo:'one viewport history item'};
}
const rigKeyArgs={...keyframeArgs,bone:text()};
function rigPoseStage(host,a){
 const v=idlePreview(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id),state=v.riggedMeshes.get(mesh);
 require(mesh===v.selectedObject&&mesh?.isSkinnedMesh&&state&&v.componentMode==='object'&&!v.importedMixer&&!v.importedClips?.length&&!v.hasWardrobe&&!state.springs&&!state.followers?.length&&!mesh.userData.scultaVolume&&!mesh.userData.scultaVolumes,'AI_BLOCKED','Select an editable native rig without physics, followers, morph correctives or imported clips.');
 for(let p=mesh;p;p=p.parent){require(!organization.get(p)?.locked&&p.visible!==false,'AI_BLOCKED','Rig is locked or hidden.');if(p===v.modelRoot)break;}
 const bone=state.bones.get(a.bone);require(bone,'AI_INVALID','Unknown explicit bone ID.');
 const limit=bone.userData.limit??180;
 require(Number.isFinite(limit)&&limit>=0&&limit<=180&&[a.x,a.y,a.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=360),'AI_INVALID','Invalid bone angles or joint limit.');
 const degrees=[a.x,a.y,a.z].map(n=>Math.min(limit,Math.max(-limit,n))),prior=bone.quaternion.toArray();
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,bone.uuid,a.bone,state.activeBoneId,v.animationCurrentTime,prior,limit,degrees,state.rig.bones.map(b=>[b.id,b.parentId])]);
 return {v,mesh,state,bone,prior,degrees,fingerprint};
}
async function rigPosePlan(host,a){const s=rigPoseStage(host,a),token=await tokenOf(s);require(rigPoseStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Rig pose changed during preview.');return {beforeQuaternion:s.prior,appliedDegrees:s.degrees,token};}
async function rigPoseApply(host,a,granted){
 const s=rigPoseStage(host,a);require(await tokenOf(s)===a.token&&rigPoseStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Rig pose or joint limit changed; preview again.');
 granted();const active=s.state.activeBoneId,entry={kind:'ai-rig-pose',mesh:s.mesh,state:s.state,bone:s.bone,boneId:a.bone,prior:s.prior,hadEdits:s.v.hasEdits};
 try{s.state.activeBoneId=a.bone;s.v.setActiveRigBoneRotation(s.degrees);}
 catch(e){s.bone.quaternion.fromArray(s.prior);s.v.updateRigPose(s.mesh,s.state);throw e;}
 finally{s.state.activeBoneId=active;}
 entry.expected=s.bone.quaternion.toArray();s.v.editHistory.push(entry);s.v.trimEditHistory();s.v.hasEdits=true;publish(s.v);host.checkpoint?.();
 return {id:a.id,bone:a.bone,appliedDegrees:s.degrees,quaternion:entry.expected,undo:'one viewport history item'};
}
const angle={type:'number',minimum:-360,maximum:360},rigPoseArgs={id:text(),bone:text(),x:angle,y:angle,z:angle};
function physicsStage(host,{steps}){
 const v=idlePreview(host),physics=host.context?.aiPhysicsHost?.()??globalThis.__gap7Physics?.host;
 require(physics?.getScene&&physics?.setScene&&!physics.running,'AI_BLOCKED','Pause the native physics panel before previewing a fixed-step edit.');
 require(Number.isSafeInteger(steps)&&steps>=1&&steps<=120,'AI_INVALID','Choose 1–120 fixed steps.');
 const scene=physics.getScene();
 require(scene.bodies.length<=64&&scene.colliders.length<=64&&['constraints','softBodies','cloths','liquids','volumes','fractures','vehicles','ragdolls'].every(k=>!scene[k]?.length),'AI_BLOCKED','This reviewed preview supports a bounded rigid-body scene only, no unsupported solver layers.');
 // Physics uses legacy name matching. Reject any binding into authored editor
 // objects here rather than change an unrelated, animated or locked object.
 const aliases=new Set(scene.bodies.flatMap(b=>[b.id,b.name]).filter(Boolean));let linked=false;
 v.modelRoot.traverse(o=>{if([o.name,o.uuid,o.userData.scultaPhysicsId,o.userData.scultaObjectId].some(id=>aliases.has(id)))linked=true;});
 require(!linked&&!v.meshes,'AI_BLOCKED','Detach viewport object bindings before using reviewed independent physics stepping.');
 const fingerprint=JSON.stringify([v.modelRoot.uuid,scene,steps]);
 require(fingerprint.length<=262144,'AI_BLOCKED','Physics scene exceeds reviewed preview payload budget.');
 return {v,physics,scene,steps,fingerprint};
}
function physicsResult(s){const world=createWorldFromPhysicsScene(s.scene);world.stepN(s.steps);return syncWorldToScene(world,s.scene);}
function physicsSummary(scene){return scene.bodies.filter(b=>b.mode==='dynamic').map(b=>({id:b.id,position:b.position,linearVelocity:b.linearVelocity}));}
async function physicsPlan(host,a){const s=physicsStage(host,a),next=physicsResult(s),token=await tokenOf(s);require(physicsStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Physics scene changed during preview.');return {steps:s.steps,dt:s.scene.fixedDt,dynamicBodies:physicsSummary(next),token};}
async function physicsApply(host,a,granted){
 const s=physicsStage(host,a);require(await tokenOf(s)===a.token&&physicsStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Physics scene changed; preview again.');
 const next=physicsResult(s);granted();
 // Native scene undo stores both authored snapshots. The solver is rebuilt
 // from the current documented positions/velocities (not a running-world cache).
 s.physics.setScene(next,{recordUndo:true,updateInitial:true});host.checkpoint?.();
 return {steps:s.steps,dynamicBodies:physicsSummary(next),undo:'native physics scene undo'};
}
function vfxEmitterStage(host,a){
 const v=idlePreview(host),api=host.context?.aiVfxEditor?.(),asset=api?.getAsset?.();
 require(asset&&api.commit,'AI_BLOCKED','Open the paused VFX workspace and choose an authored effect.');
 const current=asset.emitters.find(e=>e.id===a.id);require(current,'AI_INVALID','Unknown emitter ID.');
 const next=structuredClone(asset),emitter=next.emitters.find(e=>e.id===a.id);
 const edits=Object.keys(a).filter(k=>!['id','token'].includes(k));require(edits.length>0,'AI_INVALID','Supply emitter properties.');
 for(const k of edits){
  const val=a[k];
  if(['enabled','loop'].includes(k)){require(typeof val==='boolean','AI_INVALID','Expected boolean.');emitter[k]=val;}
  else if(k==='rate'){require(Number.isFinite(val)&&val>=0&&val<=20000,'AI_INVALID','Rate outside allowed bounds.');emitter.spawn.rate=val;}
  else if(k==='max'){require(Number.isSafeInteger(val)&&val>=1&&val<=25000,'AI_INVALID','Particle limit outside bounds.');emitter.max=val;}
  else if(k==='delay'||k==='duration'){require(Number.isFinite(val)&&val>=(k==='duration'?.05:0)&&val<=600,'AI_INVALID','Time outside allowed bounds.');emitter[k]=val;}
  else fail('AI_INVALID','Unsupported emitter property.');
 }
 const clean=tidyVfx(next),before=tidyVfx(asset);
 const problems=new Set(vfxProblems(before));require(vfxProblems(clean).every(x=>problems.has(x)),'AI_INVALID','Emitter settings invalidate dependent timeline or materials.');
 const fingerprint=JSON.stringify([v.modelRoot.uuid,before,a.id,edits.map(k=>[k,a[k]])]);
 require(fingerprint.length<=2*1024*1024,'AI_BLOCKED','Effect exceeds reviewed edit budget.');
 return {api,before,current,clean,id:a.id,fingerprint};
}
function vfxEmitterSummary(e){return {id:e.id,name:e.name,enabled:e.enabled,loop:e.loop,max:e.max,delay:e.delay,duration:e.duration,spawn:{rate:e.spawn.rate,perMetre:e.spawn.perMetre,bursts:e.spawn.bursts.length}};}
async function vfxEmitterPlan(host,a){const s=vfxEmitterStage(host,a),token=await tokenOf(s);require(vfxEmitterStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Effect changed during preview.');return {before:vfxEmitterSummary(s.current),after:vfxEmitterSummary(s.clean.emitters.find(e=>e.id===s.id)),token};}
async function vfxEmitterApply(host,a,granted){const s=vfxEmitterStage(host,a);require(await tokenOf(s)===a.token&&vfxEmitterStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Effect or playback changed; preview again.');granted();const changed=s.api.commit(s.clean,'Reviewed emitter '+s.id);return {changed,id:s.id,after:vfxEmitterSummary(s.clean.emitters.find(e=>e.id===s.id)),undo:'native VFX editor undo'};}
const vfxEmitterArgs={id:text(),enabled:{type:'boolean'},loop:{type:'boolean'},rate:{type:'number',minimum:0,maximum:20000},max:int(1,25000),delay:{type:'number',minimum:0,maximum:600},duration:{type:'number',minimum:.05,maximum:600}};
function vfxKeyStage(host,a){
 const v=idlePreview(host),api=host.context?.aiVfxEditor?.(),asset=api?.getAsset?.();
 require(asset&&api.commit,'AI_BLOCKED','Open the paused VFX workspace and choose an authored effect.');
 require(asset.emitters.some(e=>e.id===a.id)&&isVfxAnimatable(a.path)&&Number.isFinite(a.time)&&a.time>=0&&a.time<=asset.duration&&['add','delete'].includes(a.action),'AI_INVALID','Choose a valid animatable emitter property and exact time.');
 const before=tidyVfx(asset),timeline=normalizeVfxTimeline(before.timeline,before),idx=timeline.tracks.findIndex(t=>t.emitter===a.id&&t.path===a.path),old=timeline.tracks[idx];
 let track;
 if(a.action==='add'){
  require(typeof a.value==='string'&&a.value.length<=256,'AI_INVALID','Supply a numeric JSON scalar or vector matching the animated property.');
  let value;try{value=JSON.parse(a.value);}catch{fail('AI_INVALID','Invalid numeric JSON value.');}
  require(Number.isFinite(value)||Array.isArray(value)&&value.length>=1&&value.length<=4&&value.every(Number.isFinite),'AI_INVALID','Invalid key value.');
  let ease;if(a.ease!==undefined){require(typeof a.ease==='string'&&a.ease.length<=128,'AI_INVALID','Ease JSON exceeds budget.');try{ease=JSON.parse(a.ease);}catch{fail('AI_INVALID','Invalid ease JSON.');}require(Array.isArray(ease)&&ease.length===4&&ease.every(n=>Number.isFinite(n)&&n>=0&&n<=1),'AI_INVALID','Ease requires four unit-interval numbers.');}
  track=upsertVfxKey(old??{id:freeVfxId('track',timeline.tracks.map(t=>t.id)),emitter:a.id,path:a.path,keys:[]},{time:a.time,value,...(ease?{ease}:{})});
 }else{require(a.value===undefined&&a.ease===undefined&&old?.keys.some(k=>k.time===a.time),'AI_INVALID','Choose exact existing key; omit value and ease for delete.');const remain=old.keys.filter(k=>k.time!==a.time);track=remain.length?{...old,keys:remain}:null;}
 const tracks=timeline.tracks.slice();if(idx<0)tracks.push(track);else if(track)tracks[idx]=track;else tracks.splice(idx,1);
 const clean={...before,timeline:normalizeVfxTimeline({...timeline,tracks},before)};
 const fingerprint=JSON.stringify([v.modelRoot.uuid,before,a.id,a.path,a.time,a.action,a.value,a.ease]);require(fingerprint.length<=2*1024*1024,'AI_BLOCKED','Effect exceeds reviewed edit budget.');
 return {api,clean,old,track,fingerprint};
}
async function vfxKeyPlan(host,a){const s=vfxKeyStage(host,a),token=await tokenOf(s);require(vfxKeyStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Timeline changed during preview.');return {beforeKeys:s.old?.keys.length??0,afterKeys:s.track?.keys.length??0,token};}
async function vfxKeyApply(host,a,granted){const s=vfxKeyStage(host,a);require(await tokenOf(s)===a.token&&vfxKeyStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Timeline or playback changed; preview again.');granted();return {changed:s.api.commit(s.clean,'Reviewed VFX key '+a.path),keys:s.track?.keys.length??0,undo:'native VFX editor undo'};}
const vfxKeyArgs={id:text(),path:text(96),action:{type:'string',enum:['add','delete']},time:{type:'number',minimum:0,maximum:600},value:text(256),ease:text(128)};
function weightStage(host,a){
 const v=idlePreview(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id),state=v.riggedMeshes.get(mesh);
 require(mesh===v.selectedObject&&mesh?.isSkinnedMesh&&state&&v.componentMode==='object'&&!mesh.userData.scultaVolume&&!mesh.userData.scultaVolumes&&!state.springs&&!state.followers?.length&&!v.importedMixer&&!v.hasWardrobe,'AI_BLOCKED','Choose an editable standalone skinned mesh in Object mode without followers, cloth or corrective volume.');
 for(let p=mesh;p;p=p.parent){require(!organization.get(p)?.locked&&p.visible!==false,'AI_BLOCKED','Rig locked or hidden.');if(p===v.modelRoot)break;}
 const g=mesh.geometry,{position:p,skinIndex:j,skinWeight:w}=g.attributes,count=p?.count;
 require(count>0&&count<=40000&&g.index?.count<=240000&&j?.itemSize===4&&w?.itemSize===4&&j.count===count&&w.count===count&&[p,j,w].every(x=>!x.isInterleavedBufferAttribute&&!x.normalized&&x.array.every(Number.isFinite))&&!v.geometryShared?.(mesh),'AI_BLOCKED','Choose an independent bounded mesh with standard four-slot skin attributes.');
 const ids=state.skeleton.bones.map(b=>b.userData.scultaBoneId),bone=ids.indexOf(a.bone);
 require(bone>=0&&state.bones.has(a.bone)&&ids.length<=256&&new Set(ids).size===ids.length&&j.array.every(x=>Number.isSafeInteger(x)&&x>=0&&x<ids.length)&&w.array.every(x=>x>=0&&x<=1),'AI_INVALID','Invalid explicit bone or weight slots.');
 require([a.x,a.y,a.z,a.radius,a.strength].every(Number.isFinite)&&[a.x,a.y,a.z].every(n=>Math.abs(n)<=1e6)&&a.radius>0&&a.radius<=100&&a.strength>=0&&a.strength<=1&&['add','subtract','replace','smooth'].includes(a.mode),'AI_INVALID','Weight brush requires bounded local-rest coordinates, radius, strength and mode.');
 const limit=a.limit??4;require(Number.isSafeInteger(limit)&&limit>=2&&limit<=4,'AI_INVALID','Influence cap must be 2–4.');
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,g.uuid,ids,Array.from(p.array),Array.from(g.index.array),Array.from(j.array),Array.from(w.array),a.bone,a.x,a.y,a.z,a.radius,a.strength,a.mode,limit]);
 return {v,mesh,state,g,fingerprint,bone,ids,limit,prior:[j.array.slice(),w.array.slice()]};
}
function weightPreview(s,a){
 const copy=s.g.clone();try{
  const center=new Vector3(a.x,a.y,a.z),fallback=fallbackWeightBone(s.bone,s.ids.length,s.ids.indexOf(s.state.rig.rootId));
  const changedVertices=createWeightBrush(copy)(s.bone,center,a.radius,a.strength,a.mode,s.limit,fallback);
  return {changedVertices,after:[copy.attributes.skinIndex.array.slice(),copy.attributes.skinWeight.array.slice()]};
 }finally{copy.dispose();}
}
function installWeights(mesh,weights){const g=mesh.geometry;g.attributes.skinIndex.array.set(weights[0]);g.attributes.skinWeight.array.set(weights[1]);g.attributes.skinIndex.needsUpdate=g.attributes.skinWeight.needsUpdate=true;mesh.computeBoundingSphere();mesh.computeBoundingBox();}
async function weightPlan(host,a){const s=weightStage(host,a),result=weightPreview(s,a),token=await tokenOf(s);require(weightStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Skin weights changed during preview.');return {changedVertices:result.changedVertices,token,coordinates:'mesh-local rest geometry'};}
async function weightApply(host,a,granted){const s=weightStage(host,a);require(await tokenOf(s)===a.token&&weightStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Skin weights or rig changed; preview again.');const result=weightPreview(s,a);granted();if(!result.changedVertices)return {changedVertices:0};
 const entry={kind:'ai-weight-brush',mesh:s.mesh,state:s.state,geometry:s.g,prior:s.prior,expected:result.after,hadEdits:s.v.hasEdits};
 installWeights(s.mesh,result.after);s.v.editHistory.push(entry);s.v.trimEditHistory();s.v.hasEdits=true;publish(s.v);host.checkpoint?.();return {changedVertices:result.changedVertices,undo:'native viewport history'};
}
export function swapReviewedWeightHistory(v,entry){
 const {mesh,geometry:g,state,expected,prior}=entry;
 require(v.riggedMeshes.get(mesh)===state&&mesh.geometry===g&&!v.animationPlaying&&[g.attributes.skinIndex.array,g.attributes.skinWeight.array].every((x,i)=>x.length===expected[i].length&&x.every((n,j)=>n===expected[i][j])),'AI_STALE','Live skin weights no longer match the reviewed edit.');
 const inverse={...entry,prior:expected,expected:prior,hadEdits:v.hasEdits};installWeights(mesh,prior);return inverse;
}
const coord={type:'number',minimum:-1e6,maximum:1e6},weightArgs={id:text(),bone:text(),x:coord,y:coord,z:coord,radius:{type:'number',minimum:.000001,maximum:100},strength:unit,mode:{type:'string',enum:['add','subtract','replace','smooth']},limit:int(2,4)};
function sfxCueStage(host,a){
 const v=idlePreview(host),api=host.context?.aiVfxEditor?.(),asset=api?.getAsset?.();
 require(asset&&api.commit,'AI_BLOCKED','Open a paused VFX editor containing authored SFX cues.');
 const current=asset.sfx?.find(c=>c.id===a.id);require(current,'AI_INVALID','Choose an existing authored cue ID.');
 const keys=Object.keys(a).filter(k=>!['id','token'].includes(k));
 require(keys.length&&keys.every(k=>['gain','pitch','enabled','time','priority'].includes(k)),'AI_INVALID','Supply cue playback properties only; sound source unchanged.');
 const before=tidyVfx(asset),next=structuredClone(before),cue=next.sfx.find(c=>c.id===a.id);
 for(const k of keys){const x=a[k];require(k==='enabled'?typeof x==='boolean':typeof x==='number'&&Number.isFinite(x),'AI_INVALID','Invalid cue property.');cue[k]=x;}
 const clean=tidyVfx(next),after=clean.sfx.find(c=>c.id===a.id);
 const fingerprint=JSON.stringify([v.modelRoot.uuid,before,a.id,keys.map(k=>[k,a[k]])]);require(fingerprint.length<=2*1024*1024,'AI_BLOCKED','Effect exceeds reviewed edit budget.');
 return {api,clean,current,after,fingerprint};
}
async function sfxCuePlan(host,a){const s=sfxCueStage(host,a),token=await tokenOf(s);require(sfxCueStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Sound cue changed during preview.');return {before:s.current,after:s.after,token};}
async function sfxCueApply(host,a,granted){const s=sfxCueStage(host,a);require(await tokenOf(s)===a.token&&sfxCueStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Effect or cue changed; preview again.');granted();return {changed:s.api.commit(s.clean,'Reviewed sound cue '+a.id),after:s.after,undo:'native VFX editor undo'};}
const sfxCueArgs={id:text(),gain:unit,pitch:{type:'number',minimum:.5,maximum:2},time:{type:'number',minimum:0,maximum:600},enabled:{type:'boolean'},priority:{type:'number',minimum:-100,maximum:100}};
function uvStage(host,a){
 const v=idlePreview(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id);eligible(v,mesh);
 require(v.selectedObject===mesh&&v.componentMode==='object'&&!v.animationTracks?.size&&!v.importedClips?.length&&!v.riggedMeshes?.size,'AI_BLOCKED','Select an unanimated independent static mesh in Object mode.');
 const g=mesh.geometry,m=mesh.material,p=g.attributes.position;
 require(g.index&&g.index.count<=120000&&p.count<=60000&&m?.isMeshStandardMaterial&&!Array.isArray(m)&&!['map','normalMap','roughnessMap','metalnessMap','emissiveMap','aoMap','alphaMap','bumpMap','displacementMap','lightMap'].some(k=>m[k])&&!v.modifierStacks.get(a.id)?.length&&!levelsFor.has(mesh)&&!regions.has(g)&&!faces.has(mesh)&&!layersFor.has(mesh)&&!mesh.userData.scultaMask?.some(Boolean),'AI_BLOCKED','Only untextured single-slot indexed meshes without modifiers, masks, face sets, layers or shape keys; no existing maps will be overwritten.');
 require([256,512,1024].includes(a.size),'AI_INVALID','Choose bounded atlas resolution.');
 require(Object.keys(g.attributes).every(k=>['position','normal','uv','color'].includes(k))&&Object.values(g.attributes).every(x=>!x.isInterleavedBufferAttribute&&!x.normalized&&x.array.every(Number.isFinite)),'AI_BLOCKED','Unsupported or nonfinite geometry attributes.');
 mesh.updateWorldMatrix(true,false);
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,g.uuid,mesh.matrixWorld.toArray(),Object.entries(g.attributes).map(([k,x])=>[k,Array.from(x.array)]),Array.from(g.index.array),m.uuid,m.version,m.color.toArray(),m.vertexColors,a.size]);
 return {v,mesh,g,fingerprint};
}
async function uvPlan(host,a){const s=uvStage(host,a),r=nativeAtlas([s.mesh]),token=await tokenOf(s);require(uvStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Mesh changed during atlas preview.');return {islands:r.islands,coverage:Math.round(r.coverage*100),size:a.size,token};}
async function uvApply(host,a,granted){const s=uvStage(host,a);require(await tokenOf(s)===a.token&&uvStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Mesh or material changed; preview again.');require(host.context?.unwrap,'AI_UNAVAILABLE','Native atlas editor unavailable.');granted();const result=host.context.unwrap({target:'selected',size:a.size});return {...result,undo:'native surface history'};}
const uvArgs={id:text(),size:{type:'integer',enum:[256,512,1024]}};
// Queue edits use the mounted render panel, never synthetic button clicks or
// background rendering. Each queued job snapshots validated native settings.
function renderQueueStage(host,a){
 const v=idlePreview(host),api=host.context?.aiRenderPanel?.();
 require(api?.getSettings&&api.applyQueue&&!api.busy,'AI_BLOCKED','Pause the native render workspace first.');
 const current=api.getSettings(),before=restoreRenderQueue(current.queue??[]);
 require(!(current.queue??[]).some(q=>q.status==='rendering'),'AI_BLOCKED','An active render cannot be modified.');
 const after=structuredClone(before),fields=['width','height','samples','bounces','seed','backend','tone','exposure'];
 if(a.action==='add'){
  require(after.length<16&&!Object.hasOwn(a,'jobId'),'AI_INVALID','Queue full or unexpected job ID.');
  const mode=a.mode??'still';require(['still','animation'].includes(mode),'AI_INVALID','Unknown render mode.');
  const overrides=Object.fromEntries(fields.filter(k=>Object.hasOwn(a,k)).map(k=>[k,a[k]]));
  const settings=validateRenderProductionSettings({...current,...overrides});
  require(settings.width*settings.height<=1024*1024&&settings.width*settings.height*settings.samples<=67108864,'AI_INVALID','Reviewed render job exceeds safe pixel/sample budget.');
  if(mode==='animation')require((settings.frameEnd-settings.frameStart+1)*settings.width*settings.height*settings.samples*settings.subframes<=134217728,'AI_INVALID','Reviewed animation job exceeds total frame/sample budget.');
  const id=Math.max(0,...after.map(q=>q.id))+1;require(id<=2147483647,'AI_INVALID','Job ID space exhausted.');
  after.push({id,mode,settings,status:'queued'});
 }else if(a.action==='remove'){
  require(Number.isSafeInteger(a.jobId)&&!Object.hasOwn(a,'mode')&&!fields.some(k=>Object.hasOwn(a,k)),'AI_INVALID','Remove only one explicit job ID.');
  const i=after.findIndex(q=>q.id===a.jobId);require(i>=0&&after[i].status==='queued','AI_INVALID','Only a queued job may be removed.');after.splice(i,1);
 }else fail('AI_INVALID','Choose add or remove.');
 const fingerprint=JSON.stringify([v.modelRoot.uuid,current,a]);require(fingerprint.length<=1048576,'AI_BLOCKED','Queue settings exceed preview budget.');
 // token is not part of the authored plan
 const {token,...request}=a;
 return {api,before,after,fingerprint:JSON.stringify([v.modelRoot.uuid,current,request])};
}
async function renderQueuePlan(host,a){const s=renderQueueStage(host,a),token=await tokenOf(s);require(renderQueueStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Render queue changed during preview.');return {before:s.before,after:s.after,token};}
async function renderQueueApply(host,a,granted){const s=renderQueueStage(host,a);require(await tokenOf(s)===a.token&&renderQueueStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Render queue or authored settings changed; preview again.');granted();s.api.applyQueue(s.after);return {queue:s.after.length,changed:true,scheduled:false};}
const queueArgs={action:{type:'string',enum:['add','remove']},jobId:int(1,2147483647),mode:{type:'string',enum:['still','animation']},width:int(16,1024),height:int(16,1024),samples:int(1,4096),bounces:int(1,32),seed:int(0,2147483647),backend:{type:'string',enum:['cpu','raster']},tone:{type:'string',enum:['aces','reinhard','linear']},exposure:{type:'number',minimum:-16,maximum:16}};
const MAX_PACKAGE=384*1024,MAX_PACKAGE_TEXT=MAX_PACKAGE/3*4;
async function packageExport(host,a,granted){
 const api=assetHost(host);require(isAssetId(a.assetId)&&isHash(a.revisionId),'AI_INVALID','Specify exact local asset and immutable revision.');
 // Export this exact revision only, not the head or a file path.
 const bytes=await api.exportPackage({assetId:a.assetId,revisionId:a.revisionId},{save:false,granted});
 require(bytes instanceof Uint8Array&&bytes.length<=MAX_PACKAGE,'AI_INVALID','Package exceeds bounded MCP response; use local export instead.');
 granted?.();return {assetId:a.assetId,revisionId:a.revisionId,mimeType:'application/octet-stream',encoding:'base64',bytes:bytes.length,data:bytesToBase64(bytes)};
}
async function packageStage(host,a){
 const api=assetHost(host);require(typeof a.data==='string'&&a.data.length<=MAX_PACKAGE_TEXT&&/^[A-Za-z0-9+/]+={0,2}$/.test(a.data),'AI_INVALID','Supply a bounded base64 portable asset package.');
 const bytes=base64ToBytes(a.data);require(bytes.length<=MAX_PACKAGE,'AI_INVALID','Package exceeds MCP budget.');
 const result=await parseAssetPackage(bytes);
 return {api,bytes,result,fingerprint:a.data};
}
async function packagePlan(host,a){const s=await packageStage(host,a),token=await tokenOf(s);return {assetId:s.result.root.assetId,revisionId:s.result.root.revisionId,revisions:s.result.manifests.length,blobs:s.result.blobs.size,bytes:s.bytes.length,token};}
async function packageImport(host,a,granted){const s=await packageStage(host,a);require(await tokenOf(s)===a.token,'AI_STALE','Portable package changed; preview again.');granted();const result=await s.api.importBytes(s.bytes,{granted});return {assetId:result.root.assetId,revisionId:result.root.revisionId,revisions:result.manifests.length,preservedHeads:true};}
function compositorStage(host,a){
 const v=idlePreview(host),api=host.context?.aiRenderPanel?.();
 require(api?.getSettings&&api.applyGraph&&!api.busy,'AI_BLOCKED','Pause native render workspace before editing the graph.');
 require(typeof a.graph==='string'&&a.graph.length<=65536,'AI_INVALID','Supply bounded compositor graph JSON.');
 let raw;try{raw=JSON.parse(a.graph);}catch{fail('AI_INVALID','Invalid compositor graph JSON.');}
 const next=validateCompositorGraph(raw).graph,current=api.getSettings();
 return {api,next,prior:current.graph,fingerprint:JSON.stringify([v.modelRoot.uuid,current,next])};
}
async function compositorPlan(host,a){const s=compositorStage(host,a),token=await tokenOf(s);require(compositorStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Compositor changed during preview.');return {beforeNodes:s.prior?.nodes?.length??0,afterNodes:s.next.nodes.length,output:s.next.output,token};}
async function compositorApply(host,a,granted){const s=compositorStage(host,a);require(await tokenOf(s)===a.token&&compositorStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Compositor or render settings changed; preview again.');granted();const graph=s.api.applyGraph(s.next);return {nodes:graph.nodes.length,output:graph.output,undo:'native compositor graph history'};}
function pgNodeStage(host,a){
 const v=idlePreview(host),api=host.context?.aiProcedural?.();
 require(api?.getGraph&&api.commitReviewed&&!api.reviewBusy,'AI_BLOCKED','Finish procedural editor jobs and modal edits.');
 require(typeof a.params==='string'&&a.params.length<=8192,'AI_INVALID','Supply bounded node parameter JSON.');
 let params;try{params=JSON.parse(a.params);}catch{fail('AI_INVALID','Invalid parameter JSON.');}
 require(params&&typeof params==='object'&&!Array.isArray(params),'AI_INVALID','Parameters must be an object.');
 const graph=api.getGraph(),before=graph.nodes.find(n=>n.id===a.id);
 require(before,'AI_INVALID','No matching procedural node ID.');
 const draft=structuredClone(graph),node=draft.nodes.find(n=>n.id===a.id);
 node.params={...node.params,...params};const next=normalizeGraph(draft,pgRegistry,{allowIncomplete:false});
 const selected=next.nodes.find(n=>n.id===a.id);
 return {api,next,before:before.params,after:selected.params,fingerprint:JSON.stringify([v.modelRoot.uuid,graph,a.id,params])};
}
async function pgNodePlan(host,a){const s=pgNodeStage(host,a),token=await tokenOf(s);require(pgNodeStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Procedural node changed during preview.');return {before:s.before,after:s.after,token};}
async function pgNodeApply(host,a,granted){const s=pgNodeStage(host,a);require(await tokenOf(s)===a.token&&pgNodeStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Procedural graph changed; preview again.');granted();s.api.commitReviewed(s.next);return {id:a.id,params:s.after,undo:'native procedural history'};}
const pgArgs={id:text(),params:text(8192)};
function faceEditStage(host,a){
 const s=componentStage(host,a.id),v=s.v,g=s.g;
 require(v.selectedObject===s.mesh&&!s.mesh.userData.scultaMask?.some(Boolean),'AI_BLOCKED','Select the exact mesh and clear active masks.');
 const mode=a.operation==='bevel'?'edge':'face';
 require(['extrude','inset','bevel'].includes(a.operation)&&v.componentMode===mode&&s.selection[mode]?.length>0&&s.selection[mode].length<=512,'AI_INVALID','Choose 1–512 components of the required type.');
 require(Number.isFinite(a.distance)&&Math.abs(a.distance)>=1e-6&&Math.abs(a.distance)<=100&&(a.operation==='extrude'||a.distance>0),'AI_INVALID','Invalid bounded face or edge operation distance.');
 const fn={extrude:extrudeSelectedFaces,inset:insetSelectedFaces,bevel:bevelSelectedEdges}[a.operation];
 const result=fn(g.attributes.position.array,g.index.array,s.selection[mode],a.distance,g.attributes.uv?.array);
 require(result.indices.length<=300000&&result.positions.length<=300000&&result.positions.every(Number.isFinite),'AI_BLOCKED','Result exceeds native reviewed geometry budget.');
 return {...s,result,fingerprint:JSON.stringify([s.fingerprint,a.operation,a.distance])};
}
async function faceEditPlan(host,a){const s=faceEditStage(host,a),token=await tokenOf(s);require(faceEditStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Component selection changed during preview.');return {beforeTriangles:s.g.index.count/3,afterTriangles:s.result.indices.length/3,afterVertices:s.result.positions.length/3,token};}
async function faceEditApply(host,a,granted){const s=faceEditStage(host,a);require(await tokenOf(s)===a.token&&faceEditStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Geometry or component selection changed; preview again.');granted();const result=a.operation==='bevel'?s.v.applyEdgeBevel(a.distance):s.v.applyFaceOperation(a.operation,a.distance);host.checkpoint?.();return {...result,triangles:s.result.indices.length/3,undo:'native component history'};}
const faceEditArgs={id:text(),operation:{type:'string',enum:['extrude','inset','bevel']},distance:{type:'number',minimum:-100,maximum:100}};
const staticModifiers=['subdivision','solidify','array','decimate','smooth','bevel','mirror',...Object.keys(deformDefaults)];
function modifierStage(host,a){
 const v=idlePreview(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id);eligible(v,mesh);ready(v);
 require(v.selectedObject===mesh&&v.componentMode==='object','AI_BLOCKED','Select exact static mesh in Object mode.');
 const g=mesh.geometry;
 require(g.index&&g.index.count<=300000&&g.attributes.position.count<=100000&&!Array.isArray(mesh.material)&&Object.keys(g.attributes).every(k=>['position','normal','uv'].includes(k))&&Object.values(g.attributes).every(x=>!x.isInterleavedBufferAttribute&&!x.normalized)&&!faces.has(mesh)&&!regions.has(g)&&!levelsFor.has(mesh)&&!layersFor.has(mesh)&&!mesh.userData.scultaMask?.some(Boolean),'AI_BLOCKED','Choose bounded static mesh without masks, sculpt layers, shape keys or face sets.');
 const stack=v.selectedModifierStack();require(stack.length<=16&&stack.every(m=>staticModifiers.includes(m.type)&&!m.live&&!m.target),'AI_BLOCKED','Only bounded static modifier stack; target references and live modifiers excluded.');
 const base=stack.length?v.baseMeshesByObject.get(mesh.uuid):{positions:g.attributes.position.array,indices:g.index.array,uv:g.attributes.uv?.array};
 require(base,'AI_STALE','Modifier base missing.');
 let next,changes;const fields={mirror:['enabled','axis','merge','mergeThreshold'],bevel:['enabled','width','segments','angle'],array:['enabled','count','axis','offset'],subdivision:['enabled','levels'],solidify:['enabled','thickness'],smooth:['enabled','strength','iterations'],decimate:['enabled','ratio'],...Object.fromEntries(Object.entries(deformDefaults).map(([type,values])=>[type,['enabled',...Object.keys(values)]]))};
 if(a.action==='add'){require(staticModifiers.includes(a.type)&&stack.length<16&&!a.modifier&&!a.changes&&a.offset===undefined,'AI_INVALID','Choose static modifier type; add uses native defaults.');next=[...stack,createModifier(a.type,'modifier-'+(v.modifierSequence+1))];}
 else if(a.action==='change'){const m=stack.find(m=>m.id===a.modifier);require(m&&typeof a.changes==='string'&&a.changes.length<=2048&&!a.type&&a.offset===undefined,'AI_INVALID','Choose existing modifier and bounded parameter JSON.');
  try{changes=JSON.parse(a.changes);}catch{fail('AI_INVALID','Invalid modifier parameters.');}
  require(changes&&typeof changes==='object'&&!Array.isArray(changes)&&Object.keys(changes).every(k=>fields[m.type].includes(k))&&Object.values(changes).every(x=>typeof x==='boolean'||typeof x==='string'&&['x','y','z'].includes(x)||typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=100000),'AI_INVALID','Unsupported modifier parameter.');
  next=updateModifier(stack,a.modifier,changes);
 }else if(a.action==='move'){require(stack.some(m=>m.id===a.modifier)&&[-1,1].includes(a.offset)&&!a.type&&!a.changes,'AI_INVALID','Move one existing modifier by one step.');next=moveModifier(stack,a.modifier,a.offset);}
 else if(a.action==='remove'){require(stack.some(m=>m.id===a.modifier)&&!a.type&&!a.changes&&a.offset===undefined,'AI_INVALID','Choose one existing modifier.');next=removeModifier(stack,a.modifier);}
 else if(a.action==='bake'){require(stack.length&&!a.modifier&&!a.type&&!a.changes&&a.offset===undefined,'AI_INVALID','Bake current stack only.');next=[];}
 else fail('AI_INVALID','Unsupported modifier action.');
 const result=a.action==='bake'?{positions:g.attributes.position.array,indices:g.index.array}:evaluateModifierStack(base,next);
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,g.uuid,v.modifierSequence,stack,Array.from(base.positions),Array.from(base.indices),base.uv?Array.from(base.uv):null,Array.from(g.attributes.position.array),Array.from(g.index.array),g.attributes.uv?Array.from(g.attributes.uv.array):null,a.action,a.type,a.modifier,changes,a.offset]);
 return {v,mesh,g,next,result,changes,fingerprint,before:stack};
}
async function modifierPlan(host,a){const s=modifierStage(host,a),token=await tokenOf(s);require(modifierStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Modifier stack changed during preview.');return {before:s.before,after:s.next,beforeTriangles:s.g.index.count/3,afterTriangles:s.result.indices.length/3,token};}
async function modifierApply(host,a,granted){const s=modifierStage(host,a);require(await tokenOf(s)===a.token&&modifierStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Modifier stack or base changed; preview again.');granted();if(a.action==='add')s.v.addModifier(a.type);else if(a.action==='change')s.v.changeModifier(a.modifier,s.changes);else if(a.action==='move')s.v.reorderModifier(a.modifier,a.offset);else if(a.action==='remove')s.v.deleteModifier(a.modifier);else s.v.applyModifiers();host.checkpoint?.();return {stack:s.v.selectedModifierStack(),triangles:s.result.indices.length/3,undo:'native modifier history'};}
const modifierArgs={id:text(),action:{type:'string',enum:['add','change','move','remove','bake']},type:{type:'string',enum:staticModifiers},modifier:text(),changes:text(2048),offset:{type:'integer',enum:[-1,1]}};
function ikStage(host,a){
 const v=idlePreview(host),mesh=v.modelRoot.getObjectByProperty('uuid',a.id),state=v.riggedMeshes.get(mesh);
 require(mesh===v.selectedObject&&mesh?.isSkinnedMesh&&state&&v.componentMode==='object'&&!v.importedMixer&&!v.importedClips?.length&&!v.hasWardrobe&&!state.springs&&!state.followers?.length&&!mesh.userData.scultaVolume&&!mesh.userData.scultaVolumes,'AI_BLOCKED','Select native editable rig without imported clips, cloth or dynamic followers.');
 for(let p=mesh;p;p=p.parent)require(!organization.get(p)?.locked&&p.visible!==false,'AI_BLOCKED','Rig locked or hidden.');
 require(Number.isSafeInteger(a.segments)&&a.segments>=2&&a.segments<=6,'AI_INVALID','Use a two-to-six segment native chain.');
 const chain=[];for(let bone=state.bones.get(a.end);bone?.isBone&&chain.length<=a.segments;bone=bone.parent){require(!bone.userData.scultaFollower&&state.bones.get(bone.userData.scultaBoneId)===bone,'AI_BLOCKED','Follower or unknown chain bone.');chain.unshift(bone);}
 require(chain.length===a.segments+1,'AI_INVALID','Insufficient adjacent rig bones.');
 const target=[a.x,a.y,a.z],pole=[a.poleX??0,a.poleY??0,a.poleZ??1];
 require([...target,...pole].every(n=>Number.isFinite(n)&&Math.abs(n)<=1e6),'AI_INVALID','Invalid root-parent local target or pole.');
 const cone=a.cone??180;require(Number.isFinite(cone)&&cone>=0&&cone<=180&&(chain.length>3||a.cone===undefined),'AI_INVALID','Cone applies only to multi-joint chains.');
 const copies=chain.map(b=>b.clone(false));for(let i=1;i<copies.length;i++)copies[i-1].add(copies[i]);
 const cones=copies.slice(0,-1).map(b=>{const rest=state.rig.bones.find(x=>x.id===b.userData.scultaBoneId)?.restTransform.quaternion;return rest?{rest:new Quaternion().fromArray(rest),max:cone}:undefined;});
 const result=chain.length===3?solveNativeLimb(copies,target,pole):solveNativeChain(copies,target,cones);
 const prior=chain.map(b=>b.quaternion.toArray()),next=copies.map(b=>b.quaternion.toArray());
 require(next.every(q=>q.every(Number.isFinite))&&Number.isFinite(result.error),'AI_INVALID','Solver produced invalid pose.');
 const fingerprint=JSON.stringify([v.modelRoot.uuid,mesh.uuid,state.activeBoneId,v.animationCurrentTime,chain.map(b=>[b.uuid,b.parent?.uuid,b.position.toArray(),b.quaternion.toArray(),b.scale.toArray(),b.userData.limit]),state.rig.bones,target,pole,cone]);
 return {v,mesh,state,chain,prior,next,result,fingerprint};
}
async function ikPlan(host,a){const s=ikStage(host,a),token=await tokenOf(s);require(ikStage(host,a).fingerprint===s.fingerprint,'AI_STALE','IK pose or chain changed during preview.');return {error:s.result.error,target:s.result.target,chain:s.chain.map(b=>b.userData.scultaBoneId),token};}
async function ikApply(host,a,granted){const s=ikStage(host,a);require(await tokenOf(s)===a.token&&ikStage(host,a).fingerprint===s.fingerprint,'AI_STALE','IK chain pose or limits changed; preview again.');granted();
 const entry={kind:'ai-rig-ik',mesh:s.mesh,state:s.state,chain:s.chain,prior:s.prior,expected:s.next,hadEdits:s.v.hasEdits};
 s.chain.forEach((bone,i)=>bone.quaternion.fromArray(s.next[i]));s.v.updateRigPose(s.mesh,s.state);s.v.editHistory.push(entry);s.v.trimEditHistory();s.v.hasEdits=true;publish(s.v);host.checkpoint?.();return {target:s.result.target,error:s.result.error,undo:'native rig history'};
}
const ikCoord={type:'number',minimum:-1e6,maximum:1e6},ikArgs={id:text(),end:text(),segments:int(2,6),x:ikCoord,y:ikCoord,z:ikCoord,poleX:ikCoord,poleY:ikCoord,poleZ:ikCoord,cone:{type:'number',minimum:0,maximum:180}};
function exportPreflight(host,a){
 const v=idlePreview(host);
 require(['glb','fbx','binaryfbx','roblox'].includes(a.format)&&(!a.clip||['binaryfbx','roblox'].includes(a.format)),'AI_INVALID','Choose supported preflight format and optional compatible clip.');
 // Native report computes bounds and render/export tracks but does not
 // generate external files. Restrict returned metadata to paginated strings.
 const report=nativeExportPreflight(v,a.format,a.clip??'',false),limit=a.limit??100,offset=a.offset??0;
 require(Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&Number.isSafeInteger(offset)&&offset>=0,'AI_INVALID','Invalid report page.');
 const page=rows=>rows.slice(offset,offset+limit).map(s=>String(s).slice(0,1000));
 return {format:a.format,ok:report.errors.length===0,errorCount:report.errors.length,warningCount:report.warnings.length,rowCount:report.rows.length,errors:page(report.errors),warnings:page(report.warnings),rows:page(report.rows),clips:(report.animations??[]).slice(offset,offset+limit).map(c=>({name:c.name.slice(0,160),duration:c.duration,tracks:c.tracks.length})),studioVerified:false};
}
function physicsBodyStage(host,a){
 // Reuse the exact scope guard for a bounded independent live rigid document.
 const s=physicsStage(host,{steps:1}),scene=structuredClone(s.scene),body=scene.bodies.find(b=>b.id===a.id);
 require(body&&a.id&&scene.colliders.every(c=>c.bodyId!==a.id),'AI_BLOCKED','Choose an independent native rigid body without separate collider records.');
 const keys=Object.keys(a).filter(k=>!['id','token'].includes(k));require(keys.length,'AI_INVALID','Supply native body collision properties.');
 require(keys.every(k=>['shape','radius','sizeX','sizeY','sizeZ','mass','friction','restitution','group','mask'].includes(k)),'AI_INVALID','Unsupported body property.');
 if(Object.hasOwn(a,'shape'))require(['box','sphere'].includes(a.shape),'AI_INVALID','Native live solver supports box and sphere.');
 const shape=a.shape??body.shape??'box';
 if(shape==='sphere'){
  require(!['sizeX','sizeY','sizeZ'].some(k=>Object.hasOwn(a,k)),'AI_INVALID','Sphere uses radius, not box sizes.');
  if(a.radius!==undefined){require(Number.isFinite(a.radius)&&a.radius>=.001&&a.radius<=1000,'AI_INVALID','Radius outside bounded range.');body.radius=a.radius;delete body.size;delete body.halfExtents;}
  require(Number.isFinite(body.radius)&&body.radius>0,'AI_INVALID','Supply sphere radius.');
 }else{
  require(a.radius===undefined,'AI_INVALID','Box uses dimensions, not radius.');
  const source=body.size??body.halfExtents?.map(x=>2*x)??[1,1,1],size=['sizeX','sizeY','sizeZ'].map((key,i)=>a[key]??source[i]);
  require(size.every(n=>Number.isFinite(n)&&n>=.001&&n<=2000),'AI_INVALID','Invalid full box dimensions.');body.size=size;delete body.halfExtents;delete body.radius;
 }
 body.shape=shape;
 for(const k of ['mass','friction','restitution','group','mask'])if(a[k]!==undefined)body[k]=a[k];
 require((body.mass??1)>0&&(body.mass??1)<=1e6&&[body.mass??1,body.friction??.5,body.restitution??0].every(Number.isFinite)&&(body.friction??.5)>=0&&(body.friction??.5)<=10&&(body.restitution??0)>=0&&(body.restitution??0)<=1&&[body.group??1,body.mask??65535].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=0xffffffff),'AI_INVALID','Invalid mass, friction, restitution or collision filter.');
 const world=createWorldFromPhysicsScene(scene),after=world.snapshot().bodies.find(b=>b.id===a.id);
 return {...s,scene,after,prior:s.scene.bodies.find(b=>b.id===a.id),fingerprint:JSON.stringify([s.fingerprint,keys.map(k=>[k,a[k]])])};
}
async function physicsBodyPlan(host,a){const s=physicsBodyStage(host,a),token=await tokenOf(s);require(physicsBodyStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Physics body changed during preview.');return {before:s.prior,after:s.after,token};}
async function physicsBodyApply(host,a,granted){const s=physicsBodyStage(host,a);require(await tokenOf(s)===a.token&&physicsBodyStage(host,a).fingerprint===s.fingerprint,'AI_STALE','Physics body changed; preview again.');granted();s.physics.setScene(s.scene,{recordUndo:true,updateInitial:true});host.checkpoint?.();return {body:s.after,undo:'native physics scene undo'};}
const bodySize={type:'number',minimum:.001,maximum:2000},physicsBodyArgs={id:text(),shape:{type:'string',enum:['box','sphere']},radius:{type:'number',minimum:.001,maximum:1000},sizeX:bodySize,sizeY:bodySize,sizeZ:bodySize,mass:{type:'number',minimum:.000001,maximum:1000000},friction:{type:'number',minimum:0,maximum:10},restitution:unit,group:int(0,4294967295),mask:int(0,4294967295)};
const tool=(name,description,read,properties,required,run)=>({name,description,read,properties,required,run});
export const tools=[
 tool('ai_physics_body_plan','Preview actual native rigid solver body collision shape, dimensions, mass, friction, restitution and collision filter. Independent paused box/sphere body only.',true,physicsBodyArgs,['id'],physicsBodyPlan),
 tool('ai_physics_body_apply','Apply reviewed exact native box/sphere body collision properties to document and solver, with physics scene undo. No unsupported collider or constraint claims.',false,{...physicsBodyArgs,token:digest},['id','token'],physicsBodyApply),
 tool('ai_export_preflight','Inspect actual native GLB, ASCII/binary FBX or Roblox scene preflight checks, geometry/material/animation warnings, without exporting or claiming Studio import.',true,{format:{type:'string',enum:['glb','fbx','binaryfbx','roblox']},clip:text(),offset:int(0,1000000),limit:int(1,100)},['format'],exportPreflight),
 tool('ai_ik_plan','Preview actual native two-to-six segment IK on isolated bone chain using root-parent local target, optional two-bone pole or multijoint cone.',true,ikArgs,['id','end','segments','x','y','z'],ikPlan),
 tool('ai_ik_apply','Apply reviewed exact native IK pose and joint-limit residual, with native atomic rig history and unchanged active bone.',false,{...ikArgs,token:digest},['id','end','segments','x','y','z','token'],ikApply),
 tool('ai_modifier_plan','Preview native static modifier stack add/change/reorder/remove/bake on explicit selected mesh, including evaluated triangle count.',true,modifierArgs,['id','action'],modifierPlan),
 tool('ai_modifier_apply','Apply exact reviewed native static modifier change with existing modifier history. Live target links excluded.',false,{...modifierArgs,token:digest},['id','action','token'],modifierApply),
 tool('ai_face_edit_plan','Preview native face extrude/inset or edge bevel on explicit selected components with bounded topology result.',true,faceEditArgs,['id','operation','distance'],faceEditPlan),
 tool('ai_face_edit_apply','Apply exact reviewed face extrusion/inset or edge bevel using native component undo history.',false,{...faceEditArgs,token:digest},['id','operation','distance','token'],faceEditApply),
 tool('ai_procedural_node_plan','Preview typed parameter edits to one exact node of the current complete procedural graph; native graph validation, no geometry mutation.',true,pgArgs,['id','params'],pgNodePlan),
 tool('ai_procedural_node_apply','Apply reviewed exact procedural node parameter changes via native editor undo, retaining all other nodes and connections.',false,{...pgArgs,token:digest},['id','params','token'],pgNodeApply),
 tool('ai_compositor_plan','Validate full typed compositor graph against native node socket types, budgets and cycles without editing the workspace.',true,{graph:text(65536)},['graph'],compositorPlan),
 tool('ai_compositor_apply','Install exact reviewed compositor graph via native graph undo/redo history; does not trigger rendering.',false,{graph:text(65536),token:digest},['graph','token'],compositorApply),
 tool('ai_asset_package_export','Export exact local immutable portable asset package with pinned dependencies as bounded base64 bytes. No file write or upload.',false,{assetId:text(),revisionId:digest},['assetId','revisionId'],packageExport),
 tool('ai_asset_package_plan','Inspect bounded provided portable asset package with hash and dependency validation, no file access or library mutation.',true,{data:text(MAX_PACKAGE_TEXT)},['data'],packagePlan),
 tool('ai_asset_package_import','Import exact reviewed portable package in a native atomic local library transaction, preserving existing heads and verifying content. No scene replacement.',false,{data:text(MAX_PACKAGE_TEXT),token:digest},['data','token'],packageImport),
 tool('ai_render_queue_plan','Preview native production render queue addition with bounded job settings or removal of a specific queued job. Does not start rendering.',true,queueArgs,['action'],renderQueuePlan),
 tool('ai_render_queue_apply','Apply exact reviewed production render queue changes to the live panel and persisted project settings. Never starts the queue.',false,{...queueArgs,token:digest},['action','token'],renderQueueApply),
 tool('ai_uv_atlas_plan','Preview real native UV atlas island layout and coverage on explicit untextured selected static mesh; no mutation.',true,uvArgs,['id','size'],uvPlan),
 tool('ai_uv_atlas_apply','Bake native UV atlas and existing base color on reviewed explicit unchanged untextured static mesh, preserving native surface undo.',false,{...uvArgs,token:digest},['id','size','token'],uvApply),
 tool('ai_sfx_cue_plan','Preview existing authored sound cue gain, pitch, time, priority or enabled setting; no sound generation, playback or source replacement.',true,sfxCueArgs,['id'],sfxCuePlan),
 tool('ai_sfx_cue_apply','Apply reviewed authored cue playback settings via native VFX history while retaining its sound source. Does not audition or generate sound.',false,{...sfxCueArgs,token:digest},['id','token'],sfxCueApply),
 tool('ai_weight_brush_plan','Preview native skin weight brush on clone using explicit editable bone ID and mesh-local rest XYZ center. Bounded radius, strength, mode and influence limit.',true,weightArgs,['id','bone','x','y','z','radius','strength','mode'],weightPlan),
 tool('ai_weight_brush_apply','Apply reviewed exact native weight brush result on unchanged rig and skin buffers, with native undo/redo.',false,{...weightArgs,token:digest},['id','bone','x','y','z','radius','strength','mode','token'],weightApply),
 tool('ai_vfx_key_plan','Preview native VFX timeline key add/replace/delete for one explicit emitter animatable setting. JSON numeric value, optional four-number easing.',true,vfxKeyArgs,['id','path','action','time'],vfxKeyPlan),
 tool('ai_vfx_key_apply','Apply reviewed VFX timeline parameter key via native live editor undo/redo, validating emitter setting ranges and exact authored document digest.',false,{...vfxKeyArgs,token:digest},['id','path','action','time','token'],vfxKeyApply),
 tool('ai_vfx_emitter_plan','Preview explicit native VFX emitter enable, loop, rate, particle cap and duration changes on a paused open effect. No document mutation.',true,vfxEmitterArgs,['id'],vfxEmitterPlan),
 tool('ai_vfx_emitter_apply','Apply reviewed exact effect emitter property change through the live VFX editor native undo/redo history.',false,{...vfxEmitterArgs,token:digest},['id','token'],vfxEmitterApply),
 tool('ai_physics_step_plan','Preview 1–120 actual fixed rigid-body solver steps from the current independent physics document without mutating it. Paused scene only; excludes bound viewport objects and unsupported subsystems.',true,{steps:int(1,120)},['steps'],physicsPlan),
 tool('ai_physics_step_apply','Install the exact reviewed rigid-body simulation snapshot using native physics scene undo/redo; does not continue a running solver cache.',false,{steps:int(1,120),token:digest},['steps','token'],physicsApply),
 tool('ai_rig_pose_plan','Preview explicit native bone pose using real joint limits; returns clamped XYZ degrees without changing the selected bone.',true,rigPoseArgs,['id','bone','x','y','z'],rigPosePlan),
 tool('ai_rig_pose_apply','Apply reviewed explicit native bone rotation with native undo and unchanged active bone.',false,{...rigPoseArgs,token:digest},['id','bone','x','y','z','token'],rigPoseApply),
 tool('ai_rig_key_plan','Preview recording or deleting exact native bone key at reviewed pose/time; no unrelated track mutation.',true,rigKeyArgs,['id','bone','action','time'],rigKeyPlan),
 tool('ai_rig_key_apply','Apply reviewed edit of an explicit native rig bone key; keep other tracks and current pose and use native undo.',false,{...rigKeyArgs,token:digest},['id','bone','action','time','token'],rigKeyApply),
 tool('ai_stroke_plan','Preview bounded 1–32 native sculpt/mask pressure samples on explicit selected static mesh. Points JSON normalized [x,y,pressure] triples; all hit real surface.',true,strokeArgs,['id','points','brush','radius','strength'],strokePlan),
 tool('ai_stroke_apply','Apply reviewed exact native multi-dab sculpt or mask stroke with camera and geometry staleness checks, one sculpt history item and restored brush settings.',false,{...strokeArgs,token:digest},['id','points','brush','radius','strength','token'],strokeApply),
 tool('ai_keyframe_plan','Preview recording current object transform or deleting exact native object keyframe; leaves unrelated keys and pose untouched.',true,keyframeArgs,['id','action','time'],keyframePlan),
 tool('ai_keyframe_apply','Apply reviewed object key add/replace/delete on exact track, pose and playhead with native undo history.',false,{...keyframeArgs,token:digest},['id','action','time','token'],keyframeApply),
 tool('ai_material_plan','Preview native single-slot PBR material properties on the explicit selected object without conversion, texture replacement or mutation.',true,materialArgs,['id'],materialPlan),
 tool('ai_material_apply','Apply reviewed native PBR material property changes on unchanged explicit selected object; uses native material history.',false,{...materialArgs,token:digest},['id','token'],materialApply),
 tool('ai_asset_favorite','Set local favorite flag for an explicit asset at the exact expected immutable head. Reviewed IndexedDB transaction; no cloud or scene edit.',false,{assetId:text(),revisionId:digest,favorite:{type:'boolean'}},['assetId','revisionId','favorite'],assetFavorite),
 tool('ai_asset_pin','Pin a historical immutable asset revision for local use, or explicitly unpin. Reviewed transaction at expected head.',false,{assetId:text(),revisionId:digest,pinRevision:digest,unpin:{type:'boolean'}},['assetId','revisionId'],assetPin),
 tool('ai_asset_rollback','Restore an earlier revision as a new immutable child revision at the expected current head. Previous revisions retained; reviewed local transaction.',false,{assetId:text(),revisionId:digest,restoreRevision:digest},['assetId','revisionId','restoreRevision'],assetRollback),
 tool('ai_layer_query','Inspect the actual selected sculpt mesh layer stack and return a digest without leaking raw sculpt buffers.',true,{id:text()},['id'],layerQuery),
 tool('ai_layer_apply','Apply a reviewed native sculpt-layer action to the inspected explicit selected mesh. Uses existing sculpt history.',false,{id:text(),token:digest,action:{type:'string',enum:['select','rename','opacity','lock','move','add','duplicate','toggleVisibility','splitMask','mirrorX','merge','remove','bake']},index:int(0,7),name:text(32),opacity:{type:'number',minimum:0,maximum:1},locked:{type:'boolean'},direction:{type:'integer',enum:[-1,1]}},['id','token','action'],layerApply),
 tool('ai_component_query','Inspect bounded explicit vertex, edge or face IDs on an independent static mesh UUID; return geometry/selection digest.',true,{id:text(),mode:componentMode,offset:int(0,1000000),limit:int(1,100)},['id','mode'],componentQuery),
 tool('ai_component_select','Select a bounded list of explicit component IDs in the real editor using the current inspection digest. Requires review.',false,{id:text(),mode:componentMode,ids:text(8192),token:digest},['id','mode','ids','token'],componentSelect),
 tool('ai_model_plan','Preview a native safe mesh editing operation on the selected explicit UUID and component IDs; returns exact reviewed digest.',true,modelArgs,['id','operation'],modelPlan),
 tool('ai_model_apply','Run a previously previewed native mesh operation on the unchanged target and component selection, with one native undo item.',false,{...modelArgs,token:digest},['id','operation','token'],modelApply),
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
