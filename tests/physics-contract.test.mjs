import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PHYSICS_SCHEMA,
  PHYSICS_SCHEMA_VERSION,
  BAKE_CONTRACT_SCHEMA,
  BAKE_CONTRACT_VERSION,
  PHYSICS_CONVENTIONS,
  QUALITY_PROFILES,
  BODY_MODES,
  COLLIDER_SHAPES,
  CONSTRAINT_KINDS,
  createSeededRng,
  createPhysicsScene,
  validatePhysicsScene,
  snapshotScene,
  restoreScene,
  advanceFixedSteps,
  createBakeSampleContract,
  validateBakeContract,
  validatePhysicsMcpTools,
  assertPhysicsPanelHost
} from '../app/src/main/assets/js/physics-contract.mjs';
import { createProject, updateProject, serializeProject, parseProject } from '../app/src/main/assets/js/project-core.mjs';

test('physics contract conventions and enums are frozen and complete', () => {
  assert.equal(PHYSICS_CONVENTIONS.handedness, 'right-handed');
  assert.deepEqual(PHYSICS_CONVENTIONS.upAxis, [0, 1, 0]);
  assert.equal(PHYSICS_CONVENTIONS.units, 'm');
  assert.equal(PHYSICS_CONVENTIONS.quaternionOrder, 'xyzw');
  assert.deepEqual(QUALITY_PROFILES, ['low', 'balanced', 'high', 'offline-bake', 'custom']);
  assert.deepEqual(BODY_MODES, ['static', 'kinematic', 'dynamic']);
  assert.deepEqual(COLLIDER_SHAPES, ['box', 'sphere', 'capsule', 'cylinder', 'convexHull', 'compound', 'triangleMesh']);
  assert.deepEqual(CONSTRAINT_KINDS, ['fixed', 'hinge', 'slider', 'ball', 'coneTwist', 'distance', 'spring']);
});

test('seeded RNG is deterministic and bounded in [0, 1)', () => {
  const a = createSeededRng(42);
  const b = createSeededRng(42);
  const c = createSeededRng(99);
  const seqA = Array.from({ length: 16 }, () => a());
  const seqB = Array.from({ length: 16 }, () => b());
  const seqC = Array.from({ length: 16 }, () => c());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  assert.ok(seqA.every((n) => n >= 0 && n < 1));
});

test('physics scene validation, snapshot/restore, and duplicate ID rejection', () => {
  const scene = createPhysicsScene({
    seed: 7,
    bodies: [{ id: 'crate_1', mode: 'dynamic', mass: 2.5 }],
    constraints: [{ id: 'hinge_1', kind: 'hinge' }]
  });
  assert.equal(scene.schema, PHYSICS_SCHEMA);
  assert.equal(scene.version, PHYSICS_SCHEMA_VERSION);
  const snap = snapshotScene(scene);
  scene.bodies[0].mass = 999;
  const restored = restoreScene(snap);
  assert.equal(restored.bodies[0].mass, 2.5);

  const dup = validatePhysicsScene({ ...scene, bodies: [{ id: 'dup' }, { id: 'dup' }] });
  assert.equal(dup.ok, false);
  assert.ok(dup.issues.some((i) => i.code === 'PHYS_DUP_ID'));
  assert.equal(validatePhysicsScene({ ...scene, gravity: [0, NaN, 0] }).ok, false);
  assert.equal(validatePhysicsScene({ ...scene, fixedDt: 0 }).ok, false);
});

test('fixed timestep accumulator bounds catch-up and reports dropped steps', () => {
  const normal = advanceFixedSteps(0, 1 / 30, 1 / 60, 4);
  assert.equal(normal.steps, 2);
  assert.equal(normal.droppedSteps, 0);
  const spike = advanceFixedSteps(0, 1.0, 1 / 60, 4);
  assert.equal(spike.steps, 4);
  assert.ok(spike.droppedSteps > 0);
});

test('bake contract enforces topology-changing safety and Gap 6 fields', () => {
  const bake = createBakeSampleContract({
    targetKind: 'object',
    targetId: 'crate_1',
    fps: 30,
    startTime: 0,
    endTime: 2,
    tracks: [],
    provenance: { solver: 'jolt', seed: 7 }
  });
  assert.equal(bake.schema, BAKE_CONTRACT_SCHEMA);
  assert.equal(bake.version, BAKE_CONTRACT_VERSION);
  assert.equal(validateBakeContract(bake).ok, true);

  const bad = validateBakeContract({
    ...bake,
    targetKind: 'skeleton',
    topologyChanging: true
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.some((i) => i.code === 'BAKE_TOPOLOGY_SKELETON_MISMATCH'));
});

test('project-core v5 persists additive physicsScene and migrates legacy v4 cleanly', () => {
  const physicsScene = createPhysicsScene({ seed: 123, bodies: [{ id: 'b1' }] });
  const p = createProject({ name: 'Sim Test', script: 'box(1,1,1)', physicsScene }, { id: 'p-sim', now: '2026-12-23T00:00:00.000Z' });
  assert.equal(p.version, 5);
  assert.deepEqual(p.physicsScene, physicsScene);
  const rt = parseProject(serializeProject(p));
  assert.deepEqual(rt.physicsScene, physicsScene);
  const updated = updateProject(p, { name: 'Sim Test 2' }, { now: '2026-12-23T01:00:00.000Z' });
  assert.deepEqual(updated.physicsScene, physicsScene);

  const legacyV4 = {
    format: 'sculta-project', version: 4, id: 'old-v4', name: 'Old',
    script: 'box(1,1,1)', sceneSnapshot: null, animationTracks: [], animationTime: 0, rigs: [],
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z'
  };
  const migrated = parseProject(legacyV4);
  assert.equal(migrated.version, 5);
  assert.equal('physicsScene' in migrated, false);
});

test('MCP and panel host guards validate contract shapes', () => {
  assert.equal(validatePhysicsMcpTools([{
    name: 'sculta_phys_step',
    description: 'Step simulation',
    inputSchema: { type: 'object', properties: {} },
    handler: () => ({ ok: true })
  }]).ok, true);
  assert.equal(validatePhysicsMcpTools([{ name: 'bad' }]).ok, false);
  assert.throws(() => assertPhysicsPanelHost({}), /getScene/);
  assert.doesNotThrow(() => assertPhysicsPanelHost({ root: null, viewport: null, getScene: () => ({}), setScene: () => {} }));
});
