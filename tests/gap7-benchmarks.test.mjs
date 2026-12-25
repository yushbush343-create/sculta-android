import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createBakeSampleContract,
  createPhysicsScene,
  validatePhysicsMcpTools,
  validatePhysicsScene
} from '../app/src/main/assets/js/physics-contract.mjs';
import {
  createProject,
  parseProject,
  serializeProject
} from '../app/src/main/assets/js/project-core.mjs';
import {
  PROFILE_BUDGETS,
  checkSceneBudget,
  createAdaptiveSubstepTuner,
  createBudgetMonitor,
  createBufferPool,
  createCancelToken,
  createSleepController,
  createSpatialHash,
  resolveProfile,
  runCancelableSteps
} from '../app/src/main/assets/js/physics-perf.mjs';
import {
  PHYSICS_MCP_TOOLS,
  registerPhysicsPanel
} from '../app/src/main/assets/js/physics-panel.mjs';
import {
  GAP7_BENCHMARK_FIXTURES,
  computeFixtureHash,
  getBenchmarkFixture,
  validateBenchmarkFixture
} from './fixtures/gap7-benchmarks.mjs';

const EXPECTED_20_IDS = [
  'stacked-crates',
  'swinging-door-chain',
  'compound-collider-course',
  'deformable-creature-limb',
  'bouncing-soft-object',
  'cloth-flag',
  'garment-moving-humanoid',
  'dam-break',
  'viscous-pour',
  'moving-liquid-obstacle',
  'smoke-plume',
  'fire-smoke-room',
  'fractured-wall',
  'breakable-bridge',
  'suspension-vehicle',
  'humanoid-ragdoll',
  'multi-limb-creature-ragdoll',
  'animated-to-physics-transition',
  'mixed-horror-scene',
  'baked-cinematic'
];

function makeToolCtx(initialScene = createPhysicsScene()) {
  let current = structuredClone(initialScene);
  const undoStack = [];
  const redoStack = [];
  const events = [];
  return {
    getScene: () => structuredClone(current),
    setScene: (next, meta) => {
      current = structuredClone(next);
      events.push(meta?.label ?? 'set');
    },
    pushUndo: (snap) => {
      undoStack.push(structuredClone(snap));
      redoStack.length = 0;
    },
    undo: () => {
      if (!undoStack.length) return null;
      redoStack.push(structuredClone(current));
      current = undoStack.pop();
      return structuredClone(current);
    },
    redo: () => {
      if (!redoStack.length) return null;
      undoStack.push(structuredClone(current));
      current = redoStack.pop();
      return structuredClone(current);
    },
    play: () => events.push('play'),
    pause: () => events.push('pause'),
    step: (n) => { events.push(`step:${n}`); return { stepped: n }; },
    reset: () => { events.push('reset'); return structuredClone(initialScene); },
    events,
    undoStack,
    redoStack
  };
}

function toolByName(name) {
  const t = PHYSICS_MCP_TOOLS.find((it) => it.name === name);
  assert.ok(t, `Missing MCP tool ${name}`);
  return t;
}

// ---------- G7.34: 20 §9 Benchmark Fixtures & v5 Round-Trip ----------

test('contains all 20 named §9 benchmark fixtures with unique IDs and deterministic hashes', () => {
  assert.equal(GAP7_BENCHMARK_FIXTURES.length, 20);
  const ids = GAP7_BENCHMARK_FIXTURES.map((f) => f.id);
  assert.deepEqual(ids, EXPECTED_20_IDS);
  assert.equal(new Set(ids).size, 20);

  for (const fx of GAP7_BENCHMARK_FIXTURES) {
    assert.ok(fx.name && fx.category && fx.referenceMethod);
    assert.ok(Number.isInteger(fx.seed) && fx.seed > 0);
    assert.match(fx.assetHash, /^[0-9a-f]{16}$/);
    assert.equal(validateBenchmarkFixture(fx), true, `Fixture ${fx.id} failed hash/schema validation`);
    assert.equal(computeFixtureHash({ id: fx.id, seed: fx.seed, scene: fx.scene }), fx.assetHash);
    assert.ok(Object.keys(fx.tolerances).length > 0);
    assert.ok(fx.referenceBudgets.targetStepMs > 0);
  }
  assert.equal(getBenchmarkFixture('dam-break')?.id, 'dam-break');
  assert.equal(getBenchmarkFixture('does-not-exist'), null);
});

test('every §9 fixture round-trips through project-core v5 and stays within its expected profile budget', () => {
  for (const fx of GAP7_BENCHMARK_FIXTURES) {
    const valid = validatePhysicsScene(fx.scene);
    assert.equal(valid.ok, true, `${fx.id} scene invalid`);

    const proj = createProject(
      {
        name: `Bench ${fx.id}`,
        script: 'box([1,1,1]);',
        physicsScene: fx.scene
      },
      { id: `bench-${fx.id}`, now: '2026-12-23T00:00:00.000Z' }
    );
    assert.equal(proj.version, 5);
    const parsed = parseProject(serializeProject(proj));
    assert.deepEqual(parsed.physicsScene, fx.scene, `v5 round-trip mismatch on ${fx.id}`);

    const budget = checkSceneBudget(fx.scene, fx.expectedProfile);
    assert.equal(budget.ok, true);
    assert.equal(budget.value.withinBudget, true, `${fx.id} exceeded ${fx.expectedProfile}: ${budget.issues.map((i) => i.message).join('; ')}`);
  }
});

test('legacy v4 project parses without injecting physicsScene', () => {
  const legacyV4 = {
    format: 'sculta-project',
    version: 4,
    id: 'legacy-v4',
    name: 'Old Project',
    script: 'box([1,1,1]);',
    sceneSnapshot: null,
    animationTracks: [],
    animationTime: 0,
    rigs: [],
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z'
  };
  const parsed = parseProject(JSON.stringify(legacyV4));
  assert.equal(parsed.version, 5);
  assert.equal(parsed.physicsScene, undefined);
});

// ---------- G7.32: Performance, Profiles, Pooling, Broadphase, Cancellation ----------

test('quality profiles resolve cleanly and forbid silent export downgrade', () => {
  for (const name of ['low', 'balanced', 'high', 'offline-bake', 'custom']) {
    const res = resolveProfile(name);
    assert.equal(res.ok, true);
    assert.equal(res.value.allowExportDowngrade, false);
  }
  assert.equal(PROFILE_BUDGETS.low.maxLiquidParticles < PROFILE_BUDGETS.balanced.maxLiquidParticles, true);
  assert.equal(resolveProfile('invalid-tier').ok, false);
  assert.equal(resolveProfile('custom', { allowExportDowngrade: true }).ok, false);
  assert.equal(resolveProfile('custom', { maxBodies: -5 }).ok, false);
  assert.equal(resolveProfile('custom', { maxBodies: Number.NaN }).ok, false);

  const highCustom = resolveProfile('custom', { maxLiquidParticles: 50000 });
  assert.equal(highCustom.ok, true);
  assert.ok(highCustom.issues.some((i) => i.severity === 'warning'));
});

test('spatial-hash broadphase detects overlapping pairs, AABB queries, and removals', () => {
  const sh = createSpatialHash(2.0);
  sh.upsert('a', [0, 0, 0], [1, 1, 1]);
  sh.upsert('b', [0.5, 0.5, 0.5], [1.5, 1.5, 1.5]);
  sh.upsert('c', [10, 10, 10], [11, 11, 11]);
  assert.deepEqual(sh.queryPairs(), [['a', 'b']]);
  assert.deepEqual(sh.queryAabb([0.8, 0.8, 0.8], [0.9, 0.9, 0.9]), ['a', 'b']);

  sh.upsert('b', [10.5, 10.5, 10.5], [11.5, 11.5, 11.5]);
  assert.deepEqual(sh.queryPairs(), [['b', 'c']]);
  assert.equal(sh.remove('b'), true);
  assert.deepEqual(sh.queryPairs(), []);
  sh.clear();
  assert.equal(sh.stats().itemCount, 0);
});

test('sleeping controller puts idle dynamic bodies to sleep and wakes on motion', () => {
  const sleep = createSleepController({ linearThreshold: 0.05, angularThreshold: 0.05, sleepDelaySec: 0.2 });
  const body = { id: 'b1', mode: 'dynamic', linearVelocity: [0, 0, 0], angularVelocity: [0, 0, 0] };
  let r = sleep.update([body], 0.1);
  assert.equal(r.asleepCount, 0);
  r = sleep.update([body], 0.15);
  assert.deepEqual(r.sleepingIds, ['b1']);
  assert.equal(sleep.isSleeping('b1'), true);

  body.linearVelocity = [2, 0, 0];
  r = sleep.update([body], 0.016);
  assert.deepEqual(r.wokeIds, ['b1']);
  assert.equal(sleep.isSleeping('b1'), false);
});

test('typed-array buffer pool reuses buffers with zero leaks and catches double-release', () => {
  const pool = createBufferPool();
  const a = pool.acquireFloat32(100);
  a[0] = 42;
  const u = pool.acquireUint32(64);
  u[0] = 9;
  assert.equal(pool.stats().borrowed, 2);

  pool.release(a);
  const b = pool.acquireFloat32(100);
  assert.equal(b, a);
  assert.equal(b[0], 0); // zeroed on release
  assert.equal(pool.stats().hits, 1);

  pool.release(b);
  assert.throws(() => pool.release(a)); // double release (same underlying buffer)
  assert.throws(() => pool.release(b)); // double release
  pool.release(u);

  const st = pool.stats();
  assert.equal(st.leaks, 0);
  assert.equal(st.borrowed, 0);
  assert.equal(pool.clear().leaks, 0);
});

test('adaptive substep tuner and budget monitor report p50/p95/droppedSteps/warnings', () => {
  const tuner = createAdaptiveSubstepTuner({ minSubsteps: 1, maxSubsteps: 4, targetStepMs: 8 });
  const fast = tuner.step(1 / 60, 2);
  assert.equal(fast.currentSubsteps, 4);
  const slow = tuner.step(0.5, 40);
  assert.ok(slow.currentSubsteps < 4);
  assert.ok(slow.droppedSteps > 0);
  tuner.reset();
  assert.equal(tuner.getState().currentSubsteps, 4);

  const mon = createBudgetMonitor('low');
  for (let i = 1; i <= 20; i++) {
    mon.record({ frameMs: i * 2, stepMs: i, droppedSteps: i === 20 ? 3 : 0, memoryMb: 300 });
  }
  const sum = mon.summary();
  assert.equal(sum.sampleCount, 20);
  assert.ok(sum.p50FrameMs >= 20);
  assert.ok(sum.p95FrameMs >= 38);
  assert.equal(sum.droppedSteps, 3);
  assert.equal(sum.overBudget, true);
  assert.ok(sum.warnings.length >= 3);
});

test('cooperative cancellation stops cleanly without corrupting snapshot', () => {
  let state = { count: 0 };
  const token = createCancelToken();
  const res = runCancelableSteps(
    10,
    token,
    (i) => {
      state.count += 1;
      if (i === 2) token.cancel('user stop');
    },
    () => state
  );
  assert.equal(res.ok, true);
  assert.equal(res.value.cancelled, true);
  assert.equal(res.value.completedSteps, 3);
  assert.equal(res.value.lastSafeSnapshot.count, 3);
});

// ---------- G7.05: PHYSICS_MCP_TOOLS & registerPhysicsPanel ----------

test('PHYSICS_MCP_TOOLS passes contract validation and all names start with sculta_phys_', () => {
  const check = validatePhysicsMcpTools(PHYSICS_MCP_TOOLS);
  assert.equal(check.ok, true);
  assert.ok(PHYSICS_MCP_TOOLS.length >= 20);
  for (const t of PHYSICS_MCP_TOOLS) {
    assert.match(t.name, /^sculta_phys_[a-z0-9_]+$/);
  }
});

test('MCP tools support full scene edit, playback, undo/redo, bake, benchmark, and export lifecycle', () => {
  const ctx = makeToolCtx();

  assert.equal(toolByName('sculta_phys_scene_inspect').handler(ctx).ok, true);

  const addBody = toolByName('sculta_phys_add_body').handler(ctx, { id: 'crate', mode: 'dynamic', mass: 4, position: [0, 2, 0] });
  assert.equal(addBody.ok, true);

  assert.equal(toolByName('sculta_phys_add_body').handler(ctx, { id: 'ground', mode: 'static', position: [0, 0, 0] }).ok, true);

  // Reject NaN mass & invalid dynamic concave collider
  assert.equal(toolByName('sculta_phys_add_body').handler(ctx, { id: 'bad', mode: 'dynamic', mass: Number.NaN }).ok, false);
  assert.equal(toolByName('sculta_phys_add_collider').handler(ctx, { bodyId: 'crate', shape: 'triangleMesh' }).ok, false);

  assert.equal(toolByName('sculta_phys_add_collider').handler(ctx, { id: 'c1', bodyId: 'crate', shape: 'box', size: [1, 1, 1] }).ok, true);
  assert.equal(toolByName('sculta_phys_update_collider').handler(ctx, { id: 'c1', ccd: true }).ok, true);
  assert.equal(toolByName('sculta_phys_update_body').handler(ctx, { id: 'crate', mass: 8 }).ok, true);

  assert.equal(toolByName('sculta_phys_add_constraint').handler(ctx, { id: 'j1', kind: 'hinge', bodyA: 'crate', bodyB: 'ground' }).ok, true);
  assert.equal(toolByName('sculta_phys_update_constraint').handler(ctx, { id: 'j1', breakForce: 100 }).ok, true);

  assert.equal(toolByName('sculta_phys_add_emitter').handler(ctx, { domain: 'liquid', maxParticles: 1500 }).ok, true);
  assert.equal(toolByName('sculta_phys_add_emitter').handler(ctx, { domain: 'smoke', resolution: [16, 16, 16] }).ok, true);
  assert.equal(toolByName('sculta_phys_add_fracture').handler(ctx, { targetId: 'crate', fragmentCount: 16 }).ok, true);
  assert.equal(toolByName('sculta_phys_set_settings').handler(ctx, { qualityProfile: 'balanced', gravity: [0, -9.81, 0] }).ok, true);

  assert.equal(toolByName('sculta_phys_play').handler(ctx).ok, true);
  assert.equal(toolByName('sculta_phys_pause').handler(ctx).ok, true);
  assert.equal(toolByName('sculta_phys_step').handler(ctx, { steps: 3 }).ok, true);

  // Destructive approval gate
  ctx.requireApproval = true;
  ctx.approved = false;
  assert.equal(toolByName('sculta_phys_remove_body').handler(ctx, { id: 'crate' }).ok, false);
  assert.equal(toolByName('sculta_phys_reset').handler(ctx).ok, false);
  assert.equal(toolByName('sculta_phys_bake').handler(ctx, { targetId: 'crate' }).ok, false);
  ctx.approved = true;

  // Bake rejects topologyChanging skeleton
  assert.equal(toolByName('sculta_phys_bake').handler(ctx, { targetId: 'splash', targetKind: 'skeleton', topologyChanging: true }).ok, false);
  assert.equal(toolByName('sculta_phys_bake').handler(ctx, { targetId: 'crate', targetKind: 'object', durationSec: 2 }).ok, true);

  assert.equal(toolByName('sculta_phys_cache_inspect').handler(ctx).ok, true);
  assert.equal(toolByName('sculta_phys_benchmark').handler(ctx, { profile: 'balanced' }).ok, true);
  const exp = toolByName('sculta_phys_export').handler(ctx, { target: 'roblox' });
  assert.equal(exp.ok, true);
  assert.ok(exp.value.warnings.length > 0); // warns on live liquid/volume export to Roblox

  // Remove & undo/redo
  assert.equal(toolByName('sculta_phys_remove_constraint').handler(ctx, { id: 'j1' }).ok, true);
  assert.equal(toolByName('sculta_phys_remove_collider').handler(ctx, { id: 'c1' }).ok, true);
  assert.equal(toolByName('sculta_phys_remove_body').handler(ctx, { id: 'crate' }).ok, true);
  assert.equal(toolByName('sculta_phys_undo').handler(ctx).ok, true);
  assert.equal(toolByName('sculta_phys_redo').handler(ctx).ok, true);
  assert.equal(toolByName('sculta_phys_reset').handler(ctx).ok, true);

  // Direct bake contract rejection check
  assert.throws(() => createBakeSampleContract({ targetKind: 'skeleton', topologyChanging: true }));
});

test('registerPhysicsPanel validates host and supports headless lifecycle + multi-select', () => {
  assert.throws(() => registerPhysicsPanel({}));
  let scene = getBenchmarkFixture('stacked-crates').scene;
  const panel = registerPhysicsPanel({
    root: null,
    viewport: null,
    getScene: () => scene,
    setScene: (next) => { scene = next; }
  });
  assert.equal(panel.id, 'gap7-physics-editor');
  assert.equal(panel.tools, PHYSICS_MCP_TOOLS);
  assert.deepEqual(panel.selectBody('crate-0', false), ['crate-0']);
  assert.deepEqual(panel.selectBody('crate-1', true), ['crate-0', 'crate-1']);
  assert.equal(panel.refresh().ok, true);
  panel.dispose();
  assert.deepEqual(panel.getState().selectedIds, []);
});
