import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset, createPool } from '../app/src/main/assets/js/vfx-contract.mjs';
import { normalizeTimeline, upsertKey, removeKey, sampleTrack, isAnimatable, createTimelinePlayer, createAnimationSync,
  eventsFromAnimation, createSimulationCache } from '../app/src/main/assets/js/vfx-timeline.mjs';

// Fake simulation: spawns rate/60 particles per step (accumulated) and logs what it was asked to do.
function fakeSim(asset) {
  const log = [];
  const emitters = asset.emitters.map(def => ({ def: structuredClone(def), pool: createPool(def.max), carry: 0,
    setTransform(p, r) { log.push(['transform', p, r]); } }));
  const sim = { time: 0, emitters, log, seeks: 0, resets: 0,
    step(dt) {
      for (const e of emitters) {
        for (let i = e.pool.count - 1; i >= 0; i--) { e.pool.age[i] += dt; e.pool.position[i * 3 + 1] += dt; }
        e.carry += e.def.spawn.rate * dt;
        while (e.carry >= 1 - 1e-9) { e.carry -= 1; const i = e.pool.spawn(); if (i >= 0) { e.pool.age[i] = 0; e.pool.position.fill(0, i * 3, i * 3 + 3); } }
      }
      sim.time += dt;
    },
    reset() { sim.time = 0; sim.resets++; for (const e of emitters) { e.pool.clear(); e.carry = 0; } },
    seek(t) { sim.seeks++; sim.reset(); for (let i = 0; i < Math.round(t * 60); i++) sim.step(1 / 60); },
    trigger(id, count, position) {
      log.push(['trigger', id, count, position, Math.round(sim.time * 60)]);
      const e = emitters.find(x => x.def.id === id);
      for (let k = 0; k < count; k++) e.pool.age[e.pool.spawn()] = 0;
    },
    drainEvents: () => [], stats: () => ({}), dispose() { log.push(['dispose']); } };
  return sim;
}
const make = (timeline, extra = {}) => {
  const asset = normalizeAsset({ id: 'fx', duration: 1, emitters: [{ id: 'a', spawn: { rate: 0 }, max: 1000 }], timeline, ...extra });
  let sim;
  const player = createTimelinePlayer(asset, { createSimulation: a => (sim = fakeSim(a)) });
  return { asset, player, sim, fired: () => sim.log.filter(l => l[0] === 'trigger') };
};
const track = (path, keys) => ({ id: path, emitter: 'a', path, keys });
const digest = sim => JSON.stringify(sim.emitters.map(e => [e.pool.count, [...e.pool.age.subarray(0, e.pool.count)].map(x => x.toFixed(5))]));

test('timeline normalizes, sorts and round trips', () => {
  const { asset } = make({});
  const t = normalizeTimeline({ tracks: [track('spawn.rate', [{ time: 1, value: 60 }, { time: 0, value: 0, ease: [.4, 0, .6, 1] }])],
    triggers: [{ id: 't', emitter: 'a', time: .5, count: 3 }] }, asset);
  assert.deepEqual(t.tracks[0].keys.map(k => k.time), [0, 1]);
  assert.deepEqual(normalizeTimeline(JSON.parse(JSON.stringify(t)), asset), t);
  assert.deepEqual(normalizeTimeline({}, asset), { version: 1, tracks: [], triggers: [] });
});
test('timeline rejects bad targets, ranges, paths and duplicates', () => {
  const { asset } = make({});
  const bad = tl => assert.throws(() => normalizeTimeline(tl, asset));
  bad({ tracks: [{ ...track('spawn.rate', [{ time: 0, value: 1 }]), emitter: 'nope' }] });
  bad({ tracks: [track('spawn.rate', [{ time: 0, value: -1 }])] });
  bad({ tracks: [track('spawn.rate', [{ time: 0, value: 1 }, { time: 0, value: 2 }])] });
  bad({ tracks: [track('spawn.rate', [{ time: 2, value: 1 }])] });
  bad({ tracks: [track('spawn.rate', [{ time: 0, value: NaN }])] });
  bad({ tracks: [track('spawn.rate', [{ time: 0, value: null }])] });
  bad({ tracks: [track('spawn.rate', [])] });
  bad({ tracks: [track('init.speed', [{ time: 0, value: [2, 1] }])] });
  bad({ tracks: [track('__proto__.x', [{ time: 0, value: 1 }])] });
  bad({ tracks: [track('max', [{ time: 0, value: 1 }])] });
  bad({ tracks: [track('forces.0.strength', [{ time: 0, value: 1 }])] });
  bad({ tracks: [track('spawn.rate', [{ time: 0, value: 1 }]), { ...track('spawn.rate', [{ time: 0, value: 1 }]), id: 'x' }] });
  bad({ triggers: [{ id: 't', emitter: 'a' }] });
  bad({ triggers: [{ id: 't', emitter: 'a', time: 0, event: 'x' }] });
  bad({ triggers: [{ id: 't', emitter: 'a', time: 0, count: 0 }] });
  assert.equal(isAnimatable('init.color'), true);
  assert.equal(isAnimatable('max'), false);
  const t = normalizeTimeline({ triggers: [{ id: 't', emitter: 'a', time: 0 }] }, asset);
  assert.equal(t.triggers[0].position, null, 'no position means at the emitter');
});
test('keys edit immutably; sampling is linear, eased, stepped and clamped', () => {
  const a = { keys: [{ time: 0, value: [0, 0] }, { time: 1, value: [10, 20] }] };
  assert.deepEqual(sampleTrack(a, .5), [5, 10]);
  assert.deepEqual([sampleTrack(a, -1), sampleTrack(a, 9)], [[0, 0], [10, 20]]);
  const s = { step: true, keys: [{ time: 0, value: 1 }, { time: 1, value: 2 }] };
  assert.deepEqual([sampleTrack(s, .99), sampleTrack(s, 1)], [1, 2]);
  const e = { keys: [{ time: 0, value: 0, ease: [1, 0, 1, 0] }, { time: 1, value: 1 }] };
  assert.ok(sampleTrack(e, .5) < .3);
  const b = upsertKey(a, { time: .5, value: [1, 1] });
  assert.equal(a.keys.length, 2); assert.equal(b.keys.length, 3);
  assert.equal(removeKey(b, .5).keys.length, 2);
  assert.throws(() => removeKey({ keys: [{ time: 0, value: 1 }] }, 0));
});
test('tracks drive the live emitter and leave the asset alone', () => {
  const { player, sim, asset } = make({ tracks: [track('spawn.rate', [{ time: 0, value: 0 }, { time: 1, value: 60 }]),
    track('transform.position', [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [2, 0, 0] }])] });
  for (let i = 0; i < 31; i++) player.step(1 / 60);
  assert.ok(Math.abs(sim.emitters[0].def.spawn.rate - 30) < 1e-6);
  assert.ok(Math.abs(sim.log.at(-1)[1][0] - 1) < 1e-6);
  assert.equal(asset.emitters[0].spawn.rate, 0);
});
test('time triggers fire once per loop at the right frame, with any step size', () => {
  const tl = { triggers: [{ id: 't', emitter: 'a', time: .5, count: 3, position: [1, 2, 3] }, { id: 'z', emitter: 'a', time: 0 }, { id: 'end', emitter: 'a', time: 1 }] };
  const a = make(tl), b = make(tl);
  for (let i = 0; i < 120; i++) a.player.step(1 / 60);
  for (let i = 0; i < 40; i++) b.player.step(.05);
  assert.deepEqual(a.fired().map(l => l[4]), [0, 30, 59, 60, 90, 119]);
  assert.deepEqual(a.fired()[1].slice(1, 4), ['a', 3, [1, 2, 3]]);
  assert.deepEqual(b.fired(), a.fired());
});
test('a non-looping timeline does not repeat and reports done', () => {
  const { player, sim, fired } = make({ triggers: [{ id: 't', emitter: 'a', time: 0 }] }, { loop: false });
  for (let i = 0; i < 130; i++) player.step(1 / 60);
  assert.equal(fired().length, 1);
  assert.equal(player.ended, false, 'still has a live particle');
  sim.emitters[0].pool.clear();
  assert.equal(player.ended, true);
});
test('scrub: plain effects use sim.seek, animated ones replay to the same state', () => {
  const plain = make({});
  plain.player.seek(.5);
  assert.equal(plain.sim.seeks, 1);
  assert.equal(plain.player.time, .5);
  const tl = { tracks: [track('spawn.rate', [{ time: 0, value: 10 }, { time: 1, value: 200 }])], triggers: [{ id: 't', emitter: 'a', time: .25, count: 5 }] };
  const live = make(tl), seek = make(tl);
  for (let i = 0; i < 45; i++) live.player.step(1 / 60);
  seek.player.seek(1.9); seek.player.seek(.75);
  assert.equal(digest(seek.sim), digest(live.sim));
  const resets = seek.sim.resets;
  seek.player.seek(.8);
  assert.equal(seek.sim.resets, resets, 'forward scrub does not restart');
  assert.throws(() => seek.player.seek(-1));
  assert.throws(() => seek.player.seek(NaN));
});
test('huge steps are bounded and paused players do not move', () => {
  const { player, sim } = make({});
  player.step(100);
  assert.ok(sim.time <= .5);
  player.pause(); const t = player.time; player.step(1); assert.equal(player.time, t);
  player.play(); player.step(1 / 60); assert.ok(player.time > t);
  assert.throws(() => player.step(-1));
});
test('named events trigger emitters and replay when scrubbing back over them', () => {
  const { player, fired } = make({ triggers: [{ id: 't', emitter: 'a', event: 'hit', count: 2 }] });
  player.step(.1); assert.equal(player.fire('hit'), 1); assert.equal(player.fire('miss'), 0);
  player.step(.1); assert.equal(fired().length, 1);
  player.seek(.15); assert.equal(fired().length, 2);
  player.seek(.05); player.seek(.3); assert.equal(fired().length, 2, 'events after a rewind point are forgotten');
});
test('animation markers fire live once per pass, across loops, not on rewind', () => {
  const { player } = make({ triggers: [{ id: 't', emitter: 'a', event: 'step' }] });
  const hits = [];
  const sync = createAnimationSync({ fire: n => { hits.push(n); return player.fire(n); } }, { duration: 1, loop: true, markers: [{ name: 'step', time: 0 }, { name: 'land', time: .9 }] });
  sync.update(0); assert.deepEqual(hits, ['step']);
  sync.update(.5); sync.update(.95); assert.deepEqual(hits, ['step', 'land']);
  sync.update(.1); assert.deepEqual(hits, ['step', 'land', 'step']);
  sync.update(.4); sync.update(.3); assert.equal(hits.length, 3, 'small rewind is a scrub');
  sync.reset(); sync.update(.95); assert.equal(hits.length, 3, 'a jump after reset fires nothing');
});
test('animation markers can be baked into deterministic events', () => {
  const events = eventsFromAnimation([{ name: 'step', time: .25 }], { duration: .5, until: 1.6, speed: 1 });
  assert.deepEqual(events.map(e => e.time), [.25, .75, 1.25]);
  const asset = normalizeAsset({ id: 'fx', duration: 2, emitters: [{ id: 'a' }], timeline: { triggers: [{ id: 't', emitter: 'a', event: 'step' }] } });
  let sim;
  const p = createTimelinePlayer(asset, { createSimulation: a => (sim = fakeSim(a)), events });
  p.seek(1); p.seek(.5); p.seek(1);
  assert.equal(sim.log.filter(l => l[0] === 'trigger').length, 4, 'two, one after rewind, one going forward');
});
test('the cache reproduces frames, is bounded and goes stale with the asset', () => {
  const { player, sim, asset } = make({ tracks: [track('spawn.rate', [{ time: 0, value: 60 }, { time: 1, value: 60 }])] });
  const cache = createSimulationCache(player, asset, { fps: 30 });
  assert.equal(cache.bake(10), false);
  while (!cache.bake(10));
  assert.equal(cache.complete, true);
  const f = cache.frame(.5);
  player.seek(.5);
  assert.equal(f.emitters[0].pool.count, sim.emitters[0].pool.count);
  assert.deepEqual([...f.emitters[0].pool.position.subarray(0, 9)], [...sim.emitters[0].pool.position.subarray(0, 9)]);
  assert.equal(f.emitters[0].def.spawn.rate, 60);
  assert.equal(cache.matches(asset), true);
  assert.equal(cache.matches({ ...asset, seed: 9 }), false);
  const small = createSimulationCache(player, asset, { maxBytes: 4096 });
  while (!small.bake(100));
  assert.equal(small.complete, false);
  assert.ok(small.bytes <= 4096);
  assert.equal(small.frame(.99), null);
});
