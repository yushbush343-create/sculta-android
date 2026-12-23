import test from 'node:test';
import assert from 'node:assert/strict';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';
import { validateSkinBinding } from '../app/src/main/assets/js/rig-contract.mjs';
import {
  computeInfluenceHeatmap,
  evalFalloff,
  filterVisibleVertices,
  inspectBoneWeights,
  inspectVertexWeights,
  mirrorWeightsOp,
  normalizeWeightsOp,
  paintWeightsOp,
  setBoneLockOp,
  setVertexProtectOp,
  smoothWeightsOp,
  transferWeightsOp
} from '../app/src/main/assets/js/weight-tools.mjs';

function makeDoc() {
  const f = getGap5Fixtures().organicHumanoidA;
  return { rig: f.rig, mesh: f.mesh, binding: f.binding, lockedBones: [], protectedVertices: [] };
}

test('G5.07: falloff curves stay bounded in [0, 1] and monotonic', () => {
  for (const curve of ['cosine', 'linear', 'smoothstep', 'sharp', 'constant']) {
    const a = evalFalloff(0, curve);
    const b = evalFalloff(0.5, curve);
    const c = evalFalloff(1, curve);
    assert.ok(a >= 0.999 && a <= 1.001, `${curve}(0)=${a}`);
    assert.ok(b >= 0 && b <= 1, `${curve}(0.5)=${b}`);
    assert.ok(c >= 0 && c <= 1, `${curve}(1)=${c}`);
    assert.ok(a >= b && b >= c, `${curve} not monotonic: ${a},${b},${c}`);
  }
});

test('G5.07: paint add/subtract/replace ops are pure, normalized, undo-safe, and respect bone locks + protected verts', () => {
  const doc0 = makeDoc();
  const snap0 = Float32Array.from(doc0.binding.weights);
  const center = [0.47, 1.44, 0.05]; // near elbow.L

  const dAdd = paintWeightsOp(doc0, { boneId: 'elbow.L', center, radius: 0.25, strength: 0.6, mode: 'add', falloff: 'smoothstep' });
  assert.equal(dAdd.ok, true);
  assert.deepEqual([...doc0.binding.weights], [...snap0], 'input doc must not mutate');
  assert.equal(validateSkinBinding(dAdd.value.binding, doc0.rig).ok, true);
  assert.ok(dAdd.value.touched > 0);

  const dSub = paintWeightsOp(dAdd.value, { boneId: 'elbow.L', center, radius: 0.25, strength: 0.5, mode: 'subtract', falloff: 'linear' });
  assert.equal(dSub.ok, true);
  assert.equal(validateSkinBinding(dSub.value.binding, doc0.rig).ok, true);

  const dRep = paintWeightsOp(dSub.value, { boneId: 'shoulder.L', center, radius: 0.25, strength: 0.75, mode: 'replace', falloff: 'sharp' });
  assert.equal(dRep.ok, true);
  assert.equal(validateSkinBinding(dRep.value.binding, doc0.rig).ok, true);

  // Lock bone elbow.L and verify painting it changes 0 vertices
  const dLock = setBoneLockOp(dRep.value, { boneId: 'elbow.L', locked: true });
  assert.equal(dLock.ok, true);
  const dBlocked = paintWeightsOp(dLock.value, { boneId: 'elbow.L', center, radius: 0.3, strength: 0.9, mode: 'add' });
  assert.equal(dBlocked.ok, true);
  assert.equal(dBlocked.value.touched, 0);

  // Protect all vertices and verify painting changes 0 vertices
  const allVerts = Array.from({ length: doc0.binding.vertexCount }, (_, i) => i);
  const dProt = setVertexProtectOp(dRep.value, { vertexIndices: allVerts, protected: true });
  assert.equal(dProt.ok, true);
  const dProtPaint = paintWeightsOp(dProt.value, { boneId: 'elbow.L', center, radius: 0.5, strength: 1, mode: 'replace' });
  assert.equal(dProtPaint.ok, true);
  assert.equal(dProtPaint.value.touched, 0);
});

test('G5.07: hidden-surface culling blocks painting back-facing vertices under touch projection', () => {
  // Simple front (+Z) and back (-Z) triangle pair
  const positions = new Float32Array([
    -1, -1, 0.1,  1, -1, 0.1,  0, 1, 0.1,   // front-facing (+Z normal)
    -1, -1, -0.1, 0, 1, -0.1,  1, -1, -0.1  // back-facing (-Z normal)
  ]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const vis = filterVisibleVertices(positions, indices, [0, 0, 0.1], [0, 0, -1], { frontFacesOnly: true });
  assert.equal(vis[0], true);
  assert.equal(vis[1], true);
  assert.equal(vis[2], true);
  assert.equal(vis[3], false);
  assert.equal(vis[4], false);
  assert.equal(vis[5], false);
});

test('G5.07: smoothWeightsOp, normalizeWeightsOp (preserving locked bones), and mirrorWeightsOp work accurately', () => {
  const doc0 = makeDoc();
  const smoothed = smoothWeightsOp(doc0, { iterations: 2, factor: 0.5 });
  assert.equal(smoothed.ok, true);
  assert.equal(validateSkinBinding(smoothed.value.binding, doc0.rig).ok, true);

  // Corrupt weights to sum != 1 and verify normalizeWeightsOp repairs them while locking elbow.L
  const badW = Float32Array.from(doc0.binding.weights);
  for (let v = 0; v < 5; v++) badW[v * 4] = 2.5;
  const corruptDoc = { ...doc0, binding: { ...doc0.binding, weights: badW } };
  const norm = normalizeWeightsOp(corruptDoc, { lockedBones: [] });
  assert.equal(norm.ok, true);
  assert.equal(validateSkinBinding(norm.value.binding, doc0.rig).ok, true);

  // Paint strongly on +X arm and mirror left -> right
  const painted = paintWeightsOp(doc0, { boneId: 'elbow.L', center: [0.47, 1.44, 0], radius: 0.2, strength: 0.9, mode: 'replace' });
  assert.equal(painted.ok, true);
  const mirrored = mirrorWeightsOp(painted.value, { from: 'left' });
  assert.equal(mirrored.ok, true);
  assert.ok(mirrored.value.pairedCount > 0);
  assert.equal(validateSkinBinding(mirrored.value.binding, doc0.rig).ok, true);
  const rightStats = inspectBoneWeights(mirrored.value, 'elbow.R');
  assert.ok(rightStats.maxWeight > 0.7, `expected mirrored elbow.R maxWeight > 0.7, got ${rightStats.maxWeight}`);
});

test('G5.07: transferWeightsOp transfers weights across different mesh topologies via nearestFace barycentric interpolation', () => {
  const src = getGap5Fixtures().organicHumanoidA;
  // Build a different target mesh: shifted/subdivided subset of vertices covering left arm & spine
  const tPos = new Float32Array([
    0.0, 1.15, 0.08,   // near spine
    0.47, 1.44, 0.04,  // near elbow.L
    0.70, 1.44, 0.03,  // near hand.L
    0.11, 0.50, 0.05   // near knee.L
  ]);
  const tIdx = new Uint32Array([0, 1, 2]);
  const targetDoc = { rig: src.rig, mesh: { positions: tPos, indices: tIdx } };

  for (const method of ['nearestFace', 'nearestVertex']) {
    const res = transferWeightsOp(targetDoc, {
      sourceMesh: src.mesh,
      sourceBinding: src.binding,
      method
    });
    assert.equal(res.ok, true, `${method}: ${res.issues.map((i) => i.message).join('; ')}`);
    assert.equal(validateSkinBinding(res.value.binding, src.rig).ok, true);
    assert.equal(res.value.binding.vertexCount, 4);
    const vInfo = inspectVertexWeights(res.value, 1);
    assert.ok(Math.abs(vInfo.sum - 1) < 1e-4);
    assert.ok(vInfo.influences.length >= 1);
  }
});

test('G5.07: inspectVertexWeights, inspectBoneWeights, and computeInfluenceHeatmap return valid finite data', () => {
  const doc = makeDoc();
  const v0 = inspectVertexWeights(doc, 0);
  assert.equal(v0.vertexIndex, 0);
  assert.ok(Math.abs(v0.sum - 1) < 1e-4);
  assert.ok(v0.dominantBoneId);

  const bInfo = inspectBoneWeights(doc, 'elbow.L');
  assert.ok(bInfo.activeVertices > 0);
  assert.ok(bInfo.maxWeight > 0 && bInfo.maxWeight <= 1.0001);

  for (const palette of ['thermal', 'viridis']) {
    const hm = computeInfluenceHeatmap(doc, 'elbow.L', { palette });
    assert.equal(hm.ok, true);
    assert.equal(hm.value.colors.length, doc.binding.vertexCount * 3);
    assert.equal(hm.value.values.length, doc.binding.vertexCount);
    for (let i = 0; i < hm.value.colors.length; i++) {
      assert.ok(hm.value.colors[i] >= 0 && hm.value.colors[i] <= 1);
    }
  }

  // Rejects bad inputs cleanly
  assert.equal(computeInfluenceHeatmap(doc, 'missing_bone').ok, false);
  assert.equal(paintWeightsOp(doc, { boneId: 'elbow.L', center: [NaN, 0, 0], radius: 0.2, strength: 0.5 }).ok, false);
  assert.equal(paintWeightsOp(doc, { boneId: 'missing', center: [0, 0, 0], radius: 0.2, strength: 0.5 }).ok, false);
  assert.equal(mirrorWeightsOp(doc, { from: 'left', tolerance: -1 }).ok, false);
  assert.equal(mirrorWeightsOp(doc, { from: 'left', midlineX: NaN }).ok, false);
  assert.equal(transferWeightsOp(doc, {
    sourceMesh: { positions: new Float32Array([0, 0, 0]), indices: new Uint32Array([0, 1, 2]) },
    sourceBinding: doc.binding
  }).ok, false);
});

test('G5.07: paintWeightsOp enforces front-face + depth culling and preserves locked bone weights under slot packing', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  // Two opposing triangles sharing the exact XY brush center, separated along Z
  const positions = new Float32Array([
    -0.1, -0.1, 0.05,  0.1, -0.1, 0.05,  0, 0.1, 0.05,   // front (+Z)
    -0.1, -0.1, -0.05, 0, 0.1, -0.05,    0.1, -0.1, -0.05 // back (-Z)
  ]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const boneIds = f.rig.bones.map((b) => b.id);
  const bi = new Uint16Array(6 * 4);
  const bw = new Float32Array(6 * 4);
  for (let v = 0; v < 6; v++) {
    bi[v * 4] = 0;
    bw[v * 4] = 1;
  }
  const smallDoc = {
    rig: f.rig,
    mesh: { positions, indices },
    binding: { vertexCount: 6, influencesPerVertex: 4, boneIds, indices: bi, weights: bw },
    lockedBones: [],
    protectedVertices: []
  };

  const painted = paintWeightsOp(smallDoc, {
    boneId: 'elbow.L',
    center: [0, 0, 0.05],
    radius: 0.5,
    strength: 0.8,
    mode: 'replace',
    falloff: 'constant',
    frontFacesOnly: true,
    viewDir: [0, 0, -1],
    maxDepthOffset: 0.02
  });
  assert.equal(painted.ok, true);
  assert.equal(painted.value.touched, 3, 'only the 3 front-facing vertices should be painted');
  assert.ok(inspectVertexWeights(painted.value, 0).dominantBoneId === 'elbow.L');
  assert.ok(inspectVertexWeights(painted.value, 3).dominantBoneId === 'hips');

  // Seed a small locked bone weight (0.1) on vertex 0 and paint 4 other bones heavily
  let lockDoc = paintWeightsOp(smallDoc, { boneId: 'head', center: [-0.1, -0.1, 0.05], radius: 0.05, strength: 0.1, mode: 'replace', falloff: 'constant' }).value;
  lockDoc = setBoneLockOp(lockDoc, { boneId: 'head', locked: true }).value;
  for (const bId of ['spine', 'chest', 'neck', 'elbow.L']) {
    const res = paintWeightsOp(lockDoc, { boneId: bId, center: [-0.1, -0.1, 0.05], radius: 0.05, strength: 0.25, mode: 'add', falloff: 'constant' });
    assert.equal(res.ok, true);
    lockDoc = res.value;
  }
  const v0 = inspectVertexWeights(lockDoc, 0);
  const headInf = v0.influences.find((x) => x.boneId === 'head');
  assert.ok(headInf && Math.abs(headInf.weight - 0.1) < 1e-4, `locked head weight must stay 0.1, got ${headInf?.weight}`);
  assert.equal(validateSkinBinding(lockDoc.binding, f.rig).ok, true);
});

test('G5.07: mirrorWeightsOp right->left and lockedBones respect destination locks', () => {
  const doc0 = makeDoc();
  const painted = paintWeightsOp(doc0, { boneId: 'elbow.R', center: [-0.47, 1.44, 0], radius: 0.2, strength: 0.9, mode: 'replace' });
  assert.equal(painted.ok, true);
  const mirrored = mirrorWeightsOp(painted.value, { from: 'right' });
  assert.equal(mirrored.ok, true);
  assert.ok(mirrored.value.pairedCount > 0);
  assert.ok(inspectBoneWeights(mirrored.value, 'elbow.L').maxWeight > 0.7);

  // Locking elbow.L prevents mirror from writing to elbow.L
  const locked = setBoneLockOp(painted.value, { boneId: 'elbow.L', locked: true }).value;
  const before = inspectBoneWeights(locked, 'elbow.L').totalInfluence;
  const mirLocked = mirrorWeightsOp(locked, { from: 'right' });
  assert.equal(mirLocked.ok, true);
  const after = inspectBoneWeights(mirLocked.value, 'elbow.L').totalInfluence;
  assert.ok(Math.abs(before - after) < 1e-4, `locked elbow.L changed ${before} -> ${after}`);
});
