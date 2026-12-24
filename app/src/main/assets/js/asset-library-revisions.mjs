import {createRevision} from './asset-library-contract.mjs';
// Pinned revision dependency traversal and explicit hash-verified recovery.
export async function sha256(bytes){
 if(!(bytes instanceof Uint8Array))throw Error('Blob bytes must be Uint8Array');
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function verifiedBlob(spec,bytes){return bytes instanceof Uint8Array&&bytes.length===spec.size&&await sha256(bytes)===spec.hash;}
export async function inspectDependencies(store,manifest){
 const manifests=[],missing=[],active=new Set(),done=new Set();let edges=0;
 async function visit(m,depth){
  if(depth>64||done.size+active.size>2048)throw Error('Dependency graph exceeds budget');
  const key=m.revisionId;if(active.has(key))throw Error('Dependency cycle: '+key);if(done.has(key))return;
  active.add(key);
  for(const d of m.dependencies??[]){if(++edges>20000)throw Error('Dependency edge budget exceeded');const child=await store.getRevision(d.revisionId);if(!child||child.assetId!==d.assetId){missing.push({assetId:d.assetId,revisionId:d.revisionId,role:d.role,source:key});continue;}await visit(child,depth+1);}
  active.delete(key);done.add(key);manifests.push(m);
 }
 await visit(manifest,0);return{manifests,missing};
}
export async function reverseDependencies(store,assetId,revisionId){
 const assets=await store.listAssets(),out=[];
 for(const asset of assets){let revisions=await store.listRevisions(asset.assetId);for(const m of revisions){for(const d of m.dependencies??[])if(d.assetId===assetId&&(revisionId===undefined||d.revisionId===revisionId))out.push({assetId:m.assetId,revisionId:m.revisionId,dependency:d});if(out.length>20000)throw Error('Reverse dependency budget exceeded');}}
 return out.sort((a,b)=>a.assetId.localeCompare(b.assetId)||a.revisionId.localeCompare(b.revisionId));
}
export async function recoverAssetBlobs(store,manifest,{local,remote,allowRemote=false,cacheVerified,signal}={}){
 const {manifests,missing:missingDependencies}=await inspectDependencies(store,manifest),missing=[],recovered=[],present=[],seen=new Set();
 for(const m of manifests)for(const spec of m.blobs??[]){
  if(seen.has(spec.hash))continue;seen.add(spec.hash);if(signal?.aborted)throw Error('Recovery cancelled');
  let bytes,reason='missing';try{bytes=await store.getBlob(spec.hash);if(bytes!=null)reason='corrupt';}catch{bytes=null;reason='corrupt';}
  if(await verifiedBlob(spec,bytes)){present.push(spec.hash);continue;}
  for(const [source,provider] of [['local',local],['remote',allowRemote?remote:null]]){
   if(!provider)continue;try{bytes=await provider(spec,m,signal);}catch{bytes=null;}
   if(!await verifiedBlob(spec,bytes))continue;
   if(signal?.aborted)throw Error('Recovery cancelled');
   const cache=cacheVerified??(typeof store.recoverBlob==='function'?((s,b)=>store.recoverBlob(s.hash,b)):null);
   if(cache)await cache(spec,bytes);
   recovered.push({hash:spec.hash,source,bytes});break;
  }
  if(!recovered.some(r=>r.hash===spec.hash))missing.push({hash:spec.hash,role:spec.role,revisionId:m.revisionId,reason});
 }
 return {present,recovered,missing,missingDependencies};
}
async function copiedRevision(store,source,changes,expectedHead,granted){
 const closure=await inspectDependencies(store,source);if(closure.missing.length)throw Error('Pinned dependencies missing');
 const blobs=new Map();for(const spec of source.blobs??[]){const bytes=await store.getBlob(spec.hash);if(!await verifiedBlob(spec,bytes))throw Error('Missing or corrupt revision blob');blobs.set(spec.hash,bytes);}
 const raw={...source,...changes};delete raw.revisionId;const manifest=await createRevision(raw);return store.saveRevision(manifest,blobs,{expectedHead,granted});
}
export async function rollbackAsset(store,assetId,toRevisionId,{expectedHead,createdAt,granted}={}){
 if(!expectedHead)throw Error('Expected head required');const source=await store.getRevision(toRevisionId);if(!source||source.assetId!==assetId)throw Error('Cannot rollback unrelated revision');
 return copiedRevision(store,source,{parentRevisionId:expectedHead,createdAt:createdAt??new Date().toISOString()},expectedHead,granted);
}
export async function forkAsset(store,sourceRevisionId,{assetId,name,createdAt}={}){
 if(!assetId)throw Error('New asset ID required');let source=await store.getRevision(sourceRevisionId);if(!source||assetId===source.assetId)throw Error('Fork requires a distinct asset identity');
 return copiedRevision(store,source,{assetId,parentRevisionId:null,name:name??source.name,createdAt:createdAt??new Date().toISOString()},null);
}

export async function relinkAssetBlob(store,manifest,bytes){
 const hash=await sha256(bytes),{manifests,missing}=await inspectDependencies(store,manifest);
 const spec=manifests.flatMap(m=>m.blobs??[]).find(s=>s.hash===hash&&s.size===bytes.length);
 if(!spec)throw Error('No matching pinned blob for this file');
 if(typeof store.recoverBlob!=='function')throw Error('Verified storage recovery unavailable');
 await store.recoverBlob(spec.hash,bytes);return{hash:spec.hash,size:spec.size,missingDependencies:missing};
}
