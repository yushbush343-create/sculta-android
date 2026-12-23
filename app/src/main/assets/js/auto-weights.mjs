// G5.06: Automatic skin weighting with three benchmarked methods:
//   - 'idw':      Distance / inverse-distance weighting with optional side-gating
//   - 'geodesic': Surface-graph multi-source Dijkstra + iterative heat diffusion
//   - 'voxel':    Sparse 3D volumetric voxel geodesic diffusion (Dionne & de Lasa 2013 inspired)
// Guarantees normalization across ALL influence slots simultaneously (never splits two sets),
// rigid region preservation, detached-shell fallback, and cross-body leakage prevention.

import {
  RIG_CONVENTIONS,
  failResult,
  makeIssue,
  okResult,
  validateSkinBinding,
  worldRestMatrices
} from './rig-contract.mjs';
import { evaluateRigidPose } from './rigid-bind.mjs';

export const WEIGHT_METHODS = Object.freeze(['idw', 'geodesic', 'voxel']);
const METHOD_SET = new Set(WEIGHT_METHODS);

function validateInputs(mesh, rig, options) {
  if (!mesh || !mesh.positions || mesh.positions.length < 9 || mesh.positions.length % 3 !== 0) {
    return failResult([makeIssue('AUTO_WEIGHT_INVALID_MESH', 'error', 'Mesh positions must be a flat XYZ array with >= 3 vertices.')]);
  }
  for (let i = 0; i < mesh.positions.length; i++) {
    if (!Number.isFinite(mesh.positions[i])) {
      return failResult([makeIssue('AUTO_WEIGHT_INVALID_MESH', 'error', `Mesh position ${i} is non-finite.`)]);
    }
  }
  if (!rig || !Array.isArray(rig.bones) || !rig.bones.length) {
    return failResult([makeIssue('AUTO_WEIGHT_INVALID_RIG', 'error', 'A valid rig with bones is required.')]);
  }
  const method = options.method ?? 'geodesic';
  if (!METHOD_SET.has(method)) {
    return failResult([makeIssue('AUTO_WEIGHT_UNKNOWN_METHOD', 'error', `Unknown weighting method "${String(method)}".`)]);
  }
  const k = options.influencesPerVertex ?? RIG_CONVENTIONS.defaultInfluencesPerVertex;
  if (!Number.isInteger(k) || k < 1 || k > 32) {
    return failResult([makeIssue('AUTO_WEIGHT_INVALID_K', 'error', 'influencesPerVertex must be an integer between 1 and 32.')]);
  }
  return okResult({ method, influencesPerVertex: k, vertexCount: mesh.positions.length / 3 });
}

function computeBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    center: [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5]
  };
}

function inferBoneSide(boneId, extension) {
  const extSide = extension?.boneMeta?.[boneId]?.side;
  if (extSide === 'L' || extSide === 'R' || extSide === 'C') return extSide;
  if (/(?:\.|_)L(?:$|[._\-\d])/i.test(boneId) || /^Left/i.test(boneId)) return 'L';
  if (/(?:\.|_)R(?:$|[._\-\d])/i.test(boneId) || /^Right/i.test(boneId)) return 'R';
  return 'C';
}

function buildBoneSegments(rig, extension) {
  const worldMats = worldRestMatrices(rig);
  const bonePos = worldMats.map((m) => [m[12], m[13], m[14]]);
  const indexById = rig.boneIndexById ?? new Map(rig.bones.map((b, i) => [b.id, i]));
  const childrenByBone = rig.bones.map(() => []);
  rig.bones.forEach((b, i) => {
    if (b.parentId && indexById.has(b.parentId)) {
      childrenByBone[indexById.get(b.parentId)].push(i);
    }
  });
  return rig.bones.map((b, bi) => {
    const a = bonePos[bi];
    const kids = childrenByBone[bi];
    let end = a;
    if (kids.length === 1) {
      end = bonePos[kids[0]];
    } else if (kids.length > 1) {
      // Average child offset slightly so torso/chest spans upward naturally
      end = [
        kids.reduce((s, ci) => s + bonePos[ci][0], 0) / kids.length,
        kids.reduce((s, ci) => s + bonePos[ci][1], 0) / kids.length,
        kids.reduce((s, ci) => s + bonePos[ci][2], 0) / kids.length
      ];
    } else if (b.parentId && indexById.has(b.parentId)) {
      const pa = bonePos[indexById.get(b.parentId)];
      end = [a[0] + (a[0] - pa[0]) * 0.35, a[1] + (a[1] - pa[1]) * 0.35, a[2] + (a[2] - pa[2]) * 0.35];
    }
    return { bi, id: b.id, side: inferBoneSide(b.id, extension), a, b: end };
  });
}

function distToSegment(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const l2 = abx * abx + aby * aby + abz * abz;
  const t = l2 > 1e-12
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / l2))
    : 0;
  return Math.hypot(p[0] - (a[0] + abx * t), p[1] - (a[1] + aby * t), p[2] - (a[2] + abz * t));
}

function buildAdjacency(positions, indices, vertexCount) {
  const adj = Array.from({ length: vertexCount }, () => new Map());
  if (!indices || indices.length < 3) return adj;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    const pairs = [[a, b], [b, c], [c, a]];
    for (const [u, v] of pairs) {
      if (u === v || u < 0 || v < 0 || u >= vertexCount || v >= vertexCount) continue;
      if (!adj[u].has(v)) {
        const len = Math.hypot(
          positions[u * 3] - positions[v * 3],
          positions[u * 3 + 1] - positions[v * 3 + 1],
          positions[u * 3 + 2] - positions[v * 3 + 2]
        );
        const w = Math.max(len, 1e-6);
        adj[u].set(v, w);
        adj[v].set(u, w);
      }
    }
  }
  return adj;
}

function connectedComponents(adj, vertexCount) {
  const comp = new Int32Array(vertexCount).fill(-1);
  const components = [];
  for (let start = 0; start < vertexCount; start++) {
    if (comp[start] !== -1) continue;
    const id = components.length;
    const verts = [];
    const stack = [start];
    comp[start] = id;
    while (stack.length) {
      const u = stack.pop();
      verts.push(u);
      for (const v of adj[u].keys()) {
        if (comp[v] === -1) { comp[v] = id; stack.push(v); }
      }
    }
    components.push(verts);
  }
  return { comp, components };
}

function sideAllowed(dx, boneSide, sideGate, sideGuard) {
  if (!sideGate) return true;
  if (dx > sideGuard && boneSide === 'R') return false;
  if (dx < -sideGuard && boneSide === 'L') return false;
  return true;
}

function packDenseToBinding(dense, vertexCount, B, rig, influencesPerVertex, rigidMap) {
  const boneIds = rig.bones.map((b) => b.id);
  const indexById = rig.boneIndexById ?? new Map(boneIds.map((id, i) => [id, i]));
  const IndexArray = boneIds.length > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(vertexCount * influencesPerVertex);
  const weights = new Float32Array(vertexCount * influencesPerVertex);

  for (let v = 0; v < vertexCount; v++) {
    const base = v * influencesPerVertex;
    const rigidBone = rigidMap?.get(v);
    if (rigidBone !== undefined && indexById.has(rigidBone)) {
      indices[base] = indexById.get(rigidBone);
      weights[base] = 1;
      continue;
    }
    const rowOff = v * B;
    const entries = [];
    for (let b = 0; b < B; b++) {
      const w = dense[rowOff + b];
      if (w > 1e-8 && Number.isFinite(w)) entries.push([b, w]);
    }
    entries.sort((x, y) => y[1] - x[1]);
    const top = entries.slice(0, influencesPerVertex);
    const sum = top.reduce((s, [, w]) => s + w, 0);
    if (sum <= 1e-12) {
      indices[base] = indexById.get(rig.rootId) ?? 0;
      weights[base] = 1;
    } else {
      for (let k = 0; k < top.length; k++) {
        indices[base + k] = top[k][0];
        weights[base + k] = top[k][1] / sum;
      }
    }
  }
  return { vertexCount, influencesPerVertex, boneIds, indices, weights };
}

function computeIdwDense(positions, segments, bounds, opts) {
  const V = positions.length / 3;
  const B = segments.length;
  const dense = new Float32Array(V * B);
  const eps = opts.eps ?? Math.max(...bounds.size, 1e-4) * 0.025;
  const power = opts.power ?? 4;
  const sideGuard = Math.max(bounds.size[0] * 0.04, 1e-4);

  for (let v = 0; v < V; v++) {
    const p = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
    const dx = p[0] - bounds.center[0];
    let sum = 0;
    for (let b = 0; b < B; b++) {
      if (!sideAllowed(dx, segments[b].side, opts.sideGate, sideGuard)) continue;
      const d = distToSegment(p, segments[b].a, segments[b].b);
      const w = 1 / Math.pow(d + eps, power);
      dense[v * B + b] = w;
      sum += w;
    }
    if (sum > 1e-12) {
      for (let b = 0; b < B; b++) dense[v * B + b] /= sum;
    } else {
      dense[v * B] = 1;
    }
  }
  return { dense, fallbackVertices: 0 };
}

// Fast binary min-heap for Dijkstra geodesic distances.
class MinHeap {
  constructor() { this.keys = []; this.vals = []; }
  get size() { return this.keys.length; }
  push(key, val) {
    let i = this.keys.length;
    this.keys.push(key);
    this.vals.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      [this.keys[p], this.keys[i]] = [this.keys[i], this.keys[p]];
      [this.vals[p], this.vals[i]] = [this.vals[i], this.vals[p]];
      i = p;
    }
  }
  pop() {
    const topVal = this.vals[0];
    const topKey = this.keys[0];
    const lastK = this.keys.pop();
    const lastV = this.vals.pop();
    if (this.keys.length) {
      this.keys[0] = lastK;
      this.vals[0] = lastV;
      let i = 0;
      const n = this.keys.length;
      while (true) {
        let s = i;
        const l = i * 2 + 1, r = i * 2 + 2;
        if (l < n && this.keys[l] < this.keys[s]) s = l;
        if (r < n && this.keys[r] < this.keys[s]) s = r;
        if (s === i) break;
        [this.keys[i], this.keys[s]] = [this.keys[s], this.keys[i]];
        [this.vals[i], this.vals[s]] = [this.vals[s], this.vals[i]];
        i = s;
      }
    }
    return [topKey, topVal];
  }
}

// Surface-graph geodesic distance + Laplacian heat smoothing per connected component.
// Prevents weights from crossing empty air gaps between detached/adjacent limbs.
function computeGeodesicDense(positions, indices, segments, bounds, opts) {
  const V = positions.length / 3;
  const B = segments.length;
  const dense = new Float32Array(V * B);
  const adj = buildAdjacency(positions, indices, V);
  const { components } = connectedComponents(adj, V);
  const eps = opts.eps ?? Math.max(...bounds.size, 1e-4) * 0.03;
  const power = opts.power ?? 4;
  const sideGuard = Math.max(bounds.size[0] * 0.04, 1e-4);
  const heatIters = opts.heatIterations ?? 6;
  const heatFactor = opts.heatFactor ?? 0.45;
  let fallbackVertices = 0;

  for (const verts of components) {
    if (verts.length < 3) {
      // Isolated / degenerate vertices fall back cleanly to nearest bone segment
      fallbackVertices += verts.length;
      for (const v of verts) {
        const p = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
        const dx = p[0] - bounds.center[0];
        let sum = 0;
        for (let b = 0; b < B; b++) {
          if (!sideAllowed(dx, segments[b].side, opts.sideGate, sideGuard)) continue;
          const w = 1 / Math.pow(distToSegment(p, segments[b].a, segments[b].b) + eps, power);
          dense[v * B + b] = w;
          sum += w;
        }
        if (sum > 1e-12) for (let b = 0; b < B; b++) dense[v * B + b] /= sum;
        else dense[v * B] = 1;
      }
      continue;
    }

    // Score each bone's closest Euclidean point to this shell so unrelated far bones
    // do not flood across components (e.g. parallel legs separated by air gap).
    const minDistPerBone = new Float64Array(B).fill(Infinity);
    const closestVertPerBone = new Int32Array(B).fill(-1);
    for (const v of verts) {
      const p = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
      for (let b = 0; b < B; b++) {
        const d = distToSegment(p, segments[b].a, segments[b].b);
        if (d < minDistPerBone[b]) {
          minDistPerBone[b] = d;
          closestVertPerBone[b] = v;
        }
      }
    }

    // Compute per-vertex minimum Euclidean distance across all bones, then decide active bones
    // for this shell: a bone is active if it is the closest bone to at least one vertex in the shell.
    const activeBones = new Set();
    for (const v of verts) {
      const p = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
      const dx = p[0] - bounds.center[0];
      let bestB = 0, bestD = Infinity;
      for (let b = 0; b < B; b++) {
        if (!sideAllowed(dx, segments[b].side, opts.sideGate, sideGuard)) continue;
        const d = distToSegment(p, segments[b].a, segments[b].b);
        if (d < bestD) { bestD = d; bestB = b; }
      }
      activeBones.add(bestB);
    }

    // Run multi-source Dijkstra geodesic distance inside this connected component only
    const geoDist = new Float32Array(verts.length * B).fill(Infinity);
    const localIdx = new Map(verts.map((v, li) => [v, li]));
    const activeList = [...activeBones];

    for (const b of activeList) {
      const seg = segments[b];
      const heap = new MinHeap();
      // Seed vertices close to this bone segment with their direct distance
      for (const v of verts) {
        const p = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
        const d = distToSegment(p, seg.a, seg.b);
        const li = localIdx.get(v);
        if (d <= minDistPerBone[b] * 1.35 + eps) {
          geoDist[li * B + b] = d;
          heap.push(d, v);
        }
      }
      if (!heap.size && closestVertPerBone[b] >= 0) {
        const sv = closestVertPerBone[b];
        const li = localIdx.get(sv);
        geoDist[li * B + b] = minDistPerBone[b];
        heap.push(minDistPerBone[b], sv);
      }
      while (heap.size) {
        const [curD, u] = heap.pop();
        const uLi = localIdx.get(u);
        if (curD > geoDist[uLi * B + b] + 1e-12) continue;
        for (const [nb, edgeLen] of adj[u]) {
          const nbLi = localIdx.get(nb);
          if (nbLi === undefined) continue;
          const nd = curD + edgeLen;
          if (nd < geoDist[nbLi * B + b]) {
            geoDist[nbLi * B + b] = nd;
            heap.push(nd, nb);
          }
        }
      }
    }

    // Convert geodesic distances to initial weights
    for (let li = 0; li < verts.length; li++) {
      const v = verts[li];
      const dx = positions[v * 3] - bounds.center[0];
      let sum = 0;
      for (const b of activeList) {
        if (!sideAllowed(dx, segments[b].side, opts.sideGate, sideGuard)) continue;
        const gd = geoDist[li * B + b];
        if (!Number.isFinite(gd)) continue;
        const w = 1 / Math.pow(gd + eps, power);
        dense[v * B + b] = w;
        sum += w;
      }
      if (sum > 1e-12) for (const b of activeList) dense[v * B + b] /= sum;
      else dense[v * B] = 1;
    }

    // Laplacian heat smoothing strictly along component surface edges
    if (heatIters > 0) {
      const tmp = new Float32Array(verts.length * B);
      for (let it = 0; it < heatIters; it++) {
        for (let li = 0; li < verts.length; li++) {
          const v = verts[li];
          const nbs = adj[v];
          if (!nbs.size) {
            tmp.set(dense.subarray(v * B, v * B + B), li * B);
            continue;
          }
          const invN = 1 / nbs.size;
          const dx = positions[v * 3] - bounds.center[0];
          let sum = 0;
          for (let b = 0; b < B; b++) {
            if (!sideAllowed(dx, segments[b].side, opts.sideGate, sideGuard)) {
              tmp[li * B + b] = 0;
              continue;
            }
            let nbSum = 0;
            for (const nb of nbs.keys()) nbSum += dense[nb * B + b];
            const val = dense[v * B + b] * (1 - heatFactor) + nbSum * invN * heatFactor;
            tmp[li * B + b] = val;
            sum += val;
          }
          if (sum > 1e-12) {
            for (let b = 0; b < B; b++) tmp[li * B + b] /= sum;
          }
        }
        for (let li = 0; li < verts.length; li++) {
          dense.set(tmp.subarray(li * B, li * B + B), verts[li] * B);
        }
      }
    }
  }

  return { dense, fallbackVertices };
}

// Volumetric / Voxel Geodesic Diffusion (Dionne & de Lasa 2013 inspired).
// Rasterizes mesh surface + triangle samples onto a bounded 3D grid and propagates
// geodesic bone distances strictly through occupied voxels so air gaps block leakage.
function computeVoxelDense(positions, indices, segments, bounds, opts) {
  const V = positions.length / 3;
  const B = segments.length;
  const res = Math.max(8, Math.min(64, opts.voxelRes ?? 32));
  const maxDim = Math.max(...bounds.size, 1e-4);
  const pad = maxDim * 0.06;
  const ox = bounds.min[0] - pad, oy = bounds.min[1] - pad, oz = bounds.min[2] - pad;
  const step = (maxDim + pad * 2) / res;
  const invStep = 1 / step;
  const sideGuard = Math.max(bounds.size[0] * 0.04, 1e-4);
  const eps = opts.eps ?? maxDim * 0.03;
  const power = opts.power ?? 4;

  const key = (ix, iy, iz) => (ix * res + iy) * res + iz;
  const toCell = (x, y, z) => [
    Math.max(0, Math.min(res - 1, Math.floor((x - ox) * invStep))),
    Math.max(0, Math.min(res - 1, Math.floor((y - oy) * invStep))),
    Math.max(0, Math.min(res - 1, Math.floor((z - oz) * invStep)))
  ];
  const cellCenter = (ix, iy, iz) => [
    ox + (ix + 0.5) * step,
    oy + (iy + 0.5) * step,
    oz + (iz + 0.5) * step
  ];

  const adj = buildAdjacency(positions, indices, V);
  const { comp: vComp, components: meshComps } = connectedComponents(adj, V);
  const comps = [];
  const meshTriBuckets = meshComps.map(() => []);
  if (indices && indices.length >= 3) {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const a = indices[t];
      if (a >= 0 && a < V) meshTriBuckets[vComp[a]].push(t);
    }
  }

  // Group occupied voxels into 6-connected components within each mesh shell
  // so coarse voxel grids cannot alias separate limbs across a narrow air gap.
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const vertexVoxelKey = new Int32Array(V);
  for (let mc = 0; mc < meshComps.length; mc++) {
    const occupied = new Set();
    for (const v of meshComps[mc]) {
      const [ix, iy, iz] = toCell(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      const k = key(ix, iy, iz);
      occupied.add(k);
      vertexVoxelKey[v] = k;
    }
    for (const t of meshTriBuckets[mc]) {
      const a = indices[t], b = indices[t + 1], c = indices[t + 2];
      const mx = (positions[a * 3] + positions[b * 3] + positions[c * 3]) / 3;
      const my = (positions[a * 3 + 1] + positions[b * 3 + 1] + positions[c * 3 + 1]) / 3;
      const mz = (positions[a * 3 + 2] + positions[b * 3 + 2] + positions[c * 3 + 2]) / 3;
      const [ix, iy, iz] = toCell(mx, my, mz);
      occupied.add(key(ix, iy, iz));
    }

    const voxelComp = new Map();
    for (const k of occupied) {
      if (voxelComp.has(k)) continue;
      const list = [];
      const stack = [k];
      voxelComp.set(k, 1);
      while (stack.length) {
        const cur = stack.pop();
        list.push(cur);
        const iz = cur % res;
        const iy = ((cur - iz) / res) % res;
        const ix = ((cur - iz) / res - iy) / res;
        for (const [dx, dy, dz] of dirs) {
          const nx = ix + dx, ny = iy + dy, nz = iz + dz;
          if (nx < 0 || ny < 0 || nz < 0 || nx >= res || ny >= res || nz >= res) continue;
          const nk = key(nx, ny, nz);
          if (occupied.has(nk) && !voxelComp.has(nk)) {
            voxelComp.set(nk, 1);
            stack.push(nk);
          }
        }
      }
      comps.push({ mc, list });
    }
  }

  // Dijkstra per bone strictly inside each occupied (shell, voxel island)
  const distByCompBone = meshComps.map(() => Array.from({ length: B }, () => new Map()));

  for (const { mc, list } of comps) {
    // Identify active bones closest to this voxel island
    const activeBones = new Set();
    const minDist = new Float64Array(B).fill(Infinity);
    for (const k of list) {
      const iz = k % res;
      const iy = ((k - iz) / res) % res;
      const ix = ((k - iz) / res - iy) / res;
      const c = cellCenter(ix, iy, iz);
      const dx = c[0] - bounds.center[0];
      let bestB = 0, bestD = Infinity;
      for (let b = 0; b < B; b++) {
        const d = distToSegment(c, segments[b].a, segments[b].b);
        if (d < minDist[b]) minDist[b] = d;
        if (!sideAllowed(dx, segments[b].side, opts.sideGate, sideGuard)) continue;
        if (d < bestD) { bestD = d; bestB = b; }
      }
      activeBones.add(bestB);
    }

    const compSet = new Set(list);
    for (const b of activeBones) {
      const dMap = distByCompBone[mc][b];
      const heap = new MinHeap();
      for (const k of list) {
        const iz = k % res;
        const iy = ((k - iz) / res) % res;
        const ix = ((k - iz) / res - iy) / res;
        const c = cellCenter(ix, iy, iz);
        const d = distToSegment(c, segments[b].a, segments[b].b);
        if (d <= minDist[b] * 1.35 + step * 1.1) {
          dMap.set(k, d);
          heap.push(d, k);
        }
      }
      while (heap.size) {
        const [curD, cur] = heap.pop();
        if (curD > (dMap.get(cur) ?? Infinity) + 1e-12) continue;
        const iz = cur % res;
        const iy = ((cur - iz) / res) % res;
        const ix = ((cur - iz) / res - iy) / res;
        for (const [dx, dy, dz] of dirs) {
          const nx = ix + dx, ny = iy + dy, nz = iz + dz;
          if (nx < 0 || ny < 0 || nz < 0 || nx >= res || ny >= res || nz >= res) continue;
          const nk = key(nx, ny, nz);
          if (!compSet.has(nk)) continue;
          const nd = curD + step;
          if (nd < (dMap.get(nk) ?? Infinity)) {
            dMap.set(nk, nd);
            heap.push(nd, nk);
          }
        }
      }
    }
  }

  const dense = new Float32Array(V * B);
  let fallbackVertices = 0;
  for (let v = 0; v < V; v++) {
    const p = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
    const k = vertexVoxelKey[v];
    const mc = vComp[v];
    const dx = p[0] - bounds.center[0];
    let sum = 0;
    for (let b = 0; b < B; b++) {
      if (!sideAllowed(dx, segments[b].side, opts.sideGate, sideGuard)) continue;
      const d = distByCompBone[mc][b].get(k);
      if (d === undefined) continue;
      const w = 1 / Math.pow(d + eps, power);
      dense[v * B + b] = w;
      sum += w;
    }
    if (sum > 1e-12) {
      for (let b = 0; b < B; b++) dense[v * B + b] /= sum;
    } else {
      fallbackVertices++;
      let fbSum = 0;
      for (let b = 0; b < B; b++) {
        if (!sideAllowed(dx, segments[b].side, opts.sideGate, sideGuard)) continue;
        const w = 1 / Math.pow(distToSegment(p, segments[b].a, segments[b].b) + eps, power);
        dense[v * B + b] = w;
        fbSum += w;
      }
      if (fbSum > 1e-12) for (let b = 0; b < B; b++) dense[v * B + b] /= fbSum;
      else dense[v * B] = 1;
    }
  }
  return { dense, fallbackVertices };
}

export function computeAutoWeights(mesh, rig, options = {}) {
  const check = validateInputs(mesh, rig, options);
  if (!check.ok) return check;
  const { method, influencesPerVertex, vertexCount } = check.value;
  const issues = [];
  const t0 = performance.now();

  const bounds = computeBounds(mesh.positions);
  const segments = buildBoneSegments(rig, options.extension);
  const sideGate = options.sideGate !== undefined ? Boolean(options.sideGate) : true;

  let solved;
  if (method === 'idw') {
    solved = computeIdwDense(mesh.positions, segments, bounds, {
      eps: options.eps,
      power: options.power,
      sideGate
    });
  } else if (method === 'voxel') {
    solved = computeVoxelDense(mesh.positions, mesh.indices, segments, bounds, {
      eps: options.eps,
      power: options.power,
      sideGate,
      voxelRes: options.voxelRes
    });
  } else {
    solved = computeGeodesicDense(mesh.positions, mesh.indices, segments, bounds, {
      eps: options.eps,
      power: options.power,
      sideGate,
      heatIterations: options.heatIterations,
      heatFactor: options.heatFactor
    });
  }

  if (solved.fallbackVertices > 0) {
    issues.push(makeIssue(
      'AUTO_WEIGHT_FALLBACK',
      'warning',
      `${solved.fallbackVertices} vertices used distance fallback (detached/degenerate geometry).`
    ));
  }

  const rigidMap = new Map();
  if (options.rigidVertices && typeof options.rigidVertices === 'object') {
    for (const [k, boneId] of Object.entries(options.rigidVertices)) {
      const vi = Number(k);
      if (Number.isInteger(vi) && vi >= 0 && vi < vertexCount) rigidMap.set(vi, boneId);
    }
  }

  const binding = packDenseToBinding(solved.dense, vertexCount, rig.bones.length, rig, influencesPerVertex, rigidMap);
  const skinCheck = validateSkinBinding(binding, rig);
  if (!skinCheck.ok) return failResult([...issues, ...skinCheck.issues]);

  const durationMs = performance.now() - t0;
  return okResult({
    method,
    binding,
    durationMs,
    fallbackVertices: solved.fallbackVertices,
    influencesPerVertex
  }, issues);
}

export function computeAutoWeightsOp(doc, args = {}) {
  if (!doc?.rig || !doc?.mesh) {
    return failResult([makeIssue('AUTO_WEIGHT_INVALID_DOC', 'error', 'Document must contain rig and mesh.')]);
  }
  const res = computeAutoWeights(doc.mesh, doc.rig, {
    ...args,
    extension: doc.extension
  });
  if (!res.ok) return res;
  return okResult({
    ...doc,
    binding: res.value.binding,
    weightMethod: res.value.method,
    weightStats: {
      durationMs: res.value.durationMs,
      fallbackVertices: res.value.fallbackVertices,
      influencesPerVertex: res.value.influencesPerVertex
    }
  }, res.issues);
}

function bindingToRow(binding, v, boneMap) {
  const out = new Map();
  const base = v * binding.influencesPerVertex;
  for (let k = 0; k < binding.influencesPerVertex; k++) {
    const w = binding.weights[base + k];
    if (w > 0) {
      const id = binding.boneIds[binding.indices[base + k]];
      const targetIdx = boneMap.get(id);
      if (targetIdx !== undefined) out.set(targetIdx, (out.get(targetIdx) ?? 0) + w);
    }
  }
  return out;
}

export function benchmarkWeightMethods(mesh, rig, options = {}) {
  const bounds = computeBounds(mesh.positions);
  const sideGuard = Math.max(bounds.size[0] * 0.04, 1e-4);
  const ref = options.referenceBinding ?? null;
  const pose = options.pose ?? null;
  const boneMap = new Map(rig.bones.map((b, i) => [b.id, i]));
  const methods = {};

  for (const method of WEIGHT_METHODS) {
    const res = computeAutoWeights(mesh, rig, {
      ...options,
      method
    });
    if (!res.ok) {
      methods[method] = { valid: false, issues: res.issues };
      continue;
    }
    const { binding, durationMs, fallbackVertices } = res.value;
    let crossBodyLeakage = 0;
    let meanL1Error = 0;
    for (let v = 0; v < binding.vertexCount; v++) {
      const dx = mesh.positions[v * 3] - bounds.center[0];
      const base = v * binding.influencesPerVertex;
      if (Math.abs(dx) > sideGuard) {
        for (let k = 0; k < binding.influencesPerVertex; k++) {
          const w = binding.weights[base + k];
          if (w <= 0.01) continue;
          const side = inferBoneSide(binding.boneIds[binding.indices[base + k]], options.extension);
          if ((dx > sideGuard && side === 'R') || (dx < -sideGuard && side === 'L')) {
            crossBodyLeakage += w;
          }
        }
      }
      if (ref && ref.vertexCount === binding.vertexCount) {
        const a = bindingToRow(binding, v, boneMap);
        const b = bindingToRow(ref, v, boneMap);
        const keys = new Set([...a.keys(), ...b.keys()]);
        let l1 = 0;
        for (const k of keys) l1 += Math.abs((a.get(k) ?? 0) - (b.get(k) ?? 0));
        meanL1Error += l1;
      }
    }
    if (ref && ref.vertexCount === binding.vertexCount) {
      meanL1Error /= Math.max(1, binding.vertexCount);
    }

    let worstStretch = 1;
    if (pose && mesh.indices && mesh.indices.length >= 3) {
      const posed = evaluateRigidPose(rig, mesh, binding, pose);
      const seen = new Set();
      for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
        for (let e = 0; e < 3; e++) {
          const u = mesh.indices[t + e], w = mesh.indices[t + ((e + 1) % 3)];
          const key = u < w ? `${u}:${w}` : `${w}:${u}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const d0 = Math.hypot(
            mesh.positions[u * 3] - mesh.positions[w * 3],
            mesh.positions[u * 3 + 1] - mesh.positions[w * 3 + 1],
            mesh.positions[u * 3 + 2] - mesh.positions[w * 3 + 2]
          );
          if (d0 < 1e-6) continue;
          const d1 = Math.hypot(
            posed[u * 3] - posed[w * 3],
            posed[u * 3 + 1] - posed[w * 3 + 1],
            posed[u * 3 + 2] - posed[w * 3 + 2]
          );
          const ratio = d1 / d0;
          if (ratio > worstStretch) worstStretch = ratio;
        }
      }
    }

    methods[method] = {
      valid: true,
      durationMs: Number(durationMs.toFixed(3)),
      fallbackVertices,
      crossBodyLeakage: Number(crossBodyLeakage.toFixed(6)),
      meanL1Error: Number(meanL1Error.toFixed(6)),
      worstStretch: Number(worstStretch.toFixed(4))
    };
  }

  return okResult({ vertexCount: mesh.positions.length / 3, boneCount: rig.bones.length, methods });
}
