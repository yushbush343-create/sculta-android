import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createTimelinePlayer, createScrubber } from '../app/src/main/assets/js/vfx-timeline.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { packVfx, unpackVfx } from '../app/src/main/assets/js/vfx-roblox.mjs';
import { mergePreset, createStore } from '../app/src/main/assets/js/vfx-editor-state.mjs';
const cue = (time=0,id='a') => ({id,sound:'impact',time,gain:.5,pitch:1,enabled:true});
const asset = (extra={}) => normalizeAsset({id:'fx',duration:1,loop:true,emitters:[],sfx:[cue(),cue(.5,'b')],...extra});
test('SFX survive canonical contract, standalone effect file, and editor history', () => {
  const a=asset();
  assert.deepEqual(a.sfx,[cue(),cue(.5,'b')]);
  assert.deepEqual(unpackVfx(packVfx(a)).sfx,a.sfx);
  const store=createStore(a);
  store.commit({...a,sfx:[cue()]},'remove sound'); assert.equal(store.asset.sfx.length,1);
  store.undo(); assert.deepEqual(store.asset.sfx,a.sfx);
  assert.deepEqual(normalizeAsset({id:'old'}).sfx,[]);
  assert.throws(()=>asset({sfx:[cue(1)]}),/SFX/);
});
test('adding a preset retains old cues, allocates unique IDs, preserves imported timing and extends duration when needed',()=>{
  const a=asset(), p=asset({duration:4,sfx:[cue(3,'a')]});
  const merged=normalizeAsset(mergePreset(a,p).asset);
  assert.deepEqual(merged.sfx.slice(0,2),a.sfx);
  assert.equal(merged.sfx.length,3);
  assert.equal(new Set(merged.sfx.map(c=>c.id)).size,3);
  assert.equal(merged.sfx[2].time,3);
  assert.equal(merged.duration,4);
  const wide=normalizeAsset(mergePreset(asset({duration:10}),p).asset);
  assert.equal(wide.sfx[2].time,3); assert.equal(wide.duration,10);
});
test('only live timeline steps play cues; pause, seek, replay, reset and dispose cancel sound',()=>{
  const played=[], stopped=[];
  const p=createTimelinePlayer(asset(),{createSimulation,onSfx:(cue,time)=>played.push([cue.id,time]),onSfxStop:()=>stopped.push(p.time)});
  p.step(1/60); assert.deepEqual(played,[['a',0]]);
  p.pause(); p.step(.2); assert.equal(played.length,1); assert.equal(stopped.length,1);
  p.seek(.5); assert.equal(played.length,1); p.play(); p.step(1/60);
  assert.deepEqual(played.at(-1),['b',.5]);
  p.replay(.8,[]); assert.equal(played.length,2);
  for(let i=0;i<14;i++) p.step(1/60);
  assert.deepEqual(played.at(-1),['a',1]);
  p.reset(); p.step(1/60); assert.deepEqual(played.at(-1),['a',0]);
  p.dispose(); assert.ok(stopped.length>=4);
});
test('scrubber seeks never cause playback bursts, resume fires only crossed cues',()=>{
  const played=[];
  const p=createTimelinePlayer(asset({loop:false}),{createSimulation,onSfx:(c)=>played.push(c.id)});
  const scrub=createScrubber(p);
  scrub.pause(); scrub.scrub(.7); assert.deepEqual(played,[]);
  scrub.play(); scrub.step(.2); scrub.step(.2); assert.deepEqual(played,[]);
  scrub.reset(); scrub.step(1/60); assert.deepEqual(played,['a']);
  scrub.dispose();
});
test('seek and replay with live audio consumer never leave historical particle events',()=>{
 const a=asset({emitters:[{id:'e',max:100,spawn:{rate:0,bursts:[{time:.2,count:3}]}}]});
 const p=createTimelinePlayer(a,{createSimulation,onSfx:()=>{}});
 p.seek(.8);assert.deepEqual(p.sim.drainEvents(),[]);
 p.replay(.6,[]);assert.deepEqual(p.sim.drainEvents(),[]);
 p.reset();for(let i=0;i<15;i++)p.step(1/60);
 assert.ok(p.sim.drainEvents().some(e=>e.type==='birth'));p.dispose();
});
test('live named animation marker dispatches without a particle trigger; replay and pause are silent',()=>{
 const emitted=[];
 const p=createTimelinePlayer(asset({sfx:[]}),{createSimulation,onMarker:e=>emitted.push(e)});
 p.fire('Foot L');assert.equal(emitted.length,1);assert.equal(emitted[0].name,'Foot L');assert.deepEqual(p.sim.drainEvents(),[]);
 p.replay(.6,[{name:'Foot L',time:.2}]);assert.equal(emitted.length,1);
 p.pause();p.fire('Foot L');assert.equal(emitted.length,1);p.dispose();
});
test('named timeline trigger emits burst callback while live but never during replay/seek',()=>{
 const seen=[];
 const a=asset({sfx:[],emitters:[{id:'e',max:20,spawn:{rate:0}}],timeline:{triggers:[{id:'t',emitter:'e',event:'kick',count:3}]}});
 const p=createTimelinePlayer(a,{createSimulation,onTrigger:e=>seen.push(e)});
 p.fire('kick');assert.deepEqual(seen,[{type:'burst',emitter:'e',time:0,count:3,position:null,name:'kick'}]);
 p.replay(.6,[{name:'kick',time:.2}]);assert.equal(seen.length,1);
 p.pause();p.fire('kick');assert.equal(seen.length,1);p.dispose();
});
