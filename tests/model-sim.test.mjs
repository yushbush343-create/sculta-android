import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import { buildField, isClosed, sampleField } from '../app/src/main/assets/js/sim-field.mjs';
import { createModelSim } from '../app/src/main/assets/js/model-sim.mjs';
import { createGap7PhysicsHost } from '../app/src/main/assets/js/gap7-physics-host.mjs';
import { breakModel } from '../app/src/main/assets/js/model-break.mjs';

function view(...meshes) {
  const root = new THREE.Group(), scene = new THREE.Scene(), v = { modelRoot: root, scene, selectedObject: meshes[0], modifierStacks: new Map(), log: [] };
  for (const m of meshes) root.add(m);
  scene.add(root);
  v.commitGeometry = (mesh, p) => { v.log.push('geometry'); mesh.geometry.setAttribute('position', new THREE.BufferAttribute(p, 3)); };
  v.insertLibraryMesh = (mesh) => { v.log.push('insert'); root.add(mesh); };
  v.swapMeshes = (out, add) => { v.log.push('swap'); for (const m of out) m.removeFromParent(); root.add(...add); };
  return v;
}
const mesh = (geometry, at = [0, 0, 0], name = 'part') => { const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x808080 })); m.position.set(...at); m.name = name; return m; };
const box = (o) => new THREE.Box3().setFromObject(o, true);
const triangles = (g) => ({ positions: g.getAttribute('position').array, indices: g.index.array });
const volume = (m) => { const { positions: p, indices: x } = triangles(m.geometry); let s = 0; for (let i = 0; i < x.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(p, 3 * x[i + k])); s += a.dot(b.cross(c)) / 6; } return s; };
const cup = () => new THREE.LatheGeometry([[0, 0], [0.5, 0], [0.5, 0.8], [0.4, 0.8], [0.4, 0.12], [0, 0.12]].map((p) => new THREE.Vector2(...p)), 32);

test('the distance grid knows inside, outside, hollows and open sheets', () => {
  const out = new Float64Array(4), at = (f, ...p) => sampleField(f, ...p, out)[0];
  const f = buildField([triangles(new THREE.BoxGeometry(1, 1, 1)), triangles(new THREE.BoxGeometry(1, 1, 1).translate(0.6, 0, 0))]);
  assert.ok(Math.abs(at(f, 0, 0.45, 0) + 0.05) < 0.01, String(at(f, 0, 0.45, 0)));
  assert.ok(out[2] > 0.95); assert.ok(at(f, 0.5, 0, 0) < -0.05); assert.ok(at(f, -0.52, 0, 0) > 0.01);
  assert.ok(at(f, 9, 9, 9) > 1);
  const c = buildField([triangles(cup())]);
  assert.ok(isClosed(...Object.values(triangles(cup())))); assert.ok(at(c, 0, 0.5, 0) > 0.1); assert.ok(at(c, 0.45, 0.5, 0) < 0);
  const sheet = triangles(new THREE.PlaneGeometry(1, 1));
  assert.equal(isClosed(sheet.positions, sheet.indices), false); assert.ok(at(buildField([sheet]), 0, 0.01, 0) < 0);
});

test('jelly squashes on landing, keeps its size, and Keep bends the real part', () => {
  const m = mesh(new THREE.SphereGeometry(20, 24, 16), [5, 60, 0]), v = view(m), sim = createModelSim(() => v), before = m.geometry.getAttribute('position').array.slice();
  sim.start('soft', { softness: 0.7 });
  assert.equal(m.layers.mask, 0);
  const preview = v.scene.children.at(-1); let low = 40, floor = 1e9;
  for (let i = 0; i < 90; i++) { sim.step(1 / 60); const b = box(preview); low = Math.min(low, b.max.y - b.min.y); floor = Math.min(floor, b.min.y); }
  assert.ok(low < 38 && low > 12, `squash ${low}`); assert.ok(floor > 40 - 1.5, `floor ${floor}`);
  sim.step(3); const rest = box(preview).getSize(new THREE.Vector3());
  assert.ok(rest.x < 52 && rest.y > 24, JSON.stringify(rest));
  assert.deepEqual(m.geometry.getAttribute('position').array, before);
  assert.deepEqual(sim.end(true), { kept: true, undoSteps: 1 });
  assert.equal(m.layers.mask, 1); assert.equal(sim.active, false); assert.equal(v.scene.children.length, 1);
  assert.ok(Math.abs(box(m).getSize(new THREE.Vector3()).y - rest.y) < 0.1);
});

test('one jelly part lands on the still parts', () => {
  const a = mesh(new THREE.BoxGeometry(1, 1, 1), [0, 2, 0]), b = mesh(new THREE.BoxGeometry(3, 1, 3), [0, 0, 0], 'table'), v = view(a, b), sim = createModelSim(() => v);
  sim.start('soft', { what: 'selected' }); sim.step(4);
  const y = box(v.scene.children.at(-1)).min.y; assert.ok(y > 0.42 && y < 0.6, String(y));
  assert.equal(b.layers.mask, 1); sim.end(false); assert.equal(a.layers.mask, 1); assert.deepEqual(v.log, []);
});

test('cloth drapes over the model without sinking in or falling through the floor', () => {
  const m = mesh(new THREE.SphereGeometry(1, 32, 24)), v = view(m), sim = createModelSim(() => v);
  for (const fabric of ['silk', 'leather']) {
    sim.start('cloth', { fabric }); sim.step(3);
    const cloth = v.scene.children.at(-1), p = cloth.geometry.getAttribute('position'), q = new THREE.Vector3(); let inside = 0;
    for (let i = 0; i < p.count; i++) if (q.fromBufferAttribute(p, i).length() < 0.985) inside++;
    const b = box(cloth); assert.equal(inside, 0, fabric); assert.ok(b.min.y > -1.001 && b.min.y < 0.2, `${fabric} ${b.min.y}`); assert.ok(b.max.y < 1.1 && b.max.y > 0.99, String(b.max.y));
    assert.equal(sim.end(true).undoSteps, 1);
    v.modelRoot.children.at(-1).removeFromParent();
  }
  assert.deepEqual(v.log, ['insert', 'insert']);
});

test('liquid poured in a cup stays in the cup', () => {
  const m = mesh(cup()), v = view(m), sim = createModelSim(() => v);
  sim.start('liquid', { amount: 'small' }); sim.step(4);
  const wet = box(v.scene.children.at(-1));
  assert.ok(wet.min.y > 0.08 && wet.max.y < 0.8 && wet.max.x < 0.46, JSON.stringify(wet));
  assert.equal(sim.end(true).undoSteps, 1); assert.equal(v.modelRoot.children.at(-1).name, 'Water');
});

test('breaking keeps the volume, works on hollow parts, and is one swap', async () => {
  for (const geometry of [new THREE.BoxGeometry(2, 1, 1), cup(), new THREE.TorusKnotGeometry(1, 0.3, 64, 12)]) {
    const m = mesh(geometry, [3, 1, 0]), v = view(m), whole = volume(m), size = box(m);
    const { pieces } = await breakModel(v, { pieces: 12, seed: 3 });
    const made = v.modelRoot.children; assert.equal(made.length, pieces); assert.ok(pieces >= 12, String(pieces));
    assert.ok(Math.abs(made.reduce((s, x) => s + volume(x), 0) / whole - 1) < 1e-3);
    assert.ok(made.every((x) => isClosed(...Object.values(triangles(x.geometry)))));
    const b = new THREE.Box3(); for (const x of made) b.union(box(x)); assert.ok(b.min.distanceTo(size.min) < 1e-3 && b.max.distanceTo(size.max) < 1e-3);
    assert.deepEqual(v.log, ['swap']);
  }
  await assert.rejects(breakModel(view(mesh(new THREE.PlaneGeometry(1, 1))), {}), /closed solid/);
  await assert.rejects(breakModel(view(mesh(new THREE.BoxGeometry(1, 1, 1))), { pieces: 400 }), /pieces/);
});

test('a changed scene ends the simulation and bad settings are refused', () => {
  const v = view(mesh(new THREE.BoxGeometry(1, 1, 1))), sim = createModelSim(() => v);
  assert.throws(() => sim.start('gas'), /kind/); assert.throws(() => sim.start('soft', { softness: 4 }), /softness/); assert.throws(() => sim.step(1), /No simulation/);
  sim.start('soft'); v.modelRoot = new THREE.Group();
  assert.throws(() => sim.step(1), /changed/); assert.equal(sim.active, false); assert.equal(v.scene.children.length, 1);
});

test('break and drop throws the pieces apart, and Put back joins them', async () => {
  const v = view(mesh(new THREE.BoxGeometry(4, 1, 4))), host = createGap7PhysicsHost(() => v), wide = () => { const b = new THREE.Box3(); for (const m of v.modelRoot.children) b.union(box(m)); return b.max.x - b.min.x; };
  const { pieces } = await host.breakModel({ pieces: 10, seed: 2, drop: true });
  assert.equal(v.modelRoot.children.length, pieces); assert.ok(wide() < 4.01);
  host.step(150); assert.ok(wide() > 5 && wide() < 25, String(wide()));
  host.startSim('cloth'); assert.equal(host.hasModel, false); assert.ok(wide() < 4.01); assert.equal(host.sim.active, true);
  host.dropModel({}); assert.equal(host.sim.active, false);
});

test('every capture rate keeps the solver time, and the film weighs what is new in each picture', async () => {
  const openStore = async () => { throw Error('none'); }, film = (fps, seconds = 2) => {
    const v = view(mesh(new THREE.SphereGeometry(1, 16, 12))), sim = createModelSim(() => v, { openStore }); let made = null, tracks = null;
    Object.assign(v, { animationObjectId: (o) => o.uuid, stopAnimation() {}, seekAnimation() {}, swapMeshes(out, add, t) { made = add; tracks = t; } });
    sim.start('cloth', { fps }); for (let left = seconds; left > 0; left -= 2) sim.step(Math.min(2, left)); const at = sim.pause(), kept = sim.end(true, { animate: true });
    return { at, kept, made, starts: tracks.map((t) => t.keyframes.find((k) => k.transform.scale[0] === 1).time) };
  };
  const last = [];
  for (const fps of [12, 24, 30, 60]) {
    const { at, kept, made, starts } = film(fps);
    assert.equal(at.seconds, 2); assert.equal(kept.fps, fps); assert.equal(made.length, 2 * fps + 1);
    starts.forEach((t, i) => assert.ok(Math.abs(t - i / fps) <= 1 / 60 + 1e-9, `${fps} fps, picture ${i} at ${t}`));
    assert.ok(Math.abs(starts.at(-1) - 2) < 1e-9, 'no drift'); assert.equal(new Set(made.map((m) => m.geometry.index)).size, 1); assert.equal(new Set(made.map((m) => m.geometry.getAttribute('uv'))).size, 1);
    made.at(-1).scale.setScalar(1); last.push(box(made.at(-1)));
  }
  for (const p of last.slice(1)) assert.ok(p.min.distanceTo(last[0].min) + p.max.distanceTo(last[0].max) < 1e-5); // the rate changes what is kept, never the motion
  const long = film(60, 4).kept; assert.ok(long.frames * 2048 > 300000 && long.fps === 60, JSON.stringify(long));
  assert.throws(() => createModelSim(() => view(mesh(new THREE.BoxGeometry())), { openStore }).start('soft', { fps: 25 }), /fps/);
});
test('a model above 300,000 triangles falls like its light copy', () => {
  const shape = (w, h) => { const m = mesh(new THREE.SphereGeometry(1, w, h), [0, 1, 0]), v = view(m), sim = createModelSim(() => v, { openStore: async () => { throw Error('none'); } }); sim.start('soft', { softness: 0.7 }); sim.step(1); const b = box(v.scene.children.at(-1)); sim.end(true); return { b, count: m.geometry.index.count / 3 }; };
  const heavy = shape(560, 280), light = shape(64, 32);
  assert.ok(heavy.count > 300000, String(heavy.count)); assert.ok(heavy.b.min.distanceTo(light.b.min) < 0.04 && heavy.b.max.distanceTo(light.b.max) < 0.04, JSON.stringify([heavy, light]));
});
