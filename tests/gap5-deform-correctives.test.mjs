import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateLBS,
  evaluateDQS,
  evaluateHybridSkin,
  measureDeformationMetrics,
  compareSkinningAtAngles,
  addHalfAngleFollower,
  evaluateFollowerTransforms,
  bakeCorrectiveTracks
} from '../app/src/main/assets/js/deform-correctives.mjs';
import {
  quatFromAxisAngle,
  quatMultiply,
  quatIdentity,
  validateSkinBinding,
  validateRigExtension,
  createRigExtension
} from '../app/src/main/assets/js/rig-contract.mjs';
import { createRig, validateRigAnimationTracks } from '../app/src/main/assets/js/rigging-core.mjs';

function makeCylinderLimb(rings = 12, sides = 12, length = 1.0, radius = 0.14) {
  const pos = [];
  const idx = [];
  const boneIndices = [];
  const weights = [];

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const y = (t - 0.5) * length;
    // Smooth weight ramp around joint at y = 0
    const w1 = Math.max(0, Math.min(1, (t - 0.25) / 0.5));
    const w0 = 1 - w1;
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      pos.push(Math.cos(a) * radius, y, Math.sin(a) * radius);
      boneIndices.push(0, 1, 0, 0);
      weights.push(w0, w1, 0, 0);
    }
  }
  for (let r = 0; r < rings; r++) {
    const r0 = r * sides;
    const r1 = (r + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      idx.push(r0 + s, r0 + sn, r1 + sn, r0 + s, r1 + sn, r1 + s);
    }
  }
  // Caps for watertight signed volume
  const bCenter = pos.length / 3;
  pos.push(0, -length * 0.5, 0);
  boneIndices.push(0, 0, 0, 0);
  weights.push(1, 0, 0, 0);
  const tCenter = pos.length / 3;
  pos.push(0, length * 0.5, 0);
  boneIndices.push(1, 0, 0, 0);
  weights.push(1, 0, 0, 0);
  const topRing = rings * sides;
  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    idx.push(bCenter, sn, s);
    idx.push(tCenter, topRing + s, topRing + sn);
  }

  const rig = createRig([
    { id: 'upper', name: 'Upper', parentId: null, restTransform: { position: [0, -length * 0.5, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'lower', name: 'Lower', parentId: 'upper', restTransform: { position: [0, length * 0.5, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ]);
  const mesh = {
    positions: new Float32Array(pos),
    indices: new Uint32Array(idx)
  };
  const binding = {
    vertexCount: pos.length / 3,
    influencesPerVertex: 4,
    boneIds: ['upper', 'lower'],
    indices: new Uint16Array(boneIndices),
    weights: new Float32Array(weights)
  };
  return { rig, mesh, binding, extension: createRigExtension() };
}

test('G5.10: LBS and DQS agree identically at rest pose and validate cleanly', () => {
  const doc = makeCylinderLimb();
  assert.equal(validateSkinBinding(doc.binding, doc.rig).ok, true);
  const lbs = evaluateLBS(doc.mesh, doc.rig, doc.binding, {});
  const dqs = evaluateDQS(doc.mesh, doc.rig, doc.binding, {});
  let maxDiff = 0;
  for (let i = 0; i < doc.mesh.positions.length; i++) {
    maxDiff = Math.max(maxDiff, Math.abs(lbs[i] - doc.mesh.positions[i]), Math.abs(dqs[i] - doc.mesh.positions[i]));
  }
  assert.ok(maxDiff < 1e-5, `rest diff=${maxDiff}`);
});

test('G5.10: DQS prevents candy-wrapper volume collapse on 150-degree twist vs LBS', () => {
  const doc = makeCylinderLimb();
  const twistPose = {
    lower: {
      position: doc.rig.bones[1].restTransform.position,
      quaternion: quatFromAxisAngle([0, 1, 0], (150 * Math.PI) / 180),
      scale: [1, 1, 1]
    }
  };
  const lbsPos = evaluateLBS(doc.mesh, doc.rig, doc.binding, twistPose);
  const dqsPos = evaluateDQS(doc.mesh, doc.rig, doc.binding, twistPose);
  const lbsM = measureDeformationMetrics(doc.mesh, lbsPos, doc.mesh.indices);
  const dqsM = measureDeformationMetrics(doc.mesh, dqsPos, doc.mesh.indices);

  // DQS should preserve volume dramatically better than LBS under pure twist
  assert.ok(dqsM.volumeRatio > lbsM.volumeRatio + 0.1, `DQS vol=${dqsM.volumeRatio} should beat LBS vol=${lbsM.volumeRatio}`);
  assert.ok(dqsM.volumeRatio > 0.95, `DQS twist vol=${dqsM.volumeRatio}`);
  assert.ok(dqsM.minThicknessRatio > lbsM.minThicknessRatio, `DQS thickness=${dqsM.minThicknessRatio} > LBS=${lbsM.minThicknessRatio}`);
});

test('G5.10: compareSkinningAtAngles measures LBS, DQS, and hybrid across 60, 90, 120, 130, 150 deg', () => {
  const doc = makeCylinderLimb();
  const angles = [60, 90, 120, 130, 150];
  const res = compareSkinningAtAngles(doc, 'lower', [1, 0, 0], angles);
  assert.equal(res.ok, true);
  assert.equal(res.value.rows.length, angles.length);
  for (const row of res.value.rows) {
    assert.ok(angles.includes(row.angleDeg));
    for (const method of ['lbs', 'dqs', 'hybrid']) {
      const m = row[method];
      assert.ok(Number.isFinite(m.volumeRatio));
      assert.ok(Number.isFinite(m.maxEdgeStretch));
      assert.ok(Number.isFinite(m.minEdgeRatio));
      assert.ok(Number.isFinite(m.minThicknessRatio));
      assert.ok(Number.isInteger(m.collapsedFaces));
      assert.ok(Number.isInteger(m.invertedFaces));
    }
  }
  // At 150 deg bend, hybrid blends LBS and DQS without exploding
  const r150 = res.value.rows.find((r) => r.angleDeg === 150);
  assert.ok(r150.dqs.volumeRatio >= r150.lbs.volumeRatio * 0.95);

  const hybridPos = evaluateHybridSkin(doc.mesh, doc.rig, doc.binding, {
    lower: {
      position: doc.rig.bones[1].restTransform.position,
      quaternion: quatFromAxisAngle([1, 0, 0], (120 * Math.PI) / 180),
      scale: [1, 1, 1]
    }
  }, 0.5);
  assert.equal(hybridPos.length, doc.mesh.positions.length);
});

test('G5.10: half-angle follower bone is pure, contract-valid, and bakes corrective tracks', () => {
  const doc = makeCylinderLimb();
  const beforeLen = doc.rig.bones.length;
  const added = addHalfAngleFollower(doc, 'lower', { ratio: 0.5, id: 'lower_half', bulgeScale: 0.08 });
  assert.equal(added.ok, true);
  // Original doc unchanged (pure)
  assert.equal(doc.rig.bones.length, beforeLen);
  assert.equal(added.value.rig.bones.length, beforeLen + 1);
  assert.equal(validateRigExtension(added.value.rig, added.value.extension).ok, true);

  // Follower rotates by half angle of lower bone
  const q120 = quatFromAxisAngle([1, 0, 0], (120 * Math.PI) / 180);
  const fTr = evaluateFollowerTransforms(added.value, {
    lower: { position: [0, 0.5, 0], quaternion: q120, scale: [1, 1, 1] }
  });
  assert.ok(fTr.lower_half);
  const angleRad = 2 * Math.acos(Math.min(1, Math.abs(fTr.lower_half.quaternion[3])));
  const angleDeg = (angleRad * 180) / Math.PI;
  assert.ok(Math.abs(angleDeg - 60) < 0.5, `expected ~60 deg half-angle, got ${angleDeg}`);

  // Bake tracks across clip
  const sourceTracks = [{
    objectId: 'lower',
    keyframes: [
      { time: 0, transform: { position: [0, 0.5, 0], quaternion: quatIdentity(), scale: [1, 1, 1] } },
      { time: 1, transform: { position: [0, 0.5, 0], quaternion: q120, scale: [1, 1, 1] } }
    ]
  }];
  const baked = bakeCorrectiveTracks(added.value, sourceTracks, { sampleRate: 10 });
  assert.equal(baked.ok, true);
  const validated = validateRigAnimationTracks(added.value.rig, baked.value);
  assert.ok(validated.some((t) => t.objectId === 'lower_half'));
});

test('G5.10: rejects malformed inputs gracefully', () => {
  assert.equal(compareSkinningAtAngles(null, 'lower', [1, 0, 0], [90]).ok, false);
  assert.equal(addHalfAngleFollower(makeCylinderLimb(), 'missing_bone').ok, false);
});
