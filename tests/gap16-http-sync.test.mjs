import test from 'node:test';
import assert from 'node:assert/strict';
import {createDevSyncHost} from '../scripts/gap16-dev-sync-host.mjs';
import {connectDevSync} from '../app/src/main/assets/js/gap16-http-sync.mjs';
import {createProject,serializeProject} from '../app/src/main/assets/js/project-core.mjs';
import {createProjectBundle,sha256} from '../app/src/main/assets/js/gap16-storage.mjs';
const nodes=[{id:'a',name:'Body'},{id:'b',name:'Cape'}];
async function setup(){
 const h=await createDevSyncHost({port:0});
 const connection=connectDevSync(h.url);
 const bytes=new TextEncoder().encode(serializeProject(createProject({name:'Fixture',script:'box(1,1,1)'},{id:'project-test'})));
 const bundle=await createProjectBundle(bytes,{projectId:'project-test',assets:[{label:'mesh.obj',bytes:new Uint8Array(600000).fill(123)}]});
 const session=await connection.host(h.adminToken,'project-test',nodes);
 const owner=connectDevSync(h.url,session),invite=await owner.grant('other','editor'),member=connectDevSync(h.url,{sessionId:session.sessionId,token:invite});
 return {h,connection,session,owner,member,bundle};
}
test('independent real HTTP clients enforce capabilities, preserve offline conflict and resume bounded verified bundle uploads',async()=>{
 const {h,session,owner,member,bundle}=await setup();
 try{
  const reader=connectDevSync(h.url,{sessionId:session.sessionId,token:await owner.grant('reader','viewer')});
  await assert.rejects(reader.apply({id:'bad',baseRevision:0,updates:[{id:'a',changes:{name:'bad'}}]}),/permission/i);
  await owner.apply({id:'a1',baseRevision:0,updates:[{id:'a',changes:{name:'Host'}}]});
  await member.apply({id:'b1',baseRevision:0,updates:[{id:'b',changes:{name:'Guest'}}]});
  await assert.rejects(member.apply({id:'conflict',baseRevision:0,updates:[{id:'a',changes:{name:'stale'}}]}),/conflict/i);
  assert.equal((await owner.snapshot()).nodes[1].name,'Guest');
  const hash=await sha256(bundle),upload=await member.beginBundle({hash,size:bundle.length});
  const first=bundle.slice(0,262144);
  assert.equal((await member.putBundleChunk(upload.id,0,first)).offset,first.length);
  assert.equal((await member.putBundleChunk(upload.id,0,first)).offset,first.length);
  const reconnect=connectDevSync(h.url,{sessionId:session.sessionId,token:await owner.grant('other2','editor')});
  await assert.rejects(reconnect.bundleProgress(upload.id),/permission/i);
  const resumed=connectDevSync(h.url,{sessionId:session.sessionId,token:member.token});
  assert.equal((await resumed.bundleProgress(upload.id)).offset,first.length);
  await assert.rejects(reader.beginBundle({hash,size:bundle.length}),/permission/i);
  await assert.rejects(resumed.finishBundle(upload.id),/incomplete/i);
  for(let offset=first.length;offset<bundle.length;offset+=262144)await resumed.putBundleChunk(upload.id,offset,bundle.slice(offset,offset+262144));
  const published=await resumed.finishBundle(upload.id);assert.equal(published.hash,hash);
  assert.deepEqual(await reader.downloadBundle(hash),bundle);
  await owner.revoke(reader.token);
  await assert.rejects(reader.downloadBundle(hash),/permission/i);
 }finally{await h.close();}
});
test('invalid host token, tampered chunk and cross-origin request cannot publish',async()=>{
 const {h,owner,member,bundle}=await setup();
 try{
  const anon=connectDevSync(h.url);
  await assert.rejects(anon.host('wrong','other',nodes),/permission/i);
  const hash=await sha256(bundle),transfer=await member.beginBundle({hash,size:bundle.length});
  await member.putBundleChunk(transfer.id,0,bundle.slice(0,262144));
  await assert.rejects(member.putBundleChunk(transfer.id,0,new Uint8Array(262144)),/duplicate/i);
  const q=await fetch(h.url+'/gap16-sync',{method:'POST',headers:{origin:'https://attacker.example','Content-Type':'application/json'},body:'{}'});
  assert.equal(q.status,403);
  assert.equal((await owner.listBundles()).length,0);
 }finally{await h.close();}
});
test('offline queue retained across reconnect and resumable upload helper pauses at acknowledged boundary',async()=>{
 const {h,session,owner,member,bundle}=await setup();
 try{
  const {SyncClient}=await import('../app/src/main/assets/js/gap16-sync.mjs');
  const client=new SyncClient(await member.snapshot());
  client.enqueue([{id:'a',changes:{name:'Offline local'}}]);
  const failed=await client.flushAsync(()=>Promise.reject(Error('offline')));
  assert.equal(failed.remaining,1);
  const offlineQueue=client.exportQueue();
  const resumed=connectDevSync(h.url,{sessionId:session.sessionId,token:member.token});
  const restored=new SyncClient(await resumed.snapshot(),offlineQueue);
  assert.equal((await restored.flushAsync(op=>resumed.apply(op))).remaining,0);
  assert.equal((await owner.snapshot()).nodes[0].name,'Offline local');
  const stopper=new AbortController();
  await assert.rejects(member.uploadBundle(bundle,{signal:stopper.signal,onProgress(){stopper.abort();}}),/paused/i);
  const positions=[];
  const completed=await resumed.uploadBundle(bundle,{onProgress(offset){positions.push(offset);}});
  assert.ok(positions[0]>262144);assert.equal(positions.at(-1),bundle.length);
  assert.deepEqual(await owner.downloadBundle(completed.hash),bundle);
 }finally{await h.close();}
});
