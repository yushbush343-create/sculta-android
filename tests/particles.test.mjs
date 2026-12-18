import test from 'node:test';
import assert from 'node:assert/strict';
import {emitter,settings,curve,sample,preset,PRESETS,createSystem,runTo,LIMITS} from '../app/src/main/assets/js/particles-core.mjs';

test('curves and limits reject unsafe authoring',()=>{
  assert.throws(()=>curve([[0,1]]));
  assert.throws(()=>curve([[0,1],[.5,1]]),/0 to 1/);
  assert.throws(()=>curve([[0,1],[.6,1],[.5,1],[1,0]]));
  assert.throws(()=>emitter({id:'a',max:LIMITS.perEmitter+1}));
  assert.throws(()=>emitter({id:'a',lifetime:[2,1]}));
  assert.throws(()=>emitter({id:'a',direction:[0,0,0]}));
  assert.throws(()=>emitter({id:'a',trail:17}));
  assert.throws(()=>emitter({id:'a',bursts:[{time:5,count:1}],duration:2}));
  assert.throws(()=>settings({emitters:[{id:'a'},{id:'a'}]}),/unique/);
  assert.throws(()=>settings({emitters:Array.from({length:3},(_,i)=>({id:'e'+i,max:2000}))}),/more than 5000/);
  assert.throws(()=>settings({emitters:[{id:'a',max:2000,trail:16}]}),/Trail points/);
});

test('lifetime curves interpolate between keys',()=>{
  const c=curve([[0,0],[.5,10],[1,0]]);
  assert.equal(sample(c,0),0);assert.equal(sample(c,.25),5);assert.equal(sample(c,.5),10);assert.equal(sample(c,.75),5);assert.equal(sample(c,1),0);
});

test('the same seed repeats exactly and a different seed differs',()=>{
  const a=runTo({emitters:[{id:'a',seed:7,rate:50}]},45)[0].particles();
  const b=runTo({emitters:[{id:'a',seed:7,rate:50}]},45)[0].particles();
  const c=runTo({emitters:[{id:'a',seed:8,rate:50}]},45)[0].particles();
  assert.deepEqual(a,b);assert.notDeepEqual(a,c);
});

test('the per-emitter limit is never exceeded and drops are counted',()=>{
  const s=createSystem({id:'a',rate:500,max:40,lifetime:[10,20],speed:[0,0]});
  for(let i=0;i<60;i++) s.step(1/30);
  assert.equal(s.count,40);assert.ok(s.dropped>0);
});

test('bursts fire once at their time; a looping emitter fires them every cycle',()=>{
  const once=createSystem({id:'a',rate:0,duration:1,loop:false,bursts:[{time:.5,count:30}],max:100,lifetime:[5,5]});
  const counts=[];
  for(let i=0;i<90;i++){once.step(1/30);counts.push(once.count);}
  assert.equal(counts[10],0);assert.equal(counts[16],30);assert.equal(counts.at(-1),30);
  const loop=createSystem({id:'b',rate:0,duration:1,loop:true,bursts:[{time:0,count:10}],max:100,lifetime:[.2,.2],speed:[0,0]});
  let peaks=0,prev=0;
  for(let i=0;i<95;i++){loop.step(1/30);if(loop.count>prev&&loop.count>=10)peaks++;prev=loop.count;}
  assert.ok(peaks>=3,`burst repeated each loop: ${peaks}`);
});

test('particles follow gravity, fade and shrink over life',()=>{
  const s=createSystem({id:'a',rate:0,bursts:[{time:0,count:1}],duration:3,loop:false,lifetime:[2,2],speed:[0,0],gravity:[0,-10,0],size:[[0,1],[1,0]],alpha:[[0,1],[1,0]]});
  for(let i=0;i<30;i++) s.step(1/30);
  const p=s.particles()[0];
  assert.ok(p.position[1]<-4&&p.position[1]>-6,`fell about 5 m after 1 s of 2 s life: ${p.position[1]}`);
  assert.ok(Math.abs(p.size-.5)<.05&&Math.abs(p.alpha-.5)<.05);
});

test('trails record the recent path, newest first, and fade',()=>{
  const s=createSystem({id:'a',rate:0,bursts:[{time:0,count:1}],duration:3,loop:false,lifetime:[3,3],speed:[3,3],direction:[1,0,0],spread:0,gravity:[0,0,0],trail:5,trailFade:.5});
  for(let i=0;i<20;i++) s.step(1/30);
  const [p]=s.particles();
  assert.equal(p.trail.length,5);
  assert.ok(p.trail[0].position[0]>p.trail[1].position[0]&&p.trail[1].position[0]>p.trail[4].position[0]);
  assert.ok(p.trail[1].alpha<p.trail[0].alpha);
  assert.ok(p.position[0]>p.trail[0].position[0]);
});

test('animated material curve loops with its period',()=>{
  const s=createSystem({id:'a',glow:{curve:[[0,0],[.5,4],[1,0]],period:2}});
  assert.equal(s.glow(0),0);assert.equal(s.glow(1),4);assert.equal(s.glow(2),0);assert.equal(s.glow(3),4);
  assert.equal(createSystem({id:'b'}).glow(),null);
});

test('every preset is valid, reusable by name and stays inside its limit',()=>{
  for(const name of Object.keys(PRESETS)){
    const e=preset(name,name+' 1');
    assert.equal(e.id,name+' 1');
    const s=createSystem(e);
    for(let i=0;i<300;i++) s.step(1/30);
    assert.ok(s.count<=e.max);
  }
  assert.throws(()=>preset('lava','x'));
  const copy=preset('sparks','a');copy.max=1;
  assert.notEqual(preset('sparks','b').max,1);
});
