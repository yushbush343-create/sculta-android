import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, FIXED_STEP } from '../app/src/main/assets/js/vfx-sim.mjs';

const near = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);
const still = { lifetime: [100, 100], speed: [0, 0] };
const em = (o = {}) => ({ id: 'a', max: 1000, shape: { type: 'point', angle: 0 }, ...o,
  spawn: { rate: 0, ...o.spawn }, init: { ...still, ...o.init } });
const sim = (emitters, opts, asset = {}) => createSimulation({ duration: 100, emitters: [].concat(emitters), ...asset }, opts);
const run = (s, ticks) => { for (let i = 0; i < ticks; i++) s.step(FIXED_STEP); return s; };
const row = (p, i, k = 'position') => [...p[k].subarray(i * 3, i * 3 + 3)];
const dump = s => s.emitters.map(({ pool: p }) => ({ n: p.count, x: [...p.position.subarray(0, p.count * 3)],
  v: [...p.velocity.subarray(0, p.count * 3)], age: [...p.age.subarray(0, p.count)], id: [...p.id.subarray(0, p.count)] }));
const busy = [em({ shape: { type: 'cone' }, spawn: { rate: 90, bursts: [{ time: .4, count: 20 }] }, duration: 1,
  init: { lifetime: [.3, 1.2], speed: [1, 4] }, links: [{ on: 'death', emitter: 'b', count: 2 }],
  forces: [{ type: 'gravity' }, { type: 'turbulence', strength: 4 }, { type: 'drag', strength: .5 }] }),
em({ id: 'b', shape: { type: 'sphere' }, init: { lifetime: [.2, .5], speed: [0, 1] } })];
const count = (s, i = 0) => s.emitters[i].pool.count;

// G8.03
test('pools stay bounded and drops are counted', () => {
  const s = run(sim(em({ max: 50, spawn: { rate: 600 } })), 60);
  assert.equal(count(s), 50);
  assert.equal(s.stats().dropped, 550);
  assert.equal(s.stats().live, 50);
});
test('particles die at the end of their lifetime and free their slot', () => {
  const s = run(sim(em({ loop: false, spawn: { bursts: [{ time: 0, count: 10 }] }, init: { lifetime: [.5, .5] } })), 29);
  assert.equal(count(s), 10);
  run(s, 1);
  assert.equal(count(s), 0);
});
test('step uses a fixed 1/60 clock whatever the frame rate', () => {
  const a = sim(busy), b = sim(busy);
  run(a, 120);
  for (let i = 0; i < 60; i++) b.step(1 / 30);
  assert.deepEqual(dump(a), dump(b));
  const c = sim(busy);
  assert.equal(c.step(1 / 240), 0);
  assert.equal(c.time, 0);
});
test('substeps are capped and the excess time is discarded', () => {
  const s = sim(busy, { maxSubsteps: 4 });
  assert.equal(s.step(5), 4);
  assert.equal(s.step(1e-6), 0);
  for (const bad of [-1, NaN, Infinity]) assert.throws(() => s.step(bad), RangeError);
});
test('the same asset repeats exactly and the seed changes it', () => {
  assert.deepEqual(dump(run(sim(busy), 200)), dump(run(sim(busy), 200)));
  assert.notDeepEqual(dump(run(sim(busy), 200)), dump(run(sim(busy, {}, { seed: 9 }), 200)));
});
test('emitters with the same seed do not mirror each other', () => {
  const s = run(sim([em({ shape: { type: 'box' }, spawn: { rate: 60 } }), em({ id: 'b', shape: { type: 'box' }, spawn: { rate: 60 } })]), 5);
  assert.notDeepEqual(row(s.emitters[0].pool, 0), row(s.emitters[1].pool, 0));
});
test('seek forwards, backwards and reset match a straight run', () => {
  const at = t => dump(run(sim(busy), Math.round(t * 60)));
  const s = sim(busy);
  for (const t of [3, 1.5, 5, .2, 4.9, 0]) { s.seek(t); near(s.time, t); assert.deepEqual(dump(s), at(t), `seek ${t}`); }
  assert.deepEqual(s.drainEvents(), []);
  run(s, 90); s.reset();
  assert.equal(s.time, 0); assert.equal(count(s), 0);
  assert.deepEqual(dump(run(s, 90)), at(1.5));
  assert.throws(() => s.seek(-1), RangeError);
  assert.throws(() => s.seek(NaN), RangeError);
});
test('seek replays the authored effect without manual triggers', () => {
  const s = run(sim(busy), 30);
  s.trigger('b', 50, [1, 2, 3]);
  run(s, 30); s.seek(1);
  assert.deepEqual(dump(s), dump(run(sim(busy), 60)));
});
test('snapshots stay correct over a long scrub', () => {
  const s = sim(busy);
  s.seek(40); s.seek(33.3);
  assert.deepEqual(dump(s), dump(run(sim(busy), 1998)));
});
test('runaway and non-finite particles are removed', () => {
  const s = sim(em({ interaction: { enabled: true }, spawn: { bursts: [{ time: 0, count: 3 }] } }), { interact: p => { if (p.count === 3) p.velocity[0] = NaN; } });
  run(s, 2);
  assert.equal(count(s), 2);
});
test('dispose releases the simulation and is safe twice', () => {
  const s = run(sim(busy), 10);
  s.dispose(); s.dispose();
  assert.equal(s.emitters.length, 0);
  assert.throws(() => s.step(.1), /disposed/);
});

// G8.11
const emit = (shape, n = 2000, extra = {}) => run(sim(em({ max: n, shape, spawn: { bursts: [{ time: 0, count: n }] }, init: { speed: [1, 1] }, ...extra })), 1).emitters[0].pool;
// start position: undo the first step's movement
const origin = (p, i) => row(p, i, 'previous');
test('point, box, sphere and cone fill their shapes', () => {
  let p = emit({ type: 'point', angle: 0 });
  assert.deepEqual(origin(p, 7), [0, 0, 0]); near(p.velocity[1], 1);
  p = emit({ type: 'box', extent: [1, 2, 3] });
  let hi = [0, 0, 0];
  for (let i = 0; i < p.count; i++) origin(p, i).forEach((x, k) => { hi[k] = Math.max(hi[k], Math.abs(x)); });
  hi.forEach((x, k) => { assert.ok(x <= k + 1 && x > (k + 1) * .95); });
  p = emit({ type: 'sphere', radius: 2 });
  let inner = 0;
  for (let i = 0; i < p.count; i++) {
    const o = origin(p, i), r = Math.hypot(...o), v = row(p, i, 'velocity');
    assert.ok(r <= 2.0001); if (r < 2 * Math.cbrt(.5)) inner++;
    near((o[0] * v[0] + o[1] * v[1] + o[2] * v[2]) / r, 1, 1e-3);
  }
  near(inner / p.count, .5, .05);
  p = emit({ type: 'cone', radius: .5, angle: .4, direction: [1, 0, 0] });
  for (let i = 0; i < p.count; i++) {
    assert.ok(p.velocity[i * 3] >= Math.cos(.4) - 1e-4);
    near(origin(p, i)[0], 0, 1e-6); assert.ok(Math.hypot(...origin(p, i)) <= .5001);
  }
});
test('surface and mesh emitters are area weighted', () => {
  // triangle at y=0 facing +Y with area .5, triangle at x=5 facing +X with area 1.5
  const points = [0, 0, 0, 0, 0, 1, 1, 0, 0, 5, 0, 0, 5, 3, 0, 5, 0, 1];
  let p = emit({ type: 'surface', angle: 0, points }), big = 0;
  for (let i = 0; i < p.count; i++) {
    const o = origin(p, i), v = row(p, i, 'velocity');
    if (o[0] > 4.9) { big++; near(o[0], 5); near(v[0], 1); assert.ok(o[1] / 3 + o[2] <= 1.0001); } else { near(o[1], 0); near(v[1], 1); assert.ok(o[0] + o[2] <= 1.0001); }
  }
  near(big / p.count, .75, .04);
  p = emit({ type: 'mesh', angle: 0, direction: [0, 0, -2], points });
  near(p.velocity[2], -1);
  for (const pts of [[], Array(9).fill(1)]) assert.equal(emit({ type: 'mesh', points: pts }, 10).count, 10);
});
test('bursts fire once per loop, or once in total', () => {
  const e = { duration: 1, spawn: { bursts: [{ time: 0, count: 5 }, { time: 1, count: 2 }] } };
  assert.equal(count(run(sim(em(e)), 180)), 21);
  assert.equal(count(run(sim(em({ ...e, loop: false })), 180)), 7);
});
test('continuous emission holds its rate and stops when a one-shot ends', () => {
  assert.equal(count(run(sim(em({ spawn: { rate: 37 } })), 600)), 370);
  assert.equal(count(run(sim(em({ spawn: { rate: 30 }, loop: false, duration: 2 })), 600)), 60);
});
test('distance emission follows movement and spreads along the path', () => {
  const s = run(sim(em({ spawn: { perMetre: 10 } })), 30);
  assert.equal(count(s), 0);
  s.emitters[0].setTransform([2, 0, 0], [0, 0, 0]);
  run(s, 1);
  const p = s.emitters[0].pool;
  assert.equal(p.count, 20);
  near(p.position[0], .1); near(p.position[19 * 3], 2);
  run(s, 10); assert.equal(p.count, 20);
  s.emitters[0].setTransform([10000, 0, 0]); run(s, 1);
  assert.equal(p.count, 1000);
});

// G8.12
test('world particles stay behind and local particles follow', () => {
  const b = { spawn: { bursts: [{ time: 0, count: 1 }] }, shape: { type: 'point', angle: 0, direction: [1, 0, 0] }, init: { speed: [6, 6] } };
  const s = run(sim([em(b), em({ ...b, id: 'l', space: 'local' })]), 10);
  for (const e of s.emitters) e.setTransform([0, 5, 0], [0, Math.PI / 2, 0]);
  const [w, l] = s.emitters.map(e => row(e.pool, 0));
  near(w[0], 1); near(w[1], 0); near(l[0], 0); near(l[1], 5); near(l[2], -1);
  run(s, 10);
  near(s.emitters[1].pool.position[2], -2);
});
test('the effect root moves every emitter', () => {
  const s = sim(em({ transform: { position: [1, 0, 0] }, spawn: { bursts: [{ time: 0, count: 1 }] } }));
  s.setTransform([0, 0, 3], [0, Math.PI, 0]);
  const p = row(run(s, 1).emitters[0].pool, 0);
  near(p[0], -1); near(p[2], 3);
  assert.throws(() => s.setTransform([0, NaN, 0]), /position/);
});
test('delays hold emission back', () => {
  const s = run(sim(em({ delay: .5, spawn: { rate: 60 } })), 30);
  assert.equal(count(s), 0);
  assert.equal(count(run(s, 5)), 5);
});
test('a looping effect replays one-shot emitters, a finished one stops', () => {
  const e = em({ loop: false, duration: .1, spawn: { bursts: [{ time: 0, count: 1 }] } });
  assert.equal(count(run(sim(e, {}, { duration: 1 }), 180)), 3);
  assert.equal(count(run(sim(e, {}, { duration: 1, loop: false }), 180)), 1);
  assert.equal(count(run(sim(em({ spawn: { rate: 60 } }), {}, { duration: 1, loop: false }), 180)), 60);
});
test('birth, death and collision events spawn linked emitters at the event', () => {
  for (const on of ['birth', 'death', 'collide']) {
    const s = sim([em({ transform: { position: [0, 4, 0] }, loop: false, spawn: { bursts: [{ time: 0, count: 2 }] }, init: { lifetime: [.1, .1] },
      collision: { enabled: true }, links: [{ on, emitter: 'b', count: 3 }] }), em({ id: 'b' })],
    { collide: (p, d, dt, emitEvent) => { if (d.id === 'a' && s.time < .01 && p.count) emitEvent({ type: 'collide', index: 0, position: [0, 4, 0] }); } });
    run(s, 20);
    assert.equal(count(s, 1), on === 'collide' ? 3 : 6, on);
    near(s.emitters[1].pool.position[1], 4);
    const ev = s.drainEvents();
    assert.ok(ev.some(e => e.type === on && e.emitter === 'a' && Math.abs(e.position[1] - 4) < 1e-6));
    assert.deepEqual(s.drainEvents(), []);
  }
});
test('particles killed by a collider still send their death event', () => {
  const s = sim([em({ spawn: { bursts: [{ time: 0, count: 2 }] }, collision: { enabled: true }, links: [{ on: 'death', emitter: 'b' }] }), em({ id: 'b' })],
    { collide: (p, d) => { if (d.id === 'a') while (p.count) p.kill(p.count - 1); } });
  run(s, 3);
  assert.equal(count(s, 1), 2);
});
test('circular links and undrained events stay bounded', () => {
  const life = { lifetime: [.02, .02] };
  const s = sim([em({ max: 25000, spawn: { rate: 60 }, init: life, links: [{ on: 'death', emitter: 'b', count: 100 }] }),
    em({ id: 'b', max: 25000, init: life, links: [{ on: 'death', emitter: 'a', count: 100 }] })]);
  run(s, 60);
  assert.ok(s.stats().live <= 50000);
  assert.ok(s.stats().eventsDropped > 0);
  assert.ok(s.drainEvents().length <= 4096);
});
test('emitters share one live-particle budget fairly', () => {
  const e = { max: 1000, spawn: { rate: 6000 }, init: { lifetime: [.2, .2] } };
  const s = run(sim([em(e), em({ ...e, id: 'b' })], { budget: 300 }), 600);
  assert.ok(s.stats().live <= 300);
  const [x, y] = s.stats().emitters.map(q => q.spawned);
  assert.ok(Math.min(x, y) > .5 * Math.max(x, y), `${x} against ${y}`);
  assert.throws(() => sim(em(), { budget: 0 }), RangeError);
});
test('trigger spawns at a position and rejects bad input', () => {
  const s = sim([em(), em({ id: 'off', enabled: false, spawn: { rate: 60 } })]);
  assert.equal(s.trigger('a', 4, [1, 2, 3]), 4);
  assert.deepEqual(row(s.emitters[0].pool, 3), [1, 2, 3]);
  assert.equal(s.trigger('off', 4), 0);
  assert.equal(count(run(s, 10), 1), 0);
  assert.throws(() => s.trigger('nope', 1), RangeError);
  for (const n of [0, 1.5, 1e9]) assert.throws(() => s.trigger('a', n), RangeError);
});

// Injected modules
test('collide, interact and graph hooks follow the contract', () => {
  const calls = [];
  const s = sim(em({ spawn: { bursts: [{ time: 0, count: 2 }] }, collision: { enabled: true }, interaction: { enabled: true }, graph: { version: 1, nodes: [], edges: [] } }), {
    collide: (p, d, dt, e) => calls.push(['collide', d.id, dt, typeof e]),
    interact: (p, d, dt) => calls.push(['interact', d.id, dt]),
    compile: (g, params) => { calls.push(['compile', g.version, params]); return { init: (p, i, r) => { p.size[i] = 7; calls.push(['init', i, typeof r]); }, update: (p, i, dt, t) => calls.push(['update', i, t]) }; }
  }, { parameters: [{ id: 'heat', value: 3 }] });
  run(s, 1);
  assert.deepEqual(calls, [['compile', 1, { heat: 3 }], ['init', 0, 'function'], ['init', 1, 'function'], ['interact', 'a', FIXED_STEP],
    ['update', 1, 0], ['update', 0, 0], ['collide', 'a', FIXED_STEP, 'function']]);
  assert.equal(s.emitters[0].pool.size[0], 7);
  const off = []; run(sim(em({ spawn: { rate: 60 } }), { collide: () => off.push(1), interact: () => off.push(1) }), 5);
  assert.deepEqual(off, []);
});
test('graph spawn, events and stored state survive a seek', () => {
  const make = () => sim(em({ graph: { version: 1 }, init: { lifetime: [.5, .5] } }), { compile: (g, params, { seed }) => {
    let n = seed % 7;
    const plan = { events: [], spawn: () => ({ rate: 30, count: n++ % 60 === 0 ? 5 : 0 }), update(p, i) { p.velocity[i * 3] = n; },
      init(p, i) { plan.events.push({ type: 'event', name: 'pop', index: i, position: [0, 0, 0], time: 0 }); },
      snapshot: () => n, restore: v => { n = v; plan.events.length = 0; }, reset: () => { n = seed % 7; plan.events.length = 0; } };
    return plan;
  } });
  const s = run(make(), 200), straight = dump(s);
  assert.ok(count(s) > 10);
  assert.ok(s.drainEvents().some(e => e.name === 'pop' && e.emitter === 'a'));
  s.seek(1.2); s.seek(200 / 60);
  assert.deepEqual(dump(s), straight);
});
