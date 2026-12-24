// Durable, explicit local metadata edit queue. No credentials, network URI,
// mesh buffers or lease tokens are persisted. Users reconnect with an invitation.
import {SyncClient} from './gap16-sync.mjs';
const MAX_BYTES=512*1024,MAX_RECORDS=8,fields=new Set(['name','tags','collection','visible','locked']);
function id(v){if(typeof v!=='string'||! /^[a-zA-Z0-9._:-]{1,128}$/.test(v))throw Error('Invalid offline queue identity.');return v;}
function sanitize(value){
 const {projectId,sessionId,base,queue}=value??{};
 id(projectId);id(sessionId);
 if(!Array.isArray(queue)||queue.length>128||queue.some(op=>op?.lease!==undefined||!Array.isArray(op?.updates)||op.updates.some(row=>Object.keys(row.changes??{}).some(k=>!fields.has(k)))))
  throw Error('Offline queues can persist metadata only, without mesh leases.');
 const validated=new SyncClient(base,queue);validated.localSnapshot;
 // Use exact original base, never infer acknowledged revisions from newer remote snapshot.
 return {version:1,projectId,sessionId,base:{revision:base.revision,nodes:structuredClone(base.nodes),geometry:structuredClone(base.geometry)},queue:validated.exportQueue()};
}
export function encodeOfflineQueue(value){
 const raw=JSON.stringify(sanitize(value));
 if(new TextEncoder().encode(raw).byteLength>MAX_BYTES)throw Error('Offline queue exceeds storage limit.');
 return raw;
}
export function decodeOfflineQueue(raw,identity){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).byteLength>MAX_BYTES)throw Error('Offline queue exceeds storage limit.');
 const value=JSON.parse(raw);
 if(value?.version!==1||value.projectId!==identity.projectId||value.sessionId!==identity.sessionId)throw Error('Offline queue identity mismatch.');
 return sanitize(value);
}
function req(r){return new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error??Error('Offline queue storage error.'));});}
function done(tx){return new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=()=>fail(tx.error??Error('Offline queue storage aborted.'));tx.onerror=()=>fail(tx.error??Error('Offline queue storage error.'));});}
export async function openOfflineQueueStore(indexedDB=globalThis.indexedDB){
 if(!indexedDB)throw Error('Offline queue storage unavailable.');
 const open=indexedDB.open('sculta-sync-queue',1);open.onupgradeneeded=()=>open.result.createObjectStore('queues');
 const db=await req(open);db.onversionchange=()=>db.close();
 const key=identity=>id(identity.projectId)+'|'+id(identity.sessionId);
 async function get(identity){
  const tx=db.transaction('queues','readonly'),complete=done(tx);complete.catch(()=>{});
  const raw=await req(tx.objectStore('queues').get(key(identity)));await complete;
  return raw===undefined?null:decodeOfflineQueue(raw,identity);
 }
 async function put(value){
  const raw=encodeOfflineQueue(value),k=key(value);
  const tx=db.transaction('queues','readwrite'),complete=done(tx);complete.catch(()=>{});
  try{
   const store=tx.objectStore('queues');const keys=await req(store.getAllKeys());
   if(!keys.includes(k)&&keys.length>=MAX_RECORDS)throw Error('Offline queue store full; discard an old queue first.');
   store.put(raw,k);await complete;
  }catch(error){try{tx.abort();}catch{}await complete.catch(()=>{});throw error;}
 }
 async function remove(identity){
  const tx=db.transaction('queues','readwrite'),complete=done(tx);complete.catch(()=>{});tx.objectStore('queues').delete(key(identity));await complete;
 }
 return {get,put,remove,close:()=>db.close()};
}
