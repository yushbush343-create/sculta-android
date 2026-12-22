import test from 'node:test';
import assert from 'node:assert/strict';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';
import {
  validateRigExtension,
  validateSkinBinding
} from '../app/src/main/assets/js/rig-contract.mjs';
import {
  HUMANOID,
  benchmarkHumanoidFixtures,
  bindHumanoidSession,
  editHumanoidLandmarkOp,
  inferHumanoidLandmarks,
  inferJoints
} from '../app/src/main/assets/js/autorig.mjs';

test('G5.02: inferHumanoidLandmarks returns joints, per-joint confidence, and valid extension for A/B organic humanoids', () => {
  const fixtures = getGap5Fixtures();
  for (const name of ['organicHumanoidA', 'organicHumanoidB']) {
    const f = fixtures[name];
    const res = inferHumanoidLandmarks(f.mesh.positions, { pose: 'auto', asymmetric: name === 'organicHumanoidB' });
    assert.equal(res.ok, true, `${name}: ${res.issues.map((i) => i.message).join('; ')}`);
    const { joints, confidence, poseDetected, extension } = res.value;
    assert.ok(['t', 'a'].includes(poseDetected));
    for (const [id] of HUMANOID) {
      assert.ok(Array.isArray(joints[id]) && joints[id].length === 3 && joints[id].every(Number.isFinite), `${name}.${id}`);
      assert.ok(confidence[id] >= 0 && confidence[id] <= 1, `${name}.${id} confidence=${confidence[id]}`);
    }
    assert.ok(extension.landmarks && Object.keys(extension.landmarks).length >= HUMANOID.length);
  }
});

test('G5.02: handles optional fingers, feet (toe/ball), and clavicles cleanly', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  const res = inferHumanoidLandmarks(f.mesh.positions, {
    pose: 't',
    includeFingers: true,
    includeToe: true,
    includeClavicles: true
  });
  assert.equal(res.ok, true);
  assert.ok(res.value.optionalJoints['toe.L'] && res.value.optionalJoints['toe.R']);
  assert.ok(res.value.optionalJoints['clavicle.L'] && res.value.optionalJoints['clavicle.R']);
  assert.ok(res.value.optionalJoints['finger_index1.L'] && res.value.optionalJoints['finger_thumb1.R']);

  const bound = bindHumanoidSession({ mesh: f.mesh, ...res.value }, {
    includeFingers: true,
    includeToe: true,
    includeClavicles: true,
    weightMethod: 'geodesic'
  });
  assert.equal(bound.ok, true, bound.issues.map((i) => i.message).join('; '));
  const { rig, binding, extension } = bound.value;
  assert.ok(rig.bones.length > HUMANOID.length + 10);
  assert.equal(validateSkinBinding(binding, rig).ok, true);
  assert.equal(validateRigExtension(rig, extension).ok, true);
});

test('G5.02: robust to clothing/accessory outliers (floating hat & wide backpack)', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  const base = f.mesh.positions;
  // Append 24 accessory outlier vertices far above head and behind back
  const extra = [];
  for (let i = 0; i < 12; i++) extra.push((i % 3 - 1) * 0.08, 2.35, 0); // tall hat plume
  for (let i = 0; i < 12; i++) extra.push((i % 3 - 1) * 0.15, 1.3, -0.55); // bulky backpack
  const withAcc = new Float32Array(base.length + extra.length);
  withAcc.set(base);
  withAcc.set(extra, base.length);

  const clean = inferHumanoidLandmarks(base, { pose: 't', filterOutliers: true });
  const clothed = inferHumanoidLandmarks(withAcc, { pose: 't', filterOutliers: true });
  assert.equal(clean.ok, true);
  assert.equal(clothed.ok, true);

  const hipsDrift = Math.hypot(
    clean.value.joints.hips[0] - clothed.value.joints.hips[0],
    clean.value.joints.hips[1] - clothed.value.joints.hips[1],
    clean.value.joints.hips[2] - clothed.value.joints.hips[2]
  );
  assert.ok(hipsDrift < 0.08, `accessories pulled hips by ${hipsDrift.toFixed(3)}`);
});

test('G5.02: asymmetric body mode detects left/right arm differences instead of forcing mirror symmetry', () => {
  const f = getGap5Fixtures().organicHumanoidB; // asymX: 0.04 on .L side
  const res = inferHumanoidLandmarks(f.mesh.positions, { pose: 'auto', asymmetric: true });
  assert.equal(res.ok, true);
  const lx = res.value.joints['hand.L'][0];
  const rx = res.value.joints['hand.R'][0];
  assert.ok(lx > 0 && rx < 0);
  // Left side in fixture B extends slightly farther +X than right extends -X
  assert.ok(Math.abs(lx) >= Math.abs(rx) - 0.02, `expected asymmetric L (${lx.toFixed(3)}) vs R (${rx.toFixed(3)})`);
});

test('G5.02: pure editHumanoidLandmarkOp updates joints & sets manual confidence without mutating doc', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  const init = inferHumanoidLandmarks(f.mesh.positions, { pose: 't' });
  const doc0 = { mesh: f.mesh, ...init.value };
  const snap0 = structuredClone(doc0.joints);

  const nextPos = [doc0.joints['elbow.L'][0] + 0.05, doc0.joints['elbow.L'][1] - 0.02, doc0.joints['elbow.L'][2]];
  const edited = editHumanoidLandmarkOp(doc0, { name: 'elbow.L', position: nextPos, mirror: true, children: true });
  assert.equal(edited.ok, true);
  assert.deepEqual(doc0.joints, snap0, 'must not mutate original doc');
  assert.deepEqual(edited.value.joints['elbow.L'], nextPos);
  assert.equal(edited.value.confidence['elbow.L'], 1);
  assert.ok(edited.value.joints['elbow.R'][0] < 0, 'mirrored elbow.R updated');

  // Bind edited preview cleanly
  const bound = bindHumanoidSession(edited.value, { weightMethod: 'geodesic' });
  assert.equal(bound.ok, true);
  assert.equal(validateSkinBinding(bound.value.binding, bound.value.rig).ok, true);
  assert.equal(validateRigExtension(bound.value.rig, bound.value.extension).ok, true);
});

test('G5.02: benchmarkHumanoidFixtures reports accuracy, low-confidence warnings, and correction effort', () => {
  const fixtures = getGap5Fixtures();
  const bench = benchmarkHumanoidFixtures([fixtures.organicHumanoidA, fixtures.organicHumanoidB]);
  assert.equal(bench.ok, true);
  assert.equal(bench.value.fixtures.length, 2);
  for (const row of bench.value.fixtures) {
    assert.ok(Number.isFinite(row.meanError) && row.meanError < 0.08, `${row.name} meanError=${row.meanError}`);
    assert.ok(Number.isFinite(row.meanErrorRatio) && row.meanErrorRatio < 0.05, `${row.name} meanErrorRatio=${row.meanErrorRatio}`);
    assert.ok(Number.isFinite(row.maxError));
    assert.ok(Number.isInteger(row.correctionsNeeded));
    assert.ok(Number.isInteger(row.lowConfidenceCount));
    assert.ok(Number.isFinite(row.durationMs) && row.durationMs >= 0);
  }
});

test('G5.02: legacy inferJoints signature unchanged and malformed inputs rejected cleanly', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  const legacy = inferJoints(f.mesh.positions);
  assert.equal(Object.keys(legacy).length, HUMANOID.length);
  assert.equal(inferHumanoidLandmarks(null).ok, false);
  assert.equal(inferHumanoidLandmarks(new Float32Array([0, 0, 0, NaN, 1, 0, 1, 0, 0])).ok, false);
  assert.equal(editHumanoidLandmarkOp({ joints: legacy, confidence: {} }, { name: 'wings', position: [0, 0, 0] }).ok, false);
});
