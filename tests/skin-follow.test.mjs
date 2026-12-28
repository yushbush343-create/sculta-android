import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { restPose, skinToBody, wearer } from '../app/src/main/assets/js/skin-follow.mjs';

test('a sleeve made in one pose stays on the body in every other pose', () => {
  const g = new T.CylinderGeometry(0.1, 0.1, 1, 16, 20), n = g.attributes.position.count, slot = new Uint16Array(4 * n), weight = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) { const up = Math.min(1, Math.max(0, g.attributes.position.getY(i) * 4 + 0.5)); slot[4 * i + 1] = 1; weight[4 * i] = 1 - up; weight[4 * i + 1] = up; }
  g.setAttribute('skinIndex', new T.BufferAttribute(slot, 4)); g.setAttribute('skinWeight', new T.BufferAttribute(weight, 4));
  const root = new T.Group(), body = new T.SkinnedMesh(g, new T.MeshBasicMaterial()), low = new T.Bone(), high = new T.Bone();
  root.scale.setScalar(2); root.add(body); body.position.x = 3; low.position.y = -0.5; high.position.y = 0.5; low.add(high); body.add(low);
  root.updateMatrixWorld(true); body.bind(new T.Skeleton([low, high]));
  const world = (m) => { root.updateMatrixWorld(true); return Array.from({ length: m.geometry.attributes.position.count }, (_, i) => m.getVertexPosition(i, new T.Vector3()).applyMatrix4(m.matrixWorld)); };
  high.rotation.z = 0.7;
  assert.equal(wearer(root), body);
  const sleeve = skinToBody(body, Float32Array.from(world(body).flatMap((p) => p.toArray())), g.index.array, body.material);
  root.add(sleeve);
  const far = () => { const b = world(body), s = world(sleeve); return Math.max(...b.map((p, i) => p.distanceTo(s[i]))); };
  assert.ok(far() < 1e-4, `same pose ${far()}`);
  high.rotation.z = -0.9; low.rotation.x = 0.4;
  assert.ok(far() < 0.05, `new pose ${far()}`);
  const posed = world(body), back = restPose(body), rest = world(body), still = new T.Vector3();
  rest.forEach((p, i) => assert.ok(p.distanceTo(still.fromBufferAttribute(g.attributes.position, i).applyMatrix4(body.matrixWorld)) < 1e-4));
  back(); assert.ok(Math.max(...world(body).map((p, i) => p.distanceTo(posed[i]))) < 1e-4);
});
