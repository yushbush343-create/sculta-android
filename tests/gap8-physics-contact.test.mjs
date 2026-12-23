import test from 'node:test';
import assert from 'node:assert/strict';
import init from 'jolt-physics/wasm-compat';
import {createWorld} from '../app/src/main/assets/js/physics-core.mjs';
const J=await init();
const floor={id:'Ground',motion:'static',position:[0,-.5,0],size:[10,.5,10],surface:'metal'};
const ball={id:'Ball',shape:'sphere',size:[.25,.25,.25],position:[0,3,0],restitution:0};
test('actual Jolt contact callback reports measured approach speed and real manifold position, not synthetic impulse',()=>{
 const world=createWorld(J,{bodies:[floor,ball]},{captureContacts:true});
 try{
  assert.equal(world.contactEventsSupported,true);
  assert.deepEqual(world.drainContacts(),[]);
  const events=[];
  for(let i=0;i<180;i++){world.step();events.push(...world.drainContacts());}
  assert.ok(events.length>=1&&events.length<15,JSON.stringify(events));
  const first=events[0];
  assert.equal(first.type,'contact');
  assert.deepEqual([...first.bodies].sort(),['Ball','Ground']);
  assert.equal(first.surface,'metal');
  assert.ok(first.speed>5&&first.speed<10,JSON.stringify(first));
  assert.ok(first.time>.5&&first.time<1);
  assert.ok(Math.abs(first.position[1])<.1,JSON.stringify(first));
  assert.ok(first.count>=1);
  assert.equal('impulse' in first,false);
  assert.deepEqual(world.drainContacts(),[]);
 }finally{world.dispose();}
});
test('capture is opt-in and free falling bodies produce no contact records',()=>{
 const world=createWorld(J,{bodies:[ball]},{captureContacts:true});
 try{world.step();assert.deepEqual(world.drainContacts(),[]);}finally{world.dispose();}
 const off=createWorld(J,{bodies:[floor,ball]});
 try{for(let i=0;i<80;i++)off.step();assert.equal(off.contactEventsSupported,false);assert.deepEqual(off.drainContacts(),[]);}finally{off.dispose();}
});
import {recipe} from '../app/src/main/assets/js/effects-core.mjs';
import {mixContactSounds} from '../app/src/main/assets/js/physics-contact-audio.mjs';
test('actual contact audio mixes into the film only at observed impact, with material and threshold',()=>{
 const world=createWorld(J,{bodies:[floor,ball]},{captureContacts:true});const contacts=[];
 try{for(let i=0;i<120;i++){world.step();contacts.push(...world.drainContacts());}}finally{world.dispose();}
 const rate=8000,left=new Float32Array(rate*2),right=new Float32Array(rate*2),listener={position:[0,0,3],forward:[0,0,-1],up:[0,1,0]};
 const r=recipe({contactSound:'surface',contactMinSpeed:2,contactGain:.8});
 assert.equal(mixContactSounds({left,right,rate},contacts,r,listener),1);
 const first=Math.round(contacts[0].time*rate);
 assert.ok(left.subarray(0,first).every(x=>x===0));
 assert.ok(left.subarray(first).some(x=>Math.abs(x)>.01));
 assert.deepEqual(left,right);
 const quiet=new Float32Array(rate*2);
 assert.equal(mixContactSounds({left:quiet,right:quiet.slice(),rate},contacts,recipe({contactSound:'surface',contactMinSpeed:100}),listener),0);
 assert.ok(quiet.every(x=>x===0));
});
