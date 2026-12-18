import test from 'node:test';
import assert from 'node:assert/strict';
import {settings,createSmoke,Governor,TIERS,fallbackPreset} from '../app/src/main/assets/js/fluid-core.mjs';
import {preset} from '../app/src/main/assets/js/particles-core.mjs';

test('resolution and solver limits are enforced',()=>{
  for(const bad of [{size:7},{size:129},{size:32.5},{iterations:0},{iterations:41},{buoyancy:-1},{dissipation:NaN}]) assert.throws(()=>settings(bad));
  assert.equal(settings({}).size,64);
});

test('smoke rises under buoyancy, not without it, and stays bounded',()=>{
  const run=buoyancy=>{
    const s=createSmoke({size:32,iterations:10,dissipation:0,buoyancy});
    s.addBlob(.5,.3,.12,5);
    const start=s.height(),mass=s.total();
    for(let i=0;i<60;i++) s.step(1/30);
    return {s,rise:s.height()-start,drift:Math.abs(s.total()-mass)/mass};
  };
  const lift=run(1.5),still=run(0);
  assert.ok(lift.rise>.03,`buoyant plume rose ${lift.rise}`);
  assert.ok(Math.abs(still.rise)<.005,`without buoyancy it stays put: ${still.rise}`);
  assert.ok(lift.drift<.12,'density is conserved while nothing dissipates');
  assert.ok(Number.isFinite(lift.s.divergence())&&lift.s.pixels().some(x=>x>0));
});

test('projection keeps the velocity field nearly divergence-free',()=>{
  const s=createSmoke({size:32,iterations:20,buoyancy:0});
  for(let k=0;k<5;k++) s.addVelocity(.3+k*.1,.5,3,1);
  s.step(1/30);
  assert.ok(s.divergence()<.05,`divergence ${s.divergence()}`);
});

test('dissipation removes smoke and does not go negative',()=>{
  const s=createSmoke({size:16,dissipation:3});
  s.addDensity(.5,.5,10);
  for(let i=0;i<90;i++) s.step(1/30);
  assert.ok(s.total()<.5&&s.pixels().every(x=>x>=0));
});

test('a higher resolution costs measurably more per step',()=>{
  const cost=size=>{const s=createSmoke({size,iterations:8});s.addDensity(.5,.3,3);const t=performance.now();for(let i=0;i<15;i++)s.step(1/30);return performance.now()-t;};
  cost(16);
  assert.ok(cost(96)>cost(24)*3,'96 cells cost well over 3x the 24-cell grid');
});

test('the governor steps down on slow frames, recovers slowly, and ends on sprites',()=>{
  const g=new Governor({budgetMs:6,window:10,upAfter:2,start:'high'});
  const feed=(ms,n)=>{let last=null;for(let i=0;i<n;i++){const r=g.record(ms);if(r)last=r;}return last;};
  assert.equal(feed(12,10).name,'medium');
  assert.equal(feed(12,10).name,'low');
  assert.equal(feed(12,10).name,'sprites');
  assert.equal(feed(12,10),null,'sprites is the floor');
  assert.equal(g.current.size,0);
  assert.equal(feed(.2,10),null,'one good window is not enough');
  assert.equal(feed(.2,10).name,'low','two good windows step back up');
  assert.throws(()=>g.record(-1));
  assert.throws(()=>new Governor({start:'ultra'}));
});

test('a tier that would not fit the budget is not entered, and the fallback is a valid particle preset',()=>{
  const g=new Governor({budgetMs:6,window:10,upAfter:1,start:'low'});
  for(let i=0;i<10;i++) g.record(5); // 5 ms at low would be far over budget at medium
  assert.equal(g.current.name,'low');
  assert.deepEqual(TIERS.map(t=>t.name),['high','medium','low','sprites']);
  assert.equal(preset(fallbackPreset(),'smoke fallback').id,'smoke fallback');
});
