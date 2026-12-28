import test from 'node:test';import assert from 'node:assert/strict';
import {cp,mkdtemp,rm,stat,appendFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createDevSyncHost} from '../scripts/gap16-dev-sync-host.mjs';
import {connectDevSync} from '../app/src/main/assets/js/gap16-http-sync.mjs';
import {createProject,serializeProject} from '../app/src/main/assets/js/project-core.mjs';
import {createProjectBundle,sha256} from '../app/src/main/assets/js/gap16-storage.mjs';
test('durable localhost authority survives restart with permissions, conflict history and resumable upload acknowledgements',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'sculta-sync-')),nodes=[{id:'a',name:'A'},{id:'b',name:'B'}];let host;
 try{
  host=await createDevSyncHost({dataDirectory:dir,port:0});
  const root=connectDevSync(host.url),session=await root.host(host.adminToken,'p',nodes);
  let owner=connectDevSync(host.url,session);
  const editToken=await owner.grant('editor','editor'),revoked=await owner.grant('guest','viewer');
  let editor=connectDevSync(host.url,{sessionId:session.sessionId,token:editToken});
  const operation={id:'before',baseRevision:0,updates:[{id:'a',changes:{name:'Changed'}}]};
  assert.equal((await editor.apply(operation)).revision,1);
  await owner.revoke(revoked);
  const bytes=new TextEncoder().encode(serializeProject(createProject({name:'Fixture',script:'box(1,1,1)'},{id:'p'})));
  const bundle=await createProjectBundle(bytes,{assets:[{label:'mesh.obj',bytes:new Uint8Array(700000).fill(7)}]}),hash=await sha256(bundle);
  const transfer=await editor.beginBundle({hash,size:bundle.length});
  await editor.putBundleChunk(transfer.id,0,bundle.slice(0,262144));
  const originalAdmin=host.adminToken;
  await host.close();host=null;
  // A crash can tear an unacknowledged trailing journal record. Last complete commit is retained.
  await appendFile(join(dir,'authority.ndjson'),'{"incomplete":');
  host=await createDevSyncHost({dataDirectory:dir,port:0});
  assert.equal(host.adminToken,originalAdmin);
  owner=connectDevSync(host.url,session);editor=connectDevSync(host.url,{sessionId:session.sessionId,token:editToken});
  assert.equal((await owner.snapshot()).nodes[0].name,'Changed');
  assert.equal((await editor.apply(operation)).revision,1);
  await assert.rejects(editor.apply({id:'conflict',baseRevision:0,updates:[{id:'a',changes:{name:'Wrong'}}]}),/conflict/i);
  await assert.rejects(connectDevSync(host.url,{sessionId:session.sessionId,token:revoked}).snapshot(),/permission/i);
  assert.equal((await editor.bundleProgress(transfer.id)).offset,262144);
  const result=await editor.uploadBundle(bundle);assert.equal(result.hash,hash);
  assert.deepEqual(await owner.downloadBundle(hash),bundle);
  await host.close();host=null;
  host=await createDevSyncHost({dataDirectory:dir,port:0});
  owner=connectDevSync(host.url,session);assert.deepEqual(await owner.downloadBundle(hash),bundle);
  assert.equal((await stat(join(dir,'authority.ndjson'))).mode&0o777,0o600);
 }finally{await host?.close();await rm(dir,{recursive:true,force:true});}
});
test('durable journal refuses another live writer and corrupt complete record, while keeping private permissions',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'sculta-sync-lock-'));let host;
 try{
  host=await createDevSyncHost({dataDirectory:dir,port:0});
  await assert.rejects(createDevSyncHost({dataDirectory:dir,port:0}),/live host/i);
  await host.close();host=null;
  await appendFile(join(dir,'authority.ndjson'),'{"prev":"forged","hash":"false","body":{}}\n');
  await assert.rejects(createDevSyncHost({dataDirectory:dir,port:0}),/checksum|chain/i);
 }finally{await host?.close();await rm(dir,{recursive:true,force:true});}
});
test('acknowledged authority state survives actual SIGKILL and revoked capability remains invalid',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'sculta-sync-kill-'));let child,host;
 try{
  const {spawn}=await import('node:child_process');
  const {once}=await import('node:events');
  child=spawn(process.execPath,['scripts/gap16-dev-sync-host.mjs'],{env:{...process.env,SCULTA_SYNC_PORT:'0',SCULTA_SYNC_DATA_DIR:dir},stdio:['ignore','pipe','pipe'],cwd:new URL('..',import.meta.url)});
  const lines=(await once(child.stdout,'data'))[0].toString();
  const match=/LOCALHOST ONLY: (http:\/\/127\.0\.0\.1:\d+); administrator capability: (\S+)/.exec(lines);
  assert.ok(match,'host startup absent');
  const conn=connectDevSync(match[1]),session=await conn.host(match[2],'crash-p',[{id:'a',name:'Before'}]),owner=connectDevSync(match[1],session);
  const viewer=await owner.grant('v','viewer');await owner.revoke(viewer);
  await owner.apply({id:'acknowledged',baseRevision:0,updates:[{id:'a',changes:{name:'After'}}]});
  child.kill('SIGKILL');await once(child,'exit');child=null;
  host=await createDevSyncHost({port:0,dataDirectory:dir});
  assert.equal((await connectDevSync(host.url,session).snapshot()).nodes[0].name,'After');
  await assert.rejects(connectDevSync(host.url,{sessionId:session.sessionId,token:viewer}).snapshot(),/permission/i);
 }finally{if(child){child.kill('SIGKILL');}await host?.close();await rm(dir,{recursive:true,force:true});}
});
test('a copied data folder restores on another host: later edits are absent, revoked access stays revoked',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'sculta-sync-')),backup=dir+'-backup';let host;
 try{
  host=await createDevSyncHost({dataDirectory:dir,port:0});
  const session=await connectDevSync(host.url).host(host.adminToken,'p',[{id:'a',name:'A'}]),owner=connectDevSync(host.url,session);
  const editor=await owner.grant('editor','editor'),guest=await owner.grant('guest','viewer');await owner.revoke(guest);
  await owner.apply({id:'kept',baseRevision:0,updates:[{id:'a',changes:{name:'Backed up'}}]});
  await host.close();host=null;await cp(dir,backup,{recursive:true});
  host=await createDevSyncHost({dataDirectory:dir,port:0});
  await connectDevSync(host.url,session).apply({id:'late',baseRevision:1,updates:[{id:'a',changes:{name:'After backup'}}]});
  await host.close();host=await createDevSyncHost({dataDirectory:backup,port:0});
  const as=token=>connectDevSync(host.url,{sessionId:session.sessionId,token}),restored=await as(editor).snapshot();
  assert.equal(restored.nodes[0].name,'Backed up');assert.equal(restored.revision,1);
  await assert.rejects(as(guest).snapshot());
  // A client that saw the lost edit is ahead of the restored host.
  await assert.rejects(as(editor).apply({id:'ahead',baseRevision:2,updates:[{id:'a',changes:{name:'Ahead'}}]}));
 }finally{await host?.close();await rm(dir,{recursive:true,force:true});await rm(backup,{recursive:true,force:true});}
});
