import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import { createSimulation, FIXED_STEP } from '../app/src/main/assets/js/vfx-sim.mjs';
import { createSurfaceReader } from '../app/src/main/assets/js/vfx-sim-surface.mjs';

const near = (a, b, e = 1e-4) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);
const row = (p, i, k = 'position') => [...p[k].subarray(i * 3, i * 3 + 3)];
// Unit triangle at height y, facing +Y.
const flat = y => [0, y, 0, 0, y, 1, 1, y, 0];
const make = (shape = {}, extra = {}) => createSimulation({ duration: 100, emitters: [{ id: 'a', max: 4000, spawn: { rate: 600 },
  shape: { type: 'surface', angle: 0, points: flat(0), ...shape }, init: { lifetime: [50, 50], speed: [0, 0] }, ...extra }] });
const run = (s, n) => { for (let i = 0; i < n; i++) s.step(FIXED_STEP); return s; };
const dump = s => { const { pool: p } = s.emitters[0]; return [p.count, ...p.position.subarray(0, p.count * 3), ...p.velocity.subarray(0, p.count * 3)]; };

test('particles are born on the surface of the moment and stay where they were born', () => {
  const s = make(), { pool } = s.emitters[0];
  for (let k = 0; k < 5; k++) { s.emitters[0].setSurface(flat(k)); run(s, 1); }
  assert.equal(pool.count, 50);
  for (let i = 0; i < 50; i++) near(row(pool, i)[1], Math.floor(i / 10));
});
test('replacing the surface with the same triangles changes nothing', () => {
  const a = make(), b = make();
  for (let k = 0; k < 40; k++) { b.emitters[0].setSurface(new Float32Array(flat(0))); run(a, 1); run(b, 1); }
  assert.deepEqual(dump(b), dump(a));
});
test('launch direction follows the moving normals, the caller may reuse its array', () => {
  const s = make({}, { init: { lifetime: [50, 50], speed: [1, 1] } }), points = Float32Array.from([2, 0, 0, 2, 1, 0, 2, 0, 1]);
  s.emitters[0].setSurface(points); points.fill(NaN);
  run(s, 1);
  assert.deepEqual(row(s.emitters[0].pool, 0, 'velocity'), [1, 0, 0]);
});
test('world triangles land where they are, whatever the emitter and effect placement', () => {
  const s = make({}, { space: 'local', transform: { position: [3, 1, -2], rotation: [.4, 1.1, -.3] } });
  s.setTransform([5, 0, 1], [0, .7, .2]);
  s.emitters[0].setSurface(flat(7), { world: true });
  run(s, 1);
  for (let i = 0; i < 10; i++) { const [x, y, z] = row(s.emitters[0].pool, i); near(y, 7); assert.ok(x > -1e-4 && z > -1e-4 && x + z < 1.0002); }
});
test('seek and reset replay with the current surface; null brings back the authored one', () => {
  const s = run(make(), 30);
  s.emitters[0].setSurface(flat(2)); run(s, 30);
  const fresh = make(); fresh.emitters[0].setSurface(flat(2)); run(fresh, 40);
  s.seek(40 / 60);
  assert.deepEqual(dump(s), dump(fresh));
  s.reset(); s.emitters[0].setSurface(null); run(s, 20);
  assert.deepEqual(dump(s), dump(run(make(), 20)));
});
test('a surface may appear, collapse or vanish; bad ones are refused whole', () => {
  const s = make({ type: 'mesh', points: [] }), [e] = s.emitters;
  e.setSurface(flat(3)); run(s, 1); near(row(e.pool, 0)[1], 3);
  for (const empty of [[], Array(9).fill(1)]) { e.setSurface(empty); run(s, 1); }
  assert.deepEqual(row(e.pool, 10), [0, 0, 0]);
  e.setSurface(flat(4));
  for (const bad of [[1, 2], [...flat(0).slice(1), NaN], new Float32Array(30006), 'x'.repeat(9), {}]) assert.throws(() => e.setSurface(bad), /surface/i);
  run(s, 1); near(row(e.pool, 30)[1], 4);
  assert.throws(() => make({ type: 'box' }).emitters[0].setSurface(flat(0)), /surface/);
});

// A strip of 2 * n triangles along +X, its far end bound to a second bone.
function arm(n = 8) {
  const g = new THREE.PlaneGeometry(2, .5, n, 1).translate(1, 0, 0), count = g.attributes.position.count, index = [], weight = [];
  for (let i = 0; i < count; i++) { index.push(g.attributes.position.getX(i) > 1.001 ? 1 : 0, 0, 0, 0); weight.push(1, 0, 0, 0); }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(index, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  const a = new THREE.Bone(), b = new THREE.Bone(), mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
  b.position.x = 1; a.add(b); mesh.add(a); mesh.bind(new THREE.Skeleton([a, b]));
  return { mesh, elbow: b };
}
test('particles follow a skinned mesh as its bone turns', () => {
  const { mesh, elbow } = arm(), read = createSurfaceReader(mesh);
  mesh.position.set(0, 10, 0);
  const s = make({ type: 'mesh', points: [] }), [e] = s.emitters;
  const tip = () => { mesh.updateMatrixWorld(true); e.setSurface(read(), { world: true }); const at = e.pool.count; run(s, 20);
    let far = [0, 0, 0]; for (let i = at; i < e.pool.count; i++) { const p = row(e.pool, i); if (Math.hypot(p[0], p[1] - 10) > Math.hypot(far[0], far[1] - 10) || i === at) far = p; } return far; };
  const straight = tip(); assert.ok(straight[0] > 1.7); near(straight[1], 10, .26);
  elbow.rotation.z = Math.PI / 2;
  const bent = tip(); assert.ok(bent[1] > 10.6, `${bent}`); assert.ok(bent[0] < 1.3, `${bent}`);
});
test('the reader handles plain, unindexed and morphing meshes and thins large ones evenly', () => {
  const plain = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2).toNonIndexed()); plain.position.x = 5; plain.updateMatrixWorld();
  const box = createSurfaceReader(plain)();
  assert.equal(box.length, 12 * 9); assert.ok(box.filter((_, i) => i % 3 === 0).every(x => Math.abs(x - 5) === 1));
  const big = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96)), read = createSurfaceReader(big, { triangles: 500 }), pts = read();
  assert.equal(pts.length, 4500); assert.equal(read(), pts);
  let mean = 0; for (let i = 1; i < pts.length; i += 3) mean += pts[i] / 1500; near(mean, 0, .05);
  const g = new THREE.PlaneGeometry(1, 1); g.morphAttributes.position = [new THREE.Float32BufferAttribute([0, 0, 9, 0, 0, 9, 0, 0, 9, 0, 0, 9], 3)]; g.morphTargetsRelative = true;
  const morph = new THREE.Mesh(g); morph.updateMorphTargets(); morph.morphTargetInfluences[0] = 1; near(createSurfaceReader(morph)()[2], 9);
  assert.throws(() => createSurfaceReader(new THREE.Group()), /mesh/); assert.throws(() => createSurfaceReader(plain, { triangles: 1e6 }), RangeError);
});
test('cost of a moving skinned surface: desktop Node, not a device', t => {
  const { mesh } = arm(1500), read = createSurfaceReader(mesh), s = make({ type: 'mesh', points: [] }), ms = [];
  mesh.updateMatrixWorld(true);
  for (let i = 0; i < 40; i++) { const a = performance.now(); s.emitters[0].setSurface(read(), { world: true }); ms.push(performance.now() - a); }
  t.diagnostic(`desktop Node, 2000 skinned triangles: median ${ms.sort((a, b) => a - b)[20].toFixed(2)} ms per update`);
});
