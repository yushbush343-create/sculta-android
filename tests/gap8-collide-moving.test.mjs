import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset, normalizeEmitter, createPool, rng } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createColliders } from '../app/src/main/assets/js/vfx-collide.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';

const DT = 1 / 60;
const emitter = (collision = {}) => normalizeEmitter({ id: 'e', collision: { enabled: true, restitution: 0, friction: 1, radius: .05, ...collision } });
const add = (pool, p, v = [0, 0, 0]) => { const i = pool.spawn(); pool.position.set(p, i * 3); pool.previous.set(p, i * 3); pool.velocity.set(v, i * 3); pool.id[i] = i + 1; return i; };
const step = (world, pool, def, tick, g = 0, emit) => {
  for (let k = 0; k < pool.count * 3; k++) { pool.previous[k] = pool.position[k]; if (k % 3 === 1) pool.velocity[k] -= g * DT; pool.position[k] += pool.velocity[k] * DT; }
  return world.collide(pool, def, DT, emit, tick * DT);
};
const near = (a, b, e = 5e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not near ${b}`);
const slab = s => [-s, 0, -s, -s, 0, s, s, 0, s, -s, 0, -s, s, 0, s, s, 0, -s];
const LIFTS = {
  plane: { type: 'plane' }, box: { type: 'box', extent: [2, .1, 2] }, sphere: { type: 'sphere', radius: 1 }, mesh: { type: 'mesh', points: slab(2) }
};
const top = { plane: 0, box: .1, sphere: 1, mesh: 0 };

for (const [name, shape] of Object.entries(LIFTS)) {
  test(`${name}: a rising collider carries a resting particle and gives it its speed`, () => {
    const world = createColliders([{ id: 'm', ...shape, motion: { keys: [[0, 0, 0, 0, 0, 0, 0], [2, 0, 4, 0, 0, 0, 0]], loop: false } }]), pool = createPool(1);
    add(pool, [0, top[name] + .06, 0]);
    for (let t = 0; t < 60; t++) step(world, pool, emitter(), t, 9.81);
    near(pool.position[1], 2 + top[name] + .05, .01);
    near(pool.velocity[1], 2, .01);
  });
  test(`${name}: a collider far faster than its own thickness does not pass through a still particle`, () => {
    for (const from of [-30, 30]) {
      const world = createColliders([{ id: 'm', ...shape }]), pool = createPool(1);
      world.setTransform('m', [0, from, 0], [0, 0, 0], 0);
      add(pool, [0, 0, 0]);
      if (name === 'plane' && from > 0) continue; // solid behind: it already contains the particle
      step(world, pool, emitter(), 0);
      world.setTransform('m', [0, -from, 0]);
      step(world, pool, emitter(), 1);
      assert.ok((pool.position[1] + from) * -Math.sign(from) >= .05 - 1e-3, `${pool.position[1]}`);
      near(pool.velocity[1], -from * 2 * 60, 1);
    }
  });
}
test('a turning floor drags a stuck particle round with it', () => {
  const turn = 1, world = createColliders([{ id: 'm', type: 'box', extent: [2, .1, 2], motion: { keys: [[0, 0, 0, 0, 0, 0, 0], [10, 0, 0, 0, 0, turn * 10, 0]], loop: false } }]);
  const pool = createPool(1);
  add(pool, [1, .16, 0]);
  let events = 0;
  for (let t = 0; t < 120; t++) step(world, pool, emitter({ response: 'stick' }), t, 9.81, () => events++);
  assert.equal(events, 1);
  near(Math.hypot(pool.position[0], pool.position[2]), 1, 2e-3);
  assert.ok(Math.atan2(-pool.position[2], pool.position[0]) > 1.7);
  near(Math.hypot(pool.velocity[0], pool.velocity[2]), 1, .02);
  near(pool.position[1], .15, 2e-3);
});
test('particles in a tumbling, moving closed box never get out', () => {
  const cube = [];
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
    const at = (u, v) => { const p = [0, 0, 0]; p[a] = s; p[(a + 1) % 3] = u; p[(a + 2) % 3] = v; return p; };
    cube.push(...at(-1, -1), ...at(1, -1), ...at(1, 1), ...at(-1, -1), ...at(1, 1), ...at(-1, 1));
  }
  const pose = t => [Math.sin(t * 3) * 2, Math.cos(t * 2), 0, t, t * 2, t * .5];
  const keys = Array.from({ length: 61 }, (_, i) => [i / 10, ...pose(i / 10)]), pool = createPool(300), r = rng(4);
  const world = createColliders([{ id: 'm', type: 'mesh', points: cube, motion: { keys, loop: false } }]);
  for (let i = 0; i < 300; i++) add(pool, [r() - .5, 1 + r() - .5, r() - .5], [r() * 20 - 10, r() * 20 - 10, r() * 20 - 10]);
  for (let t = 0; t < 300; t++) step(world, pool, emitter({ restitution: .8, friction: .1 }), t, 9.81);
  const c = pose(5);
  for (let i = 0; i < 300; i++) assert.ok(Math.hypot(...[0, 1, 2].map(k => pool.position[i * 3 + k] - c[k])) < Math.sqrt(3) + .02);
});
test('a platform closing on a still floor does not push particles through it', () => {
  const world = createColliders([{ id: 'floor', type: 'mesh', points: slab(3) }, { id: 'm', type: 'box', extent: [2, .1, 2], position: [0, 1, 0] }]), pool = createPool(50), r = rng(2);
  for (let i = 0; i < 50; i++) add(pool, [r() - .5, .3, r() - .5]);
  for (let t = 0; t < 60; t++) { world.setTransform('m', [0, Math.max(.21, 1 - t * .05), 0]); step(world, pool, emitter(), t, 9.81); }
  for (let i = 0; i < 50; i++) assert.ok(pool.position[i * 3 + 1] > .04);
});
test('a move is shared by every emitter in the step, can be spread over time, and a jump pushes nothing', () => {
  const world = createColliders([{ id: 'm', type: 'box', extent: [2, .1, 2] }]), a = createPool(1), b = createPool(1);
  add(a, [0, .2, 0]); add(b, [0, .2, 0]);
  world.setTransform('m', [0, 1, 0], [0, 0, 0], .5);
  for (let t = 0; t < 30; t++) { step(world, a, emitter(), t); step(world, b, emitter(), t); }
  assert.deepEqual(a.position, b.position);
  near(a.position[1], 1.15); near(a.velocity[1], 2, .01);
  const c = createPool(1);
  add(c, [0, 3, 0]);
  world.setTransform('m', [0, 5, 0], [0, 0, 0], 0);
  step(world, c, emitter(), 30);
  assert.deepEqual([...c.position], [0, 3, 0]);
  assert.throws(() => world.setTransform('x', [0, 0, 0]), RangeError);
});
test('each collider can replace response, restitution and friction', () => {
  const world = createColliders([
    { id: 'kill', type: 'box', position: [-5, 0, 0], extent: [1, 1, 1], response: 'kill' }, { id: 'stick', type: 'box', position: [0, 0, 0], extent: [1, 1, 1], response: 'stick' },
    { id: 'bouncy', type: 'box', position: [5, 0, 0], extent: [1, 1, 1], restitution: 1 }, { id: 'mesh', type: 'mesh', points: slab(1).map((x, i) => (i % 3 === 2 ? x + 5 : i % 3 ? 1 : x)), response: 'stick' },
    { id: 'mesh2', type: 'mesh', points: slab(1).map((x, i) => (i % 3 === 2 ? x - 5 : i % 3 ? 1 : x)), response: 'kill' }]), pool = createPool(5);
  for (const p of [[0, 1.1, 0], [5, 1.1, 0], [0, 1.1, 5], [-5, 1.1, 0], [0, 1.1, -5]]) add(pool, p, [3, -6, 0]);
  step(world, pool, emitter({ friction: 0 }), 0);
  assert.equal(pool.count, 3);
  const of = id => [...pool.velocity.slice(pool.id.indexOf(id) * 3, pool.id.indexOf(id) * 3 + 3)];
  assert.deepEqual([of(1), of(3)], [[0, 0, 0], [0, 0, 0]]);
  near(of(2)[1], 6); near(of(2)[0], 3);
  for (let t = 1; t < 20; t++) step(world, pool, emitter({ friction: 0 }), t, 9.81);
  assert.deepEqual([of(1), of(3)], [[0, 0, 0], [0, 0, 0]]);
  assert.ok(of(2)[1] !== 0);
});
test('bad motion and overrides are rejected and good ones survive normalizeAsset', () => {
  const ok = { id: 'a', type: 'sphere', response: 'kill', restitution: .2, motion: { keys: [[0, 0, 0, 0, 0, 0, 0], [1, 1, 0, 0, 0, 0, 0]] } };
  assert.doesNotThrow(() => createColliders(normalizeAsset({ colliders: [ok] }).colliders));
  for (const bad of [{ response: 'x' }, { restitution: 2 }, { friction: -1 }, { motion: {} }, { motion: { keys: [[0, 0, 0, 0, 0, 0, 0]] } }, { motion: { keys: [[1, 0, 0, 0, 0, 0, 0], [2, 0, 0, 0, 0, 0, 0]] } }]) {
    assert.throws(() => createColliders([{ ...ok, ...bad }]), /Collider|collider/);
  }
  assert.throws(() => createColliders([ok]).setTransform('a', [0, 0, 0]), /own motion/);
});
// The simulation does not pass the time yet, so it is added here; that is the wiring the notes ask for.
const simulate = (asset, world = createColliders(asset.colliders)) => {
  const sim = createSimulation(asset, { collide: (p, d, dt, emit) => world.collide(p, d, dt, emit, sim.time) });
  return sim;
};
const rain = { emitters: [{ id: 'e', max: 400, spawn: { rate: 200 }, shape: { type: 'box', extent: [1, 0, 1], direction: [0, -1, 0] }, init: { lifetime: [2, 3], speed: [1, 2] },
  forces: [{ type: 'gravity' }], collision: { enabled: true, restitution: .3 }, transform: { position: [0, 2, 0] } }],
colliders: [{ id: 'm', type: 'box', extent: [1, .1, 1], motion: { keys: [[0, 0, 0, 0, 0, 0, 0], [.7, 0, .8, 0, .3, 1, 0], [1.4, 0, 0, 0, 0, 0, 0]] } }] };
test('real simulation: seeking with authored collider motion is exact, forwards and backwards', () => {
  const played = simulate(rain), sought = simulate(rain);
  for (let i = 0; i < 150; i++) played.step(DT);
  sought.seek(4); sought.seek(2.5);
  assert.ok(played.emitters[0].pool.count > 100);
  assert.deepEqual(sought.emitters[0].pool.position, played.emitters[0].pool.position);
  assert.deepEqual(sought.emitters[0].pool.velocity, played.emitters[0].pool.velocity);
});
test('real simulation: a turned, moved local emitter hits the world where the world is', () => {
  const sim = simulate({ emitters: [{ ...rain.emitters[0], space: 'local', init: { lifetime: [9, 9], speed: [1, 1] }, collision: { enabled: true, restitution: 0, radius: .05 } }], colliders: [{ id: 'f', type: 'plane' }] });
  sim.emitters[0].setTransform([7, 3, -2], [0, 0, .5]);
  for (let i = 0; i < 100; i++) sim.step(DT);
  const { pool } = sim.emitters[0];
  let floor = 0;
  for (let i = 0; i < pool.count; i++) { assert.ok(pool.position[i * 3 + 1] > .049); if (pool.position[i * 3 + 1] < .06) floor++; }
  assert.ok(floor > 50);
});

test('real simulation: moving a local emitter sweeps its existing particles through thin geometry', () => {
  for (const target of ['emitter', 'effect']) for (const response of ['bounce', 'kill']) {
    const sim = simulate({
      emitters: [{ id: 'e', space: 'local', spawn: { bursts: [{ time: 0, count: 1 }] }, max: 8,
        transform: { position: [0, 1, 0] }, init: { speed: [0, 0], lifetime: [2, 2] },
        collision: { enabled: true, radius: .05, response, restitution: 0 }, forces: [] }],
      colliders: [{ id: 'thin', type: 'mesh', points: slab(4) }]
    });
    sim.step(DT);
    const e = sim.emitters[0], { pool } = e;
    assert.equal(pool.count, 1);
    // Two changes before a tick must preserve the pre-movement origin; the second crosses the mesh.
    const move = target === 'emitter' ? e.setTransform : sim.setTransform;
    move([0, target === 'emitter' ? .3 : -.7, 0]);
    move([0, target === 'emitter' ? -1 : -2, 0]);
    // An independently spawned particle at the new origin must not inherit an old particle's sweep.
    sim.trigger('e', 1);
    sim.drainEvents();
    sim.step(DT);
    assert.equal(pool.count, response === 'kill' ? 1 : 2);
    if (response === 'bounce') assert.ok(pool.position[1] >= .049, target + ': carried through mesh: ' + pool.position[1]);
    const fresh = pool.id.indexOf(1);
    near(pool.position[fresh * 3 + 1], -1, .005);
    assert.equal(sim.drainEvents().filter(e => e.type === 'collide').length, 1);
    sim.reset();
    sim.step(DT);
    assert.equal(pool.count, 1);
    near(pool.position[1], -1, .005);
  }
});

test('static mesh contact pruning rejects unreachable neighbours on subsequent sweeps', () => {
  const points = [];
  for (let x = 0; x < 100; x++) for (let z = 0; z < 100; z++) {
    const x0 = x * .1, z0 = z * .1, x1 = x0 + .1, z1 = z0 + .1;
    points.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x0, 0, z0, x1, 0, z1, x1, 0, z0);
  }
  const world = createColliders([{ id: 'mesh', type: 'mesh', points }]), pool = createPool(25000), r = rng(4);
  for (let i = 0; i < 25000; i++) add(pool, [r() * 9.8 + .1, .0251, r() * 9.8 + .1]);
  for (let i = 0; i < pool.count; i++) {
    pool.position[i * 3 + 1] -= .002725;
    pool.velocity[i * 3 + 1] = -.1635;
  }
  const checks = world.collide(pool, emitter({ radius: .025, restitution: .1, friction: .5 }), DT);
  assert.ok(checks < 235000, 'triangle candidate checks: ' + checks);
  for (let i = 0; i < pool.count; i++) near(pool.position[i * 3 + 1], .0251, .0002);
});
