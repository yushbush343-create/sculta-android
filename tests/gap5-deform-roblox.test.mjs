import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROBLOX_LIMITS,
  combineInfluencesAcrossAllSlots,
  pruneRedundantBones,
  auditRobloxCompatibility,
  optimizeForRoblox,
  previewRobloxOptimization
} from '../app/src/main/assets/js/roblox-optimize.mjs';
import {
  createRigExtension,
  validateSkinBinding,
  quatFromAxisAngle
} from '../app/src/main/assets/js/rig-contract.mjs';
import { createRig } from '../app/src/main/assets/js/rigging-core.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

test('G5.13: exposes official Roblox Creator Hub limits accurately', () => {
  assert.equal(ROBLOX_LIMITS.maxInfluencesPerVertex, 4);
  assert.equal(ROBLOX_LIMITS.maxTrianglesPerMesh, 20000);
  assert.equal(ROBLOX_LIMITS.maxTrianglesLayeredAccessory, 4000);
  assert.equal(ROBLOX_LIMITS.maxMeshDimensionStuds, 2048);
  assert.equal(ROBLOX_LIMITS.maxBoneNameLength, 100);
  assert.equal(ROBLOX_LIMITS.forbidRootWeights, true);
  assert.equal(ROBLOX_LIMITS.supportsBlendShapesForFace, false);
});

test('G5.13: combineInfluencesAcrossAllSlots merges ALL slots simultaneously (never normalizes two sets separately)', () => {
  const binding = {
    vertexCount: 2,
    influencesPerVertex: 8,
    boneIds: ['b0', 'b1', 'b2', 'b3', 'b4', 'b5'],
    // Notice bone b1 appears twice across the 8 slots (0.3 + 0.15 = 0.45)!
    indices: new Uint16Array([
      0, 1, 2, 3, 1, 4, 5, 0,
      0, 1, 2, 3, 4, 5, 0, 0
    ]),
    weights: new Float32Array([
      0.1, 0.3, 0.2, 0.15, 0.15, 0.05, 0.03, 0.02,
      0.5, 0.25, 0.15, 0.1, 0, 0, 0, 0
    ])
  };
  const res = combineInfluencesAcrossAllSlots(binding, 4);
  assert.equal(res.ok, true);
  const out = res.value.binding;
  assert.equal(out.influencesPerVertex, 4);
  assert.equal(validateSkinBinding(out).ok, true);

  // Vertex 0: b1 should be strongest (0.45 before norm), b2=0.20, b3=0.15, b0=0.12
  assert.equal(out.indices[0], 1);
  assert.ok(Math.abs(out.weights[0] - (0.45 / 0.92)) < 1e-5, `got ${out.weights[0]}`);
  assert.ok(res.value.stats.affectedVertices === 1);
  assert.ok(Math.abs(res.value.stats.maxDiscardedWeight - 0.08) < 1e-5);
});

test('G5.13: pruneRedundantBones keeps attachments/protected bones and remaps weights + tracks', () => {
  const rig = createRig([
    { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'torso', name: 'Torso', parentId: 'root', restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'unused_helper', name: 'UnusedHelper', parentId: 'torso', restTransform: { position: [0, 0.2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'hat_att', name: 'HatAttachment', parentId: 'torso', restTransform: { position: [0, 0.7, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ]);
  const doc = {
    rig,
    mesh: { positions: new Float32Array([0, 1, 0]), indices: new Uint32Array([0, 0, 0]) },
    binding: {
      vertexCount: 1,
      influencesPerVertex: 4,
      boneIds: ['root', 'torso', 'unused_helper', 'hat_att'],
      indices: new Uint16Array([1, 0, 0, 0]),
      weights: new Float32Array([1, 0, 0, 0])
    },
    extension: createRigExtension({
      boneMeta: { hat_att: { attachment: { name: 'Hat_Att' } } }
    }),
    tracks: [
      { objectId: 'torso', keyframes: [] },
      { objectId: 'unused_helper', keyframes: [] }
    ]
  };
  const res = pruneRedundantBones(doc);
  assert.equal(res.ok, true);
  assert.deepEqual(res.value.pruned, ['unused_helper']);
  assert.equal(res.value.doc.rig.bones.some((b) => b.id === 'hat_att'), true);
  assert.equal(res.value.doc.rig.bones.some((b) => b.id === 'unused_helper'), false);
  assert.equal(res.value.doc.tracks.length, 1);
  assert.equal(validateSkinBinding(res.value.doc.binding, res.value.doc.rig).ok, true);
  // Pure check: original untouched
  assert.equal(doc.rig.bones.length, 4);
});

test('G5.13: optimizeForRoblox previews first, measures pose error, and rejects destructive silent conversion', () => {
  const fx = getGap5Fixtures().blockyHumanoid;
  const doc = {
    mesh: fx.mesh,
    rig: fx.rig,
    binding: fx.binding,
    extension: createRigExtension({
      constraints: [{ id: 'c1', type: 'hinge', boneId: 'arm.L', enabled: true, influence: 1, params: {} }]
    }),
    tracks: []
  };
  const audit = auditRobloxCompatibility(doc);
  assert.ok(audit.issues.some((i) => i.code === 'ROBLOX_UNSUPPORTED_CONSTRAINTS'));

  const preview = previewRobloxOptimization(doc, {
    poses: [{ 'arm.L': { position: [0, -0.35, 0], quaternion: quatFromAxisAngle([1, 0, 0], 1.0), scale: [1, 1, 1] } }]
  });
  assert.equal(preview.ok, true);
  assert.ok(preview.value.poseError.maxPoseError < 1e-4);

  // Reject over-budget triangle mesh instead of silently decimating
  const bigMesh = {
    ...doc,
    mesh: {
      positions: new Float32Array(9),
      indices: new Uint32Array(20001 * 3)
    }
  };
  const rejected = optimizeForRoblox(bigMesh);
  assert.equal(rejected.ok, false);
  assert.ok(rejected.issues.some((i) => i.code === 'ROBLOX_DESTRUCTIVE_ABORT'));

  // Reject when pose error exceeds caller's strict budget on 8->4 collapse
  const heavyDoc = {
    rig: createRig([
      { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'b1', name: 'B1', parentId: 'root', restTransform: { position: [0, 0.2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'b2', name: 'B2', parentId: 'b1', restTransform: { position: [0, 0.2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'b3', name: 'B3', parentId: 'b2', restTransform: { position: [0, 0.2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'b4', name: 'B4', parentId: 'b3', restTransform: { position: [0, 0.2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'b5', name: 'B5', parentId: 'b4', restTransform: { position: [0, 0.2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
    ]),
    mesh: { positions: new Float32Array([0, 1.4, 0]), indices: new Uint32Array([0, 0, 0]) },
    binding: {
      vertexCount: 1,
      influencesPerVertex: 6,
      boneIds: ['root', 'b1', 'b2', 'b3', 'b4', 'b5'],
      indices: new Uint16Array([1, 2, 3, 4, 5, 0]),
      weights: new Float32Array([0.2, 0.2, 0.2, 0.2, 0.2, 0])
    }
  };
  const strictFail = optimizeForRoblox(heavyDoc, {
    maxAllowedPoseError: 0.001,
    poses: [{ b5: { position: [0, 0.2, 0], quaternion: quatFromAxisAngle([1, 0, 0], 1.5), scale: [1, 1, 1] } }]
  });
  assert.equal(strictFail.ok, false);
  assert.ok(strictFail.issues.some((i) => i.code === 'ROBLOX_POSE_ERROR_EXCEEDED'));
});
