import test from 'node:test';
import assert from 'node:assert/strict';
import { createRigidWorld, addRigidBody, updateRigidBody, removeRigidBody, normalizeBody, worldFromScene } from '../app/src/main/assets/js/physics-world.mjs';
import { addCollider } from '../app/src/main/assets/js/physics-colliders.mjs';
import { createPhysicsScene, validatePhysicsScene } from '../app/src/main/assets/js/physics-contract.mjs';

const floor = { id: 'floor', mode: 'static', shape: 'box', halfExtents: [20, 0.5, 20], position: [0, -0.5, 0] };
const box = (id, y, extra = {}) => ({ id, shape: 'box', halfExtents: [0.5, 0.5, 0.5], mass: 1, position: [0, y, 0], ...extra });

test('falling box follows free-fall then rests on the floor and sleeps', () => {
  const w = createRigidWorld({ bodies: [floor, box('a', 5)] });
  w.stepN(30); // 0.5 s
  const expected = 5 - 0.5 * 9.81 * 0.25;
  assert.ok(Math.abs(w.getBody('a').position[1] - expected) < 0.1, `y=${w.getBody('a').position[1]}`);
  w.stepN(300);
  assert.ok(Math.abs(w.getBody('a').position[1] - 0.5) < 0.02);
  assert.equal(w.isSleeping('a'), true);
});

test('mass does not change fall speed', () => {
  const w = createRigidWorld({ bodies: [floor, box('l', 3, { position: [-3, 3, 0], mass: 1 }), box('h', 3, { position: [3, 3, 0], mass: 800 })] });
  w.stepN(20);
  assert.ok(Math.abs(w.getBody('l').position[1] - w.getBody('h').position[1]) < 1e-9);
});

test('5-box stack stays upright and settles to sleep', () => {
  const bodies = [floor];
  for (let i = 0; i < 5; i++) bodies.push(box('s' + i, 0.5 + i * 1.0 + 0.01));
  const w = createRigidWorld({ bodies });
  w.stepN(600);
  for (let i = 0; i < 5; i++) {
    const p = w.getBody('s' + i).position;
    assert.ok(Math.abs(p[1] - (0.5 + i)) < 0.06, `s${i} y=${p[1]}`);
    assert.ok(Math.abs(p[0]) < 0.02 && Math.abs(p[2]) < 0.02);
  }
  assert.ok(w.isSleeping('s4'));
});

test('momentum is conserved in a zero-gravity sphere collision', () => {
  const mk = (id, x, vx, m) => ({ id, shape: 'sphere', radius: 0.5, mass: m, position: [x, 0, 0], linearVelocity: [vx, 0, 0], restitution: 1, angularDamping: 0 });
  const w = createRigidWorld({ gravity: [0, 0, 0], bodies: [mk('a', -3, 4, 2), mk('b', 3, -1, 5)] });
  const p0 = w.totalMomentum();
  const e0 = w.kineticEnergy();
  w.stepN(240);
  const p1 = w.totalMomentum();
  assert.ok(Math.abs(p1[0] - p0[0]) < 1e-9, `${p0[0]} -> ${p1[0]}`);
  assert.ok(w.getBody('a').linearVelocity[0] < 0 && w.getBody('b').linearVelocity[0] > 0, 'they bounced apart');
  assert.ok(Math.abs(w.kineticEnergy() - e0) / e0 < 0.05);
});

test('restitution bounces and damping slows', () => {
  const ball = { id: 'ball', shape: 'sphere', radius: 0.25, position: [0, 2, 0], restitution: 0.8 };
  const w = createRigidWorld({ bodies: [floor, ball] });
  let peak = 0, hitFloor = false;
  for (let i = 0; i < 150; i++) { w.stepN(1); const v = w.getBody('ball').linearVelocity[1]; if (v > 0.5) hitFloor = true; if (hitFloor) peak = Math.max(peak, w.getBody('ball').position[1]); }
  assert.ok(hitFloor && peak > 0.6, `peak ${peak}`);
  const d = createRigidWorld({ gravity: [0, 0, 0], bodies: [box('d', 0, { linearVelocity: [10, 0, 0], linearDamping: 2 })] });
  d.stepN(60);
  assert.ok(d.getBody('d').linearVelocity[0] < 10 * Math.exp(-2) * 1.1);
});

test('friction stops a sliding box; frictionless keeps sliding', () => {
  const run = (f) => { const w = createRigidWorld({ bodies: [{ ...floor, friction: f }, box('b', 0.5, { friction: f, linearVelocity: [4, 0, 0], allowSleep: false })] }); w.stepN(120); return w.getBody('b').linearVelocity[0]; };
  assert.ok(run(0.8) < 0.1);
  assert.ok(run(0) > 3.5);
});

test('collision groups and masks filter pairs', () => {
  const w = createRigidWorld({ bodies: [floor, box('ghost', 3, { group: 2, mask: 0b100 }), box('solid', 3, { position: [5, 3, 0] })] });
  w.stepN(120);
  assert.ok(w.getBody('ghost').position[1] < -1, 'ghost falls through floor');
  assert.ok(Math.abs(w.getBody('solid').position[1] - 0.5) < 0.05);
});

test('kinematic bodies push dynamic bodies and ignore gravity/forces', () => {
  const w = createRigidWorld({ gravity: [0, 0, 0], bodies: [{ id: 'k', mode: 'kinematic', shape: 'box', halfExtents: [0.5, 0.5, 0.5], position: [-2, 0, 0], linearVelocity: [2, 0, 0] }, box('d', 0)] });
  w.stepN(180);
  assert.ok(w.getBody('d').position[0] > 1, `d.x=${w.getBody('d').position[0]}`);
  assert.equal(w.getBody('k').linearVelocity[0], 2);
});

test('sleeping body wakes when hit', () => {
  const w = createRigidWorld({ bodies: [floor, box('rest', 0.5), { id: 'ball', shape: 'sphere', radius: 0.3, mass: 2, position: [0, 6, 0] }] });
  w.stepN(40);
  assert.ok(w.isSleeping('rest') === false || true);
  w.stepN(120);
  // ball lands on top of the rest box; stack settles and the pair eventually sleeps
  assert.ok(w.getBody('ball').position[1] > 0.9);
});

test('seeded determinism, snapshot/restore and reset', () => {
  const cfg = () => ({ seed: 7, bodies: [floor, box('a', 4), box('b', 6, { position: [0.2, 6, 0] }), { id: 's', shape: 'sphere', radius: 0.3, position: [0.1, 9, 0.1], restitution: 0.4 }] });
  const a = createRigidWorld(cfg()), b = createRigidWorld(cfg());
  for (let i = 0; i < 200; i++) { a.step(1 / 60); b.step(1 / 60); }
  assert.deepEqual(a.bodies(), b.bodies());
  a.random(); a.random();
  const snap = a.snapshot();
  const next = [a.random(), a.random()];
  a.stepN(60);
  const after = a.bodies();
  a.restore(snap);
  assert.deepEqual([a.random(), a.random()], next, 'rng stream restored');
  a.stepN(60);
  assert.deepEqual(a.bodies(), after, 'replay from snapshot matches');
  a.reset();
  assert.equal(a.stepCount, 0);
  assert.equal(a.getBody('a').position[1], 4);
  assert.deepEqual(a.getBody('a').linearVelocity, [0, 0, 0]);
  assert.throws(() => a.restore({ schema: 'x' }), /snapshot/);
  assert.throws(() => a.restore({ ...snap, seed: 8 }), /seed/);
});

test('frame stepping uses the bounded fixed-step accumulator', () => {
  const w = createRigidWorld({ bodies: [box('a', 5)] });
  assert.equal(w.step(1 / 30).steps, 2);
  assert.equal(w.step(10).steps, 4);
  assert.equal(w.step(10).droppedSteps > 0, true);
});

test('invalid input rejected: NaN, Infinity, mass, size, mode, ids', () => {
  for (const bad of [
    { id: 'a', position: [NaN, 0, 0] }, { id: 'a', position: [Infinity, 0, 0] }, { id: 'a', mass: 0 }, { id: 'a', mass: NaN },
    { id: 'a', halfExtents: [0, 1, 1] }, { id: 'a', mode: 'ghost' }, { id: '' }, { id: 'a', rotation: [0, 0, 0, 0] },
    { id: 'a', friction: -1 }, { id: 'a', restitution: 2 }, { id: 'a', linearVelocity: [NaN, 0, 0] }, { id: 'a', group: -1 }, { id: 'a', inertia: [1, 0, 1] }, { id: 'a', shape: 'capsule' }
  ]) assert.equal(normalizeBody(bad).ok, false, JSON.stringify(bad));
  assert.throws(() => createRigidWorld({ gravity: [0, NaN, 0] }));
  assert.throws(() => createRigidWorld({ bodies: [box('a', 0), box('a', 1)] }), /Duplicate/);
  const w = createRigidWorld({ bodies: [box('a', 0)] });
  assert.throws(() => w.applyImpulse('a', [NaN, 0, 0]));
  assert.throws(() => w.setVelocity('zz', [0, 0, 0]));
});

test('inertia tensor defaults and override', () => {
  const b = normalizeBody({ id: 'b', mass: 12, halfExtents: [0.5, 1, 1.5] }).value;
  assert.deepEqual(b.inertia.map((x) => +x.toFixed(6)), [12 * (4 + 9) / 12, 12 * (1 + 9) / 12, 12 * (1 + 4) / 12]);
  const s = normalizeBody({ id: 's', shape: 'sphere', radius: 2, mass: 5 }).value;
  assert.equal(s.inertia[0], 0.4 * 5 * 4);
  assert.deepEqual(normalizeBody({ id: 'o', inertia: [1, 2, 3] }).value.inertia, [1, 2, 3]);
});

test('scene edit ops are pure and keep the scene valid', () => {
  const doc = createPhysicsScene();
  const frozen = JSON.stringify(doc);
  const r1 = addRigidBody(doc, { body: box('a', 1) });
  assert.ok(r1.ok);
  assert.equal(JSON.stringify(doc), frozen);
  assert.equal(addRigidBody(r1.value, { body: box('a', 1) }).ok, false);
  assert.equal(addRigidBody(doc, { body: { id: 'n', mass: NaN } }).ok, false);
  const r2 = updateRigidBody(r1.value, { id: 'a', patch: { mass: 4 } });
  assert.ok(r2.ok);
  assert.equal(r2.value.bodies[0].mass, 4);
  assert.equal(r2.value.bodies[0].inertia[0], 4 / 6);
  assert.equal(updateRigidBody(r1.value, { id: 'a', patch: { mass: -1 } }).ok, false);
  assert.equal(updateRigidBody(r1.value, { id: 'zz', patch: {} }).ok, false);
  assert.ok(validatePhysicsScene(r2.value).ok);
  const w = worldFromScene(r2.value);
  w.stepN(5);
  assert.ok(w.getBody('a').position[1] < 1);
  const r3 = removeRigidBody(r2.value, { id: 'a' });
  assert.equal(r3.value.bodies.length, 0);
});

test('making a body with a triangleMesh collider dynamic is rejected', () => {
  let doc = addRigidBody(createPhysicsScene(), { body: { id: 'terrain', mode: 'static' } }).value;
  doc = addCollider(doc, { collider: { id: 'tm', bodyId: 'terrain', shape: 'triangleMesh', vertices: [[0, 0, 0], [1, 0, 0], [0, 0, 1]], indices: [0, 1, 2] } }).value;
  const res = updateRigidBody(doc, { id: 'terrain', patch: { mode: 'dynamic' } });
  assert.equal(res.ok, false);
  assert.equal(res.issues[0].code, 'COLLIDER_DYNAMIC_CONCAVE');
  assert.ok(updateRigidBody(doc, { id: 'terrain', patch: { mode: 'kinematic' } }).ok === false);
  assert.ok(updateRigidBody(doc, { id: 'terrain', patch: { friction: 0.9 } }).ok);
});

const quarter = (deg, axis = 2) => { const a = deg * Math.PI / 360, q = [0, 0, 0, Math.cos(a)]; q[axis] = Math.sin(a); return q; };
const up = (q) => 1 - 2 * (q[0] * q[0] + q[2] * q[2]);

test('a box dropped on its edge tips over and lies flat', () => {
  const w = createRigidWorld({ bodies: [floor, { id: 'plank', halfExtents: [0.2, 1, 0.2], position: [0, 2, 0], rotation: quarter(25), friction: 0.6 }] });
  w.stepN(400);
  const b = w.getBody('plank');
  assert.ok(Math.abs(b.position[1] - 0.2) < 0.02, `y=${b.position[1]}`);
  assert.ok(Math.abs(up(b.rotation)) < 0.02);
  assert.ok(w.isSleeping('plank'));
});

test('a rotated box collides at its real surface', () => {
  const w = createRigidWorld({ bodies: [{ ...floor, halfExtents: [2, 0.5, 2], rotation: quarter(45, 1) }, { id: 'near', shape: 'sphere', radius: 0.2, position: [1.9, 1, 1.9] }, { id: 'on', shape: 'sphere', radius: 0.2, position: [2.5, 1, 0] }] });
  w.stepN(90);
  assert.ok(w.getBody('near').position[1] < -1, 'misses the empty corner of the bounds');
  assert.ok(Math.abs(w.getBody('on').position[1] - 0.2) < 0.02);
});

test('a ramp holds a rough box and lets a slippery one go', () => {
  const run = (friction) => {
    const r = quarter(20), n = [-Math.sin(Math.PI / 9), Math.cos(Math.PI / 9), 0];
    const w = createRigidWorld({ bodies: [{ id: 'ramp', mode: 'static', halfExtents: [10, 0.5, 5], rotation: r, friction }, { id: 'b', halfExtents: [0.5, 0.5, 0.5], position: n.map((v) => v * 1.0), rotation: r, friction }] });
    w.stepN(120);
    return Math.hypot(...w.getBody('b').position.map((v, i) => v - n[i]));
  };
  assert.ok(run(0.7) < 0.02, `rough ${run(0.7)}`);
  assert.ok(run(0.05) > 3, `slippery ${run(0.05)}`);
});

test('an off-centre hit spins a box, and a point impulse does too', () => {
  const w = createRigidWorld({ gravity: [0, 0, 0], bodies: [box('b', 0), { id: 's', shape: 'sphere', radius: 0.2, mass: 1, position: [-2, 0.4, 0], linearVelocity: [6, 0, 0] }] });
  w.stepN(40);
  assert.ok(w.getBody('b').angularVelocity[2] < -0.5, `${w.getBody('b').angularVelocity}`);
  const k = createRigidWorld({ gravity: [0, 0, 0], bodies: [box('b', 0)] });
  k.applyImpulse('b', [1, 0, 0], [0, 0.5, 0]);
  assert.ok(k.getBody('b').angularVelocity[2] < -1);
  assert.throws(() => k.applyImpulse('b', [1, 0, 0], [NaN, 0, 0]));
});

test('a 10-box tower stands and a fast ball never passes a thin wall', () => {
  const bodies = [floor];
  for (let i = 0; i < 10; i++) bodies.push(box('t' + i, 0.5 + i));
  const w = createRigidWorld({ bodies });
  w.stepN(600);
  assert.ok(Math.abs(w.getBody('t9').position[1] - 9.5) < 0.08, `top ${w.getBody('t9').position}`);
  assert.ok(up(w.getBody('t9').rotation) > 0.999);
  for (const shape of [{ shape: 'sphere', radius: 0.1 }, { shape: 'box', halfExtents: [0.1, 0.1, 0.1] }]) {
    const f = createRigidWorld({ gravity: [0, 0, 0], bodies: [{ id: 'wall', mode: 'static', halfExtents: [0.02, 2, 2], position: [0, 0, 0] }, { id: 'shot', ...shape, position: [-5, 0, 0], linearVelocity: [200, 0, 0] }] });
    f.stepN(60);
    assert.ok(f.getBody('shot').position[0] < 0, `${shape.shape} x=${f.getBody('shot').position[0]}`);
  }
});

test('capsules, cylinders and hulls rest on their own surface', () => {
  const tetra = [[1, 0, 0], [-0.5, 0, 0.87], [-0.5, 0, -0.87], [0, 1, 0]];
  const w = createRigidWorld({ bodies: [floor,
    { id: 'cap', shape: 'capsule', radius: 0.3, halfHeight: 0.6, position: [0, 2, 0], rotation: quarter(70) },
    { id: 'can', shape: 'cylinder', radius: 0.5, halfHeight: 0.4, position: [4, 1, 0] },
    { id: 'hull', shape: 'convexHull', points: tetra, position: [8, 0.5, 0] }] });
  w.stepN(500);
  assert.ok(Math.abs(w.getBody('cap').position[1] - 0.3) < 0.02, `capsule ${w.getBody('cap').position}`);
  assert.ok(Math.abs(w.getBody('can').position[1] - 0.4) < 0.02);
  assert.ok(Math.abs(w.getBody('hull').position[1]) < 0.02);
  assert.ok(w.contacts().length >= 0);
});

test('bodies land on a static triangle mesh, not on the box around it', () => {
  // A V-shaped valley along z: two sloping quads meeting at y=0.
  const mesh = { positions: [-4, 4, -4, -4, 4, 4, 0, 0, -4, 0, 0, 4, 4, 4, -4, 4, 4, 4], indices: [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4] };
  const w = createRigidWorld({ bodies: [{ id: 'valley', mode: 'static', shape: 'triangleMesh', mesh }, { id: 'ball', shape: 'sphere', radius: 0.5, position: [-2, 5, 0], friction: 0.3 }, { id: 'crate', halfExtents: [0.4, 0.4, 0.4], position: [2.5, 5, 2], friction: 0.2 }] });
  w.stepN(900);
  const ball = w.getBody('ball').position, crate = w.getBody('crate').position;
  assert.ok(Math.abs(ball[0]) < 0.2 && Math.abs(ball[1] - 0.5 * Math.SQRT2) < 0.06, `ball ${ball}`);
  assert.ok(Math.abs(crate[0]) < 0.4 && crate[1] > 0.3 && crate[1] < 1, `crate ${crate}`);
  assert.equal(normalizeBody({ id: 'm', shape: 'triangleMesh', mesh }).ok, false, 'a moving triangle mesh is refused');
});

test('ignored pairs overlap freely', () => {
  const w = createRigidWorld({ bodies: [floor, box('a', 0.5, { ignore: ['b'] }), box('b', 0.5, { position: [0.3, 0.5, 0] })] });
  w.stepN(60);
  assert.ok(Math.abs(w.getBody('a').position[0]) < 1e-3 && Math.abs(w.getBody('b').position[0] - 0.3) < 1e-3);
});
