import test from 'node:test';
import assert from 'node:assert/strict';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';
import { createRig } from '../app/src/main/assets/js/rigging-core.mjs';
import {
  quatFromAxisAngle,
  validateSkinBinding
} from '../app/src/main/assets/js/rig-contract.mjs';
import {
  WEIGHT_METHODS,
  benchmarkWeightMethods,
  computeAutoWeights,
  computeAutoWeightsOp
} from '../app/src/main/assets/js/auto-weights.mjs';
import { evaluateRigidPose } from '../app/src/main/assets/js/rigid-bind.mjs';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

// Two close parallel cylinders separated by a small air gap along X (tests cross-gap leakage).
function makeParallelLimbsFixture(gap = 0.04) {
  const pos = [];
  const idx = [];
  const trueBone = [];
  const sides = [['L', gap * 0.5 + 0.05], ['R', -(gap * 0.5 + 0.05)]];
  const rings = 8, segs = 8, r = 0.045;
  for (const [side, cx] of sides) {
    const base = pos.length / 3;
    for (let iy = 0; iy <= rings; iy++) {
      const y = (iy / rings) * 0.8;
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        pos.push(cx + Math.cos(a) * r, y, Math.sin(a) * r);
        trueBone.push(side === 'L' ? 'leg.L' : 'leg.R');
      }
    }
    for (let iy = 0; iy < rings; iy++) {
      for (let s = 0; s < segs; s++) {
        const sn = (s + 1) % segs;
        const a = base + iy * segs + s;
        const b = base + iy * segs + sn;
        const c = base + (iy + 1) * segs + sn;
        const d = base + (iy + 1) * segs + s;
        idx.push(a, b, c, a, c, d);
      }
    }
  }
  const rig = createRig([
    { id: 'hips', name: 'Hips', parentId: null, restTransform: { position: [0, 0.85, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'leg.L', name: 'Leg.L', parentId: 'hips', restTransform: { position: [gap * 0.5 + 0.05, -0.05, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'foot.L', name: 'Foot.L', parentId: 'leg.L', restTransform: { position: [0, -0.8, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'leg.R', name: 'Leg.R', parentId: 'hips', restTransform: { position: [-(gap * 0.5 + 0.05), -0.05, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'foot.R', name: 'Foot.R', parentId: 'leg.R', restTransform: { position: [0, -0.8, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ]);
  const mesh = { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
  return { mesh, rig, trueBone };
}

test('G5.06: all 3 weighting methods produce valid normalized bindings across fixtures', () => {
  const fixtures = getGap5Fixtures();
  for (const name of ['organicHumanoidA', 'quadruped', 'tentacle']) {
    const f = fixtures[name];
    for (const method of WEIGHT_METHODS) {
      const res = computeAutoWeights(f.mesh, f.rig, { method, influencesPerVertex: 4 });
      assert.equal(res.ok, true, `${name}/${method}: ${res.issues.map((i) => i.message).join('; ')}`);
      const vCheck = validateSkinBinding(res.value.binding, f.rig);
      assert.equal(vCheck.ok, true, `${name}/${method} invalid binding: ${vCheck.issues.map((i) => i.message).join('; ')}`);
    }
  }
});

test('G5.06: extended 8-influence binding normalizes across ALL 8 slots simultaneously', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  const res = computeAutoWeights(f.mesh, f.rig, { method: 'geodesic', influencesPerVertex: 8 });
  assert.equal(res.ok, true);
  const { binding } = res.value;
  assert.equal(binding.influencesPerVertex, 8);
  const check = validateSkinBinding(binding, f.rig);
  assert.equal(check.ok, true);
  for (let v = 0; v < binding.vertexCount; v++) {
    const base = v * 8;
    let sum = 0;
    for (let k = 0; k < 8; k++) sum += binding.weights[base + k];
    assert.ok(Math.abs(sum - 1) < 1e-4, `v=${v} sum=${sum}`);
  }
});

test('G5.06: geodesic and voxel methods prevent cross-gap leakage even without side-gating', () => {
  const { mesh, rig, trueBone } = makeParallelLimbsFixture(0.03);
  const idwNoGate = computeAutoWeights(mesh, rig, { method: 'idw', sideGate: false });
  const geoNoGate = computeAutoWeights(mesh, rig, { method: 'geodesic', sideGate: false });
  const voxNoGate = computeAutoWeights(mesh, rig, { method: 'voxel', sideGate: false, voxelRes: 40 });
  assert.equal(idwNoGate.ok, true);
  assert.equal(geoNoGate.ok, true);
  assert.equal(voxNoGate.ok, true);

  const leakScore = (binding) => {
    let leaked = 0;
    for (let v = 0; v < binding.vertexCount; v++) {
      const expectedSide = trueBone[v].endsWith('.L') ? '.L' : '.R';
      const base = v * binding.influencesPerVertex;
      for (let k = 0; k < binding.influencesPerVertex; k++) {
        const w = binding.weights[base + k];
        if (w <= 0.01) continue;
        const bId = binding.boneIds[binding.indices[base + k]];
        if ((expectedSide === '.L' && bId.endsWith('.R')) || (expectedSide === '.R' && bId.endsWith('.L'))) {
          leaked += w;
        }
      }
    }
    return leaked;
  };

  const idwLeak = leakScore(idwNoGate.value.binding);
  const geoLeak = leakScore(geoNoGate.value.binding);
  const voxLeak = leakScore(voxNoGate.value.binding);
  assert.ok(idwLeak > 0, `expected IDW without side-gate to leak across narrow air gap, got ${idwLeak}`);
  assert.equal(geoLeak, 0, `geodesic should have zero cross-shell leakage, got ${geoLeak}`);
  assert.ok(voxLeak < idwLeak * 0.25, `voxel leak (${voxLeak}) should be far below IDW leak (${idwLeak})`);
});

test('G5.06: rigid region preservation locks specified vertices to exact 1.0 weight', () => {
  const f = getGap5Fixtures().blockyHumanoid;
  const headSeg = f.segments.find((s) => s.boneId === 'head');
  const rigidVertices = {};
  for (let v = headSeg.startVertex; v < headSeg.endVertex; v++) rigidVertices[v] = 'head';

  for (const method of WEIGHT_METHODS) {
    const res = computeAutoWeights(f.mesh, f.rig, { method, rigidVertices });
    assert.equal(res.ok, true);
    const { binding } = res.value;
    const headIdx = binding.boneIds.indexOf('head');
    for (let v = headSeg.startVertex; v < headSeg.endVertex; v++) {
      const base = v * binding.influencesPerVertex;
      assert.equal(binding.indices[base], headIdx, `${method} v=${v} wrong bone`);
      assert.equal(binding.weights[base], 1, `${method} v=${v} not rigid 1.0`);
    }
  }
});

test('G5.06: benchmarkWeightMethods compares idw, geodesic, and voxel against reference & 90deg bend target', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  const report = benchmarkWeightMethods(f.mesh, f.rig, {
    referenceBinding: f.binding,
    pose: {
      'elbow.L': {
        position: [...f.rig.bones[f.rig.boneIndexById.get('elbow.L')].restTransform.position],
        quaternion: quatFromAxisAngle([0, 0, 1], Math.PI * 0.5),
        scale: [1, 1, 1]
      }
    }
  });
  assert.equal(report.ok, true);
  for (const m of WEIGHT_METHODS) {
    const entry = report.value.methods[m];
    assert.ok(entry, `missing benchmark for ${m}`);
    assert.equal(entry.valid, true);
    assert.ok(Number.isFinite(entry.durationMs) && entry.durationMs >= 0);
    assert.ok(Number.isFinite(entry.meanL1Error) && entry.meanL1Error >= 0);
    assert.ok(Number.isFinite(entry.crossBodyLeakage));
    assert.ok(Number.isFinite(entry.worstStretch));
    assert.equal(entry.crossBodyLeakage, 0, `${m} leaked across midline with sideGate`);
  }
  // Verify deformation target works on actual skinned positions
  const posed = evaluateRigidPose(f.mesh && f.rig, f.mesh, f.binding, {
    'knee.L': {
      position: [...f.rig.bones[f.rig.boneIndexById.get('knee.L')].restTransform.position],
      quaternion: quatFromAxisAngle([1, 0, 0], Math.PI * 0.5),
      scale: [1, 1, 1]
    }
  });
  assert.equal(posed.length, f.mesh.positions.length);
});

test('G5.06: handles detached floating shells, zero-area triangles, and malformed inputs with safe fallback', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  // Append an isolated floating triangle far away (disconnected + degenerate)
  const v0 = f.mesh.positions.length / 3;
  const pos = new Float32Array(f.mesh.positions.length + 9);
  pos.set(f.mesh.positions);
  pos.set([2.5, 1.5, 0, 2.5, 1.5, 0, 2.6, 1.5, 0], f.mesh.positions.length);
  const idx = new Uint32Array(f.mesh.indices.length + 3);
  idx.set(f.mesh.indices);
  idx.set([v0, v0 + 1, v0 + 2], f.mesh.indices.length);

  for (const method of ['geodesic', 'voxel']) {
    const res = computeAutoWeights({ positions: pos, indices: idx }, f.rig, { method, voxelRes: 16 });
    assert.equal(res.ok, true, `${method} failed on detached shell`);
    assert.equal(validateSkinBinding(res.value.binding, f.rig).ok, true);
  }
  // Unindexed point cloud forces geodesic vertex fallback cleanly
  const unindexedRes = computeAutoWeights({ positions: f.mesh.positions }, f.rig, { method: 'geodesic' });
  assert.equal(unindexedRes.ok, true);
  assert.equal(validateSkinBinding(unindexedRes.value.binding, f.rig).ok, true);
  assert.equal(unindexedRes.value.fallbackVertices, f.mesh.positions.length / 3);
  assert.ok(unindexedRes.issues.some((i) => i.code === 'AUTO_WEIGHT_FALLBACK'));

  assert.equal(computeAutoWeights(null, f.rig).ok, false);
  assert.equal(computeAutoWeights(f.mesh, null).ok, false);
  assert.equal(computeAutoWeights(f.mesh, f.rig, { method: 'magic' }).ok, false);
  assert.equal(computeAutoWeights(f.mesh, f.rig, { influencesPerVertex: 0 }).ok, false);
});

test('G5.06: pure computeAutoWeightsOp does not mutate input doc', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  const doc0 = { rig: f.rig, mesh: f.mesh, binding: f.binding };
  const origWeights = Float32Array.from(f.binding.weights);
  const res = computeAutoWeightsOp(doc0, { method: 'geodesic', influencesPerVertex: 4 });
  assert.equal(res.ok, true);
  assert.deepEqual([...doc0.binding.weights], [...origWeights]);
  assert.equal(validateSkinBinding(res.value.binding, f.rig).ok, true);
});

test('G5.06: seeded randomized meshes produce strictly normalized finite weights', () => {
  const rng = makeRng(0xB017EC45);
  const f = getGap5Fixtures().tentacle;
  for (let i = 0; i < 30; i++) {
    const pos = new Float32Array(f.mesh.positions.length);
    for (let k = 0; k < pos.length; k++) {
      pos[k] = f.mesh.positions[k] + (rng() - 0.5) * 0.02;
    }
    const method = WEIGHT_METHODS[i % WEIGHT_METHODS.length];
    const res = computeAutoWeights({ positions: pos, indices: f.mesh.indices }, f.rig, { method, voxelRes: 14 });
    assert.equal(res.ok, true, `trial ${i}/${method}`);
    assert.equal(validateSkinBinding(res.value.binding, f.rig).ok, true, `trial ${i}/${method}`);
  }
});

test('G5.06: embedded .L_/.R_ bone names are side-gated with zero midline leak when boneMeta.side is empty', () => {
  const spider = getGap5Fixtures().spider;
  const res = computeAutoWeights(spider.mesh, spider.rig, { method: 'geodesic', sideGate: true });
  assert.equal(res.ok, true);
  const { binding } = res.value;
  let leakWeight = 0;
  for (let v = 0; v < binding.vertexCount; v++) {
    const x = spider.mesh.positions[v * 3];
    if (Math.abs(x) <= 0.05) continue;
    const base = v * binding.influencesPerVertex;
    for (let k = 0; k < binding.influencesPerVertex; k++) {
      const w = binding.weights[base + k];
      if (w <= 0) continue;
      const bid = binding.boneIds[binding.indices[base + k]];
      if ((x > 0.05 && /\.R($|_)/i.test(bid)) || (x < -0.05 && /\.L($|_)/i.test(bid))) leakWeight += w;
    }
  }
  assert.equal(leakWeight, 0);
});
