import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createAssetLibraryServer} from '../asset-library-server/server.mjs';
import {createAssetSyncClient} from '../app/src/main/assets/js/asset-library-sync.mjs';
import {createRevision} from '../app/src/main/assets/js/asset-library-contract.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
test('authenticated HTTP sync: restart, resume, exact checksum, ACL and stale conflict',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gap12-server-'));let server;
 const accounts=[{id:'alice',token:'a'.repeat(48),quota:12},{id:'bob',token:'b'.repeat(48),quota:20}];
 async function start(){server=await createAssetLibraryServer({root,accounts});return server.url}
 try{
 let url=await start(),a=createAssetSyncClient({baseUrl:url,token:accounts[0].token}),b=createAssetSyncClient({baseUrl:url,token:accounts[1].token});
 const bytes=new Uint8Array([1,2,3,4,5,6]),h=hash(bytes),assetId=randomUUID();
 const m=await createRevision({version:1,assetId,name:'Test',kind:'prop',createdAt:'2026-01-01T00:00:00.000Z',blobs:[{hash:h,size:6,mime:'application/octet-stream',role:'scene'}]});
 let up=await a.beginUpload({hash:h,size:6});await a.uploadChunk(up.id,0,bytes.slice(0,3));
 await assert.rejects(b.uploadStatus(up.id),e=>e.status===404);
 await server.close();url=await start();a=createAssetSyncClient({baseUrl:url,token:accounts[0].token});b=createAssetSyncClient({baseUrl:url,token:accounts[1].token});
 assert.equal((await a.uploadStatus(up.id)).offset,3);
 await assert.rejects(a.uploadChunk(up.id,2,bytes.slice(3)),e=>e.status===409);
 await a.uploadChunk(up.id,3,bytes.slice(3));await a.finishUpload(up.id);
 await a.commit(m);assert.equal((await a.get(assetId)).manifest.revisionId,m.revisionId);
 await assert.rejects(b.get(assetId),e=>e.status===404);
 await a.grant(assetId,'bob','editor');assert.deepEqual(await b.download(assetId,m.revisionId,h),bytes);
 const m2=await createRevision({...m,revisionId:undefined,parentRevisionId:m.revisionId,name:'A'});
 const m3=await createRevision({...m,revisionId:undefined,parentRevisionId:m.revisionId,name:'B'});
 await a.commit(m2);assert.equal((await b.commit(m3)).conflict,true);assert.equal((await a.get(assetId)).manifest.revisionId,m2.revisionId);assert.equal((await a.get(assetId,m3.revisionId)).manifest.name,'B');
 await a.grant(assetId,'bob',null);await assert.rejects(b.download(assetId,m.revisionId,h),e=>e.status===404);await assert.rejects(b.get(assetId),e=>e.status===404);
 await assert.rejects(a.beginUpload({hash:hash(new Uint8Array(7)),size:7}),e=>e.status===413);
 await a.remove(assetId,m2.revisionId);assert.equal((await a.get(assetId)).deleted,true);
 assert.ok((await a.changes(0)).changes.some(c=>c.type==='delete'));
 }finally{await server?.close();await rm(root,{recursive:true,force:true})}
});
test('HTTP security: public licensing, dependency permissions, chunk checksum, range and no credential leakage',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gap12-sec-'));let server;
 const accounts=[{id:'alice',token:'a'.repeat(48),quota:20},{id:'bob',token:'b'.repeat(48),quota:20}];
 try{
 server=await createAssetLibraryServer({root,accounts});
 const a=createAssetSyncClient({baseUrl:server.url,token:accounts[0].token}),b=createAssetSyncClient({baseUrl:server.url,token:accounts[1].token});
 const response=await fetch(server.url+'/v1/assets');assert.equal(response.status,401);
 const bytes=new Uint8Array([1,2,3,4]),h=hash(bytes);const up=await a.beginUpload({hash:h,size:4});
 const wrong=await fetch(server.url+'/v1/uploads/'+up.id,{method:'PATCH',headers:{Authorization:'Bearer '+accounts[0].token,'Upload-Offset':'0','Upload-Checksum':'0'.repeat(64)},body:bytes});assert.equal(wrong.status,422);assert.equal((await a.uploadStatus(up.id)).offset,0);
 await a.uploadChunk(up.id,0,bytes);await a.finishUpload(up.id);
 const dep=await createRevision({assetId:randomUUID(),name:'Private dependency',kind:'prop',blobs:[{hash:h,size:4,mime:'application/octet-stream',role:'scene'}]});
 await a.commit(dep);await assert.rejects(a.publish(dep.assetId,true),e=>e.status===400);
 const m=await createRevision({assetId:randomUUID(),name:'Public parent',kind:'prop',license:'CC0-1.0',blobs:dep.blobs,dependencies:[{assetId:dep.assetId,revisionId:dep.revisionId,role:'geometry'}]});
 await a.commit(m);await a.publish(m.assetId,true);assert.equal((await b.list()).assets.length,0);await assert.rejects(b.get(m.assetId),e=>e.status===404);
 await a.grant(dep.assetId,'bob','viewer');assert.ok((await b.list()).assets.some(x=>x.assetId===m.assetId));assert.deepEqual(await b.downloadRange(m.assetId,m.revisionId,h,1,2),bytes.slice(1,3));
 await a.grant(dep.assetId,'bob',null);await assert.rejects(b.downloadRange(m.assetId,m.revisionId,h,2),e=>e.status===404);
 assert.equal((await b.changes(0)).visible.includes(m.assetId),false);
 const {readFile}=await import('node:fs/promises');const db=await readFile(join(root,'state.json'),'utf8');assert.ok(!db.includes(accounts[0].token)&&!db.includes(accounts[1].token));
 }finally{await server?.close();await rm(root,{recursive:true,force:true})}
});
test('two offline device queues survive coordinator restart and preserve diverging edits',async()=>{
 const {createAssetSyncSession,createMemorySyncJournal}=await import('../app/src/main/assets/js/asset-library-sync.mjs');
 const {createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs');
 const root=await mkdtemp(join(tmpdir(),'gap12-sync-'));let server;
 try{
 server=await createAssetLibraryServer({root,accounts:[{id:'alice',token:'a'.repeat(48)}]});
 const a=createMemoryAssetLibrary(),b=createMemoryAssetLibrary(),ja=createMemorySyncJournal(),jb=createMemorySyncJournal();
 const client=createAssetSyncClient({baseUrl:server.url,token:'a'.repeat(48)});
 const sa=createAssetSyncSession({library:a,journal:ja,client}),sb=createAssetSyncSession({library:b,journal:jb,client});
 const bytes=new Uint8Array([5,6,7,8]),h=hash(bytes),m=await createRevision({assetId:randomUUID(),name:'Initial',kind:'prop',blobs:[{hash:h,size:4,mime:'application/octet-stream',role:'scene'}]});
 await a.saveRevision(m,new Map([[h,bytes]]));await assert.rejects(sa.queue(m.revisionId),/consent/i);
 await sa.queue(m.revisionId,{allowUpload:true});await sa.push();await sb.pull();assert.equal((await b.getAsset(m.assetId)).headRevisionId,m.revisionId);
 const m2=await createRevision({...m,parentRevisionId:m.revisionId,name:'A'}),m3=await createRevision({...m,parentRevisionId:m.revisionId,name:'B'});
 await a.saveRevision(m2);await b.saveRevision(m3);await sa.queue(m2.revisionId,{allowUpload:true});await sb.queue(m3.revisionId,{allowUpload:true});await sa.push();
 const restarted=createAssetSyncSession({library:b,journal:jb,client});assert.equal((await restarted.status()).pending.length,2);await restarted.push();await restarted.pull();assert.equal((await b.getRevision(m2.revisionId)).name,'A');assert.equal((await b.getRevision(m3.revisionId)).name,'B');assert.ok((await restarted.status()).conflicts.some(x=>x.revisionId===m3.revisionId));assert.equal((await client.get(m.assetId)).manifest.revisionId,m2.revisionId);
 }finally{await server?.close();await rm(root,{recursive:true,force:true})}
});
test('expired uploads free reserved quota and restart reconciles uncommitted crash tail',async()=>{
 const {appendFile}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'gap12-exp-'));let server,clock=1000;
 const accounts=[{id:'alice',token:'a'.repeat(48),quota:4}];
 const start=()=>createAssetLibraryServer({root,accounts,now:()=>clock,uploadTtlMs:100});
 const bytes=new Uint8Array([1,2,3,4]),h=hash(bytes);
 try{
 server=await start();let a=createAssetSyncClient({baseUrl:server.url,token:accounts[0].token});
 let u=await a.beginUpload({hash:h,size:4});await a.uploadChunk(u.id,0,bytes.subarray(0,2));await appendFile(join(root,'uploads',u.id),new Uint8Array([99,99]));
 await server.close();server=await start();a=createAssetSyncClient({baseUrl:server.url,token:accounts[0].token});
 assert.equal((await a.uploadStatus(u.id)).offset,2);await a.uploadChunk(u.id,2,bytes.subarray(2));
 clock+=101;await assert.rejects(a.uploadStatus(u.id),e=>e.status===404);u=await a.beginUpload({hash:h,size:4});await a.uploadChunk(u.id,0,bytes);assert.equal((await a.finishUpload(u.id)).hash,h);
 }finally{await server?.close();await rm(root,{recursive:true,force:true})}
});
test('editor cannot probe or reference unrelated owner blobs; public reports and moderation are private',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gap12-privacy-'));let server;
 const accounts=[{id:'alice',token:'a'.repeat(48),quota:100},{id:'bob',token:'b'.repeat(48),quota:100},{id:'mod',token:'m'.repeat(48),moderator:true}];
 try{
 server=await createAssetLibraryServer({root,accounts});
 const [a,b,mod]=accounts.map(x=>createAssetSyncClient({baseUrl:server.url,token:x.token}));
 const data1=Uint8Array.of(1),data2=Uint8Array.of(9);const h1=hash(data1),h2=hash(data2);
 async function upload(c,h,bytes,assetId){const u=await c.beginUpload({hash:h,size:bytes.length,assetId});if(u.complete)return u;await c.uploadChunk(u.id,0,bytes);return c.finishUpload(u.id)}
 await upload(a,h1,data1);await upload(a,h2,data2);
 const base=await createRevision({assetId:randomUUID(),name:'Shared',kind:'prop',license:'CC0-1.0',blobs:[{hash:h1,size:1,mime:'application/octet-stream',role:'scene'}]});
 await a.commit(base);await a.grant(base.assetId,'bob','editor');
 const malicious=await createRevision({...base,parentRevisionId:base.revisionId,name:'Guess',blobs:[{hash:h2,size:1,mime:'application/octet-stream',role:'scene'}]});
 await assert.rejects(b.commit(malicious),e=>e.status===409);
 const u=await b.beginUpload({hash:h2,size:1,assetId:base.assetId});assert.equal(u.complete,undefined);assert.equal(u.offset,0);await b.cancelUpload(u.id);
 await a.publish(base.assetId,true);const report=await b.report(base.assetId,'License concern');
 assert.ok(report.id);await assert.rejects(b.reports(),e=>e.status===403);assert.equal((await mod.reports()).reports.length,1);
 await mod.moderate(report.id,'hide');await assert.rejects(b.get(base.assetId),e=>e.status===404);assert.equal((await a.get(base.assetId)).manifest.name,'Shared');
 await assert.rejects(a.publish(base.assetId,true),e=>e.status===409);
 }finally{await server?.close();await rm(root,{recursive:true,force:true})}
});
test('explicit selected push cannot drain unrelated offline queued assets',async()=>{
 const {createAssetSyncSession,createMemorySyncJournal}=await import('../app/src/main/assets/js/asset-library-sync.mjs');
 const {createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs');
 const root=await mkdtemp(join(tmpdir(),'gap12-queue-scope-'));let server;
 try{
 server=await createAssetLibraryServer({root,accounts:[{id:'alice',token:'a'.repeat(48)}]});
 const client=createAssetSyncClient({baseUrl:server.url,token:'a'.repeat(48)}),library=createMemoryAssetLibrary(),journal=createMemorySyncJournal(),session=createAssetSyncSession({library,journal,client});
 const x=await createRevision({assetId:randomUUID(),name:'Private earlier queue',kind:'prop',blobs:[]}),y=await createRevision({assetId:randomUUID(),name:'Selected upload',kind:'prop',blobs:[]});
 await library.saveRevision(x);await library.saveRevision(y);await session.queue(x.revisionId,{allowUpload:true});
 const q=await session.queue(y.revisionId,{allowUpload:true});await session.push({revisionIds:q.revisionIds});
 assert.equal((await session.status()).pending.length,1);assert.equal((await client.list()).assets.length,1);await assert.rejects(client.get(x.assetId),e=>e.status===404);assert.equal((await client.get(y.assetId)).manifest.name,y.name);
 }finally{await server?.close();await rm(root,{recursive:true,force:true})}
});
test('publication pins exact immutable revision, does not expose private ancestry or future edits',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gap12-public-pin-'));let server;
 try{
 server=await createAssetLibraryServer({root,accounts:[{id:'alice',token:'a'.repeat(48)},{id:'bob',token:'b'.repeat(48)}]});
 const a=createAssetSyncClient({baseUrl:server.url,token:'a'.repeat(48)}),b=createAssetSyncClient({baseUrl:server.url,token:'b'.repeat(48)});
 const first=await createRevision({assetId:randomUUID(),name:'Private first',kind:'prop',license:'CC0-1.0',blobs:[]}),second=await createRevision({...first,parentRevisionId:first.revisionId,name:'Published selected'}),third=await createRevision({...first,parentRevisionId:second.revisionId,name:'Private future'});
 await a.commit(first);await a.commit(second);await a.publish(first.assetId,true,second.revisionId);await a.commit(third);
 assert.equal((await b.get(first.assetId)).manifest.revisionId,second.revisionId);
 await assert.rejects(b.get(first.assetId,first.revisionId),e=>e.status===404);await assert.rejects(b.get(first.assetId,third.revisionId),e=>e.status===404);
 assert.equal((await b.discover()).assets[0].head,second.revisionId);
 const {createAssetSyncSession,createMemorySyncJournal}=await import('../app/src/main/assets/js/asset-library-sync.mjs'),{createMemoryAssetLibrary}=await import('../app/src/main/assets/js/asset-library-store.mjs');
 const library=createMemoryAssetLibrary(),session=createAssetSyncSession({library,journal:createMemorySyncJournal(),client:b});await session.pull();
 assert.equal((await library.getAsset(first.assetId)).headRevisionId,second.revisionId);assert.equal(await library.getRevision(first.revisionId),null);
 await a.publish(first.assetId,false);assert.equal((await b.discover()).assets.length,0);
 }finally{await server?.close();await rm(root,{recursive:true,force:true})}
});
