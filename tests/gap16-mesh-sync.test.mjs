import test from 'node:test';
import assert from 'node:assert/strict';
import {createSyncSession,hostLocalSync,connectLocalSync} from '../app/src/main/assets/js/gap16-sync.mjs';
import {sha256} from '../app/src/main/assets/js/gap16-storage.mjs';
const initial=[{id:'a',name:'Body'},{id:'b',name:'Cape'}];
test('strict collaboration rejects an absent mesh payload, accepts only checksum-verified leased content and retains authoritative state',async()=>{
 const {server,ownerToken}=createSyncSession(initial,{requireGeometryPayload:true});
 const editor=server.grant(ownerToken,'editor','editor'),viewer=server.grant(ownerToken,'viewer','viewer');
 const bytes=new Uint8Array([1,2,3]),hash=await sha256(bytes),lease=server.acquireMeshLease(editor,'a');
 const edit={id:'edit',baseRevision:0,lease:{a:lease},updates:[{id:'a',changes:{geometryHash:hash}}]};
 assert.throws(()=>server.apply(editor,edit),/payload/);
 await assert.rejects(server.uploadGeometry(viewer,'a',lease,hash,bytes),/permission/i);
 await assert.rejects(server.uploadGeometry(editor,'b',lease,hash,bytes),/lease/i);
 await assert.rejects(server.uploadGeometry(editor,'a',lease,'f'.repeat(64),bytes),/hash/i);
 await server.uploadGeometry(editor,'a',lease,hash,bytes);
 assert.throws(()=>server.readGeometry(viewer,'a',hash),/published/i);
 assert.equal(server.apply(editor,edit).revision,1);
 assert.deepEqual(server.readGeometry(viewer,'a',hash),bytes);
 bytes[0]=9;
 const copy=server.readGeometry(viewer,'a',hash);copy[1]=9;
 assert.deepEqual(server.readGeometry(viewer,'a',hash),new Uint8Array([1,2,3]));
 assert.equal(server.snapshot(viewer).revision,1);
});
test('mesh payload transport supports actual BroadcastChannel read/write and expired or revoked grants',async()=>{
 let now=0;const {server,ownerToken}=createSyncSession(initial,{requireGeometryPayload:true,now:()=>now,leaseMs:1000});
 const editor=server.grant(ownerToken,'editor','editor'),viewer=server.grant(ownerToken,'viewer','viewer');
 const host=hostLocalSync(server),write=connectLocalSync(host.channel,editor),read=connectLocalSync(host.channel,viewer);
 try{
  const lease=await write.acquireMeshLease('a'),bytes=new Uint8Array([4,5,6]),hash=await sha256(bytes);
  const pending=write.uploadGeometry('a',lease,hash,bytes);
  await pending;
  const edit={id:'edit',baseRevision:0,lease:{a:lease},updates:[{id:'a',changes:{geometryHash:hash}}]};
  await write.apply(edit);
  assert.deepEqual(await read.readGeometry('a',hash),bytes);
  now=1001;
  await assert.rejects(write.uploadGeometry('a',lease,hash,bytes),/lease/i);
  server.revoke(ownerToken,viewer);
  await assert.rejects(read.readGeometry('a',hash),/permission/i);
 }finally{write.close();read.close();host.close();}
});
