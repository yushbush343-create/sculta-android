import test from 'node:test';
import assert from 'node:assert/strict';
import {createSystem} from '../app/src/main/assets/js/particles-core.mjs';
import {createParticleKernel} from '../app/src/main/assets/js/gap18-particle-gpu.mjs';
import {recipe} from '../app/src/main/assets/js/effects-core.mjs';
const cfg={id:'Dust',rate:50,max:100,lifetime:[.4,.6],trail:3,duration:1,loop:true,bursts:[{time:0,count:5}],seed:42,gravity:[0,-3,0],drag:1.5};
test('GPU fallback on unavailable context preserves exact CPU seeded particle state',()=>{
 const cpu=createSystem(cfg),kernel=createParticleKernel({gl:null}),gpu=createSystem(cfg,{integrate:kernel});
 for(let i=0;i<60;i++){cpu.step(1/48);gpu.step(1/48)}
 assert.equal(kernel.backend,'cpu');assert.deepEqual(gpu.particles(),cpu.particles());
 assert.equal(gpu.count,cpu.count);assert.equal(gpu.time,cpu.time);kernel.dispose();
});
test('kernel failure or malformed result falls back atomically without changing age, trails, or positions',()=>{
 for(const integrate of [()=>{throw Error('lost context')},()=>({positions:new Float32Array(1),velocities:new Float32Array(1)})]){
  const cpu=createSystem(cfg),gpu=createSystem(cfg,{integrate});
  for(let i=0;i<16;i++){cpu.step(1/48);gpu.step(1/48)}
  assert.deepEqual(gpu.particles(),cpu.particles());
 }
});
test('effect recipe persists explicit opt-in particle backend and old projects default to CPU',()=>{
 assert.equal(recipe().particleBackend,'cpu');
 const gpu=recipe({particleBackend:'gpu'});assert.deepEqual(recipe(JSON.parse(JSON.stringify(gpu))),gpu);
 assert.throws(()=>recipe({particleBackend:'unsafe'}),/particleBackend/);
});
test('failed or hostile particle integrator never changes dormant slots or source fallback state',()=>{
 const config={...cfg,max:100};
 const cpu=createSystem(config),gpu=createSystem(config,{integrate:input=>{
   input.positions.fill(999);
   input.velocities.fill(999);
   input.alive.fill(0);
   return {positions:input.positions,velocities:input.velocities};
 }});
 for(let i=0;i<8;i++){cpu.step(1/48);gpu.step(1/48);}
 assert.deepEqual(gpu.particles(),cpu.particles());
});
