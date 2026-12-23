import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhysicsScene } from '../app/src/main/assets/js/physics-contract.mjs';
import { addRigidBody } from '../app/src/main/assets/js/physics-world.mjs';
import {
  addCollider, updateCollider, removeCollider, setColliderFilter, validateCollider, validateColliders,
  canCollide, colliderBounds, reportContacts, ccdSweepCheck
} from '../app/src/main/assets/js/physics-colliders.mjs';

const tri = { shape: 'triangleMesh', vertices: [[0, 0, 0], [1, 0, 0], [0, 0, 1]], indices: [0, 1, 2] };
const hull = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];

function scene() {
  let d = createPhysicsScene();
  d = addRigidBody(d, { body: { id: 'ground', mode: 'static' } }).value;
  d = addRigidBody(d, { body: { id: 'crate', mode: 'dynamic' } }).value;
  d = addRigidBody(d, { body: { id: 'door', mode: 'kinematic' } }).value;
  return d;
}

test('every supported shape validates', () => {
  const shapes = [
    { id: 'b', shape: 'box', halfExtents: [1, 1, 1] }, { id: 's', shape: 'sphere', radius: 1 },
    { id: 'c', shape: 'capsule', radius: 0.3, height: 1 }, { id: 'y', shape: 'cylinder', radius: 0.3, height: 1 },
    { id: 'h', shape: 'convexHull', points: hull },
    { id: 'p', shape: 'compound', children: [{ shape: 'box', halfExtents: [1, 1, 1] }, { shape: 'sphere', radius: 1, offset: [0, 2, 0] }] },
    { id: 't', shape: 'triangleMesh', ...tri }
  ];
  for (const s of shapes) assert.ok(validateCollider(s, 'static').ok, s.shape);
});

test('dynamic and kinematic concave triangle meshes are explicitly rejected; static allowed', () => {
  const d = scene();
  for (const body of ['crate', 'door']) {
    const r = addCollider(d, { collider: { id: 'tm', bodyId: body, ...tri } });
    assert.equal(r.ok, false);
    assert.equal(r.issues[0].code, 'COLLIDER_DYNAMIC_CONCAVE');
    assert.equal(r.issues[0].severity, 'error');
  }
  assert.ok(addCollider(d, { collider: { id: 'tm', bodyId: 'ground', ...tri } }).ok);
  const nested = addCollider(d, { collider: { id: 'cp', bodyId: 'crate', shape: 'compound', children: [{ ...tri }] } });
  assert.equal(nested.ok, false);
  assert.equal(nested.issues[0].code, 'COLLIDER_DYNAMIC_CONCAVE');
  assert.ok(addCollider(d, { collider: { id: 'hull', bodyId: 'crate', shape: 'convexHull', points: hull } }).ok);
  const bad = validateColliders({ bodies: [{ id: 'x', mode: 'dynamic' }], colliders: [{ id: 'tm', bodyId: 'x', ...tri }] });
  assert.equal(bad.ok, false);
});

test('invalid shapes, NaN and Infinity are rejected', () => {
  const cases = [
    { id: 'a', shape: 'box', halfExtents: [NaN, 1, 1] }, { id: 'a', shape: 'box', halfExtents: [1, Infinity, 1] }, { id: 'a', shape: 'box', halfExtents: [0, 1, 1] },
    { id: 'a', shape: 'sphere', radius: -1 }, { id: 'a', shape: 'capsule', radius: 1 }, { id: 'a', shape: 'blob' },
    { id: 'a', shape: 'convexHull', points: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]] },
    { id: 'a', shape: 'convexHull', points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] },
    { id: 'a', shape: 'convexHull', points: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, NaN]] },
    { id: 'a', shape: 'triangleMesh', vertices: tri.vertices, indices: [0, 1, 5] }, { id: 'a', shape: 'triangleMesh', vertices: tri.vertices, indices: [0, 1] },
    { id: 'a', shape: 'compound', children: [] }, { id: 'a', shape: 'sphere', radius: 1, offset: [NaN, 0, 0] },
    { id: 'a', shape: 'sphere', radius: 1, rotation: [0, 0, 0, 0] }, { id: 'a', shape: 'sphere', radius: 1, layer: -1 },
    { id: 'a', shape: 'sphere', radius: 1, mask: 1.5 }, { id: 'a', shape: 'sphere', radius: 1, sensor: 'yes' }, { id: 'a', shape: 'sphere', radius: 1, restitution: 3 },
    { id: '', shape: 'sphere', radius: 1 }, null, 5
  ];
  for (const c of cases) assert.equal(validateCollider(c, 'static').ok, false, JSON.stringify(c));
});

test('ops are pure, reject duplicates / missing ids, and update/remove work', () => {
  const d = scene();
  const snap = JSON.stringify(d);
  const r = addCollider(d, { collider: { id: 'c1', bodyId: 'crate', shape: 'box', halfExtents: [1, 1, 1] } });
  assert.ok(r.ok);
  assert.equal(JSON.stringify(d), snap);
  assert.equal(r.value.colliders[0].layer, 1);
  assert.equal(addCollider(r.value, { collider: { id: 'c1', bodyId: 'crate', shape: 'sphere', radius: 1 } }).ok, false);
  assert.equal(addCollider(d, { collider: { id: 'c2', bodyId: 'nope', shape: 'sphere', radius: 1 } }).ok, false);
  const u = updateCollider(r.value, { id: 'c1', patch: { shape: 'sphere', radius: 2, halfExtents: undefined } });
  assert.ok(u.ok);
  assert.equal(updateCollider(r.value, { id: 'c1', patch: { halfExtents: [-1, 1, 1] } }).ok, false);
  assert.equal(updateCollider(r.value, { id: 'c1', patch: { id: 'other' } }).ok, false);
  assert.equal(updateCollider(r.value, { id: 'ghost', patch: {} }).ok, false);
  assert.equal(updateCollider(r.value, { id: 'c1', patch: { shape: 'triangleMesh', ...tri } }).ok, false, 'cannot morph a dynamic collider into concave');
  const f = setColliderFilter(r.value, { id: 'c1', layer: 4, mask: 6, sensor: true, ccd: true });
  assert.deepEqual([f.value.colliders[0].layer, f.value.colliders[0].mask, f.value.colliders[0].sensor, f.value.colliders[0].ccd], [4, 6, true, true]);
  assert.equal(setColliderFilter(r.value, { id: 'c1', layer: NaN }).ok, false);
  assert.equal(removeCollider(r.value, { id: 'c1' }).value.colliders.length, 0);
  assert.equal(removeCollider(r.value, { id: 'zz' }).ok, false);
});

test('layers and masks are symmetric', () => {
  assert.ok(canCollide({ layer: 1, mask: 2 }, { layer: 2, mask: 1 }));
  assert.equal(canCollide({ layer: 1, mask: 2 }, { layer: 2, mask: 4 }), false);
  assert.ok(canCollide({}, {}));
});

test('bounds respect body pose, offset and compound children', () => {
  const b = colliderBounds({ shape: 'box', halfExtents: [1, 2, 3], offset: [1, 0, 0] }, { position: [10, 0, 0] });
  assert.deepEqual([b.min, b.max], [[10, -2, -3], [12, 2, 3]]);
  const s = Math.SQRT1_2;
  const r = colliderBounds({ shape: 'box', halfExtents: [1, 1, 1] }, { rotation: [0, s, 0, s] });
  assert.ok(Math.abs(r.max[0] - 1) < 1e-9 && Math.abs(r.max[2] - 1) < 1e-9);
  const c = colliderBounds({ shape: 'compound', children: [{ shape: 'sphere', radius: 1, offset: [0, 5, 0] }] }, {});
  assert.deepEqual(c.max, [1, 6, 1]);
});

test('contact reporting: pairs, filters, sensors/triggers, same-body skip, enter/stay/exit', () => {
  const cs = [
    { id: 'a', bodyId: 'A', shape: 'sphere', radius: 1 },
    { id: 'b', bodyId: 'B', shape: 'box', halfExtents: [1, 1, 1] },
    { id: 'trig', bodyId: 'T', shape: 'box', halfExtents: [5, 5, 5], sensor: true },
    { id: 'a2', bodyId: 'A', shape: 'sphere', radius: 1 },
    { id: 'far', bodyId: 'F', shape: 'sphere', radius: 1, layer: 1 }
  ];
  const poses = { A: { position: [0, 0, 0] }, B: { position: [1.5, 0, 0] }, T: { position: [0, 0, 0] }, F: { position: [50, 0, 0] } };
  const r1 = reportContacts(cs, poses);
  const kinds = Object.fromEntries(r1.pairs.map((p) => [`${p.a}|${p.b}`, p.kind]));
  assert.equal(kinds['a|b'], 'contact');
  assert.equal(kinds['a|trig'], 'trigger');
  assert.equal(kinds['a|a2'], undefined, 'same body never self-contacts');
  assert.equal(Object.keys(kinds).some((k) => k.includes('far')), false);
  assert.ok(r1.events.every((e) => e.event === 'enter'));
  const r2 = reportContacts(cs, poses, r1.pairs);
  assert.ok(r2.events.every((e) => e.event === 'stay'));
  const r3 = reportContacts(cs, { ...poses, B: { position: [40, 0, 0] } }, r2.pairs);
  assert.ok(r3.events.some((e) => e.a === 'a' && e.b === 'b' && e.event === 'exit'));
  const masked = reportContacts(cs.map((c) => (c.id === 'b' ? { ...c, layer: 2, mask: 0 } : c)), poses);
  assert.equal(masked.pairs.some((p) => p.b === 'b' || p.a === 'b'), false);
  // sphere vs corner: bounds overlap but sphere does not touch box
  const corner = reportContacts([{ id: 's', bodyId: 'S', shape: 'sphere', radius: 1 }, { id: 'x', bodyId: 'X', shape: 'box', halfExtents: [1, 1, 1] }], { S: { position: [2.5, 2.5, 0] }, X: { position: [0, 0, 0] } });
  assert.equal(corner.pairs.length, 0);
});

test('CCD sweep detects tunneling through a thin wall and respects layers/sensors', () => {
  const wall = { id: 'wall', bodyId: 'W', shape: 'box', halfExtents: [0.05, 5, 5] };
  const poses = { W: { position: [0, 0, 0] } };
  const fast = ccdSweepCheck({ from: [-10, 0, 0], to: [10, 0, 0], radius: 0.1 }, [wall], poses);
  assert.ok(fast.ok && fast.value.hit && fast.value.tunneling);
  assert.ok(Math.abs(fast.value.point[0] - -0.15) < 1e-9);
  assert.ok(fast.value.t > 0.49 && fast.value.t < 0.5);
  const short = ccdSweepCheck({ from: [-1, 0, 0], to: [0, 0, 0], radius: 0.1 }, [wall], poses);
  assert.ok(short.value.hit && !short.value.tunneling);
  assert.equal(ccdSweepCheck({ from: [-10, 20, 0], to: [10, 20, 0], radius: 0.1 }, [wall], poses).value.hit, false);
  assert.equal(ccdSweepCheck({ from: [-10, 0, 0], to: [10, 0, 0] }, [{ ...wall, sensor: true }], poses).value.hit, false);
  assert.equal(ccdSweepCheck({ from: [-10, 0, 0], to: [10, 0, 0], layer: 2, mask: 2 }, [{ ...wall, layer: 4 }], poses).value.hit, false);
  assert.equal(ccdSweepCheck({ from: [NaN, 0, 0], to: [1, 0, 0] }, [wall], poses).ok, false);
  assert.equal(ccdSweepCheck({ from: [0, 0, 0], to: [1, 0, 0], radius: -1 }, [wall], poses).ok, false);
});
