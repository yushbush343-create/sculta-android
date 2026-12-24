import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeWorkspacePrefs, createPrefsStore, rankCommands, toggleFavorite, assignShortcut, defaultWorkspacePrefs, navigationProfile} from '../app/src/main/assets/js/gap17-workspace.mjs';

test('invalid persisted preference values restore safe defaults',()=>{
 const p=normalizeWorkspacePrefs({version:1,dock:'bogus',density:99,layout:'wrong',shortcuts:{find:'x',full:'x'},favorites:['valid','valid',42],collapsed:{model:['panel','panel'],invalid:['bad']},navigation:{one:'wrong',two:'wrong',speed:99}});
 assert.equal(p.dock,'auto'); assert.equal(p.density,'standard'); assert.equal(p.layout,'studio');
 assert.equal(p.navigation.one,'orbit');assert.equal(p.navigation.two,'zoom-pan');assert.equal(p.navigation.speed,1);
 assert.deepEqual(p.favorites,['valid']);assert.deepEqual(p.collapsed.model,['panel']);assert.equal(p.collapsed.invalid,undefined);
 assert.deepEqual(p.shortcuts,defaultWorkspacePrefs().shortcuts);
});
test('preferences recover from corrupt or unavailable persistent storage',()=>{
 const corrupt={getItem(){throw Error('blocked')},setItem(){throw Error('quota')}};
 const s=createPrefsStore(corrupt);
 assert.deepEqual(s.read(),defaultWorkspacePrefs());
 assert.equal(s.write({...defaultWorkspacePrefs(),dock:'right'}),false);
 assert.equal(s.read().dock,'right');
});
test('only well formed stable IDs are retained and favorites are bounded',()=>{
 let p=defaultWorkspacePrefs();
 for(let i=0;i<60;i++)p=toggleFavorite(p,'button:'+i);
 assert.equal(p.favorites.length,32);
 assert.equal(toggleFavorite(p,'<script>').favorites.length,32);
 const first=p.favorites[0];
 assert.ok(!toggleFavorite(p,first).favorites.includes(first));
});
test('search ranks exact and favorite matches and supports multiple terms',()=>{
 const cmds=[{id:'other',label:'Mesh Extrude face',category:'Model'},{id:'favorite',label:'Extrude edge',category:'Model'},{id:'rig',label:'Face controls',category:'Rig'},{id:'x',label:'Extrude',category:'Sculpt'}];
 assert.equal(rankCommands(cmds,'extrude',['favorite'])[0].id,'x');
 assert.deepEqual(rankCommands(cmds,'extrude model',['favorite']).map(c=>c.id),['favorite','other']);
 assert.deepEqual(rankCommands(cmds,'no match',[]),[]);
 assert.equal(rankCommands([{id:'x',label:'Mirror X',category:'Cage'},{id:'add',label:'+ Mirror',category:'Modifiers'}],'mirror')[0].id,'add');
 assert.equal(rankCommands(cmds,'',['favorite'])[0].id,'favorite');
});
test('shortcut remapping is unique and never steals browser text shortcuts',()=>{
 const p=defaultWorkspacePrefs();
 assert.throws(()=>assignShortcut(p,'full','ctrl+k'),/conflict/i);
 assert.throws(()=>assignShortcut(p,'find','ctrl+c'),/reserved/i);
 const next=assignShortcut(p,'find','h');
 assert.equal(next.shortcuts.find,'h');
 assert.equal(next.shortcuts.full,'f');
 assert.equal(p.shortcuts.find,'ctrl+k');
});
test('sculpting always keeps its dedicated two-finger and pen handling',()=>{
 let p=normalizeWorkspacePrefs({...defaultWorkspacePrefs(),navigation:{one:'pan',two:'zoom-orbit',speed:1.5}});
 assert.deepEqual(navigationProfile(p,false),{one:'pan',two:'zoom-orbit',speed:1.5});
 assert.deepEqual(navigationProfile(p,true),{one:'orbit',two:'zoom-pan',speed:1});
});

test('keyboard mappings reject composition, repeats and modifier variants',async()=>{
 const {keyFromEvent}=await import('../app/src/main/assets/js/gap17-workspace.mjs');
 assert.equal(keyFromEvent({key:'K',ctrlKey:true}),'ctrl+k');
 assert.equal(keyFromEvent({key:'h',isComposing:true}),'');
 assert.equal(keyFromEvent({key:'h',repeat:true}),'');
 assert.equal(keyFromEvent({key:'h',altKey:true}),'');
 assert.equal(keyFromEvent({key:'h',shiftKey:true}),'');
});

test('search discovers a short label by stable control metadata',()=>{
 const cmds=[{id:'surface',label:'Extrude as new mesh',category:'Precision curved surfaces'},{id:'face',label:'Extrude',category:'Mesh component editing',keywords:'extrude face button'}];
 assert.equal(rankCommands(cmds,'extrude face')[0].id,'face');
});

test('radial choices are evenly spaced, bounded and centered in safe viewport',async()=>{
 const {radialLayout}=await import('../app/src/main/assets/js/gap17-workspace.mjs');
 const items=radialLayout(6,220,44);
 assert.equal(items.length,6);
 for(const p of items){ assert.ok(p.x>=22&&p.y>=22&&p.x<=198&&p.y<=198); }
 assert.equal(items[0].x,110);assert.ok(items[0].y<110);
 const rounded=items.map(p=>[Math.round(p.x),Math.round(p.y)].join(','));
 assert.equal(new Set(rounded).size,6);
 assert.throws(()=>radialLayout(12,220,44),/Count/);
 assert.throws(()=>radialLayout(6,50,44),/Insufficient/);
});
test('walkthrough progression clamps, does not mutate scene and requires explicit steps',async()=>{
 const {walkthroughStep}=await import('../app/src/main/assets/js/gap17-workspace.mjs');
 assert.equal(walkthroughStep(0,-1,4),0);
 assert.equal(walkthroughStep(0,1,4),1);
 assert.equal(walkthroughStep(3,1,4),3);
 assert.throws(()=>walkthroughStep(0,999,4),/step/i);
});

test('named layouts are bounded, validated, and restore configuration independently',async()=>{
 const {saveLayoutPreset,applyLayoutPreset,removeLayoutPreset}=await import('../app/src/main/assets/js/gap17-workspace.mjs');
 let p=defaultWorkspacePrefs();
 p=saveLayoutPreset({...p,dock:'right',density:'comfortable',navigation:{...p.navigation,one:'pan'}},'Artist');
 p=saveLayoutPreset({...p,dock:'left',density:'standard'},'Engineering');
 const artist=applyLayoutPreset(p,'Artist');
 assert.equal(artist.dock,'right');
 assert.equal(artist.density,'comfortable');
 assert.equal(artist.navigation.one,'pan');
 assert.deepEqual(Object.keys(artist.presets),['Artist','Engineering']);
 assert.throws(()=>saveLayoutPreset(p,'__proto__'),/name/i);
 assert.throws(()=>applyLayoutPreset(p,'unknown'),/not found/i);
 assert.deepEqual(Object.keys(removeLayoutPreset(artist,'Artist').presets),['Engineering']);
});
test('per-workspace navigation is configurable but never changes editing-mode gestures',()=>{
 const p=normalizeWorkspacePrefs({...defaultWorkspacePrefs(),navigation:{one:'pan',two:'zoom-pan',speed:1},workspaceNavigation:{model:{one:'orbit',two:'zoom-orbit',speed:.5},rig:{one:'wrong',two:'wrong',speed:99}}});
 assert.deepEqual(navigationProfile(p,false,'model'),{one:'orbit',two:'zoom-orbit',speed:.5});
 assert.deepEqual(navigationProfile(p,false,'rig'),defaultWorkspacePrefs().navigation);
 assert.deepEqual(navigationProfile(p,false,'paint'),{one:'pan',two:'zoom-pan',speed:1});
 assert.deepEqual(navigationProfile(p,true,'model'),defaultWorkspacePrefs().navigation);
});
test('tool panel ordering retains unseen panel defaults and ignores unknown IDs',async()=>{
 const {movePanelOrder}=await import('../app/src/main/assets/js/gap17-workspace.mjs');
 assert.deepEqual(movePanelOrder(['c','b','unknown'],['a','b','c'],'a',-1),['c','a','b']);
 assert.deepEqual(movePanelOrder([],['a','b','c'],'a',-1),['a','b','c']);
});

test('per-tool shortcuts use workspace scope, reject global collisions and allow reset',async()=>{
 const {assignToolShortcut,resolveToolShortcut}=await import('../app/src/main/assets/js/gap17-workspace.mjs');
 let p=defaultWorkspacePrefs();
 p=assignToolShortcut(p,'model','vertex','v');
 p=assignToolShortcut(p,'sculpt','brush-draw','v');
 assert.equal(resolveToolShortcut(p,'model','v'),'vertex');
 assert.equal(resolveToolShortcut(p,'sculpt','v'),'brush-draw');
 assert.equal(resolveToolShortcut(p,'rig','v'),null);
 assert.throws(()=>assignToolShortcut(p,'model','face','v'),/conflict/i);
 assert.throws(()=>assignToolShortcut(p,'model','face','f'),/conflict/i);
 assert.throws(()=>assignShortcut(p,'full','v'),/conflict/i);
 assert.throws(()=>assignToolShortcut(p,'sculpt','delete','g'),/unknown/i);
 p=assignToolShortcut(p,'model','vertex','');
 assert.equal(resolveToolShortcut(p,'model','v'),null);
});
test('per-tool quick hold accepts only supported tool commands',async()=>{
 const {assignToolHold,resolveToolHold}=await import('../app/src/main/assets/js/gap17-workspace.mjs');
 let p=assignToolHold(defaultWorkspacePrefs(),'model','face');
 assert.equal(resolveToolHold(p,'model'),'face');
 assert.equal(resolveToolHold(p,'sculpt'),null);
 assert.throws(()=>assignToolHold(p,'model','brush-draw'),/unknown/i);
 p=assignToolHold(p,'model','');
 assert.equal(resolveToolHold(p,'model'),null);
 const malformed=normalizeWorkspacePrefs({...p,toolHolds:{rig:'export',model:'vertex',sculpt:'brush-draw'}});
 assert.equal(resolveToolHold(malformed,'rig'),null);
 assert.equal(resolveToolHold(malformed,'model'),'vertex');
});
