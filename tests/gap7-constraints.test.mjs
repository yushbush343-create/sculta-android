import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSTRAINT_KINDS, createPhysicsScene, snapshotScene
} from '../app/src/main/assets/js/physics-contract.mjs';
import {
  M, createConstraintWorld, attachConstraint, normalizeBody,
  stepConstraintWorld, simulateConstraints, measureConstraints, constraintState,
  worldFromScene, applyWorldToScene, snapshotWorld, restoreWorld, worldDigest,
  addConstraint, updateConstraint, removeConstraint,
  setConstraintMotor, setConstraintLimits, setConstraintBreak, resetBrokenConstraint,
  createChainScene, validateConstraintSpec
} from '../app/src/main/assets/js/physics-constraints.mjs';
import {
  pacejkaLite, createFlatGround, createSlopeGround, createHeightfieldGround,
  createDefaultWheels, createVehicle, validateVehicleSpec, computeSteeringAngles,
  stepVehicle, simulateVehicle, snapshotVehicle, restoreVehicle, vehicleDigest,
  addVehicle, updateVehicle, removeVehicle
} from '../app/src/main/assets/js/physics-vehicle.mjs';

const DT = 1 / 60;

// ==================== G7.07: CONSTRAINTS ====================

test('G7.07: all 7 CONSTRAINT_KINDS validate, attach, and step with finite residuals', () => {
  assert.deepEqual([...CONSTRAINT_KINDS].sort(), ['ball', 'coneTwist', 'distance', 'fixed', 'hinge', 'slider', 'spring']);
  for (const kind of CONSTRAINT_KINDS) {
    const bodies = [
      { id: 'a', mode: 'static', position: [0, 2, 0] },
      { id: 'b', mode: 'dynamic', mass: 1, position: [1, 2, 0] }
    ];
    const map = new Map(bodies.map((b) => [b.id, normalizeBody(b)]));
    const spec = {
      id: `c_${kind}`, kind, bodyA: 'a', bodyB: 'b',
      worldAnchor: [0.5, 2, 0], worldAxis: [0, 0, 1],
      ...(kind === 'spring' ? { stiffness: 40, damping: 2 } : {}),
      ...(kind === 'coneTwist' ? { coneAngle: 0.6, twist: { min: -0.4, max: 0.4 } } : {})
    };
    const c = attachConstraint(map, spec);
    const w = createConstraintWorld({ bodies, constraints: [c] });
    const diag = simulateConstraints(w, 60, DT);
    assert.ok(Number.isFinite(diag.residual.linear), `${kind} linear residual must be finite`);
    assert.ok(Number.isFinite(diag.residual.angular), `${kind} angular residual must be finite`);
    for (const b of w.bodies) {
      assert.ok(b.position.every(Number.isFinite), `${kind} position finite`);
      assert.ok(b.rotation.every(Number.isFinite), `${kind} rotation finite`);
    }
  }
});

test('G7.07: hanging ball chain stays connected and is deterministic across runs', () => {
  const base = createPhysicsScene({ seed: 42 });
  const run = () => {
    const scene = createChainScene(base, { links: 5, spacing: 0.5, seed: 42, jitter: 0.05, kind: 'ball' });
    const w = worldFromScene(scene, { iterations: 40 });
    const diag = simulateConstraints(w, 120, DT);
    return { digest: worldDigest(w), diag, endY: w.bodies[w.bodies.length - 1].position[1] };
  };
  const r1 = run();
  const r2 = run();
  assert.equal(r1.digest, r2.digest, 'same seed must yield identical digest');
  assert.ok(r1.diag.residual.linear < 0.05, `chain linear residual too large: ${r1.diag.residual.linear}`);
  assert.ok(r1.endY < 4.5, `chain must sag under gravity, endY=${r1.endY}`);
});

test('G7.07: fixed constraint locks both position and orientation', () => {
  const bodies = [
    { id: 'wall', mode: 'static', position: [0, 2, 0] },
    { id: 'beam', mode: 'dynamic', mass: 2, position: [1, 2, 0] }
  ];
  const map = new Map(bodies.map((b) => [b.id, normalizeBody(b)]));
  const c = attachConstraint(map, { id: 'weld', kind: 'fixed', bodyA: 'wall', bodyB: 'beam', worldAnchor: [0.5, 2, 0] });
  const w = createConstraintWorld({ bodies, constraints: [c], iterations: 40 });
  const diag = simulateConstraints(w, 90, DT);
  assert.ok(diag.residual.linear < 0.02, `fixed linear residual: ${diag.residual.linear}`);
  assert.ok(diag.residual.angular < 0.02, `fixed angular residual: ${diag.residual.angular}`);
});

test('G7.07: swinging door hinge respects angular limits', () => {
  const bodies = [
    { id: 'frame', mode: 'static', position: [0, 1, 0] },
    { id: 'door', mode: 'dynamic', mass: 5, inertia: [1, 2, 1], position: [0.5, 1, 0], angularVelocity: [0, 4, 0] }
  ];
  const map = new Map(bodies.map((b) => [b.id, normalizeBody(b)]));
  const c = attachConstraint(map, {
    id: 'door_hinge', kind: 'hinge', bodyA: 'frame', bodyB: 'door',
    worldAnchor: [0, 1, 0], worldAxis: [0, 1, 0],
    limits: { min: 0, max: Math.PI / 2 }
  });
  const w = createConstraintWorld({ bodies, constraints: [c], gravity: [0, 0, 0], iterations: 40 });
  simulateConstraints(w, 120, DT);
  const { angle } = constraintState(w, 'door_hinge');
  assert.ok(angle <= Math.PI / 2 + 0.08, `door exceeded max limit: ${angle}`);
  assert.ok(angle >= -0.08, `door exceeded min limit: ${angle}`);
});

test('G7.07: hinge velocity and position motors drive joint toward target', () => {
  const makeDoor = (motor) => {
    const bodies = [
      { id: 'frame', mode: 'static', position: [0, 1, 0] },
      { id: 'arm', mode: 'dynamic', mass: 1, inertia: [0.5, 0.5, 0.5], position: [0.5, 1, 0] }
    ];
    const map = new Map(bodies.map((b) => [b.id, normalizeBody(b)]));
    const c = attachConstraint(map, {
      id: 'h', kind: 'hinge', bodyA: 'frame', bodyB: 'arm',
      worldAnchor: [0, 1, 0], worldAxis: [0, 1, 0], motor
    });
    return createConstraintWorld({ bodies, constraints: [c], gravity: [0, 0, 0], iterations: 40 });
  };
  const wVel = makeDoor({ mode: 'velocity', target: 2.0, maxTorque: 20 });
  simulateConstraints(wVel, 60, DT);
  assert.ok(Math.abs(wVel.bodies[1].angularVelocity[1] - 2.0) < 0.25, `velocity motor omega=${wVel.bodies[1].angularVelocity[1]}`);

  const wPos = makeDoor({ mode: 'position', target: 0.8, maxTorque: 30, gain: 6, maxSpeed: 4 });
  simulateConstraints(wPos, 120, DT);
  const st = constraintState(wPos, 'h');
  assert.ok(Math.abs(st.angle - 0.8) < 0.1, `position motor angle=${st.angle}`);
});

test('G7.07: slider mechanism moves along axis and enforces linear limits', () => {
  const bodies = [
    { id: 'rail', mode: 'static', position: [0, 0, 0] },
    { id: 'cart', mode: 'dynamic', mass: 2, position: [0, 0, 0], linearVelocity: [5, 0, 0] }
  ];
  const map = new Map(bodies.map((b) => [b.id, normalizeBody(b)]));
  const c = attachConstraint(map, {
    id: 'slide', kind: 'slider', bodyA: 'rail', bodyB: 'cart',
    worldAnchor: [0, 0, 0], worldAxis: [1, 0, 0],
    limits: { min: -0.5, max: 1.0 }
  });
  const w = createConstraintWorld({ bodies, constraints: [c], gravity: [0, 0, 0], iterations: 40 });
  simulateConstraints(w, 90, DT);
  const st = constraintState(w, 'slide');
  assert.ok(st.position <= 1.08 && st.position >= -0.58, `slider out of limits: ${st.position}`);
  assert.ok(Math.abs(w.bodies[1].position[1]) < 0.02, 'slider lateral Y drift');
  assert.ok(Math.abs(w.bodies[1].position[2]) < 0.02, 'slider lateral Z drift');
});

test('G7.07: spring oscillates and settles near restLength with damping', () => {
  const bodies = [
    { id: 'top', mode: 'static', position: [0, 5, 0] },
    { id: 'bob', mode: 'dynamic', mass: 1, position: [0, 2, 0] }
  ];
  const map = new Map(bodies.map((b) => [b.id, normalizeBody(b)]));
  const c = attachConstraint(map, {
    id: 'spr', kind: 'spring', bodyA: 'top', bodyB: 'bob',
    anchorA: [0, 0, 0], anchorB: [0, 0, 0],
    restLength: 2.0, stiffness: 50, damping: 4
  });
  const w = createConstraintWorld({ bodies, constraints: [c], gravity: [0, -9.81, 0], iterations: 30 });
  // Static equilibrium stretch: mg/k = 9.81/50 = 0.196 m => length ~ 2.196 m
  simulateConstraints(w, 240, DT);
  const { length } = constraintState(w, 'spr');
  assert.ok(Math.abs(length - (2.0 + 9.81 / 50)) < 0.15, `spring settled at length=${length}`);
});

test('G7.07: distance min/max constraint enforces range', () => {
  const bodies = [
    { id: 'a', mode: 'static', position: [0, 5, 0] },
    { id: 'b', mode: 'dynamic', mass: 1, position: [0, 4, 0] }
  ];
  const w = createConstraintWorld({
    bodies,
    constraints: [{ id: 'rope', kind: 'distance', bodyA: 'a', bodyB: 'b', anchorA: [0, 0, 0], anchorB: [0, 0, 0], minLength: 0.5, maxLength: 1.5 }],
    iterations: 40
  });
  simulateConstraints(w, 120, DT);
  const { length } = constraintState(w, 'rope');
  assert.ok(length <= 1.56 && length >= 0.44, `distance violated range: ${length}`);
});

test('G7.07: coneTwist enforces cone angle limit', () => {
  const bodies = [
    { id: 'base', mode: 'static', position: [0, 3, 0] },
    { id: 'link', mode: 'dynamic', mass: 1, position: [0, 2, 0], angularVelocity: [0, 0, 6] }
  ];
  const map = new Map(bodies.map((b) => [b.id, normalizeBody(b)]));
  const c = attachConstraint(map, {
    id: 'ct', kind: 'coneTwist', bodyA: 'base', bodyB: 'link',
    worldAnchor: [0, 2.5, 0], worldAxis: [0, -1, 0],
    coneAngle: 0.5, twist: { min: -0.3, max: 0.3 }
  });
  const w = createConstraintWorld({ bodies, constraints: [c], gravity: [0, 0, 0], iterations: 40 });
  simulateConstraints(w, 90, DT);
  const st = constraintState(w, 'ct');
  assert.ok(st.swing <= 0.62, `coneTwist swing exceeded: ${st.swing}`);
});

test('G7.07: breakable link breaks deterministically when force exceeds threshold', () => {
  const scene = createChainScene(createPhysicsScene({ seed: 7 }), { links: 3, spacing: 0.5, kind: 'ball', breakForce: 12 });
  const w1 = worldFromScene(scene, { iterations: 40 });
  const w2 = worldFromScene(scene, { iterations: 40 });
  simulateConstraints(w1, 120, DT);
  simulateConstraints(w2, 120, DT);
  assert.ok(w1.brokenLog.length > 0, 'expected at least one link to break');
  assert.deepEqual(w1.brokenLog.map((e) => [e.id, e.step]), w2.brokenLog.map((e) => [e.id, e.step]), 'break step must be deterministic');
  const updated = applyWorldToScene(scene, w1);
  const brokenId = w1.brokenLog[0].id;
  assert.equal(updated.constraints.find((c) => c.id === brokenId).broken, true);
  const reset = resetBrokenConstraint(updated, brokenId);
  assert.equal(reset.ok, true);
  assert.equal(reset.value.constraints.find((c) => c.id === brokenId).broken, false);
});

test('G7.07: pure editor ops are snapshot-safe and reject invalid inputs', () => {
  let scene = createPhysicsScene({
    bodies: [
      { id: 'b0', mode: 'static', position: [0, 0, 0] },
      { id: 'b1', mode: 'dynamic', mass: 1, position: [1, 0, 0] }
    ]
  });
  const snap = snapshotScene(scene);
  const added = addConstraint(scene, { id: 'j1', kind: 'hinge', bodyA: 'b0', bodyB: 'b1', axisA: [0, 1, 0] });
  assert.equal(added.ok, true);
  assert.deepEqual(scene, snap, 'addConstraint must not mutate input scene');

  const dup = addConstraint(added.value, { id: 'j1', kind: 'ball', bodyA: 'b0', bodyB: 'b1' });
  assert.equal(dup.ok, false);

  const mot = setConstraintMotor(added.value, 'j1', { mode: 'velocity', target: 3, maxTorque: 10 });
  assert.equal(mot.ok, true);
  const lim = setConstraintLimits(mot.value, 'j1', { min: -1, max: 1 });
  assert.equal(lim.ok, true);
  const brk = setConstraintBreak(lim.value, 'j1', { breakForce: 50, breakTorque: 20 });
  assert.equal(brk.ok, true);
  const upd = updateConstraint(brk.value, 'j1', { enabled: false });
  assert.equal(upd.ok, true);
  const rem = removeConstraint(upd.value, 'j1');
  assert.equal(rem.ok, true);
  assert.equal(rem.value.constraints.length, 0);

  // Invalid values: NaN, Infinity, zero axis, self-link, missing body
  assert.equal(validateConstraintSpec({ id: 'x', kind: 'ball', bodyA: 'b0', bodyB: 'b1', anchorA: [NaN, 0, 0] }).ok, false);
  assert.equal(validateConstraintSpec({ id: 'x', kind: 'hinge', bodyA: 'b0', bodyB: 'b1', axisA: [0, Infinity, 0] }).ok, false);
  assert.equal(validateConstraintSpec({ id: 'x', kind: 'hinge', bodyA: 'b0', bodyB: 'b1', axisA: [0, 0, 0] }).ok, false);
  assert.equal(validateConstraintSpec({ id: 'x', kind: 'ball', bodyA: 'b0', bodyB: 'b0' }).ok, false);
  assert.equal(validateConstraintSpec({ id: 'x', kind: 'ball', bodyA: 'b0', bodyB: 'missing' }, new Set(['b0'])).ok, false);
  assert.equal(validateConstraintSpec({ id: 'x', kind: 'bogus', bodyA: 'b0', bodyB: 'b1' }).ok, false);

  // Snapshot / restore world
  const w = createConstraintWorld({ bodies: scene.bodies, constraints: [added.value.constraints[0]] });
  const ws = snapshotWorld(w);
  stepConstraintWorld(w, DT);
  assert.notEqual(worldDigest(w), worldDigest(ws));
  assert.equal(worldDigest(restoreWorld(ws)), worldDigest(ws));
});

// ==================== G7.26: VEHICLES ====================

test('G7.26: configurable 2, 4, and 6 wheel vehicles settle stably on flat ground', () => {
  const ground = createFlatGround(0);
  for (const count of [2, 4, 6]) {
    const v = createVehicle({ id: `veh_${count}`, wheels: createDefaultWheels(count), position: [0, 0.9, 0] });
    const diag = simulateVehicle(v, 180, DT, {}, ground);
    assert.equal(v.wheels.length, count);
    assert.ok(diag.groundedWheels >= Math.min(2, count), `${count}-wheel grounded=${diag.groundedWheels}`);
    assert.equal(diag.rolledOver, false, `${count}-wheel rolled over on flat ground`);
    assert.ok(Number.isFinite(v.chassis.position[1]) && v.chassis.position[1] > 0.2, `${count}-wheel sank: y=${v.chassis.position[1]}`);
  }
});

test('G7.26: Pacejka-lite tire curve is odd, bounded, and rises from zero', () => {
  assert.equal(pacejkaLite(0), 0);
  assert.ok(pacejkaLite(0.1) > 0);
  assert.ok(Math.abs(pacejkaLite(0.1) + pacejkaLite(-0.1)) < 1e-12);
  assert.ok(Math.abs(pacejkaLite(5.0, 10, 1.6, 1.0)) <= 1.00001);
  assert.throws(() => pacejkaLite(NaN));
});

test('G7.26: acceleration and braking distance behave physically', () => {
  const ground = createFlatGround(0);
  const v = createVehicle({ position: [0, 0.85, 0] });
  simulateVehicle(v, 60, DT, {}, ground); // settle
  const accel = simulateVehicle(v, 180, DT, { throttle: 1.0 }, ground);
  assert.ok(accel.forwardSpeed > 6.0, `expected forwardSpeed > 6 m/s, got ${accel.forwardSpeed}`);

  const vBrake = snapshotVehicle(v);
  const vCoast = snapshotVehicle(v);
  const z0 = vBrake.chassis.position[2];
  simulateVehicle(vBrake, 180, DT, { brake: 1.0 }, ground);
  simulateVehicle(vCoast, 180, DT, {}, ground);
  const distBrake = Math.abs(vBrake.chassis.position[2] - z0);
  const distCoast = Math.abs(vCoast.chassis.position[2] - z0);
  assert.ok(M.len(vBrake.chassis.linearVelocity) < 0.5, `braking vehicle should nearly stop, speed=${M.len(vBrake.chassis.linearVelocity)}`);
  assert.ok(distBrake < distCoast, `braking distance (${distBrake}) must be < coasting (${distCoast})`);
});

test('G7.26: slope climb and hold with gravity', () => {
  const slope = createSlopeGround({ angle: 0.14, y0: 0, friction: 1.2 }); // ~8 degrees
  const vClimb = createVehicle({ position: [0, 0.85, 0], maxDriveForce: 11000 });
  simulateVehicle(vClimb, 240, DT, { throttle: 1.0 }, slope);
  assert.ok(vClimb.chassis.position[2] < -2.0, `expected climb along -z, got z=${vClimb.chassis.position[2]}`);
  assert.ok(vClimb.chassis.position[1] > 0.9, `expected elevation gain, got y=${vClimb.chassis.position[1]}`);

  const vHold = createVehicle({ position: [0, 0.85, 0] });
  const zStart = vHold.chassis.position[2];
  simulateVehicle(vHold, 180, DT, { brake: 1.0 }, slope);
  assert.ok(Math.abs(vHold.chassis.position[2] - zStart) < 0.4, `vehicle slipped while braked on slope: dz=${vHold.chassis.position[2] - zStart}`);
});

test('G7.26: Ackermann steering turns left and keeps rollover stability', () => {
  const v = createVehicle({ steeringMode: 'ackermann', maxSteerAngle: 0.5, position: [0, 0.85, 0] });
  const angLeft = computeSteeringAngles(v, 1.0);
  // Front-left is index 0 (inner wheel on left turn), front-right is index 1 (outer).
  assert.ok(angLeft[0] > angLeft[1] && angLeft[1] > 0, `Ackermann inner (${angLeft[0]}) should exceed outer (${angLeft[1]})`);

  const ground = createFlatGround(0);
  simulateVehicle(v, 60, DT, {}, ground);
  simulateVehicle(v, 120, DT, { throttle: 0.7 }, ground);
  const posBeforeTurn = [...v.chassis.position];
  const diag = simulateVehicle(v, 180, DT, { throttle: 0.4, steer: 0.7 }, ground);
  assert.ok(v.chassis.position[0] < posBeforeTurn[0] - 2.0, `left steer should curve toward -x, got dx=${v.chassis.position[0] - posBeforeTurn[0]}`);
  assert.equal(diag.rolledOver, false, 'moderate cornering must not roll over');
  assert.ok(diag.upDot > 0.85, `chassis tilted too far: upDot=${diag.upDot}`);
});

test('G7.26: uneven heightfield terrain maintains finite contacts', () => {
  const terrain = createHeightfieldGround({
    heightAt: (x, z) => 0.18 * Math.sin(z * 0.6) + 0.08 * Math.cos(x * 0.5),
    friction: 1.1
  });
  const v = createVehicle({ position: [0, 1.0, 0] });
  const diag = simulateVehicle(v, 240, DT, { throttle: 0.6 }, terrain);
  assert.equal(diag.rolledOver, false);
  assert.ok(v.chassis.position[2] < -2.0, `expected progress over heightfield, got z=${v.chassis.position[2]}`);
  assert.ok(v.chassis.position.every(Number.isFinite));
});

test('G7.26: vehicle determinism, snapshot/restore, validation, and pure editor ops', () => {
  const g = createFlatGround(0);
  const v1 = createVehicle({ id: 'det' });
  const v2 = restoreVehicle(snapshotVehicle(v1));
  simulateVehicle(v1, 120, DT, { throttle: 0.8, steer: 0.3 }, g);
  simulateVehicle(v2, 120, DT, { throttle: 0.8, steer: 0.3 }, g);
  assert.equal(vehicleDigest(v1), vehicleDigest(v2));

  assert.equal(validateVehicleSpec({ id: 'bad', mass: NaN }).ok, false);
  assert.equal(validateVehicleSpec({ id: 'bad', maxSteerAngle: Infinity }).ok, false);
  assert.equal(validateVehicleSpec({ id: 'bad', wheels: [{ id: 'only1', hardPoint: [0, 0, 0], radius: 0.3, restLength: 0.3, stiffness: 1000 }] }).ok, false);

  const scene = createPhysicsScene();
  const snap = snapshotScene(scene);
  const spec = { id: 'car1', mass: 1200, steeringMode: 'ackermann', maxSteerAngle: 0.5, wheels: createDefaultWheels(4) };
  const added = addVehicle(scene, spec);
  assert.equal(added.ok, true);
  assert.deepEqual(scene, snap, 'addVehicle must not mutate input scene');
  const upd = updateVehicle(added.value, 'car1', { mass: 1400 });
  assert.equal(upd.ok, true);
  assert.equal(upd.value.vehicles[0].mass, 1400);
  const rem = removeVehicle(upd.value, 'car1');
  assert.equal(rem.ok, true);
  assert.equal(rem.value.vehicles.length, 0);
});
