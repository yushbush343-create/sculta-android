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
