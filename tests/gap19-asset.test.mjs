import test from 'node:test';
import assert from 'node:assert/strict';
import {sealAddon,createAddonRegistry,createMacroRecorder} from '../app/src/main/assets/js/gap19-sdk.mjs';
import {createMaterialSettings} from '../app/src/main/assets/js/material-core.mjs';
const manifest=()=>({schema:1,sdk:1,id:'example.asset',version:'1.0.0',name:'Save selected mesh',permissions:{'asset.save':'Store selected mesh in the local asset library'},dependencies:{},operators:[{id:'save',label:'Save selected',steps:[{op:'asset-save',kind:'mesh'}]}],nodes:[]});
const scene=()=>({root:'root',target:'mesh',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],material:createMaterialSettings()});
const details=()=>({name:'My asset',category:'Props',credit:'Author, original work'});
async function install(r,m=manifest()){const p=await r.prepare(await sealAddon(m));r.install(p,{confirmDigest:p.sha256,grant:Object.keys(m.permissions)});}
test('asset save preview is data-only, binds user metadata and requires explicit independent grant',async()=>{
 const m=manifest(),r=createAddonRegistry();await install(r);
 let saved=0,context={scene:scene(),details:details(),revision:1};
 const host={assetSnapshot:()=>context,assetSave:async(action,before,guard)=>{guard();saved++;assert.deepEqual(before.details,details());assert.equal(action.kind,'mesh');return true;}};
 const p=r.preview(m.id,'save',context,host);assert.equal(saved,0);assert.deepEqual(p.asset.details,details());assert.equal(await r.commit(p,host),true);assert.equal(saved,1);
 await assert.rejects(sealAddon({...m,permissions:{'file.export':'Export'}}),/permission/i);
 await assert.rejects(sealAddon({...m,operators:[{id:'save',label:'Save',steps:[{op:'asset-save',kind:'mesh',credit:'unauthorized author'}]}]}),/field|unknown/i);
 const rec=createMacroRecorder();rec.start();assert.throws(()=>rec.record(m.operators[0].steps[0]),/record|group/i);
});
test('asset save context rechecked at commit and after asynchronous work; revocation and cancel prevent write',async()=>{
 const r=createAddonRegistry(),m=manifest();await install(r,m);let context={scene:scene(),details:details(),revision:1},saved=0;
 const host={assetSnapshot:()=>context,assetSave:async(action,before,guard)=>{await Promise.resolve();guard();saved++;}};
 let p=r.preview(m.id,'save',context,host);context={...context,details:{...details(),credit:'Changed'}};assert.throws(()=>r.commit(p,host),/asset|context/i);
 p=r.preview(m.id,'save',context,host);let pending=r.commit(p,host);r.revoke(m.id,'asset.save');await assert.rejects(pending,/stale|permission/i);assert.equal(saved,0);
 const token=await sealAddon(m);r.grant(m.id,{confirmDigest:token.sha256,grant:['asset.save']});p=r.preview(m.id,'save',context,host);const abort=new AbortController();pending=r.commit(p,host,abort.signal);abort.abort();await assert.rejects(pending,/cancel/i);assert.equal(saved,0);
 p=r.preview(m.id,'save',context,host);pending=r.commit(p,host);context={...context,revision:2};await assert.rejects(pending,/asset|context/i);assert.equal(saved,0);
});
test('user metadata bounds refuse blank names, control characters and hidden or extra file naming fields',async()=>{
 const r=createAddonRegistry(),m=manifest();await install(r,m);const state={scene:scene(),details:details(),revision:1};
 for(const invalid of [{...details(),name:''},{...details(),name:'x'.repeat(65)},{...details(),category:'a\x00b'},{...details(),credit:'x'.repeat(161)},{...details(),path:'/secret'}])assert.throws(()=>r.preview(m.id,'save',{...state,details:invalid}),/asset|field|name|invalid/i);
});


test('registry revocation aborts a trusted host in-flight transaction without relying on panel cancellation',async()=>{
 const r=createAddonRegistry(),m=manifest();await install(r,m);
 const context={scene:scene(),details:details(),revision:1};
 let signalSeen;
 const host={assetSnapshot:()=>context,assetSave:(action,before,guard,signal)=>{signalSeen=signal;return new Promise((resolve,reject)=>signal?.addEventListener('abort',()=>reject(Error('Transaction cancelled')),{once:true}));}};
 const p=r.preview(m.id,'save',context,host),pending=r.commit(p,host);assert.ok(signalSeen instanceof AbortSignal);assert.equal(signalSeen.aborted,false);
 r.revoke(m.id,'asset.save');assert.equal(signalSeen.aborted,true);await assert.rejects(pending,/cancel/i);
});
