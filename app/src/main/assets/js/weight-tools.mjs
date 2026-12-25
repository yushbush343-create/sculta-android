// G5.07: Precision weight painting tools on contract SkinBinding records.
// Supports falloff curves, touch projection / hidden-surface culling, bone locking,
// vertex protection, simultaneous all-slot normalization, spatial X-mirroring,
// barycentric nearest-face weight transfer across topologies, weight inspection,
// and influence heatmap generation. Every edit op is pure (doc, args) => Result<newDoc>.

import {
  failResult,
  makeIssue,
  okResult,
  validateSkinBinding
} from './rig-contract.mjs';
import { fallbackWeightBone, vertexNeighbors } from './weights.mjs';

export const FALLOFF_CURVES = Object.freeze(['cosine', 'linear', 'smoothstep', 'sharp', 'constant']);
const FALLOFF_SET = new Set(FALLOFF_CURVES);

export function evalFalloff(t, curve = 'cosine') {
  const u = Math.max(0, Math.min(1, Number(t)));
  if (!Number.isFinite(u)) return 0;
  switch (curve) {
    case 'linear': return 1 - u;
    case 'smoothstep': return 1 - u * u * (3 - 2 * u);
    case 'sharp': return (1 - u) * (1 - u) * (1 - u);
    case 'constant': return u < 1 ? 1 : 0;
    case 'cosine':
    default: return 0.5 + 0.5 * Math.cos(Math.PI * u);
  }
}

function bindingToDense(binding, rig) {
  const boneIds = rig?.bones?.map((b) => b.id) ?? binding.boneIds;
  const boneIndex = new Map(boneIds.map((id, i) => [id, i]));
  const V = binding.vertexCount;
  const B = boneIds.length;
  const K = binding.influencesPerVertex;
  const dense = new Float32Array(V * B);
  for (let v = 0; v < V; v++) {
    const base = v * K;
    for (let k = 0; k < K; k++) {
      const w = binding.weights[base + k];
      if (!w) continue;
      const srcId = binding.boneIds[binding.indices[base + k]];
      const dstB = boneIndex.get(srcId);
      if (dstB !== undefined) dense[v * B + dstB] += w;
    }
  }
  return { dense, boneIds, boneIndex, V, B };
}

function denseToBinding(dense, V, B, boneIds, influencesPerVertex = 4, rootIdx = 0, lockedIndices = null) {
  const IndexArray = boneIds.length > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(V * influencesPerVertex);
  const weights = new Float32Array(V * influencesPerVertex);
  const lockedSet = lockedIndices && lockedIndices.length ? new Set(lockedIndices) : null;
  for (let v = 0; v < V; v++) {
    const rowOff = v * B;
    const lockedEntries = [];
    const freeEntries = [];
    for (let b = 0; b < B; b++) {
      const w = dense[rowOff + b];
      if (w > 1e-8 && Number.isFinite(w)) {
        if (lockedSet?.has(b)) lockedEntries.push([b, w]);
        else freeEntries.push([b, w]);
      }
    }
    lockedEntries.sort((a, b) => b[1] - a[1]);
    freeEntries.sort((a, b) => b[1] - a[1]);
    const top = lockedEntries.slice(0, influencesPerVertex);
    if (top.length < influencesPerVertex) {
      top.push(...freeEntries.slice(0, influencesPerVertex - top.length));
    }
    const base = v * influencesPerVertex;
    const lockedSum = lockedSet
      ? top.reduce((s, [b, w]) => (lockedSet.has(b) ? s + w : s), 0)
      : 0;
    const freeSum = lockedSet
      ? top.reduce((s, [b, w]) => (lockedSet.has(b) ? s : s + w), 0)
      : top.reduce((s, [, w]) => s + w, 0);
    const totalSum = lockedSum + freeSum;
    if (totalSum <= 1e-12) {
      indices[base] = rootIdx;
      weights[base] = 1;
    } else if (lockedSet && lockedSum > 0 && lockedSum <= 1.0 && freeSum > 1e-12) {
      const freeScale = (1 - lockedSum) / freeSum;
      for (let k = 0; k < top.length; k++) {
        indices[base + k] = top[k][0];
        weights[base + k] = lockedSet.has(top[k][0]) ? top[k][1] : top[k][1] * freeScale;
      }
    } else {
      for (let k = 0; k < top.length; k++) {
        indices[base + k] = top[k][0];
        weights[base + k] = top[k][1] / totalSum;
      }
    }
  }
  return { vertexCount: V, influencesPerVertex, boneIds: [...boneIds], indices, weights };
}

export function computeVertexNormals(positions, indices) {
  const V = positions.length / 3;
  const normals = new Float32Array(V * 3);
  if (indices && indices.length >= 3) {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const a = indices[t], b = indices[t + 1], c = indices[t + 2];
      if (a >= V || b >= V || c >= V) continue;
      const abx = positions[b * 3] - positions[a * 3];
      const aby = positions[b * 3 + 1] - positions[a * 3 + 1];
      const abz = positions[b * 3 + 2] - positions[a * 3 + 2];
      const acx = positions[c * 3] - positions[a * 3];
      const acy = positions[c * 3 + 1] - positions[a * 3 + 1];
      const acz = positions[c * 3 + 2] - positions[a * 3 + 2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      for (const v of [a, b, c]) {
        normals[v * 3] += nx;
        normals[v * 3 + 1] += ny;
        normals[v * 3 + 2] += nz;
      }
    }
  }
  for (let v = 0; v < V; v++) {
    const x = normals[v * 3], y = normals[v * 3 + 1], z = normals[v * 3 + 2];
    const len = Math.hypot(x, y, z);
    if (len > 1e-12) {
      normals[v * 3] = x / len;
      normals[v * 3 + 1] = y / len;
      normals[v * 3 + 2] = z / len;
    }
  }
  return normals;
}

export function filterVisibleVertices(positions, indices, center, viewDir, options = {}) {
  const V = positions.length / 3;
  const frontFacesOnly = options.frontFacesOnly !== undefined ? Boolean(options.frontFacesOnly) : true;
  if (!frontFacesOnly || !Array.isArray(viewDir) || viewDir.length !== 3) {
    return new Array(V).fill(true);
  }
  const vl = Math.hypot(viewDir[0], viewDir[1], viewDir[2]) || 1;
  // View ray points FROM camera INTO scene, so front-facing normals have dot(n, -viewDir) > minFacingDot
  const vx = -viewDir[0] / vl, vy = -viewDir[1] / vl, vz = -viewDir[2] / vl;
  const minDot = options.minFacingDot ?? -0.05;
  const maxDepth = options.maxDepthOffset ?? Infinity;
  const normals = computeVertexNormals(positions, indices);
  const vis = new Array(V).fill(true);
  for (let v = 0; v < V; v++) {
    const dot = normals[v * 3] * vx + normals[v * 3 + 1] * vy + normals[v * 3 + 2] * vz;
    if (dot < minDot) { vis[v] = false; continue; }
    if (Number.isFinite(maxDepth) && Array.isArray(center)) {
      const dx = positions[v * 3] - center[0];
      const dy = positions[v * 3 + 1] - center[1];
      const dz = positions[v * 3 + 2] - center[2];
      // Depth behind hit center along view ray
      const behind = -(dx * vx + dy * vy + dz * vz);
      if (behind > maxDepth) vis[v] = false;
    }
  }
  return vis;
}

function resolveLockedSet(doc, override) {
  return new Set(override ?? doc.lockedBones ?? []);
}

function resolveProtectedSet(doc, override) {
  return new Set(override ?? doc.protectedVertices ?? []);
}

function applyRowTarget(dense, rowOff, B, targetBone, targetVal, lockedIndices, fallbackIdx) {
  const lockedSum = lockedIndices.reduce((s, bi) => (bi === targetBone ? s : s + dense[rowOff + bi]), 0);
  const maxAllowed = Math.max(0, 1 - lockedSum);
  const clamped = Math.fround(Math.max(0, Math.min(maxAllowed, targetVal)));
  const cur = dense[rowOff + targetBone];
  if (Math.abs(clamped - cur) < 1e-7) return false;

  const lockedSet = new Set(lockedIndices);
  let unlockedOthers = 0;
  for (let b = 0; b < B; b++) {
    if (b !== targetBone && !lockedSet.has(b)) unlockedOthers += dense[rowOff + b];
  }
  if (unlockedOthers < 1e-9) {
    // Transfer remainder to an unlocked fallback bone if possible
    let fb = -1;
    if (fallbackIdx >= 0 && fallbackIdx !== targetBone && !lockedSet.has(fallbackIdx)) fb = fallbackIdx;
    else for (let b = 0; b < B; b++) if (b !== targetBone && !lockedSet.has(b)) { fb = b; break; }
    if (fb < 0) return false;
    for (let b = 0; b < B; b++) if (!lockedSet.has(b)) dense[rowOff + b] = 0;
    dense[rowOff + targetBone] = clamped;
    dense[rowOff + fb] = Math.max(0, 1 - lockedSum - clamped);
    return true;
  }
  const desiredOthers = Math.max(0, 1 - lockedSum - clamped);
  const scale = desiredOthers / unlockedOthers;
  for (let b = 0; b < B; b++) {
    if (b === targetBone) dense[rowOff + b] = clamped;
    else if (!lockedSet.has(b)) dense[rowOff + b] *= scale;
  }
  return true;
}

export function setBoneLockOp(doc, args = {}) {
  const { boneId, locked = true } = args;
  if (!doc?.rig || (!doc.rig.bones?.some((b) => b.id === boneId))) {
    return failResult([makeIssue('WEIGHT_UNKNOWN_BONE', 'error', `Unknown boneId "${String(boneId)}".`)]);
  }
  const nextSet = new Set(doc.lockedBones ?? []);
  if (locked) nextSet.add(boneId);
  else nextSet.delete(boneId);
  return okResult({ ...doc, lockedBones: [...nextSet] });
}

export function setVertexProtectOp(doc, args = {}) {
  const { vertexIndices = [], protected: isProt = true } = args;
  const V = doc?.binding?.vertexCount ?? 0;
  if (!Array.isArray(vertexIndices)) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'vertexIndices must be an array.')]);
  }
  const nextSet = new Set(doc.protectedVertices ?? []);
  for (const v of vertexIndices) {
    if (!Number.isInteger(v) || v < 0 || v >= V) {
      return failResult([makeIssue('WEIGHT_INVALID_VERTEX', 'error', `Vertex index ${v} out of range [0, ${V - 1}].`)]);
    }
    if (isProt) nextSet.add(v);
    else nextSet.delete(v);
  }
  return okResult({ ...doc, protectedVertices: [...nextSet] });
}

export function paintWeightsOp(doc, args = {}) {
  if (!doc?.binding || !doc?.mesh?.positions || !doc?.rig) {
    return failResult([makeIssue('WEIGHT_INVALID_DOC', 'error', 'Document must contain rig, mesh, and binding.')]);
  }
  const {
    boneId,
    center,
    radius,
    strength,
    mode = 'add',
    falloff = 'cosine',
    viewDir = null,
    frontFacesOnly = false,
    minFacingDot,
    maxDepthOffset
  } = args;

  if (!Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite)) {
    return failResult([makeIssue('WEIGHT_INVALID_CENTER', 'error', 'Brush center must contain 3 finite numbers.')]);
  }
  if (!Number.isFinite(radius) || radius <= 0) {
    return failResult([makeIssue('WEIGHT_INVALID_RADIUS', 'error', 'Brush radius must be positive and finite.')]);
  }
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) {
    return failResult([makeIssue('WEIGHT_INVALID_STRENGTH', 'error', 'Brush strength must be in [0, 1].')]);
  }
  if (!['add', 'subtract', 'replace'].includes(mode)) {
    return failResult([makeIssue('WEIGHT_INVALID_MODE', 'error', `Unknown paint mode "${String(mode)}".`)]);
  }
  if (!FALLOFF_SET.has(falloff)) {
    return failResult([makeIssue('WEIGHT_INVALID_FALLOFF', 'error', `Unknown falloff curve "${String(falloff)}".`)]);
  }

  const { dense, boneIds, boneIndex, V, B } = bindingToDense(doc.binding, doc.rig);
  const bi = boneIndex.get(boneId);
  if (bi === undefined) {
    return failResult([makeIssue('WEIGHT_UNKNOWN_BONE', 'error', `Unknown boneId "${String(boneId)}".`)]);
  }
  const lockedSet = resolveLockedSet(doc, args.lockedBones);
  if (lockedSet.has(boneId)) {
    return okResult({ ...doc, touched: 0 }, [makeIssue('WEIGHT_BONE_LOCKED', 'info', `Bone "${boneId}" is locked; stroke skipped.`, { boneId })]);
  }
  const lockedIndices = [...lockedSet].map((id) => boneIndex.get(id)).filter((i) => i !== undefined);
  const protSet = resolveProtectedSet(doc, args.protectedVertices);
  const visible = frontFacesOnly && viewDir
    ? filterVisibleVertices(doc.mesh.positions, doc.mesh.indices, center, viewDir, { frontFacesOnly, minFacingDot, maxDepthOffset })
    : null;

  const rootIdx = boneIndex.get(doc.rig.rootId) ?? 0;
  const fallback = fallbackWeightBone(bi, B, rootIdx);
  const pos = doc.mesh.positions;
  let touched = 0;

  for (let v = 0; v < V; v++) {
    if (protSet.has(v)) continue;
    if (visible && !visible[v]) continue;
    const d = Math.hypot(pos[v * 3] - center[0], pos[v * 3 + 1] - center[1], pos[v * 3 + 2] - center[2]);
    if (d >= radius) continue;
    const f = evalFalloff(d / radius, falloff);
    const rowOff = v * B;
    const cur = dense[rowOff + bi];
    const target = mode === 'add' ? cur + strength * f
      : mode === 'subtract' ? cur - strength * f
        : cur + (strength - cur) * f;
    if (applyRowTarget(dense, rowOff, B, bi, target, lockedIndices, fallback)) touched++;
  }

  const binding = denseToBinding(dense, V, B, boneIds, doc.binding.influencesPerVertex, rootIdx, lockedIndices);
  const check = validateSkinBinding(binding, doc.rig);
  if (!check.ok) return failResult(check.issues);
  return okResult({ ...doc, binding, touched });
}

export function smoothWeightsOp(doc, args = {}) {
  if (!doc?.binding || !doc?.mesh?.positions || !doc?.rig) {
    return failResult([makeIssue('WEIGHT_INVALID_DOC', 'error', 'Document must contain rig, mesh, and binding.')]);
  }
  const iterations = args.iterations ?? 1;
  const factor = args.factor ?? 0.5;
  if (!Number.isSafeInteger(iterations) || iterations < 0) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'iterations must be a non-negative integer.')]);
  }
  if (!Number.isFinite(factor) || factor < 0 || factor > 1) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'factor must be in [0, 1].')]);
  }

  const { dense, boneIds, boneIndex, V, B } = bindingToDense(doc.binding, doc.rig);
  const neighbors = vertexNeighbors(doc.mesh.indices ?? [], V);
  const lockedSet = resolveLockedSet(doc, args.lockedBones);
  const lockedMask = boneIds.map((id) => lockedSet.has(id));
  const lockedIndices = [...lockedSet].map((id) => boneIndex.get(id)).filter((i) => i !== undefined);
  const protSet = resolveProtectedSet(doc, args.protectedVertices);

  for (let it = 0; it < iterations; it++) {
    const src = Float32Array.from(dense);
    for (let v = 0; v < V; v++) {
      if (protSet.has(v) || !neighbors[v].size) continue;
      const rowOff = v * B;
      let lockedSum = 0;
      let unlockedSum = 0;
      for (let b = 0; b < B; b++) {
        if (lockedMask[b]) { lockedSum += src[rowOff + b]; continue; }
        let nbSum = 0;
        for (const n of neighbors[v]) nbSum += src[n * B + b];
        const nextVal = src[rowOff + b] * (1 - factor) + (nbSum / neighbors[v].size) * factor;
        dense[rowOff + b] = nextVal;
        unlockedSum += nextVal;
      }
      const targetUnlocked = Math.max(0, 1 - lockedSum);
      if (unlockedSum > 1e-12) {
        const s = targetUnlocked / unlockedSum;
        for (let b = 0; b < B; b++) if (!lockedMask[b]) dense[rowOff + b] *= s;
      }
    }
  }

  const rootIdx = boneIndex.get(doc.rig.rootId) ?? 0;
  const binding = denseToBinding(dense, V, B, boneIds, doc.binding.influencesPerVertex, rootIdx, lockedIndices);
  const check = validateSkinBinding(binding, doc.rig);
  if (!check.ok) return failResult(check.issues);
  return okResult({ ...doc, binding });
}

export function normalizeWeightsOp(doc, args = {}) {
  if (!doc?.binding || !doc?.rig) {
    return failResult([makeIssue('WEIGHT_INVALID_DOC', 'error', 'Document must contain rig and binding.')]);
  }
  const { dense, boneIds, boneIndex, V, B } = bindingToDense(doc.binding, doc.rig);
  const lockedSet = resolveLockedSet(doc, args.lockedBones);
  const lockedMask = boneIds.map((id) => lockedSet.has(id));
  const lockedIndices = [...lockedSet].map((id) => boneIndex.get(id)).filter((i) => i !== undefined);
  const protSet = resolveProtectedSet(doc, args.protectedVertices);
  const rootIdx = boneIndex.get(doc.rig.rootId) ?? 0;

  for (let v = 0; v < V; v++) {
    if (protSet.has(v)) continue;
    const rowOff = v * B;
    let lockedSum = 0;
    let unlockedSum = 0;
    for (let b = 0; b < B; b++) {
      const val = Number.isFinite(dense[rowOff + b]) ? Math.max(0, dense[rowOff + b]) : 0;
      dense[rowOff + b] = val;
      if (lockedMask[b]) lockedSum += val;
      else unlockedSum += val;
    }
    const targetUnlocked = Math.max(0, 1 - lockedSum);
    if (unlockedSum > 1e-12) {
      const scale = targetUnlocked / unlockedSum;
      for (let b = 0; b < B; b++) if (!lockedMask[b]) dense[rowOff + b] *= scale;
    } else if (lockedSum <= 1e-12) {
      dense[rowOff + rootIdx] = 1;
    }
  }

  const binding = denseToBinding(dense, V, B, boneIds, doc.binding.influencesPerVertex, rootIdx, lockedIndices);
  const check = validateSkinBinding(binding, doc.rig);
  if (!check.ok) return failResult(check.issues);
  return okResult({ ...doc, binding });
}

function mirrorBoneName(id) {
  if (id.endsWith('.L')) return id.slice(0, -2) + '.R';
  if (id.endsWith('.R')) return id.slice(0, -2) + '.L';
  if (id.startsWith('Left')) return 'Right' + id.slice(4);
  if (id.startsWith('Right')) return 'Left' + id.slice(5);
  return id;
}

export function mirrorWeightsOp(doc, args = {}) {
  if (!doc?.binding || !doc?.mesh?.positions || !doc?.rig) {
    return failResult([makeIssue('WEIGHT_INVALID_DOC', 'error', 'Document must contain rig, mesh, and binding.')]);
  }
  const from = args.from ?? 'left';
  if (from !== 'left' && from !== 'right') {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'Mirror direction must be "left" or "right".')]);
  }
  const midlineX = args.midlineX ?? 0;
  const tol = args.tolerance ?? 0.05;
  if (!Number.isFinite(midlineX) || !Number.isFinite(tol) || tol <= 0) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'midlineX must be finite and tolerance must be positive.')]);
  }
  const pos = doc.mesh.positions;
  const { dense, boneIds, boneIndex, V, B } = bindingToDense(doc.binding, doc.rig);
  const srcSnapshot = Float32Array.from(dense);
  const boneMap = boneIds.map((id, i) => boneIndex.get(mirrorBoneName(id)) ?? i);
  const lockedSet = resolveLockedSet(doc, args.lockedBones);
  const lockedMask = boneIds.map((id) => lockedSet.has(id));
  const lockedIndices = [...lockedSet].map((id) => boneIndex.get(id)).filter((i) => i !== undefined);
  const protSet = resolveProtectedSet(doc, args.protectedVertices);

  const side = from === 'left' ? 1 : -1;
  const centre = Math.min(tol * 0.25, 1e-4);
  let pairedCount = 0;
  for (let dst = 0; dst < V; dst++) {
    if (protSet.has(dst)) continue;
    const dx = pos[dst * 3] - midlineX;
    // A centre-line vertex is its own mirror image, so copying it across would swap its left and right weights.
    if (dx * side > -centre) continue;
    const mx = 2 * midlineX - pos[dst * 3];
    const my = pos[dst * 3 + 1];
    const mz = pos[dst * 3 + 2];

    let bestSrc = -1;
    let bestD = tol;
    for (let src = 0; src < V; src++) {
      if ((pos[src * 3] - midlineX) * side < -centre) continue;
      const d = Math.hypot(pos[src * 3] - mx, pos[src * 3 + 1] - my, pos[src * 3 + 2] - mz);
      if (d < bestD) { bestD = d; bestSrc = src; }
    }
    if (bestSrc < 0) continue;
    const srcRow = srcSnapshot.subarray(bestSrc * B, bestSrc * B + B);
    const rowOff = dst * B;
    for (let b = 0; b < B; b++) {
      const dstB = boneMap[b];
      if (!lockedMask[dstB]) dense[rowOff + dstB] = srcRow[b];
    }
    pairedCount++;
  }

  const rootIdx = boneIndex.get(doc.rig.rootId) ?? 0;
  const binding = denseToBinding(dense, V, B, boneIds, doc.binding.influencesPerVertex, rootIdx, lockedIndices);
  const check = validateSkinBinding(binding, doc.rig);
  if (!check.ok) return failResult(check.issues);
  return okResult({ ...doc, binding, pairedCount });
}

// Closest point + barycentric coordinates on triangle (a, b, c)
function closestPointOnTriangle(p, a, b, c) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return { pt: a, bary: [1, 0, 0] };

  const bpx = p[0] - b[0], bpy = p[1] - b[1], bpz = p[2] - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return { pt: b, bary: [0, 1, 0] };

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { pt: [a[0] + v * abx, a[1] + v * aby, a[2] + v * abz], bary: [1 - v, v, 0] };
  }

  const cpx = p[0] - c[0], cpy = p[1] - c[1], cpz = p[2] - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return { pt: c, bary: [0, 0, 1] };

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { pt: [a[0] + w * acx, a[1] + w * acy, a[2] + w * acz], bary: [1 - w, 0, w] };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return { pt: [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])], bary: [0, 1 - w, w] };
  }

  const denom = 1 / (va + vb + vc || 1);
  const v = vb * denom;
  const w = vc * denom;
  const u = 1 - v - w;
  return {
    pt: [a[0] + abx * v + acx * w, a[1] + aby * v + acy * w, a[2] + abz * v + acz * w],
    bary: [u, v, w]
  };
}

export function transferWeightsOp(doc, args = {}) {
  const { sourceMesh, sourceBinding, method = 'nearestFace', influencesPerVertex = 4 } = args;
  if (!doc?.mesh?.positions || !doc?.rig || !sourceMesh?.positions || !sourceBinding) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'Target doc (rig, mesh), sourceMesh, and sourceBinding are required.')]);
  }
  if (!['nearestFace', 'nearestVertex'].includes(method)) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', `Unknown transfer method "${String(method)}".`)]);
  }

  const targetPos = doc.mesh.positions;
  if (targetPos.length < 3 || targetPos.length % 3 !== 0) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'Target mesh positions must be flat XYZ coordinates.')]);
  }
  const targetV = targetPos.length / 3;
  const srcPos = sourceMesh.positions;
  const srcIdx = sourceMesh.indices;
  if (srcPos.length < 3 || srcPos.length % 3 !== 0 || srcPos.length !== sourceBinding.vertexCount * 3) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'sourceMesh positions must match sourceBinding.vertexCount * 3.')]);
  }
  const srcV = sourceBinding.vertexCount;
  for (let i = 0; i < srcPos.length; i++) {
    if (!Number.isFinite(srcPos[i])) {
      return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'sourceMesh positions must be finite.')]);
    }
  }
  if (srcIdx) {
    for (let i = 0; i < srcIdx.length; i++) {
      const idx = srcIdx[i];
      if (!Number.isInteger(idx) || idx < 0 || idx >= srcV) {
        return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', `sourceMesh index ${idx} out of range [0, ${srcV - 1}].`)]);
      }
    }
  }
  const boneIds = doc.rig.bones.map((b) => b.id);
  const boneIndex = doc.rig.boneIndexById ?? new Map(boneIds.map((id, i) => [id, i]));
  const B = boneIds.length;
  const rootIdx = boneIndex.get(doc.rig.rootId) ?? 0;
  const srcDense = bindingToDense(sourceBinding, doc.rig).dense;
  const outDense = new Float32Array(targetV * B);
  const lockedSet = resolveLockedSet(doc, args.lockedBones);
  const protSet = resolveProtectedSet(doc, args.protectedVertices);
  const current = doc.binding?.vertexCount === targetV ? bindingToDense(doc.binding, doc.rig).dense : null;
  if (!current && (lockedSet.size || protSet.size)) {
    return failResult([makeIssue('WEIGHT_INVALID_ARGS', 'error', 'Locked bones and protected vertices need existing weights on the target mesh.')]);
  }
  const lockedIndices = [...lockedSet].map((id) => boneIndex.get(id)).filter((i) => i !== undefined);

  const hasTris = method === 'nearestFace' && srcIdx && srcIdx.length >= 3;
  for (let v = 0; v < targetV; v++) {
    const p = [targetPos[v * 3], targetPos[v * 3 + 1], targetPos[v * 3 + 2]];
    if (hasTris) {
      let bestD2 = Infinity;
      let bestTri = [0, 0, 0];
      let bestBary = [1, 0, 0];
      for (let t = 0; t + 2 < srcIdx.length; t += 3) {
        const i0 = srcIdx[t], i1 = srcIdx[t + 1], i2 = srcIdx[t + 2];
        const a = [srcPos[i0 * 3], srcPos[i0 * 3 + 1], srcPos[i0 * 3 + 2]];
        const b = [srcPos[i1 * 3], srcPos[i1 * 3 + 1], srcPos[i1 * 3 + 2]];
        const c = [srcPos[i2 * 3], srcPos[i2 * 3 + 1], srcPos[i2 * 3 + 2]];
        const { pt, bary } = closestPointOnTriangle(p, a, b, c);
        const d2 = (p[0] - pt[0]) ** 2 + (p[1] - pt[1]) ** 2 + (p[2] - pt[2]) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestTri = [i0, i1, i2];
          bestBary = bary;
        }
      }
      for (let b = 0; b < B; b++) {
        outDense[v * B + b] =
          bestBary[0] * srcDense[bestTri[0] * B + b] +
          bestBary[1] * srcDense[bestTri[1] * B + b] +
          bestBary[2] * srcDense[bestTri[2] * B + b];
      }
    } else {
      let bestD2 = Infinity;
      let bestS = 0;
      for (let s = 0; s < sourceBinding.vertexCount; s++) {
        const d2 = (p[0] - srcPos[s * 3]) ** 2 + (p[1] - srcPos[s * 3 + 1]) ** 2 + (p[2] - srcPos[s * 3 + 2]) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestS = s; }
      }
      outDense.set(srcDense.subarray(bestS * B, bestS * B + B), v * B);
    }
  }

  for (let v = 0; v < targetV; v++) {
    const row = v * B;
    if (protSet.has(v)) {
      outDense.set(current.subarray(row, row + B), row);
      continue;
    }
    if (!lockedIndices.length) continue;
    const kept = lockedIndices.reduce((sum, b) => sum + current[row + b], 0);
    for (const b of lockedIndices) outDense[row + b] = 0;
    let free = 0;
    for (let b = 0; b < B; b++) free += outDense[row + b];
    // Nothing unlocked arrived from the source, so the vertex keeps the weights it has.
    if (free <= 1e-12) {
      outDense.set(current.subarray(row, row + B), row);
      continue;
    }
    const scale = Math.max(0, 1 - kept) / free;
    for (let b = 0; b < B; b++) outDense[row + b] *= scale;
    for (const b of lockedIndices) outDense[row + b] = current[row + b];
  }

  const binding = denseToBinding(outDense, targetV, B, boneIds, influencesPerVertex, rootIdx, lockedIndices);
  const check = validateSkinBinding(binding, doc.rig);
  if (!check.ok) return failResult(check.issues);
  return okResult({ ...doc, binding });
}

// ---------- Inspection & Influence Heatmaps ----------

export function inspectVertexWeights(doc, vertexIndex) {
  const b = doc?.binding;
  if (!b || !Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= b.vertexCount) {
    throw new RangeError(`Vertex index ${vertexIndex} out of range.`);
  }
  const base = vertexIndex * b.influencesPerVertex;
  const influences = [];
  let sum = 0;
  for (let k = 0; k < b.influencesPerVertex; k++) {
    const w = b.weights[base + k];
    if (w > 0) {
      influences.push({ boneId: b.boneIds[b.indices[base + k]], weight: w });
      sum += w;
    }
  }
  influences.sort((x, y) => y.weight - x.weight);
  return {
    vertexIndex,
    influences,
    sum,
    dominantBoneId: influences[0]?.boneId ?? null,
    protected: (doc.protectedVertices ?? []).includes(vertexIndex)
  };
}

export function inspectBoneWeights(doc, boneId) {
  const b = doc?.binding;
  if (!b) throw new TypeError('Document binding is required.');
  const bi = b.boneIds.indexOf(boneId);
  if (bi < 0) throw new RangeError(`Unknown boneId "${boneId}".`);
  let activeVertices = 0, maxWeight = 0, totalInfluence = 0;
  for (let v = 0; v < b.vertexCount; v++) {
    const base = v * b.influencesPerVertex;
    let wv = 0;
    for (let k = 0; k < b.influencesPerVertex; k++) {
      if (b.indices[base + k] === bi) wv += b.weights[base + k];
    }
    if (wv > 1e-6) {
      activeVertices++;
      totalInfluence += wv;
      if (wv > maxWeight) maxWeight = wv;
    }
  }
  return {
    boneId,
    activeVertices,
    maxWeight,
    meanWeight: activeVertices ? totalInfluence / activeVertices : 0,
    totalInfluence,
    locked: (doc.lockedBones ?? []).includes(boneId)
  };
}

function rampColor(t, palette) {
  const u = Math.max(0, Math.min(1, t));
  if (palette === 'viridis') {
    // Compact smooth perceptual approximation
    const r = Math.max(0, Math.min(1, 0.267 + u * (-0.15 + u * (1.72 - u * 0.85))));
    const g = Math.max(0, Math.min(1, 0.004 + u * (1.42 - u * 0.52)));
    const b = Math.max(0, Math.min(1, 0.329 + u * (1.35 - u * 2.55 + u * u * 1.0)));
    return [r, g, b];
  }
  // Thermal blue -> cyan -> green -> yellow -> red
  if (u < 0.25) { const s = u / 0.25; return [0, s, 1]; }
  if (u < 0.5) { const s = (u - 0.25) / 0.25; return [0, 1, 1 - s]; }
  if (u < 0.75) { const s = (u - 0.5) / 0.25; return [s, 1, 0]; }
  const s = (u - 0.75) / 0.25;
  return [1, 1 - s, 0];
}

export function computeInfluenceHeatmap(doc, boneId, options = {}) {
  const b = doc?.binding;
  if (!b) return failResult([makeIssue('WEIGHT_INVALID_DOC', 'error', 'Document binding is required.')]);
  const bi = b.boneIds.indexOf(boneId);
  if (bi < 0) return failResult([makeIssue('WEIGHT_UNKNOWN_BONE', 'error', `Unknown boneId "${String(boneId)}".`)]);
  const palette = options.palette ?? 'thermal';
  const values = new Float32Array(b.vertexCount);
  const colors = new Float32Array(b.vertexCount * 3);
  let min = Infinity, max = -Infinity, activeVertices = 0;

  for (let v = 0; v < b.vertexCount; v++) {
    const base = v * b.influencesPerVertex;
    let w = 0;
    for (let k = 0; k < b.influencesPerVertex; k++) {
      if (b.indices[base + k] === bi) w += b.weights[base + k];
    }
    values[v] = w;
    if (w < min) min = w;
    if (w > max) max = w;
    if (w > 1e-6) activeVertices++;
    const [r, g, bl] = rampColor(w, palette);
    colors[v * 3] = r;
    colors[v * 3 + 1] = g;
    colors[v * 3 + 2] = bl;
  }

  return okResult({
    boneId,
    palette,
    values,
    colors,
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 0,
    activeVertices
  });
}
