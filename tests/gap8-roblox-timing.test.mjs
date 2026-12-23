import test from 'node:test';
import assert from 'node:assert/strict';
import { mapToRoblox, exportRoblox } from '../app/src/main/assets/js/vfx-roblox.mjs';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
const fixture = loop => normalizeAsset({ id:'timing', duration:1, loop, emitters:[
  {id:'early', loop:true, duration:.5, spawn:{rate:0,bursts:[{time:0,count:1}]}},
  {id:'late', loop:false, duration:.5, delay:1.5, spawn:{rate:0,bursts:[{time:0,count:1}]}}
]});
test('export uses extended one-shot emission horizon but nominal timeline and looping emitter cutoff',()=>{
  const m=mapToRoblox(fixture(false));
  assert.equal(m.duration,1);
  assert.equal(m.endTime,2);
  assert.equal(m.emitters[0].stop,1);
  assert.equal(m.emitters[1].stop,null);
  assert.equal(m.emitters[1].cycle,2);
  const {script}=exportRoblox(fixture(false));
  assert.match(script,/local END_TIME = 2/);
  assert.match(script,/stop = 1/);
});
test('looping emission periods match CPU when late one-shot extends nominal duration',()=>{
  const a=fixture(true), m=mapToRoblox(a);
  assert.equal(m.emitters[0].cycle,.5);
  assert.equal(m.emitters[0].stop,null);
  assert.equal(m.emitters[1].cycle,2);
  const sim=createSimulation(a), births=[];
  for(let i=0;i<252;i++){sim.step(1/60);for(const e of sim.drainEvents()) if(e.type==='birth')births.push([e.emitter,e.time]);}
  assert.deepEqual(births.filter(e=>e[0]==='late').map(e=>e[1]),[1.5,3.5]);
  sim.dispose();
});
