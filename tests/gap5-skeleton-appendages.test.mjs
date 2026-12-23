import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSkeletonDoc,
  resolveMultiRoot,
  addAppendage,
  computeAppendageSolveOrder,
  computeBindMatrices,
  exportSkeletonSnapshot
} from '../app/src/main/assets/js/skeleton-edit.mjs';
import { evaluateConstraints, detectConstraintCycles } from '../app/src/main/assets/js/constraints.mjs';
import {
  multiply,
  worldRestMatrices,
  validateRigExtension
} from '../app/src/main/assets/js/rig-contract.mjs';
import { createProject, serializeProject, parseProject } from '../app/src/main/assets/js/project-core.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

const approx = (a, b, eps = 1e-4, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
const approxVec = (a, b, eps = 1e-4, msg = '') => {
  for (let i = 0; i < 3; i++) approx(a[i], b[i], eps, `${msg}[${i}]`);
};

test('resolveMultiRoot handles wrap-root, select-primary, and reject strategies explicitly', () => {
  const { multiRootCandidate } = getGap5Fixtures();
  const raw = multiRootCandidate.rawBones;
  assert.equal(raw.filter((b) => b.parentId === null).length, 2);

  // reject
  const rejected = resolveMultiRoot(raw, { strategy: 'reject' });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.issues[0].code, 'MULTI_ROOT_REJECTED');
  assert.match(rejected.issues[0].message, /body_root/);
  assert.match(rejected.issues[0].message, /turret_root/);

  // wrap-root preserves world positions of both original roots
  const wrapped = resolveMultiRoot(raw, { strategy: 'wrap-root', rootId: 'scene_root' });
  assert.equal(wrapped.ok, true);
  assert.equal(wrapped.value.rig.rootId, 'scene_root');
  assert.equal(wrapped.value.rig.bones.length, raw.length + 1);
  const wMats = worldRestMatrices(wrapped.value.rig);
  const bodyIdx = wrapped.value.rig.boneIndexById.get('body_root');
  const turretIdx = wrapped.value.rig.boneIndexById.get('turret_root');
  approxVec([wMats[bodyIdx][12], wMats[bodyIdx][13], wMats[bodyIdx][14]], [0, 1, 0], 1e-4, 'wrapped body');
  approxVec([wMats[turretIdx][12], wMats[turretIdx][13], wMats[turretIdx][14]], [0.8, 1.2, 0], 1e-4, 'wrapped turret');

  // select-primary keeps chosen root and reparents secondary roots while preserving world pos
  const selected = resolveMultiRoot(raw, { strategy: 'select-primary', primaryRootId: 'body_root' });
  assert.equal(selected.ok, true);
  assert.equal(selected.value.rig.rootId, 'body_root');
  assert.equal(selected.value.rig.bones.length, raw.length);
  const sMats = worldRestMatrices(selected.value.rig);
  const stIdx = selected.value.rig.boneIndexById.get('turret_root');
  approxVec([sMats[stIdx][12], sMats[stIdx][13], sMats[stIdx][14]], [0.8, 1.2, 0], 1e-4, 'selected turret');

  // Invalid strategy rejected
  assert.equal(resolveMultiRoot(raw, { strategy: 'unknown' }).ok, false);
});

test('addAppendage attaches extra arms, legs, tails, wings, jaws, and tentacles with mirror & constraints', () => {
  const { sixArmedMonster, wingedTailedCreature } = getGap5Fixtures();
  let doc = createSkeletonDoc({ rig: sixArmedMonster.rig, extension: sixArmedMonster.extension });
  const baseCount = doc.rig.bones.length;

  // Extra mirrored pair of arms (making 8 arms total!)
  const extraArms = addAppendage(doc, {
    kind: 'arm',
    idPrefix: 'arm4',
    parentId: 'chest',
    side: 'L',
    mirror: true,
    segments: 3,
    length: 0.75,
    direction: [1, -0.1, 0],
    worldStart: [0.25, 1.65, 0.08],
    addConstraints: true
  });
  assert.equal(extraArms.ok, true);
  doc = extraArms.value;
  assert.equal(doc.rig.bones.length, baseCount + 6);
  assert.equal(doc.extension.boneMeta['arm4_1.L'].side, 'L');
  assert.equal(doc.extension.boneMeta['arm4_1.R'].side, 'R');
  assert.ok(doc.extension.boneMeta['arm4_1.L'].tags.includes('appendage'));
  assert.ok(doc.extension.boneMeta['arm4_1.L'].tags.includes('arm'));
  assert.ok(doc.extension.constraints.length >= 2);
  assert.equal(validateRigExtension(doc.rig, doc.extension).ok, true);

  // Add jaw + tail + long flexible tentacle + wing
  const jaw = addAppendage(doc, {
    kind: 'jaw',
    idPrefix: 'jaw',
    parentId: 'head',
    segments: 1,
    length: 0.2,
    direction: [0, -0.3, 1],
    addConstraints: true
  });
  assert.equal(jaw.ok, true);
  doc = jaw.value;

  const tail = addAppendage(doc, {
    kind: 'tail',
    idPrefix: 'tail',
    parentId: 'hips',
    segments: 6,
    length: 1.8,
    direction: [0, -0.15, -1],
    addConstraints: true
  });
  assert.equal(tail.ok, true);
  doc = tail.value;

  const tentacle = addAppendage(doc, {
    kind: 'tentacle',
    idPrefix: 'tendril',
    parentId: 'spine',
    side: 'L',
    mirror: true,
    segments: 5,
    length: 1.2,
    direction: [0.7, 0.2, -0.7],
    addConstraints: true
  });
  assert.equal(tentacle.ok, true);
  doc = tentacle.value;

  // Constraints on all added appendages must be cycle-free and evaluate cleanly
  assert.equal(detectConstraintCycles(doc.rig, doc.extension.constraints).length, 0);
  const evalRes = evaluateConstraints(doc.rig, new Map(), doc.extension.constraints);
  assert.equal(evalRes.ok, true);

  // Check bind matrices remain invertible
  const bind = computeBindMatrices(doc.rig);
  for (let i = 0; i < bind.boneIds.length; i++) {
    const prod = multiply(bind.worldRest[i], bind.inverseBind[i]);
    for (let k = 0; k < 16; k++) approx(prod[k], k % 5 === 0 ? 1 : 0, 1e-3, `ibm[${bind.boneIds[i]}][${k}]`);
  }

  // Deterministic solve order groups root -> spine/torso -> limbs -> appendages
  const order = computeAppendageSolveOrder(doc);
  assert.equal(order.ok, true);
  assert.equal(order.value.boneOrder[0], 'hips');
  assert.equal(order.value.boneOrder.length, doc.rig.bones.length);
  assert.ok(order.value.appendages.length >= 4);

  // Winged creature wing appendage + v5 round-trip
  let wDoc = createSkeletonDoc({ rig: wingedTailedCreature.rig, extension: wingedTailedCreature.extension });
  const extraWing = addAppendage(wDoc, {
    kind: 'wing',
    idPrefix: 'wingB',
    parentId: 'chest',
    side: 'L',
    mirror: true,
    segments: 3,
    length: 1.4,
    direction: [0.9, 0.3, -0.3],
    addConstraints: true
  });
  assert.equal(extraWing.ok, true);
  const snap = exportSkeletonSnapshot(extraWing.value);
  const proj = createProject({
    name: 'MultiLimb v5',
    script: 'box(1,1,1)',
    rigs: [{ meshObjectId: 'creature', bones: snap.bones, tracks: snap.tracks, extension: snap.extension }]
  });
  const reopened = parseProject(serializeProject(proj));
  assert.equal(reopened.version, 5);
  assert.equal(reopened.rigs[0].bones.length, extraWing.value.rig.bones.length);
  assert.equal(reopened.rigs[0].extension.constraints.length, extraWing.value.extension.constraints.length);
});

test('addAppendage rejects invalid kind, parent, segments, and length', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const doc = createSkeletonDoc({ rig: organicHumanoidA.rig });
  assert.equal(addAppendage(doc, { kind: 'laser', parentId: 'chest' }).ok, false);
  assert.equal(addAppendage(doc, { kind: 'arm', parentId: 'ghost' }).ok, false);
  assert.equal(addAppendage(doc, { kind: 'tail', parentId: 'hips', segments: 0 }).ok, false);
  assert.equal(addAppendage(doc, { kind: 'tail', parentId: 'hips', length: -1 }).ok, false);
});

test('G5.05 covers nested appendages, extra legs, mirrored constraint axes, parent-before-child order, and immutability', () => {
  const { organicHumanoidA, multiRootCandidate } = getGap5Fixtures();
  const original = createSkeletonDoc({ rig: organicHumanoidA.rig });
  const beforeJson = JSON.stringify({ bones: original.rig.bones, constraints: original.extension.constraints });

  // Extra mirrored legs with constraints
  const legsRes = addAppendage(original, {
    kind: 'leg',
    idPrefix: 'legExtra',
    parentId: 'hips',
    side: 'L',
    mirror: true,
    segments: 3,
    length: 0.9,
    direction: [0.3, -1, 0],
    addConstraints: true
  });
  assert.equal(legsRes.ok, true);
  // Original doc untouched (pure op)
  assert.equal(JSON.stringify({ bones: original.rig.bones, constraints: original.extension.constraints }), beforeJson);

  // Verify mirrored cone constraint reflects X axis
  const leftCone = legsRes.value.extension.constraints.find((c) => c.boneId === 'legExtra_1.L' && c.type === 'cone');
  const rightCone = legsRes.value.extension.constraints.find((c) => c.boneId === 'legExtra_1.R' && c.type === 'cone');
  assert.ok(leftCone && rightCone);
  approx(rightCone.params.boneAxis[0], -leftCone.params.boneAxis[0], 1e-5, 'mirrored cone axis X');
  approx(rightCone.params.boneAxis[1], leftCone.params.boneAxis[1], 1e-5, 'mirrored cone axis Y');
  approx(rightCone.params.boneAxis[2], leftCone.params.boneAxis[2], 1e-5, 'mirrored cone axis Z');

  // Nested appendage attached to an appendage bone (flexible tip chain on extra leg)
  const nestedRes = addAppendage(legsRes.value, {
    kind: 'chain',
    idPrefix: 'spur',
    parentId: 'legExtra_3.L',
    segments: 4,
    length: 0.6,
    direction: [0.2, -0.5, -0.8],
    addConstraints: true,
    constraints: [
      {
        id: 'spur_aim_parent',
        type: 'copyTransform',
        boneId: 'spur_1',
        targetBoneId: 'legExtra_2.L',
        enabled: true,
        influence: 0.25,
        params: {}
      }
    ]
  });
  assert.equal(nestedRes.ok, true);
  assert.equal(detectConstraintCycles(nestedRes.value.rig, nestedRes.value.extension.constraints).length, 0);
  const evalNested = evaluateConstraints(nestedRes.value.rig, new Map(), nestedRes.value.extension.constraints);
  assert.equal(evalNested.ok, true);

  // Verify strict parent-before-child ordering across the entire skeleton
  const order = computeAppendageSolveOrder(nestedRes.value);
  assert.equal(order.ok, true);
  const indexById = new Map(order.value.boneOrder.map((id, i) => [id, i]));
  for (const b of nestedRes.value.rig.bones) {
    if (b.parentId) {
      assert.ok(indexById.get(b.parentId) < indexById.get(b.id), `parent ${b.parentId} must precede ${b.id}`);
    }
  }

  // Multi-root wrap-root with non-identity rootTransform preserves exact world positions
  const wrappedRot = resolveMultiRoot(multiRootCandidate.rawBones, {
    strategy: 'wrap-root',
    rootId: 'offset_root',
    rootTransform: {
      position: [1, 2, -1],
      quaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
      scale: [1, 1, 1]
    }
  });
  assert.equal(wrappedRot.ok, true);
  const wMats = worldRestMatrices(wrappedRot.value.rig);
  const bodyIdx = wrappedRot.value.rig.boneIndexById.get('body_root');
  const turretIdx = wrappedRot.value.rig.boneIndexById.get('turret_root');
  approxVec([wMats[bodyIdx][12], wMats[bodyIdx][13], wMats[bodyIdx][14]], [0, 1, 0], 1e-4, 'rotated-wrap body');
  approxVec([wMats[turretIdx][12], wMats[turretIdx][13], wMats[turretIdx][14]], [0.8, 1.2, 0], 1e-4, 'rotated-wrap turret');

  // Cycle and missing-parent rejection in resolveMultiRoot
  const cyclic = [
    { id: 'a', name: 'A', parentId: 'b', restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'b', name: 'B', parentId: 'a', restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ];
  assert.equal(resolveMultiRoot(cyclic, { strategy: 'wrap-root' }).ok, false);
  const missingParent = [
    { id: 'a', name: 'A', parentId: 'ghost', restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ];
  assert.equal(resolveMultiRoot(missingParent, { strategy: 'wrap-root' }).ok, false);
});
