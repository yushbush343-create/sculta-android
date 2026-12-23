import test from 'node:test';
import assert from 'node:assert/strict';
import {assertStableId,validateAssetReference,createRevisionGate} from '../app/src/main/assets/js/gap1519-contract.mjs';
import {createProject,serializeProject,unpackProject} from '../app/src/main/assets/js/project-core.mjs';
import {createProjectBundle,readProjectBundle,sha256,diffBundle} from '../app/src/main/assets/js/gap16-storage.mjs';
import {createSyncSession,SyncClient} from '../app/src/main/assets/js/gap16-sync.mjs';
import {ChunkGeometryStore,MemoryChunkBackend} from '../app/src/main/assets/js/gap18-chunks.mjs';
import {MeshJobPool} from '../app/src/main/assets/js/gap18-jobs.mjs';
import {createAddonRegistry,createMacroRecorder,sealAddon} from '../app/src/main/assets/js/gap19-sdk.mjs';
import {createMaterialSettings} from '../app/src/main/assets/js/material-core.mjs';

const encode=value=>new TextEncoder().encode(value);
const fixture=()=>encode(serializeProject(createProject({name:'Cross gap',script:'shape=box(1,2,3)'},{id:'project-cross',now:'2026-12-24T00:00:00Z'})));

test('streamed geometry is content-addressed in a verified project bundle and old project bytes reopen',async()=>{
  const source=new Float32Array([0,0,0,1,2,3,2,3,4]);
  const cache=new ChunkGeometryStore(new MemoryChunkBackend(),{chunkVertices:2,cacheBytes:24});
  const info=await cache.put('mesh-part',source);
  const stream=[];for await(const chunk of cache.stream('mesh-part'))stream.push(...chunk.positions);
  assert.deepEqual(stream,[...source]);
  const bytes=new Uint8Array((await cache.read('mesh-part')).buffer);
  const ref=validateAssetReference({id:assertStableId('mesh-part'),sha256:await sha256(bytes),byteLength:bytes.length,mediaType:'application/octet-stream'});
  const first=await createProjectBundle(fixture(),{assets:[{bytes,sha256:ref.sha256,label:'part'}]});
  await cache.edit('mesh-part',info.version,[{offset:3,values:new Float32Array([3,5,7])}]);
  const edited=new Uint8Array((await cache.read('mesh-part')).buffer);
  const second=await createProjectBundle(fixture(),{assets:[{bytes:edited,label:'part'}]});
  const a=await readProjectBundle(first),b=await readProjectBundle(second);
  assert.equal(unpackProject(a.projectBytes).project.name,'Cross gap');
  assert.equal(a.assets[0].sha256,ref.sha256);assert.deepEqual(new Float32Array(a.assets[0].bytes.buffer),source);
  assert.deepEqual(diffBundle(a,b),{projectChanged:false,addedAssets:[b.assets[0].sha256],removedAssets:[a.assets[0].sha256]});
  const corrupted=second.slice();corrupted[corrupted.length-1]^=1;await assert.rejects(readProjectBundle(corrupted),/checksum/i);
});

test('authoritative geometry revision changes invalidate asynchronous jobs and concurrent mesh edits need lease',async()=>{
  const {server,ownerToken}=createSyncSession([{id:'mesh',name:'Mesh'}]);
  const a=server.grant(ownerToken,'Alice','editor'),b=server.grant(ownerToken,'Bob','editor'),view=server.grant(ownerToken,'Visitor','viewer');
  const clientA=new SyncClient(server.snapshot(a));const clientB=new SyncClient(server.snapshot(b));
  const gate=createRevisionGate();const ticket=gate.capture();
  const pool=new MeshJobPool({workerFactory:null,size:1});
  const original=new Float32Array([0,0,0,1,2,3]);
  const pending=pool.submit('bounds',{positions:original});
  const lease=server.acquireMeshLease(a,'mesh');
  clientA.enqueue([{id:'mesh',changes:{geometryHash:'a'.repeat(64)}}],{mesh:lease});
  assert.equal(clientA.flush(op=>server.apply(a,op)).remaining,0);
  gate.invalidate();assert.deepEqual(await pending,{min:[0,0,0],max:[1,2,3]});assert.equal(gate.isCurrent(ticket),false);
  assert.throws(()=>server.acquireMeshLease(b,'mesh'),/locked/);
  clientB.enqueue([{id:'mesh',changes:{geometryHash:'b'.repeat(64)}}],{mesh:'forged'});
  assert.equal(clientB.flush(op=>server.apply(b,op)).remaining,1);
  assert.throws(()=>server.apply(view,{id:'visitor-op',baseRevision:1,updates:[{id:'mesh',changes:{name:'Denied'}}]}),/permission/i);
  assert.deepEqual(server.snapshot(ownerToken).geometry,[['mesh','a'.repeat(64)]]);
  pool.dispose();
});

test('addon macro preview is not persisted as a completed action after grant revoked',async()=>{
  const recorder=createMacroRecorder();recorder.start();recorder.record({op:'move',values:[0,1,0]});
  const manifest=recorder.stop('test.addon','Cross-gap test');
  let registryBytes;
  const r=createAddonRegistry({save:raw=>{registryBytes=raw;}});
  const prepared=await r.prepare(await sealAddon(manifest));
  r.install(prepared,{confirmDigest:prepared.sha256,grant:['scene.transform']});
  const initial={root:'root',target:'mesh',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],material:createMaterialSettings()};
  let state=structuredClone(initial);
  const host={snapshot:()=>state,apply:next=>{state=next;}};
  const preview=r.preview(manifest.id,'play',state);
  r.revoke(manifest.id,'scene.transform');
  assert.throws(()=>r.commit(preview,host),/stale|permission/i);assert.deepEqual(state,initial);
  const saved=encode(registryBytes);
  const bundle=await readProjectBundle(await createProjectBundle(fixture(),{assets:[{bytes:saved,label:'addon registry'}]}));
  const restored=createAddonRegistry();await restored.restore(new TextDecoder().decode(bundle.assets[0].bytes));
  assert.throws(()=>restored.preview(manifest.id,'play',state),/permission/i);assert.deepEqual(state,initial);
});
