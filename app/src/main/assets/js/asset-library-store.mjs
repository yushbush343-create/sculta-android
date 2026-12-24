import {ASSET_LIMITS,verifyRevision,createRevision,hashBytes,toBytes,isHash} from './asset-library-contract.mjs';
const DB_NAME='sculta-complete-library',STORE_NAMES=['assets','revisions','blobs','settings','legacy','dependencyIndex'];
const QUOTA_KEY='quota',USAGE_KEY='usage',CATALOGUE_KEY='catalogue-generation';
const copy=v=>v==null?v:structuredClone(v);
const own=(o,k)=>Object.hasOwn(o,k);
function check(ok,message){if(!ok)throw Error(message);}
function validateQuota(v){check(Number.isSafeInteger(v)&&v>=1&&v<=ASSET_LIMITS.maxQuotaBytes,'Invalid storage quota.');return v;}
function indexKeySum(index){
 return new Promise((resolve,reject)=>{
  let sum=0;const r=index.openKeyCursor();
  r.onsuccess=()=>{const cursor=r.result;if(!cursor){resolve(sum);return;}sum+=cursor.key;cursor.continue();};
  r.onerror=()=>reject(r.error??Error('Blob size index unavailable.'));
 });
}
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error??Error('Asset index request failed.'));});
async function openDatabase(factory,name){
 check(factory,'IndexedDB not available.');
 const r=factory.open(name,6);
 r.onupgradeneeded=event=>{
  for(const key of STORE_NAMES)if(!r.result.objectStoreNames.contains(key))r.result.createObjectStore(key);
  const revisions=r.transaction.objectStore('revisions');
  if(!revisions.indexNames.contains('assetId'))revisions.createIndex('assetId','assetId');
  if(!revisions.indexNames.contains('parentRevisionId'))revisions.createIndex('parentRevisionId','parentRevisionId');
  const blobs=r.transaction.objectStore('blobs');
  if(!blobs.indexNames.contains('size'))blobs.createIndex('size','size');
  const edges=r.transaction.objectStore('dependencyIndex');
  if(!edges.indexNames.contains('assetId'))edges.createIndex('assetId','dependency.assetId');
  if(!edges.indexNames.contains('revisionId'))edges.createIndex('revisionId','dependency.revisionId');
  // v3→v4 migration only reads manifests and logical metadata, not payloads.
  if(event.oldVersion>0&&event.oldVersion<4){
   const rr=revisions.openCursor();
   rr.onsuccess=()=>{const cursor=rr.result;if(!cursor)return;const manifest=cursor.value;
    for(const [index,d]of (manifest.dependencies??[]).entries())edges.put({assetId:manifest.assetId,revisionId:manifest.revisionId,dependency:d},manifest.revisionId+':'+index);
    cursor.continue();
   };
  }
  if(event.oldVersion>0&&event.oldVersion<6){
   const assets=r.transaction.objectStore('assets'),ar=assets.openCursor();
   ar.onsuccess=()=>{const cursor=ar.result;if(!cursor)return;const asset=cursor.value;
    const head=revisions.get(asset.headRevisionId);
    head.onsuccess=()=>{
     asset.payloadRoles=head.result?.blobs?.map(b=>b.role)??[];headSummary(asset,head.result);
     if(asset.pinnedRevisionId){const pinned=revisions.get(asset.pinnedRevisionId);pinned.onsuccess=()=>{asset.pinnedPayloadRoles=pinned.result?.blobs?.map(b=>b.role)??[];pinnedSummary(asset,pinned.result);cursor.update(asset);cursor.continue();};}
     else{asset.pinnedPayloadRoles=[];pinnedSummary(asset,null);cursor.update(asset);cursor.continue();}
    };
   };
  }

 };
 return new Promise((resolve,reject)=>{r.onsuccess=()=>{const db=r.result;db.onversionchange=()=>db.close();resolve(db);};r.onerror=()=>reject(r.error??Error('Asset index could not open.'));r.onblocked=()=>reject(Error('Close the other asset-library tab and retry.'));});
}
const sourceSummary=manifest=>{
 const source=manifest?.provenance?.source;
 if(typeof source!=='string')return '';
 // Catalogue display is text only. Strip control characters and URL
 // credentials/query/fragment before projecting provenance to list rows.
 const text=source.replace(/[\u0000-\u001f\u007f]/g,' ').trim();
 try{const u=new URL(text);if(['http:','https:'].includes(u.protocol)){u.username='';u.password='';u.search='';u.hash='';return u.toString().slice(0,1000);}}
 catch{}
 return text.slice(0,1000);
};
function headSummary(asset,manifest){asset.license=manifest?.license??'unknown';asset.provenanceSource=sourceSummary(manifest);}
function pinnedSummary(asset,manifest){asset.pinnedLicense=manifest?.license??null;asset.pinnedProvenanceSource=sourceSummary(manifest);}
function nativeAdapter(db){
 return {close:()=>db.close(),async transaction(names,mode,action){
  const tx=db.transaction(names,mode),done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??Error('Asset write transaction aborted.'));tx.onerror=()=>{};});
  // Mark rejection observed immediately: action may still await its request.
  done.catch(()=>{});
  const io=Object.fromEntries(names.map(name=>{const s=tx.objectStore(name);return [name,{get:k=>req(s.get(k)),put:(v,k)=>req(s.put(v,k)),delete:k=>req(s.delete(k)),all:()=>req(s.getAll()),byAsset:id=>req(s.index('assetId').getAll(id)),byParent:id=>req(s.index('parentRevisionId').getAll(id)),byDependency:id=>req(s.index('assetId').getAll(id)),byDependencyRevision:id=>req(s.index('revisionId').getAll(id)),sizeSum:()=>indexKeySum(s.index('size')),keys:()=>req(s.getAllKeys()),count:()=>req(s.count())}];}));
  try{const result=await action(io);await done;return result;}
  catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
 }};
}
function memoryAdapter(){
 const data=new Map(STORE_NAMES.map(k=>[k,new Map()]));let tail=Promise.resolve();
 return {close(){},transaction(names,mode,action){
  const run=async()=>{const local=new Map(names.map(k=>[k,new Map(data.get(k))]));
   const io=Object.fromEntries(names.map(name=>{const s=local.get(name);return [name,{get:async k=>copy(s.get(k)),put:async(v,k)=>{check(mode==='readwrite','Readonly transaction');s.set(k,copy(v));},delete:async k=>s.delete(k),all:async()=>[...s.values()].map(copy),byAsset:async id=>[...s.values()].filter(v=>v.assetId===id).map(copy),byParent:async id=>[...s.values()].filter(v=>v.parentRevisionId===id).map(copy),byDependency:async id=>[...s.values()].filter(v=>v.dependency.assetId===id).map(copy),byDependencyRevision:async id=>[...s.values()].filter(v=>v.dependency.revisionId===id).map(copy),sizeSum:async()=>[...s.values()].reduce((n,v)=>n+v.size,0),keys:async()=>[...s.keys()],count:async()=>s.size}];}));
   const result=await action(io);if(mode==='readwrite')for(const [k,v]of local)data.set(k,v);return result;
  };
  const result=tail.then(run);tail=result.catch(()=>{});return result;
 }};
}
// Bound decompression by declared original size, never by untrusted gzip
// footer or a whole decompressed Response allocation.
async function transformBlob(raw,stream,limit){
 const reader=new Blob([raw]).stream().pipeThrough(stream).getReader(),chunks=[];let length=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;check(length<=limit,'Compressed asset exceeds declared size.');chunks.push(value);}}
 catch(error){try{await reader.cancel();}catch{}throw error;}
 const out=new Uint8Array(length);let at=0;for(const c of chunks){out.set(c,at);at+=c.length;}return out;
}
async function decodeRecord(record,hash){
 check(record&&Number.isSafeInteger(record.size)&&record.size>=0&&record.size<=ASSET_LIMITS.blobBytes,'Invalid stored blob size.');
 const data=toBytes(record.data);let bytes;
 if(record.encoding==='gzip'){
  check(typeof DecompressionStream==='function','Gzip recovery is unavailable on this device.');
  bytes=await transformBlob(data,new DecompressionStream('gzip'),record.size);
 }else{check(!record.encoding||record.encoding==='raw','Unknown blob storage encoding.');bytes=data;}
 check(bytes.length===record.size&&await hashBytes(bytes)===hash,'Stored blob hash mismatch.');
 return bytes;
}
function sameRecord(a,b){
 if(!a||!b||a.hash!==b.hash||a.size!==b.size||a.encoding!==b.encoding)return false;
 const x=toBytes(a.data),y=toBytes(b.data);return x.length===y.length&&x.every((v,i)=>v===y[i]);
}
function logical(manifest,prior){
 const {assetId,revisionId,name,kind,description,tags,collection,createdAt}=manifest;
 return {assetId,headRevisionId:revisionId,name,kind,description,tags:[...tags],collection,favorite:!!prior?.favorite,updatedAt:createdAt,pinnedRevisionId:prior?.pinnedRevisionId??null,pinnedPayloadRoles:[...(prior?.pinnedPayloadRoles??[])],pinnedLicense:prior?.pinnedLicense??null,pinnedProvenanceSource:prior?.pinnedProvenanceSource??'',license:manifest.license,provenanceSource:sourceSummary(manifest),payloadRoles:manifest.blobs.map(b=>b.role),bytes:[...new Map(manifest.blobs.map(b=>[b.hash,b.size])).values()].reduce((n,v)=>n+v,0),thumbnailHash:manifest.blobs.find(b=>b.role==='thumbnail')?.hash??null};
}
async function prepare(manifest,blobs){
 const verified=await verifyRevision(manifest),provided=new Map(),expected=new Map(verified.blobs.map(b=>[b.hash,b]));
 check(blobs instanceof Map,'Asset blobs must be a Map.');
 for(const [hash,raw]of blobs){
  const meta=expected.get(hash);check(meta,'Unexpected blob '+hash+'.');
  const bytes=toBytes(raw).slice();check(bytes.byteLength===meta.size,'Blob size mismatch.');
  check(await hashBytes(bytes)===hash,'Blob content hash mismatch.');
  provided.set(hash,{hash,size:meta.size,data:bytes.buffer});
 }
 return {manifest:verified,provided};
}
function library(adapter,initialQuota){
 const transaction=(names,mode,run)=>adapter.transaction(names,mode,run);
 const full=(mode,run)=>transaction(STORE_NAMES,mode,run);
 let catalogueCache=null;
 async function bumpCatalogue(s){await s.put(((await s.get(CATALOGUE_KEY))??0)+1,CATALOGUE_KEY);}
 async function readSettings(s){return {quotaBytes:(await s.get(QUOTA_KEY))??initialQuota,bytes:(await s.get(USAGE_KEY))??0};}
 async function inspectDependencies(io,manifest,staged){
  // An unresolved revision may previously have been recorded as a dependency
  // or parent. Resolving it must not make an older reference contradictory.
  for(const edge of await io.dependencyIndex.byDependencyRevision(manifest.revisionId))
   check(edge.dependency.assetId===manifest.assetId,'Dependency asset identity mismatch.');
  for(const child of await io.revisions.byParent(manifest.revisionId))
   check(child.assetId===manifest.assetId,'Parent belongs to another asset.');

  for(const d of manifest.dependencies){const linked=staged.get(d.revisionId)??await io.revisions.get(d.revisionId);if(linked)check(linked.assetId===d.assetId,'Dependency asset identity mismatch.');}
  // Check all reachable revisions; references can be missing for explicit
  // recovery, but a known wrong identity or reachable cycle is rejected.
  const active=new Set(),done=new Set();
  async function visit(m){if(done.has(m.revisionId))return;check(!active.has(m.revisionId),'Asset dependency cycle.');check(done.size+active.size<4096,'Asset dependency traversal budget exceeded.');active.add(m.revisionId);
   for(const d of m.dependencies){const linked=staged.get(d.revisionId)??await io.revisions.get(d.revisionId);if(linked){check(linked.assetId===d.assetId,'Dependency asset identity mismatch.');await visit(linked);}}
   active.delete(m.revisionId);done.add(m.revisionId);
  }
  await visit(manifest);
 }
 async function commit(entries,{allowBranches=false,preserveHeads=false,repairBlobs=false,legacyKey,granted}={}){
  const staged=new Map(entries.map(e=>[e.manifest.revisionId,e.manifest]));
  check(staged.size===entries.length,'Duplicate revision in import batch.');
  return full('readwrite',async io=>{
   let {quotaBytes,bytes}=await readSettings(io.settings);
   if(repairBlobs)bytes=await io.blobs.sizeSum();
   const results=[],initialAssets=new Set();let catalogueChanged=false;
   if(preserveHeads)for(const id of new Set(entries.map(e=>e.manifest.assetId)))if(await io.assets.get(id))initialAssets.add(id);
   if(legacyKey&&await io.legacy.get(legacyKey))return [];
   for(const {manifest,provided,hasExpected,expectedHead} of entries){
    const prior=await io.assets.get(manifest.assetId),current=prior?.headRevisionId??null;
    if(hasExpected)check(current===expectedHead,'Asset head conflict.');
    granted?.();
    const existing=await io.revisions.get(manifest.revisionId);
    if(existing){check(existing.assetId===manifest.assetId,'Revision identity conflict.');
     if(repairBlobs)for(const b of manifest.blobs){
      const old=await io.blobs.get(b.hash),replacement=provided.get(b.hash);
      if(!replacement){check(old,'Missing recovery blob.');continue;}
      bytes+=replacement.size-(old?.size??0);check(bytes<=quotaBytes,'Asset storage quota exceeded.');await io.blobs.put(replacement,b.hash);
     }
     results.push({asset:prior??logical(manifest),manifest,deduplicated:true});continue;
    }
    if(manifest.parentRevisionId){
     const parent=staged.get(manifest.parentRevisionId)??await io.revisions.get(manifest.parentRevisionId);
     check(!parent||parent.assetId===manifest.assetId,'Parent belongs to another asset.');
     check(parent||allowBranches,'Parent revision missing.');
    }
    const follows=manifest.parentRevisionId===current;
    check(follows||allowBranches,'Asset head conflict.');
    await inspectDependencies(io,manifest,staged);
    for(const b of manifest.blobs){
     const old=await io.blobs.get(b.hash),next=provided.get(b.hash);
     if(old){
      if(repairBlobs&&next){bytes+=next.size-old.size;check(bytes<=quotaBytes,'Asset storage quota exceeded.');await io.blobs.put(next,b.hash);continue;}
      check(old.size===b.size,'Blob metadata collision.');continue;
     }
     check(next,'Missing asset blob '+b.hash+'.');
     bytes+=next.size;check(bytes<=quotaBytes,'Asset storage quota exceeded.');
     await io.blobs.put(next,b.hash);
    }
    await io.revisions.put(manifest,manifest.revisionId);
    for(const [index,d]of manifest.dependencies.entries())await io.dependencyIndex.put({assetId:manifest.assetId,revisionId:manifest.revisionId,dependency:d},manifest.revisionId+':'+index);
    const asset=(!prior||(!initialAssets.has(manifest.assetId)&&follows)||hasExpected)?logical(manifest,prior):prior;
    await io.assets.put(asset,manifest.assetId);catalogueChanged=true;
    results.push({asset,manifest,deduplicated:false});
   }
   // A dependency introduced later in this same batch may resolve an existing
   // missing reference. Verify staged known identities before commit.
   if(legacyKey)await io.legacy.put(true,legacyKey);
   if(catalogueChanged)await bumpCatalogue(io.settings);
   await io.settings.put(bytes,USAGE_KEY);await io.settings.put(quotaBytes,QUOTA_KEY);granted?.();
   return results;
  });
 }
 async function saveRevision(manifest,blobs=new Map(),options={}){
  const prepared=await prepare(manifest,blobs);
  const [result]=await commit([{...prepared,hasExpected:own(options,'expectedHead'),expectedHead:options.expectedHead}],{granted:options.granted});return result;
 }
 async function importRevisions(entries,{preserveHeads=false,repairBlobs=false,granted}={}){
  check(Array.isArray(entries)&&entries.length>0&&entries.length<=1024,'Invalid revision import batch.');
  const items=[];for(const e of entries)items.push({...await prepare(e.manifest,e.blobs??new Map()),hasExpected:own(e,'expectedHead'),expectedHead:e.expectedHead});
  return commit(items,{allowBranches:true,preserveHeads,repairBlobs,granted});
 }
 async function getAsset(id){return (await transaction(['assets'],'readonly',({assets})=>assets.get(id)))??null;}
 async function getRevision(id){const data=await transaction(['revisions'],'readonly',({revisions})=>revisions.get(id));return data?verifyRevision(data):null;}
 async function getBlob(hash){check(isHash(hash),'Invalid blob hash.');const record=await transaction(['blobs'],'readonly',({blobs})=>blobs.get(hash));
  if(!record)return null;return (await decodeRecord(record,hash)).slice();
 }
 async function catalogue(){
  return transaction(['assets','settings'],'readonly',async ({assets,settings})=>{
   const generation=(await settings.get(CATALOGUE_KEY))??0;
   if(catalogueCache?.generation===generation)return catalogueCache.rows;
   const rows=await assets.all();
   rows.sort((a,b)=>a.name.localeCompare(b.name)||a.assetId.localeCompare(b.assetId));
   // Cache bounded small logical metadata only, never revision/blob records.
   catalogueCache=rows.length<=20000?{generation,rows}:null;
   return rows;
  });
 }
 async function listAssets(){return (await catalogue()).map(copy);}
 async function listRevisions(id){
  const rows=await transaction(['revisions'],'readonly',({revisions})=>revisions.byAsset(id));
  return Promise.all(rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.revisionId.localeCompare(b.revisionId)).map(verifyRevision));
 }
 async function list({query='',kind,collection,tag,favorite,offset=0,limit=50}={}){
  check(Number.isInteger(offset)&&offset>=0&&Number.isInteger(limit)&&limit>=1&&limit<=200,'Invalid library page.');
  const q=String(query).toLocaleLowerCase().trim(),rows=(await catalogue()).filter(a=>(!kind||a.kind===kind)&&(!collection||a.collection===collection)&&(!tag||a.tags.includes(tag))&&(favorite===undefined||a.favorite===favorite)&&(!q||[a.name,a.kind,a.description,a.collection,...a.tags].join(' ').toLocaleLowerCase().includes(q)));
  return {total:rows.length,items:rows.slice(offset,offset+limit).map(copy),offset,next:offset+limit<rows.length?offset+limit:null};
 }
 async function settings(){return transaction(['settings'],'readonly',async ({settings})=>({quotaBytes:(await readSettings(settings)).quotaBytes}));}
 async function usage(){return full('readonly',async io=>({...await readSettings(io.settings),blobCount:await io.blobs.count(),revisionCount:await io.revisions.count(),assetCount:await io.assets.count()}));}
 async function setQuota(quotaBytes){validateQuota(quotaBytes);return transaction(['settings'],'readwrite',async ({settings})=>{const {bytes}=await readSettings(settings);check(quotaBytes>=bytes,'New quota is below stored content.');await settings.put(quotaBytes,QUOTA_KEY);return {quotaBytes};});}
 async function updateAssetMetadata(id,changes,{expectedHead,granted}={}){
  check(changes&&typeof changes.favorite==='boolean'&&Object.keys(changes).every(k=>k==='favorite'),'Only local favorite can be modified.');
  return transaction(['assets','settings'],'readwrite',async ({assets,settings})=>{const a=await assets.get(id);check(a,'Asset not found.');if(expectedHead!==undefined)check(a.headRevisionId===expectedHead,'Asset head conflict.');granted?.();if(a.favorite!==changes.favorite){a.favorite=changes.favorite;await assets.put(a,id);await bumpCatalogue(settings);}granted?.();return a;});
 }
 async function pinRevision(id,revisionId,{expectedHead,granted}={}){
  return transaction(['assets','revisions','settings'],'readwrite',async ({assets,revisions,settings})=>{
   const asset=await assets.get(id);check(asset,'Asset not found.');if(expectedHead!==undefined)check(asset.headRevisionId===expectedHead,'Asset head conflict.');
   let roles=[],revision=null;
   if(revisionId!==null){revision=await revisions.get(revisionId);check(revision&&revision.assetId===id,'Pinned revision missing or belongs to another asset.');roles=revision.blobs.map(b=>b.role);}
   granted?.();if(asset.pinnedRevisionId!==revisionId){asset.pinnedRevisionId=revisionId;asset.pinnedPayloadRoles=roles;pinnedSummary(asset,revision);await assets.put(asset,id);await bumpCatalogue(settings);}granted?.();return asset;
  });
 }
 async function reverseDependencies(assetId,revisionId){
  const edges=await transaction(['dependencyIndex'],'readonly',({dependencyIndex})=>revisionId===undefined?dependencyIndex.byDependency(assetId):dependencyIndex.byDependencyRevision(revisionId));
  check(edges.length<=20000,'Reverse dependency budget exceeded.');
  return edges.filter(e=>e.dependency.assetId===assetId).sort((a,b)=>a.assetId.localeCompare(b.assetId)||a.revisionId.localeCompare(b.revisionId)||a.dependency.role.localeCompare(b.dependency.role));
 }
 async function garbageCollect({dryRun=true}={}){
  return full(dryRun?'readonly':'readwrite',async io=>{
   const refs=new Set((await io.revisions.all()).flatMap(m=>m.blobs.map(b=>b.hash))),keys=await io.blobs.keys();let bytes=0,count=0;
   for(const key of keys)if(!refs.has(key)){const record=await io.blobs.get(key);bytes+=record.size;count++;if(!dryRun)await io.blobs.delete(key);}
   if(!dryRun)await io.settings.put(await io.blobs.sizeSum(),USAGE_KEY);
   return {bytes,count,dryRun};
  });
 }
 function evictCache(){const count=catalogueCache?.rows.length??0;catalogueCache=null;return {catalogueEntries:count};}
 async function storageUsage(){
  const logical=await usage(),keys=await transaction(['blobs'],'readonly',({blobs})=>blobs.keys());let physicalBytes=0,compressedCount=0;
  // Walk records one at a time, not getAll binary payloads.
  for(const key of keys){const record=await transaction(['blobs'],'readonly',({blobs})=>blobs.get(key));if(record){physicalBytes+=toBytes(record.data).byteLength;if(record.encoding==='gzip')compressedCount++;}}
  return {...logical,physicalBytes,compressedCount};
 }
 async function compactStorage({dryRun=true,maxBlobs=64,signal}={}){
  check(Number.isInteger(maxBlobs)&&maxBlobs>=1&&maxBlobs<=256,'Invalid compression batch limit.');
  check(typeof CompressionStream==='function'&&typeof DecompressionStream==='function','Gzip storage compression unavailable.');
  const keys=await transaction(['blobs'],'readonly',({blobs})=>blobs.keys());let scanned=0,count=0,savedBytes=0,skipped=0;
  for(const hash of keys){
   if(signal?.aborted)throw new DOMException('Storage compaction cancelled','AbortError');
   if(scanned>=maxBlobs)break;
   const record=await transaction(['blobs'],'readonly',({blobs})=>blobs.get(hash));
   if(!record||record.encoding==='gzip'||record.size<4096)continue;
   scanned++;
   const raw=await decodeRecord(record,hash);
   let compressed;
   try{compressed=await transformBlob(raw,new CompressionStream('gzip'),raw.length);}catch{skipped++;continue;}
   if(compressed.length>raw.length*.95){skipped++;continue;}
   const replacement={hash,size:record.size,encoding:'gzip',data:compressed.buffer};
   const decoded=await decodeRecord(replacement,hash);
   check(decoded.length===raw.length,'Compressed blob verification failed.');
   if(signal?.aborted)throw new DOMException('Storage compaction cancelled','AbortError');
   if(!dryRun){
    const applied=await transaction(['blobs'],'readwrite',async ({blobs})=>{
     const current=await blobs.get(hash);if(!sameRecord(record,current))return false;
     await blobs.put(replacement,hash);return true;
    });
    if(!applied){skipped++;continue;}
   }
   count++;savedBytes+=raw.length-compressed.length;
  }
  return {dryRun,scanned,count,savedBytes,skipped};
 }
 async function recoverBlob(hash,raw){
  const bytes=toBytes(raw).slice();check(await hashBytes(bytes)===hash,'Recovery blob hash mismatch.');
  return full('readwrite',async io=>{
   const records=(await io.revisions.all()).flatMap(m=>m.blobs.filter(b=>b.hash===hash));
   check(records.length&&records.every(r=>r.size===bytes.length),'Recovery blob is not declared or has wrong size.');
   const old=await io.blobs.get(hash),settings=await readSettings(io.settings),next=(await io.blobs.sizeSum())-(old?.size??0)+bytes.length;
   check(next<=settings.quotaBytes,'Asset storage quota exceeded.');
   await io.blobs.put({hash,size:bytes.length,data:bytes.buffer},hash);await io.settings.put(next,USAGE_KEY);
   return {hash,size:bytes.length};
  });
 }
 async function migrateLegacy({indexedDB=globalThis.indexedDB}={}){
  if(!indexedDB)return {migrated:0,skipped:0};
  const legacy=await new Promise((resolve,reject)=>{
   const r=indexedDB.open('sculta-library',1);let absent=false;r.onupgradeneeded=()=>{absent=true;r.transaction.abort();};
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>absent?resolve(null):reject(r.error);
  });
  if(!legacy)return {migrated:0,skipped:0};let migrated=0,skipped=0;
  try{
   const tx=legacy.transaction(['catalogue','models'],'readonly'),rows=await req(tx.objectStore('catalogue').getAll());
   for(const item of rows){
    const key='legacy:'+item.name;if(await transaction(['legacy'],'readonly',({legacy})=>legacy.get(key))){skipped++;continue;}
    const data=await req(legacy.transaction('models','readonly').objectStore('models').get(item.name));
    if(!data){skipped++;continue;}const payload=toBytes(data),hash=await hashBytes(payload),assetId='legacy-'+await hashBytes(new TextEncoder().encode(item.name));
    const manifest=await createRevision({assetId,parentRevisionId:null,name:item.name,kind:item.kind??'mesh',description:'Migrated legacy local asset',tags:[],collection:item.category??'',createdAt:'2026-01-01T00:00:00.000Z',blobs:[{hash,size:payload.length,mime:'model/gltf-binary',role:'assembly-legacy'}],metadata:{legacy:true,credit:item.credit??''},license:'unknown',provenance:{source:'sculta-library v1',credit:item.credit??''}});
    const prepared=await prepare(manifest,new Map([[hash,payload]]));
    const result=await commit([prepared],{legacyKey:key});if(result.length)migrated++;else skipped++;
   }
  }finally{legacy.close();}
  return {migrated,skipped};
 }
 return {saveRevision,importRevisions,getAsset,getRevision,getBlob,list,listAssets,listRevisions,settings,setQuota,usage,garbageCollect,recoverBlob,migrateLegacy,updateAssetMetadata,pinRevision,reverseDependencies,compactStorage,storageUsage,evictCache,close:adapter.close};
}
export async function openAssetLibrary({indexedDB=globalThis.indexedDB,name=DB_NAME,quotaBytes=ASSET_LIMITS.quotaBytes}={}){
 validateQuota(quotaBytes);const db=await openDatabase(indexedDB,name);return library(nativeAdapter(db),quotaBytes);
}
export function createMemoryAssetLibrary({quotaBytes=ASSET_LIMITS.quotaBytes}={}){validateQuota(quotaBytes);return library(memoryAdapter(),quotaBytes);}
