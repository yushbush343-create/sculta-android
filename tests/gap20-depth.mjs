// Known crossing at z=0, with 0.25 units of an edge on the shallow side.
// Rigid rotation of both faces must preserve this length in every pose.
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { stress } from '../app/src/main/assets/js/quality.mjs';
import assert from 'node:assert/strict';
const g = new T.BufferGeometry();
g.setAttribute(
  'position',
  new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0.2, 0.2, -0.25, 0.2, 0.2, 0.75, 0.4, 0.2, 0], 3),
);
g.setAttribute('skinIndex', new T.Uint16BufferAttribute(new Uint16Array(24), 4));
g.setAttribute('skinWeight', new T.Float32BufferAttribute(Array(6).fill([1, 0, 0, 0]).flat(), 4));
const sk = new T.SkinnedMesh(g, new T.MeshBasicMaterial());
const bones = ['LeftForeArm', 'LeftUpperArm', 'Neck', 'LeftHand', 'LeftUpperLeg', 'LeftLowerLeg'].map(
  (name) => {
    const b = new T.Bone();
    b.name = name;
    sk.add(b);
    return b;
  },
);
sk.bind(new T.Skeleton(bones));
const rows = stress(sk);
for (const pose of rows) {
  for (const s of pose.samples) {
    assert.ok(!s.partial);
    assert.deepEqual(s.contact.vertices, [3, 4]);
    assert.equal(s.contact.face, 0);
    assert.ok(Math.abs(s.penetration - 0.25) < 1e-6);
    assert.ok(Math.abs(s.stretch - 1) < 1e-6);
  }
}
console.log(JSON.stringify(rows));
