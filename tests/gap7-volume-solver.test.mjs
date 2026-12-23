import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmoke } from '../app/src/main/assets/js/fluid-core.mjs';
import { validateBakeContract } from '../app/src/main/assets/js/physics-contract.mjs';
import {
  VOLUME_SCHEMA,
  VOLUME_SCHEMA_VERSION,
  VOLUME_QUALITY_PROFILES,
  ADVECTION_SCHEMES,
  createVolumeSolver,
  blackbodyColor,
  VolumeCache,
  bakeVolumeSequence,
  createOfflineBakeDescriptor,
  createVolumeFlipbookContract
} from '../app/src/main/assets/js/volume-solver.mjs';

test('G7.19: solver validates inputs and rejects NaN/Infinity/bad dims', () => {
  assert.throws(() => createVolumeSolver({ dims: [2, 2, 1] }), RangeError);
  assert.throws(() => createVolumeSolver({ dims: [16, 16, 1], buoyancy: NaN }), RangeError);
  assert.throws(() => createVolumeSolver({ dims: [16, 16, 1], wind: [0, Infinity, 0] }), TypeError);
  assert.throws(() => createVolumeSolver({ pressureSolver: 'spectral-magic' }), RangeError);
  assert.throws(() => createVolumeSolver({ boundaryMode: 'warp' }), RangeError);
  assert.throws(() => createVolumeSolver({ advectionScheme: 'teleporter' }), RangeError);
  assert.deepEqual(ADVECTION_SCHEMES, ['maccormack', 'semi-lagrangian']);

  const solver = createVolumeSolver({ dims: [16, 16, 1] });
  assert.equal(solver.config.advectionScheme, 'maccormack');
  assert.ok(solver.config.vorticity >= 2.0, `expected default vorticity >= 2.0, got ${solver.config.vorticity}`);
  assert.throws(() => solver.step(0), RangeError);
  assert.throws(() => solver.step(NaN), RangeError);
  assert.throws(() => solver.step(Infinity), RangeError);
  assert.throws(() => solver.addBlob(0.5, 0.5, 0.1, NaN), RangeError);
  assert.throws(() => solver.setWind([1, NaN, 0]), TypeError);
});

test('G7.19: Gauss-Seidel and Jacobi projection keep 2D and 3D divergence low', () => {
  for (const [label, dims, pressureSolver] of [
    ['2D-GS', [20, 24, 1], 'gauss-seidel'],
    ['2D-Jacobi', [20, 24, 1], 'jacobi'],
    ['3D-GS', [12, 14, 12], 'gauss-seidel'],
    ['3D-Jacobi', [12, 14, 12], 'jacobi']
  ]) {
    const s = createVolumeSolver({ dims, pressureSolver, iterations: 24, boundaryMode: 'closed', seed: 101 });
    s.addSmokeEmitter({ position: [0.5, 0.2, 0.5], radius: 0.14, densityRate: 6, velocity: [0, 2.5, 0] });
    for (let i = 0; i < 12; i++) {
      const info = s.step(1 / 30);
      assert.ok(info.substeps >= 1);
    }
    const stats = s.divergenceStats();
    assert.equal(s.hasNonFinite(), false, `${label} produced NaN/Infinity`);
    assert.ok(Number.isFinite(stats.meanAbs) && stats.meanAbs < 0.8, `${label} mean divergence too high: ${stats.meanAbs}`);
  }
});

test('G7.19: baseline fluid-core.mjs remains intact and comparable', () => {
  const base = createSmoke({ size: 24, iterations: 16, buoyancy: 1.8, dissipation: 0.15, vorticity: 2.0 });
  base.addBlob(0.5, 0.2, 0.12, 4.0);
  const h0 = base.height();
  for (let i = 0; i < 15; i++) base.step(1 / 30);
  const h1 = base.height();
  assert.ok(h1 > h0, 'baseline fluid-core plume should rise');

  const vol = createVolumeSolver({ dims: [24, 24, 1], iterations: 16, buoyancy: 1.8, dissipation: 0.15, vorticity: 2.0 });
  vol.addBlob(0.5, 0.2, 0.12, 4.0);
  const vy0 = vol.centerOfMass('density')[1];
  for (let i = 0; i < 15; i++) vol.step(1 / 30);
  const vy1 = vol.centerOfMass('density')[1];
  assert.ok(vy1 > vy0, 'volume-solver plume should rise');
  assert.equal(vol.boundaryLeakage(), 0, 'closed volume-solver should have zero boundary leakage');
});

test('G7.19: CFL substepping clamps large velocities and keeps simulation finite', () => {
  const s = createVolumeSolver({ dims: [16, 16, 1], cflFactor: 0.5, maxSubsteps: 8, maxSpeed: 8 });
  s.addBlob(0.5, 0.2, 0.12, 4.0);
  s.addVelocity(0.5, 0.2, 0, 5.0);
  const res = s.step(1 / 20);
  assert.ok(res.substeps > 1, `expected CFL substepping > 1, got ${res.substeps}`);
  for (let i = 0; i < 5; i++) s.step(1 / 20);
  assert.equal(s.hasNonFinite(), false);
});

test('G7.19: deterministic seed reproducibility and snapshot/restore round-trip', () => {
  const run = (seed) => {
    const s = createVolumeSolver({ dims: [16, 20, 1], seed, vorticity: 3.0 });
    s.addSmokeEmitter({ position: [0.5, 0.18, 0.5], radius: 0.12, densityRate: 5, velocity: [0.2, 1.5, 0], noise: 0.4 });
    for (let i = 0; i < 8; i++) s.step(1 / 30);
    return s;
  };
  const a = run(42);
  const b = run(42);
  const c = run(99);
  assert.deepEqual(Array.from(a.getStateView().density), Array.from(b.getStateView().density));
  assert.notDeepEqual(Array.from(a.getStateView().density), Array.from(c.getStateView().density));

  const snap = a.snapshot();
  assert.equal(snap.schema, VOLUME_SCHEMA);
  assert.equal(snap.version, VOLUME_SCHEMA_VERSION);
  const midMass = a.totalMass('density');
  a.step(1 / 30);
  a.step(1 / 30);
  a.restore(snap);
  assert.equal(a.totalMass('density'), midMass);
});

test('G7.20: smoke plume rises, deflects around obstacle, obeys wind, and has zero boundary leakage', () => {
  // 1. Free rising plume (released puff avoids emitter anchoring the center of mass)
  const free = createVolumeSolver({ dims: [24, 32, 1], boundaryMode: 'closed', buoyancy: 5.0, vorticity: 2.0, dissipation: 0.05 });
  free.addBlob(0.5, 0.18, 0.12, 8.0);
  const yStart = free.centerOfMass('density')[1];
  for (let i = 0; i < 30; i++) free.step(1 / 30);
  const yEnd = free.centerOfMass('density')[1];
  assert.ok(yEnd > yStart + 0.12, `expected plume rise > 0.12, got ${(yEnd - yStart).toFixed(4)}`);
  assert.equal(free.boundaryLeakage(), 0, 'closed domain must have zero boundary leakage');

  // 2. Obstacle deflection
  const obs = createVolumeSolver({ dims: [24, 32, 1], boundaryMode: 'closed', buoyancy: 6.0, vorticity: 1.5, dissipation: 0.05 });
  obs.addBoxObstacle([0.35, 0.42, 0], [0.65, 0.55, 1]);
  obs.addSmokeEmitter({ position: [0.5, 0.25, 0.5], radius: 0.1, densityRate: 10, velocity: [0, 3.0, 0] });
  for (let i = 0; i < 45; i++) obs.step(1 / 30);
  const state = obs.getStateView();
  let insideSolidDensity = 0;
  for (let i = 0; i < state.solid.length; i++) {
    if (state.solid[i]) insideSolidDensity += Math.abs(state.density[i]);
  }
  assert.equal(insideSolidDensity, 0, 'smoke must not penetrate solid obstacle voxels');
  assert.equal(obs.boundaryLeakage(), 0, 'obstacle domain must have zero boundary leakage');

  // Check smoke deflected around sides of obstacle
  const [sx] = state.stride;
  let sideDensity = 0;
  for (let j = 13; j <= 18; j++) {
    for (let i = 2; i <= 8; i++) sideDensity += state.density[i + j * sx];
    for (let i = 17; i <= 23; i++) sideDensity += state.density[i + j * sx];
  }
  assert.ok(sideDensity > 0.005, `expected smoke to deflect around obstacle sides, got ${sideDensity}`);

  // 3. Wind shifts plume horizontally
  const windy = createVolumeSolver({ dims: [24, 24, 1], boundaryMode: 'closed', wind: [2.5, 0, 0], windDrag: 3.0, buoyancy: 1.5 });
  windy.addSmokeEmitter({ position: [0.3, 0.2, 0.5], radius: 0.09, densityRate: 6 });
  for (let i = 0; i < 20; i++) windy.step(1 / 30);
  assert.ok(windy.centerOfMass('density')[0] > 0.42, `expected +X wind drift, got x=${windy.centerOfMass('density')[0]}`);
  assert.equal(windy.boundaryLeakage(), 0);
});

test('G7.21: fire combustion consumes fuel, raises heat, emits soot/smoke, and cools down', () => {
  const s = createVolumeSolver({
    dims: [20, 28, 1],
    ignitionTemp: 0.4,
    burnRate: 4.0,
    heatRelease: 2.2,
    smokeYield: 1.1,
    coolingRate: 1.0,
    dissipation: 0.05
  });
  s.addFuelBlob(0.5, 0.2, 0.5, 0.14, 2.0, 1.2);
  const fuel0 = s.totalMass('fuel');
  for (let i = 0; i < 20; i++) s.step(1 / 30);
  const m = s.metrics();
  assert.ok(m.totalFuelBurned > 0.1, `expected fuel burned > 0.1, got ${m.totalFuelBurned}`);
  assert.ok(m.fuelMass < fuel0, 'fuel mass should decrease during combustion');
  assert.ok(m.totalHeatReleased > 0, 'combustion should release heat');
  assert.ok(m.densityMass > 0.1, 'combustion should emit soot/smoke');

  // Verify cooling when no more fuel burns
  const heatPeak = s.totalMass('temperature');
  const sCool = createVolumeSolver({ dims: [16, 16, 1], enableFire: false, coolingRate: 2.5, buoyancy: 0.2 });
  sCool.addFuelBlob(0.5, 0.5, 0.5, 0.15, 0.0, 1.5);
  const hInit = sCool.totalMass('temperature');
  for (let i = 0; i < 20; i++) sCool.step(1 / 30);
  assert.ok(sCool.totalMass('temperature') < hInit * 0.5, 'temperature should cool significantly');
  assert.ok(heatPeak >= 0);

  // Below ignition threshold, no combustion should happen
  const cold = createVolumeSolver({ dims: [16, 16, 1], ignitionTemp: 0.8, enableFire: true });
  cold.addFuelBlob(0.5, 0.5, 0.5, 0.15, 1.5, 0.2);
  for (let i = 0; i < 10; i++) cold.step(1 / 30);
  assert.equal(cold.metrics().totalFuelBurned, 0, 'sub-ignition fuel must not burn');

  // Blackbody ramp checks
  assert.deepEqual(blackbodyColor(0.0), [0, 0, 0]);
  const warm = blackbodyColor(0.5);
  const hot = blackbodyColor(1.4);
  assert.ok(warm[0] > warm[2], 'low-temperature flame should be red/orange biased');
  assert.ok(hot[0] + hot[1] + hot[2] > warm[0] + warm[1] + warm[2], 'higher temperature should be brighter');
});

test('G7.23: VolumeCache bounds memory, scrubs arbitrarily, and rejects bad snapshots', () => {
  const s = createVolumeSolver({ dims: [12, 12, 1] });
  const snap0 = s.snapshot();
  const singleBytes = snap0.density.byteLength * 7 + snap0.solid.byteLength;
  const cache = new VolumeCache({ maxFrames: 4, maxBytes: singleBytes * 4 + 1024 });

  assert.equal(cache.store(0, { schema: 'wrong' }).ok, false);
  assert.equal(cache.store(-1, snap0).ok, false);

  for (let f = 0; f < 6; f++) {
    s.step(1 / 30);
    const res = cache.store(f, s.snapshot());
    assert.equal(res.ok, true);
  }
  const stats = cache.stats();
  assert.equal(stats.frameCount, 4);
  assert.equal(stats.evictions, 2);
  assert.deepEqual(cache.frameIndices(), [2, 3, 4, 5]);
  assert.equal(cache.scrub(3).exact, true);
  assert.equal(cache.scrub(0).exact, false);
  assert.equal(cache.scrub(0).frameIndex, 2);
});

test('G7.23: bakeVolumeSequence supports cancellation, offline descriptor, and flipbook contract', () => {
  const s = createVolumeSolver({ dims: [12, 16, 1] });
  s.addFireEmitter({ position: [0.5, 0.2, 0.5], radius: 0.12 });

  const controller = new AbortController();
  const cancelled = bakeVolumeSequence(s, {
    startFrame: 0,
    endFrame: 10,
    fps: 30,
    signal: controller.signal,
    onProgress: ({ completedFrames }) => {
      if (completedFrames === 3) controller.abort();
    }
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.completedFrames, 3);

  const desc = createOfflineBakeDescriptor(s, { startFrame: 0, endFrame: 30, fps: 30 });
  assert.equal(desc.schema, 'sculta.volume-offline-bake');
  assert.equal(desc.liveVolumetric, false);
  assert.deepEqual(desc.dims, VOLUME_QUALITY_PROFILES['offline-bake'].dims);
  assert.equal(desc.solver.advectionScheme, 'maccormack');

  const contract = createVolumeFlipbookContract({ cols: 4, rows: 4, frameCount: 16, cellWidth: 64, cellHeight: 64, fps: 24 });
  assert.equal(validateBakeContract(contract).ok, true);
  assert.equal(contract.targetKind, 'flipbook');
  assert.equal(contract.topologyChanging, false);
  assert.equal(contract.flipbook.robloxParticleEmitter.FlipbookLayout, 'Grid4x4');
  assert.equal(contract.flipbook.isBakedApproximation, true);
  assert.equal(contract.flipbook.liveVolumetric, false);
});

test('Bug 4a: MacCormack advection preserves crisper billowing eddies without overshoot, NaNs, or leakage', () => {
  const runScheme = (advectionScheme) => {
    const s = createVolumeSolver({ dims: [28, 40, 1], advectionScheme, seed: 77 });
    s.addFireEmitter({ position: [0.5, 0.15, 0.5], radius: 0.12 });
    for (let i = 0; i < 32; i++) s.step(1 / 30);
    const st = s.getStateView();
    const [nx, ny] = st.dims;
    const [sx] = st.stride;
    let gradEnergy = 0;
    let minVal = Infinity;
    let maxVal = 0;
    for (let j = 2; j < ny; j++) {
      for (let i = 2; i < nx; i++) {
        const idx = i + j * sx;
        const d = st.density[idx];
        if (d < minVal) minVal = d;
        if (d > maxVal) maxVal = d;
        const gx = st.density[idx + 1] - st.density[idx - 1];
        const gy = st.density[idx + sx] - st.density[idx - sx];
        gradEnergy += gx * gx + gy * gy;
      }
    }
    return { solver: s, gradEnergy, minVal, maxVal };
  };

  const mc = runScheme('maccormack');
  const sl = runScheme('semi-lagrangian');

  assert.equal(mc.solver.hasNonFinite(), false);
  assert.equal(mc.solver.boundaryLeakage(), 0);
  assert.ok(mc.minVal >= 0, `MacCormack limiter must prevent negative density, got ${mc.minVal}`);
  assert.ok(
    mc.gradEnergy > sl.gradEnergy * 1.4,
    `expected MacCormack gradient energy (${mc.gradEnergy.toFixed(2)}) > 1.4x semi-Lagrangian (${sl.gradEnergy.toFixed(2)})`
  );

  // Pure blob advection must strictly respect min/max bounds (zero overshoot)
  const blobCheck = createVolumeSolver({ dims: [20, 24, 1], advectionScheme: 'maccormack', dissipation: 0, buoyancy: 1.5 });
  blobCheck.addBlob(0.5, 0.25, 0.14, 12.0);
  let initMax = 0;
  for (const val of blobCheck.getStateView().density) if (val > initMax) initMax = val;
  for (let i = 0; i < 12; i++) blobCheck.step(1 / 30);
  let afterMax = 0;
  let afterMin = Infinity;
  for (const val of blobCheck.getStateView().density) {
    if (val > afterMax) afterMax = val;
    if (val < afterMin) afterMin = val;
  }
  assert.ok(afterMin >= 0, `MacCormack blob minimum must stay >= 0, got ${afterMin}`);
  assert.ok(afterMax <= initMax + 1e-5, `MacCormack limiter must not overshoot initial peak (${afterMax} vs ${initMax})`);
  assert.equal(blobCheck.boundaryLeakage(), 0);
  assert.equal(blobCheck.hasNonFinite(), false);
});

test('Bug 4a: default 3D fire emitter ignites richly with curl turbulence, vorticity, and zero leakage', () => {
  const s1 = createVolumeSolver({ dims: [16, 24, 16], seed: 1337 });
  s1.addFireEmitter({ position: [0.5, 0.16, 0.5], radius: 0.14 });
  const s2 = createVolumeSolver({ dims: [16, 24, 16], seed: 9001 });
  s2.addFireEmitter({ position: [0.5, 0.16, 0.5], radius: 0.14 });

  for (let i = 0; i < 20; i++) {
    s1.step(1 / 30);
    s2.step(1 / 30);
  }

  const m1 = s1.metrics();
  assert.equal(m1.nonFinite, false);
  assert.equal(m1.boundaryLeakage, 0);
  assert.ok(m1.totalFuelBurned > 5.0, `default 3D fire emitter must ignite and burn fuel, got ${m1.totalFuelBurned}`);
  assert.ok(m1.densityMass > 20.0, `expected rich billowing smoke mass > 20, got ${m1.densityMass}`);
  assert.ok(m1.heatEnergy > 15.0, `expected vibrant flame heat energy > 15, got ${m1.heatEnergy}`);

  // Different seeds must produce distinct curl-perturbed plumes even with emitter noise=0
  assert.notDeepEqual(Array.from(s1.getStateView().density), Array.from(s2.getStateView().density));
});

test('Bug 4a: rich incandescent blackbodyColor progresses crimson -> orange -> gold -> white-yellow core', () => {
  const crimson = blackbodyColor(0.35);
  const orange = blackbodyColor(0.85);
  const gold = blackbodyColor(1.20);
  const core = blackbodyColor(1.50);
  const hdrCore = blackbodyColor(1.80, { hdr: true });
  const planckHot = blackbodyColor(1.40, { curve: 'planck' });

  assert.ok(crimson[0] > 0.3 && crimson[0] > crimson[1] * 4 && crimson[2] < 0.05, `expected deep crimson, got ${crimson}`);
  assert.ok(orange[0] > 0.9 && orange[1] > 0.3 && orange[1] < 0.7 && orange[2] < 0.15, `expected vivid orange, got ${orange}`);
  assert.ok(gold[0] > 0.95 && gold[1] > 0.75 && gold[2] > 0.15 && gold[2] < 0.5, `expected golden yellow, got ${gold}`);
  assert.ok(core[0] > 0.95 && core[1] > 0.92 && core[2] > 0.7, `expected white-yellow core, got ${core}`);
  assert.ok(hdrCore[0] > 1.5, `expected HDR core radiance > 1.5, got ${hdrCore}`);
  assert.ok(planckHot[0] > 0.5 && planckHot[0] <= 1.0, 'planck fallback curve should remain supported');
});
