import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { createRig, sampleRigPose } from '../app/src/main/assets/js/rigging-core.mjs';
import { worldPoseMatrices } from '../app/src/main/assets/js/rig-contract.mjs';

test('G6.13 Three BVH keys sampled in Sculta preserve world motion and end-site offsets', () => {
  const source = readFileSync(new URL('./fixtures/gap6-hinge.bvh', import.meta.url), 'utf8');
  const { skeleton, clip } = new BVHLoader().parse(source);
  assert.equal(clip.duration, 2 / 16);
  assert.deepEqual(skeleton.bones.map(b => b.name), ['Base', 'Hinge', 'ENDSITE']);
  const rig = createRig(skeleton.bones.map(b => ({
    id: b.name, name: b.name, parentId: b.parent?.name ?? null,
    restTransform: { position: b.position.toArray(), quaternion: b.quaternion.toArray(), scale: [1, 1, 1] }
  })));

  // Fixture-specific adapter for synchronized local tracks. The end site stays at rest.
  const tracks = ['Base', 'Hinge'].map(objectId => {
    const position = clip.tracks.find(t => t.name === objectId + '.position');
    const rotation = clip.tracks.find(t => t.name === objectId + '.quaternion');
    assert.deepEqual([...position.times], [0, 1 / 16, 2 / 16]);
    assert.deepEqual(rotation.times, position.times);
    return {
      objectId,
      keyframes: Array.from(position.times, (time, i) => ({
        time,
        transform: {
          position: [...position.values.slice(3*i, 3*i+3)],
          quaternion: [...rotation.values.slice(4*i, 4*i+4)],
          scale: [1, 1, 1]
        }
      }))
    };
  });

  // At frame 2 the base maps +Y to +Z, and the hinge turns the tip back toward +X.
  const d = Math.SQRT1_2;
  for (const [frame, expected] of [
    [0, [[1,2,3], [1,4,3], [1,5,3]]],
    [0.5, [[2,2,2.5], [2-2*d,2+2*d,2.5], [2-3*d,2+3*d,2.5]]],
    [1, [[3,2,2], [1,2,2], [0,2,2]]],
    [2, [[3,3,2], [3,3,4], [4,3,4]]]
  ]) {
    const pose = sampleRigPose(rig, tracks, frame / 16);
    const matrices = worldPoseMatrices(rig, new Map(pose.map(p => [p.boneId, p.transform])));
    expected.forEach((point, i) => point.forEach((value, axis) => {
      const actual = matrices[i][12 + axis];
      assert.ok(Math.abs(actual - value) < 1e-6,
        `frame ${frame}, ${rig.bones[i].name} axis ${axis}: ${actual} vs ${value}`);
    }));
  }
});
