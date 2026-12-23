import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT??'/opt/codex/cua_node/lib/node_modules/playwright');
const root=resolve('app/src/main/assets');
const server=createServer(async(req,res)=>{try{
 const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);
 if(!p.startsWith(root+'/'))throw Error('path');
 res.setHeader('Content-Type','text/javascript');res.end(await readFile(p));
}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/tmp/g12/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
try{
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/js/asset-library-contract.mjs');
 const result=await page.evaluate(async()=>{
  const {openAssetLibrary}=await import('/js/asset-library-store.mjs'),{createRevision,hashBytes}=await import('/js/asset-library-contract.mjs');
  const data=Uint8Array.of(1,2,3,4),hash=await hashBytes(data),bytes=new Map([[hash,data]]);
  const base={assetId:'fixture',name:'One',kind:'assembly',createdAt:'2026-01-01T00:00:00.000Z',blobs:[{hash,size:4,mime:'model/gltf-binary',role:'scene'}]};
  const first=await createRevision(base);
  let store=await openAssetLibrary({name:'gap12-browser-test',quotaBytes:4});
  await store.saveRevision(first,bytes);
  store.close();
  store=await openAssetLibrary({name:'gap12-browser-test'});
  const reopen=Array.from(await store.getBlob(hash));
  const second=await createRevision({...base,assetId:'second',name:'Two'}),other=Uint8Array.of(8),h=await hashBytes(other),bad=await createRevision({...base,assetId:'bad',name:'Bad',blobs:[{hash:h,size:1,mime:'image/png',role:'thumbnail'}]});
  let quotaRejected=false;
  try{await store.importRevisions([{manifest:second,blobs:bytes},{manifest:bad,blobs:new Map([[h,other]])}]);}catch(e){quotaRejected=/quota/i.test(e.message);}
  const rollback=await store.getAsset('second')===null&&await store.getRevision(second.revisionId)===null&&await store.getBlob(h)===null;
  await store.saveRevision(second,bytes);
  const usage=await store.usage();
  // Corrupt the existing physical IndexedDB payload and prove read fails,
  // then restore exact content from an identical verified package revision.
  function corrupt(mode){return new Promise((resolve,reject)=>{
   const r=indexedDB.open('gap12-browser-test',6);
   r.onsuccess=()=>{const db=r.result,tx=db.transaction('blobs','readwrite'),s=tx.objectStore('blobs');
    if(mode==='delete')s.delete(hash);else s.put({hash,size:4,data:Uint8Array.of(9,9,9,9).buffer},hash);
    tx.oncomplete=()=>{db.close();resolve();};tx.onerror=reject;};
   r.onerror=reject;
  });}
  await corrupt('replace');let corruptRejected=false;try{await store.getBlob(hash)}catch(e){corruptRejected=/hash/i.test(e.message);}
  await store.importRevisions([{manifest:first,blobs:bytes}],{preserveHeads:true,repairBlobs:true});
  const corruptRestored=Array.from(await store.getBlob(hash));
  await corrupt('delete');await store.importRevisions([{manifest:first,blobs:bytes}],{preserveHeads:true,repairBlobs:true});
  const missingRestored=Array.from(await store.getBlob(hash)),repairUsage=await store.usage();
  // Separate concurrently opened store instances must see each other's edits.
  const otherTab=await openAssetLibrary({name:'gap12-browser-test'});
  await store.list({limit:50});await otherTab.list({limit:50});
  const v2=await createRevision({...base,name:'One v2',parentRevisionId:first.revisionId});
  const v3=await createRevision({...base,name:'One conflict',parentRevisionId:first.revisionId});
  const concurrent=await Promise.allSettled([store.saveRevision(v2,bytes,{expectedHead:first.revisionId}),otherTab.saveRevision(v3,bytes,{expectedHead:first.revisionId})]);
  const conflict=concurrent.filter(x=>x.status==='fulfilled').length===1&&concurrent.filter(x=>x.status==='rejected'&&/conflict/i.test(x.reason.message)).length===1;
  const visible=await store.getAsset(first.assetId),visibleOther=await otherTab.getAsset(first.assetId);
  const listed=(await store.list({limit:50})).items.find(a=>a.assetId===first.assetId),listedOther=(await otherTab.list({limit:50})).items.find(a=>a.assetId===first.assetId);
  const crossTabSame=visible.headRevisionId===visibleOther.headRevisionId&&listed.headRevisionId===visible.headRevisionId&&listedOther.headRevisionId===visible.headRevisionId;
  await otherTab.updateAssetMetadata(first.assetId,{favorite:true});
  const crossTabFavorite=(await store.list({favorite:true})).items[0].assetId===first.assetId;otherTab.close();
  // Actual legacy IndexedDB data, migrated without deleting the original.
  const old=await new Promise((resolve,reject)=>{const r=indexedDB.open('sculta-library',1);r.onupgradeneeded=()=>{r.result.createObjectStore('catalogue');r.result.createObjectStore('models');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
  await new Promise((resolve,reject)=>{const tx=old.transaction(['catalogue','models'],'readwrite');tx.objectStore('catalogue').put({name:'Legacy one',kind:'mesh',category:'Props',credit:'Original'},'Legacy one');tx.objectStore('models').put(data.buffer,'Legacy one');tx.oncomplete=resolve;tx.onerror=reject;});
  old.close();
  const migration=await store.migrateLegacy(),again=await store.migrateLegacy();
  const assets=await store.listAssets(),legacy=assets.find(a=>a.name==='Legacy one'),manifest=await store.getRevision(legacy.headRevisionId);
  store.close();
  const compressedStore=await openAssetLibrary({name:'gap12-compact-test',quotaBytes:20000});
  const compressible=new Uint8Array(10000).fill(7),compressHash=await hashBytes(compressible);
  const cm=await createRevision({...base,assetId:'compress',blobs:[{hash:compressHash,size:10000,mime:'application/json',role:'source'}]});
  await compressedStore.saveRevision(cm,new Map([[compressHash,compressible]]));
  const beforeCompact=await compressedStore.storageUsage(),at=performance.now(),compact=await compressedStore.compactStorage({dryRun:false}),compactMs=performance.now()-at,afterCompact=await compressedStore.storageUsage();
  const afterDecode=await compressedStore.getBlob(compressHash),decodeExact=afterDecode.length===10000&&afterDecode.every(x=>x===7);
  compressedStore.close();
  const compactReload=await openAssetLibrary({name:'gap12-compact-test'});
  // Compression read/verify/CAS may race a verified recovery writing raw bytes.
  const race=await Promise.allSettled([compactReload.compactStorage({dryRun:false}),compactReload.recoverBlob(compressHash,compressible)]);
  const raceExact=race.every(x=>x.status==='fulfilled')&&(await compactReload.getBlob(compressHash)).every(x=>x===7);
  const raceUsage=(await compactReload.usage()).bytes;
  const exactReload=(await compactReload.getBlob(compressHash)).every(x=>x===7);
  // Inject an unreferenced physical cache blob, then dry-run and explicit GC.
  const orphan=Uint8Array.of(7,8,9),orphanHash=await hashBytes(orphan);
  await new Promise((resolve,reject)=>{const r=indexedDB.open('gap12-compact-test',6);r.onsuccess=()=>{const db=r.result,tx=db.transaction('blobs','readwrite');tx.objectStore('blobs').put({hash:orphanHash,size:3,data:orphan.buffer},orphanHash);tx.oncomplete=()=>{db.close();resolve();};tx.onerror=reject;};r.onerror=reject;});
  const gcDry=await compactReload.garbageCollect(),orphanStill=(await compactReload.getBlob(orphanHash))?.length===3;
  const gc=await compactReload.garbageCollect({dryRun:false}),orphanGone=(await compactReload.getBlob(orphanHash))===null;
  const retained=(await compactReload.getBlob(compressHash)).length===10000,usageAfterGC=await compactReload.usage();compactReload.close();
  // Native schema v3 fixture, then actual v4 migration.
  const dependent=await createRevision({...base,assetId:'dependent',name:'Dependent',dependencies:[{assetId:first.assetId,revisionId:first.revisionId,role:'linked'}]});
  const migrationName='gap12-v3-index-audit';
  const v3db=await new Promise((resolve,reject)=>{const r=indexedDB.open(migrationName,3);r.onupgradeneeded=()=>{for(const key of ['assets','revisions','blobs','settings','legacy'])r.result.createObjectStore(key);r.transaction.objectStore('revisions').createIndex('assetId','assetId');r.transaction.objectStore('blobs').createIndex('size','size');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const tx=v3db.transaction(['assets','revisions'],'readwrite');tx.objectStore('revisions').put(first,first.revisionId);tx.objectStore('revisions').put(dependent,dependent.revisionId);tx.objectStore('assets').put({assetId:first.assetId,name:'One',headRevisionId:first.revisionId,pinnedRevisionId:first.revisionId,tags:[]},first.assetId);tx.objectStore('assets').put({assetId:dependent.assetId,name:'Dependent',headRevisionId:dependent.revisionId,tags:[]},dependent.assetId);tx.oncomplete=resolve;tx.onerror=reject;});v3db.close();
  const upgraded=await openAssetLibrary({name:migrationName});
  const upgradedRow=await upgraded.getAsset(first.assetId),reverse=await upgraded.reverseDependencies(first.assetId,first.revisionId);upgraded.close();
  return {raceExact,raceUsage,upgradedRow,reverse,beforeCompact,compact,compactMs,afterCompact,decodeExact,exactReload,gcDry,orphanStill,gc,orphanGone,retained,usageAfterGC,reopen,quotaRejected,rollback,usage,corruptRejected,corruptRestored,missingRestored,repairUsage,conflict,crossTabSame,crossTabFavorite,migration,again,legacyRole:manifest.blobs[0].role,legacyCredit:manifest.metadata.credit};
 });
 assert.deepEqual(result.reopen,[1,2,3,4]);assert(result.quotaRejected&&result.rollback);assert.equal(result.usage.bytes,4);assert.equal(result.usage.assetCount,2);assert(result.corruptRejected&&result.conflict&&result.crossTabSame&&result.crossTabFavorite);assert.deepEqual(result.corruptRestored,[1,2,3,4]);assert.deepEqual(result.missingRestored,[1,2,3,4]);assert.equal(result.repairUsage.bytes,4);
 assert.deepEqual(result.migration,{migrated:1,skipped:0});assert.deepEqual(result.again,{migrated:0,skipped:1});assert.equal(result.legacyRole,'assembly-legacy');assert.equal(result.legacyCredit,'Original');
 assert(result.raceExact);assert.equal(result.raceUsage,10000);assert.deepEqual(result.upgradedRow.payloadRoles,['scene']);assert.deepEqual(result.upgradedRow.pinnedPayloadRoles,['scene']);assert.equal(result.reverse[0].assetId,'dependent');assert.equal(result.beforeCompact.physicalBytes,10000);assert(result.afterCompact.physicalBytes<1000);assert.equal(result.afterCompact.bytes,10000);assert(result.decodeExact&&result.exactReload);assert.equal(result.gcDry.count,1);assert(result.orphanStill&&result.orphanGone&&result.retained);assert.equal(result.gc.count,1);assert.equal(result.usageAfterGC.bytes,10000);
 console.log(JSON.stringify(result));
}finally{await browser.close();server.close();}
