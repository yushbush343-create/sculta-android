import test from 'node:test';import assert from 'node:assert/strict';
import * as s from '../app/src/main/assets/js/gap16-sync.mjs';
const initial=[{id:'a',name:'Body',tags:[]},{id:'b',name:'Cape',tags:[]}];
test('local server authorizes capabilities and read-only grants, denying arbitrary writes',()=>{
  const {server,ownerToken}=s.createSyncSession(initial);
  const reader=server.grant(ownerToken,'reader','viewer');
  assert.equal(server.snapshot(reader).revision,0);
  assert.throws(()=>server.apply(reader,{id:'v1',baseRevision:0,updates:[{id:'a',changes:{name:'oops'}}]}),/permission/i);
  assert.throws(()=>server.snapshot('forged'),/permission/i);
  assert.throws(()=>server.grant(reader,'bad','editor'),/permission/i);
  server.revoke(ownerToken,reader);
  assert.throws(()=>server.snapshot(reader),/permission/i);
});
test('independent stale edits converge while overlapping fields report conflict without mutation',()=>{
  const {server,ownerToken}=s.createSyncSession(initial);
  const a=server.grant(ownerToken,'one','editor'),b=server.grant(ownerToken,'two','editor');
  assert.equal(server.apply(a,{id:'a1',baseRevision:0,updates:[{id:'a',changes:{name:'New'}}]}).revision,1);
  assert.equal(server.apply(b,{id:'b1',baseRevision:0,updates:[{id:'b',changes:{tags:['mesh']}}]}).revision,2);
  const before=server.snapshot(a);
  assert.throws(()=>server.apply(b,{id:'b2',baseRevision:0,updates:[{id:'a',changes:{name:'Conflict'}}]}),/conflict/i);
  assert.deepEqual(server.snapshot(a),before);
  assert.equal(server.apply(a,{id:'a1',baseRevision:0,updates:[{id:'a',changes:{name:'New'}}]}).revision,1);
  assert.throws(()=>server.apply(a,{id:'a1',baseRevision:0,updates:[{id:'a',changes:{name:'different'}}]}),/operation.*reused/i);
});
test('mesh leases are exclusive, time-bound, and incompatible edits require lease; stale edits rejected',()=>{
  let now=100;const {server,ownerToken}=s.createSyncSession(initial,{now:()=>now,leaseMs:1000});
  const a=server.grant(ownerToken,'one','editor'),b=server.grant(ownerToken,'two','editor');
  const token=server.acquireMeshLease(a,'a');
  assert.throws(()=>server.acquireMeshLease(b,'a'),/locked/i);
  assert.throws(()=>server.apply(b,{id:'b1',baseRevision:0,updates:[{id:'a',changes:{geometryHash:'f'.repeat(64)}}]}),/lease/i);
  assert.equal(server.apply(a,{id:'a1',baseRevision:0,lease:{a:token},updates:[{id:'a',changes:{geometryHash:'f'.repeat(64)}}]}).revision,1);
  now=1200;const other=server.acquireMeshLease(b,'a');
  assert.throws(()=>server.apply(a,{id:'a2',baseRevision:1,lease:{a:token},updates:[{id:'a',changes:{geometryHash:'c'.repeat(64)}}]}),/lease/i);
  assert.throws(()=>server.apply(b,{id:'b2',baseRevision:0,lease:{a:other},updates:[{id:'a',changes:{geometryHash:'c'.repeat(64)}}]}),/conflict/i);
});
test('offline queue preserves original base revision, retries idempotently and retains conflicts',()=>{
  const {server,ownerToken}=s.createSyncSession(initial);
  const a=server.grant(ownerToken,'one','editor'),b=server.grant(ownerToken,'two','editor');
  const qa=new s.SyncClient(server.snapshot(a)),qb=new s.SyncClient(server.snapshot(b));
  qa.enqueue([{id:'a',changes:{name:'Edited A'}}]);qb.enqueue([{id:'b',changes:{name:'Edited B'}}]);
  assert.equal(qa.flush(op=>server.apply(a,op)).remaining,0);assert.equal(qb.flush(op=>server.apply(b,op)).remaining,0);
  qa.reconcile(server.snapshot(a));qb.reconcile(server.snapshot(b));
  assert.deepEqual(qa.localSnapshot,qb.localSnapshot);
  qa.enqueue([{id:'a',changes:{name:'A2'}}]);qb.enqueue([{id:'a',changes:{name:'B2'}}]);
  qa.flush(op=>server.apply(a,op));assert.equal(qb.flush(op=>server.apply(b,op)).remaining,1);
  assert.equal(qb.exportQueue().length,1);
});
test('queued sequential own edits on the same field converge without granting a stale remote overwrite',()=>{
  const {server,ownerToken}=s.createSyncSession(initial);
  const a=server.grant(ownerToken,'one','editor'),b=server.grant(ownerToken,'two','editor');
  const client=new s.SyncClient(server.snapshot(a));client.enqueue([{id:'a',changes:{name:'Mine1'}}]);client.enqueue([{id:'a',changes:{name:'Mine2'}}]);
  assert.equal(client.flush(op=>server.apply(a,op)).remaining,0);
  assert.equal(server.snapshot(a).nodes[0].name,'Mine2');
  const later=new s.SyncClient(server.snapshot(a));later.enqueue([{id:'a',changes:{name:'Mine3'}}]);later.enqueue([{id:'a',changes:{name:'Mine4'}}]);
  let first=true;const result=later.flush(op=>{if(!first)server.apply(b,{id:'theirs',baseRevision:3,updates:[{id:'a',changes:{name:'Theirs'}}]});first=false;return server.apply(a,op);});
  assert.equal(result.remaining,1);assert.equal(server.snapshot(a).nodes[0].name,'Theirs');
});
test('presence requires exactly a valid selection, prunes expiry and revocation without changing revisions',()=>{
 let now=100;const {server,ownerToken}=s.createSyncSession(initial,{leaseMs:1000,now:()=>now});
 const reader=server.grant(ownerToken,'guest','viewer');
 assert.throws(()=>server.setPresence(ownerToken,{}),/presence/i);
 assert.throws(()=>server.setPresence(ownerToken,{selected:'a',secret:'ignored'}),/presence/i);
 server.setPresence(ownerToken,{selected:'a'});server.setPresence(reader,{selected:null});
 assert.deepEqual(server.listPresence(ownerToken).map(x=>x.selected),['a',null]);
 server.revoke(ownerToken,reader);assert.equal(server.listPresence(ownerToken).length,1);
 now=1101;assert.equal(server.listPresence(ownerToken).length,0);
 assert.equal(server.snapshot(ownerToken).revision,0);
});
