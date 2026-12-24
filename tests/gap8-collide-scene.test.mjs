import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createColliders, sceneCollider } from '../app/src/main/assets/js/vfx-collide.mjs';

const three = new URL('../app/src/main/assets/vendor/three/build/three.module.js', import.meta.url);
const THREE = existsSync(three) ? await import(three) : null;
const opts = { skip: THREE ? false : 'three.js is not built' };
const box = def => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; def.points.forEach((x, i) => { lo[i % 3] = Math.min(lo[i % 3], x); hi[i % 3] = Math.max(hi[i % 3], x); }); return [lo, hi]; };
const close = (a, b, e = 1e-5) => a.flat().forEach((x, i) => assert.ok(Math.abs(x - b.flat()[i]) <= e, `${a} / ${b}`));
// Signed volume: positive when every triangle faces outwards.
const volume = ({ points: p }) => { let v = 0; for (let i = 0; i < p.length; i += 9) v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]); return v / 6; };

test('nested transforms, hidden parts, skip, mirroring and instances', opts, () => {
  const root = new THREE.Group(), child = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2)), hidden = child.clone(), helper = child.clone();
  root.position.set(5, 0, 0); child.position.set(0, 1, 0); child.scale.set(-1, 1, 1);
  hidden.position.set(50, 0, 0); hidden.visible = false; helper.position.set(-50, 0, 0); helper.name = 'helper';
  root.add(child, hidden, helper, new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(99, 0, 0), new THREE.Vector3()])));
  const def = sceneCollider(root, { skip: o => o.name === 'helper' });
  assert.equal(def.points.length / 9, 12);
  close(box(def), [[4, 0, -1], [6, 2, 1]]);
  assert.ok(Math.abs(volume(def) - 8) < 1e-6);
  createColliders([def]);
  const many = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), undefined, 2);
  many.setMatrixAt(0, new THREE.Matrix4()); many.setMatrixAt(1, new THREE.Matrix4().makeTranslation(3, 0, 0));
  close(box(sceneCollider(many)), [[-.5, -.5, -.5], [3.5, .5, .5]]);
  assert.equal(sceneCollider(new THREE.Group()), null);
});
test('a skinned mesh collides in its current pose', opts, () => {
  const g = new THREE.BoxGeometry(1, 1, 1), n = g.attributes.position.count, w = new Float32Array(n * 4).map((_, i) => (i % 4 ? 0 : 1));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
  const mesh = new THREE.SkinnedMesh(g), bone = new THREE.Bone();
  mesh.add(bone); mesh.bind(new THREE.Skeleton([bone]));
  bone.position.set(0, 4, 0);
  close(box(sceneCollider(mesh)), [[-.5, 3.5, -.5], [.5, 4.5, .5]]);
});
test('a dense sculpt is reduced to the triangle limit and keeps its shape', opts, () => {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 400, 300)), started = performance.now(), def = sceneCollider(mesh, { maxTriangles: 5000 });
  assert.ok(performance.now() - started < 20000);
  const count = def.points.length / 9;
  assert.ok(count <= 5000 && count > 1500, `${count}`);
  assert.ok(Math.abs(volume(def) - 4 / 3 * Math.PI) < .15);
  for (let i = 0; i < def.points.length; i += 3) assert.ok(Math.abs(Math.hypot(...def.points.slice(i, i + 3)) - 1) < .05);
  assert.throws(() => sceneCollider(mesh, { maxTriangles: 1e6 }), RangeError);
});
