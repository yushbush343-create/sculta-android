import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSTRAINT_TYPES,
  quatFromAxisAngle,
  quatFromEulerXYZ,
  quatRotateVec,
  quatDot,
  worldPoseMatrices,
  transformPoint,
  createRigExtension
} from '../app/src/main/assets/js/rig-contract.mjs';
import {
  eulerXYZFromQuat,
  detectConstraintCycles,
  topologicalSolveOrder,
  evaluateConstraints,
  bakeConstraintsToTracks
} from '../app/src/main/assets/js/constraints.mjs';
import { createRig, sampleRigPose } from '../app/src/main/assets/js/rigging-core.mjs';
import { createProject, serializeProject, parseProject } from '../app/src/main/assets/js/project-core.mjs';

const approx = (a, b, eps = 1e-4, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b} (eps=${eps})`);
const approxVec = (a, b, eps = 1e-4, msg = '') => {
  for (let i = 0; i < 3; i++) approx(a[i], b[i], eps, `${msg}[${i}]`);
};
const approxQuat = (a, b, eps = 1e-4, msg = '') => {
  const d = Math.abs(quatDot(a, b));
  assert.ok(d >= 1 - eps, `${msg}: quat dot=${d}`);
};

function makeRig() {
  return createRig([
    { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'a', name: 'A', parentId: 'root', restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'b', name: 'B', parentId: 'a', restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'c', name: 'C', parentId: 'b', restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'target', name: 'Target', parentId: 'root', restTransform: { position: [1.5, 2.0, 0.2], quaternion: quatFromAxisAngle([0, 1, 0], 0.6), scale: [1, 1, 1] } }
  ]);
}

test('eulerXYZFromQuat round-trips quatFromEulerXYZ accurately', () => {
  for (const [rx, ry, rz] of [[0, 0, 0], [0.3, -0.4, 0.2], [-0.8, 0.5, -0.6], [0.1, Math.PI / 2 - 0.01, -0.2]]) {
    const q = quatFromEulerXYZ(rx, ry, rz);
    const e = eulerXYZFromQuat(q);
    approxQuat(quatFromEulerXYZ(e[0], e[1], e[2]), q, 1e-5, `euler [${rx},${ry},${rz}]`);
  }
});

test('all 10 contract constraint types evaluate cleanly', () => {
  assert.equal(CONSTRAINT_TYPES.length, 10);
  const rig = makeRig();

  // 1. hinge: clamps rotation to Z axis within [0, 0.8]
  {
    const pose = new Map([['a', { position: [0, 1, 0], quaternion: quatFromEulerXYZ(0.5, 0.4, 1.5), scale: [1, 1, 1] }]]);
    const res = evaluateConstraints(rig, pose, [
      { id: 'c_hinge', type: 'hinge', boneId: 'a', params: { axis: [0, 0, 1], min: 0, max: 0.8 }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const e = eulerXYZFromQuat(res.value.poseMap.get('a').quaternion);
    approx(e[0], 0, 1e-3, 'hinge removes X');
    approx(e[1], 0, 1e-3, 'hinge removes Y');
    assert.ok(e[2] <= 0.8 + 1e-3 && e[2] >= -1e-3, `hinge Z=${e[2]}`);
  }

  // 2. swingTwist
  {
    const pose = new Map([['a', { position: [0, 1, 0], quaternion: quatFromEulerXYZ(1.1, 1.2, 0.2), scale: [1, 1, 1] }]]);
    const res = evaluateConstraints(rig, pose, [
      { id: 'c_st', type: 'swingTwist', boneId: 'a', params: { axis: [0, 1, 0], maxSwing: 0.4, minTwist: -0.3, maxTwist: 0.3 }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const swung = quatRotateVec(res.value.poseMap.get('a').quaternion, [0, 1, 0]);
    assert.ok(Math.acos(Math.max(-1, Math.min(1, swung[1]))) <= 0.4 + 1e-3);
  }

  // 3. cone
  {
    const pose = new Map([['a', { position: [0, 1, 0], quaternion: quatFromAxisAngle([0, 0, 1], 1.4), scale: [1, 1, 1] }]]);
    const res = evaluateConstraints(rig, pose, [
      { id: 'c_cone', type: 'cone', boneId: 'a', params: { boneAxis: [0, 1, 0], maxAngle: 0.5 }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const dir = quatRotateVec(res.value.poseMap.get('a').quaternion, [0, 1, 0]);
    approx(Math.acos(Math.max(-1, Math.min(1, dir[1]))), 0.5, 1e-3, 'cone clamp');
  }

  // 4. rotationLimit
  {
    const pose = new Map([['a', { position: [0, 1, 0], quaternion: quatFromEulerXYZ(1.2, -0.9, 0.8), scale: [1, 1, 1] }]]);
    const res = evaluateConstraints(rig, pose, [
      { id: 'c_rl', type: 'rotationLimit', boneId: 'a', params: { minX: -0.4, maxX: 0.4, minY: -0.3, maxY: 0.3, minZ: -0.2, maxZ: 0.2 }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const e = eulerXYZFromQuat(res.value.poseMap.get('a').quaternion);
    assert.ok(e[0] <= 0.4 + 1e-3 && e[1] >= -0.3 - 1e-3 && e[2] <= 0.2 + 1e-3);
  }

  // 5. translationLimit
  {
    const pose = new Map([['a', { position: [2, 3, -5], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }]]);
    const res = evaluateConstraints(rig, pose, [
      { id: 'c_tl', type: 'translationLimit', boneId: 'a', params: { min: [-0.5, -0.2, -0.5], max: [0.5, 0.2, 0.5], relative: true }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    approxVec(res.value.poseMap.get('a').position, [0.5, 1.2, -0.5], 1e-5, 'translationLimit');
  }

  // 6. aim
  {
    const res = evaluateConstraints(rig, new Map(), [
      { id: 'c_aim', type: 'aim', boneId: 'a', targetBoneId: 'target', params: { aimAxis: [0, 1, 0] }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const dir = quatRotateVec(res.value.poseMap.get('a').quaternion, [0, 1, 0]);
    const expectedLen = Math.hypot(1.5, 1.0, 0.2);
    approxVec(dir, [1.5 / expectedLen, 1.0 / expectedLen, 0.2 / expectedLen], 1e-3, 'aim points at target');
  }

  // 7. copyTransform
  {
    const res = evaluateConstraints(rig, new Map(), [
      { id: 'c_copy', type: 'copyTransform', boneId: 'b', targetBoneId: 'target', params: { space: 'world', mask: { position: true, rotation: true, scale: false } }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const wm = res.value.worldMatrices;
    const bPos = transformPoint(wm[rig.boneIndexById.get('b')], [0, 0, 0]);
    approxVec(bPos, [1.5, 2.0, 0.2], 1e-3, 'copyTransform pos');
  }

  // 8. parent (Child Of with maintainOffset)
  {
    const pose = new Map([['target', { position: [2.5, 2.0, 0.2], quaternion: quatFromAxisAngle([0, 1, 0], 0.6), scale: [1, 1, 1] }]]);
    const res = evaluateConstraints(rig, pose, [
      { id: 'c_parent', type: 'parent', boneId: 'c', targetBoneId: 'target', params: { maintainOffset: true }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const cPos = transformPoint(res.value.worldMatrices[rig.boneIndexById.get('c')], [0, 0, 0]);
    approxVec(cPos, [1.0, 3.0, 0.0], 1e-3, 'parent moved c by target delta (+1 in X)');
  }

  // 9. ik
  {
    const res = evaluateConstraints(rig, new Map(), [
      { id: 'c_ik', type: 'ik', boneId: 'c', targetBoneId: 'target', params: { chainLength: 3, solver: 'two-bone' }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const cPos = transformPoint(res.value.worldMatrices[rig.boneIndexById.get('c')], [0, 0, 0]);
    approxVec(cPos, [1.5, 2.0, 0.2], 1e-2, 'ik constraint reaches target');
  }

  // 10. stretchTo (with volume preservation)
  {
    const res = evaluateConstraints(rig, new Map(), [
      { id: 'c_str', type: 'stretchTo', boneId: 'a', targetBoneId: 'target', params: { stretchAxis: [0, 1, 0], restLength: 1, volumePreserve: true }, enabled: true, influence: 1 }
    ]);
    assert.equal(res.ok, true);
    const s = res.value.poseMap.get('a').scale;
    const expectedScale = Math.hypot(1.5, 1.0, 0.2);
    approx(s[1], expectedScale, 1e-3, 'stretchTo Y scale');
    approx(s[0] * s[1] * s[2], 1, 1e-3, 'stretchTo volume preserved');
  }
});

test('simultaneous stacked constraints and influence blending work deterministically', () => {
  const rig = makeRig();
  const pose = new Map([['a', { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }]]);
  const res = evaluateConstraints(rig, pose, [
    { id: 'c1', type: 'copyTransform', boneId: 'a', targetBoneId: 'target', params: { space: 'world', mask: { position: true, rotation: false, scale: false } }, enabled: true, influence: 0.5 },
    { id: 'c2', type: 'translationLimit', boneId: 'a', params: { min: [-10, -10, -10], max: [0.4, 10, 10], relative: true }, enabled: true, influence: 1 }
  ]);
  assert.equal(res.ok, true);
  // 0.5 copy from [1.5,2,0.2] -> [0.75, 1.5, 0.1], then limit X <= 0.4 -> [0.4, 1.5, 0.1]
  approxVec(res.value.poseMap.get('a').position, [0.4, 1.5, 0.1], 1e-4, 'stacked copy+limit');
});

test('cycle detection flags direct and indirect cycles and topological order sorts dependencies first', () => {
  const rig = makeRig();
  const cyclic = [
    { id: 'ab', type: 'aim', boneId: 'a', targetBoneId: 'b', enabled: true, influence: 1 },
    { id: 'bc', type: 'copyTransform', boneId: 'b', targetBoneId: 'c', enabled: true, influence: 1 },
    { id: 'ca', type: 'parent', boneId: 'c', targetBoneId: 'a', enabled: true, influence: 1 }
  ];
  const cycles = detectConstraintCycles(rig, cyclic);
  assert.ok(cycles.length >= 1, 'must detect 3-node cycle');
  assert.equal(evaluateConstraints(rig, new Map(), cyclic).ok, false);

  const acyclic = [
    { id: 'c_aim', type: 'aim', boneId: 'b', targetBoneId: 'c', enabled: true, influence: 1 },
    { id: 'c_copy', type: 'copyTransform', boneId: 'c', targetBoneId: 'target', enabled: true, influence: 1 }
  ];
  assert.equal(detectConstraintCycles(rig, acyclic).length, 0);
  const order = topologicalSolveOrder(rig, acyclic);
  assert.equal(order.ok, true);
  const ids = order.value.map((c) => c.id);
  assert.ok(ids.indexOf('c_copy') < ids.indexOf('c_aim'), 'c_copy must solve before c_aim');
});

test('bakeConstraintsToTracks produces constraint-free tracks matching live constrained poses and persists in v5', () => {
  const rig = makeRig();
  const tracks = [
    {
      objectId: 'target',
      keyframes: [
        { time: 0, transform: { position: [1.0, 2.0, 0.0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { time: 0.5, transform: { position: [1.5, 2.2, 0.4], quaternion: quatFromAxisAngle([0, 1, 0], 0.5), scale: [1, 1, 1] } }
      ]
    }
  ];
  const constraints = [
    { id: 'arm_ik', type: 'ik', boneId: 'c', targetBoneId: 'target', params: { chainLength: 3, solver: 'two-bone' }, enabled: true, influence: 1 }
  ];

  const baked = bakeConstraintsToTracks(rig, tracks, constraints, { startTime: 0, endTime: 0.5, fps: 10 });
  assert.equal(baked.ok, true);
  assert.equal(baked.value.frameCount, 6);
  assert.ok(baked.value.maxResidual < 1e-3, `maxResidual=${baked.value.maxResidual}`);

  // Verify baked FK playback at t=0.25 matches live constrained pose
  const livePose = new Map(sampleRigPose(rig, tracks, 0.25).map((p) => [p.boneId, p.transform]));
  const liveRes = evaluateConstraints(rig, livePose, constraints);
  const bakedPose = new Map(sampleRigPose(rig, baked.value.tracks, 0.25).map((p) => [p.boneId, p.transform]));
  const bakedWorld = worldPoseMatrices(rig, bakedPose);
  const cIdx = rig.boneIndexById.get('c');
  approxVec(
    transformPoint(bakedWorld[cIdx], [0, 0, 0]),
    transformPoint(liveRes.value.worldMatrices[cIdx], [0, 0, 0]),
    0.05,
    'baked vs live midpoint'
  );

  // Persist constraints in project-core.mjs v5
  const ext = createRigExtension({ constraints });
  const proj = createProject({
    name: 'Constraints v5',
    script: 'box(1,1,1)',
    rigs: [{ meshObjectId: 'char', bones: rig.bones, tracks: baked.value.tracks, extension: ext }]
  });
  const round = parseProject(serializeProject(proj));
  assert.equal(round.rigs[0].extension.constraints.length, 1);
  assert.equal(round.rigs[0].extension.constraints[0].type, 'ik');
});
