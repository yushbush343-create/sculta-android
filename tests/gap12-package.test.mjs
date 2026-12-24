import test from 'node:test';
import assert from 'node:assert/strict';
import {exportAssetPackage,parseAssetPackage,importAssetPackage} from '../app/src/main/assets/js/asset-library-package.mjs';
import {createRevision,hashBytes} from '../app/src/main/assets/js/asset-library-contract.mjs';
test('package includes pinned manifest closure, checksum verification and one batch import',async()=>{
 const payload=new Uint8Array([1,2,3]),hash=await hashBytes(payload);
 const base={version:1,assetId:'asset-b',parentRevisionId:null,name:'Asset B',kind:'mesh',description:'',tags:[],collection:'',createdAt:'2026-01-01T00:00:00Z',blobs:[{hash,size:3,mime:'application/octet-stream',role:'mesh'}],dependencies:[],metadata:{},license:'original',provenance:{}};
 const b=await createRevision(base),a=await createRevision({...base,assetId:'asset-a',name:'Asset A',dependencies:[{assetId:b.assetId,revisionId:b.revisionId,role:'mesh'}]});
 const src={getRevision:async(id)=>[a,b].find(m=>m.revisionId===id),getBlob:async()=>payload};
 const bytes=await exportAssetPackage(src,a.assetId,a.revisionId),parsed=await parseAssetPackage(bytes);assert.equal(parsed.manifests.length,2);assert.equal(parsed.blobs.size,1);
 let calls=0;const dest={getRevision:async()=>null,importRevisions:async(entries)=>{calls++;assert.equal(entries.length,2);return entries.length;}};
 await importAssetPackage(dest,bytes);assert.equal(calls,1);const invalid=bytes.slice();invalid[invalid.length-1]^=0xff;await assert.rejects(importAssetPackage(dest,invalid),/hash|checksum/i);assert.equal(calls,1);
});
test('real memory store rollback, pinned history roundtrip and fork',async()=>{
 const {createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs');
 const {rollbackAsset,forkAsset}=await import('../app/src/main/assets/js/asset-library-revisions.mjs');
 const src=createMemoryAssetLibrary(),v=new Uint8Array([9,8,7]),hash=await hashBytes(v),blobs=new Map([[hash,v]]);
 const base={version:1,assetId:'house',name:'House',kind:'mesh',blobs:[{hash,size:3,mime:'application/octet-stream',role:'mesh'}],dependencies:[],metadata:{},createdAt:'2026-01-01T00:00:00Z'};
 const r1=await createRevision(base);await src.saveRevision(r1,blobs,{expectedHead:null});
 const r2=await createRevision({...base,name:'House newer',parentRevisionId:r1.revisionId});await src.saveRevision(r2,blobs,{expectedHead:r1.revisionId});
 const restored=await rollbackAsset(src,'house',r1.revisionId,{expectedHead:r2.revisionId,createdAt:'2026-01-02T00:00:00Z'});assert.equal(restored.manifest.name,'House');assert.equal(restored.manifest.parentRevisionId,r2.revisionId);
 const fork=await forkAsset(src,r1.revisionId,{assetId:'house-copy',createdAt:'2026-01-03T00:00:00Z'});assert.equal(fork.manifest.parentRevisionId,null);
 const pkg=await exportAssetPackage(src,'house',restored.manifest.revisionId),dest=createMemoryAssetLibrary();
 await importAssetPackage(dest,pkg);assert.equal((await dest.getAsset('house')).headRevisionId,restored.manifest.revisionId);assert.equal((await dest.listRevisions('house')).length,3);assert.deepEqual(await dest.getBlob(hash),v);
});
test('same revision package re-import passes all verified blobs to atomic repair preserving heads',async()=>{
 const raw=Uint8Array.of(7,8),hash=await hashBytes(raw),m=await createRevision({assetId:'repair',name:'Repair',kind:'mesh',blobs:[{hash,size:2,mime:'application/octet-stream',role:'mesh'}]});
 const source={getRevision:async()=>m,getBlob:async()=>raw},bytes=await exportAssetPackage(source,m.assetId,m.revisionId);
 let called=0;await importAssetPackage({getRevision:async()=>m,importRevisions:async(entries,options)=>{called++;assert.equal(entries.length,1);assert.deepEqual(entries[0].blobs.get(hash),raw);assert.equal(options.preserveHeads,true);assert.equal(options.repairBlobs,true);}},bytes);
 assert.equal(called,1);
});
test('package refuses unrelated unsupported roles and MIME combinations',async()=>{
 const raw=Uint8Array.of(7,8),hash=await hashBytes(raw);
 const m=await createRevision({assetId:'unsupported',name:'Unsupported',kind:'mesh',blobs:[{hash,size:2,mime:'application/x-unknown',role:'tool'}]});
 await assert.rejects(exportAssetPackage({getRevision:async()=>m,getBlob:async()=>raw},m.assetId,m.revisionId),/unsupported/i);
});
test('existing destination head stays pinned during package import and new insufficient quota rolls back whole closure',async()=>{
 const {createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs');
 const src=createMemoryAssetLibrary(),dst=createMemoryAssetLibrary(),tiny=createMemoryAssetLibrary({quotaBytes:2});
 const raw=Uint8Array.of(1,2,3),hash=await hashBytes(raw),base={assetId:'asset-shared',name:'Base',kind:'mesh',blobs:[{hash,size:3,mime:'application/octet-stream',role:'mesh'}]},r=await createRevision(base),blobs=new Map([[hash,raw]]);
 await src.saveRevision(r,blobs,{expectedHead:null});await dst.saveRevision(r,blobs,{expectedHead:null});
 const newer=await createRevision({...base,name:'Newer',parentRevisionId:r.revisionId});await src.saveRevision(newer,blobs,{expectedHead:r.revisionId});
 const pkg=await exportAssetPackage(src,r.assetId,newer.revisionId);await importAssetPackage(dst,pkg);assert.equal((await dst.getAsset(r.assetId)).headRevisionId,r.revisionId);assert.equal((await dst.listRevisions(r.assetId)).length,2);
 await assert.rejects(importAssetPackage(tiny,pkg),/quota/i);assert.equal((await tiny.listAssets()).length,0);assert.equal((await tiny.usage()).bytes,0);
});
test('malformed package tables reject duplicate rows, trailing data, unknown root and wrong revision identity',async()=>{
 const raw=Uint8Array.of(4,5),hash=await hashBytes(raw),m=await createRevision({assetId:'testasset',name:'Test',kind:'mesh',blobs:[{hash,size:2,mime:'application/octet-stream',role:'mesh'}]});
 const bytes=await exportAssetPackage({getRevision:async()=>m,getBlob:async()=>raw},m.assetId,m.revisionId);
 const dv=new DataView(bytes.buffer),len=dv.getUint32(4,true),header=JSON.parse(new TextDecoder().decode(bytes.slice(8,8+len)));
 function alter(fn){let h=structuredClone(header);fn(h);let s=new TextEncoder().encode(JSON.stringify(h)),out=new Uint8Array(8+s.length+raw.length),v=new DataView(out.buffer);v.setUint32(0,dv.getUint32(0,true),true);v.setUint32(4,s.length,true);out.set(s,8);out.set(raw,8+s.length);return out;}
 for(const [mut,re] of [[h=>h.blobs.push(h.blobs[0]),/blob table/],[h=>h.manifests.push(h.manifests[0]),/duplicate/],[h=>h.root.assetId='bad',/root/],[h=>h.manifests[0].name='changed',/hash/],[h=>h.blobs[0].path='../escape',/table/]])await assert.rejects(parseAssetPackage(alter(mut)),re);
 const trailing=new Uint8Array(bytes.length+1);trailing.set(bytes);await assert.rejects(parseAssetPackage(trailing),/trailing/);
});
