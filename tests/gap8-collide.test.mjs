import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset, normalizeEmitter, createPool, rng } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createColliders, meshCollider } from '../app/src/main/assets/js/vfx-collide.mjs';

const DT = 1 / 60;
const emitter = (collision = {}) => normalizeEmitter({ id: 'e', collision: { enabled: true, restitution: .5, friction: 0, radius: .05, ...collision } });
const add = (pool, p, v) => {
  const i = pool.spawn();
  pool.position.set(p, i * 3); pool.previous.set(p, i * 3); pool.velocity.set(v, i * 3); pool.life[i] = 100; pool.id[i] = i + 1;
  return i;
};
// Stand-in for the simulation: semi-implicit Euler, previous = start of step.
const step = (world, pool, def, emit = () => {}, g = 0, dt = DT) => {
  for (let k = 0; k < pool.count * 3; k++) {
    pool.previous[k] = pool.position[k];
    if (k % 3 === 1) pool.velocity[k] -= g * dt;
    pool.position[k] += pool.velocity[k] * dt;
  }
  return world.collide(pool, def, dt, emit);
};
const quad = (y = 0, s = 5) => [-s, y, -s, -s, y, s, s, y, s, -s, y, -s, s, y, s, s, y, -s]; // faces +Y
const cube = (h = 1) => {
  const out = [];
  for (let a = 0; a < 3; a++) for (const s of [-h, h]) {
    const at = (u, v) => { const p = [0, 0, 0]; p[a] = s; p[(a + 1) % 3] = u; p[(a + 2) % 3] = v; return p; };
    out.push(...at(-h, -h), ...at(h, -h), ...at(h, h), ...at(-h, -h), ...at(h, h), ...at(-h, h));
  }
  return out;
};
const near = (a, b, e = 2e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not near ${b}`);
const FLOORS = {
  plane: { id: 'f', type: 'plane' },
  sphere: { id: 'f', type: 'sphere', position: [0, -2, 0], radius: 2 },
  box: { id: 'f', type: 'box', position: [0, -1, 0], extent: [5, 1, 5] },
  mesh: { id: 'f', type: 'mesh', points: quad() }
};

for (const [name, floor] of Object.entries(FLOORS)) {
  test(`${name}: bounce reflects with restitution and reports one event at the contact`, () => {
    const world = createColliders([floor]), pool = createPool(1), events = [];
    add(pool, [0, .1, 0], [0, -10, 0]);
    step(world, pool, emitter(), e => events.push(e));
    near(pool.velocity[1], 5, 1e-3);
    assert.ok(pool.position[1] > .05);
    assert.equal(events.length, 1);
    assert.deepEqual([events[0].type, events[0].index], ['collide', 0]);
    near(events[0].position[1], .05);
  });
  test(`${name}: no tunnelling at 5 km/s`, () => {
    const world = createColliders([floor]), pool = createPool(1);
    add(pool, [0, 30, 0], [0, -5000, 0]);
    step(world, pool, emitter());
    assert.ok(pool.position[1] > .05);
    near(pool.velocity[1], 2500, 1);
  });
  test(`${name}: settles without event spam`, () => {
    const world = createColliders([floor]), pool = createPool(1); let events = 0;
    add(pool, [0, 1, 0], [0, 0, 0]);
    for (let i = 0; i < 600; i++) step(world, pool, emitter(), () => events++, 9.81);
    near(pool.position[1], .05); near(pool.velocity[1], 0, 1e-3);
    assert.ok(events >= 3 && events < 12, `${events} events`);
  });
  test(`${name}: stick holds against gravity and wind with one event`, () => {
    const world = createColliders([floor]), pool = createPool(1); let events = 0;
    add(pool, [0, 1, 0], [0, -20, 0]);
    for (let i = 0; i < 60; i++) { pool.velocity[0] += .1; pool.velocity[1] += .05; step(world, pool, emitter({ response: 'stick' }), () => events++); if (!i) pool.velocity[0] = 0; }
    near(pool.position[1], .05);
    assert.deepEqual([...pool.velocity], [0, 0, 0]);
    assert.equal(events, 1);
  });
  test(`${name}: kill removes only the hit particles, after their event`, () => {
    const world = createColliders([floor]), pool = createPool(4), ids = [];
    for (const vy of [-50, 1, -50, -50]) add(pool, [0, .5, 0], [0, vy, 0]);
    step(world, pool, emitter({ response: 'kill' }), e => ids.push(pool.id[e.index]));
    assert.equal(pool.count, 1); assert.equal(pool.id[0], 2);
    assert.deepEqual(ids.sort(), [1, 3, 4]);
  });
  test(`${name}: particles born on the surface can leave it`, () => {
    for (const response of ['bounce', 'stick', 'kill']) {
      const world = createColliders([floor]), pool = createPool(1); let events = 0;
      add(pool, [0, 0, 0], [.5, 2, 0]);
      for (let i = 0; i < 10; i++) step(world, pool, emitter({ response }), () => events++);
      assert.equal(pool.count, 1); assert.equal(events, 0); near(pool.velocity[1], 2, 1e-6);
      assert.ok(pool.position[1] > .3);
    }
  });
}

test('friction follows the impact, so it slows sliding and full friction can stop it', () => {
  const run = friction => {
    const world = createColliders([FLOORS.plane]), pool = createPool(1);
    add(pool, [0, .0501, 0], [2, 0, 0]);
    for (let i = 0; i < 30; i++) step(world, pool, emitter({ friction }), undefined, 9.81);
    return pool.velocity[0];
  };
  assert.equal(run(0), 2);
  near(run(.2), 2 - .2 * 9.81 * .5, .05);
  assert.equal(run(1), 0);
});
test('box rotation, plane tilt and sphere sides use the right normal', () => {
  const hit = (c, p, v) => { const pool = createPool(1); add(pool, p, v); step(createColliders([{ id: 'c', ...c }]), pool, emitter({ restitution: 1 })); return [...pool.velocity]; };
  const same = (a, b) => a.forEach((x, i) => near(x, b[i], .02));
  same(hit({ type: 'box', extent: [1, 1, 1], rotation: [0, 0, Math.PI / 4] }, [.8, .9, 0], [0, -30, 0]), [30, 0, 0]);
  same(hit({ type: 'plane', normal: [2, 2, 0] }, [0, .2, 0], [0, -30, 0]), [30, 0, 0]);
  same(hit({ type: 'sphere', radius: 1 }, [2, 0, 0], [-90, 0, 0]), [90, 0, 0]);
  same(hit({ type: 'box', extent: [1, 1, 1] }, [-2, 0, 0], [90, 0, 0]), [-90, 0, 0]);
  same(hit({ type: 'mesh', points: quad() }, [0, -.5, 0], [0, 90, 0]), [0, -90, 0]);
});
test('mesh edges and corners catch a particle whose centre misses the face', () => {
  const world = createColliders([{ id: 'm', type: 'mesh', points: [0, 0, 0, 0, 0, 1, 1, 0, 0] }]);
  for (const p of [[-.03, 1, .5], [-.02, 1, -.02]]) {
    const pool = createPool(1); add(pool, p, [0, -100, 0]);
    let events = 0; step(world, pool, emitter(), () => events++);
    assert.equal(events, 1); assert.ok(pool.velocity[0] < 0);
  }
  const miss = createPool(1); add(miss, [-.06, 1, .5], [0, -100, 0]);
  step(world, miss, emitter(), () => assert.fail('should miss'));
});
test('fast particles never escape a closed mesh room, even with zero radius', () => {
  for (const radius of [0, .05]) {
    const world = createColliders([{ id: 'room', type: 'mesh', points: cube() }]), pool = createPool(500), r = rng(4);
    for (let i = 0; i < 500; i++) add(pool, [0, 1, 2].map(() => r() * 1.6 - .8), [0, 1, 2].map(() => (r() - .5) * 2000));
    for (let s = 0; s < 120; s++) {
      step(world, pool, emitter({ restitution: 1, radius }), undefined, 9.81);
      for (let k = 0; k < 1500; k++) assert.ok(Math.abs(pool.position[k]) < 1, `step ${s} particle ${k / 3 | 0} at ${pool.position[k]}`);
    }
  }
});
test('room made of planes holds fast particles and corners stay solid', () => {
  const planes = [0, 1, 2].flatMap(a => [-1, 1].map(s => { const n = [0, 0, 0], position = [0, 0, 0]; n[a] = -s; position[a] = s; return { id: `p${a}${s}`, type: 'plane', normal: n, position }; }));
  const world = createColliders(planes), pool = createPool(200), r = rng(9);
  for (let i = 0; i < 200; i++) add(pool, [0, 0, 0], [0, 1, 2].map(() => (r() - .5) * 4000));
  for (let s = 0; s < 120; s++) step(world, pool, emitter({ restitution: 1 }));
  assert.ok(pool.position.every(x => Math.abs(x) <= .951));
});
test('sliding over a tessellated floor does not catch on inner edges', () => {
  const points = [];
  for (let x = 0; x < 20; x++) for (let z = 0; z < 4; z++) points.push(x, 0, z, x, 0, z + 1, x + 1, 0, z + 1, x, 0, z, x + 1, 0, z + 1, x + 1, 0, z);
  const world = createColliders([{ id: 'm', type: 'mesh', points }]), pool = createPool(1);
  add(pool, [.3, .0501, 1.7], [5, 0, .1]);
  for (let i = 0; i < 180; i++) step(world, pool, emitter(), undefined, 9.81);
  near(pool.velocity[0], 5, 1e-3); near(pool.position[1], .05);
});
test('large coordinates still rest on the surface', () => {
  const world = createColliders([{ id: 'p', type: 'plane', position: [0, 9000, 0] }]), pool = createPool(1); let events = 0;
  add(pool, [5000, 9001, 0], [0, 0, 0]);
  for (let i = 0; i < 300; i++) step(world, pool, emitter(), () => events++, 9.81);
  near(pool.position[1], 9000.05, .01); assert.ok(events < 12);
});
test('the acceleration structure prunes a 20 000 triangle mesh', () => {
  const N = 100, h = (x, z) => .3 * Math.sin(x * 3) * Math.cos(z * 2), pos = [], index = [];
  for (let x = 0; x <= N; x++) for (let z = 0; z <= N; z++) pos.push(x / 10, h(x / 10, z / 10), z / 10);
  for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) { const a = x * (N + 1) + z, b = a + N + 1; index.push(a, a + 1, b + 1, a, b + 1, b); }
  const world = createColliders([meshCollider('land', pos, index)]), pool = createPool(1000), r = rng(2);
  for (let i = 0; i < 1000; i++) add(pool, [.1 + r() * 9.8, 2, .1 + r() * 9.8], [(r() - .5) * 2, -240, 0]);
  const tests = step(world, pool, emitter({ response: 'stick', radius: 0 }));
  assert.ok(tests < 1000 * 60, `${tests} triangle tests`);
  for (let i = 0; i < 1000; i++) near(pool.position[i * 3 + 1], h(pool.position[i * 3], pool.position[i * 3 + 2]), .01);
});
test('meshCollider bakes an index and a column-major matrix and survives normalizeAsset', () => {
  const c = meshCollider('m', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), null, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1]);
  assert.deepEqual(c, { id: 'm', type: 'mesh', points: [5, 6, 7, 6, 6, 7, 5, 7, 7] });
  assert.doesNotThrow(() => createColliders(JSON.parse(JSON.stringify(normalizeAsset({ colliders: [c] }))).colliders));
  assert.throws(() => meshCollider('m', [0, 0, 0], [0, 1, 2]), /index/);
});
test('disabled collision, disabled colliders and empty worlds do nothing', () => {
  const run = (cs, def) => { const pool = createPool(1); add(pool, [0, .1, 0], [0, -60, 0]); step(createColliders(cs), pool, def, () => assert.fail()); near(pool.position[1], -.9, 1e-5); };
  run([FLOORS.plane], normalizeEmitter({ id: 'e' }));
  run([{ ...FLOORS.plane, enabled: false }], emitter());
  run([], emitter()); run(undefined, emitter());
});
test('bad collider definitions are rejected', () => {
  const bad = c => assert.throws(() => createColliders([{ id: 'c', ...c }]));
  bad({}); bad({ type: 'torus' }); bad({ type: 'plane', normal: [0, 0, 0] }); bad({ type: 'plane', offset: 2 });
  bad({ type: 'sphere', radius: 0 }); bad({ type: 'sphere', radius: NaN }); bad({ type: 'box', extent: [1, 0, 1] }); bad({ type: 'box', extent: [1, 1] });
  bad({ type: 'mesh' }); bad({ type: 'mesh', points: [0, 0, 0] }); bad({ type: 'mesh', points: Array(9).fill(NaN) });
  bad({ type: 'mesh', points: Array(9).fill(1) }); bad({ type: 'plane', id: 'no spaces' });
  assert.throws(() => createColliders([FLOORS.plane, FLOORS.plane]), /unique/);
  assert.throws(() => createColliders(Array.from({ length: 33 }, (_, i) => ({ id: `p${i}`, type: 'plane' }))));
});
test('a particle with a broken position does not hang or throw', () => {
  const pool = createPool(1); add(pool, [NaN, 0, 0], [Infinity, 0, 0]);
  createColliders([FLOORS.mesh, { ...FLOORS.box, id: 'b' }]).collide(pool, emitter(), DT);
});
test('slopes and valleys settle or stick without event spam', () => {
  const valley = { plane: [-1, 1].map(s => ({ id: `v${s + 1}`, type: 'plane', normal: [s, 1, 0] })),
    mesh: [{ id: 'v', type: 'mesh', points: [-5, 5, -5, -5, 5, 5, 0, 0, 5, -5, 5, -5, 0, 0, 5, 0, 0, -5, 0, 0, -5, 0, 0, 5, 5, 5, 5, 0, 0, -5, 5, 5, 5, 5, 5, -5] }],
    box: [{ id: 'b', type: 'box', position: [0, 0, 0], extent: [5, 1, 5], rotation: [.2, .5, .5] }] };
  for (const [name, colliders] of Object.entries(valley)) for (const response of ['bounce', 'stick']) {
    const world = createColliders(colliders), pool = createPool(1); let events = 0;
    add(pool, [.4, 3, .1], [0, 0, 0]);
    for (let i = 0; i < 400; i++) step(world, pool, emitter({ response, friction: 1 }), () => events++, 9.81);
    assert.ok(events && events < (response === 'stick' ? 2 : 25), `${name} ${response}: ${events} events`);
    assert.ok(Math.hypot(...pool.velocity) < .2, `${name} ${response}: ${pool.velocity}`);
  }
});
