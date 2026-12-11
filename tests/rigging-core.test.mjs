import test from 'node:test';
import assert from 'node:assert/strict';
import { createRig, normalizeSkinWeights, validateRigAnimationTracks, sampleRigPose } from '../app/src/main/assets/js/rigging-core.mjs';

const bones = [
  { id: 'root', name: 'Root', parentId: null },
  { id: 'spine', name: 'Spine', parentId: 'root', position: [0, 1, 0] },
  { id: 'arm', name: 'Arm', parentId: 'spine', position: [1, 0, 0] }
];

test('creates a deterministic parent-first rig hierarchy with normalized rest transforms', () => {
  const rig = createRig(bones);
  assert.equal(rig.rootId, 'root');
  assert.deepEqual(rig.bones.map((bone) => bone.id), ['root', 'spine', 'arm']);
  assert.deepEqual(rig.bones[0].restTransform.quaternion, [0, 0, 0, 1]);
  assert.deepEqual(rig.bones[1].restTransform.position, [0, 1, 0]);
});

test('rejects missing parents, multiple roots, duplicate IDs, and cyclic hierarchies', () => {
  assert.throws(() => createRig([{ id: 'a', parentId: 'missing' }]), /parent/i);
  assert.throws(() => createRig([{ id: 'a' }, { id: 'b' }]), /root/i);
  assert.throws(() => createRig([{ id: 'a' }, { id: 'a', parentId: 'a' }]), /duplicate|cycle/i);
  assert.throws(() => createRig([{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }]), /root|cycle/i);
});

test('normalizes per-vertex skin weights, combines duplicate influences, and caps at four bones', () => {
  const rig = createRig(bones);
  const result = normalizeSkinWeights([
    [{ boneId: 'root', weight: 1 }, { boneId: 'spine', weight: 1 }, { boneId: 'arm', weight: 2 }, { boneId: 'arm', weight: 2 }, { boneId: 'spine', weight: 1 }]
  ], rig);
  assert.equal(result.length, 1);
  assert.equal(result[0].boneIndices.length, 4);
  assert.ok(Math.abs(result[0].weights.reduce((sum, value) => sum + value, 0) - 1) < 1e-9);
  assert.ok(Math.abs(result[0].weights[0] - (4 / 7)) < 1e-9);
});

test('rejects invalid or unweighted vertices and unknown bone references', () => {
  const rig = createRig(bones);
  assert.throws(() => normalizeSkinWeights([[]], rig), /weight/i);
  assert.throws(() => normalizeSkinWeights([[{ boneId: 'ghost', weight: 1 }]], rig), /unknown bone/i);
  assert.throws(() => normalizeSkinWeights([[{ boneId: 'root', weight: -1 }]], rig), /weight/i);
});

test('validates bone animation targets and samples local bone poses', () => {
  const rig = createRig(bones);
  const tracks = validateRigAnimationTracks(rig, [{
    objectId: 'arm',
    keyframes: [
      { time: 0, transform: { position: [1, 0, 0] } },
      { time: 2, transform: { position: [3, 0, 0] } }
    ]
  }]);
  const pose = sampleRigPose(rig, tracks, 1);
  assert.deepEqual(pose.find((item) => item.boneId === 'arm').transform.position, [2, 0, 0]);
  assert.deepEqual(pose.find((item) => item.boneId === 'spine').transform.position, [0, 1, 0]);
  assert.throws(() => validateRigAnimationTracks(rig, [{ objectId: 'ghost', keyframes: [] }]), /bone/i);
});

test('rejects excessive bone counts and malformed rest transforms', () => {
  assert.throws(() => createRig(Array.from({ length: 257 }, (_, i) => ({ id: String(i), parentId: i ? String(i - 1) : null }))), /256/i);
  assert.throws(() => createRig([{ id: 'root', restTransform: { quaternion: [0, 0, 0, 0] } }]), /quaternion/i);
});

test('builds a vertical bone chain and smoothly blends vertex weights between adjacent bones', async () => {
  const { createVerticalRig, buildVerticalSkinInfluences } = await import('../app/src/main/assets/js/rigging-core.mjs');
  const rig = createVerticalRig(-1, 1, 3);
  assert.deepEqual(rig.bones.map((bone) => bone.id), ['root', 'bone-2', 'bone-3']);
  assert.deepEqual(rig.bones.map((bone) => bone.restTransform.position[1]), [-1, 1, 1]);
  const influences = buildVerticalSkinInfluences([0, -1, 0, 0, -0.5, 0, 0, 1, 0], rig);
  assert.deepEqual(influences[0], [{ boneId: 'root', weight: 1 }]);
  assert.deepEqual(influences[1], [{ boneId: 'root', weight: 0.5 }, { boneId: 'bone-2', weight: 0.5 }]);
  assert.deepEqual(influences[2], [{ boneId: 'bone-3', weight: 1 }]);
});

test('rejects invalid vertical auto-rig bounds and bone counts', async () => {
  const { createVerticalRig } = await import('../app/src/main/assets/js/rigging-core.mjs');
  assert.throws(() => createVerticalRig(1, 1, 3), /vertical size/i);
  assert.throws(() => createVerticalRig(0, 1, 1), /2 to 8/i);
  assert.throws(() => createVerticalRig(0, 1, 9), /2 to 8/i);
});
