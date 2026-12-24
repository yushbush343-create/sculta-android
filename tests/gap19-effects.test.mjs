import test from 'node:test';
import assert from 'node:assert/strict';
import * as fx from '../app/src/main/assets/js/gap19-effects.mjs';
import {sealAddon,createAddonRegistry} from '../app/src/main/assets/js/gap19-sdk.mjs';
import {recipe} from '../app/src/main/assets/js/effects-core.mjs';
const graph=(kind='vfx')=>({type:kind+'-group',title:'Control group',members:[
 {id:'base',op:'input',field:kind==='vfx'?'life':'gain'},
 {id:'half',op:'constant',value:.5},
 {id:'multiply',op:'multiply',a:'base',b:'half'},
],outputs:{[kind==='vfx'?'life':'gain']:'multiply'}});
const context=(r=recipe({life:2,tracks:[{data:'user-owned-opaque-wav',gain:2}]}))=>({root:'root',target:'target',revision:1,track:0,controls:fx.controlsFor(r,0)});
const manifest=(kind='vfx')=>({schema:1,sdk:1,id:'example.'+kind,version:'1.0.0',name:'Control',permissions:{['nodes.'+kind]:'Edit reviewed scene effect parameters'},dependencies:{},nodes:[{id:'graph',label:'Control',graph:graph(kind)}],operators:[{id:'run',label:'Run',steps:[{op:kind+'-group-apply',node:'graph'}]}]});
async function install(r,m){const p=await r.prepare(await sealAddon(m));r.install(p,{confirmDigest:p.sha256,grant:Object.keys(m.permissions)});}
test('typed VFX graph changes native particle settings without touching imported audio bytes',()=>{
 const r=recipe({life:2,preset:'sparks',tracks:[{data:'opaque'}]}),g=graph();
 const result=fx.evaluateEffectsGroup(g,fx.controlsFor(r,0));assert.deepEqual(result,{life:1});
 const next=fx.applyEffectControls(r,'vfx',0,result);assert.equal(next.life,1);assert.deepEqual(next.tracks,r.tracks);assert.equal(r.life,2);
});
test('typed SFX control graph edits existing track metadata only, cannot add or synthesize audio',()=>{
 const r=recipe({tracks:[{data:'opaque-user-file',gain:2},{data:'other-source'}]}),g=graph('sfx');
 const changes=fx.evaluateEffectsGroup(g,fx.controlsFor(r,0));assert.deepEqual(changes,{gain:1});
 const next=fx.applyEffectControls(r,'sfx',0,changes);assert.equal(next.tracks[0].gain,1);assert.equal(next.tracks[0].data,r.tracks[0].data);assert.deepEqual(next.tracks[1],r.tracks[1]);
 assert.throws(()=>fx.applyEffectControls(recipe(),'sfx',0,changes),/track|WAV/i);
 assert.throws(()=>fx.applyEffectControls(r,'sfx',0,{data:'arbitrary'}),/control|field/i);
});
test('typed graph rejects wrong domain input/output, unknown nodes, cycles, dead nodes and over-limit outputs',()=>{
 const invalid=[
 {...graph(),members:[{id:'base',op:'input',field:'gain'}],outputs:{life:'base'}},
 {...graph(),outputs:{gain:'multiply'}},
 {...graph(),members:[{id:'bad',op:'eval',code:'evil'}],outputs:{life:'bad'}},
 {...graph(),members:[{id:'a',op:'add',a:'a',b:'a'}],outputs:{life:'a'}},
 {...graph(),outputs:{life:'base'}},
 {...graph(),members:[{id:'a',op:'constant',value:9999}],outputs:{life:'a'}}
 ];
 for(const g of invalid)assert.throws(()=>fx.evaluateEffectsGroup(g,context().controls));
});
test('separate effect domain grants and exact scene/effect revision guard',async()=>{
 const r=createAddonRegistry(),m=manifest();await install(r,m);
 let current=context(),applied=0;
 const host={effectsSnapshot:()=>current,effectsApply:(kind,changes,before)=>{applied++;assert.equal(kind,'vfx');assert.equal(changes.life,1);assert.deepEqual(before,current);return true;}};
 let p=r.preview(m.id,'run',current,host);assert.equal(applied,0);assert.deepEqual(p.effect.changes,{life:1});
 current={...current,revision:2};assert.throws(()=>r.commit(p,host),/effect|context/i);
 p=r.preview(m.id,'run',current,host);r.revoke(m.id,'nodes.vfx');assert.throws(()=>r.commit(p,host),/stale|permission/i);assert.equal(applied,0);
 await assert.rejects(sealAddon({...m,permissions:{'nodes.sfx':'wrong'}}),/permission/i);
});


test('native effect history preserves unrelated controls/audio and permits ordered undo/redo without recreating source bytes',async()=>{
 const {snapshotAddonEffects,applyAddonEffects,swapAddonEffectsHistory,loadEffects,effectsFor}=await import('../app/src/main/assets/js/effects.mjs');
 const {Group,Mesh,BoxGeometry,MeshStandardMaterial}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const root=new Group(),m=new Mesh(new BoxGeometry(),new MeshStandardMaterial());root.add(m);
 const v={modelRoot:root,selectedObject:m,editHistory:[],trimEditHistory(){},describeEditState(){return{};},onEditChange(){}};
 const initial=recipe({life:2,tracks:[{data:'opaque-WAV',gain:2,pan:.1}]});loadEffects(root,initial);
 applyAddonEffects(v,'sfx',{gain:1},snapshotAddonEffects(v,0));
 applyAddonEffects(v,'sfx',{pan:.2},snapshotAddonEffects(v,0));
 const first=v.editHistory[0],second=v.editHistory[1];
 swapAddonEffectsHistory(v,second);assert.equal(effectsFor(root).tracks[0].pan,.1);
 swapAddonEffectsHistory(v,first);assert.equal(effectsFor(root).tracks[0].gain,2);assert.equal(effectsFor(root).tracks[0].data,initial.tracks[0].data);
 // Explicit replacement, even with same gain, must never accept an old undo.
 applyAddonEffects(v,'sfx',{gain:1},snapshotAddonEffects(v,0));
 const last=v.editHistory.at(-1);loadEffects(root,{...effectsFor(root),tracks:[{...effectsFor(root).tracks[0],data:'another-file'}]});
 assert.throws(()=>swapAddonEffectsHistory(v,last),/track|changed/i);
});
