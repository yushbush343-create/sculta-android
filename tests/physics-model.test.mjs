import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import { modelPhysicsScene, fitShape } from '../app/src/main/assets/js/physics-model.mjs';
import { createGap7PhysicsHost } from '../app/src/main/assets/js/gap7-physics-host.mjs';
import { PHYSICS_MCP_TOOLS } from '../app/src/main/assets/js/physics-panel.mjs';

function editor(...meshes) {
  const scene = new THREE.Scene(), modelRoot = new THREE.Group();
  scene.add(modelRoot); modelRoot.add(...meshes); scene.updateMatrixWorld(true);
  return { modelRoot, selectedObject: null, riggedMeshes: new Map(), edits: [], commitPose(o, change) { this.edits.push(o); change(); } };
}
const mesh = (geometry, name, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geometry); m.name = name; m.position.set(x, y, z); return m; };
const points = (g, m = new THREE.Matrix4()) => { const p = g.getAttribute('position'), v = new THREE.Vector3(); return Array.from({ length: p.count }, (_, i) => v.fromBufferAttribute(p, i).applyMatrix4(m).toArray()); };
const lowest = (o) => new THREE.Box3().setFromObject(o, true).min.y;

test('shape fitting picks the simplest true shape', () => {
  assert.equal(fitShape(points(new THREE.BoxGeometry(1, 2, 3))).shape, 'box');
  assert.equal(fitShape(points(new THREE.SphereGeometry(1, 32, 24))).shape, 'sphere');
  const can = fitShape(points(new THREE.CylinderGeometry(1, 1, 3, 32), new THREE.Matrix4().makeRotationZ(Math.PI / 2)));
  assert.equal(can.shape, 'cylinder');
  assert.ok(Math.abs(can.halfHeight - 1.5) < 1e-6);
  const cone = fitShape(points(new THREE.ConeGeometry(1, 2, 24)));
  assert.equal(cone.shape, 'convexHull');
  assert.ok(Math.abs(cone.position[1] + 0.5) < 0.05, `centre of mass ${cone.position}`);
  assert.equal(fitShape(points(new THREE.PlaneGeometry(2, 2))).shape, 'box', 'flat parts get a thin box');
  assert.throws(() => fitShape([[0, 0, 0]]), /no size/);
});

test('a tilted, scaled, off-origin model falls, lands on the floor and goes home', () => {
  const g = new THREE.BoxGeometry(1, 2, 1).translate(3, 1, 0), m = mesh(g, 'tower', 1, 0, 2);
  m.scale.set(2, 1, 1); m.rotation.y = 0.4;
  const v = editor(m); v.modelRoot.rotation.x = -Math.PI / 2; v.modelRoot.updateMatrixWorld(true);
  const home = m.matrix.clone(), floor = lowest(m), host = createGap7PhysicsHost(() => v);
  host.dropModel({ tilt: 20 });
  assert.ok(lowest(m) > floor + 0.5, 'starts lifted');
  for (let i = 0; i < 3; i++) host.step(240);
  assert.ok(Math.abs(lowest(m) - floor) < 0.02, `rests at ${lowest(m)} on ${floor}`);
  const resume = host.park();
  assert.ok(m.matrix.elements.every((x, i) => Math.abs(x - home.elements[i]) < 1e-9), 'a save sees the real pose');
  host.step(1);
  assert.ok(m.matrix.elements.every((x, i) => Math.abs(x - home.elements[i]) < 1e-9), 'and the loop cannot move it meanwhile');
  resume();
  assert.ok(!m.matrix.equals(home));
  host.endModel(false);
  assert.ok(m.matrix.elements.every((x, i) => Math.abs(x - home.elements[i]) < 1e-9));
  assert.equal(host.hasModel, false);
  assert.throws(() => host.endModel(false), /No model/);
});

test('undo sends the model home, and a part moved by hand stays where it was put', () => {
  const m = mesh(new THREE.BoxGeometry(), 'a'), v = editor(m), host = createGap7PhysicsHost(() => v);
  host.dropModel({}); host.step(10);
  host.undo();
  assert.ok(m.position.length() < 1e-9);
  host.dropModel({}); host.step(10);
  m.position.set(9, 9, 9);
  host.endModel(false);
  assert.deepEqual(m.position.toArray(), [9, 9, 9]);
});

test('loose parts keep apart, touching parts stay calm, and keep makes undoable edits', () => {
  const v = editor(mesh(new THREE.BoxGeometry(), 'a', 0, 0.5), mesh(new THREE.BoxGeometry(), 'b', 0, 1.5), mesh(new THREE.CylinderGeometry(0.1, 0.1, 1, 24), 'peg', 0, 1.5));
  const host = createGap7PhysicsHost(() => v), scene = host.dropModel({ mode: 'parts', lift: 0 });
  assert.deepEqual(scene.bodies.find((b) => b.id === 'b').ignore, ['peg']);
  host.step(240);
  const b = v.modelRoot.children[1];
  assert.ok(Math.abs(b.position.y - 1.5) < 0.02 && Math.hypot(b.position.x, b.position.z) < 0.02, `${b.position.toArray()}`);
  const at = b.position.clone();
  assert.equal(host.endModel(true).undoSteps, 3);
  assert.equal(v.edits.length, 3);
  assert.ok(b.position.distanceTo(at) < 1e-9);
});

test('a selected part lands inside a hollow part', () => {
  const bowl = mesh(new THREE.LatheGeometry([[0.01, 0], [1.5, 0.3], [2, 1.5]].map((p) => new THREE.Vector2(...p)), 32), 'bowl');
  const ball = mesh(new THREE.SphereGeometry(0.4, 24, 16), 'ball', 0.6, 1.2), v = editor(bowl, ball), host = createGap7PhysicsHost(() => v);
  bowl.geometry.scale(1, 1, -1); // face the lathe's surface up
  v.selectedObject = ball;
  const scene = host.dropModel({ mode: 'selected' });
  assert.equal(scene.bodies.find((x) => x.id === 'bowl').shape, 'triangleMesh');
  for (let i = 0; i < 3; i++) host.step(240);
  assert.ok(ball.position.y > 0.3 && ball.position.y < 0.7 && Math.hypot(ball.position.x, ball.position.z) < 1, `${ball.position.toArray()}`);
  assert.equal(bowl.position.length(), 0);
});

test('baking gives every part its own motion from the rest pose', () => {
  const m = mesh(new THREE.BoxGeometry().translate(2, 0, 0), 'a'), v = editor(m);
  const clips = [], host = createGap7PhysicsHost(() => v, null, null, { addBakedClip: (tracks) => clips.push(tracks) });
  host.dropModel({ tilt: 30 });
  const lifted = m.position.clone();
  const res = host.bake({ targetId: 'all', fps: 30, durationSec: 1 });
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  assert.equal(clips[0][0].objectId, m.uuid);
  assert.ok(new THREE.Vector3(...clips[0][0].keyframes[0].transform.position).distanceTo(lifted) < 1e-6);
  assert.ok(m.position.length() < 1e-9);
});

test('bad requests are refused and leave the model alone', () => {
  const m = mesh(new THREE.BoxGeometry(), 'a'), v = editor(m), host = createGap7PhysicsHost(() => v), tool = (n) => PHYSICS_MCP_TOOLS.find((t) => t.name === n);
  for (const args of [{ mode: 'x' }, { mode: 'selected' }, { lift: NaN }, { tilt: 200 }, { bounce: 2 }]) assert.throws(() => modelPhysicsScene(v, args));
  assert.equal(tool('sculta_phys_drop_model').handler(host, { mode: 'selected' }).ok, false);
  assert.equal(tool('sculta_phys_drop_model').handler({}, {}).ok, false);
  assert.equal(tool('sculta_phys_drop_model').handler(host, { lift: 1 }).ok, true);
  assert.equal(tool('sculta_phys_end_model').handler(host, { keep: false }).ok, true);
  assert.ok(m.position.length() < 1e-9);
  v.riggedMeshes.set(m, {});
  assert.throws(() => host.dropModel({}), /rig/);
});
