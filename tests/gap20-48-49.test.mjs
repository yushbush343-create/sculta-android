import test from 'node:test';import assert from 'node:assert/strict';
import {createSyncSession,SyncClient} from '../app/src/main/assets/js/gap16-sync.mjs';
import {sceneBytes} from '../app/src/main/assets/js/core.mjs';
function setup(){
  const {server,ownerToken}=createSyncSession([{id:'a',name:'Body',tags:[]},{id:'b',name:'Cape',tags:[]}]);
  const ann=server.grant(ownerToken,'ann','editor'),bob=server.grant(ownerToken,'bob','editor');
  return {server,ann,bob,client:new SyncClient(server.snapshot(ann)),send:op=>server.apply(ann,op),
    name:id=>server.snapshot(ownerToken).nodes.find(n=>n.id===id).name};
}
const rename=(id,name)=>[{id,changes:{name}}];
test('an acknowledged edit does not hide an unseen remote edit from the next one',()=>{
  const {server,bob,client,send,name}=setup();
  server.apply(bob,{id:'r1',baseRevision:0,updates:rename('b','Bob cape')});
  client.enqueue(rename('a','Ann body'));assert.equal(client.flush(send).remaining,0);
  client.enqueue(rename('b','Ann cape'));
  const result=client.flush(send);
  assert.equal(result.remaining,1);assert.match(result.error,/conflict/i);
  assert.equal(name('b'),'Bob cape');
  assert.equal(client.localSnapshot.nodes.find(n=>n.id==='b').name,'Ann cape','both revisions stay recoverable');
});
test('own accepted edits do not conflict with later own edits, also after the queue is restored',async()=>{
  const {server,bob,client,send,name}=setup();
  server.apply(bob,{id:'r1',baseRevision:0,updates:rename('b','Bob cape')});
  client.enqueue(rename('a','one'));assert.equal(client.flush(send).remaining,0);
  client.enqueue(rename('a','two'));assert.equal((await client.flushAsync(async op=>send(op))).remaining,0);
  client.enqueue(rename('a','three'));
  const restored=new SyncClient(client.exportBase(),client.exportQueue());
  restored.enqueue(rename('a','four'));
  assert.deepEqual(restored.flush(send).remaining,0);assert.equal(name('a'),'four');
});
test('a repeated request after a lost reply does not cover a newer remote value',()=>{
  const {server,ann,bob,client,send}=setup();
  client.enqueue(rename('a','Ann body'));
  assert.equal(client.flush(op=>{send(op);throw Error('connection lost');}).remaining,1);
  server.apply(bob,{id:'r2',baseRevision:1,updates:rename('a','Bob later')});
  client.reconcile(server.snapshot(ann));
  assert.equal(client.flush(send).remaining,0);
  assert.equal(client.localSnapshot.nodes[0].name,'Bob later');assert.equal(client.localSnapshot.revision,2);
});
test('STL keeps every object of the scene, with outward normals',()=>{
  const obj='o one\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\no two\nv 0 0 5\nv 0 1 5\nv 1 0 5\nf 4 5 6\n';
  const bytes=sceneBytes({exportSceneBytes:format=>{assert.equal(format,'obj');return new TextEncoder().encode(obj);}},'stl'),v=new DataView(bytes.buffer);
  assert.equal(v.getUint32(80,true),2);assert.equal(bytes.length,184);
  assert.equal(v.getFloat32(92,true),1);assert.equal(v.getFloat32(142,true),-1);assert.equal(v.getFloat32(84+50+20,true),5);
  assert.throws(()=>sceneBytes({exportSceneBytes:()=>new Uint8Array()},'stl'),/No triangles/);
});
