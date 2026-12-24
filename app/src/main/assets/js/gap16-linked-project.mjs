// External saved project geometry is a pinned, local inert source. No script
// execution, recursive dependency resolution or remote fetch.
import {unpackProject} from './project-core.mjs';
import {readProjectBundle,sha256} from './gap16-storage.mjs';
import {base64ToBytes} from './core.mjs';
import {validateImport} from './gap15-interchange.mjs';
import {verifyBytes} from './preflight.mjs';
import {sceneMetadataFor,validateLinkedProject} from './gap16-scene.mjs';
import {packSharedMesh,prepareSharedMesh,installSharedMesh,installSharedMeshes} from './gap16-mesh.mjs';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
const MAX_BYTES=25*1024*1024,STORE_BYTES=64*1024*1024,MAX_SOURCES=12;
const stableId=v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,128}$/.test(v);
export async function inspectExternalProject(input,{bundle=false}={}){
 if(!(input instanceof Uint8Array)||!input.length||input.length>MAX_BYTES)throw Error('Invalid external saved project size.');
 const bytes=input.slice(),projectBytes=bundle?(await readProjectBundle(bytes,{limitBytes:MAX_BYTES,allowPins:false})).projectBytes:bytes;
 const decoded=unpackProject(projectBytes),{project}=decoded;
 if(!stableId(project.id))throw Error('External project lacks a stable identity.');
 if(project.rigs?.length||project.animationTracks?.length||project.stripDraft)throw Error('Use a saved static external project without rig or animation edits.');
 const scene=decoded.bytes??(project.sceneSnapshot?base64ToBytes(project.sceneSnapshot.data):null);
 if(!scene)throw Error('External project needs a baked scene snapshot; scripts are not executed.');
 const report=validateImport(scene,'external-project.glb',{maxVertices:160000,maxTriangles:160000,maxNodes:500,maxBytes:MAX_BYTES,maxTexturePixels:4*1024*1024,maxDecodedBytes:32*1024*1024});
 const doc=verifyBytes(scene,'glb');
 if(report.skins||report.animations||doc.nodes.some(n=>n.extras?.scultaSceneManagement?.linkedProject))throw Error('Animated or recursively linked source projects are unsupported.');
 const candidates=[],seen=new Set(),groups=[];
 for(const [index,node] of doc.nodes.entries()){
   const meta=node.extras?.scultaSceneManagement,id=meta?.id;
   if(!stableId(id))continue;
   if(seen.has(id))throw Error('Duplicate stable object ID in external project.');
   seen.add(id);
   const primitive=doc.meshes?.[node.mesh]?.primitives;
   if(primitive?.length===1&&primitive[0].indices!==undefined&&(primitive[0].mode??4)===4&&!primitive[0].targets?.length&&
      node.skin===undefined&&!node.children?.length&&!['scultaModifiers','scultaMask','scultaFace','scultaCage','scultaLayers','scultaLevels','scultaRegions','scultaWardrobe'].some(k=>Object.hasOwn(node.extras??{},k)))
    candidates.push({id,index,label:String(node.name||id).slice(0,120)});
 }
 const meshIndices=new Set(candidates.map(c=>c.index));
 for(const [index,node] of doc.nodes.entries()){
   const id=node.extras?.scultaSceneManagement?.id;
   if(!stableId(id)||node.mesh!==undefined||!node.children?.length)continue;
   const children=[],stack=[...node.children];let valid=true;
   while(stack.length){const i=stack.pop(),child=doc.nodes[i];
     if(child.mesh!==undefined){if(!meshIndices.has(i)){valid=false;break;}children.push(i);}
     else if(child.camera!==undefined||child.skin!==undefined||child.extensions?.KHR_lights_punctual){valid=false;break;}
     stack.push(...(child.children??[]));
   }
   if(valid&&children.length&&children.length<=32)groups.push({id,index,label:String(node.name||id).slice(0,120),meshIds:children.map(i=>candidates.find(c=>c.index===i).id)});
 }
 if(!candidates.length)throw Error('No compatible static indexed external meshes with stable IDs. Save source project using current Sculta first.');
 return {bytes,scene,projectId:project.id,label:project.name,sha256:await sha256(bytes),byteLength:bytes.length,bundle,candidates,groups};
}
export function externalPinsInProject(projectBytes){
 const decoded=unpackProject(projectBytes),project=decoded.project;
 const scene=decoded.bytes??(project.sceneSnapshot?base64ToBytes(project.sceneSnapshot.data):null);
 if(!scene)return [];
 const doc=verifyBytes(scene,'glb'),refs=[];
 for(const node of doc.nodes??[]){
  const pin=node.extras?.scultaSceneManagement?.linkedProject;
  if(pin==null)continue;
  const ref=validateLinkedProject(pin);
  if(ref.projectId===project.id)throw Error('External project self-reference.');
  refs.push(ref);
 }
 return refs;
}
export async function gatherExternalPins(projectBytes,read){
 const refs=externalPinsInProject(projectBytes),unique=new Map();
 for(const ref of refs){
  const old=unique.get(ref.sha256);
  if(old){if(old.projectId!==ref.projectId||old.bytes.length!==ref.byteLength)throw Error('Conflicting external project pins.');continue;}
  const entry=await read(ref.sha256);
  if(!entry||await externalProjectStatus(ref,()=>entry)!=='available')throw Error('Missing or changed external project source '+ref.label+'. Reimport the exact source before bundling.');
  unique.set(ref.sha256,{projectId:ref.projectId,bytes:entry.bytes,sha256:ref.sha256,bundle:entry.bundle});
 }
 return [...unique.values()];
}
export async function preparePortablePins(projectBytes,pins){
 const refs=externalPinsInProject(projectBytes),records=[];
 if(!Array.isArray(pins)||pins.length>MAX_SOURCES)throw Error('Invalid portable external project pins.');
 const required=new Map();
 for(const ref of refs){const prior=required.get(ref.sha256)??[];prior.push(ref);required.set(ref.sha256,prior);}
 const seen=new Set();
 for(const pin of pins){
  const matches=required.get(pin.sha256);if(!matches?.length||seen.has(pin.sha256))throw Error('Unexpected external project pin in bundle.');
  const record=await inspectExternalProject(pin.bytes,{bundle:pin.bundle});
  if(record.sha256!==pin.sha256||record.projectId!==pin.projectId||matches.some(ref=>ref.projectId!==record.projectId||ref.byteLength!==record.byteLength||!record.candidates.some(c=>c.id===ref.objectId)))
    throw Error('External project pin does not match the linked source identity.');
  records.push(record);seen.add(pin.sha256);
 }
 // Legacy bundles can omit all source pins; baked local meshes remain usable.
 // New portable bundles require all references to avoid silent partial recovery.
 if(pins.length&&[...required.keys()].some(hash=>!seen.has(hash)))throw Error('Portable bundle missing required external source pin.');
 return records;
}
function disposeTree(root){
 const geometry=new Set(),materials=new Set(),textures=new Set();
 root.traverse(o=>{if(o.geometry)geometry.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])if(m){materials.add(m);for(const v of Object.values(m))if(v?.isTexture)textures.add(v);}});
 for(const g of geometry)g.dispose();for(const m of materials)m.dispose();for(const t of textures)t.dispose();
}
export async function extractExternalMesh(record,objectId,loader=new GLTFLoader()){
 const candidate=record.candidates.find(row=>row.id===objectId);
 if(!candidate)throw Error('External project object ID unavailable.');
 const buffer=record.scene.buffer.slice(record.scene.byteOffset,record.scene.byteOffset+record.scene.byteLength);
 const gltf=await new Promise((ok,fail)=>loader.parse(buffer,'',ok,fail));
 const matches=[];gltf.scene.traverse(o=>{if(gltf.parser.associations.get(o)?.nodes===candidate.index&&o.isMesh&&!o.isSkinnedMesh)matches.push(o);});
 if(matches.length!==1){disposeTree(gltf.scene);throw Error('External mesh did not decode uniquely.');}
 return {mesh:matches[0],root:gltf.scene,dispose:()=>disposeTree(gltf.scene)};
}
const plans=new WeakMap();
export async function extractExternalHierarchy(record,groupId,loader=new GLTFLoader()){
 const candidate=record.groups?.find(row=>row.id===groupId);
 if(!candidate)throw Error('Compatible external project group unavailable.');
 const buffer=record.scene.buffer.slice(record.scene.byteOffset,record.scene.byteOffset+record.scene.byteLength);
 const gltf=await new Promise((ok,fail)=>loader.parse(buffer,'',ok,fail));
 let group;const meshes=[];
 const allowed=new Map(record.candidates.filter(c=>candidate.meshIds.includes(c.id)).map(c=>[c.index,c.id]));
 gltf.scene.traverse(o=>{
  const index=gltf.parser.associations.get(o)?.nodes;
  if(index===candidate.index)group=o;
  if(o.isMesh&&allowed.has(index))meshes.push({mesh:o,id:allowed.get(index)});
 });
 if(!group||group.isMesh||meshes.length!==candidate.meshIds.length){disposeTree(gltf.scene);throw Error('External hierarchy did not decode uniquely.');}
 return {group,meshes,dispose:()=>disposeTree(gltf.scene)};
}
function relativePaths(root){
 if(!root||root.isMesh||root.isBone)throw Error('Select a static hierarchy group.');
 const result=new Map(),stack=[{node:root,path:[]}];
 while(stack.length){
  const {node,path}=stack.pop();
  if(node.isMesh){
   const key=JSON.stringify(path);
   if(result.has(key))throw Error('Duplicate or ambiguous hierarchy path.');
   if(result.size>=32||node.children?.length||node.isSkinnedMesh||node.isInstancedMesh)throw Error('Unsupported or oversized hierarchy.');
   result.set(key,node);continue;
  }
  if(node.isBone||node.isLight||node.isCamera)throw Error('Unsupported hierarchy child.');
  const names=new Set();
  for(const child of node.children??[]){
   if(child.userData?.componentOverlay)continue;
   if(!child.name||names.has(child.name))throw Error('Duplicate or ambiguous hierarchy path.');
   names.add(child.name);stack.push({node:child,path:[...path,child.name]});
  }
 }
 if(!result.size)throw Error('No compatible hierarchy meshes.');
 return result;
}
export function matchExternalHierarchy(target,source,sourceMeshes){
 const targets=relativePaths(target),sources=relativePaths(source);
 if(targets.size!==sources.size||!Array.isArray(sourceMeshes)||sourceMeshes.length!==sources.size||new Set(sourceMeshes.map(row=>row.id)).size!==sources.size)throw Error('External hierarchy path count mismatch.');
 const mapping=[];
 for(const [path,mesh] of targets){
  const sourceMesh=sources.get(path),reference=sourceMeshes.find(row=>row.mesh===sourceMesh);
  // Matching requires unambiguous relative names; existing pins additionally
  // enforce stable source object identity against an unrelated replacement.
  if(!sourceMesh||!reference||!stableId(reference.id))throw Error('Missing compatible external hierarchy path.');
  mapping.push({path,target:mesh,source:sourceMesh,id:reference.id});
 }
 return mapping;
}
const hierarchyPlans=new WeakMap();
export async function planExternalHierarchyLink(view,target,source,sourceMeshes,record,options={}){
 const mapping=matchExternalHierarchy(target,source,sourceMeshes),rows=[],baseline=[];
 for(const row of mapping)baseline.push(await sha256(await packSharedMesh(view,row.target)));
 try{
  for(const [i,row] of mapping.entries()){
   if(baseline[i]!==await sha256(await packSharedMesh(view,row.target)))throw Error('Local hierarchy changed before preparing source.');
   const ref={version:1,projectId:record.projectId,objectId:row.id,sha256:record.sha256,byteLength:record.byteLength,label:record.label,geometryHash:'0'.repeat(64)};
   rows.push({...row,plan:await planExternalLink(view,row.target,row.source,ref,options)});
  }
  const plan={rows};hierarchyPlans.set(plan,{target,source,sourceMeshes});return plan;
 }catch(error){for(const row of rows)row.plan.next.dispose();throw error;}
}
export function disposeExternalHierarchyPlan(plan){for(const row of plan?.rows??[])row.plan.next.dispose();hierarchyPlans.delete(plan);}
export function applyExternalHierarchyLink(view,target,plan){
 const checked=hierarchyPlans.get(plan);
 if(!checked||checked.target!==target)throw Error('External hierarchy changed before applying.');
 const live=matchExternalHierarchy(target,checked.source,checked.sourceMeshes);
 if(live.length!==plan.rows.length||plan.rows.some((row,i)=>live[i].target!==row.target||live[i].id!==row.id))throw Error('External hierarchy changed before applying.');
 const rows=plan.rows.map(row=>{
  const expected=plans.get(row.plan);
  if(!expected||JSON.stringify(sceneMetadataFor(row.target)?.linkedProject)!==JSON.stringify(expected.beforeLink))throw Error('External source link changed before applying.');
  return {mesh:row.target,next:row.plan.next,original:row.plan.original,extra:{linkedProject:row.plan.linkedProject}};
 });
 installSharedMeshes(view,rows);hierarchyPlans.delete(plan);for(const row of plan.rows)plans.delete(row.plan);
 return rows.length;
}

export async function planExternalLink(view,target,source,input,{currentProjectId}={}){
 const requested=validateLinkedProject(input),beforeLink=sceneMetadataFor(target)?.linkedProject;
 if(requested.projectId===currentProjectId)throw Error('External project self-reference is forbidden.');
 if(beforeLink&&(beforeLink.projectId!==requested.projectId||beforeLink.objectId!==requested.objectId))throw Error('External source identity mismatch. Unlink first to change source.');
 // Geometry payload uses the same topology and immutable staging rules as the
 // collaboration engine. Its fingerprint protects UV/material assignments.
 let root=source;while(root.parent)root=root.parent;
 const sourceView={modelRoot:root,componentMode:'object',modifierStacks:new Map(),riggedMeshes:new Map()};
 const original=target.geometry,targetHash=await sha256(await packSharedMesh(view,target));
 const bytes=await packSharedMesh(sourceView,source),geometryHash=await sha256(bytes);
 if(original!==target.geometry||targetHash!==await sha256(await packSharedMesh(view,target)))throw Error('Local mesh changed while preparing external source.');
 const next=await prepareSharedMesh(view,target,bytes,geometryHash);
 const linkedProject={...requested,geometryHash};
 const plan={linkedProject,next,original};
 plans.set(plan,{target,beforeLink});return plan;
}
export function applyExternalLink(view,target,plan){
 const checked=plans.get(plan);
 if(!checked||checked.target!==target||JSON.stringify(sceneMetadataFor(target)?.linkedProject)!==JSON.stringify(checked.beforeLink))throw Error('External source link changed before applying.');
 installSharedMesh(view,target,plan.next,plan.original,{linkedProject:plan.linkedProject});
 plans.delete(plan);return plan.linkedProject;
}
export async function externalProjectStatus(reference,read){
 const ref=validateLinkedProject(reference),entry=await read(ref.sha256);
 if(!entry)return 'missing';
 const bytes=entry.bytes;
 return bytes?.length===ref.byteLength&&await sha256(bytes)===ref.sha256?'available':'mismatch';
}
// Exact project source bytes stored away from CAD imported meshes or script
// assets. Bounded, add-only by SHA; no silent eviction of active dependencies.
function request(r){return new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error??Error('External source storage error.'));});}
function complete(tx){return new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=()=>fail(tx.error??Error('External source transaction aborted.'));tx.onerror=()=>fail(tx.error??Error('External source storage error.'));});}
export async function openExternalSourceStore(indexedDB=globalThis.indexedDB){
 if(!indexedDB)throw Error('External source store unavailable.');
 const open=indexedDB.open('sculta-external-projects',2);open.onupgradeneeded=()=>{const db=open.result,store=db.objectStoreNames.contains('sources')?open.transaction.objectStore('sources'):db.createObjectStore('sources');if(!store.indexNames.contains('size'))store.createIndex('size','size');};
 const db=await request(open);db.onversionchange=()=>db.close();
 async function get(hash){
  if(!/^[a-f0-9]{64}$/.test(hash))throw Error('Invalid external source hash.');
  const tx=db.transaction('sources','readonly'),done=complete(tx);done.catch(()=>{});
  const row=await request(tx.objectStore('sources').get(hash));await done;
  return row&&{...row,bytes:new Uint8Array(row.bytes)};
 }
 async function install(records){
  if(!Array.isArray(records)||records.length>MAX_SOURCES)throw Error('Too many external project source files.');
  // Snapshot input before hashing. Validate every member prior to opening a write transaction.
  const captured=records.map(record=>{
   if(!(record.bytes instanceof Uint8Array)||record.bytes.length!==record.byteLength||record.byteLength<1||record.byteLength>MAX_BYTES)
    throw Error('External source bytes do not match pin.');
   return {...record,bytes:record.bytes.slice()};
  });
  const hashes=new Set();
  for(const row of captured){
   if(hashes.has(row.sha256)||row.sha256!==await sha256(row.bytes))throw Error('Duplicate or changed external source pin.');
   hashes.add(row.sha256);
  }
  const tx=db.transaction('sources','readwrite'),done=complete(tx);done.catch(()=>{});
  const installed=[],marker=crypto.randomUUID();
  try{
   const store=tx.objectStore('sources');let count=0,total=0;
   await new Promise((ok,fail)=>{const r=store.index('size').openKeyCursor();r.onerror=()=>fail(r.error);r.onsuccess=()=>{const cursor=r.result;if(!cursor)return ok();count++;total+=cursor.key;cursor.continue();};});
   for(const row of captured){
    const existing=await request(store.get(row.sha256));
    if(existing){
     if(existing.size!==row.bytes.length||existing.bundle!==Boolean(row.bundle)||new Uint8Array(existing.bytes).some((b,i)=>b!==row.bytes[i]))throw Error('Stored source content conflicts with pin.');
     continue;
    }
    count++;total+=row.bytes.length;
    if(count>MAX_SOURCES||total>STORE_BYTES)throw Error('External project source store is full; remove unused local sources.');
    store.add({bytes:row.bytes.buffer,size:row.bytes.length,bundle:row.bundle===true,label:row.label,marker},row.sha256);
    installed.push({sha256:row.sha256,marker});
   }
   await done;return installed;
  }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
 }
 async function put(record){await install([record]);}
 async function rollback(entries){
  if(!entries.length)return;
  const tx=db.transaction('sources','readwrite'),done=complete(tx);done.catch(()=>{});
  try{
   const store=tx.objectStore('sources');
   for(const {sha256,marker} of entries){
    const row=await request(store.get(sha256));
    if(row?.marker===marker)store.delete(sha256);
   }
   await done;
  }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
 }
 async function remove(hash){
  if(!/^[a-f0-9]{64}$/.test(hash))throw Error('Invalid external source hash.');
  const tx=db.transaction('sources','readwrite'),done=complete(tx);done.catch(()=>{});tx.objectStore('sources').delete(hash);await done;
 }
 return {get,put,install,rollback,remove,close:()=>db.close()};
}
