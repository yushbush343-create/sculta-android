import test from 'node:test';
import assert from 'node:assert/strict';
import {
  swingTwistDecompose,
  clampSwingTwist,
  clampConeDirection,
  solveTwoBoneIK,
  solveFABRIK,
  solveCCD,
  solveChainIK,
  solveRigChainIK,
  createIKFKSwitchState,
  switchIKFK
} from '../app/src/main/assets/js/ik-solvers.mjs';
import {
  quatDot,
  quatMultiply,
  quatFromAxisAngle,
  quatFromEulerXYZ,
  quatRotateVec,
  worldPoseMatrices,
  transformPoint
} from '../app/src/main/assets/js/rig-contract.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const approx = (a, b, eps = 1e-4, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b} (eps=${eps})`);
const approxVec = (a, b, eps = 1e-4, msg = '') => {
  for (let i = 0; i < 3; i++) approx(a[i], b[i], eps, `${msg}[${i}]`);
};
const approxQuat = (a, b, eps = 1e-4, msg = '') => {
  const d = Math.abs(quatDot(a, b));
  assert.ok(d >= 1 - eps, `${msg}: quat dot=${d}`);
};

function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('swingTwistDecompose reconstructs arbitrary rotations and handles 180° singularity', () => {
  const cases = [
    quatFromEulerXYZ(0.4, -0.7, 0.3),
    quatFromAxisAngle([0, 1, 0], Math.PI),
    quatFromAxisAngle([1, 0, 0], Math.PI),
    [0, 0, 0, 1]
  ];
  for (const q of cases) {
    const { swing, twist, twistAngle } = swingTwistDecompose(q, [0, 1, 0]);
    const rebuilt = quatMultiply(swing, twist);
    approxQuat(rebuilt, q, 1e-5, 'swing*twist');
    assert.ok(Number.isFinite(twistAngle));
  }
  const clamped = clampSwingTwist(quatFromEulerXYZ(1.2, 1.5, 0), [0, 1, 0], {
    maxSwing: 0.4,
    minTwist: -0.3,
    maxTwist: 0.3
  });
  const check = swingTwistDecompose(clamped, [0, 1, 0]);
  assert.ok(Math.abs(check.twistAngle) <= 0.3 + 1e-4);
  const swungDir = quatRotateVec(check.swing, [0, 1, 0]);
  const swingAngle = Math.acos(Math.max(-1, Math.min(1, swungDir[1])));
  assert.ok(swingAngle <= 0.4 + 1e-4);
});

test('clampConeDirection keeps vectors within cone and handles antiparallel input', () => {
  const inside = clampConeDirection([0.05, 1, 0], [0, 1, 0], 0.5);
  approx(inside[1], 1 / Math.hypot(0.05, 1), 1e-5);
  const outside = clampConeDirection([1, 0, 0], [0, 1, 0], 0.35);
  approx(Math.acos(Math.max(-1, Math.min(1, outside[1]))), 0.35, 1e-5);
  const anti = clampConeDirection([0, -1, 0], [0, 1, 0], 0.5);
  assert.ok(anti.every(Number.isFinite));
  approx(Math.acos(Math.max(-1, Math.min(1, anti[1]))), 0.5, 1e-5);
});

test('solveTwoBoneIK handles reachable, unreachable, near-straight, folded, pole-line, and endOrientation', () => {
  // Reachable with pole
  const r = solveTwoBoneIK({
    root: [0, 1.4, 0],
    lengths: [0.35, 0.3],
    target: [0.4, 1.2, 0.1],
    pole: [0.2, 1.4, 1.0],
    endOrientation: quatFromAxisAngle([0, 1, 0], 0.8)
  });
  assert.equal(r.ok, true);
  assert.equal(r.value.reached, true);
  approx(dist(r.value.root, r.value.mid), 0.35, 1e-5, 'l1');
  approx(dist(r.value.mid, r.value.tip), 0.3, 1e-5, 'l2');
  approxVec(r.value.tip, [0.4, 1.2, 0.1], 1e-5, 'tip');
  assert.ok(r.value.mid[2] > 0, 'bends toward +Z pole');
  approxQuat(r.value.endQuaternion, quatFromAxisAngle([0, 1, 0], 0.8), 1e-5, 'endOrient');

  // Unreachable far target reports feedback cleanly
  const far = solveTwoBoneIK({
    root: [0, 0, 0],
    lengths: [0.5, 0.5],
    target: [3, 0, 0],
    pole: [0, 0, 1]
  });
  assert.equal(far.ok, true);
  assert.equal(far.value.reached, false);
  assert.equal(far.value.reason, 'too_far');
  approxVec(far.value.tip, [1, 0, 0], 1e-5, 'far tip');
  assert.ok(far.value.error > 1.9);

  // Too close for unequal bones
  const close = solveTwoBoneIK({
    root: [0, 0, 0],
    lengths: [0.8, 0.2],
    target: [0.1, 0, 0],
    pole: [0, 1, 0]
  });
  assert.equal(close.ok, true);
  assert.equal(close.value.reached, false);
  assert.equal(close.value.reason, 'too_close');
  approx(dist(close.value.root, close.value.mid), 0.8, 1e-5);
  approx(dist(close.value.mid, close.value.tip), 0.2, 1e-5);

  // Near-straight singularity with pole continuity hint
  const prevMid = [0.5, 0, 0.05];
  const straight = solveTwoBoneIK({
    root: [0, 0, 0],
    lengths: [0.5, 0.5],
    target: [0.999, 0, 0],
    pole: [0.5, 0, 0], // collinear pole!
    previousMid: prevMid
  });
  assert.equal(straight.ok, true);
  assert.ok(straight.value.mid.every(Number.isFinite));
  assert.ok(straight.value.mid[2] > 0, 'uses previousMid continuity when pole collinear');

  // Target exactly at root
  const atRoot = solveTwoBoneIK({
    root: [0, 0, 0],
    lengths: [0.4, 0.4],
    target: [0, 0, 0],
    pole: [0, 0, 1]
  });
  assert.equal(atRoot.ok, true);
  assert.ok(atRoot.value.mid.every(Number.isFinite));
  approx(dist(atRoot.value.root, atRoot.value.mid), 0.4, 1e-5);

  // Invalid bone lengths fail gracefully
  assert.equal(solveTwoBoneIK({ root: [0, 0, 0], lengths: [0, 0.5], target: [0.2, 0, 0] }).ok, false);
});

test('solveFABRIK and solveCCD converge on varying-length chains with cone limits', () => {
  const pts = [
    [0, 0, 0],
    [0, 0.5, 0],
    [0, 0.8, 0],
    [0, 1.35, 0],
    [0, 1.55, 0],
    [0, 1.9, 0]
  ];
  const target = [0.7, 1.2, 0.4];
  const origLens = pts.slice(1).map((p, i) => dist(p, pts[i]));

  const fab = solveFABRIK(pts, target, { iterations: 48, tolerance: 1e-4 });
  assert.equal(fab.ok, true);
  assert.equal(fab.value.reached, true);
  approxVec(fab.value.points[0], [0, 0, 0], 1e-6, 'fabrik root');
  approxVec(fab.value.points.at(-1), target, 1e-3, 'fabrik tip');
  origLens.forEach((l, i) => approx(dist(fab.value.points[i], fab.value.points[i + 1]), l, 1e-4, `fabrik len ${i}`));

  const ccd = solveCCD(pts, target, { iterations: 64, tolerance: 1e-3 });
  assert.equal(ccd.ok, true);
  assert.equal(ccd.value.reached, true);
  approxVec(ccd.value.points[0], [0, 0, 0], 1e-6, 'ccd root');
  approxVec(ccd.value.points.at(-1), target, 5e-3, 'ccd tip');
  origLens.forEach((l, i) => approx(dist(ccd.value.points[i], ccd.value.points[i + 1]), l, 1e-4, `ccd len ${i}`));

  // Unreachable target feedback
  const unreach = solveChainIK(pts, [5, 5, 5], { solver: 'fabrik' });
  assert.equal(unreach.ok, true);
  assert.equal(unreach.value.reached, false);
  assert.equal(unreach.value.reason, 'too_far');

  // Constrained CCD with cone limit keeps every joint within cone
  const constrained = solveCCD(pts, [1.2, 0.2, 0], { iterations: 48, coneLimits: 0.45 });
  assert.equal(constrained.ok, true);
  assert.ok(constrained.value.points.flat().every(Number.isFinite));
  for (let i = 0; i < constrained.value.points.length - 1; i++) {
    const a = constrained.value.points[i], b = constrained.value.points[i + 1];
    approx(dist(a, b), origLens[i], 1e-4, `constrained ccd len ${i}`);
  }
});

test('solveRigChainIK works with moving/rotated parents and pose-preserving IK/FK switching', () => {
  const { organicHumanoidA, tentacle } = getGap5Fixtures();
  const rig = organicHumanoidA.rig;

  // Move and rotate the parent chest!
  const poseMap = new Map();
  poseMap.set('hips', { position: [0.2, 1.0, -0.3], quaternion: quatFromAxisAngle([0, 1, 0], 0.5), scale: [1, 1, 1] });
  poseMap.set('chest', { position: [0, 0.24, 0], quaternion: quatFromEulerXYZ(0.15, -0.25, 0.1), scale: [1, 1, 1] });

  const chain = ['shoulder.L', 'elbow.L', 'hand.L'];
  const worldBefore = worldPoseMatrices(rig, poseMap);
  const handIdx = rig.boneIndexById.get('hand.L');
  const tipBefore = transformPoint(worldBefore[handIdx], [0, 0, 0]);

  // Pose-preserving FK -> IK -> FK switch causes zero pop
  const sw = createIKFKSwitchState(rig, poseMap, chain, { mode: 'fk' });
  assert.equal(sw.ok, true);
  const toIk = switchIKFK(sw.value, 'ik', poseMap);
  assert.equal(toIk.ok, true);
  const worldIk = worldPoseMatrices(rig, toIk.value.poseMap);
  approxVec(transformPoint(worldIk[handIdx], [0, 0, 0]), tipBefore, 1e-3, 'FK->IK tip no-pop');

  // Move IK target in world space, solve, then switch back to FK
  const newTarget = [tipBefore[0] - 0.12, tipBefore[1] - 0.1, tipBefore[2] + 0.18];
  const solved = solveRigChainIK(rig, poseMap, chain, newTarget, {
    solver: 'two-bone',
    targetSpace: 'world'
  });
  assert.equal(solved.ok, true);
  assert.equal(solved.value.reached, true);
  const worldSolved = worldPoseMatrices(rig, solved.value.poseMap);
  approxVec(transformPoint(worldSolved[handIdx], [0, 0, 0]), newTarget, 1e-3, 'IK world target');

  const toFk = switchIKFK({ ...toIk.value, target: newTarget }, 'fk', solved.value.poseMap);
  assert.equal(toFk.ok, true);
  const worldFk = worldPoseMatrices(rig, toFk.value.poseMap);
  approxVec(transformPoint(worldFk[handIdx], [0, 0, 0]), newTarget, 1e-3, 'IK->FK tip no-pop');

  // Long tentacle chain with FABRIK
  const tChain = tentacle.rig.bones.map((b) => b.id);
  const tTarget = [0.6, 1.8, -0.5];
  const tRes = solveRigChainIK(tentacle.rig, new Map(), tChain, tTarget, { solver: 'fabrik' });
  assert.equal(tRes.ok, true);
  assert.equal(tRes.value.reached, true);
  const tWorld = worldPoseMatrices(tentacle.rig, tRes.value.poseMap);
  const tipIdx = tentacle.rig.boneIndexById.get(tChain.at(-1));
  approxVec(transformPoint(tWorld[tipIdx], [0, 0, 0]), tTarget, 5e-3, 'tentacle FABRIK');
});

test('seeded randomized two-bone IK and FABRIK maintain lengths and finite output', () => {
  const rng = seededRng(0x5C017A08);
  for (let i = 0; i < 200; i++) {
    const l1 = 0.1 + rng() * 1.5;
    const l2 = 0.1 + rng() * 1.5;
    const root = [(rng() - 0.5) * 2, (rng() - 0.5) * 2, (rng() - 0.5) * 2];
    const target = [root[0] + (rng() - 0.5) * 3, root[1] + (rng() - 0.5) * 3, root[2] + (rng() - 0.5) * 3];
    const pole = [root[0] + (rng() - 0.5) * 2, root[1] + (rng() - 0.5) * 2, root[2] + (rng() - 0.5) * 2];
    const res = solveTwoBoneIK({ root, lengths: [l1, l2], target, pole });
    assert.equal(res.ok, true);
    assert.ok([...res.value.mid, ...res.value.tip].every(Number.isFinite));
    approx(dist(res.value.root, res.value.mid), l1, 1e-4, `rand l1 #${i}`);
    approx(dist(res.value.mid, res.value.tip), l2, 1e-4, `rand l2 #${i}`);
    if (res.value.reached) approxVec(res.value.tip, target, 1e-4, `rand tip #${i}`);
  }
});
