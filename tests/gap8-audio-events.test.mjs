import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAudioScene, audioFrameCues, createAudioEventRouter, spatialAudio, analyzeAudioBands, audioReactiveValues, soundForSurface } from '../app/src/main/assets/js/vfx-audio-events.mjs';

test('authored emission clocks match delayed, looping and one-shot periods, including actual keyframes', () => {
  const asset={duration:1,loop:true,emitters:[
    {id:'a',enabled:true,loop:false,delay:.5,duration:1,spawn:{bursts:[{time:.2,count:6}]}},
    {id:'b',enabled:true,loop:true,delay:.25,duration:.5,spawn:{bursts:[{time:.1,count:2}]}}
  ],timeline:{tracks:[{id:'gate',emitter:'b',keys:[{time:.5,value:20}]}]}};
  const events=audioFrameCues(asset,0,2.5);
  const times=(type,id)=>events.filter(e=>e.type===type&&e.emitter===id).map(e=>e.time);
  assert.deepEqual(times('start','a'),[.5,2]);
  assert.deepEqual(times('burst','a'),[.7,2.2]);
  assert.deepEqual(times('start','b'),[.25,.75,1.25,1.75,2.25]);
  assert.deepEqual(times('burst','b'),[.35,.85,1.35,1.85,2.35]);
  assert.deepEqual(times('keyframe','b'),[.5,1.5]);
  assert.ok(events.every(e=>e.time<2.5));
  assert.deepEqual([...audioFrameCues(asset,0,1),...audioFrameCues(asset,1,2.5)],events);
});

test('collision event storm becomes bounded cues and honors deterministic cooldown/reset',()=>{
  const scene=normalizeAudioScene({bindings:[{id:'hit',event:'collision',emitter:'rain',sound:'splash',gain:.2,cooldown:.2,minCount:3}]});
  const r=createAudioEventRouter(scene);
  const batch=(time,n=100)=>Array.from({length:n},(_,i)=>({type:'collide',emitter:'rain',position:[i,0,0],time}));
  const a=r.ingest(batch(0));assert.equal(a.length,1);assert.equal(a[0].count,100);assert.deepEqual(a[0].position,[49.5,0,0]);assert.ok(a[0].gain<=1);
  assert.equal(r.ingest(batch(.1)).length,0);
  assert.equal(r.ingest(batch(.2,2)).length,0);
  assert.equal(r.ingest(batch(.25)).length,1);
  r.reset();assert.equal(r.ingest(batch(0)).length,1);
  assert.throws(()=>r.ingest(batch(.01,4097)),RangeError);
});

test('measured physics impacts use surface mapping and impulse threshold; unknown impulse does not fire',()=>{
  const r=createAudioEventRouter({bindings:[{id:'impact',event:'impact',sound:'surface',gain:.5,minImpulse:2,cooldown:.25}]});
  assert.equal(soundForSurface('steel'),'metal');assert.equal(soundForSurface('water'),'splash');
  assert.equal(soundForSurface('unmapped'),'impact');
  assert.equal(r.ingest([{type:'impact',time:0,position:[0,0,0],surface:'metal'}]).length,0);
  const items=r.ingest([{type:'impact',time:0,position:[0,0,0],surface:'ice',impulse:5},{type:'impact',time:0,position:[1,0,0],surface:'metal',impulse:8}]);
  assert.equal(items.length,1);assert.equal(items[0].sound,'metal');assert.equal(items[0].impulse,8);
  assert.throws(()=>normalizeAudioScene({bindings:[{id:'bad',event:'impact',sound:'nope'}]}));
  assert.throws(()=>normalizeAudioScene({bindings:[{id:'bad',event:'death',sound:'surface'}]}));
});

test('spatial attenuation and stereo pan use listener orientation; optional Doppler bounded',()=>{
  const listener={position:[0,0,0],forward:[0,0,-1],up:[0,1,0],velocity:[0,0,0]};
  const near=spatialAudio({position:[1,0,0]},listener,{enabled:true});
  const far=spatialAudio({position:[10,0,0]},listener,{enabled:true});
  assert.equal(near.pan,1);assert.ok(near.gain>far.gain);assert.equal(near.pitch,1);
  assert.equal(spatialAudio({position:[-1,0,0]},listener,{enabled:true}).pan,-1);
  assert.ok(spatialAudio({position:[10,0,0],velocity:[-40,0,0]},listener,{enabled:true,doppler:true}).pitch>1);
  assert.ok(spatialAudio({position:[10,0,0],velocity:[40,0,0]},listener,{enabled:true,doppler:true}).pitch<1);
  assert.deepEqual(spatialAudio({position:[10,0,0]},listener,{}),{gain:1,pan:0,pitch:1});
});

test('offline band mapping distinguishes low/mid/high sine and silence, clamps values',()=>{
 const rate=16000;
 const analysis=hz=>analyzeAudioBands(Float32Array.from({length:1024},(_,i)=>.75*Math.sin(2*Math.PI*hz*i/rate)),rate);
 const low=analysis(125),mid=analysis(1000),high=analysis(4000);
 assert.ok(low.low>low.mid*5);assert.ok(mid.mid>mid.low*5);assert.ok(high.high>high.mid*5);
 assert.ok(low.rms>.4);
 assert.deepEqual(analyzeAudioBands(new Float32Array(1024),rate),{rms:0,low:0,mid:0,high:0});
 const scene=normalizeAudioScene({reactive:[{parameter:'size',band:'low',min:1,max:3,sensitivity:10}]});
 assert.equal(audioReactiveValues(scene,{low:.5}).size,3);
 assert.equal(audioReactiveValues(scene,{low:0}).size,1);
 assert.throws(()=>analyzeAudioBands(new Float32Array(8193),rate));
});

test('nonlooping emitters beyond nominal duration are preserved; looping emitters stop at nominal', () => {
  const asset={duration:1,loop:false,emitters:[{id:'late',enabled:true,loop:false,delay:1.2,duration:.2,spawn:{bursts:[{time:.1,count:2}]}},{id:'repeat',enabled:true,loop:true,delay:.1,duration:.3,spawn:{bursts:[{time:.2,count:3}]}}]};
  const events=audioFrameCues(asset,0,2);
  assert.deepEqual(events.filter(e=>e.emitter==='late').map(e=>[e.type,e.time]),[['start',1.2],['burst',1.3],['stop',1.4]]);
  assert.equal(events.filter(e=>e.emitter==='repeat').at(-1).time,1);
  assert.throws(()=>audioFrameCues({...asset,loop:true},0,10000),RangeError);
});

test('routing is bounded even with many simultaneous enabled bindings; invalid position ignored',()=>{
  const r=createAudioEventRouter({bindings:Array.from({length:32},(_,i)=>({id:'cue'+i,event:'birth',sound:'sparks',cooldown:0}))});
  const hit={type:'birth',emitter:'x',position:[0,0,0],time:0};
  assert.equal(r.ingest([hit]).length,32);assert.equal(r.ingest([hit]).length,0);
  assert.equal(r.ingest([{...hit,time:1,position:[Infinity,0,0]}]).length,0);
  assert.equal(r.ingest([{...hit,time:1}]).length,32);
});
test('live author event cap does not throw for valid dense effects',()=>{
 const a={duration:.05,loop:true,timeline:{},emitters:Array.from({length:32},(_,i)=>({id:'e'+i,enabled:true,loop:true,delay:0,duration:.05,spawn:{bursts:Array.from({length:32},()=>({time:0,count:1}))}}))};
 assert.throws(()=>audioFrameCues(a,0,.15),/Too many/);
 const events=audioFrameCues(a,0,.15,['burst'],true);
 assert.ok(events.length<=2048);assert.ok(events.every(e=>e.type==='burst'));
 assert.deepEqual(audioFrameCues(a,0,.15,['collision'],true),[]);
});
test('named marker bindings only hear matching names and explicit authored timeline bursts and stops are timed',()=>{
 const r=createAudioEventRouter({bindings:[{id:'m',event:'marker',name:'Foot L',sound:'impact'}]});
 assert.deepEqual(r.ingest([{type:'marker',name:'Foot R',time:0}]),[]);
 assert.equal(r.ingest([{type:'marker',name:'Foot L',time:0}]).length,1);
 const input={duration:1,loop:false,emitters:[{id:'a',enabled:true,delay:.5,duration:1,loop:true},{id:'b',enabled:true,delay:.2,duration:.3,loop:false},{id:'c',enabled:true,delay:2,duration:1,loop:true}],timeline:{triggers:[{id:'burst',emitter:'a',time:.25,count:3}]}};
 assert.deepEqual(audioFrameCues(input,0,2,['stop','burst']).map(x=>[x.type,x.emitter,x.time]),[['burst','a',.25],['stop','b',.5],['stop','a',1]]);
});
test('event variations alternate by binding occurrence and reset deterministically',()=>{
 const scene={bindings:[{id:'var',event:'birth',sound:'impact',cooldown:0,variation:{sounds:['metal','ice'],mode:'roundRobin',seed:7,pitchSpread:.1},priority:9}]};
 const r=createAudioEventRouter(scene),hit=t=>r.ingest([{type:'birth',time:t}])[0];
 const a=hit(0),b=hit(.1);assert.equal(a.sound,'metal');assert.equal(b.sound,'ice');assert.equal(a.priority,9);
 r.reset();assert.deepEqual(hit(0),a);
});
import {audioEnabledTransitions} from '../app/src/main/assets/js/vfx-audio-events.mjs';
import {normalizeAsset} from '../app/src/main/assets/js/vfx-contract.mjs';
import {createSimulation} from '../app/src/main/assets/js/vfx-sim.mjs';
import {compileGraph} from '../app/src/main/assets/js/vfx-graph.mjs';
test('effect boundaries fixed frame clock, no duplicates or false ends in loops',()=>{
 const a={duration:.055,loop:false,emitters:[]},loop={...a,loop:true};
 assert.deepEqual(audioFrameCues(a,0,.1).map(e=>[e.type,e.time]),[['effectStart',0],['effectEnd',.05]]);
 assert.deepEqual(audioFrameCues(loop,0,.151).map(e=>[e.type,e.time]),[['effectStart',0],['effectLoop',.05],['effectLoop',.1]]);
 assert.deepEqual([...audioFrameCues(loop,0,.05),...audioFrameCues(loop,.05,.1),...audioFrameCues(loop,.1,.15)],audioFrameCues(loop,0,.15));
});
test('explicit emitter toggles not creation/removal and mix sync flag',()=>{
 const before={id:'a',emitters:[{id:'on',enabled:false},{id:'off'},{id:'removed'}]},after={id:'a',emitters:[{id:'on',enabled:true},{id:'off',enabled:false},{id:'new'}]};
 assert.deepEqual(audioEnabledTransitions(before,after,.25).map(e=>[e.type,e.emitter,e.time]),[['emitterEnabled','on',.25],['emitterDisabled','off',.25]]);
 assert.deepEqual(audioEnabledTransitions(before,{...after,id:'b'},.25),[]);
 assert.equal(normalizeAudioScene({syncAudio:true}).syncAudio,true);assert.throws(()=>normalizeAudioScene({syncAudio:1}));
});
test('real graph Send Event has live clock and named audio binding',()=>{
 const graph={version:1,nodes:[{id:'send',type:'event',params:{name:'Flash',stage:'update',once:true},x:0,y:0}],edges:[],subgraphs:{}};
 const a=normalizeAsset({id:'fx',duration:1,emitters:[{id:'e',graph,max:4,spawn:{rate:0,bursts:[{time:0,count:1}]},init:{lifetime:[2,2]}}]});const sim=createSimulation(a,{compile:compileGraph});sim.step(1/60);
 const e=sim.drainEvents().find(x=>x.type==='event');assert.equal(e.time,0);
 const r=createAudioEventRouter({bindings:[{id:'x',event:'graphEvent',name:'Flash',sound:'magic',cooldown:0}]});
 assert.equal(r.ingest([{...e,name:'Other'},e]).length,1);sim.dispose();
});
