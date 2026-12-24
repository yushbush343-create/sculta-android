import test from 'node:test';
import assert from 'node:assert/strict';
import {sealAddon,createAddonRegistry} from '../app/src/main/assets/js/gap19-sdk.mjs';
const m=()=>({schema:1,sdk:1,id:'example.checkpoint',version:'1.0.0',name:'Version checkpoint',permissions:{'project.version':'Save current project in local verified history'},dependencies:{},nodes:[],operators:[{id:'save',label:'Save version',steps:[{op:'project-version-save'}]}]});
const context=()=>({root:'root',project:'Demo',revision:3,note:'User version note'});
async function setup(){const r=createAddonRegistry(),manifest=m(),p=await r.prepare(await sealAddon(manifest));r.install(p,{confirmDigest:p.sha256,grant:Object.keys(manifest.permissions)});return r;}
test('project version operator uses explicit user note and exact project revision, not package-supplied name',async()=>{
 const r=await setup(),c=context(),called=[];
 const host={projectVersionContext:()=>c,projectVersionSave:async(before,guard,signal)=>{guard();assert.ok(signal instanceof AbortSignal);called.push(before.note);return {id:'version-1'};}};
 const p=r.preview(m().id,'save',c);assert.equal(called.length,0);assert.equal(p.projectVersion.note,c.note);
 assert.deepEqual(await r.commit(p,host),{id:'version-1'});assert.deepEqual(called,[c.note]);
 await assert.rejects(sealAddon({...m(),operators:[{id:'save',label:'Save',steps:[{op:'project-version-save',note:'untrusted'}]}]}),/field|unknown/i);
 await assert.rejects(sealAddon({...m(),permissions:{'file.export':'Wrong'}}),/permission/i);
});
test('revocation, stale project context and changed note prevent async version transaction',async()=>{
 const r=await setup();let c=context(),signal,commits=0;
 const host={projectVersionContext:()=>c,projectVersionSave:async(before,guard,s)=>{signal=s;await Promise.resolve();guard();commits++;}};
 let p=r.preview(m().id,'save',c);c={...c,note:'Changed'};assert.throws(()=>r.commit(p,host),/project|context/i);
 p=r.preview(m().id,'save',c);const pending=r.commit(p,host);r.revoke(m().id,'project.version');assert.equal(signal.aborted,true);await assert.rejects(pending,/stale|permission|cancel/i);assert.equal(commits,0);
});
