import test from 'node:test'; import assert from 'node:assert/strict'; import {createAudioReaction} from '../app/src/main/assets/js/vfx-audio-reactive.mjs';
import {createTimelinePlayer} from '../app/src/main/assets/js/vfx-timeline.mjs';
import {createSimulation} from '../app/src/main/assets/js/vfx-sim.mjs';
import {normalizeAsset} from '../app/src/main/assets/js/vfx-contract.mjs';
test('feed-forward audio analysis drives bounded float parameters and decays onset, supports seek and loop',()=>{
 const sr=8000,samples=Float32Array.from({length:sr*2},(_,i)=>i<sr/2||i>=sr*1.5?0:.8*Math.sin(2*Math.PI*100*i/sr));
 const scene={reactive:[{parameter:'speed',band:'low',min:0,max:20,sensitivity:2},{parameter:'pulse',band:'onset',min:0,max:1,sensitivity:1},{parameter:'bad',band:'rms',min:0,max:1,sensitivity:1}]},parameters=[{id:'speed',type:'float',min:1,max:10,value:3},{id:'pulse',type:'float',min:0,max:1,value:0},{id:'bad',type:'bool',value:true}];
 const r=createAudioReaction({samples,sampleRate:sr,scene,parameters});assert.ok(r.active);assert.deepEqual(r.ignored,['bad']);assert.equal(r.sample(.1).speed,1);assert.equal(r.sample(1).speed,10);assert.ok(r.bandsAt(.55).onset>.2);assert.ok(r.bandsAt(1.2).onset<.02);assert.ok(r.bandsAt(1).low>r.bandsAt(1).high*10);assert.ok(r.bandsAt(3).rms<.001);assert.deepEqual({...r.sample(1)},{});assert.deepEqual(r.restore(),{speed:3,pulse:0});assert.equal(r.sample(1).speed,10);const loop=createAudioReaction({samples,sampleRate:sr,scene,parameters,loop:true});assert.deepEqual(loop.bandsAt(1),loop.bandsAt(3));
});
test('timeline beforeStep deterministic replay and rewind are bounded',()=>{
 const a=normalizeAsset({duration:1,emitters:[],parameters:[{id:'p',type:'float',min:0,max:1,value:.5}]});
 const calls=[];const p=createTimelinePlayer(a,{createSimulation,beforeStep:(s,t)=>calls.push(t),onRewind:()=>calls.push('reset')});
 p.step(1/60);assert.deepEqual(calls,[0]);p.seek(.1);assert.equal(calls.length,6);p.seek(.05);assert.deepEqual(calls.slice(-4),['reset',0,1/60,2/60]);p.dispose();
});
import {compileGraph} from '../app/src/main/assets/js/vfx-graph.mjs';
test('independent sound drives actual graph material alpha identically after seek and reset',()=>{
 const p={id:'alpha',type:'float',min:0,max:1,value:.2},scene={reactive:[{parameter:'alpha',band:'rms',min:0,max:1,sensitivity:1}]};
 const graph={version:1,nodes:[{id:'p',type:'parameter',params:{name:'alpha',type:'float',value:.2,min:0,max:1},x:0,y:0},{id:'alpha',type:'materialAlpha',params:{},x:0,y:0}],edges:[{from:['p','out'],to:['alpha','value']}],subgraphs:{}};
 const a=normalizeAsset({id:'a',duration:2,loop:false,parameters:[p],emitters:[{id:'e',graph,max:4,spawn:{rate:0,bursts:[{time:0,count:1}]},init:{lifetime:[4,4]}}]});
 const sr=8000,samples=Float32Array.from({length:2*sr},(_,i)=>i<sr/2?0:.9*Math.sin(2*Math.PI*100*i/sr));
 const run=()=>{const r=createAudioReaction({samples,sampleRate:sr,scene,parameters:a.parameters}),apply=(s,values)=>{for(const [id,v] of Object.entries(values))s.setParameter(id,v)};let player=createTimelinePlayer(a,{createSimulation,simOptions:{compile:compileGraph},beforeStep:(s,t)=>apply(s,r.sample(t)),onRewind:s=>apply(s,r.restore())});const alpha=()=>player.sim.emitters[0].plan.material(player.time,1/60).alpha;return {player,alpha}};
 const x=run(),y=run();x.player.seek(.2);let quiet=x.alpha();x.player.seek(1);let loud=x.alpha();assert.ok(loud>.5&&quiet<.01);y.player.seek(1);assert.equal(loud,y.alpha());x.player.seek(.2);assert.equal(x.alpha(),quiet);x.player.seek(1);assert.equal(x.alpha(),loud);x.player.reset();assert.equal(x.alpha(),.2);assert.equal(a.parameters[0].value,.2);x.player.dispose();y.player.dispose();
});
