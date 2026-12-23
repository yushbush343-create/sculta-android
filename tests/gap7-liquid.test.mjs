import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LIQUID_COUPLING_MODES,
  LIQUID_PROFILES,
  resolveLiquidProfile,
  validateLiquidConfig,
  createLiquidSim,
  fillLiquidBox,
  addLiquidEmitter,
  addLiquidDrain,
  addLiquidObstacle,
  setLiquidObstacle,
  snapshotLiquid,
  restoreLiquid,
  cloneLiquidSim,
  stepLiquid,
  liquidMetrics,
  createFlipLite2D,
  fillFlipLite2D,
  stepFlipLite2D,
  flipLiteMetrics,
  compareLiquidMethods,
  createLiquidCache,
  cachePut,
  createLiquidSequence,
  scrubLiquidFrame,
  liquidFrameMesh,
  bakeLiquidMeshSequence,
  classifyLiquidSim
} from '../app/src/main/assets/js/liquid-solver.mjs';

import {
  LIQUID_PARTICLE_CLASS,
  createLiquidMaterialSlot,
  classifyLiquidParticles,
  buildLiquidDensityField,
  extractIsoSurface,
  smoothMeshLaplacian,
  computeSmoothVertexNormals,
  meshSignedVolume,
  extractLiquidSurface
} from '../app/src/main/assets/js/liquid-surface.mjs';

import { validateBakeContract } from '../app/src/main/assets/js/physics-contract.mjs';

test('G7.15: config validation rejects NaN/Infinity/invalid domain/bad coupling', () => {
  assert.equal(validateLiquidConfig({ particleSpacing: NaN }).ok, false);
  assert.equal(validateLiquidConfig({ particleSpacing: Infinity }).ok, false);
  assert.equal(validateLiquidConfig({ gravity: [0, NaN, 0] }).ok, false);
  assert.equal(validateLiquidConfig({ domain: { min: [1, 0, 0], max: [0, 1, 1] } }).ok, false);
  assert.equal(validateLiquidConfig({ coupling: 'invalid' }).ok, false);
  assert.equal(validateLiquidConfig({ viscosity: 1.5 }).ok, false);
  assert.equal(validateLiquidConfig({ cohesion: -0.1 }).ok, false);
  assert.equal(validateLiquidConfig({ profile: 'unknown' }).ok, false);
  assert.deepEqual(LIQUID_COUPLING_MODES, ['one-way', 'two-way']);
  assert.equal(validateLiquidConfig({ profile: 'balanced' }).ok, true);
  assert.throws(() => createLiquidSim({ particleSpacing: -0.05 }), RangeError);
  assert.throws(() => resolveLiquidProfile('bogus'), RangeError);
});

test('G7.15: domain bounds, particle cap, emitters, drains, mass conservation, determinism', () => {
  const mk = (seed) => {
    const sim = createLiquidSim({
      domain: { min: [0, 0, 0], max: [0.6, 0.6, 0.6] },
      particleSpacing: 0.06,
      profile: 'low',
      maxParticles: 60,
      seed
    });
    addLiquidEmitter(sim, { id: 'e0', position: [0.3, 0.45, 0.3], direction: [0, -1, 0], speed: 1.2, rate: 200, radius: 0.04 });
    addLiquidDrain(sim, { id: 'd0', shape: 'box', position: [0.3, 0.05, 0.3], halfExtents: [0.3, 0.06, 0.3] });
    return sim;
  };
  const a = mk(42), b = mk(42), c = mk(99);
  for (let i = 0; i < 20; i++) {
    stepLiquid(a, 1 / 30);
    stepLiquid(b, 1 / 30);
    stepLiquid(c, 1 / 30);
  }
  const ma = liquidMetrics(a);
  assert.equal(ma.outsideDomain, 0);
  assert.equal(ma.nonFinite, 0);
  assert.ok(ma.spawned > 0);
  assert.ok(ma.drained > 0, 'drain should remove particles reaching floor');
  assert.ok(ma.massConservationError < 1e-10, `mass conservation error ${ma.massConservationError}`);
  // Deterministic replay with identical seed
  assert.equal(a.n, b.n);
  assert.deepEqual(Array.from(a.pos.subarray(0, a.n * 3)), Array.from(b.pos.subarray(0, b.n * 3)));
  // Different seed produces different stream positions
  const samePos = a.n === c.n && a.pos.subarray(0, a.n * 3).every((v, i) => v === c.pos[i]);
  assert.equal(samePos, false, 'different seeds should diverge');

  // Particle cap enforcement
  const capped = createLiquidSim({ domain: { min: [0, 0, 0], max: [0.6, 0.6, 0.6] }, particleSpacing: 0.06, maxParticles: 10 });
  const added = fillLiquidBox(capped, { min: [0.1, 0.1, 0.1], max: [0.5, 0.5, 0.5] });
  assert.equal(added, 10);
  assert.equal(capped.n, 10);
  assert.ok(capped.rejected > 0);
});

test('G7.15: viscosity damps relative motion and cohesion attracts neighbours', () => {
  const mkVisc = (viscosity) => {
    const sim = createLiquidSim({
      domain: { min: [0, 0, 0], max: [0.8, 0.8, 0.8] },
      particleSpacing: 0.06,
      gravity: [0, 0, 0],
      viscosity,
      cohesion: 0,
      profile: 'balanced'
    });
    fillLiquidBox(sim, { min: [0.2, 0.2, 0.2], max: [0.45, 0.45, 0.45] }, [0, 0, 0]);
    for (let i = 0; i < sim.n; i++) {
      sim.vel[3 * i] = i % 2 === 0 ? 1.5 : -1.5;
    }
    for (let s = 0; s < 10; s++) stepLiquid(sim, 1 / 60);
    return liquidMetrics(sim).kineticEnergy;
  };
  const keLow = mkVisc(0.0);
  const keHigh = mkVisc(0.6);
  assert.ok(keHigh < keLow, `high viscosity (${keHigh}) should damp KE vs zero viscosity (${keLow})`);

  // Cohesion pulls separated particles closer than zero cohesion
  const mkCoh = (cohesion) => {
    const sim = createLiquidSim({
      domain: { min: [0, 0, 0], max: [0.8, 0.8, 0.8] },
      particleSpacing: 0.06,
      gravity: [0, 0, 0],
      viscosity: 0.05,
      cohesion,
      profile: 'balanced'
    });
    fillLiquidBox(sim, { min: [0.25, 0.25, 0.25], max: [0.45, 0.45, 0.45] });
    for (let s = 0; s < 15; s++) stepLiquid(sim, 1 / 60);
    let rSum = 0;
    const cm = liquidMetrics(sim).centerOfMass;
    for (let i = 0; i < sim.n; i++) {
      rSum += Math.hypot(sim.pos[3 * i] - cm[0], sim.pos[3 * i + 1] - cm[1], sim.pos[3 * i + 2] - cm[2]);
    }
    return rSum / sim.n;
  };
  assert.ok(mkCoh(0.8) < mkCoh(0.0), 'cohesion should pull cluster tighter');
});

test('G7.15: snapshot/restore round-trip is isolated and deterministic', () => {
  const sim = createLiquidSim({ domain: { min: [0, 0, 0], max: [0.6, 0.6, 0.6] }, particleSpacing: 0.06 });
  fillLiquidBox(sim, { min: [0.05, 0.2, 0.05], max: [0.35, 0.5, 0.35] });
  stepLiquid(sim, 1 / 30);
  const snap = snapshotLiquid(sim);
  const clone = cloneLiquidSim(sim);
  for (let i = 0; i < 5; i++) stepLiquid(sim, 1 / 30);
  const restored = restoreLiquid(snap);
  for (let i = 0; i < 5; i++) stepLiquid(restored, 1 / 30);
  for (let i = 0; i < 5; i++) stepLiquid(clone, 1 / 30);
  assert.deepEqual(Array.from(sim.pos.subarray(0, sim.n * 3)), Array.from(restored.pos.subarray(0, restored.n * 3)));
  assert.deepEqual(Array.from(sim.pos.subarray(0, sim.n * 3)), Array.from(clone.pos.subarray(0, clone.n * 3)));
});

test('G7.16: moving sphere/box/capsule obstacles, splash response, one-way vs two-way coupling', () => {
  const run = (coupling) => {
    const sim = createLiquidSim({
      domain: { min: [0, 0, 0], max: [0.8, 0.8, 0.8] },
      particleSpacing: 0.06,
      coupling,
      splash: 0.5
    });
    fillLiquidBox(sim, { min: [0.1, 0.0, 0.1], max: [0.7, 0.35, 0.7] });
    addLiquidObstacle(sim, { id: 'sph', shape: 'sphere', position: [0.4, 0.2, 0.4], velocity: [0, -2.0, 0], radius: 0.1, mass: 1 });
    addLiquidObstacle(sim, { id: 'box', shape: 'box', position: [0.22, 0.12, 0.22], velocity: [0.4, 0, 0], halfExtents: [0.06, 0.08, 0.06], mass: 2 });
    addLiquidObstacle(sim, { id: 'cap', shape: 'capsule', position: [0.58, 0.2, 0.58], velocity: [0, 0, -0.5], radius: 0.05, halfHeight: 0.08, mass: 1 });
    const res = stepLiquid(sim, 1 / 30);
    return { sim, res };
  };

  const oneWay = run('one-way');
  const twoWay = run('two-way');
  assert.equal(oneWay.res.forces.length, 3);
  for (const f of oneWay.res.forces) {
    assert.equal(f.coupling, 'one-way');
    assert.deepEqual(f.buoyancy, [0, 0, 0]);
    assert.deepEqual(f.splash, [0, 0, 0]);
    assert.deepEqual(f.force, [0, 0, 0]);
  }
  const sphForce = twoWay.res.forces.find((f) => f.id === 'sph');
  assert.equal(sphForce.coupling, 'two-way');
  assert.ok(sphForce.submergedVolume > 0, `expected submergedVolume > 0, got ${sphForce.submergedVolume}`);
  assert.ok(sphForce.buoyancy[1] > 0, `expected upward buoyancy > 0, got ${sphForce.buoyancy[1]}`);
  assert.ok(sphForce.splash[1] > 0, `expected upward splash impulse > 0 on downward-moving sphere, got ${sphForce.splash[1]}`);
  assert.ok(sphForce.force.every(Number.isFinite));

  setLiquidObstacle(twoWay.sim, 'sph', { position: [0.4, 0.5, 0.4], velocity: [0, 0, 0] });
  assert.throws(() => setLiquidObstacle(twoWay.sim, 'missing', { position: [0, 0, 0] }), RangeError);
  assert.equal(liquidMetrics(twoWay.sim).nonFinite, 0);
});

test('G7.17: density field, iso-surface, Taubin vs Laplacian, smooth normals, classification, material slot', () => {
  const spacing = 0.06;
  const sim = createLiquidSim({ domain: { min: [0, 0, 0], max: [0.8, 0.8, 0.8] }, particleSpacing: spacing });
  fillLiquidBox(sim, { min: [0.15, 0.15, 0.15], max: [0.45, 0.45, 0.45] });
  // Add an isolated fast spray particle far from the bulk
  const nBulk = sim.n;
  const pos = new Float32Array((nBulk + 1) * 3);
  const vel = new Float32Array((nBulk + 1) * 3);
  for (let i = 0; i < nBulk * 3; i++) { pos[i] = sim.pos[i]; vel[i] = sim.vel[i]; }
  pos[3 * nBulk] = 0.75; pos[3 * nBulk + 1] = 0.75; pos[3 * nBulk + 2] = 0.75;
  vel[3 * nBulk] = 3.0; vel[3 * nBulk + 1] = 2.0; vel[3 * nBulk + 2] = 0.0;

  const cls = classifyLiquidParticles(pos, nBulk + 1, vel, { spacing });
  assert.equal(cls.labels[nBulk], LIQUID_PARTICLE_CLASS.spray);
  assert.ok(cls.counts.bulk > 0);
  assert.ok(cls.counts.spray >= 1);

  const slot = createLiquidMaterialSlot({ slot: 'water', materialId: 'mat_water_01', ior: 1.333 });
  assert.equal(slot.slot, 'water');
  assert.equal(slot.materialId, 'mat_water_01');
  assert.equal(slot.hint.kind, 'liquid');

  const field = buildLiquidDensityField(pos, nBulk, { spacing, cellSize: spacing });
  assert.equal(field.empty, false);
  const raw = extractIsoSurface(field);
  assert.ok(raw.positions.length > 0 && raw.indices.length > 0);
  const volRaw = Math.abs(meshSignedVolume(raw.positions, raw.indices));
  const taubin = smoothMeshLaplacian(raw.positions, raw.indices, { iterations: 4, taubin: true });
  const plain = smoothMeshLaplacian(raw.positions, raw.indices, { iterations: 4, taubin: false });
  const volTaubin = Math.abs(meshSignedVolume(taubin, raw.indices));
  const volPlain = Math.abs(meshSignedVolume(plain, raw.indices));
  assert.ok(Math.abs(volTaubin - volRaw) <= Math.abs(volPlain - volRaw), 'Taubin smoothing should preserve volume better than plain Laplacian');

  const normals = computeSmoothVertexNormals(taubin, raw.indices);
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    assert.ok(Math.abs(l - 1) < 1e-4, `normal length ${l} not unit`);
  }

  const surf = extractLiquidSurface(pos, nBulk + 1, { spacing, velocities: vel, material: { slot: 'water', materialId: 'mat_0' } });
  assert.ok(surf.vertexCount > 0 && surf.triangleCount > 0);
  assert.equal(surf.materialSlots[0].materialId, 'mat_0');
  assert.ok(surf.secondary.some((s) => s.index === nBulk && s.kind === LIQUID_PARTICLE_CLASS.spray));
  assert.ok(classifyLiquidSim(sim).counts.bulk > 0);

  // Reject NaN positions
  const bad = new Float32Array([0, NaN, 0]);
  assert.throws(() => buildLiquidDensityField(bad, 1, { spacing }), RangeError);
});

test('G7.18: cache eviction/pinning, scrub, cancellation rollback, profiles, mesh-sequence bake contract', () => {
  assert.deepEqual(Object.keys(LIQUID_PROFILES), ['low', 'balanced', 'high', 'offline-bake']);

  const cache = createLiquidCache(3);
  cachePut(cache, 0, { id: 0 });
  cachePut(cache, 1, { id: 1 });
  cachePut(cache, 2, { id: 2 });
  cachePut(cache, 3, { id: 3 });
  assert.equal(cache.frames.has(0), true, 'frame 0 stays pinned');
  assert.equal(cache.frames.size, 3);
  assert.ok(cache.evictions >= 1);

  const sim = createLiquidSim({ domain: { min: [0, 0, 0], max: [0.6, 0.6, 0.6] }, particleSpacing: 0.08, profile: 'low' });
  fillLiquidBox(sim, { min: [0.1, 0.2, 0.1], max: [0.35, 0.5, 0.35] });
  const seq = createLiquidSequence(sim, { fps: 30, cacheFrames: 4 });
  const r5 = scrubLiquidFrame(seq, 5);
  assert.equal(r5.ok, true);
  assert.equal(r5.frame, 5);
  const pos5 = Array.from(r5.sim.pos.subarray(0, r5.sim.n * 3));
  // Scrub back to 0 then forward to 5 -> deterministic match
  const r0 = scrubLiquidFrame(seq, 0);
  assert.equal(r0.fromCache, true);
  const r5b = scrubLiquidFrame(seq, 5);
  assert.equal(r5b.fromCache, true);
  assert.deepEqual(Array.from(r5b.sim.pos.subarray(0, r5b.sim.n * 3)), pos5);

  // AbortSignal cancellation
  const ac = new AbortController();
  ac.abort();
  const cancelledScrub = scrubLiquidFrame(seq, 8, { signal: ac.signal });
  assert.equal(cancelledScrub.cancelled, true);
  assert.equal(seq.frame, 5, 'cancelled scrub keeps last complete frame');

  // Mesh from frame
  const mesh = liquidFrameMesh(seq, 2);
  assert.ok(mesh.vertexCount > 0 && mesh.triangleCount > 0);

  // Full mesh-sequence bake
  const bakeRes = bakeLiquidMeshSequence(seq, { startFrame: 0, endFrame: 3, targetId: 'liq-test' });
  assert.equal(bakeRes.ok, true);
  assert.equal(bakeRes.completedFrames, 4);
  assert.equal(bakeRes.bake.targetKind, 'mesh-sequence');
  assert.notEqual(bakeRes.bake.targetKind, 'skeleton');
  assert.equal(bakeRes.bake.topologyChanging, true);
  assert.equal(validateBakeContract(bakeRes.bake).ok, true);

  // Cancellable bake returns partial valid contract
  let calls = 0;
  const partBake = bakeLiquidMeshSequence(seq, {
    startFrame: 0,
    endFrame: 4,
    shouldCancel: () => calls++ >= 2
  });
  assert.equal(partBake.cancelled, true);
  assert.equal(validateBakeContract(partBake.bake).ok, true);
});

test('G7.14: dam-break and container-settle method comparison (PBF vs FLIP-lite 2D)', () => {
  const dam = compareLiquidMethods({ scenario: 'dam-break', spacing: 0.05, duration: 0.5 });
  assert.equal(dam.pbf.massConservationError, 0);
  assert.ok(dam.pbf.frontX > 0.3, `PBF dam-break front should advance past 0.3m, got ${dam.pbf.frontX}`);
  assert.ok(dam.flip.frontX > 0.3, `FLIP dam-break front should advance past 0.3m, got ${dam.flip.frontX}`);
  assert.ok(dam.pbf.frontX <= dam.ritterFrontBound + 0.15);
  assert.ok(dam.flip.frontX <= dam.ritterFrontBound + 0.15);

  const settle = compareLiquidMethods({ scenario: 'container-settle', spacing: 0.05, duration: 0.4 });
  assert.equal(settle.pbf.massConservationError, 0);
  assert.ok(Number.isFinite(settle.pbf.topY) && Number.isFinite(settle.flip.topY));
  assert.ok(Number.isFinite(settle.pbf.avgDensityRatio));

  console.log('G7.14 METRICS dam-break:', JSON.stringify({
    pbf: dam.pbf, flip: dam.flip, ritterFrontBound: dam.ritterFrontBound
  }));
  console.log('G7.14 METRICS container-settle:', JSON.stringify({
    pbf: settle.pbf, flip: settle.flip
  }));

  // Direct FLIP-lite sanity
  const f = createFlipLite2D({ width: 0.6, height: 0.4, cell: 0.05 });
  fillFlipLite2D(f, { minX: 0, maxX: 0.2, minY: 0, maxY: 0.3 }, 2);
  stepFlipLite2D(f, 1 / 60);
  assert.ok(flipLiteMetrics(f).count > 0);
});
