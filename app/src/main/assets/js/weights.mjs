// Phase 58: weight painting on dense per-vertex weights (Float32Array of vertexCount * boneCount).
// Every edit leaves each row summing to 1. Convert to the 4-influence form with toInfluences() before saving.
import { rotateByQuaternion } from './ik.mjs';

const row = (w, B, v) => w.subarray(v * B, v * B + B);

export function toDense(influences, boneCount) {
  const w = new Float32Array(influences.length * boneCount);
  influences.forEach((inf, v) => inf.boneIndices.forEach((b, k) => { w[v * boneCount + b] += inf.weights[k]; }));
  return w;
}

// Keeps the four strongest bones per vertex and renormalizes, matching the format the renderer expects.
export function toInfluences(dense, B) {
  const out = [];
  for (let v = 0; v < dense.length / B; v++) {
    const top = [...row(dense, B, v)].map((w, b) => [b, w]).sort((a, b) => b[1] - a[1]).slice(0, 4);
    while (top.length < 4) top.push([0, 0]);
    const sum = top.reduce((n, [, w]) => n + w, 0);
    out.push(sum > 0
      ? { boneIndices: top.map(([b]) => b), weights: top.map(([, w]) => w / sum) }
      : { boneIndices: [0, 0, 0, 0], weights: [1, 0, 0, 0] });
  }
  return out;
}

export function normalizeRows(dense, B) {
  for (let v = 0; v < dense.length / B; v++) {
    const r = row(dense, B, v);
    let sum = 0;
    for (let b = 0; b < B; b++) { r[b] = Math.max(0, r[b]); sum += r[b]; }
    if (sum < 1e-9) r[0] = 1; else for (let b = 0; b < B; b++) r[b] /= sum;
  }
  return dense;
}

// Both paint paths transfer an otherwise unassigned remainder to a valid bone.
export function fallbackWeightBone(bone, boneCount, root = 0) {
  if (boneCount < 2) return -1;
  return Number.isInteger(root) && root >= 0 && root < boneCount && root !== bone ? root : bone === 0 ? 1 : 0;
}

function setWeight(r, bone, target, fallback) {
  target = Math.fround(Math.min(1, Math.max(0, target)));
  if (target === r[bone]) return false;
  let others = 0;
  for (let b = 0; b < r.length; b++) if (b !== bone) others += r[b];
  if (others < 1e-9) {
    if (target < 1 && fallback < 0) return false;
    r.fill(0);
    r[bone] = target;
    if (target < 1) r[fallback] = 1 - target;
    return true;
  }
  const scale = (1 - target) / others;
  for (let b = 0; b < r.length; b++) r[b] = b === bone ? target : r[b] * scale;
  return true;
}

// Brush with cosine falloff. mode: 'add' | 'subtract' | 'replace' (strength is the target weight for replace).
export function paintWeights(dense, B, positions, bone, center, radius, strength, mode = 'add', { protect = () => false, root = 0 } = {}) {
  if (!Number.isInteger(bone) || bone < 0 || bone >= B) throw new RangeError('Bone index out of range.');
  if (center?.length !== 3 || !Array.from(center).every(Number.isFinite)) throw new RangeError('Brush center must contain three finite numbers.');
  if (!Number.isFinite(radius) || radius <= 0) throw new RangeError('Brush radius must be positive and finite.');
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) throw new RangeError('Strength must be from 0 to 1.');
  if (!['add', 'subtract', 'replace'].includes(mode)) throw new RangeError(`Unknown paint mode: ${mode}.`);
  let touched = 0;
  const fallback = fallbackWeightBone(bone, B, root);
  for (let v = 0; v < positions.length / 3; v++) {
    if (protect(v)) continue;
    const d = Math.hypot(positions[v * 3] - center[0], positions[v * 3 + 1] - center[1], positions[v * 3 + 2] - center[2]);
    if (d >= radius) continue;
    const f = .5 + .5 * Math.cos(Math.PI * d / radius), r = row(dense, B, v), cur = r[bone];
    if (setWeight(r, bone, mode === 'add' ? cur + strength * f : mode === 'subtract' ? cur - strength * f : cur + (strength - cur) * f, fallback)) touched++;
  }
  return touched;
}

export function vertexNeighbors(indices, count) {
  const near = Array.from({ length: count }, () => new Set());
  for (let t = 0; t < indices.length; t += 3) for (let k = 0; k < 3; k++) { const a = indices[t + k], b = indices[t + (k + 1) % 3]; near[a].add(b); near[b].add(a); }
  return near;
}

// Blends each vertex toward the average of its neighbours. Rows stay normalized because averages of normalized rows are.
export function smoothWeights(dense, B, neighbors, { iterations = 1, factor = .5, protect = () => false } = {}) {
  if (!Number.isSafeInteger(iterations) || iterations < 0) throw new RangeError('Smooth iterations must be a nonnegative integer.');
  if (!Number.isFinite(factor) || factor < 0 || factor > 1) throw new RangeError('Smooth factor must be from 0 to 1.');
  for (let it = 0; it < iterations; it++) {
    const src = Float32Array.from(dense);
    for (let v = 0; v < neighbors.length; v++) {
      if (protect(v) || !neighbors[v].size) continue;
      for (let b = 0; b < B; b++) {
        let sum = 0;
        for (const n of neighbors[v]) sum += src[n * B + b];
        dense[v * B + b] = src[v * B + b] * (1 - factor) + sum / neighbors[v].size * factor;
      }
    }
  }
  return dense;
}

// pairs: [[leftVertex, rightVertex], ...]; boneMap[b] is the opposite bone (same index for central bones).
// Copies from `from` ('left' or 'right') onto the other side.
export function mirrorWeights(dense, B, pairs, boneMap, from = 'left') {
  if (boneMap.length !== B) throw new RangeError('Bone map must list every bone.');
  for (const [l, r] of pairs) {
    const [src, dst] = from === 'left' ? [l, r] : [r, l];
    const original = src === dst ? row(dense, B, src).slice() : row(dense, B, src);
    for (let b = 0; b < B; b++) dense[dst * B + boneMap[b]] = original[b];
  }
  return dense;
}

// Poses: { [boneIndex]: { pivot: [x,y,z], rotation: [x,y,z,w] } }. Bones not listed stay at rest.
export function skinPositions(positions, dense, B, pose) {
  const out = new Float32Array(positions.length);
  for (let v = 0; v < positions.length / 3; v++) {
    const p = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]], acc = [0, 0, 0];
    for (let b = 0; b < B; b++) {
      const w = dense[v * B + b];
      if (!w) continue;
      const t = pose[b], q = t ? rotateByQuaternion(t.rotation, p.map((x, i) => x - t.pivot[i])).map((x, i) => x + t.pivot[i]) : p;
      for (let i = 0; i < 3; i++) acc[i] += w * q[i];
    }
    out.set(acc, v * 3);
  }
  return out;
}

// Previews a difficult pose and lists where the skin collapses or stretches. Edges are compared to their rest length.
export function poseReport(positions, indices, dense, B, pose, { minRatio = .6, maxRatio = 1.6 } = {}) {
  const posed = skinPositions(positions, dense, B, pose), issues = [], seen = new Set();
  let worstSquash = 1, worstStretch = 1;
  const d = (arr, a, b) => Math.hypot(arr[a * 3] - arr[b * 3], arr[a * 3 + 1] - arr[b * 3 + 1], arr[a * 3 + 2] - arr[b * 3 + 2]);
  for (let t = 0; t < indices.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = indices[t + k], b = indices[t + (k + 1) % 3], key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rest = d(positions, a, b);
    if (rest < 1e-9) continue;
    const ratio = d(posed, a, b) / rest;
    worstSquash = Math.min(worstSquash, ratio); worstStretch = Math.max(worstStretch, ratio);
    if (ratio < minRatio) issues.push(`Edge ${a}-${b} collapses to ${(ratio * 100).toFixed(0)}%.`);
    else if (ratio > maxRatio) issues.push(`Edge ${a}-${b} stretches to ${(ratio * 100).toFixed(0)}%.`);
  }
  return { posed, issues, worstSquash, worstStretch };
}
