import test from 'node:test';
import assert from 'node:assert/strict';
import {sealAddon,createAddonRegistry,createMacroRecorder,addonCapabilities} from '../app/src/main/assets/js/gap19-sdk.mjs';
import {createMaterialSettings} from '../app/src/main/assets/js/material-core.mjs';
import {node,graph,makeGroup} from '../app/src/main/assets/js/surface-graph.mjs';
const scene=()=>({target:'mesh-1',root:'scene-1',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],material:createMaterialSettings()});
const fixture=(overrides={})=>({schema:1,id:'example.shift',version:'1.0.0',sdk:1,name:'Shift',permissions:{'scene.transform':'Change selected mesh position'},dependencies:{},operators:[{id:'shift',label:'Shift',steps:[{op:'move',values:[1,2,3]}]}],nodes:[],...overrides});
const install=async (r,m=fixture())=>{const p=await r.prepare(await sealAddon(m));return r.install(p,{confirmDigest:p.sha256,grant:Object.keys(m.permissions)});};

test('negotiates fixed capability version and refuses executable fields',async()=>{
  assert.equal(addonCapabilities().sdk,1);assert.equal(addonCapabilities().network,false);
  await assert.rejects(sealAddon(fixture({script:'fetch("https://evil.invalid")'})),/field|unknown/i);
  await assert.rejects(sealAddon(fixture({sdk:2})),/sdk/i);
});
test('refuses prototype keys, accessors, cycles, over-budget bytes and unsupported operations',async()=>{
  await assert.rejects(sealAddon(JSON.parse(JSON.stringify(fixture()).replace('"dependencies":{}','"dependencies":{"__proto__":"1.0.0"}'))),/property|invalid/i);
  let called=false;const bad=fixture();Object.defineProperty(bad,'name',{enumerable:true,get(){called=true;return 'bad';}});await assert.rejects(sealAddon(bad));assert.equal(called,false);
  const cycle=fixture();cycle.dependencies=cycle;await assert.rejects(sealAddon(cycle),/cycle/i);
  await assert.rejects(sealAddon(fixture({name:'x'.repeat(256*1024+1)})),/limit/i);
  await assert.rejects(sealAddon(fixture({operators:[{id:'shift',label:'Shift',steps:[{op:'eval',code:'alert(1)'}]}]})),/operation/i);
});
test('tampering and malformed digest are rejected; install requires exact explicit reviewed grant',async()=>{
  const r=createAddonRegistry();const p=await sealAddon(fixture());p.manifest.name='Tampered';await assert.rejects(r.prepare(p),/integrity/i);
  const good=await r.prepare(await sealAddon(fixture()));assert.throws(()=>r.install(good,{grant:['scene.transform']}),/consent|confirm/i);
  assert.throws(()=>r.install(good,{confirmDigest:good.sha256,grant:['network']}),/grant|permission/i);
  assert.equal(r.list().length,0);r.install(good,{confirmDigest:good.sha256,grant:['scene.transform']});assert.equal(r.list()[0].enabled,true);
});
test('dry run is pure; forged plan, stale scene, cancelled or revoked plan cannot commit',async()=>{
  const r=createAddonRegistry();await install(r);let state=scene();const host={snapshot:()=>state,apply:(next)=>{state=next;}};
  const plan=r.preview('example.shift','shift',state);assert.deepEqual(state.position,[0,0,0]);assert.deepEqual(plan.after.position,[1,2,3]);
  assert.throws(()=>r.commit({...plan},host),/preview|plan/i);
  const abort=new AbortController();abort.abort();assert.throws(()=>r.commit(plan,host,abort.signal),/cancel/i);
  const stale=r.preview('example.shift','shift',state);state={...state,scale:[2,2,2]};assert.throws(()=>r.commit(stale,host),/scene|stale/i);
  state=scene();const second=r.preview('example.shift','shift',state);r.revoke('example.shift','scene.transform');assert.throws(()=>r.commit(second,host),/stale|permission/i);
  assert.deepEqual(state.position,[0,0,0]);
});
test('commit is single-use and host receives after-state only after full validation',async()=>{
  const r=createAddonRegistry();await install(r);let state=scene();let changes=0;const host={snapshot:()=>state,apply:next=>{state=next;changes++;}};
  const plan=r.preview('example.shift','shift',state);r.commit(plan,host);assert.deepEqual(state.position,[1,2,3]);assert.equal(changes,1);
  assert.throws(()=>r.commit(plan,host),/preview|plan/i);
});
test('dependency exact pin, disable and uninstall safeguards; updates and rollback consent',async()=>{
  const r=createAddonRegistry();await install(r);await install(r,fixture({id:'example.dependent',dependencies:{'example.shift':'1.0.0'}}));
  assert.throws(()=>r.setEnabled('example.shift',false),/depend/i);assert.throws(()=>r.uninstall('example.shift'),/depend/i);
  const update=fixture({version:'1.1.0'});const p=await r.prepare(await sealAddon(update));assert.throws(()=>r.install(p,{confirmDigest:p.sha256,grant:['scene.transform']}),/depend/i);
  r.uninstall('example.dependent');assert.throws(()=>r.install(p,{confirmDigest:p.sha256,grant:['scene.transform']}),/review/i);const refreshed=await r.prepare(await sealAddon(update));r.install(refreshed,{confirmDigest:refreshed.sha256,grant:['scene.transform']});assert.equal(r.list()[0].version,'1.1.0');
  const prior=r.rollbackCandidate('example.shift');assert.throws(()=>r.rollback('example.shift',{confirmDigest:prior.sha256,grant:[]}),/grant/i);
  r.rollback('example.shift',{confirmDigest:prior.sha256,grant:['scene.transform']});assert.equal(r.list()[0].version,'1.0.0');
});
test('storage failure leaves old registry untouched and restore rechecks digests',async()=>{
  let bytes;const r=createAddonRegistry({save:x=>{bytes=x;}});await install(r);const loaded=createAddonRegistry();await loaded.restore(bytes);assert.equal(loaded.list()[0].version,'1.0.0');
  const parsed=JSON.parse(bytes);parsed.entries[0].current.manifest.name='Tampered';await assert.rejects(loaded.restore(JSON.stringify(parsed)),/integrity/i);assert.equal(loaded.list()[0].name,'Shift');
  const broken=createAddonRegistry({save:()=>{throw Error('quota');}});await assert.rejects(install(broken),/quota/i);assert.equal(broken.list().length,0);
});
test('typed material subgraphs preserve actual graph schema and permission boundary',async()=>{
  const v=node('value','value',0,0,{value:.5});const group=makeGroup(graph([v,node('surface','out',0,0,{}, {roughnessMap:'value'})]),'value','Roughness');
  const m=fixture({permissions:{'nodes.material':'Install a material node'},operators:[],nodes:[{id:'rough',label:'Roughness',graph:group}]});const r=createAddonRegistry();await install(r,m);
  assert.equal(r.materialNode(m.id,'rough').type,'group');r.revoke(m.id,'nodes.material');assert.throws(()=>r.materialNode(m.id,'rough'),/permission/i);
  group.members[0].type='fakeShader';await assert.rejects(sealAddon(m));
});
test('recorded user macro copies validated steps and cannot exceed bounded quota',async()=>{
  const rec=createMacroRecorder();rec.start();rec.record({op:'move',values:[1,0,0]});rec.record({op:'material',changes:{color:'#804020'}});const out=rec.stop('macro.local','My macro');
  assert.deepEqual(Object.keys(out.permissions).sort(),['material.edit','scene.transform']);assert.equal(out.operators[0].steps.length,2);await sealAddon(out);
  rec.start();for(let i=0;i<64;i++)rec.record({op:'move',values:[1,0,0]});assert.throws(()=>rec.record({op:'move',values:[1,0,0]}),/64|quota/i);rec.cancel();
});
test('invalid accumulated scale or absent permission prevents install or preview',async()=>{
  const r=createAddonRegistry();await assert.rejects(sealAddon(fixture({operators:[{id:'shift',label:'Shift',steps:[{op:'material',changes:{color:'#ffffff'}}]}]})),/permission/i);
  await install(r,fixture({operators:[{id:'shift',label:'Shift',steps:[{op:'scale',values:[100,100,100]},{op:'scale',values:[100,100,100]},{op:'scale',values:[100,100,100]}]}]}));
  assert.throws(()=>r.preview('example.shift','shift',scene()),/scale|bound/i);
});
test('file action is single-step, user-permissioned and bound to current project context',async()=>{
  const r=createAddonRegistry();const m=fixture({permissions:{'file.export':'Open export chooser'},operators:[{id:'save',label:'Save',steps:[{op:'export',format:'glb'}]}]});await install(r,m);
  let context={root:'scene-1',project:'Demo',revision:4};const host={fileContext:()=>context,fileAction:a=>a};const stale=r.preview(m.id,'save',context);context={...context,revision:5};assert.throws(()=>r.commit(stale,host),/scene|project/i);
  const p=r.preview(m.id,'save',context);assert.deepEqual(r.commit(p,host),{op:'export',format:'glb'});
  await assert.rejects(sealAddon({...m,operators:[{id:'bad',label:'bad',steps:[{op:'export',format:'glb',url:'https://example.invalid'}]}]}));
});
test('mutated reviewed token getter is never evaluated',async()=>{
  const r=createAddonRegistry();const p=await r.prepare(await sealAddon(fixture()));let ran=false;Object.defineProperty(p,'sha256',{enumerable:true,get(){ran=true;return '0'.repeat(64);}});
  assert.throws(()=>r.install(p,{confirmDigest:'0'.repeat(64),grant:['scene.transform']}));assert.equal(ran,false);
});
test('all twenty-four bundled examples install and exercise at least one actual SDK operation',async()=>{
  const {addonExamples}=await import('../app/src/main/assets/js/gap19-examples.mjs');
  const {node,graph,shader,freeId}=await import('../app/src/main/assets/js/surface-graph.mjs');
  const examples=addonExamples(),r=createAddonRegistry();assert.equal(examples.length,24);
  for(const m of examples){await install(r,m);if(m.nodes.length){if(['vfx-group','sfx-group'].includes(m.nodes[0].graph.type)){const {controlsFor}=await import('../app/src/main/assets/js/gap19-effects.mjs');const state={root:'scene-1',target:'mesh-1',revision:0,track:0,controls:controlsFor({tracks:[{data:'opaque'}]},0)},host={effectsSnapshot:()=>state,effectsApply:(kind,changes)=>({kind,changes})};assert.equal(r.commit(r.preview(m.id,m.operators[0].id,state,host),host).kind,m.nodes[0].graph.type.slice(0,3));continue;}if(m.nodes[0].graph.type==='mesh-group'){const state={root:'scene-1',target:'mesh-1',revision:'sample'},host={insertionSnapshot:()=>state,insertionApply:g=>g};assert.equal(r.meshNode(m.id,m.nodes[0].id).type,'mesh-group');assert.equal(r.commit(r.preview(m.id,m.operators[0].id,state,host),host).type,'mesh-group');continue;}if(m.nodes[0].graph.type==='terrain-group'){assert.equal(r.terrainNode(m.id,m.nodes[0].id).type,'terrain-group');continue;}const n=r.materialNode(m.id,m.nodes[0].id),g=graph([n,node('surface',freeId([n]),0,0,{}, {roughnessMap:n.id})]);assert.match(shader(g,'roughnessMap').source,/evaluate/);continue;}
    const operator=m.operators[0];if(operator.steps[0].op==='project-version-save'){const ctx={root:'root',project:'Test',revision:0,note:'User note'},p=r.preview(m.id,operator.id,ctx);assert.equal(r.commit(p,{projectVersionContext:()=>ctx,projectVersionSave:(before,guard)=>{guard();return before.note;}}),'User note');continue;}if(operator.steps[0].op==='network-open'){const ctx={root:null,project:'Test',revision:0};const plan=r.preview(m.id,operator.id,ctx);assert.equal(r.commit(plan,{fileContext:()=>ctx,networkConfirmation:()=>plan.external.origin,networkOpen:u=>u}),operator.steps[0].url);continue;}if(operator.steps[0].op==='asset-save'){const state={scene:scene(),details:{name:'Test asset',credit:'Original',category:'Test'},revision:0},host={assetSnapshot:()=>state,assetSave:(action,before,guard)=>{guard();return action;}};assert.deepEqual(r.commit(r.preview(m.id,operator.id,state,host),host),operator.steps[0]);continue;}if(['rename','visibility'].includes(operator.steps[0].op)){const state={...scene(),name:'Original',visible:true},host={snapshot:()=>state,sceneEdit:a=>a};assert.deepEqual(r.commit(r.preview(m.id,operator.id,state,host),host),operator.steps[0]);continue;}if(operator.steps[0].op==='animation-track'){const state={root:'scene-1',target:'mesh-1',parent:'parent-1',trackId:'mesh-track',time:0,position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]},host={animationSnapshot:()=>state,animationApply:a=>a};const track=r.commit(r.preview(m.id,operator.id,state,host),host);assert.equal(track.keyframes.length,3);continue;}const file=operator.steps[0].op==='import'||operator.steps[0].op==='export';if(operator.steps[0].op.startsWith('mesh-')){const host={snapshot:scene,geometryPreview:()=>({before:10,after:10}),geometryApply:a=>a};assert.deepEqual(r.commit(r.preview(m.id,operator.id,scene(),host),host),operator.steps[0]);continue;}if(file){const ctx={root:null,project:'Untitled',revision:0};const plan=r.preview(m.id,operator.id,ctx);assert.deepEqual(r.commit(plan,{fileContext:()=>ctx,fileAction:a=>a}),operator.steps[0]);continue;}
    let state=scene();const plan=r.preview(m.id,operator.id,state);r.commit(plan,{snapshot:()=>state,apply:x=>{state=x;}});assert.notDeepEqual(state,scene());
  }
});
test('geometry operators are exclusive, preview-bound, quota scoped, and revalidated before one host apply',async()=>{
  const r=createAddonRegistry(),m=fixture({permissions:{'mesh.edit':'Repair selected mesh'},operators:[{id:'repair',label:'Repair',steps:[{op:'mesh-cleanup'}]}]});await install(r,m);
  let target=scene(),triangles=10,applied=0;const host={snapshot:()=>target,geometryPreview:()=>({before:triangles,after:8}),geometryApply:()=>{applied++;triangles=8;return true;}};
  const plan=r.preview(m.id,'repair',target,host);assert.deepEqual(plan.geometry,{before:10,after:8});assert.equal(applied,0);
  triangles=11;assert.throws(()=>r.commit(plan,host),/mesh|geometry|stale/i);assert.equal(applied,0);
  triangles=10;const good=r.preview(m.id,'repair',target,host);assert.equal(r.commit(good,host),true);assert.equal(applied,1);
  await assert.rejects(sealAddon({...m,permissions:{...m.permissions,'scene.transform':'move'},operators:[{id:'repair',label:'Repair',steps:[{op:'mesh-cleanup'},{op:'move',values:[1,0,0]}]}]}),/single|mix/i);
});
test('active preview cannot restore an inactive or changed registry, file permissions are independent',async()=>{
  const r=createAddonRegistry();await install(r);const initial=scene(),p=r.preview('example.shift','shift',initial);r.setEnabled('example.shift',false);
  assert.throws(()=>r.commit(p,{snapshot:()=>initial,apply:()=>assert.fail('no apply')}),/stale/i);
  assert.throws(()=>r.preview('example.shift','shift',initial),/disabled/i);
  await assert.rejects(sealAddon(fixture({permissions:{'file.export':'export'},operators:[{id:'open',label:'Open',steps:[{op:'import'}]}]})),/permission/i);
});
test('revocation or cancellation during host preview/read invalidates execution before side effects',async()=>{
  const r=createAddonRegistry(),m=fixture();await install(r,m);const initial=scene(),p=r.preview(m.id,'shift',initial);
  assert.throws(()=>r.commit(p,{snapshot:()=>{r.revoke(m.id,'scene.transform');return initial;},apply:()=>assert.fail('revoked apply')}),/stale|permission/i);
  r.grant(m.id,{confirmDigest:(await sealAddon(m)).sha256,grant:['scene.transform']});
  const c=new AbortController(),second=r.preview(m.id,'shift',initial);
  assert.throws(()=>r.commit(second,{snapshot:()=>{c.abort();return initial;},apply:()=>assert.fail('cancelled apply')},c.signal),/cancel/i);
  const mesh=fixture({permissions:{'mesh.edit':'Mesh edit'},operators:[{id:'repair',label:'Fix',steps:[{op:'mesh-cleanup'}]}]});const g=createAddonRegistry();await install(g,mesh);
  assert.throws(()=>g.preview(mesh.id,'repair',initial,{geometryPreview:()=>{g.revoke(mesh.id,'mesh.edit');return {before:16,after:16};}}),/stale|permission/i);
});
test('scene metadata operations require permission, current preview and native single edit transaction',async()=>{
 const r=createAddonRegistry(),m=fixture({permissions:{'scene.metadata':'Rename selected mesh only'},operators:[{id:'name',label:'Name',steps:[{op:'rename',name:'Detail panel'}]},{id:'hide',label:'Hide',steps:[{op:'visibility',visible:false}]}]});await install(r,m);
 let state={...scene(),name:'Original',visible:true};const host={snapshot:()=>state,sceneEdit:action=>{state={...state,...(action.op==='rename'?{name:action.name}:{visible:action.visible})};return {changed:true};}};
 const p=r.preview(m.id,'name',state);assert.deepEqual(p.sceneEdit,{name:'Detail panel'});assert.equal(state.name,'Original');r.commit(p,host);assert.equal(state.name,'Detail panel');
 const hide=r.preview(m.id,'hide',state);r.commit(hide,host);assert.equal(state.visible,false);
 await assert.rejects(sealAddon(fixture({operators:[{id:'hide',label:'Hide',steps:[{op:'visibility',visible:false}]}]})),/permission/i);
});


test('prepared install review is invalid after any registry epoch change, preventing stale reviewed updates',async()=>{
 const r=createAddonRegistry(),a=fixture();
 const stale=await r.prepare(await sealAddon(a));
 await install(r,fixture({id:'example.other'}));
 assert.throws(()=>r.install(stale,{confirmDigest:stale.sha256,grant:Object.keys(a.permissions)}),/stale|review/i);
 assert.equal(r.list().length,1);
});
test('permission and dependencies survive storage mutation only under true validated registry',async()=>{
 const r=createAddonRegistry(),a=fixture({id:'example.one'}),b=fixture({id:'example.two',dependencies:{'example.one':'1.0.0'}});
 await install(r,a);await install(r,b);
 const p=r.preview(b.id,'shift',scene());
 r.revoke(a.id,'scene.transform');
 assert.throws(()=>r.commit(p,{snapshot:scene,apply:()=>assert.fail('stale dependency commit')}),/stale/i);
});


test('byte budgets apply to single package, total registry and installed count without changing prior records',async()=>{
 const caps=addonCapabilities(),r=createAddonRegistry();
 for(let i=0;i<caps.maxInstalled;i++)await install(r,fixture({id:'example.limit'+i}));
 const state=r.exportRegistry();
 await assert.rejects(install(r,fixture({id:'example.overbudget'})),/quota/i);assert.equal(r.exportRegistry(),state);
});
test('forged or failed persistent registry updates do not abort valid reviewed work',async()=>{
 let fail=false;const r=createAddonRegistry({save:()=>{if(fail)throw Error('storage unavailable');}});await install(r);
 const p=r.preview('example.shift','shift',scene());fail=true;
 assert.throws(()=>r.revoke('example.shift','scene.transform'),/storage/i);
 assert.equal(r.commit(p,{snapshot:scene,apply:()=>true}),true);
});


test('oversized geometry or effect recipes are rejected before preview and leave installed registry intact',async()=>{
 const r=createAddonRegistry();await install(r);const state=r.exportRegistry();
 const m=fixture({id:'example.geometry',permissions:{'nodes.geometry':'Generate'},operators:[],nodes:[{id:'geo',label:'Geometry',graph:{type:'mesh-group',title:'Too many',material:{},members:Array.from({length:13},(_,i)=>({id:'n'+i,op:'box',size:[1,1,1]})),output:'n0'}}]});
 await assert.rejects(install(r,m));assert.equal(r.exportRegistry(),state);
});
