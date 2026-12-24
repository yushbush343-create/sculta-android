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
test('actual WASM sliding, rolling and resting manifold telemetry distinguishes tangential and angular motion',()=>{
 const simulate=extra=>{
  const world=createWorld(J,{bodies:[floor,{...ball,position:[0,.25,0],...extra}]},{captureContactMotion:true});
  try{const out=[];for(let i=0;i<45;i++){world.step();out.push(...world.drainContacts());}return out;}
  finally{world.dispose();}
 };
 const slide=simulate({linearVelocity:[4,0,0],friction:.05});
 const roll=simulate({linearVelocity:[2,0,0],angularVelocity:[0,0,-8]});
 const rest=simulate({});
 assert.ok(slide.some(e=>e.type==='contact-motion'&&e.tangentSpeed>2&&e.dt===1/60&&e.friction>=0));
 assert.ok(roll.some(e=>e.rollingSpeed>4&&e.tangentSpeed<.5));
 assert.ok(rest.length&&rest.every(e=>e.tangentSpeed<.05&&e.rollingSpeed<.05));
 assert.ok(slide.every(e=>!('impulse' in e)));
 assert.throws(()=>createWorld(J,{bodies:[{...ball,linearVelocity:[1e4,0,0]}]}));
});
import {mixContactMotion} from '../app/src/main/assets/js/physics-contact-audio.mjs';
test('measured contact motion generates deterministic sustained friction/rolling audio while rest and air stay silent',()=>{
 const simulate=extra=>{
  const world=createWorld(J,{bodies:[floor,{...ball,position:[0,.25,0],...extra}]},{captureContactMotion:true});
  try{const out=[];for(let i=0;i<60;i++){world.step();out.push(...world.drainContacts());}return out;}
  finally{world.dispose();}
 };
 const listener={position:[0,1,3],forward:[0,0,-1],up:[0,1,0]},rate=8000;
 const render=(events,f,r)=>{const left=new Float32Array(rate*2),right=new Float32Array(rate*2);const sounding=mixContactMotion({left,right,rate},events,{contactFrictionGain:f,contactRollingGain:r},listener);return {left,right,sounding};};
 const slide=simulate({linearVelocity:[4,0,0],friction:.05}),roll=simulate({linearVelocity:[2,0,0],angularVelocity:[0,0,-8]}),rest=simulate({});
 const a=render(slide,.9,0),b=render(roll,0,.9);
 assert.ok(a.sounding>10&&b.sounding>10);
 assert.ok(a.left.some(x=>Math.abs(x)>.003)&&b.left.some(x=>Math.abs(x)>.003));
 assert.deepEqual(a,render(slide,.9,0));
 assert.ok(a.left.subarray(rate+200).every(x=>x===0));
 assert.ok(render(rest,1,1).left.every(x=>x===0));
 assert.ok(render([],1,1).left.every(x=>x===0));
});
