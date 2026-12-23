// Round 2: volumes on the effect clock, model-animation events, scrub cache, pacing, saved quality and the transport panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { createVolume, dispatchVolumeEvents } from '../app/src/main/assets/js/vfx-volume.mjs';
import { createClip, createEditableTrack, setKeyframe } from '../app/src/main/assets/js/animation-editor.mjs';
import { createVfxStore } from '../app/src/main/assets/js/vfx-store.mjs';
import { createTimelinePlayer, createModelFollower, createScrubber, createSimulationCache, markersForSequence, normalizeTimeline } from '../app/src/main/assets/js/vfx-timeline.mjs';
import { VFX_PRESETS, getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';
import { simOptions } from '../app/src/main/assets/js/vfx-runtime.mjs';
import { createPacer, readQuality, writeQuality, applyProfile, PROFILES } from '../app/src/main/assets/js/vfx-quality.mjs';

const effect = (timeline = {}, extra = {}) => normalizeAsset({ id: 'fx', duration: 1, timeline, ...extra,
  emitters: [{ id: 'a', max: 2000, spawn: { rate: 0 }, init: { lifetime: [2, 3] } }, ...(extra.emitters ?? [])] });
const print = sim => JSON.stringify(sim.emitters.map(e => [e.pool.count, [...e.pool.position.subarray(0, e.pool.count * 3)]]));
const make = (asset, volumes = asset.volumes.map(createVolume)) => createTimelinePlayer(asset, { createSimulation, volumes, onVolumeTick: dispatchVolumeEvents });

test('volumes run on the player clock: pause, scrub, reset, linked bursts and looping blasts', () => {
  const asset = effect({}, { volumes: [{ id: 'v', kind: 'explosion', resolution: 10, bursts: [.2], links: [{ on: 'ignite', emitter: 'a', count: 7 }] }] });
  const live = make(asset), scrub = make(asset);
  for (let i = 0; i < 36; i++) live.step(1 / 60);
  assert.equal(live.sim.emitters[0].pool.count, 7);
  scrub.seek(1.5); scrub.seek(.6);
  assert.equal(print(scrub.sim), print(live.sim));
  assert.ok(Math.abs(scrub.volumes[0].time - live.volumes[0].time) < 1e-9);
  live.pause(); live.step(.1);
  assert.ok(Math.abs(live.volumes[0].time - .6) < .04);
  live.play();
  for (let i = 0; i < 42; i++) live.step(1 / 60);
  assert.equal(live.sim.emitters[0].pool.count, 14, 'the blast repeats with the loop');
  live.reset();
  assert.deepEqual([live.time, live.sim.emitters[0].pool.count, live.volumes[0].time], [0, 0, 0]);
});
test('a steady fire volume is not restarted by the loop', () => {
  const p = make(effect({}, { volumes: [{ id: 'v', kind: 'smoke', resolution: 8 }, { id: 'c', kind: 'cloud', resolution: 8, churn: 1 }] }));
  for (let i = 0; i < 80; i++) p.step(1 / 60);
  assert.ok(p.volumes[0].time > 1.2);
  const t = p.time, drift = [...p.volumes[1].drift];
  p.seek(0); p.seek(t);
  p.volumes[1].drift.forEach((d, k) => assert.ok(Math.abs(d - drift[k]) < .05));
});

test('a scrub hands the renderer the last second of frames, for plain and animated effects', () => {
  for (const timeline of [{}, { triggers: [{ id: 't', emitter: 'a', time: 0, count: 3 }] }]) {
    const asset = normalizeAsset({ id: 'fx', duration: 4, emitters: [{ id: 'a', spawn: { rate: 40 } }], timeline }), seen = [];
    const p = createTimelinePlayer(asset, { createSimulation, onSeekFrame: (sim, t) => seen.push(t) }), plain = createTimelinePlayer(asset, { createSimulation });
    p.seek(3); assert.equal(seen.length, 30); assert.ok(Math.abs(seen[0] - 2) < 1e-9);
    p.seek(.5); assert.equal(seen.length, 45); plain.seek(.5);
    assert.equal(print(p.sim), print(plain.sim));
    p.step(1 / 60); assert.equal(seen.length, 45, 'normal playback is drawn by the host');
  }
});

test('markers are saved with the effect and checked', () => {
  const asset = effect({ triggers: [{ id: 't', emitter: 'a', event: 'land', count: 5 }], markers: [{ id: 'm', name: 'land', time: 7, clip: 'Jump' }] });
  const store = createVfxStore(), again = createVfxStore();
  store.set(asset);
  again.load(JSON.parse(JSON.stringify(store.asset)));
  assert.deepEqual(again.asset, store.asset);
  assert.deepEqual(normalizeTimeline(again.asset.timeline, again.asset).markers, [{ id: 'm', name: 'land', time: 7, clip: 'Jump' }]);
  for (const m of [{ id: 'm', name: '', time: 0 }, { id: 'm', name: 'x', time: -1 }, { id: 'm', name: 'x', time: 0, clip: 5 }]) assert.throws(() => normalizeTimeline({ markers: [m] }, asset));
  assert.doesNotThrow(() => make(applyProfile(asset, 'low').asset));
});

const model = (over = {}) => ({ importedClips: [{ name: 'Jump' }, { name: 'Walk' }], importedClip: 0, animationCurrentTime: 0, animationPlaying: false,
  describeAnimation() { return { duration: 1 }; }, ...over });
const landing = () => effect({ triggers: [{ id: 't', emitter: 'a', event: 'land', count: 5 }], markers: [{ id: 'm', name: 'land', time: .5, clip: 'Jump' }, { id: 'e', name: 'land', time: 1 }] });
test('model playback fires markers once per pass, including the last frame of a one-shot clip', () => {
  const player = make(landing()), view = model(), follow = createModelFollower(player, view), count = () => player.sim.emitters[0].pool.count;
  follow.update();
  view.animationPlaying = true;
  for (const t of [0, .3, .49]) { view.animationCurrentTime = t; follow.update(); }
  assert.equal(count(), 0);
  view.animationCurrentTime = .51; follow.update(); follow.update();
  assert.equal(count(), 5);
  view.animationCurrentTime = .02; follow.update();
  assert.equal(count(), 10, 'the end marker fires when the clip wraps');
  view.animationCurrentTime = .95; follow.update();
  view.animationCurrentTime = 1; view.animationPlaying = false; follow.update();
  assert.equal(count(), 20); assert.equal(player.playing, true, 'the dust settles after the clip stops');
});
test('markers of another clip stay silent', () => {
  const player = make(landing()), view = model({ importedClip: 1, animationPlaying: true }), follow = createModelFollower(player, view);
  for (const t of [0, .4, .9]) { view.animationCurrentTime = t; follow.update(); }
  assert.equal(player.sim.emitters[0].pool.count, 0);
});
test('scrubbing the stopped model shows the effect as it was at that moment', () => {
  const player = make(landing()), view = model(), follow = createModelFollower(player, view);
  follow.update();
  view.animationCurrentTime = .8; assert.equal(follow.update(), true);
  assert.equal(player.playing, false);
  assert.ok(Math.abs(player.time - .8) < .02); assert.equal(player.sim.emitters[0].pool.count, 5);
  const seen = print(player.sim);
  view.animationCurrentTime = .2; follow.update();
  assert.equal(player.sim.emitters[0].pool.count, 0);
  view.animationCurrentTime = .8; follow.update();
  assert.equal(print(player.sim), seen);
  view.animationPlaying = true; view.animationCurrentTime = .81; follow.update();
  assert.equal(player.playing, true);
  player.step(.1); player.seek(.6); assert.equal(player.sim.emitters[0].pool.count, 5);
});
test('strips from the animation editor turn into markers of the baked sequence', () => {
  let t = createEditableTrack('hip');
  for (const time of [0, 2]) t = setKeyframe(t, { time, transform: {} });
  const clip = createClip('Walk', [t]);
  const marks = markersForSequence([{ clip, start: 1, speed: 2, repeat: 2 }, { clip, start: 5, weight: 0 }, { clip: { ...clip, name: 'Run' }, start: 0 }],
    [{ id: 'a', name: 'step', time: 0, clip: 'Walk' }, { id: 'b', name: 'step', time: 1, clip: 'Walk' }], 'Sequence: Go');
  assert.deepEqual(marks.map(m => m.time), [1, 1.5, 2, 2.5]);
  assert.ok(marks.every(m => m.clip === 'Sequence: Go')); assert.equal(new Set(marks.map(m => m.id)).size, 4);
});

test('the scrubber shows cached frames while dragging and lands on the real state', () => {
  const asset = effect({ tracks: [{ id: 'r', emitter: 'a', path: 'spawn.rate', keys: [{ time: 0, value: 100 }, { time: 1, value: 200 }] }] });
  const player = make(asset), s = createScrubber(player, () => createSimulationCache(make(asset), asset));
  assert.equal(s.view, player.sim); assert.equal(s.bake(50), true, 'no recording before the first drag');
  s.scrub(.5); assert.equal(s.view, player.sim, 'nothing recorded yet, so it simulates');
  while (!s.bake(50));
  s.scrub(.25);
  assert.notEqual(s.view, player.sim); assert.ok(Math.abs(s.time - .25) < .02); assert.ok(Math.abs(player.time - .5) < .02);
  const count = s.view.emitters[0].pool.count;
  s.seek(s.time);
  assert.equal(s.view, player.sim); assert.equal(player.sim.emitters[0].pool.count, count);
});

function clock() { let t = 0; return { now: () => t, add(ms) { t += ms; } }; }
test('the pacer measures work, reacts to slow frames and stops flip-flopping', () => {
  const doc = new EventTarget(); doc.visibilityState = 'visible';
  const c = clock(), changes = [], pacer = createPacer(doc, { start: 'high', now: c.now, onProfile: p => changes.push(p.name) });
  // "gpu" time shows up only in the gap between frames; high and medium are too slow for this machine, low is not.
  const run = n => { for (let i = 0; i < n; i++) { pacer.begin(c.now()); c.add(2); pacer.end(); c.add({ high: 60, medium: 45, low: 14 }[pacer.profile.name]); } };
  run(200);
  assert.deepEqual(changes.slice(0, 2), ['medium', 'low']);
  run(4000);
  assert.ok(changes.length <= 6, changes.join());
  assert.equal(pacer.profile.name, 'low');
  assert.ok(pacer.stats().samples > 0);
  pacer.auto = false; pacer.set('high'); run(200);
  assert.equal(pacer.profile.name, 'high', 'a fixed choice is kept');
  pacer.dispose();
});
test('hiding the page freezes the pacer and the gap is not counted as a slow frame', () => {
  const doc = new EventTarget(); doc.visibilityState = 'visible';
  const c = clock(), pacer = createPacer(doc, { start: 'high', now: c.now });
  const show = v => { doc.visibilityState = v; doc.dispatchEvent(new Event('visibilitychange')); };
  pacer.begin(c.now()); c.add(16); assert.ok(pacer.begin(c.now()) > 0);
  show('hidden'); c.add(900); assert.equal(pacer.begin(c.now()), 0); pacer.end();
  show('visible'); const samples = pacer.stats().samples;
  assert.equal(pacer.begin(c.now()), 0); pacer.end();
  assert.ok(pacer.stats().p95 < 100); assert.ok(pacer.stats().samples >= samples);
});
test('the quality choice survives a reopen; damaged or blocked storage falls back', () => {
  const data = new Map(), storage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  assert.deepEqual(readQuality(storage), { profile: PROFILES.medium, auto: true, frameCap: 0, backend: 'auto' });
  const custom = { name: 'custom', particles: .4, spawn: .5, volume: .6, raySteps: 20, renderScale: .7 };
  writeQuality(storage, { profile: custom, auto: false, frameCap: 30, backend: 'gpu' });
  assert.deepEqual(readQuality(storage), { profile: custom, auto: false, frameCap: 30, backend: 'gpu' });
  writeQuality(storage, {profile:custom,auto:false,backend:'cpu'}); assert.equal(readQuality(storage).backend,'cpu');
  writeQuality(storage, {profile:custom,auto:false,backend:'bogus'}); assert.equal(readQuality(storage).backend,'auto');
  for (const bad of ['{', 'null', '{"profile":{"name":"custom","particles":9}}']) { data.set('sculta.vfx.quality', bad); assert.equal(readQuality(storage).profile.name, 'medium'); }
  const blocked = { getItem() { throw Error('no'); }, setItem() { throw Error('no'); } };
  assert.equal(readQuality(blocked).auto, true); assert.doesNotThrow(() => writeQuality(blocked, readQuality(blocked)));
});
test('dragging the model slider while it plays is a scrub, not a pass over the markers', () => {
  const player = make(landing()), view = model({ animationPlaying: true }), follow = createModelFollower(player, view);
  follow.update(); view.animationCurrentTime = .1; follow.update();
  view.animationPlaying = false; view.animationCurrentTime = .9;
  assert.equal(follow.update(), true); assert.equal(player.playing, false);
});
test('every library preset scrubs back to exactly what live playback gives, volumes included', () => {
  for (const { id } of VFX_PRESETS) {
    const { asset } = applyProfile(getPreset(id), 'low');
    const player = () => createTimelinePlayer(asset, { createSimulation, simOptions: simOptions(asset), volumes: asset.volumes.map(createVolume), onVolumeTick: dispatchVolumeEvents });
    const live = player(), scrub = player();
    for (let i = 0; i < 24; i++) live.step(1 / 60);
    scrub.seek(.6); scrub.seek(.4);
    assert.equal(print(scrub.sim), print(live.sim), id);
    scrub.volumes.forEach((v, i) => assert.deepEqual(v.grid.density, live.volumes[i].grid.density, id));
  }
});

test('preview cap limits work at 60/90/120Hz without slowing simulation time or treating skipped updates as GPU stalls', () => {
  for (const hz of [60, 90, 120]) {
    const doc = new EventTarget(); doc.visibilityState = 'visible';
    let t = 0, elapsed = 0, frames = 0;
    const p = createPacer(doc, { start: 'high', frameCap: 30, now: () => t });
    for (let i = 0; i <= hz * 10; i++) {
      const at = i * 1000 / hz; t = at;
      if (!p.shouldFrame(at)) continue;
      frames++; elapsed += p.begin(at); t += 2; p.end();
    }
    assert.ok(Math.abs(frames - 301) <= 1, hz + 'Hz: ' + frames);
    assert.ok(Math.abs(elapsed - 10) < .001, 'seconds simulated ' + elapsed);
    assert.equal(p.profile.name, 'high');
    p.dispose();
  }
});
test('30Hz preview cap handles native 30Hz and hidden/restarted panel clocks', () => {
  const doc = new EventTarget(); doc.visibilityState = 'visible';
  let t = 0;
  const p = createPacer(doc, { start: 'high', frameCap: 30, now: () => t });
  const show = state => { doc.visibilityState = state; doc.dispatchEvent(new Event('visibilitychange')); };
  for (let i = 0; i < 150; i++) { t = i * 1000 / 30; assert.ok(p.shouldFrame(t)); p.begin(t); t += 2; p.end(); }
  assert.equal(p.profile.name, 'high');
  show('hidden'); t += 500; assert.equal(p.shouldFrame(t), false);
  show('visible'); assert.equal(p.shouldFrame(t), true); assert.equal(p.begin(t), 0); p.end();
  t += 10; assert.equal(p.shouldFrame(t), false);
  p.resetClock(); t += 500; assert.equal(p.shouldFrame(t), true); assert.equal(p.begin(t), 0); p.end();
  p.frameCap = 60; t += 1; assert.equal(p.shouldFrame(t), true); assert.equal(p.begin(t), 0);
  assert.throws(() => p.frameCap = 17, /frame cap/i);
  p.dispose();
});
test('stored invalid preview caps fall back safely and valid cap persists', () => {
  const storage = { getItem: () => '{"profile":"medium","auto":true,"frameCap":17}' };
  assert.equal(readQuality(storage).frameCap, 0);
  assert.throws(() => writeQuality(storage, { profile: 'medium', auto: true, frameCap: 17 }), /frame cap/i);
});

test('disposing scrubber frees its independent cache player exactly once', () => {
  const asset = effect({ tracks: [{ id:'r', emitter:'a', path:'spawn.rate', keys:[{time:0,value:60},{time:1,value:60}]}] });
  const main = make(asset), cached = make(asset);
  let mainDisposals = 0, cacheDisposals = 0;
  const mainDispose = main.dispose.bind(main), cacheDispose = cached.dispose.bind(cached);
  main.dispose = () => { mainDisposals++; mainDispose(); };
  cached.dispose = () => { cacheDisposals++; cacheDispose(); };
  const cache = createSimulationCache(cached, asset);
  const s = createScrubber(main, () => cache);
  s.scrub(.5); s.bake(10); assert.ok(cache.bytes > 0);
  s.dispose(); s.dispose();
  assert.equal(mainDisposals, 1); assert.equal(cacheDisposals, 1);
  assert.equal(cache.bytes,0); assert.equal(cache.frame(.2),null); assert.equal(cache.bake(),true);
});
