import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectDependencies,reverseDependencies,recoverAssetBlobs} from '../app/src/main/assets/js/asset-library-revisions.mjs';
const a={assetId:'a',revisionId:'a1',dependencies:[{assetId:'b',revisionId:'b1',role:'texture'}],blobs:[]},b={assetId:'b',revisionId:'b1',dependencies:[],blobs:[]};
const map=new Map([['a1',a],['b1',b]]);
const store={getRevision:async(id)=>map.get(id),listAssets:async()=>[{assetId:'a'},{assetId:'b'}],listRevisions:async(id)=>[...map.values()].filter(m=>m.assetId===id),getBlob:async()=>null};
test('pinned dependency traversal detects missing and cycles',async()=>{let r=await inspectDependencies(store,a);assert.deepEqual(r.manifests.map(m=>m.revisionId),['b1','a1']);assert.equal(r.missing.length,0);assert.equal((await reverseDependencies(store,'b','b1')).length,1);map.delete('b1');assert.equal((await inspectDependencies(store,a)).missing.length,1);map.set('b1',{...b,dependencies:[{assetId:'a',revisionId:'a1',role:'mesh'}]});await assert.rejects(inspectDependencies(store,a),/cycle/i);map.set('b1',b);});
test('local recovery verifies bytes and never contacts unauthorized remote',async()=>{let hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array([1,2,3]))),b=>b.toString(16).padStart(2,'0')).join(''),writes=0,calls=0;let m={...a,dependencies:[],blobs:[{hash,size:3}]};let result=await recoverAssetBlobs(store,m,{local:async()=>new Uint8Array([1,2,3]),remote:async()=>{calls++;return null},cacheVerified:async()=>writes++});assert.equal(result.recovered.length,1);assert.equal(writes,1);assert.equal(calls,0);result=await recoverAssetBlobs(store,m,{local:async()=>new Uint8Array([3,2,1]),remote:async()=>{calls++;return null}});assert.equal(result.missing.length,1);assert.equal(calls,0);});
test('manual relink accepts only exact missing pinned blob, rejects unrelated input',async()=>{
 const {relinkAssetBlob}=await import('../app/src/main/assets/js/asset-library-revisions.mjs');
 const data=Uint8Array.of(9,8,7),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
 let writes=0;const m={...a,dependencies:[],blobs:[{hash,size:3}]},s={...store,recoverBlob:async(h,d)=>{assert.equal(h,hash);assert.deepEqual(d,data);writes++}};
 await assert.rejects(relinkAssetBlob(s,m,Uint8Array.of(1,2,3)),/matching/i);assert.equal(writes,0);
 await relinkAssetBlob(s,m,data);assert.equal(writes,1);
});
