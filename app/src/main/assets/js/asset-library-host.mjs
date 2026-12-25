import {bindLinkedAssembly,listLinkedAssemblies,makeLinkedUnique} from './asset-library-links.mjs';
import {createMotionAsset} from './asset-library-motion.mjs';
import {openAssetLibrary} from './asset-library-store.mjs';
import {createRevision,createAssetId,hashBytes} from './asset-library-contract.mjs';
import {captureAssembly,inspectAssembly,inspectGlb,namespaceAssembly,mergeAssemblyBytes} from './asset-assembly.mjs';
import {inspectDependencies,recoverAssetBlobs,rollbackAsset,forkAsset,relinkAssetBlob} from './asset-library-revisions.mjs';
import {exportAssetPackage,importAssetPackage,parseAssetPackage} from './asset-library-package.mjs';
import {unpackProject} from './project-core.mjs';
import {createAssetSyncClient,openAssetSyncJournal,createAssetSyncSession} from './asset-library-sync.mjs';
const when=()=>new Date().toISOString();
const checked=bytes=>{if(!(bytes instanceof Uint8Array))throw Error('Asset bytes unavailable.');return bytes;};
export function createAssetHost({openStore=()=>openAssetLibrary(),snapshot,thumbnail,restore,restoreLegacy,confirmReplace=()=>true,saveFile,chooseFile,report=()=>{},benchmark,captureMotion,restoreMotion,busy=()=>false}={}){
 let dbPromise,working=false,connection=null;
 const db=()=>dbPromise??=openStore().catch(e=>{dbPromise=null;throw e;});
 async function exclusive(fn){if(working||busy())throw Error('Wait for the current asset or scene operation.');working=true;try{return await fn(await db());}finally{working=false;}}
 const read=async(item,store)=>{const id=item.revisionId??item.headRevisionId;if(!id)throw Error('Select an asset revision.');const m=await store.getRevision(id);if(!m||m.assetId!==item.assetId)throw Error('Asset revision missing.');return m;};
 async function requireConnection(){if(!connection)throw Error('Connect a configured reference library first.');return connection;}
 const sync={
  async connect({baseUrl,account,token}){const u=new URL(baseUrl);if(u.origin!==globalThis.location?.origin)throw Error('External sync transport is not deployed for this build. Use an explicitly configured same-origin reference server.');const c=createAssetSyncClient({baseUrl,token});const identity=await c.me();if(identity.account!==account)throw Error('Authenticated account does not match the entered account.');const journal=await openAssetSyncJournal({scope:u.origin+'|'+identity.account});connection?.journal.close();const library=await db();connection={client:c,journal,session:createAssetSyncSession({library,journal,client:c}),account};return {account,moderator:identity.moderator===true,connected:true};},
  disconnect(){connection?.journal.close();connection=null;return{connected:false};},
  async status(){if(!connection)return{connected:false};return {connected:true,account:connection.account,...await connection.session.status()};},
  async push(item,{allowUpload=false}={}){return exclusive(async store=>{const c=await requireConnection(),m=await read(item,store);const q=await c.session.queue(m.revisionId,{allowUpload});return c.session.push({revisionIds:q.revisionIds});});},
  async pull(){return exclusive(async()=>{const c=await requireConnection();return c.session.pull();});},
  async discover(query){return (await requireConnection()).client.discover(query);},
  async report(entry,{reason}){return (await requireConnection()).client.report(entry.assetId,reason);},
  async reports(){return (await requireConnection()).client.reports();},
  async moderate(entry,{action}){return (await requireConnection()).client.moderate(entry.id,action);},
  async grant(item,{account,role}){const c=await requireConnection();return c.client.grant(item.assetId,account,role);},
  async revoke(item,{account}){const c=await requireConnection();return c.client.grant(item.assetId,account,null);},
  async publish(item,options){const c=await requireConnection();return c.client.publish(item.assetId,options.public,item.revisionId??item.headRevisionId);}
 };
 async function savePayload(store,entry,{name,kind='assembly',tags=[],collection='',description='',license='unknown',provenance={},assetId,parentRevisionId=null,dependencies=[]}={}){
  const payload=checked(entry.bytes),hash=await hashBytes(payload),blobs=new Map([[hash,payload]]),specs=[{hash,size:payload.length,mime:entry.mime??'application/octet-stream',role:entry.role??'assembly'}];
  if(entry.motion){const motionBytes=new TextEncoder().encode(JSON.stringify(createMotionAsset(entry.motion))),h=await hashBytes(motionBytes);blobs.set(h,motionBytes);specs.push({hash:h,size:motionBytes.length,mime:'application/json',role:'animation'});}
  if(entry.thumbnail instanceof Uint8Array&&entry.thumbnail.length<=2*1024*1024){const h=await hashBytes(entry.thumbnail);blobs.set(h,entry.thumbnail);specs.push({hash:h,size:entry.thumbnail.length,mime:'image/png',role:'thumbnail'});}
  const logicalId=assetId??createAssetId();const refs=[...dependencies];for(const link of entry.links??[]){if(link.assetId===logicalId)throw Error('Make this self-linked instance unique before saving to its own asset.');if(!refs.some(d=>d.assetId===link.assetId&&d.revisionId===link.revisionId&&d.role==='linked-assembly'))refs.push({assetId:link.assetId,revisionId:link.revisionId,role:'linked-assembly'});}
  const m=await createRevision({version:1,assetId:logicalId,parentRevisionId,name,kind,description,tags,collection,createdAt:when(),blobs:specs,dependencies:refs,metadata:entry.summary??{},license,provenance});
  const result=await store.saveRevision(m,blobs,{expectedHead:parentRevisionId});return result.asset;
 }
 async function currentEntry(){const saved=await snapshot();const packed=saved.packageBytes?unpackProject(saved.packageBytes):{project:saved.project};const entry=captureAssembly(packed.project,packed.bytes);entry.links=listLinkedAssemblies(entry.bytes);try{entry.thumbnail=await thumbnail?.();}catch{}return entry;}
 return {
  async query(filters={}){const store=await db();return store.list({...filters,favorite:filters.favorite||undefined,query:filters.query??filters.search??''});},
  async preview(item,{signal}={}){const store=await db(),m=await read(item,store);if(signal?.aborted)return null;const spec=m.blobs.find(b=>b.role==='thumbnail');if(!spec)return null;const bytes=await store.getBlob(spec.hash);if(signal?.aborted||!bytes)return null;return new Blob([bytes],{type:'image/png'});},
  save:fields=>exclusive(async store=>{const entry=await currentEntry();return savePayload(store,entry,fields);}),
  saveMotion:(kind,name,fields={})=>exclusive(async store=>{const motion=createMotionAsset(await captureMotion(kind,name));if(kind==='rig'){const entry=await currentEntry();return savePayload(store,entry,{...fields,name,kind:'rig'});}const bytes=new TextEncoder().encode(JSON.stringify(motion));return savePayload(store,{bytes,role:'animation',mime:'application/json',summary:{motionKind:kind,duration:motion.duration??0}}, {...fields,name,kind});}),
  applyMotion:(item,options={})=>exclusive(async store=>{const m=await read(item,store),spec=m.blobs.find(b=>b.role==='animation');let motion;if(spec){const bytes=checked(await store.getBlob(spec.hash));motion=createMotionAsset(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));}else if(m.metadata?.motion)motion=createMotionAsset(m.metadata.motion);else throw Error('No reusable motion payload.');return restoreMotion(motion,options);}),
  saveRevision:(item,fields={})=>exclusive(async store=>{const a=await store.getAsset(item.assetId);if(!a)throw Error('Asset missing.');const old=await read(a,store);let entry;if(['pose','animation'].includes(old.kind)&&old.blobs.some(b=>b.role==='animation')){const motion=createMotionAsset(await captureMotion(old.kind,fields.name??old.name));if(old.blobs.some(b=>b.role==='assembly')){entry=await currentEntry();entry.motion=motion;}else entry={bytes:new TextEncoder().encode(JSON.stringify(motion)),role:'animation',mime:'application/json',summary:{motionKind:old.kind,duration:motion.duration??0}};}else{entry=await currentEntry();const kept=old.blobs.find(b=>b.role==='animation');if(kept)entry.motion=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(checked(await store.getBlob(kept.hash))));}return savePayload(store,entry,{...old,...fields,assetId:old.assetId,parentRevisionId:a.headRevisionId});}),
  async currentLinks(){return listLinkedAssemblies((await currentEntry()).bytes);},
  async makeCurrentLinksUnique(){return exclusive(async()=>{const entry=await currentEntry();let bytes=entry.bytes;for(const link of entry.links)bytes=makeLinkedUnique(bytes,link.instanceId).bytes;if(!entry.links.length)return false;await restore(inspectAssembly(bytes),{});return true;});},
  async insertLinked(item){return exclusive(async store=>{const m=await read(item,store),instanceId=createAssetId(),incoming=await bindLinkedAssembly(store,m,{instanceId}),base=await currentEntry();const merged=mergeAssemblyBytes(base.bytes,incoming.bytes,{instanceId,offset:[0,0,0]});await restore({...inspectAssembly(merged.bytes),skipped:merged.skipped},m);return true;});},
  async insert(item,{makeUnique=false,additive=false,offset=[0,0,0]}={}){return exclusive(async store=>{const m=await read(item,store);const dep=await recoverAssetBlobs(store,m);if(dep.missing.length||dep.missingDependencies.length)throw Error('Pinned dependencies missing. Verify or recover first.');const spec=m.blobs.find(b=>b.role==='assembly'||b.role==='assembly-legacy');if(!spec)throw Error('No assembly payload.');const bytes=checked(await store.getBlob(spec.hash));if(!additive&&!await confirmReplace(m.name))return false;
   if(spec.role==='assembly-legacy'){if(additive)throw Error('Open and resave this legacy asset as a complete assembly first.');inspectGlb(bytes);await restoreLegacy(bytes,m);}
   else {let candidate=bytes;if(makeUnique||additive)for(const link of listLinkedAssemblies(candidate))candidate=makeLinkedUnique(candidate,link.instanceId).bytes;const merged=additive?mergeAssemblyBytes((await currentEntry()).bytes,candidate,{instanceId:createAssetId(),offset}):null;const data=inspectAssembly(merged?merged.bytes:makeUnique?namespaceAssembly(candidate,createAssetId()).bytes:candidate);await restore(merged?{...data,skipped:merged.skipped}:data,m);}
   return true;});},
  async updateMetadata(item,changes,{expectedHead,granted}={}){const store=await db();
   if(Object.keys(changes).every(k=>k==='favorite'))return store.updateAssetMetadata(item.assetId,changes,{expectedHead,granted});
   const current=await store.getAsset(item.assetId),m=await read(current,store);const allowed=Object.fromEntries(Object.entries(changes).filter(([k])=>['name','description','collection','tags','license','provenance'].includes(k)));
   if(allowed.provenance)allowed.provenance={...m.provenance,...allowed.provenance};const revised=await createRevision({...m,...allowed,parentRevisionId:m.revisionId,createdAt:when()});return (await store.saveRevision(revised,new Map(),{expectedHead:m.revisionId})).asset;},

  async history(item){return (await db()).listRevisions(item.assetId);},
  async reverseDependencies(item){const store=await db();return store.reverseDependencies(item.assetId,item.revisionId??item.headRevisionId);},
  async addDependency(item,{assetId,revisionId,role}){return exclusive(async store=>{const a=await store.getAsset(item.assetId),old=await read(a,store),dep=await read({assetId,revisionId},store);if(dep.assetId===old.assetId)throw Error('Choose another asset.');const revised=await createRevision({...old,parentRevisionId:old.revisionId,createdAt:when(),dependencies:[...old.dependencies,{assetId:dep.assetId,revisionId:dep.revisionId,role}]});return (await store.saveRevision(revised,new Map(),{expectedHead:old.revisionId})).asset;});},
  async dependencies(item){const store=await db(),m=await read(item,store);return inspectDependencies(store,m);},
  async verify(item){const store=await db(),m=await read(item,store);return recoverAssetBlobs(store,m);},
  async remoteRecover(item,{allowRemote=false}={}){const store=await db(),m=await read(item,store),c=await requireConnection();return recoverAssetBlobs(store,m,{allowRemote,remote:(spec,revision)=>c.client.download(revision.assetId,revision.revisionId,spec.hash)});},
  async recover(item,opts={}){const store=await db(),m=await read(item,store);return recoverAssetBlobs(store,m,opts);},
  async rollback(item,revisionId,{expectedHead,granted}={}){return exclusive(async store=>{const a=await store.getAsset(item.assetId);return rollbackAsset(store,item.assetId,revisionId,{expectedHead:expectedHead??a.headRevisionId,granted});});},
  async pin(item,revision,{expectedHead,granted}={}){const store=await db();return store.pinRevision(item.assetId,typeof revision==='string'?revision:revision?.revisionId??null,{expectedHead,granted});},
  async relink(item,bytes,hash){return exclusive(async store=>{if(hash&&await hashBytes(bytes)!==hash)throw Error('Selected file does not match the expected hash.');return relinkAssetBlob(store,await read(item,store),bytes);});},
  async fork(item,name){return exclusive(async store=>{const m=await read(item,store);return forkAsset(store,m.revisionId,{assetId:createAssetId(),name});});},
  async usage(){return (await db()).usage();},async compactStorage(opts){return (await db()).compactStorage(opts);},async setQuota(bytes){return (await db()).setQuota(bytes);},
  async garbageCollect(opts){return (await db()).garbageCollect(opts);},
  async migrate(){return exclusive(async store=>store.migrateLegacy());},
  async exportPackage(item,{save=true,granted}={}){return exclusive(async store=>{const m=await read(item,store),bytes=await exportAssetPackage(store,m.assetId,m.revisionId);if(bytes.length>25*1024*1024)throw Error('Portable package exceeds native 25 MiB limit.');granted?.();if(save)await saveFile?.(m.name+'.scultaasset','application/octet-stream',bytes);return bytes;});},
  async importBytes(bytes,{granted}={}){return exclusive(async store=>{const parsed=await parseAssetPackage(bytes);for(const m of parsed.manifests){for(const spec of m.blobs){const payload=parsed.blobs.get(spec.hash);if(spec.role==='assembly')inspectAssembly(payload);if(spec.role==='assembly-legacy')inspectGlb(payload);if(spec.role==='animation'&&spec.mime==='application/json')createMotionAsset(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(payload)));}}return importAssetPackage(store,bytes,{granted});});},
  importPackage:()=>chooseFile?.(),
  async createBenchmark(id){return exclusive(async store=>{const entry=await benchmark(id);return savePayload(store,entry,entry.fields);});},
  sync, get busy(){return working;}
 };
}
