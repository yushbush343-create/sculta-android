import test from 'node:test';import assert from 'node:assert/strict';
import {createSyncSession,SyncClient} from '../app/src/main/assets/js/gap16-sync.mjs';
import {encodeOfflineQueue,decodeOfflineQueue} from '../app/src/main/assets/js/gap16-offline-store.mjs';
test('offline queue serialization preserves original base and pending operation IDs without capabilities, rejects wrong project/session',()=>{
 const {server,ownerToken}=createSyncSession([{id:'mesh',name:'Original'}]);
 const client=new SyncClient(server.snapshot(ownerToken));client.enqueue([{id:'mesh',changes:{name:'Offline edit'}}]);
 const base=server.snapshot(ownerToken),queue=client.exportQueue();
 const encoded=encodeOfflineQueue({projectId:'project',sessionId:'session',base,queue});
 assert.ok(!encoded.includes(ownerToken));const restored=decodeOfflineQueue(encoded,{projectId:'project',sessionId:'session'});
 assert.deepEqual(restored.queue,queue);assert.deepEqual(restored.base,base);
 const resume=new SyncClient(restored.base,restored.queue);
 assert.equal(resume.flush(op=>server.apply(ownerToken,op)).remaining,0);
 assert.equal(server.snapshot(ownerToken).nodes[0].name,'Offline edit');
 assert.throws(()=>decodeOfflineQueue(encoded,{projectId:'wrong',sessionId:'session'}),/identity/i);
});
test('offline persisted queues cannot contain expired leases or mesh payload references',()=>{
 const {server,ownerToken}=createSyncSession([{id:'mesh',name:'Original'}]);
 const basic={projectId:'project',sessionId:'session',base:server.snapshot(ownerToken)};
 const client=new SyncClient(basic.base);client.enqueue([{id:'mesh',changes:{geometryHash:'f'.repeat(64)}}],{mesh:'fake'});
 assert.throws(()=>encodeOfflineQueue({...basic,queue:client.exportQueue()}),/metadata|lease/i);
});
