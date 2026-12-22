import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSkeletonDoc,
  decomposeMatrix,
  mirrorPointX,
  mirrorQuatYZ,
  mirrorTransformYZ,
  mirrorBoneId,
  computeBindMatrices,
  createBone,
  createBranchChain,
  deleteBone,
  renameBone,
  reparentBone,
  duplicateBoneSubtree,
  mirrorBoneSubtree,
  setRestPose,
  setAttachmentPoint,
  removeAttachmentPoint,
  getAttachmentPoints,
  remapAnimationTracks,
  createUndoStack,
  exportSkeletonSnapshot
} from '../app/src/main/assets/js/skeleton-edit.mjs';
import {
  composeMatrix,
  multiply,
  transformPoint,
  worldRestMatrices,
  worldPoseMatrices,
  quatFromAxisAngle,
  quatFromEulerXYZ,
  quatRotateVec,
  quatDot,
  createRigExtension,
  validateRigExtension,
  validateSkinBinding
} from '../app/src/main/assets/js/rig-contract.mjs';
import { createRig, sampleRigPose } from '../app/src/main/assets/js/rigging-core.mjs';
import { createProject, serializeProject, parseProject } from '../app/src/main/assets/js/project-core.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

function approx(a, b, eps = 1e-5, label = '') {
  assert.ok(Math.abs(a - b) <= eps, `${label} expected ${a} ≈ ${b} (diff=${Math.abs(a - b)}, eps=${eps})`);
}

function approxVec(a, b, eps = 1e-5, label = '') {
  assert.equal(a.length, b.length, `${label} length`);
  for (let i = 0; i < a.length; i++) approx(a[i], b[i], eps, `${label}[${i}]`);
}

function approxQuat(a, b, eps = 1e-5, label = '') {
  const dot = Math.abs(quatDot(a, b));
  assert.ok(dot >= 1 - eps, `${label} quat dot=${dot} (${a} vs ${b})`);
}

function approxMat(a, b, eps = 1e-5, label = '') {
  for (let i = 0; i < 16; i++) approx(a[i], b[i], eps, `${label}[${i}]`);
}

function makeIdentityMat() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSampleDoc() {
  const fixtures = getGap5Fixtures();
  const fx = fixtures.organicHumanoidA;
  return createSkeletonDoc({
    rig: fx.rig,
    extension: createRigExtension({
      boneMeta: {
        'shoulder.L': { side: 'L', tags: ['arm'] },
        'elbow.L': { side: 'L', tags: ['arm'] },
        'hand.L': { side: 'L', tags: ['arm', 'end'] },
        head: { side: 'C', tags: ['head'] }
      },
      constraints: [
        {
          id: 'elbow_hinge_L',
          type: 'hinge',
          boneId: 'elbow.L',
          params: { axis: [0, 0, 1], min: 0, max: 2.3 },
          enabled: true,
          influence: 1
        },
        {
          id: 'hand_copy_head',
          type: 'copyTransform',
          boneId: 'hand.L',
          targetBoneId: 'head',
          params: {},
          enabled: true,
          influence: 0.5
        }
      ],
      landmarks: { head: [0, 1.68, 0], 'hand.L': [0.74, 1.44, 0] }
    }),
    tracks: [
      {
        objectId: 'elbow.L',
        keyframes: [
          { time: 0, transform: { position: [0.27, 0, 0], quaternion: quatFromAxisAngle([0, 0, 1], 0.3), scale: [1, 1, 1] } },
          { time: 1, transform: { position: [0.27, 0, 0], quaternion: quatFromAxisAngle([0, 0, 1], 0.9), scale: [1, 1, 1] } }
        ]
      }
    ],
    binding: fx.binding
  });
}

test('decomposeMatrix round-trips TRS including arbitrary rotations and scales', () => {
  const cases = [
    { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
    { position: [1.5, -2.25, 3.75], quaternion: quatFromEulerXYZ(0.3, -1.1, 0.7), scale: [1, 1, 1] },
    { position: [-4, 0.5, 2], quaternion: quatFromAxisAngle([1, 2, -1], 2.1), scale: [2, 0.5, 1.5] },
    { position: [0, 1, 0], quaternion: quatFromAxisAngle([0, 1, 0], Math.PI), scale: [1, 1, 1] }
  ];
  for (const tr of cases) {
    const m = composeMatrix(tr);
    const out = decomposeMatrix(m);
    approxVec(out.position, tr.position, 1e-5, 'pos');
    approxQuat(out.quaternion, tr.quaternion, 1e-5, 'quat');
    approxVec(out.scale, tr.scale, 1e-5, 'scale');
  }
  assert.throws(() => decomposeMatrix(composeMatrix({ scale: [0, 1, 1] })), RangeError);
});

test('mirror helpers reflect points, quaternions, and bone IDs across YZ plane', () => {
  assert.deepEqual(mirrorPointX([1.2, 3.4, -5.6]), [-1.2, 3.4, -5.6]);
  const q = quatFromAxisAngle([0, 0, 1], Math.PI / 2);
  const mq = mirrorQuatYZ(q);
  const rotated = quatRotateVec(mq, mirrorPointX([1, 0, 0]));
  const expected = mirrorPointX(quatRotateVec(q, [1, 0, 0]));
  approxVec(rotated, expected, 1e-6, 'mirror Z rot');

  const tr = { position: [0.3, 1.2, -0.4], quaternion: quatFromEulerXYZ(0.2, 0.5, -0.3), scale: [1, 2, 3] };
  const mtr = mirrorTransformYZ(tr);
  approxVec(mtr.position, [-0.3, 1.2, -0.4], 1e-6, 'mirror pos');
  approxVec(mtr.scale, [1, 2, 3], 1e-6, 'mirror scale');

  assert.equal(mirrorBoneId('arm.L'), 'arm.R');
  assert.equal(mirrorBoneId('arm.R'), 'arm.L');
  assert.equal(mirrorBoneId('arm_L'), 'arm_R');
  assert.equal(mirrorBoneId('LeftArm'), 'RightArm');
  assert.equal(mirrorBoneId('left_hand'), 'right_hand');
  assert.equal(mirrorBoneId('spine'), 'spine_mirrored');
});

test('createBone and createBranchChain add bones purely with valid bind matrices', () => {
  const doc = makeSampleDoc();
  const origCount = doc.rig.bones.length;

  const created = createBone(doc, {
    id: 'tail_1',
    name: 'Tail 1',
    parentId: 'hips',
    worldTransform: { position: [0, 0.9, -0.3], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
    meta: { side: 'C', tags: ['tail', 'appendage'] },
    attachment: { name: 'TailSocket', position: [0, 0, -0.05], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }
  });
  assert.equal(created.ok, true);
  assert.equal(doc.rig.bones.length, origCount, 'input doc must not mutate');
  assert.equal(created.value.rig.bones.length, origCount + 1);

  const world = worldRestMatrices(created.value.rig);
  const idx = created.value.rig.boneIndexById.get('tail_1');
  approxVec([world[idx][12], world[idx][13], world[idx][14]], [0, 0.9, -0.3], 1e-5, 'tail_1 world');
  assert.equal(validateRigExtension(created.value.rig, created.value.extension).ok, true);

  // Branch chain: 3 segments extending backward
  const chained = createBranchChain(created.value, {
    parentId: 'tail_1',
    prefix: 'tail_seg',
    count: 3,
    offset: [0, -0.05, -0.25],
    side: 'C',
    tags: ['tail']
  });
  assert.equal(chained.ok, true);
  assert.equal(chained.value.rig.bones.length, origCount + 4);
  const bind = computeBindMatrices(chained.value.rig);
  for (let i = 0; i < bind.boneIds.length; i++) {
    approxMat(multiply(bind.worldRest[i], bind.inverseBind[i]), makeIdentityMat(), 1e-4, `ibm[${bind.boneIds[i]}]`);
  }

  // Reject duplicate ID
  assert.equal(createBone(created.value, { id: 'tail_1', parentId: 'hips' }).ok, false);
  // Reject missing parent
  assert.equal(createBone(doc, { id: 'bad', parentId: 'nonexistent' }).ok, false);
  // Reject zero scale
  assert.equal(createBone(doc, { id: 'bad_scale', parentId: 'hips', restTransform: { scale: [0, 1, 1] } }).ok, false);
  // Reject >256 internal app bone cap
  const bigChain = createBranchChain(doc, { parentId: 'hips', prefix: 'overflow', count: 250, offset: [0, 0.1, 0] });
  assert.equal(bigChain.ok, false);
  assert.match(bigChain.issues[0].message, /256/);
  assert.match(bigChain.issues[0].message, /internal/i);
});

test('renameBone changes display name only and preserves stable IDs, tracks, constraints, and weights', () => {
  const doc = makeSampleDoc();
  const res = renameBone(doc, { boneId: 'elbow.L', name: 'Forearm Upper L' });
  assert.equal(res.ok, true);
  const bone = res.value.rig.bones.find((b) => b.id === 'elbow.L');
  assert.equal(bone.name, 'Forearm Upper L');
  assert.equal(bone.id, 'elbow.L');
  assert.equal(doc.rig.bones.find((b) => b.id === 'elbow.L').name, 'LeftElbow');
  assert.equal(res.value.tracks.some((t) => t.objectId === 'elbow.L'), true);
  assert.equal(res.value.extension.constraints.some((c) => c.boneId === 'elbow.L'), true);
  assert.equal(validateSkinBinding(res.value.binding, res.value.rig).ok, true);
  assert.equal(renameBone(doc, { boneId: 'missing', name: 'X' }).ok, false);
  assert.equal(renameBone(doc, { boneId: 'elbow.L', name: '   ' }).ok, false);
});

test('reparentBone preserves world rest pose, remaps animation tracks, and rejects cycles', () => {
  // First rotate chest so reparenting shoulder.L to hips has a non-trivial frame change!
  const base = makeSampleDoc();
  const tilted = setRestPose(base, {
    boneId: 'chest',
    restTransform: {
      position: base.rig.bones.find((b) => b.id === 'chest').restTransform.position,
      quaternion: quatFromEulerXYZ(0.25, -0.35, 0.15),
      scale: [1, 1, 1]
    },
    preserveChildrenWorld: false,
    animationPolicy: 'keep-local'
  });
  assert.equal(tilted.ok, true);
  const before = tilted.value;

  const beforeWorld = worldRestMatrices(before.rig);
  const shoulderIdx = before.rig.boneIndexById.get('shoulder.L');
  const expectedWorld = beforeWorld[shoulderIdx];

  // Add a track on shoulder.L to test animation preservation across reparent
  const withTrack = createSkeletonDoc({
    rig: before.rig,
    extension: before.extension,
    binding: before.binding,
    tracks: [
      {
        objectId: 'shoulder.L',
        keyframes: [
          {
            time: 0,
            transform: {
              position: before.rig.bones[shoulderIdx].restTransform.position,
              quaternion: quatFromAxisAngle([0, 1, 0], 0.4),
              scale: [1, 1, 1]
            }
          }
        ]
      }
    ]
  });

  const beforePose = worldPoseMatrices(
    withTrack.rig,
    new Map(sampleRigPose(withTrack.rig, withTrack.tracks, 0).map((p) => [p.boneId, p.transform]))
  )[shoulderIdx];

  const reparented = reparentBone(withTrack, {
    boneId: 'shoulder.L',
    newParentId: 'hips',
    preserveWorld: true,
    remapAnimation: true
  });
  assert.equal(reparented.ok, true);
  const after = reparented.value;
  assert.equal(after.rig.bones.find((b) => b.id === 'shoulder.L').parentId, 'hips');

  const afterWorld = worldRestMatrices(after.rig);
  const afterIdx = after.rig.boneIndexById.get('shoulder.L');
  approxMat(afterWorld[afterIdx], expectedWorld, 1e-4, 'reparent rest world');

  const afterPose = worldPoseMatrices(
    after.rig,
    new Map(sampleRigPose(after.rig, after.tracks, 0).map((p) => [p.boneId, p.transform]))
  )[afterIdx];
  approxMat(afterPose, beforePose, 1e-4, 'reparent animated world');

  // Cycle rejected: reparenting chest under its own descendant hand.L
  assert.equal(reparentBone(before, { boneId: 'chest', newParentId: 'hand.L' }).ok, false);
  // Self-parent rejected
  assert.equal(reparentBone(before, { boneId: 'chest', newParentId: 'chest' }).ok, false);
  // Root cannot be reparented under child
  assert.equal(reparentBone(before, { boneId: 'hips', newParentId: 'spine' }).ok, false);
  // Unknown parent rejected
  assert.equal(reparentBone(before, { boneId: 'shoulder.L', newParentId: 'ghost' }).ok, false);
});

test('deleteBone supports reparent-children, delete-subtree, fail, and cleans metadata/weights', () => {
  const doc = makeSampleDoc();
  const beforeWorld = worldRestMatrices(doc.rig);
  const handIdx = doc.rig.boneIndexById.get('hand.L');

  // Reparent-children keeps hand.L at exact same world position & remaps weights
  const rep = deleteBone(doc, { boneId: 'elbow.L', mode: 'reparent-children', remapWeights: true });
  assert.equal(rep.ok, true);
  assert.equal(rep.value.rig.bones.find((b) => b.id === 'elbow.L'), undefined);
  assert.equal(rep.value.rig.bones.find((b) => b.id === 'hand.L').parentId, 'shoulder.L');
  const afterWorld = worldRestMatrices(rep.value.rig);
  const newHandIdx = rep.value.rig.boneIndexById.get('hand.L');
  approxMat(afterWorld[newHandIdx], beforeWorld[handIdx], 1e-4, 'hand.L world after delete elbow.L');
  assert.equal(validateRigExtension(rep.value.rig, rep.value.extension).ok, true);
  assert.equal(validateSkinBinding(rep.value.binding, rep.value.rig).ok, true);
  assert.equal(rep.value.tracks.some((t) => t.objectId === 'elbow.L'), false);
  assert.equal(rep.value.extension.constraints.some((c) => c.boneId === 'elbow.L'), false);

  // delete-subtree removes shoulder.L, elbow.L, hand.L
  const sub = deleteBone(doc, { boneId: 'shoulder.L', mode: 'delete-subtree', remapWeights: true });
  assert.equal(sub.ok, true);
  assert.equal(sub.value.rig.bones.length, doc.rig.bones.length - 3);
  assert.equal(validateRigExtension(sub.value.rig, sub.value.extension).ok, true);
  assert.equal(validateSkinBinding(sub.value.binding, sub.value.rig).ok, true);

  // fail mode refuses deleting bone with children
  assert.equal(deleteBone(doc, { boneId: 'shoulder.L', mode: 'fail' }).ok, false);
  // Deleting root is always rejected
  assert.equal(deleteBone(doc, { boneId: 'hips', mode: 'delete-subtree' }).ok, false);
});

test('duplicateBoneSubtree clones hierarchy, generates unique IDs, clones constraints and tracks', () => {
  const doc = makeSampleDoc();
  const res = duplicateBoneSubtree(doc, {
    boneId: 'shoulder.L',
    parentId: 'spine',
    idSuffix: '_extra',
    transformOffset: [0, -0.22, 0],
    copyMeta: true,
    copyConstraints: true,
    copyAnimation: true
  });
  assert.equal(res.ok, true);
  const after = res.value;
  assert.equal(after.rig.bones.length, doc.rig.bones.length + 3);
  assert.equal(after.rig.bones.find((b) => b.id === 'shoulder.L_extra').parentId, 'spine');
  assert.equal(after.rig.bones.find((b) => b.id === 'elbow.L_extra').parentId, 'shoulder.L_extra');
  assert.equal(after.rig.bones.find((b) => b.id === 'hand.L_extra').parentId, 'elbow.L_extra');
  assert.equal(after.tracks.some((t) => t.objectId === 'elbow.L_extra'), true);
  assert.equal(after.extension.constraints.some((c) => c.boneId === 'elbow.L_extra'), true);
  assert.equal(validateRigExtension(after.rig, after.extension).ok, true);

  // Duplicate again with same suffix auto-disambiguates IDs without collision
  const second = duplicateBoneSubtree(after, { boneId: 'shoulder.L', idSuffix: '_extra' });
  assert.equal(second.ok, true);
  assert.equal(second.value.rig.bones.length, after.rig.bones.length + 3);
});

test('mirrorBoneSubtree mirrors .L limb onto .R side across YZ plane even with rotated parent', () => {
  const doc = createSkeletonDoc({
    rig: createRig([
      { id: 'hips', name: 'Hips', parentId: null, restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'chest', name: 'Chest', parentId: 'hips', restTransform: { position: [0, 0.4, 0], quaternion: quatFromAxisAngle([0, 1, 0], 0.2), scale: [1, 1, 1] } },
      { id: 'arm_u.L', name: 'UpperArm.L', parentId: 'chest', restTransform: { position: [0.25, 0.1, 0.02], quaternion: quatFromEulerXYZ(0.1, 0.2, -0.3), scale: [1, 1, 1] } },
      { id: 'arm_l.L', name: 'LowerArm.L', parentId: 'arm_u.L', restTransform: { position: [0.3, -0.05, 0.04], quaternion: quatFromEulerXYZ(0, 0.4, 0), scale: [1, 1, 1] } }
    ]),
    extension: createRigExtension({
      boneMeta: {
        'arm_u.L': { side: 'L', tags: ['arm'] },
        'arm_l.L': { side: 'L', tags: ['arm'], attachment: { name: 'Bracer.L', position: [0.1, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
      }
    }),
    tracks: [
      {
        objectId: 'arm_l.L',
        keyframes: [{ time: 0, transform: { position: [0.3, -0.05, 0.04], quaternion: quatFromAxisAngle([0, 1, 0], 0.5), scale: [1, 1, 1] } }]
      }
    ]
  });

  const res = mirrorBoneSubtree(doc, { boneId: 'arm_u.L', copyAnimation: true });
  assert.equal(res.ok, true);
  const after = res.value;
  assert.equal(after.rig.bones.length, 6);
  assert.equal(after.extension.boneMeta['arm_u.R'].side, 'R');
  assert.equal(after.extension.boneMeta['arm_l.R'].side, 'R');
  approxVec(after.extension.boneMeta['arm_l.R'].attachment.position, [-0.1, 0, 0], 1e-6, 'mirror attachment pos');
  assert.equal(after.tracks.some((t) => t.objectId === 'arm_l.R'), true);

  const world = worldRestMatrices(after.rig);
  for (const base of ['arm_u', 'arm_l']) {
    const li = after.rig.boneIndexById.get(`${base}.L`);
    const ri = after.rig.boneIndexById.get(`${base}.R`);
    const lp = [world[li][12], world[li][13], world[li][14]];
    const rp = [world[ri][12], world[ri][13], world[ri][14]];
    approxVec(rp, mirrorPointX(lp), 1e-4, `mirror world pos ${base}`);
  }
  assert.equal(validateRigExtension(after.rig, after.extension).ok, true);
});

test('setRestPose supports preserveChildrenWorld and animation retarget-delta', () => {
  const doc = makeSampleDoc();
  const beforeWorld = worldRestMatrices(doc.rig);
  const elbowIdx = doc.rig.boneIndexById.get('elbow.L');
  const handIdx = doc.rig.boneIndexById.get('hand.L');
  const beforeHandWorld = beforeWorld[handIdx];

  const poseBefore = worldPoseMatrices(
    doc.rig,
    new Map(sampleRigPose(doc.rig, doc.tracks, 0).map((p) => [p.boneId, p.transform]))
  )[handIdx];

  const newElbowRot = quatFromAxisAngle([0, 0, 1], 0.25);
  const res = setRestPose(doc, {
    boneId: 'elbow.L',
    restTransform: {
      position: doc.rig.bones[elbowIdx].restTransform.position,
      quaternion: newElbowRot,
      scale: [1, 1, 1]
    },
    preserveChildrenWorld: true,
    animationPolicy: 'retarget-delta'
  });
  assert.equal(res.ok, true);
  const after = res.value;
  const afterWorld = worldRestMatrices(after.rig);
  const afterHandIdx = after.rig.boneIndexById.get('hand.L');
  approxMat(afterWorld[afterHandIdx], beforeHandWorld, 1e-4, 'hand.L world preserved on elbow rest edit');

  // With preserveChildrenWorld + retarget-delta, hand world pose at t=0 should be unchanged!
  const poseAfter = worldPoseMatrices(
    after.rig,
    new Map(sampleRigPose(after.rig, after.tracks, 0).map((p) => [p.boneId, p.transform]))
  )[afterHandIdx];
  approxMat(poseAfter, poseBefore, 1e-4, 'animated hand.L world preserved via retarget-delta');
});

test('attachment points CRUD, undo/redo stack, and project-core v5 round-trip + legacy v4 migration', () => {
  const doc = makeSampleDoc();
  const undo = createUndoStack(doc, 16);

  const attached = setAttachmentPoint(undo.current(), {
    boneId: 'hand.L',
    attachment: {
      name: 'WeaponSocket',
      position: [0.05, -0.02, 0.01],
      quaternion: quatFromAxisAngle([0, 1, 0], 0.5),
      scale: [1, 1, 1],
      tags: ['socket', 'weapon']
    }
  });
  assert.equal(attached.ok, true);
  undo.push(attached.value);
  assert.equal(undo.canUndo(), true);

  const list = getAttachmentPoints(undo.current());
  assert.equal(list.length, 1);
  assert.equal(list[0].attachment.name, 'WeaponSocket');
  assert.equal(list[0].worldMatrix.length, 16);

  // Export & round-trip via project-core.mjs v5
  const snap = exportSkeletonSnapshot(undo.current());
  const project = createProject({
    name: 'Skeleton Edit Test',
    script: 'box(1, 1, 1)',
    rigs: [{ meshObjectId: 'hero', bones: snap.bones, tracks: snap.tracks, extension: snap.extension }]
  });
  const reopened = parseProject(serializeProject(project));
  assert.equal(reopened.version, 5);
  assert.equal(reopened.rigs[0].extension.boneMeta['hand.L'].attachment.name, 'WeaponSocket');
  assert.equal(reopened.rigs[0].extension.constraints.length, 2);

  // Legacy v4 save drops extension cleanly without throwing
  const v4 = JSON.parse(serializeProject(project));
  v4.version = 4;
  const migrated = parseProject(v4);
  assert.equal(migrated.version, 5);
  assert.equal(migrated.rigs[0].extension, undefined);
  assert.equal(migrated.rigs[0].bones.length, doc.rig.bones.length);

  // Remove attachment and undo/redo
  const removed = removeAttachmentPoint(undo.current(), { boneId: 'hand.L' });
  assert.equal(removed.ok, true);
  undo.push(removed.value);
  assert.equal(getAttachmentPoints(undo.current()).length, 0);
  undo.undo();
  assert.equal(getAttachmentPoints(undo.current()).length, 1);
  undo.undo();
  assert.equal(getAttachmentPoints(undo.current()).length, 0);
  undo.redo();
  assert.equal(getAttachmentPoints(undo.current()).length, 1);
});

test('remapAnimationTracks handles explicit ID maps and invalid input', () => {
  const doc = makeSampleDoc();
  const remapped = remapAnimationTracks(doc.rig, doc.rig, doc.tracks, {
    idMap: { 'elbow.L': 'elbow.R' }
  });
  assert.equal(remapped.ok, true);
  assert.equal(remapped.value[0].objectId, 'elbow.R');
  const bad = remapAnimationTracks(doc.rig, doc.rig, doc.tracks, {
    idMap: { 'elbow.L': 'missing_bone' }
  });
  assert.equal(bad.ok, false);
});

test('all Gap 5 archetypes load into skeleton doc and satisfy bind matrix invariants', () => {
  const fixtures = getGap5Fixtures();
  for (const [name, fx] of Object.entries(fixtures)) {
    const doc = createSkeletonDoc({ rig: fx.rig, extension: fx.extension, binding: fx.binding });
    const bind = computeBindMatrices(doc.rig);
    for (let i = 0; i < bind.boneIds.length; i++) {
      approxMat(multiply(bind.worldRest[i], bind.inverseBind[i]), makeIdentityMat(), 1e-4, `${name}.${bind.boneIds[i]}`);
    }
    const worldP = transformPoint(bind.worldRest[0], [0, 0, 0]);
    const back = transformPoint(bind.inverseBind[0], worldP);
    approxVec(back, [0, 0, 0], 1e-4, `${name}.rootRoundTrip`);
  }
});

test('seeded randomized skeleton editing fuzz maintains invariants across 500 ops', () => {
  const rng = seededRng(0x5C017A04);
  let doc = createSkeletonDoc({
    rig: createRig([
      { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'spine', name: 'Spine', parentId: 'root', restTransform: { position: [0, 0.4, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
    ])
  });
  let successes = 0;
  for (let step = 0; step < 500; step++) {
    const bones = doc.rig.bones;
    const pick = () => bones[Math.floor(rng() * bones.length)].id;
    const op = rng();
    const prevCount = bones.length;
    let res;
    if (op < 0.35 && bones.length < 40) {
      res = createBone(doc, {
        id: `b_${step}`,
        name: `Bone ${step}`,
        parentId: pick(),
        restTransform: {
          position: [(rng() - 0.5) * 0.6, (rng() - 0.5) * 0.6, (rng() - 0.5) * 0.6],
          quaternion: quatFromEulerXYZ((rng() - 0.5), (rng() - 0.5), (rng() - 0.5)),
          scale: [1, 1, 1]
        }
      });
    } else if (op < 0.55 && bones.length > 3) {
      res = reparentBone(doc, { boneId: pick(), newParentId: pick(), preserveWorld: true });
    } else if (op < 0.70) {
      res = renameBone(doc, { boneId: pick(), name: `Renamed_${step}` });
    } else if (op < 0.85 && bones.length > 2) {
      res = deleteBone(doc, { boneId: pick(), mode: rng() < 0.5 ? 'reparent-children' : 'delete-subtree' });
    } else {
      res = setRestPose(doc, {
        boneId: pick(),
        restTransform: {
          position: [(rng() - 0.5) * 0.5, (rng() - 0.5) * 0.5, (rng() - 0.5) * 0.5],
          quaternion: quatFromEulerXYZ((rng() - 0.5) * 0.5, (rng() - 0.5) * 0.5, (rng() - 0.5) * 0.5),
          scale: [1, 1, 1]
        },
        preserveChildrenWorld: true
      });
    }
    assert.equal(doc.rig.bones.length, prevCount, 'input doc length unchanged');
    if (res.ok) {
      successes++;
      doc = res.value;
      const roots = doc.rig.bones.filter((b) => b.parentId === null);
      assert.equal(roots.length, 1);
      assert.equal(validateRigExtension(doc.rig, doc.extension).ok, true);
      const bind = computeBindMatrices(doc.rig);
      for (let i = 0; i < bind.boneIds.length; i++) {
        approxMat(multiply(bind.worldRest[i], bind.inverseBind[i]), makeIdentityMat(), 1e-3, `fuzz@${step}.${bind.boneIds[i]}`);
      }
    }
  }
  assert.ok(successes > 200, `Expected >200 successful fuzz ops, got ${successes}`);
});
