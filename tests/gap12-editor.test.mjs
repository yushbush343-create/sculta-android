import test from 'node:test';
import assert from 'node:assert/strict';
import {createAssetPageQuery,createAssetPreviewCache,formatAssetBytes} from '../app/src/main/assets/js/asset-library-editor.mjs';
const rows=Array.from({length:10000},(_,i)=>({assetId:'asset-'+i,name:'Asset '+String(i).padStart(5,'0'),kind:i%2?'mesh':'material',collection:i%3?'Props':'Rooms',tags:i%10?['wood']:['metal'],favorite:i%5===0,revisionId:'r'+i,bytes:1024}));
test('metadata pager supports multi-filter search, bounded page and no blob reads',async()=>{
 const source=rows.map(({...r})=>Object.defineProperty(r,'blob',{get(){throw Error('mesh read');}}));
 for(const n of [100,1000,10000]){
  const query=createAssetPageQuery(source.slice(0,n)),p=query({kind:'material',collection:'Rooms',tag:'metal',favorite:true,offset:0,limit:24});
  assert.ok(p.total>0);assert.ok(p.items.length<=24);
  assert.ok(p.items.every(r=>r.kind==='material'&&r.collection==='Rooms'&&r.tags.includes('metal')&&r.favorite));
  assert.equal(query({search:'Asset 00001',limit:10}).total,1);
  assert.ok(query({limit:5000}).items.length<=64);
  assert.ok(query({offset:100000,limit:24}).items.length===0);
 }
});
test('preview cache bounds bytes, evicts LRU, never exposes stale failed result',async()=>{
 const cache=createAssetPreviewCache({maxEntries:2,maxBytes:16});
 const item=(id)=>({assetId:id,revisionId:'1'});
 let calls=0;const read=async()=>{calls++;return new Blob(['12345678'],{type:'image/png'});};
 await cache.get(item('a'),read);await cache.get(item('a'),read);assert.equal(calls,1);
 await cache.get(item('b'),read);await cache.get(item('c'),read);assert.equal(cache.stats().entries,2);assert.equal(cache.stats().bytes,16);
 await cache.get(item('a'),read);assert.equal(calls,4);
 const c=new AbortController();let resolve;const pending=cache.get(item('p'),()=>new Promise(r=>resolve=r),{signal:c.signal});c.abort();resolve(new Blob(['x'],{type:'image/png'}));await assert.rejects(pending,/abort/i);
 assert.equal(await cache.get(item('p'),read) instanceof Blob,true);assert.equal(calls,5);
 cache.clear();assert.equal(cache.stats().bytes,0);
});
test('storage labels use binary units',()=>{assert.equal(formatAssetBytes(1024),'1.0 KiB');assert.equal(formatAssetBytes(1048576),'1.0 MiB');});
