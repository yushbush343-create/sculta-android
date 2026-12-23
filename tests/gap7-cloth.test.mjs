import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLOTH_PRESETS,
  CLOTH_PRESET_NAMES,
  getClothPreset,
  createClothState,
  createClothGrid,
  stepCloth,
  snapshotClothState,
  restoreClothState,
  computeTopologyHash,
  computeClothStats,
  fromGap3Garment,
  toGap3Garment
} from '../app/src/main/assets/js/cloth-solver.mjs';

import {
  createDeformableCache,
  pushCacheFrame,
  sampleCacheFrame,
  clearDeformableCache,
  verifyCacheIntegrity,
  computePositionsChecksum,
  createBarycentricTransferMap,
  applyBarycentricTransfer,
  createMeshCorrespondence,
  exportClothVertexCache,
  validateDeformableBake
} from '../app/src/main/assets/js/deformable-cache.mjs';

import {
  createGarment,
  fitGarment,
  clipping,
  simulate as gap3Simulate,
  maxStretch as gap3MaxStretch
} from '../app/src/main/assets/js/clothing.mjs';

// ---------- G7.11: Cloth Authoring & Presets ----------

test('G7.11: all 6 required material presets exist with valid parameters', () => {
  const required = ['silk', 'cotton', 'denim', 'leather', 'canvas', 'flag'];
  for (const name of required) {
    assert.ok(CLOTH_PRESET_NAMES.includes(name), `Missing preset: ${name}`);
    const p = getClothPreset(name);
    assert.equal(p.name, name);
    assert.ok(p.density > 0 && Number.isFinite(p.density));
    assert.ok(p.stretchStiffness >= 0 && p.stretchStiffness <= 1);
    assert.ok(p.shearStiffness >= 0 && p.shearStiffness <= 1);
    assert.ok(p.bendStiffness >= 0 && p.bendStiffness <= 1);
    assert.ok(p.thickness > 0);
  }
  assert.ok(CLOTH_PRESETS.silk.bendStiffness < CLOTH_PRESETS.denim.bendStiffness);
  assert.ok(CLOTH_PRESETS.denim.bendStiffness < CLOTH_PRESETS.leather.bendStiffness);
  assert.ok(CLOTH_PRESETS.flag.airDrag > CLOTH_PRESETS.leather.airDrag);
});

test('G7.11: rejects NaN, Infinity, unknown presets, and invalid overrides/inputs', () => {
  assert.throws(() => getClothPreset('kevlar'), RangeError);
  assert.throws(() => getClothPreset('cotton', { stretchStiffness: NaN }), RangeError);
  assert.throws(() => getClothPreset('cotton', { bendStiffness: Infinity }), RangeError);
  assert.throws(() => getClothPreset('cotton', { thickness: -0.01 }), RangeError);
  assert.throws(() => getClothPreset('cotton', { unknownField: 1 }), RangeError);

  assert.throws(() => createClothState({ positions: [0, 0, NaN, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }), RangeError);
  assert.throws(() => createClothState({ positions: [0, 0, Infinity, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }), RangeError);
  assert.throws(() => createClothState({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 9] }), RangeError);
  assert.throws(() => createClothState({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], pinned: [5] }), RangeError);

  const cloth = createClothGrid({ segmentsX: 2, segmentsY: 2 });
  assert.throws(() => stepCloth(cloth, NaN), RangeError);
  assert.throws(() => stepCloth(cloth, 0), RangeError);
  assert.throws(() => stepCloth(cloth, -1 / 60), RangeError);
  assert.throws(() => stepCloth(cloth, 1 / 60, [{ type: 'sphere', center: [0, 0, 0], radius: -1 }]), RangeError);
});

test('G7.11: pin groups remain locked while gravity pulls free vertices down deterministically', () => {
  const a = createClothGrid({ width: 1, height: 1, segmentsX: 4, segmentsY: 4, pinMode: 'top', material: 'cotton', seed: 42 });
  const b = createClothGrid({ width: 1, height: 1, segmentsX: 4, segmentsY: 4, pinMode: 'top', material: 'cotton', seed: 42 });
  const pinnedBefore = a.pinGroups.top.map((i) => [a.positions[i * 3], a.positions[i * 3 + 1], a.positions[i * 3 + 2]]);

  for (let i = 0; i < 30; i++) {
    const resA = stepCloth(a, 1 / 60);
    const resB = stepCloth(b, 1 / 60);
    assert.equal(resA.finite, true);
    assert.equal(resB.finite, true);
  }

  // Exact bit-for-bit determinism for identical seed
  assert.deepEqual(Array.from(a.positions), Array.from(b.positions));

  // Pin group unchanged
  a.pinGroups.top.forEach((v, idx) => {
    assert.equal(a.positions[v * 3], pinnedBefore[idx][0]);
    assert.equal(a.positions[v * 3 + 1], pinnedBefore[idx][1]);
    assert.equal(a.positions[v * 3 + 2], pinnedBefore[idx][2]);
  });

  // Unpinned bottom vertices sagged slightly under gravity
  const bottomIdx = 4 * 5 + 2;
  assert.ok(a.positions[bottomIdx * 3 + 1] <= a.restPositions[bottomIdx * 3 + 1]);
  assert.ok(computeClothStats(a).maxStretch < 1.15);
});

test('G7.11: silk bends further than leather under identical lateral breeze', () => {
  const wind = { direction: [0, 0, 1], speed: 5.0, gustStrength: 0.5, gustFrequency: 0.8, turbulence: 0 };
  const silk = createClothGrid({ width: 1, height: 1, segmentsX: 5, segmentsY: 5, pinMode: 'top', material: 'silk', wind, seed: 7 });
  const leather = createClothGrid({ width: 1, height: 1, segmentsX: 5, segmentsY: 5, pinMode: 'top', material: 'leather', wind, seed: 7 });

  for (let i = 0; i < 40; i++) {
    stepCloth(silk, 1 / 60);
    stepCloth(leather, 1 / 60);
  }

  const bottomCenter = 5 * 6 + 3;
  const silkZ = Math.abs(silk.positions[bottomCenter * 3 + 2]);
  const leatherZ = Math.abs(leather.positions[bottomCenter * 3 + 2]);
  assert.ok(silkZ > leatherZ, `Expected silk deflection (${silkZ}) > leather deflection (${leatherZ})`);
});

test('G7.11: sewing constraints pull separate seam vertex pairs together', () => {
  // Two disconnected quads separated along X by 0.25m, sewn together along their inner edges
  const positions = [
    // Panel 0 (left)
    -0.65, 1, 0,   -0.15, 1, 0,
    -0.65, 0, 0,   -0.15, 0, 0,
    // Panel 1 (right)
     0.15, 1, 0,    0.65, 1, 0,
     0.15, 0, 0,    0.65, 0, 0
  ];
  const indices = [
    0, 2, 1,  1, 2, 3,
    4, 6, 5,  5, 6, 7
  ];
  const seams = [
    { a: 1, b: 4, restLength: 0, stiffness: 1 },
    { a: 3, b: 6, restLength: 0, stiffness: 1 }
  ];
  const cloth = createClothState({
    positions,
    indices,
    pinned: [0, 5],
    seams,
    material: 'cotton',
    gravity: [0, -2, 0],
    substeps: 4,
    iterations: 6
  });

  const initialGap = Math.hypot(
    cloth.positions[6 * 3] - cloth.positions[3 * 3],
    cloth.positions[6 * 3 + 1] - cloth.positions[3 * 3 + 1],
    cloth.positions[6 * 3 + 2] - cloth.positions[3 * 3 + 2]
  );
  assert.ok(initialGap > 0.29);

  for (let i = 0; i < 40; i++) stepCloth(cloth, 1 / 60);

  const finalGap = Math.hypot(
    cloth.positions[6 * 3] - cloth.positions[3 * 3],
    cloth.positions[6 * 3 + 1] - cloth.positions[3 * 3 + 1],
    cloth.positions[6 * 3 + 2] - cloth.positions[3 * 3 + 2]
  );
  assert.ok(finalGap < 0.05, `Expected seam gap to close (< 0.05m), got ${finalGap}`);
});

test('G7.11: snapshot and restore round-trip produces identical continuation', () => {
  const cloth = createClothGrid({
    width: 1, height: 1, segmentsX: 4, segmentsY: 4, pinMode: 'left',
    material: 'flag', wind: { direction: [1, 0, 0.4], speed: 4, gustStrength: 1.5, gustFrequency: 1.1, turbulence: 0.2 }, seed: 99
  });
  for (let i = 0; i < 15; i++) stepCloth(cloth, 1 / 60);
  const snap = snapshotClothState(cloth);
  const restored = restoreClothState(JSON.parse(JSON.stringify(snap)));

  for (let i = 0; i < 15; i++) {
    stepCloth(cloth, 1 / 60);
    stepCloth(restored, 1 / 60);
  }
  assert.deepEqual(Array.from(cloth.positions), Array.from(restored.positions));
  assert.equal(cloth.time, restored.time);
  assert.equal(cloth.stepCount, restored.stepCount);
});

// ---------- G7.12: Self-Collision, Animated Colliders & Gap 3 Comparison ----------

test('G7.12: spatial-hash self-collision separates overlapping non-neighbor vertices while honoring rest-distance exclusion', () => {
  // Two separate triangles stacked 1mm apart at rest vs moved into contact
  const positions = [
    0, 0, 0,    0.5, 0, 0,    0, 0.5, 0,
    0, 0, 0.4,  0.5, 0, 0.4,  0, 0.5, 0.4
  ];
  const indices = [0, 1, 2, 3, 4, 5];
  const cloth = createClothState({
    positions,
    indices,
    pinned: [0, 1, 2],
    thickness: 0.02,
    gravity: [0, 0, 0],
    selfCollision: true
  });
  // Push second triangle right on top of the first (within 2 * thickness = 0.04)
  cloth.positions[3 * 3 + 2] = 0.005;
  cloth.positions[4 * 3 + 2] = 0.005;
  cloth.positions[5 * 3 + 2] = 0.005;
  cloth.prevPositions.set(cloth.positions);

  const res = stepCloth(cloth, 1 / 60);
  assert.ok(res.selfCollisionPairs > 0, 'Expected self-collision pairs to be detected and resolved');
  assert.ok(cloth.positions[3 * 3 + 2] >= 0.035, `Expected vertex pushed out near 2*thickness (0.04), got ${cloth.positions[3 * 3 + 2]}`);
  assert.equal(res.finite, true);
});

test('G7.12: flag waving scenario runs cleanly with bounded stretch', () => {
  const flag = createClothGrid({
    width: 1.5,
    height: 1.0,
    segmentsX: 8,
    segmentsY: 5,
    pinMode: 'left',
    material: 'flag',
    wind: { direction: [1, 0.05, 0.35], speed: 6.0, gustStrength: 2.0, gustFrequency: 1.2, turbulence: 0.3 },
    seed: 2026
  });

  let maxObservedStretch = 0;
  let totalDisp = 0;
  for (let i = 0; i < 90; i++) {
    const res = stepCloth(flag, 1 / 60);
    assert.equal(res.finite, true);
    if (res.maxStretch > maxObservedStretch) maxObservedStretch = res.maxStretch;
  }
  const tip = 2 * 9 + 8;
  totalDisp = Math.hypot(
    flag.positions[tip * 3] - flag.restPositions[tip * 3],
    flag.positions[tip * 3 + 1] - flag.restPositions[tip * 3 + 1],
    flag.positions[tip * 3 + 2] - flag.restPositions[tip * 3 + 2]
  );
  assert.ok(totalDisp > 0.02, `Expected flag tip to wave noticeably, got disp=${totalDisp}`);
  assert.ok(maxObservedStretch < 1.25, `Expected bounded stretch (<1.25), got ${maxObservedStretch}`);
});

test('G7.12: hanging curtain with animated sphere collision stays finite and clear', () => {
  const curtain = createClothGrid({
    width: 1.2,
    height: 1.4,
    segmentsX: 6,
    segmentsY: 7,
    origin: [0, 0, 0],
    pinMode: 'top',
    material: 'cotton',
    seed: 101
  });

  let totalContacts = 0;
  for (let f = 0; f < 60; f++) {
    const prevZ = -0.35 + (f / 60) * 0.7;
    const currZ = -0.35 + ((f + 1) / 60) * 0.7;
    const sphere = { type: 'sphere', prevCenter: [0, 0.7, prevZ], center: [0, 0.7, currZ], radius: 0.2, friction: 0.35 };
    const res = stepCloth(curtain, 1 / 60, [sphere]);
    assert.equal(res.finite, true);
    totalContacts += res.colliderContacts;
  }
  assert.ok(totalContacts > 0, 'Expected moving sphere to contact hanging curtain');

  // At final frame, no unpinned vertex should be deep inside the final sphere
  const finalCenter = [0, 0.7, 0.35];
  const minR = 0.2;
  for (let i = 0; i < curtain.vertexCount; i++) {
    if (curtain.pinned.has(i)) continue;
    const d = Math.hypot(
      curtain.positions[i * 3] - finalCenter[0],
      curtain.positions[i * 3 + 1] - finalCenter[1],
      curtain.positions[i * 3 + 2] - finalCenter[2]
    );
    assert.ok(d >= minR - 1e-3, `Vertex ${i} penetrated sphere: d=${d} < ${minR}`);
  }
});

test('G7.12: garment on fast-moving humanoid limb capsule prevents tunneling with substepped swept contact', () => {
  const garment = createClothGrid({
    width: 0.8,
    height: 1.0,
    segmentsX: 6,
    segmentsY: 7,
    origin: [0, 0, 0],
    pinMode: 'top',
    material: 'denim',
    substeps: 6,
    iterations: 5,
    seed: 55
  });

  // High-speed arm/leg swing across the cloth plane in 20 frames
  let contacts = 0;
  let lastCapsule = null;
  for (let f = 0; f < 20; f++) {
    const t0 = f / 20;
    const t1 = (f + 1) / 20;
    const z0 = -0.3 + t0 * 0.6;
    const z1 = -0.3 + t1 * 0.6;
    const cap = {
      type: 'capsule',
      prevA: [0, 0.2, z0],
      prevB: [0, 0.85, z0],
      a: [0, 0.2, z1],
      b: [0, 0.85, z1],
      radius: 0.1,
      friction: 0.4
    };
    const res = stepCloth(garment, 1 / 60, [cap]);
    assert.equal(res.finite, true);
    contacts += res.colliderContacts;
    lastCapsule = cap;
  }
  assert.ok(contacts > 0, 'Expected high-speed capsule limb to collide with garment');

  // Verify zero deep clipping against final limb pose
  const clipped = clipping(garment.positions, [{ a: lastCapsule.a, b: lastCapsule.b, radius: lastCapsule.radius }], 0.003);
  assert.equal(clipped.length, 0, `Expected zero clipped vertices after limb swing, got ${clipped.length}`);
});

test('G7.12: animated triangle-mesh collider resolves contact cleanly', () => {
  const cloth = createClothGrid({
    width: 0.8,
    height: 0.8,
    segmentsX: 4,
    segmentsY: 4,
    origin: [0, 0, 0],
    pinMode: 'top',
    material: 'canvas'
  });

  const wallPrev = [-1, 0, -0.15,  1, 0, -0.15,  1, 1, -0.15,  -1, 1, -0.15];
  const wallCurr = [-1, 0,  0.12,  1, 0,  0.12,  1, 1,  0.12,  -1, 1,  0.12];
  const wallIdx = [0, 1, 2, 0, 2, 3];
  const meshCol = { type: 'mesh', prevPositions: wallPrev, positions: wallCurr, indices: wallIdx, friction: 0.3 };

  let contacts = 0;
  for (let i = 0; i < 15; i++) {
    const res = stepCloth(cloth, 1 / 60, [meshCol]);
    assert.equal(res.finite, true);
    contacts += res.colliderContacts;
  }
  assert.ok(contacts > 0, 'Expected triangle-mesh collider contacts');
});

test('G7.12: Gap 3 clothing.mjs interop and side-by-side benchmark comparison', () => {
  const grid = createClothGrid({ width: 0.8, height: 1.0, segmentsX: 6, segmentsY: 7, origin: [0, 0, 0], pinMode: 'top', material: 'cotton' });
  const capsule = { a: [0, 0.2, 0.03], b: [0, 0.8, 0.03], radius: 0.12 };

  // Gap 3 baseline garment
  const g3 = createGarment(grid.positions, grid.indices, { pinned: Array.from(grid.pinned), fabric: 'cotton' });
  fitGarment(g3, [capsule], 0.005);
  const g3Rest = Float32Array.from(g3.positions);
  const g3Start = performance.now();
  const g3Stats = gap3Simulate(g3, [capsule], { steps: 60, dt: 1 / 60, gravity: -9.81, iterations: 4, selfCollide: true });
  const g3Ms = performance.now() - g3Start;
  const g3Stretch = gap3MaxStretch(g3, g3Rest);

  // Gap 7 XPBD converted from Gap 3 garment
  const g7 = fromGap3Garment(g3, { substeps: 2, iterations: 4, selfCollision: true });
  // Reset g7 to the same fitted rest positions for apples-to-apples timing & stability check
  g7.positions.set(g3Rest);
  g7.restPositions.set(g3Rest);
  g7.prevPositions.set(g3Rest);
  g7.velocities.fill(0);

  const g7Start = performance.now();
  let g7Last;
  for (let s = 0; s < 60; s++) {
    g7Last = stepCloth(g7, 1 / 60, [{ type: 'capsule', ...capsule }]);
  }
  const g7Ms = performance.now() - g7Start;
  const g7Export = toGap3Garment(g7);
  const g7Clipped = clipping(g7Export.positions, [capsule], g7Export.fabric.thickness * 0.5).length;

  assert.equal(g3Stats.finite, true);
  assert.equal(g7Last.finite, true);
  assert.ok(g7Export.positions.length === g3.positions.length);
  assert.ok(g7Clipped <= g3Stats.clipped + 2, `Expected Gap 7 clipping (${g7Clipped}) comparable to or better than Gap 3 (${g3Stats.clipped})`);

  // Emit structured benchmark line for coordinator/evidence logs
  console.log(JSON.stringify({
    benchmark: 'gap3_vs_gap7_cloth_60steps_56verts',
    gap3: { ms: Number(g3Ms.toFixed(2)), clipped: g3Stats.clipped, selfPairs: g3Stats.selfPairs, maxStretch: Number(g3Stretch.toFixed(4)) },
    gap7: { ms: Number(g7Ms.toFixed(2)), clipped: g7Clipped, selfCollisionPairs: g7Last.selfCollisionPairs, maxStretch: Number(g7Last.maxStretch.toFixed(4)) }
  }));
});

// ---------- G7.13: Deformable Cache, LOD Transfer & Bake Contract ----------

test('G7.13: bounded frame cache enforces maxFrames, maxBytes, and LRU eviction', () => {
  const cloth = createClothGrid({ width: 1, height: 1, segmentsX: 2, segmentsY: 2 });
  const frameBytes = cloth.vertexCount * 3 * 4;
  const cache = createDeformableCache({
    vertexCount: cloth.vertexCount,
    indices: cloth.indices,
    topologyHash: cloth.topologyHash,
    uvs: cloth.uvs,
    materialIds: cloth.materialIds,
    maxFrames: 3,
    maxBytes: frameBytes * 4,
    evictionPolicy: 'lru'
  });

  pushCacheFrame(cache, 0.0, cloth.positions, cloth.topologyHash);
  pushCacheFrame(cache, 0.1, cloth.positions, cloth.topologyHash);
  pushCacheFrame(cache, 0.2, cloth.positions, cloth.topologyHash);
  assert.equal(cache.frames.length, 3);

  // Access t=0.0 so t=0.1 becomes LRU
  sampleCacheFrame(cache, 0.0);
  pushCacheFrame(cache, 0.3, cloth.positions, cloth.topologyHash);
  assert.equal(cache.frames.length, 3);
  assert.equal(cache.stats.evictions, 1);
  assert.deepEqual(cache.frames.map((f) => f.time), [0.0, 0.2, 0.3]);

  // Reject NaN, wrong length, wrong topology hash
  const badPos = Float32Array.from(cloth.positions);
  badPos[0] = NaN;
  assert.throws(() => pushCacheFrame(cache, 0.4, badPos), RangeError);
  assert.throws(() => pushCacheFrame(cache, 0.4, new Float32Array(3)), RangeError);
  assert.throws(() => pushCacheFrame(cache, 0.4, cloth.positions, 'deadbeef'), RangeError);

  clearDeformableCache(cache);
  assert.equal(cache.frames.length, 0);
  assert.equal(cache.bytesUsed, 0);
});

test('G7.13: arbitrary scrubbing interpolates linearly, supports step mode, and detects corruption', () => {
  const cloth = createClothGrid({ width: 1, height: 1, segmentsX: 1, segmentsY: 1 });
  const cache = createDeformableCache({
    vertexCount: cloth.vertexCount,
    indices: cloth.indices,
    topologyHash: cloth.topologyHash
  });
  const f0 = Float32Array.from(cloth.positions);
  const f1 = Float32Array.from(cloth.positions).map((v) => v + 1.0);
  pushCacheFrame(cache, 0.0, f0);
  pushCacheFrame(cache, 1.0, f1);

  const mid = sampleCacheFrame(cache, 0.25, { interpolation: 'linear' });
  assert.equal(mid.interpolated, true);
  assert.ok(Math.abs(mid.positions[0] - (f0[0] + 0.25)) < 1e-5);

  const stepped = sampleCacheFrame(cache, 0.25, { interpolation: 'step' });
  assert.equal(stepped.interpolated, false);
  assert.equal(stepped.time, 0.0);

  // Backward clamp
  const before = sampleCacheFrame(cache, -5.0);
  assert.equal(before.time, 0.0);
  assert.equal(before.exact, false);

  // Forward clamp
  const after = sampleCacheFrame(cache, 10.0);
  assert.equal(after.time, 1.0);

  // Integrity passes before tampering
  assert.equal(verifyCacheIntegrity(cache).ok, true);

  // Tamper frame data in place to simulate corruption
  cache.frames[1].positions[0] += 99.0;
  const check = verifyCacheIntegrity(cache);
  assert.equal(check.ok, false);
  assert.ok(check.issues.some((it) => it.code === 'CACHE_FRAME_CORRUPT'));
  assert.throws(() => sampleCacheFrame(cache, 1.0, { verifyChecksum: true }), /corruption detected/i);
});

test('G7.13: barycentric LOD transfer preserves UVs, materialIds, and topology while accurately transferring motion', () => {
  const proxy = createClothGrid({ width: 1, height: 1, segmentsX: 2, segmentsY: 2, pinMode: 'top' });
  const hiRes = createClothGrid({ width: 1, height: 1, segmentsX: 6, segmentsY: 6, pinMode: 'top' });
  // Assign non-trivial material IDs to verify preservation
  for (let i = 0; i < hiRes.materialIds.length; i++) hiRes.materialIds[i] = i % 3;

  const map = createBarycentricTransferMap(proxy, hiRes);
  const shifted = Float32Array.from(proxy.positions);
  for (let i = 0; i < shifted.length; i += 3) {
    shifted[i] += 0.25;
    shifted[i + 1] -= 0.1;
    shifted[i + 2] += 0.5;
  }

  const out = applyBarycentricTransfer(map, shifted);
  assert.equal(out.topologyHash, hiRes.topologyHash);
  assert.equal(out.indices.length, hiRes.indices.length);
  assert.deepEqual(Array.from(out.uvs), Array.from(hiRes.uvs));
  assert.deepEqual(Array.from(out.materialIds), Array.from(hiRes.materialIds));

  // Verify rigid translation transferred within floating-point tolerance
  let maxErr = 0;
  for (let i = 0; i < hiRes.vertexCount; i++) {
    const ex = out.positions[i * 3] - (hiRes.positions[i * 3] + 0.25);
    const ey = out.positions[i * 3 + 1] - (hiRes.positions[i * 3 + 1] - 0.1);
    const ez = out.positions[i * 3 + 2] - (hiRes.positions[i * 3 + 2] + 0.5);
    maxErr = Math.max(maxErr, Math.hypot(ex, ey, ez));
  }
  assert.ok(maxErr < 1e-4, `Expected transfer error < 1e-4, got ${maxErr}`);

  // Identity correspondence path
  const ident = createMeshCorrespondence(hiRes, hiRes);
  assert.equal(ident.mode, 'identity');
  const identOut = ident.apply(hiRes.positions);
  assert.equal(identOut.topologyHash, hiRes.topologyHash);
});

test('G7.13: exportClothVertexCache produces valid sculta.physics-bake v1 vertex-cache and catches corruption', () => {
  const cloth = createClothGrid({ width: 1, height: 1, segmentsX: 3, segmentsY: 3, pinMode: 'top', material: 'silk' });
  const cache = createDeformableCache({
    vertexCount: cloth.vertexCount,
    indices: cloth.indices,
    topologyHash: cloth.topologyHash,
    uvs: cloth.uvs,
    materialIds: cloth.materialIds
  });

  for (let f = 0; f < 5; f++) {
    pushCacheFrame(cache, f / 30, cloth.positions, cloth.topologyHash);
    stepCloth(cloth, 1 / 30);
  }

  const bake = exportClothVertexCache(cache, {
    targetId: 'hero-cape',
    space: 'local',
    fps: 30,
    provenance: { seed: cloth.seed, preset: cloth.material },
    maxError: 0.0005
  });

  assert.equal(bake.schema, 'sculta.physics-bake');
  assert.equal(bake.targetKind, 'vertex-cache');
  assert.equal(bake.topologyChanging, false);
  assert.equal(bake.topologyHash, computeTopologyHash(cloth.vertexCount, cloth.indices));
  assert.equal(bake.frames.length, 5);
  assert.equal(bake.uvs.length, cloth.vertexCount * 2);
  assert.equal(bake.materialIds.length, cloth.triangleCount);

  const valid = validateDeformableBake(bake);
  assert.equal(valid.ok, true);

  // Tamper topologyHash -> caught
  const badHash = structuredClone(bake);
  badHash.topologyHash = '00000000';
  assert.equal(validateDeformableBake(badHash).ok, false);

  // Tamper frame vertex -> caught via checksum
  const badFrame = structuredClone(bake);
  badFrame.frames[2].positions[0] += 1.5;
  const badRes = validateDeformableBake(badFrame);
  assert.equal(badRes.ok, false);
  assert.ok(badRes.issues.some((it) => it.code === 'DEFORM_BAKE_FRAME_CORRUPT'));

  // Sanity check checksum helper directly
  assert.equal(computePositionsChecksum(bake.frames[0].positions), bake.frames[0].checksum);
});
