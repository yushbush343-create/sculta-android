// Explicit caller-initiated synchronization. Tokens are held in closure, never serialized.
export function createAssetSyncClient({baseUrl,token,fetchImpl=globalThis.fetch}={}){
 const base=new URL(baseUrl);if(base.protocol!=='https:'&&!(base.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(base.hostname)))throw new Error('HTTPS sync endpoint required');
 if(base.username||base.password||base.search||base.hash||typeof token!=='string')throw new Error('invalid sync configuration');
 const path=x=>encodeURIComponent(x);
 const request=async(route,{method='GET',data,bytes,headers={},binary=false}={})=>{
  const r=await fetchImpl(base.href.replace(/\/$/,'')+'/v1/'+route,{method,headers:{Authorization:'Bearer '+token,...(data!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:bytes??(data===undefined?undefined:JSON.stringify(data)),redirect:'error'});
  if(!r.ok){let message='sync failed';try{message=(await r.json()).error||message}catch{}throw Object.assign(new Error(message),{status:r.status})}
  return binary?new Uint8Array(await r.arrayBuffer()):r.json()
 };
 const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 const uploadChunk=async(id,offset,bytes)=>{const h=await digest(bytes);return request('uploads/'+path(id),{method:'PATCH',bytes,headers:{'Content-Type':'application/octet-stream','Upload-Offset':String(offset),'Upload-Checksum':h}})};
 return {me:()=>request('me'),discover:(query='')=>request('discover?query='+path(query)),report:(id,reason)=>request('assets/'+path(id)+'/report',{method:'POST',data:{reason}}),reports:()=>request('reports'),moderate:(id,action)=>request('reports/'+path(id),{method:'POST',data:{action}}),beginUpload:data=>request('uploads',{method:'POST',data}),uploadStatus:id=>request('uploads/'+path(id)),uploadChunk,finishUpload:id=>request('uploads/'+path(id),{method:'POST'}),cancelUpload:id=>request('uploads/'+path(id),{method:'DELETE'}),commit:manifest=>request('revisions',{method:'POST',data:manifest}),list:()=>request('assets'),get:(id,revision)=>request('assets/'+path(id)+(revision?'?revision='+path(revision):'')),grant:(id,user,role)=>request('assets/'+path(id)+'/grant',{method:'POST',data:{user,role}}),publish:(id,visible,revisionId)=>request('assets/'+path(id)+'/publish',{method:'POST',data:{public:visible,revisionId}}),remove:(id,parentRevisionId)=>request('assets/'+path(id),{method:'DELETE',data:{parentRevisionId}}),changes:cursor=>request('changes?cursor='+path(cursor)),downloadRange:(id,revision,hash,offset,end)=>request('assets/'+path(id)+'/blob/'+path(revision)+'/'+path(hash),{binary:true,headers:{Range:'bytes='+offset+'-'+(end??'')}}),download:async(id,revision,hash)=>{const bytes=await request('assets/'+path(id)+'/blob/'+path(revision)+'/'+path(hash),{binary:true});if(await digest(bytes)!==hash)throw Error('Download checksum mismatch');return bytes}};
}

// Journal contains only identifiers, progress and explicit queue consent. Never
// credentials or remote URLs. One journal per user-approved endpoint/account.
import {hashBytes,verifyRevision,isHash,isAssetId} from './asset-library-contract.mjs';
const initialJournal=()=>({version:1,pending:[],conflicts:[],deleted:[],cursor:0,visible:[]});
export function createMemorySyncJournal(){
 let state=initialJournal();return {async load(){return structuredClone(state)},async save(next){state=structuredClone(next)},close(){}};
}
export async function openAssetSyncJournal({indexedDB=globalThis.indexedDB,name='sculta-asset-sync-v1',scope}={}){
 if(!indexedDB||typeof scope!=='string'||!scope.trim()||scope.length>200)throw Error('Sync journal scope required');
 const req=indexedDB.open(name,1);req.onupgradeneeded=()=>req.result.createObjectStore('journals');
 const db=await new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Sync journal blocked'))});db.onversionchange=()=>db.close();
 const run=(mode,action)=>new Promise((resolve,reject)=>{const tx=db.transaction('journals',mode),store=tx.objectStore('journals'),r=action(store);tx.oncomplete=()=>resolve(r.result);tx.onabort=()=>reject(tx.error||Error('Sync journal aborted'));tx.onerror=()=>{};});
 return {async load(){return (await run('readonly',s=>s.get(scope)))??initialJournal()},save:next=>run('readwrite',s=>s.put(next,scope)),close:()=>db.close()};
}
function assertSync(ok,message){if(!ok)throw Error(message)}
export function createAssetSyncSession({library,journal,client,chunkSize=256*1024}={}){
 assertSync(library&&journal&&client&&Number.isSafeInteger(chunkSize)&&chunkSize>=1024&&chunkSize<=1024*1024,'Invalid sync session');
 let tail=Promise.resolve();
 const serial=action=>{const result=tail.then(async()=>{const state=await journal.load();assertSync(state?.version===1&&Array.isArray(state.pending)&&Array.isArray(state.conflicts),'Invalid sync journal');return action(state)});tail=result.catch(()=>{});return result};
 const save=s=>journal.save(s);
 function addConflict(s,assetId,revisionId,reason){if(!s.conflicts.some(c=>c.revisionId===revisionId&&c.reason===reason))s.conflicts.push({assetId,revisionId,reason})}
 const queue=(revisionId,{allowUpload=false}={})=>serial(async s=>{
  assertSync(allowUpload===true,'Explicit upload consent required');assertSync(isHash(revisionId),'Invalid revision');
  const active=new Set(),seen=new Set(),ordered=[];
  const visit=async id=>{
   if(seen.has(id))return;
   assertSync(!active.has(id)&&active.size+seen.size<1024,'Queued dependency budget or cycle');
   active.add(id);const m=await library.getRevision(id);assertSync(m,'Local revision or pinned dependency unavailable');
   if(m.parentRevisionId)await visit(m.parentRevisionId);
   for(const d of m.dependencies)await visit(d.revisionId);
   active.delete(id);seen.add(id);if(!s.pending.some(p=>p.revisionId===id))ordered.push({assetId:m.assetId,revisionId:id,uploads:{}});
  };
  await visit(revisionId);s.pending.push(...ordered);await save(s);
  return {queued:true,revisionId,revisionIds:[...seen]}
 });
 const push=({revisionIds}={})=>serial(async s=>{
  const scope=revisionIds===undefined?null:new Set(revisionIds);
  const done=[];while(s.pending.some(p=>!scope||scope.has(p.revisionId))){
   const q=s.pending.find(p=>!scope||scope.has(p.revisionId)),m=await library.getRevision(q.revisionId);assertSync(m,'Queued revision unavailable');
   let remote=null;try{remote=await client.get(m.assetId)}catch(e){if(e.status!==404)throw e}
   if(remote){let existing;try{existing=await client.get(m.assetId,m.revisionId)}catch(e){if(e.status!==404)throw e}if(existing){if(existing.conflicts?.includes(m.revisionId))addConflict(s,m.assetId,m.revisionId,'remote divergence');s.pending=s.pending.filter(p=>p.revisionId!==q.revisionId);await save(s);done.push({revisionId:m.revisionId,deduplicated:true,conflict:existing.conflicts?.includes(m.revisionId)??false});continue}}
   // Existing asset owner/editor uploads target the asset. New assets have no ACL yet.
   for(const b of m.blobs){
    const local=await library.getBlob(b.hash);assertSync(local&&local.length===b.size&&await hashBytes(local)===b.hash,'Queued local blob corrupt or missing');
    let upload=q.uploads[b.hash],current;
    if(upload)try{current=await client.uploadStatus(upload)}catch(e){if(e.status!==404)throw e;delete q.uploads[b.hash];await save(s)}
    if(!current){current=await client.beginUpload({hash:b.hash,size:b.size,...(remote?{assetId:m.assetId}:{})});if(current.complete)continue;upload=current.id;q.uploads[b.hash]=upload;await save(s)}
    let offset=current.offset;
    while(offset<local.length){const response=await client.uploadChunk(upload,offset,local.subarray(offset,Math.min(local.length,offset+chunkSize)));assertSync(response.offset>offset&&response.offset<=local.length,'Invalid remote upload offset');offset=response.offset}
    await client.finishUpload(upload);delete q.uploads[b.hash];await save(s);
   }
   const result=await client.commit(m);if(result.conflict)addConflict(s,m.assetId,m.revisionId,'remote divergence');
   s.pending=s.pending.filter(p=>p.revisionId!==q.revisionId);await save(s);done.push(result);
  }return {pushed:done}
 });
 const pull=()=>serial(async s=>{
  const reply=await client.changes(s.cursor),entries=[],seen=new Set();assertSync(Number.isSafeInteger(reply.cursor)&&reply.cursor>=s.cursor,'Invalid server cursor');
  const collect=async(assetId,revision,active=new Set())=>{
   if(seen.has(revision))return;const prior=await library.getRevision(revision);
   assertSync(!active.has(revision)&&seen.size<1024,'Remote dependency/revision budget exceeded');active.add(revision);
   const {manifest:raw}=await client.get(assetId,revision),manifest=await verifyRevision(raw);assertSync(manifest.assetId===assetId&&manifest.revisionId===revision,'Remote revision identity mismatch');
   if(manifest.parentRevisionId){try{await collect(assetId,manifest.parentRevisionId,active)}catch(e){if(e.status!==404)throw e;active.delete(manifest.parentRevisionId)}}
   for(const d of manifest.dependencies)await collect(d.assetId,d.revisionId,active);
   const blobs=new Map();for(const b of manifest.blobs){let local;try{local=await library.getBlob(b.hash)}catch{}if(local)continue;const bytes=await client.download(assetId,revision,b.hash);assertSync(bytes.length===b.size,'Remote blob size mismatch');blobs.set(b.hash,bytes)}
   if(!prior||blobs.size)entries.push({manifest,blobs});seen.add(revision);active.delete(revision);
  };
  // Current complete visibility snapshot avoids cursor races when grants change.
  const {assets}=await client.list();
  for(const a of assets){assertSync(isAssetId(a.assetId)&&isHash(a.head),'Invalid remote asset listing');const local=await library.getAsset(a.assetId);
   await collect(a.assetId,a.head);
   const info=await client.get(a.assetId);
   for(const rev of info.conflicts??[]){await collect(a.assetId,rev);addConflict(s,a.assetId,rev,'remote divergence')}
   if(local&&local.headRevisionId!==a.head){
    // One head being an ancestor of the other is plain ahead or behind, not a conflict.
    const reaches=async(from,to)=>{for(let id=from,n=0;id&&n<1024;n++){if(id===to)return true;id=(await library.getRevision(id)??entries.find(e=>e.manifest.revisionId===id)?.manifest)?.parentRevisionId}return false};
    if(!await reaches(a.head,local.headRevisionId)&&!await reaches(local.headRevisionId,a.head))addConflict(s,a.assetId,a.head,'local divergence')
   }
  }
  if(entries.length)await library.importRevisions(entries,{repairBlobs:true});
  for(const event of reply.changes??[])if(event.type==='delete'||event.type==='revoke'){if(!s.deleted.some(x=>x.seq===event.seq))s.deleted.push({assetId:event.assetId,type:event.type,seq:event.seq})}
  // Never delete local private data automatically; tombstones are visible diagnostics.
  s.visible=assets.map(a=>a.assetId);s.cursor=reply.cursor;await save(s);return {imported:entries.length,conflicts:structuredClone(s.conflicts)}
 });
 return {queue,push,pull,status:()=>serial(s=>structuredClone(s))};
}
