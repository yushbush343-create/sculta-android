import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { PROFILES, normalizeProfile, applyProfile, estimateMemory, fitProfile, createQualityGovernor, createLifecycle } from '../app/src/main/assets/js/vfx-quality.mjs';

const asset = normalizeAsset({ id: 'fx', emitters: [{ id: 'a', max: 1000, spawn: { rate: 100, bursts: [{ time: 0, count: 1 }, { time: 1, count: 50 }] } }],
  volumes: [{ id: 'v', kind: 'smoke', resolution: 40, raySteps: 40 }, { id: 'n', kind: 'fog', quality: 'low' }],
  timeline: { tracks: [{ id: 'r', emitter: 'a', path: 'spawn.rate', keys: [{ time: 0, value: 200 }] }], triggers: [{ id: 't', emitter: 'a', time: 0, count: 100 }] } });

test('profiles scale counts, rates, bursts, animated rates and volumes', () => {
  const low = applyProfile(asset, 'low'), p = PROFILES.low;
  const e = low.asset.emitters[0];
  assert.equal(e.max, Math.round(1000 * p.particles));
  assert.equal(e.spawn.rate, 100 * p.spawn);
  assert.deepEqual(e.spawn.bursts.map(b => b.count), [1, Math.round(50 * p.spawn)]);
  assert.equal(low.asset.timeline.tracks[0].keys[0].value, 200 * p.spawn);
  assert.equal(low.asset.timeline.triggers[0].count, Math.round(100 * p.spawn));
  assert.deepEqual(low.asset.volumes.map(v => [v.resolution, v.raySteps]), [[20, 16], [10, 16]]);
  assert.equal(low.settings.renderScale, p.renderScale);
  assert.equal(asset.emitters[0].max, 1000);
  assert.deepEqual(applyProfile(asset, 'high').asset.emitters, asset.emitters);
  assert.ok(PROFILES.low.particles < PROFILES.medium.particles && PROFILES.medium.particles < PROFILES.high.particles);
});
test('custom profiles are checked', () => {
  const c = normalizeProfile({ name: 'custom', particles: .5 });
  assert.equal(c.particles, .5); assert.equal(c.spawn, PROFILES.medium.spawn);
  assert.throws(() => normalizeProfile({ name: 'custom', particles: 2 }));
  assert.throws(() => normalizeProfile({ name: 'custom', raySteps: 0 }));
  assert.throws(() => normalizeProfile('ultra'));
});
test('memory grows with the profile and fitProfile stays under the limit or says so', () => {
  const view = { width: 1080, height: 2400 };
  const [l, m, h] = ['low', 'medium', 'high'].map(p => estimateMemory(asset, p, view).total);
  assert.ok(l < m && m < h);
  assert.equal(fitProfile(asset, h, view).profile.name, 'high');
  assert.equal(fitProfile(asset, m, view).profile.name, 'medium');
  assert.equal(fitProfile(asset, 10, view).fits, false);
  assert.throws(() => estimateMemory(asset, 'low', { width: 0, height: 5 }));
});
test('governor reports median and p95, steps down when slow and back up when there is room', () => {
  const g = createQualityGovernor({ budgetMs: 10, start: 'high', window: 30 });
  let change;
  for (let i = 0; i < 30; i++) change = g.record(i < 25 ? 5 : 20) ?? change;
  assert.equal(change.name, 'medium');
  const s = g.stats();
  assert.equal(s.median, 5); assert.equal(s.p95, 20); assert.equal(s.samples, 30);
  for (let i = 0; i < 30 * 4 && g.profile.name !== 'high'; i++) g.record(1);
  assert.equal(g.profile.name, 'high');
  assert.throws(() => g.record(NaN));
});
test('a custom profile is never overridden and stall frames are ignored', () => {
  const g = createQualityGovernor({ budgetMs: 10, start: { name: 'custom', particles: .7 } });
  for (let i = 0; i < 100; i++) assert.equal(g.record(100), null);
  assert.equal(g.profile.particles, .7);
  const h = createQualityGovernor({ budgetMs: 10, start: 'high' });
  for (let i = 0; i < 100; i++) h.record(5000);
  assert.equal(h.profile.name, 'high'); assert.equal(h.stats().samples, 0);
  h.set('low'); assert.equal(h.profile.name, 'low');
});
test('governor history is bounded', () => {
  const g = createQualityGovernor({ budgetMs: 10, start: 'low' });
  for (let i = 0; i < 5000; i++) g.record(3 + i % 2);
  assert.ok(g.stats().samples <= 240);
});
test('hiding the page pauses time and resuming does not jump', () => {
  const doc = new EventTarget(); doc.visibilityState = 'visible';
  const calls = [];
  const life = createLifecycle(doc, { onPause: () => calls.push('pause'), onResume: () => calls.push('resume') });
  assert.equal(life.advance(1000), 0);
  assert.ok(Math.abs(life.advance(1016) - .016) < 1e-9);
  doc.visibilityState = 'hidden'; doc.dispatchEvent(new Event('visibilitychange')); doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(life.paused, true); assert.equal(life.advance(9000), 0);
  life.pause();
  doc.visibilityState = 'visible'; doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(life.paused, true, 'a user pause survives resume');
  life.resume();
  assert.equal(life.advance(60000), 0); assert.ok(life.advance(60016) < .02);
  assert.ok(life.advance(99999) <= .1);
  assert.deepEqual(calls, ['pause', 'resume']);
  life.dispose(); doc.visibilityState = 'hidden'; doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(life.paused, false);
});

test('native activity pause suspends visible VFX, native resume respects visibility and user pause', () => {
  const doc = new EventTarget(); doc.visibilityState = 'visible'; doc.defaultView = new EventTarget();
  const calls = [], life = createLifecycle(doc, { onPause: () => calls.push('pause'), onResume: () => calls.push('resume') });
  life.advance(1000);
  doc.defaultView.dispatchEvent(new Event('sculta-native-pause'));
  assert.equal(life.paused, true); assert.equal(life.advance(1016), 0);
  doc.defaultView.dispatchEvent(new Event('sculta-native-pause'));
  doc.visibilityState = 'hidden'; doc.dispatchEvent(new Event('visibilitychange'));
  doc.defaultView.dispatchEvent(new Event('sculta-native-resume'));
  assert.equal(life.paused, true);
  life.pause();
  doc.visibilityState = 'visible'; doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(life.paused, true);
  life.resume(); assert.equal(life.paused, false); assert.equal(life.advance(9000), 0);
  assert.ok(Math.abs(life.advance(9016) - .016) < 1e-9);
  assert.deepEqual(calls, ['pause', 'resume']);
  life.dispose(); doc.defaultView.dispatchEvent(new Event('sculta-native-pause')); assert.equal(life.paused, false);
});

test('creating a VFX pacer after a native pause starts suspended until resume', () => {
  const doc = new EventTarget(); doc.visibilityState = 'visible'; doc.defaultView = new EventTarget();
  doc.defaultView.scultaNativePaused = true;
  const life = createLifecycle(doc);
  assert.equal(life.paused, true);
  assert.equal(life.advance(1000), 0);
  doc.defaultView.dispatchEvent(new Event('sculta-native-resume'));
  assert.equal(life.paused, false); assert.equal(life.advance(9000), 0);
  life.dispose();
});

test('pacer diagnostics record work, display gaps and capped preview gaps with auto disabled', async () => {
  const {createPacer} = await import('../app/src/main/assets/js/vfx-quality.mjs');
  const doc = new EventTarget(); doc.visibilityState = 'visible';
  let clock = 0; const p = createPacer(doc, {start:'high',auto:false,frameCap:30,now:()=>clock});
  for(let i=0;i<120;i++){
    const t=i*1000/60; clock=t;
    if(p.shouldFrame(t)){p.begin(t);clock+=2;p.end();}
  }
  const q=p.diagnostics();
  assert.equal(q.work.samples,60);
  assert.equal(q.work.median,2);
  assert.equal(q.display.samples,119);
  assert.ok(Math.abs(q.display.median-1000/60)<1e-8);
  assert.equal(q.preview.samples,59);
  assert.ok(Math.abs(q.preview.p95-1000/30)<1e-8);
  assert.equal(p.profile.name,'high');
  assert.equal(p.stats().samples,0,'governor remains untouched when disabled');
  doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(p.shouldFrame(99999),false);
  doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));
  clock=100000;assert.ok(p.shouldFrame(clock));assert.equal(p.begin(clock),0);clock+=3;p.end();
  assert.equal(p.diagnostics().display.samples,q.display.samples);
  assert.equal(p.diagnostics().preview.samples,q.preview.samples);
  for(let i=0;i<1000;i++){clock=100100+i*34;p.shouldFrame(clock);p.begin(clock);clock+=1;p.end();}
  assert.ok(p.diagnostics().work.samples<=240);
  p.resetClock();assert.equal(p.diagnostics().work.samples,0);
  p.dispose();
});

test('estimate budgets known duplicate GPU storage and CPU draw strip buffers', () => {
  const b=normalizeAsset({id:'budget',emitters:[{id:'a',max:1000,render:{mode:'trail',trailLength:16}}]});
  const est=estimateMemory(b,'high',{width:1,height:1});
  // CPU 76-byte pool; native GPU state double-buffer + command + full CPU readback
  // and CPU fallback drawing, including both JS and uploaded instance records.
  assert.ok(est.particles >= 1000*(76+148+20+64+112));
  // 2 vertices × 11 floats, CPU copy and GPU upload, plus trail history.
  assert.ok(est.trails >= 1000*16*188);
});
