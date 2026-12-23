import test from 'node:test';
import assert from 'node:assert/strict';

import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';
import {
  createPhysicsScene,
  validateBakeContract,
  validatePhysicsScene
} from '../app/src/main/assets/js/physics-contract.mjs';
import { quatFromAxisAngle, quatDot, quatLength } from '../app/src/main/assets/js/rig-contract.mjs';
import {
  RAGDOLL_SCHEMA,
  RAGDOLL_STATES,
  RAGDOLL_VERSION,
  assertSingleTransformWriter,
  bakeRagdollToContract,
  blendPoses,
  computePdTorque,
  computePoseMatchVelocities,
  createRagdollController,
  createTimelineAdapter,
  generateRagdollFromRig,
  getBoneWriterOwnership,
  ragdollToPhysicsSceneFragment,
  shouldBodiesCollide,
  validateRagdoll
} from '../app/src/main/assets/js/ragdoll-core.mjs';

const REQUIRED_CREATURES = [
  'organicHumanoidA',
  'organicHumanoidB',
  'quadruped',
  'spider',
  'sixArmedMonster',
  'wingedTailedCreature'
];

// ---------- G7.27: Ragdoll Generation Across All Multi-Creature Fixtures ----------

test('G7.27: generates valid ragdolls for all 6 Gap 5 creature fixtures', () => {
  const fixtures = getGap5Fixtures();

  for (const name of REQUIRED_CREATURES) {
    const fx = fixtures[name];
    assert.ok(fx, `Missing fixture ${name}`);
    const rigBefore = JSON.stringify(fx.rig);

    const ragdoll = generateRagdollFromRig(fx.rig, {
      seed: 4242,
      totalMass: 65
    });

    // Pure / snapshot-safe: input rig untouched.
    assert.equal(JSON.stringify(fx.rig), rigBefore, `Input rig mutated for ${name}`);

    assert.equal(ragdoll.schema, RAGDOLL_SCHEMA);
    assert.equal(ragdoll.version, RAGDOLL_VERSION);
    assert.equal(ragdoll.seed, 4242);

    const valid = validateRagdoll(ragdoll);
    assert.equal(valid.ok, true, `${name} ragdoll invalid: ${JSON.stringify(valid.issues)}`);

    // Preserve stable bone IDs, parent links, and bind/rest transforms.
    assert.deepEqual(
      ragdoll.boneIds,
      fx.rig.bones.map((b) => b.id),
      `${name} boneIds mismatch`
    );
    for (const bone of fx.rig.bones) {
      assert.equal(ragdoll.parentMap[bone.id], bone.parentId ?? null, `${name} parentMap mismatch at ${bone.id}`);
      assert.deepEqual(
        ragdoll.restTransforms[bone.id].position,
        bone.restTransform.position,
        `${name} rest position mismatch at ${bone.id}`
      );
      assert.deepEqual(
        ragdoll.restTransforms[bone.id].quaternion,
        bone.restTransform.quaternion,
        `${name} rest quaternion mismatch at ${bone.id}`
      );
    }

    // Mass distribution normalized and strictly positive/finite.
    assert.ok(Number.isFinite(ragdoll.totalMass));
    assert.ok(Math.abs(ragdoll.totalMass - 65) < 1e-4, `${name} totalMass=${ragdoll.totalMass}`);
    assert.equal(ragdoll.bodies.length, fx.rig.bones.length);
    for (const b of ragdoll.bodies) {
      assert.ok(b.mass > 0 && Number.isFinite(b.mass));
      assert.ok(b.inertia.every((v) => v > 0 && Number.isFinite(v)));
      assert.ok(['capsule', 'box'].includes(b.collider.shape));
      assert.ok(b.collider.size.every((v) => v > 0 && Number.isFinite(v)));
      assert.ok(Math.abs(quatLength(b.collider.orientation) - 1) < 1e-5);
    }

    // Every non-root bone has a parent-child joint (coneTwist or hinge).
    const nonRootCount = fx.rig.bones.filter((b) => b.parentId).length;
    assert.equal(ragdoll.joints.length, nonRootCount, `${name} joint count mismatch`);
    for (const j of ragdoll.joints) {
      assert.ok(j.type === 'coneTwist' || j.type === 'hinge');
      assert.equal(shouldBodiesCollide(ragdoll, j.parentBoneId, j.childBoneId), false, `${name} adjacent bones must not collide`);
      assert.equal(shouldBodiesCollide(ragdoll, j.childBoneId, j.childBoneId), false, `${name} self collision must be false`);
    }

    // Integrates cleanly with shared physics-contract.mjs scene schema.
    const frag = ragdollToPhysicsSceneFragment(ragdoll);
    const scene = createPhysicsScene({ seed: 4242, ...frag });
    assert.equal(validatePhysicsScene(scene).ok, true, `${name} physics scene fragment invalid`);

    // Deterministic output.
    const ragdoll2 = generateRagdollFromRig(fx.rig, { seed: 4242, totalMass: 65 });
    assert.deepEqual(ragdoll2, ragdoll, `${name} generation must be deterministic`);

    // Verify metrics integrity.
    assert.equal(ragdoll.metrics.bodyCount, ragdoll.bodies.length);
    assert.equal(ragdoll.metrics.jointCount, ragdoll.joints.length);
    assert.equal(ragdoll.metrics.coneTwistCount + ragdoll.metrics.hingeCount, ragdoll.joints.length);
    assert.equal(ragdoll.metrics.capsuleCount + ragdoll.metrics.boxCount, ragdoll.bodies.length);
    assert.ok(ragdoll.metrics.excludedPairCount >= nonRootCount);
  }
});

test('G7.27: anatomical mass distribution weights core torso heavier than extremities and respects overrides', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { totalMass: 80 });
  const byBone = new Map(ragdoll.bodies.map((b) => [b.boneId, b]));

  assert.ok(byBone.get('hips').mass > byBone.get('hand.L').mass * 3, 'hips should be much heavier than hand.L');
  assert.ok(byBone.get('chest').mass > byBone.get('foot.R').mass * 2, 'chest should be heavier than foot.R');
  assert.equal(byBone.get('knee.L').parentId, 'hip.L');

  // Joint types match anatomy.
  const jointByChild = new Map(ragdoll.joints.map((j) => [j.childBoneId, j]));
  assert.equal(jointByChild.get('elbow.L').type, 'hinge');
  assert.equal(jointByChild.get('knee.R').type, 'hinge');
  assert.equal(jointByChild.get('shoulder.L').type, 'coneTwist');
  assert.equal(jointByChild.get('head').type, 'coneTwist');

  // Non-adjacent extremities SHOULD collide.
  assert.equal(shouldBodiesCollide(ragdoll, 'hand.L', 'foot.R'), true);
  assert.equal(shouldBodiesCollide(ragdoll, 'head', 'foot.L'), true);

  // Respect massOverrides and jointOverrides.
  const custom = generateRagdollFromRig(organicHumanoidA.rig, {
    totalMass: 80,
    colliderFit: 'box',
    massOverrides: { head: 5.5 },
    jointOverrides: { neck: { type: 'hinge', hingeMin: -0.5, hingeMax: 0.7 } }
  });
  const customHead = custom.bodies.find((b) => b.boneId === 'head');
  assert.equal(customHead.mass, 5.5);
  assert.ok(custom.bodies.every((b) => b.collider.shape === 'box'));
  assert.equal(custom.joints.find((j) => j.childBoneId === 'neck').type, 'hinge');
});

test('G7.27: multi-creature rigs handle spider legs, 6 arms, and wings/tail', () => {
  const fixtures = getGap5Fixtures();

  const spider = generateRagdollFromRig(fixtures.spider.rig, { totalMass: 12 });
  assert.equal(spider.bodies.length, fixtures.spider.rig.bones.length);
  const femurJoints = spider.joints.filter((j) => j.childBoneId.includes('_femur'));
  assert.equal(femurJoints.length, 8);
  assert.ok(femurJoints.every((j) => j.type === 'hinge'));

  const monster = generateRagdollFromRig(fixtures.sixArmedMonster.rig, { totalMass: 180 });
  const elbowJoints = monster.joints.filter((j) => j.childBoneId.includes('_el.'));
  assert.equal(elbowJoints.length, 6);
  assert.ok(elbowJoints.every((j) => j.type === 'hinge'));

  const winged = generateRagdollFromRig(fixtures.wingedTailedCreature.rig, { totalMass: 45 });
  const wingJoints = winged.joints.filter((j) => j.childBoneId.startsWith('wing'));
  const tailJoints = winged.joints.filter((j) => j.childBoneId.startsWith('tail'));
  assert.equal(wingJoints.length, 6);
  assert.equal(tailJoints.length, 6);
  assert.ok(wingJoints.every((j) => j.type === 'coneTwist'));
  assert.ok(tailJoints.every((j) => j.type === 'coneTwist'));
});

test('G7.27: rejects invalid rigs, NaN/Infinity, zero quats, and duplicate bone IDs', () => {
  assert.throws(() => generateRagdollFromRig(null), TypeError);
  assert.throws(() => generateRagdollFromRig({ bones: [] }), TypeError);
  assert.throws(() => generateRagdollFromRig({
    bones: [
      { id: 'a', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 'a', parentId: null, restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
    ]
  }), RangeError);
  assert.throws(() => generateRagdollFromRig({
    bones: [
      { id: 'a', parentId: 'missing', restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
    ]
  }), RangeError);
  assert.throws(() => generateRagdollFromRig({
    bones: [
      { id: 'a', parentId: null, restTransform: { position: [NaN, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
    ]
  }), TypeError);
  assert.throws(() => generateRagdollFromRig({
    bones: [
      { id: 'a', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 0], scale: [1, 1, 1] } }
    ]
  }), RangeError);
  const { organicHumanoidA } = getGap5Fixtures();
  assert.throws(() => generateRagdollFromRig(organicHumanoidA.rig, { totalMass: NaN }), RangeError);
  assert.throws(() => generateRagdollFromRig(organicHumanoidA.rig, { totalMass: Infinity }), RangeError);
  assert.throws(() => generateRagdollFromRig(organicHumanoidA.rig, { totalMass: -10 }), RangeError);
});

// ---------- G7.28: Transitions, Pose Matching, PD Spring, Gap 6 Adapter & Bake ----------

test('G7.28: single-transform-writer state machine enforces full lifecycle without competing writers', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { totalMass: 70 });
  const adapter = createTimelineAdapter(ragdoll, { duration: 4.0, fps: 60, rootVelocity: [1.5, 0, 0] });
  const ctrl = createRagdollController(ragdoll, { blendDuration: 0.1, recoveryDuration: 0.15 });

  assert.equal(ctrl.getMode(), 'animation');
  assert.equal(ctrl.getBlendWeight(), 0);

  // Illegal transition: animation -> recovering must throw.
  assert.throws(() => ctrl.setMode('recovering'), RangeError);
  // Competing writers array must throw.
  assert.throws(() => assertSingleTransformWriter({ hips: ['animation', 'simulation'] }), RangeError);

  const dt = 1 / 60;
  // 1. Animation phase (10 frames)
  for (let i = 0; i < 10; i++) {
    const f = ctrl.step(dt, adapter);
    assert.equal(f.mode, 'animation');
    assert.equal(f.blendWeight, 0);
    assert.ok(Object.values(f.writers).every((w) => w === 'animation'));
  }

  // 2. Trigger ragdoll with blend (blending -> simulation)
  const triggered = ctrl.triggerRagdoll(adapter, { blend: true, poseMatchDt: dt });
  assert.equal(triggered, 'blending');

  // Verify pose matching captured root velocity ~ [1.5, 0, 0].
  const vel = ctrl.getVelocities();
  assert.ok(Math.abs(vel.hips.linear[0] - 1.5) < 0.05, `Expected matched vx~1.5, got ${vel.hips.linear[0]}`);

  let sawBlending = false;
  let sawSimulation = false;
  for (let i = 0; i < 20; i++) {
    const f = ctrl.step(dt, adapter);
    assertSingleTransformWriter(f.writers, ragdoll.boneIds);
    if (f.mode === 'blending') {
      sawBlending = true;
      assert.ok(Object.values(f.writers).every((w) => w === 'blended'));
    } else if (f.mode === 'simulation') {
      sawSimulation = true;
      assert.ok(Object.values(f.writers).every((w) => w === 'simulation'));
    }
  }
  assert.equal(sawBlending, true);
  assert.equal(sawSimulation, true);

  // 3. Snapshot & restore (undo/redo safety)
  const snap = ctrl.snapshot();
  const modeAtSnap = ctrl.getMode();
  const timeAtSnap = ctrl.getTime();
  ctrl.step(dt, adapter);
  ctrl.step(dt, adapter);
  assert.ok(ctrl.getTime() > timeAtSnap);
  ctrl.restore(snap);
  assert.equal(ctrl.getMode(), modeAtSnap);
  assert.equal(ctrl.getTime(), timeAtSnap);

  // 4. Trigger recovery (recovering -> animation)
  assert.equal(ctrl.triggerRecovery(), 'recovering');
  let sawRecovering = false;
  let returnedToAnim = false;
  for (let i = 0; i < 25; i++) {
    const f = ctrl.step(dt, adapter);
    assertSingleTransformWriter(f.writers, ragdoll.boneIds);
    if (f.mode === 'recovering') {
      sawRecovering = true;
      assert.ok(Object.values(f.writers).every((w) => w === 'blended'));
    } else if (f.mode === 'animation') {
      returnedToAnim = true;
      assert.equal(f.blendWeight, 0);
      assert.ok(Object.values(f.writers).every((w) => w === 'animation'));
    }
  }
  assert.equal(sawRecovering, true);
  assert.equal(returnedToAnim, true);

  // Transition history covers full cycle.
  const modes = ctrl.getTransitionHistory().map((t) => t.mode);
  assert.deepEqual(modes, ['animation', 'blending', 'simulation', 'recovering', 'animation']);

  // Verify writer ownership helper for all states.
  for (const st of RAGDOLL_STATES) {
    assertSingleTransformWriter(getBoneWriterOwnership(ragdoll, st), ragdoll.boneIds);
  }
});

test('G7.28: pose matching accurately computes linear and angular velocities', () => {
  const dt = 0.05;
  const q0 = [0, 0, 0, 1];
  const q1 = quatFromAxisAngle([0, 1, 0], 0.2); // 4 rad/s around +Y
  const prev = { root: { position: [1, 2, 3], quaternion: q0, scale: [1, 1, 1] } };
  const curr = { root: { position: [1.25, 1.9, 3.0], quaternion: q1, scale: [1, 1, 1] } };

  const vels = computePoseMatchVelocities(prev, curr, dt);
  assert.ok(Math.abs(vels.root.linear[0] - 5) < 1e-6);
  assert.ok(Math.abs(vels.root.linear[1] + 2) < 1e-6);
  assert.ok(Math.abs(vels.root.linear[2] - 0) < 1e-6);
  assert.ok(Math.abs(vels.root.angular[1] - 4) < 1e-5);

  assert.throws(() => computePoseMatchVelocities(prev, curr, 0), RangeError);
  assert.throws(() => computePoseMatchVelocities(prev, curr, NaN), RangeError);
  assert.throws(() => computePoseMatchVelocities(prev, { root: { position: [Infinity, 0, 0], quaternion: q1 } }, dt), TypeError);
});

test('G7.28: PD spring torque drives toward target and blendPoses slerps cleanly', () => {
  const currentQ = [0, 0, 0, 1];
  const targetQ = quatFromAxisAngle([0, 0, 1], 0.5);
  const torque = computePdTorque(currentQ, targetQ, [0, 0, 0], { stiffness: 100, damping: 10, maxTorque: 500 });
  assert.ok(torque[2] > 40, `Expected strong +Z torque, got ${torque[2]}`);
  assert.ok(Math.abs(torque[0]) < 1e-6 && Math.abs(torque[1]) < 1e-6);

  // Damping opposes angular velocity at target.
  const dampTorque = computePdTorque(targetQ, targetQ, [0, 0, 2], { stiffness: 100, damping: 10, maxTorque: 500 });
  assert.ok(Math.abs(dampTorque[2] + 20) < 1e-5);

  // Clamping respects maxTorque.
  const clamped = computePdTorque(currentQ, quatFromAxisAngle([1, 0, 0], 1.5), [0, 0, 0], { stiffness: 1000, damping: 0, maxTorque: 12 });
  assert.ok(Math.abs(Math.hypot(...clamped) - 12) < 1e-5);

  // blendPoses endpoints & midpoint.
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig);
  const animPose = { hips: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } };
  const simPose = { hips: { position: [2, 1, 0], quaternion: quatFromAxisAngle([0, 1, 0], Math.PI / 2), scale: [1, 1, 1] } };

  const b0 = blendPoses(animPose, simPose, 0, { boneIds: ['hips'] });
  assert.deepEqual(b0.hips.position, [0, 1, 0]);
  const b1 = blendPoses(animPose, simPose, 1, { boneIds: ['hips'] });
  assert.ok(Math.abs(b1.hips.position[0] - 2) < 1e-6);
  const bHalf = blendPoses(animPose, simPose, 0.5, { boneIds: ['hips'] });
  assert.ok(Math.abs(bHalf.hips.position[0] - 1) < 1e-6);
  assert.ok(Math.abs(quatLength(bHalf.hips.quaternion) - 1) < 1e-6);
  assert.throws(() => blendPoses(animPose, simPose, NaN, { boneIds: ['hips'] }), TypeError);
});

test('G7.28: bakeRagdollToContract emits valid Gap 6-compatible skeleton bake with hemisphere continuity', () => {
  const { wingedTailedCreature } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(wingedTailedCreature.rig, { totalMass: 40 });
  const adapter = createTimelineAdapter(ragdoll, { duration: 1.5, fps: 30 });
  const ctrl = createRagdollController(ragdoll, { blendDuration: 0.1, recoveryDuration: 0.1 });

  const dt = 1 / 30;
  for (let i = 0; i < 5; i++) ctrl.step(dt, adapter);
  ctrl.triggerRagdoll(adapter, { blend: true, poseMatchDt: dt });
  for (let i = 0; i < 12; i++) ctrl.step(dt, adapter);
  ctrl.triggerRecovery();
  for (let i = 0; i < 10; i++) ctrl.step(dt, adapter);

  const bake = ctrl.bake({ fps: 30, targetId: 'winged_ragdoll_bake' });
  const valid = validateBakeContract(bake);
  assert.equal(valid.ok, true, `Bake invalid: ${JSON.stringify(valid.issues)}`);
  assert.equal(bake.targetKind, 'skeleton');
  assert.equal(bake.topologyChanging, false);
  assert.equal(bake.space, 'local');
  assert.equal(bake.topologyHash, ragdoll.topologyHash);
  assert.equal(Object.keys(bake.tracks).length, ragdoll.boneIds.length);

  for (const boneId of ragdoll.boneIds) {
    const tr = bake.tracks[boneId];
    assert.equal(tr.times.length, ctrl.getHistory().length);
    for (let i = 1; i < tr.quaternions.length; i++) {
      assert.ok(
        quatDot(tr.quaternions[i - 1], tr.quaternions[i]) >= -1e-6,
        `Quaternion hemisphere discontinuity on ${boneId} at frame ${i}`
      );
    }
  }

  // Topology-changing skeleton bake must be rejected.
  assert.throws(
    () => bakeRagdollToContract(ctrl.getHistory(), ragdoll, { topologyChanging: true }),
    RangeError
  );
});

test('G7.28: active-ragdoll PD drive retains higher posture similarity than passive ragdoll', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { totalMass: 70 });
  const adapter = createTimelineAdapter(ragdoll, { duration: 2.0, fps: 60 });

  const passive = createRagdollController(ragdoll, { activeDriveStrength: 0 });
  const active = createRagdollController(ragdoll, { activeDriveStrength: 1.0, pdStiffness: 180, pdDamping: 22 });

  passive.triggerRagdoll(adapter, { blend: false });
  active.triggerRagdoll(adapter, { blend: false });

  // Inject initial angular velocity kick on spine.
  const pSnap = passive.snapshot();
  pSnap.velocities.spine.angular = [3.5, 0, 2.0];
  passive.restore(pSnap);
  const aSnap = active.snapshot();
  aSnap.velocities.spine.angular = [3.5, 0, 2.0];
  active.restore(aSnap);

  for (let i = 0; i < 30; i++) {
    passive.step(1 / 60, adapter);
    active.step(1 / 60, adapter);
  }

  const targetQ = adapter.sampleWorldPoseAtTime(0.5).spine.quaternion;
  const passiveDot = Math.abs(quatDot(passive.getCurrentWorldPose().spine.quaternion, targetQ));
  const activeDot = Math.abs(quatDot(active.getCurrentWorldPose().spine.quaternion, targetQ));
  assert.ok(activeDot > passiveDot, `Expected activeDot (${activeDot.toFixed(4)}) > passiveDot (${passiveDot.toFixed(4)})`);
});

test('G7.27/G7.28: multi-creature ragdoll metrics summary', () => {
  const fixtures = getGap5Fixtures();
  const rows = [];
  for (const name of REQUIRED_CREATURES) {
    const r = generateRagdollFromRig(fixtures[name].rig, { seed: 1337, totalMass: 70 });
    rows.push({
      creature: name,
      bodies: r.metrics.bodyCount,
      joints: r.metrics.jointCount,
      coneTwist: r.metrics.coneTwistCount,
      hinge: r.metrics.hingeCount,
      capsules: r.metrics.capsuleCount,
      boxes: r.metrics.boxCount,
      excludedPairs: r.metrics.excludedPairCount,
      totalMass: Number(r.metrics.totalMass.toFixed(2))
    });
  }
  assert.equal(rows.length, 6);
  // Emit summary to test log for verification reporting.
  console.log('RAGDOLL_METRICS=' + JSON.stringify(rows));
});

// ---------- Bug 4b: Quantitative Articulated Ragdoll Realism Tests ----------

import {
  quatConjugate as rigQuatConjugate,
  quatMultiply as rigQuatMultiply,
  quatNormalize as rigQuatNormalize,
  quatRotateVec as rigQuatRotateVec
} from '../app/src/main/assets/js/rig-contract.mjs';

function computeMinSurfaceY(ragdoll, worldPose) {
  let minY = Infinity;
  for (const b of ragdoll.bodies) {
    const tr = worldPose[b.boneId];
    if (!tr) continue;
    const off = rigQuatRotateVec(tr.quaternion, b.collider.localOffset);
    const com = [tr.position[0] + off[0], tr.position[1] + off[1], tr.position[2] + off[2]];
    const qCol = rigQuatNormalize(rigQuatMultiply(tr.quaternion, b.collider.orientation));
    if (b.collider.shape === 'capsule') {
      const axis = rigQuatRotateVec(qCol, [0, 1, 0]);
      const h = b.collider.halfHeight;
      const r = b.collider.radius;
      const low = Math.min(com[1] + axis[1] * h, com[1] - axis[1] * h) - r;
      if (low < minY) minY = low;
    } else {
      const [hx, hy, hz] = b.collider.size;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const c = rigQuatRotateVec(qCol, [sx * hx, sy * hy, sz * hz]);
            const y = com[1] + c[1];
            if (y < minY) minY = y;
          }
        }
      }
    }
  }
  return minY;
}

function computeMaxLengthError(ragdoll, worldPose) {
  let maxErr = 0;
  for (const j of ragdoll.joints) {
    const p = worldPose[j.parentBoneId]?.position;
    const c = worldPose[j.childBoneId]?.position;
    if (!p || !c) continue;
    const dist = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
    const err = Math.abs(dist - j.restLength);
    if (err > maxErr) maxErr = err;
  }
  return maxErr;
}

function measureJointLimitsAndAngles(ragdoll, worldPose) {
  const bodyByBone = new Map(ragdoll.bodies.map((b) => [b.boneId, b]));
  let maxAngle = 0;
  let foldedCount = 0;
  let maxLimitViolation = 0;
  let worstJoint = null;

  for (const j of ragdoll.joints) {
    const pb = bodyByBone.get(j.parentBoneId);
    const cb = bodyByBone.get(j.childBoneId);
    const pw = worldPose[j.parentBoneId];
    const cw = worldPose[j.childBoneId];
    if (!pb || !cb || !pw || !cw) continue;

    const qRel0 = rigQuatNormalize(rigQuatMultiply(rigQuatConjugate(pb.restWorld.quaternion), cb.restWorld.quaternion));
    const qRel = rigQuatNormalize(rigQuatMultiply(rigQuatConjugate(pw.quaternion), cw.quaternion));
    let qDev = rigQuatNormalize(rigQuatMultiply(qRel, rigQuatConjugate(qRel0)));
    if (qDev[3] < 0) qDev = [-qDev[0], -qDev[1], -qDev[2], -qDev[3]];

    const sinHalf = Math.hypot(qDev[0], qDev[1], qDev[2]);
    const totalAngle = 2 * Math.atan2(sinHalf, Math.max(-1, Math.min(1, qDev[3])));
    if (totalAngle > maxAngle) maxAngle = totalAngle;
    if (totalAngle > 0.25) foldedCount++;

    const pRestInv = rigQuatConjugate(pb.restWorld.quaternion);
    const axis = rigQuatRotateVec(pRestInv, j.axis);
    const normal = rigQuatRotateVec(pRestInv, j.normal);
    const binormal = [
      axis[1] * normal[2] - axis[2] * normal[1],
      axis[2] * normal[0] - axis[0] * normal[2],
      axis[0] * normal[1] - axis[1] * normal[0]
    ];

    // Swing-twist decomposition: qDev = qSwing * qTwist
    const proj = qDev[0] * axis[0] + qDev[1] * axis[1] + qDev[2] * axis[2];
    const tRaw = [proj * axis[0], proj * axis[1], proj * axis[2], qDev[3]];
    const tLen = Math.hypot(tRaw[0], tRaw[1], tRaw[2], tRaw[3]);
    const qTwist = tLen < 1e-6 ? [0, 0, 0, 1] : [tRaw[0] / tLen, tRaw[1] / tLen, tRaw[2] / tLen, tRaw[3] / tLen];
    let qSwing = rigQuatNormalize(rigQuatMultiply(qDev, rigQuatConjugate(qTwist)));
    if (qSwing[3] < 0) qSwing = [-qSwing[0], -qSwing[1], -qSwing[2], -qSwing[3]];

    const twistDot = qTwist[0] * axis[0] + qTwist[1] * axis[1] + qTwist[2] * axis[2];
    const twistAngle = 2 * Math.atan2(twistDot, Math.max(-1, Math.min(1, qTwist[3])));
    const swingSin = Math.hypot(qSwing[0], qSwing[1], qSwing[2]);
    const swingAngle = 2 * Math.atan2(swingSin, Math.max(-1, Math.min(1, qSwing[3])));

    let violation = 0;
    if (j.type === 'hinge') {
      const limViol = Math.max(0, j.limits.min - twistAngle, twistAngle - j.limits.max);
      violation = Math.max(limViol, swingAngle);
    } else {
      const twistViol = Math.max(0, Math.abs(twistAngle) - j.limits.twist);
      let swingViol = 0;
      if (swingSin > 1e-8) {
        const sScale = swingAngle / swingSin;
        const sv = [qSwing[0] * sScale, qSwing[1] * sScale, qSwing[2] * sScale];
        const s1 = sv[0] * normal[0] + sv[1] * normal[1] + sv[2] * normal[2];
        const s2 = sv[0] * binormal[0] + sv[1] * binormal[1] + sv[2] * binormal[2];
        const e = Math.hypot(s1 / Math.max(1e-4, j.limits.swing1), s2 / Math.max(1e-4, j.limits.swing2));
        if (e > 1) swingViol = swingAngle * (1 - 1 / e);
      }
      violation = Math.max(twistViol, swingViol);
    }
    if (violation > maxLimitViolation) {
      maxLimitViolation = violation;
      worstJoint = j.childBoneId;
    }
  }

  return { maxAngle, foldedCount, maxLimitViolation, worstJoint };
}

test('Bug 4b: gravity collapse onto floorY=0 with zero floor tunneling and exact segment lengths across all 6 creatures', () => {
  const fixtures = getGap5Fixtures();
  const dt = 1 / 60;
  const steps = 180; // 3.0 s
  const summary = [];

  for (const name of REQUIRED_CREATURES) {
    const ragdoll = generateRagdollFromRig(fixtures[name].rig, { seed: 1337, totalMass: 70 });
    const rootId = ragdoll.boneIds.find((id) => !ragdoll.parentMap[id]);
    const dropOffset = 0.4;
    const adapter = createTimelineAdapter(ragdoll, {
      duration: 4.0,
      fps: 60,
      sampler: () => {
        const pose = {};
        for (const id of ragdoll.boneIds) {
          const rest = structuredClone(ragdoll.restTransforms[id]);
          if (id === rootId) rest.position[1] += dropOffset;
          pose[id] = rest;
        }
        return pose;
      }
    });

    const ctrl = createRagdollController(ragdoll, { floorY: 0, gravity: [0, -9.81, 0] });
    ctrl.step(dt, adapter);
    const startRootY = ctrl.getCurrentWorldPose()[rootId].position[1];
    ctrl.triggerRagdoll(adapter, { blend: false });

    let maxLenErr = 0;
    let minSurfY = Infinity;
    let maxFoldAngle = 0;

    for (let i = 0; i < steps; i++) {
      ctrl.step(dt, adapter);
      const wp = ctrl.getCurrentWorldPose();
      const lenErr = computeMaxLengthError(ragdoll, wp);
      if (lenErr > maxLenErr) maxLenErr = lenErr;
      const surfY = computeMinSurfaceY(ragdoll, wp);
      if (surfY < minSurfY) minSurfY = surfY;
      const jm = measureJointLimitsAndAngles(ragdoll, wp);
      if (jm.maxAngle > maxFoldAngle) maxFoldAngle = jm.maxAngle;

      for (const id of ragdoll.boneIds) {
        const tr = wp[id];
        assert.ok(tr.position.every(Number.isFinite), `${name} non-finite position at ${id} frame ${i}`);
        assert.ok(Math.abs(quatLength(tr.quaternion) - 1) < 1e-4, `${name} non-unit quat at ${id} frame ${i}`);
      }
    }

    const endRootY = ctrl.getCurrentWorldPose()[rootId].position[1];
    const rootDrop = startRootY - endRootY;
    const finalEnergy = ctrl.getKineticEnergy();

    summary.push({
      creature: name,
      rootDrop: Number(rootDrop.toFixed(4)),
      maxLenErr: Number(maxLenErr.toFixed(6)),
      minSurfY: Number(minSurfY.toFixed(4)),
      maxFoldAngle: Number(maxFoldAngle.toFixed(3)),
      finalEnergy: Number(finalEnergy.toFixed(4)),
      sleeping: ctrl.isSleeping()
    });

    assert.ok(maxLenErr < 1e-3, `${name} maxLengthError=${maxLenErr} >= 1e-3 m`);
    assert.ok(minSurfY >= -0.02, `${name} floor tunneling: minSurfaceY=${minSurfY} < -0.02`);
    assert.ok(rootDrop > 0.25, `${name} failed to collapse under gravity: rootDrop=${rootDrop}`);
  }

  console.log('RAGDOLL_COLLAPSE_METRICS=' + JSON.stringify(summary));
});

test('Bug 4b: natural joint folding, angular displacement, and swing-twist/hinge limit adherence', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { seed: 2026, totalMass: 70 });
  const adapter = createTimelineAdapter(ragdoll, {
    duration: 4.0,
    fps: 60,
    sampler: () => {
      const pose = {};
      for (const id of ragdoll.boneIds) {
        const rest = structuredClone(ragdoll.restTransforms[id]);
        if (id === 'hips') rest.position[1] += 0.35;
        pose[id] = rest;
      }
      return pose;
    }
  });

  const ctrl = createRagdollController(ragdoll, { floorY: 0, gravity: [0, -9.81, 0] });
  ctrl.step(1 / 60, adapter);
  ctrl.triggerRagdoll(adapter, { blend: false });

  let peakFoldAngle = 0;
  let peakFoldedCount = 0;
  let worstViolation = 0;
  let worstJoint = null;

  for (let i = 0; i < 180; i++) {
    ctrl.step(1 / 60, adapter);
    const wp = ctrl.getCurrentWorldPose();
    const jm = measureJointLimitsAndAngles(ragdoll, wp);
    if (jm.maxAngle > peakFoldAngle) peakFoldAngle = jm.maxAngle;
    if (jm.foldedCount > peakFoldedCount) peakFoldedCount = jm.foldedCount;
    if (jm.maxLimitViolation > worstViolation) {
      worstViolation = jm.maxLimitViolation;
      worstJoint = jm.worstJoint;
    }
  }

  console.log('RAGDOLL_JOINT_METRICS=' + JSON.stringify({
    peakFoldAngle: Number(peakFoldAngle.toFixed(4)),
    peakFoldedCount,
    worstViolation: Number(worstViolation.toFixed(4)),
    worstJoint
  }));

  assert.ok(peakFoldAngle > 0.5, `Expected realistic limb folding (>0.5 rad), got ${peakFoldAngle}`);
  assert.ok(peakFoldedCount >= 4, `Expected >=4 folded joints during collapse, got ${peakFoldedCount}`);
  assert.ok(worstViolation < 0.12, `Joint limit violation too large on ${worstJoint}: ${worstViolation} rad`);
});

test('Bug 4b: energy decay, Coulomb floor friction, and quiet settling after 3s', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { seed: 77, totalMass: 70, friction: 0.75, restitution: 0.08 });
  const adapter = createTimelineAdapter(ragdoll, {
    duration: 5.0,
    fps: 60,
    rootVelocity: [1.8, 0, 0.4],
    sampler: (t) => {
      const pose = {};
      for (const id of ragdoll.boneIds) {
        const rest = structuredClone(ragdoll.restTransforms[id]);
        if (id === 'hips') {
          rest.position[0] += 1.8 * t;
          rest.position[1] += 0.35;
          rest.position[2] += 0.4 * t;
        }
        pose[id] = rest;
      }
      return pose;
    }
  });

  const ctrl = createRagdollController(ragdoll, { floorY: 0, gravity: [0, -9.81, 0] });
  const dt = 1 / 60;
  ctrl.step(dt, adapter);
  ctrl.step(dt, adapter);
  ctrl.triggerRagdoll(adapter, { blend: false, poseMatchDt: dt });

  let peakEnergy = 0;
  for (let i = 0; i < 180; i++) {
    ctrl.step(dt, adapter);
    const ke = ctrl.getKineticEnergy();
    assert.ok(Number.isFinite(ke) && ke >= 0);
    if (ke > peakEnergy) peakEnergy = ke;
  }

  const energyAt3s = ctrl.getKineticEnergy();
  const poseAt3s = ctrl.getCurrentWorldPose();
  const velsAt3s = ctrl.getVelocities();
  const hipsSpeedAt3s = Math.hypot(...velsAt3s.hips.linear);

  // Step another 0.5 s to verify zero runaway jitter.
  let maxDriftAfter3s = 0;
  for (let i = 0; i < 30; i++) {
    ctrl.step(dt, adapter);
    const wp = ctrl.getCurrentWorldPose();
    for (const id of ragdoll.boneIds) {
      const d = Math.hypot(
        wp[id].position[0] - poseAt3s[id].position[0],
        wp[id].position[1] - poseAt3s[id].position[1],
        wp[id].position[2] - poseAt3s[id].position[2]
      );
      if (d > maxDriftAfter3s) maxDriftAfter3s = d;
    }
  }
  const energyAt3_5s = ctrl.getKineticEnergy();

  console.log('RAGDOLL_ENERGY_METRICS=' + JSON.stringify({
    peakEnergy: Number(peakEnergy.toFixed(3)),
    energyAt3s: Number(energyAt3s.toFixed(5)),
    energyAt3_5s: Number(energyAt3_5s.toFixed(5)),
    hipsSpeedAt3s: Number(hipsSpeedAt3s.toFixed(5)),
    maxDriftAfter3s: Number(maxDriftAfter3s.toFixed(5)),
    sleeping: ctrl.isSleeping()
  }));

  assert.ok(peakEnergy > 50, `Expected significant impact kinetic energy (>50 J), got ${peakEnergy}`);
  assert.ok(energyAt3s < 0.5, `Expected quiet settling (<0.5 J) at 3s, got ${energyAt3s}`);
  assert.ok(energyAt3s < peakEnergy * 0.01, `Expected >99% energy decay, got ${energyAt3s}/${peakEnergy}`);
  assert.ok(hipsSpeedAt3s < 0.1, `Coulomb friction should halt sliding (<0.1 m/s), got ${hipsSpeedAt3s}`);
  assert.ok(maxDriftAfter3s < 0.02, `Settled ragdoll should not jitter/drift (${maxDriftAfter3s} m)`);
});

test('Bug 4b: asymmetric lateral applyImpulse produces realistic hit stagger propagating through connected bones', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { seed: 909, totalMass: 70 });
  const adapter = createTimelineAdapter(ragdoll, { duration: 4.0, fps: 60 });
  const dt = 1 / 60;

  const baseline = createRagdollController(ragdoll, { floorY: 0 });
  const hit = createRagdollController(ragdoll, { floorY: 0 });

  baseline.triggerRagdoll(adapter, { blend: false });
  hit.triggerRagdoll(adapter, { blend: false });

  // Validate error handling on applyImpulse.
  assert.throws(() => hit.applyImpulse('nonexistent_bone', [10, 0, 0]), RangeError);
  assert.throws(() => hit.applyImpulse('chest', [NaN, 0, 0]), TypeError);
  assert.throws(() => hit.applyImpulse('chest', [10, 0, 0], [Infinity, 0, 0]), TypeError);

  // Off-center lateral strike to right side of chest.
  const chestPos = hit.getCurrentWorldPose().chest.position;
  const hitPoint = [chestPos[0] + 0.14, chestPos[1] + 0.08, chestPos[2] + 0.09];
  const res = hit.applyImpulse('chest', [42, 4, 16], hitPoint);
  assert.equal(res.boneId, 'chest');
  assert.ok(Math.hypot(...res.deltaAngular) > 0.1, 'Off-center impulse must impart angular velocity');

  let maxLenErr = 0;
  for (let i = 0; i < 18; i++) {
    baseline.step(dt, adapter);
    hit.step(dt, adapter);
    const err = computeMaxLengthError(ragdoll, hit.getCurrentWorldPose());
    if (err > maxLenErr) maxLenErr = err;
  }

  const basePose = baseline.getCurrentWorldPose();
  const hitPose = hit.getCurrentWorldPose();

  const disp = (id) => Math.hypot(
    hitPose[id].position[0] - basePose[id].position[0],
    hitPose[id].position[1] - basePose[id].position[1],
    hitPose[id].position[2] - basePose[id].position[2]
  );
  const angDiff = (id) => {
    const q = rigQuatNormalize(rigQuatMultiply(hitPose[id].quaternion, rigQuatConjugate(basePose[id].quaternion)));
    return 2 * Math.atan2(Math.hypot(q[0], q[1], q[2]), Math.abs(q[3]));
  };

  const chestDisp = disp('chest');
  const chestAng = angDiff('chest');
  const headDisp = disp('head');
  const spineDisp = disp('spine');
  const hipsDisp = disp('hips');
  const shLDisp = disp('shoulder.L');
  const shRDisp = disp('shoulder.R');

  console.log('RAGDOLL_IMPULSE_METRICS=' + JSON.stringify({
    chestDisp: Number(chestDisp.toFixed(4)),
    chestAng: Number(chestAng.toFixed(4)),
    headDisp: Number(headDisp.toFixed(4)),
    spineDisp: Number(spineDisp.toFixed(4)),
    hipsDisp: Number(hipsDisp.toFixed(4)),
    shLDisp: Number(shLDisp.toFixed(4)),
    shRDisp: Number(shRDisp.toFixed(4)),
    maxLenErr: Number(maxLenErr.toFixed(6))
  }));

  assert.ok(chestDisp > 0.12, `Expected chest lateral stagger > 0.12 m, got ${chestDisp}`);
  assert.ok(chestAng > 0.15, `Expected torso spin/buckle > 0.15 rad, got ${chestAng}`);
  assert.ok(headDisp > 0.08, `Expected head dragged by chest impulse > 0.08 m, got ${headDisp}`);
  assert.ok(spineDisp > 0.06, `Expected spine dragged by chest impulse > 0.06 m, got ${spineDisp}`);
  assert.ok(hipsDisp > 0.03, `Expected hips pulled by torso impulse > 0.03 m, got ${hipsDisp}`);
  assert.ok(Math.abs(shLDisp - shRDisp) > 0.01, `Expected asymmetric left/right shoulder stagger (${shLDisp} vs ${shRDisp})`);
  assert.ok(maxLenErr < 1e-3, `Bone length must stay < 1e-3 m under hard impact, got ${maxLenErr}`);

  // Also verify applyImpulse wakes a sleeping ragdoll.
  for (let i = 0; i < 200; i++) hit.step(dt, adapter);
  hit.applyImpulse('hips', [25, 8, 0]);
  assert.equal(hit.isSleeping(), false, 'applyImpulse must wake a sleeping ragdoll');
  assert.ok(hit.getKineticEnergy() > 5, 'Impulse on settled ragdoll must restore kinetic energy');
});

test('Bug 4b: determinism, snapshot/restore parity, and length-preserving transitions', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { seed: 31415, totalMass: 70 });
  const adapter = createTimelineAdapter(ragdoll, { duration: 4.0, fps: 60, rootVelocity: [1.0, 0, 0] });
  const dt = 1 / 60;

  const c1 = createRagdollController(ragdoll, { blendDuration: 0.15, recoveryDuration: 0.25 });
  const c2 = createRagdollController(ragdoll, { blendDuration: 0.15, recoveryDuration: 0.25 });

  let maxTransitionLenErr = 0;
  let snapAt60 = null;

  for (let i = 0; i < 120; i++) {
    if (i === 10) {
      c1.triggerRagdoll(adapter, { blend: true, poseMatchDt: dt });
      c2.triggerRagdoll(adapter, { blend: true, poseMatchDt: dt });
    }
    if (i === 30) {
      c1.applyImpulse('chest', [20, 0, 12], [0.1, 1.35, 0.05]);
      c2.applyImpulse('chest', [20, 0, 12], [0.1, 1.35, 0.05]);
    }
    if (i === 60) {
      snapAt60 = c1.snapshot();
    }
    if (i === 95) {
      c1.triggerRecovery();
      c2.triggerRecovery();
    }
    const f1 = c1.step(dt, adapter);
    c2.step(dt, adapter);
    assertSingleTransformWriter(f1.writers, ragdoll.boneIds);
    const err = computeMaxLengthError(ragdoll, c1.getCurrentWorldPose());
    if (err > maxTransitionLenErr) maxTransitionLenErr = err;
  }

  // Determinism across independent controllers.
  assert.deepEqual(c1.getCurrentWorldPose(), c2.getCurrentWorldPose());
  assert.deepEqual(c1.getVelocities(), c2.getVelocities());
  assert.equal(c1.getKineticEnergy(), c2.getKineticEnergy());
  assert.equal(c1.isSleeping(), c2.isSleeping());
  assert.ok(maxTransitionLenErr < 1e-3, `Transition length error ${maxTransitionLenErr} >= 1e-3 m`);

  // Snapshot & restore parity from frame 60 -> 120.
  const endPoseOriginal = c1.getCurrentWorldPose();
  const endVelOriginal = c1.getVelocities();
  const endModeOriginal = c1.getMode();

  c1.restore(snapAt60);
  for (let i = 60; i < 120; i++) {
    if (i === 95) c1.triggerRecovery();
    c1.step(dt, adapter);
  }
  assert.deepEqual(c1.getCurrentWorldPose(), endPoseOriginal);
  assert.deepEqual(c1.getVelocities(), endVelOriginal);
  assert.equal(c1.getMode(), endModeOriginal);
});

