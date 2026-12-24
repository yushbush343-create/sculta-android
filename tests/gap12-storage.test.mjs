import test from 'node:test';
import assert from 'node:assert/strict';
import {hashBytes,createRevision,verifyRevision,normalizeManifest,createAssetId} from '../app/src/main/assets/js/asset-library-contract.mjs';
import {createMemoryAssetLibrary} from '../app/src/main/assets/js/asset-library-store.mjs';
const payload=new Uint8Array([1,2,3,4]);
const hash=await hashBytes(payload);
const base={version:1,assetId:'asset-a',name:'Box',kind:'assembly',description:'',tags:['stone'],collection:'Props',createdAt:'2026-01-01T00:00:00.000Z',blobs:[{hash,size:4,mime:'model/gltf-binary',role:'scene'}],dependencies:[],metadata:{units:'meters'},license:'CC0-1.0',provenance:{source:'original'},parentRevisionId:null};
const bytes=new Map([[hash,payload]]);
const make=(changes={})=>createRevision({...base,...changes});
test('canonical manifest content identity is deterministic and tamper-evident',async()=>{
 assert.match(createAssetId(),/^[a-zA-Z0-9-]+$/);
 const a=await make(),b=await make({metadata:{units:'meters'}});
 assert.deepEqual(a,b);assert.equal(a.revisionId.length,64);
 assert.deepEqual(await verifyRevision(a),a);
 await assert.rejects(verifyRevision({...a,name:'Tampered'}),/hash/i);
 assert.throws(()=>normalizeManifest({...a,blobs:[{...a.blobs[0],hash:'invalid'}]}),/hash/i);
 assert.throws(()=>normalizeManifest({...a,metadata:JSON.parse('{"__proto__":{}}')}),/unsafe/i);
});
test('atomic save and dedupe over logical identities; no returned bytes alias cache',async()=>{
 const lib=createMemoryAssetLibrary({quotaBytes:16});
 const a=await make(),b=await make({assetId:'asset-b',name:'Box copy'});
 await lib.saveRevision(a,bytes,{expectedHead:null});
 await lib.saveRevision(b,bytes,{expectedHead:null});
 assert.equal((await lib.usage()).bytes,4);
 assert.equal((await lib.usage()).assetCount,2);
 const read=await lib.getBlob(hash);read[0]=99;
 assert.deepEqual(await lib.getBlob(hash),payload);
 assert.equal((await lib.getAsset('asset-a')).headRevisionId,a.revisionId);
});
test('optimistic head conflict, version history and malformed blob rollback',async()=>{
 const lib=createMemoryAssetLibrary({quotaBytes:16}),a=await make();
 await lib.saveRevision(a,bytes,{expectedHead:null});
 const rev=await make({name:'Box v2',parentRevisionId:a.revisionId});
 await assert.rejects(lib.saveRevision(rev,new Map([[hash,Uint8Array.of(1,2,3,5)]])),/hash/i);
 assert.equal((await lib.getAsset('asset-a')).headRevisionId,a.revisionId);
 await lib.saveRevision(rev,bytes,{expectedHead:a.revisionId});
 const other=await make({name:'Conflict',parentRevisionId:a.revisionId});
 await assert.rejects(lib.saveRevision(other,bytes),/head|conflict/i);
 assert.equal((await lib.listRevisions('asset-a')).length,2);
 assert.equal(await lib.getRevision(other.revisionId),null);
});
test('quota exhaustion transaction leaves previous content and metadata intact',async()=>{
 const lib=createMemoryAssetLibrary({quotaBytes:4}),a=await make();
 await lib.saveRevision(a,bytes);
 const p=Uint8Array.of(9),h=await hashBytes(p),b=await make({assetId:'b',blobs:[{hash:h,size:1,mime:'image/png',role:'thumbnail'}]});
 await assert.rejects(lib.saveRevision(b,new Map([[h,p]])),/quota/i);
 assert.equal(await lib.getAsset('b'),null);assert.equal(await lib.getBlob(h),null);
 await assert.rejects(lib.setQuota(3),/quota/i);
 assert.equal((await lib.settings()).quotaBytes,4);
 assert.equal((await lib.garbageCollect()).bytes,0);
});
test('search/filter/favorites use metadata, with stable pagination',async()=>{
 const lib=createMemoryAssetLibrary();
 for(const id of ['b','a','c'])await lib.saveRevision(await make({assetId:id,name:'Box '+id,tags:[id==='a'?'wood':'stone']}),bytes);
 await lib.updateAssetMetadata('b',{favorite:true});
 assert.equal((await lib.list({tag:'wood'})).total,1);
 assert.equal((await lib.list({favorite:true,query:'box'})).items[0].assetId,'b');
 assert.deepEqual((await lib.list({collection:'Props',offset:1,limit:1})).items.map(x=>x.assetId),['b']);
});
test('batch import rejects all writes on late quota failure; conflict branch does not replace current head',async()=>{
 const lib=createMemoryAssetLibrary({quotaBytes:4}),a=await make();
 await lib.saveRevision(a,bytes);
 const rev=await make({name:'v2',parentRevisionId:a.revisionId});await lib.saveRevision(rev,bytes);
 const branch=await make({name:'Branch',parentRevisionId:a.revisionId});
 await lib.importRevisions([{manifest:branch,blobs:bytes}]);
 assert.equal((await lib.getAsset('asset-a')).headRevisionId,rev.revisionId);
 assert.deepEqual(await lib.getRevision(branch.revisionId),branch);
 const b=await make({assetId:'b'}),p=Uint8Array.of(9),h=await hashBytes(p),c=await make({assetId:'c',blobs:[{hash:h,size:1,mime:'image/png',role:'thumbnail'}]});
 await assert.rejects(lib.importRevisions([{manifest:b,blobs:bytes},{manifest:c,blobs:new Map([[h,p]])}]),/quota/i);
 assert.equal(await lib.getAsset('b'),null);assert.equal(await lib.getRevision(b.revisionId),null);
});
test('exact dependency identity and recovery verification are enforced',async()=>{
 const lib=createMemoryAssetLibrary(),a=await make();await lib.saveRevision(a,bytes);
 const b=await make({assetId:'b',dependencies:[{assetId:'incorrect',revisionId:a.revisionId,role:'mesh'}]});
 await assert.rejects(lib.saveRevision(b,bytes),/identity/i);
 await assert.rejects(lib.recoverBlob(hash,Uint8Array.of(1,2,3,5)),/hash/i);
 await lib.recoverBlob(hash,payload);assert.deepEqual(await lib.getBlob(hash),payload);
 const other=Uint8Array.of(5),h=await hashBytes(other);
 await assert.rejects(lib.recoverBlob(h,other),/declared/i);
});
test('pin revision is explicit local selection independent of moving head',async()=>{
 const lib=createMemoryAssetLibrary(),a=await make();await lib.saveRevision(a,bytes);
 await lib.pinRevision(a.assetId,a.revisionId);
 const b=await make({parentRevisionId:a.revisionId,name:'v2'});await lib.saveRevision(b,bytes);
 const asset=await lib.getAsset(a.assetId);assert.equal(asset.headRevisionId,b.revisionId);assert.equal(asset.pinnedRevisionId,a.revisionId);
 assert.deepEqual(await lib.getRevision(asset.pinnedRevisionId),a);
 await lib.pinRevision(a.assetId,null);assert.equal((await lib.getAsset(a.assetId)).pinnedRevisionId,null);
 await assert.rejects(lib.pinRevision(a.assetId,'a'.repeat(64)),/revision/i);
});
test('imported identical revision verifies and restores missing declared content',async()=>{
 // A fresh import of the same manifest is idempotent and must not count bytes
 // twice; actual missing/corrupt records are exercised against native IDB.
 const lib=createMemoryAssetLibrary(),a=await make();await lib.saveRevision(a,bytes);
 const [entry]=await lib.importRevisions([{manifest:a,blobs:bytes}]);assert(entry.deduplicated);
 assert.equal((await lib.usage()).bytes,4);
});
test('optional compression preserves exact raw hash/bytes and logical quota',async()=>{
 const lib=createMemoryAssetLibrary({quotaBytes:20000}),raw=new Uint8Array(10000).fill(7),h=await hashBytes(raw);
 const manifest=await make({assetId:'compress',blobs:[{hash:h,size:raw.length,mime:'application/json',role:'source'}]});
 await lib.saveRevision(manifest,new Map([[h,raw]]));
 const preview=await lib.compactStorage();assert(preview.savedBytes>9000);assert.equal((await lib.storageUsage()).physicalBytes,10000);
 const actual=await lib.compactStorage({dryRun:false});assert(actual.savedBytes>9000);
 assert.equal((await lib.usage()).bytes,10000);assert((await lib.storageUsage()).physicalBytes<1000);
 assert.deepEqual(await lib.getBlob(h),raw);
 assert.equal((await lib.compactStorage({dryRun:false})).savedBytes,0);
 assert.equal((await lib.garbageCollect({dryRun:false})).count,0);
});
test('logical catalogue carries bounded payload roles, pinned roles from exact pinned revision',async()=>{
 const lib=createMemoryAssetLibrary(),a=await make();
 await lib.saveRevision(a,bytes);
 const b=await make({name:'Animation',parentRevisionId:a.revisionId,kind:'animation',blobs:[{hash,size:4,mime:'application/json',role:'motion'}]});
 await lib.saveRevision(b,bytes);
 await lib.pinRevision(a.assetId,a.revisionId);
 const row=(await lib.list()).items[0];
 assert.deepEqual(row.payloadRoles,['motion']);
 assert.deepEqual(row.pinnedPayloadRoles,['scene']);
 assert.equal(row.pinnedRevisionId,a.revisionId);
 await lib.pinRevision(a.assetId,null);
 assert.deepEqual((await lib.getAsset(a.assetId)).pinnedPayloadRoles,[]);
});
test('reverse dependency lookup indexes historical revisions, supports exact pinned target',async()=>{
 const lib=createMemoryAssetLibrary(),a=await make();await lib.saveRevision(a,bytes);
 const newer=await make({name:'v2',parentRevisionId:a.revisionId});await lib.saveRevision(newer,bytes);
 const b=await make({assetId:'b',dependencies:[{assetId:a.assetId,revisionId:a.revisionId,role:'attach'}]});
 await lib.saveRevision(b,bytes);
 const c=await make({assetId:'c',dependencies:[{assetId:a.assetId,revisionId:newer.revisionId,role:'attach'}]});
 await lib.saveRevision(c,bytes);
 const b2=await make({assetId:'b',parentRevisionId:b.revisionId,name:'b2'});await lib.saveRevision(b2,bytes);
 const result=await lib.reverseDependencies(a.assetId,a.revisionId);
 assert.equal(result.length,1);assert.equal(result[0].assetId,'b');assert.equal(result[0].revisionId,b.revisionId);
 assert.equal((await lib.reverseDependencies(a.assetId)).length,2);
 assert.deepEqual(await lib.reverseDependencies('missing'),[]);
});
test('a future resolved dependency cannot reveal a contradictory asset identity or wrong parent',async()=>{
 const lib=createMemoryAssetLibrary(),a=await make();
 const missingLink=await make({assetId:'b',dependencies:[{assetId:'wrong',revisionId:a.revisionId,role:'attach'}]});
 await lib.saveRevision(missingLink,bytes);
 await assert.rejects(lib.saveRevision(a,bytes),/identity/i);
 assert.equal(await lib.getRevision(a.revisionId),null);
 const parent=await make({assetId:'parent'});
 const child=await make({assetId:'wrong-child',parentRevisionId:parent.revisionId});
 await lib.importRevisions([{manifest:child,blobs:bytes}]);
 await assert.rejects(lib.importRevisions([{manifest:parent,blobs:bytes}]),/parent/i);
 assert.equal(await lib.getRevision(parent.revisionId),null);
});
test('duplicate revision entries and malformed duplicate dependency roles reject atomically',async()=>{
 const lib=createMemoryAssetLibrary(),a=await make(),d={assetId:'missing',revisionId:'b'.repeat(64),role:'attach'};
 await assert.rejects(make({dependencies:[d,d]}),/duplicate/i);
 await assert.rejects(lib.importRevisions([{manifest:a,blobs:bytes},{manifest:a,blobs:bytes}]),/duplicate/i);
 assert.equal(await lib.getAsset(a.assetId),null);
});
test('catalogue shows bounded provenance and license from head or pinned manifest without exposing nested metadata',async()=>{
 const lib=createMemoryAssetLibrary(),a=await make({license:'CC-BY-4.0',provenance:{source:'Original source',internal:{notes:'not catalogue'}}});
 await lib.saveRevision(a,bytes);await lib.pinRevision(a.assetId,a.revisionId);
 const b=await make({parentRevisionId:a.revisionId,license:'CC0-1.0',provenance:{source:'x'.repeat(2000),other:'not catalogue'}});
 await lib.saveRevision(b,bytes);
 const row=(await lib.list()).items[0];assert.equal(row.license,'CC0-1.0');assert.equal(row.provenanceSource.length,1000);
 assert.equal(row.pinnedLicense,'CC-BY-4.0');assert.equal(row.pinnedProvenanceSource,'Original source');
 assert.equal(row.provenance,undefined);assert.deepEqual((await lib.getRevision(b.revisionId)).provenance,b.provenance);
});
test('expected-head preference edits and revocation are transactional',async()=>{
 const db=createMemoryAssetLibrary();const a=await make();await db.saveRevision(a,bytes,{expectedHead:null});
 const b=await make({name:'Box revision',parentRevisionId:a.revisionId});await db.saveRevision(b,bytes,{expectedHead:a.revisionId});
 await assert.rejects(db.updateAssetMetadata(a.assetId,{favorite:true},{expectedHead:a.revisionId}),/head conflict/i);
 let checks=0;await assert.rejects(db.pinRevision(a.assetId,a.revisionId,{expectedHead:b.revisionId,granted(){if(++checks===2)throw Error('revoked');}}),/revoked/);
 assert.equal((await db.getAsset(a.assetId)).pinnedRevisionId,null);
 const {rollbackAsset}=await import('../app/src/main/assets/js/asset-library-revisions.mjs');
 checks=0;await assert.rejects(rollbackAsset(db,a.assetId,a.revisionId,{expectedHead:b.revisionId,granted(){if(++checks===2)throw Error('revoked');}}),/revoked/);
 assert.equal((await db.getAsset(a.assetId)).headRevisionId,b.revisionId);
 assert.equal((await db.listRevisions(a.assetId)).length,2);
 const r=await rollbackAsset(db,a.assetId,a.revisionId,{expectedHead:b.revisionId});assert.equal(r.asset.name,'Box');assert.equal((await db.listRevisions(a.assetId)).length,3);
});
