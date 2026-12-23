// Gap 7 Deformable Cache, LOD Proxy Transfer & Topology-Safe Bake (G7.13)
// Bounded frame cache with LRU/FIFO eviction, arbitrary scrubbing, mesh correspondence
// preserving UVs/materialIds/topology, barycentric LOD transfer, and
// sculta.physics-bake v1 vertex-cache export with checksum corruption detection.

import {
  createBakeSampleContract,
  validateBakeContract,
  makePhysicsIssue,
  okResult,
  failResult
} from './physics-contract.mjs';
import { computeTopologyHash } from './cloth-solver.mjs';

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

// FNV-1a 32-bit checksum over Float32Array bytes (little-endian deterministic via DataView/Uint32).
export function computePositionsChecksum(positions) {
  const f32 = positions instanceof Float32Array ? positions : Float32Array.from(positions);
  const bytes = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function validatePositionsArray(positions, vertexCount, label = 'positions') {
  if (!positions || typeof positions.length !== 'number') {
    throw new TypeError(`${label} must be an array or Float32Array.`);
  }
  const expected = vertexCount * 3;
  if (positions.length !== expected) {
    throw new RangeError(`${label} length (${positions.length}) does not match expected vertexCount * 3 (${expected}).`);
  }
  const out = new Float32Array(expected);
  for (let i = 0; i < expected; i++) {
    const v = positions[i];
    if (!isFiniteNum(v)) throw new RangeError(`${label}[${i}] must be finite (got ${String(v)}).`);
    out[i] = v;
  }
  return out;
}

// ---------- Bounded Frame Cache ----------

export function createDeformableCache({
  vertexCount,
  indices,
  topologyHash,
  uvs = null,
  materialIds = null,
  maxFrames = 120,
  maxBytes = 16 * 1024 * 1024,
  evictionPolicy = 'lru'
} = {}) {
  if (!Number.isInteger(vertexCount) || vertexCount <= 0) {
    throw new RangeError('vertexCount must be a positive integer.');
  }
  if (!indices || indices.length % 3 !== 0 || indices.length === 0) {
    throw new TypeError('indices must be a non-empty flat array of triangle triples.');
  }
  if (!Number.isInteger(maxFrames) || maxFrames < 1) {
    throw new RangeError('maxFrames must be an integer >= 1.');
  }
  if (!Number.isInteger(maxBytes) || maxBytes < vertexCount * 3 * 4) {
    throw new RangeError('maxBytes must hold at least one full vertex frame.');
  }
  if (evictionPolicy !== 'lru' && evictionPolicy !== 'fifo') {
    throw new RangeError(`evictionPolicy must be "lru" or "fifo", got "${String(evictionPolicy)}".`);
  }

  const idxCopy = Uint32Array.from(indices);
  const computedHash = computeTopologyHash(vertexCount, idxCopy);
  if (topologyHash !== undefined && topologyHash !== computedHash) {
    throw new RangeError(`topologyHash mismatch: expected "${computedHash}", got "${String(topologyHash)}".`);
  }

  let uvCopy = null;
  if (uvs !== null && uvs !== undefined) {
    if (uvs.length !== vertexCount * 2) {
      throw new RangeError(`uvs length (${uvs.length}) must equal vertexCount * 2 (${vertexCount * 2}).`);
    }
    uvCopy = Float32Array.from(uvs);
    for (let i = 0; i < uvCopy.length; i++) {
      if (!isFiniteNum(uvCopy[i])) throw new RangeError(`uvs[${i}] must be finite.`);
    }
  }

  let matCopy = null;
  const triCount = idxCopy.length / 3;
  if (materialIds !== null && materialIds !== undefined) {
    if (materialIds.length !== triCount) {
      throw new RangeError(`materialIds length (${materialIds.length}) must equal triangleCount (${triCount}).`);
    }
    matCopy = Uint32Array.from(materialIds);
  }

  return {
    vertexCount,
    triangleCount: triCount,
    indices: idxCopy,
    uvs: uvCopy,
    materialIds: matCopy,
    topologyHash: computedHash,
    maxFrames,
    maxBytes,
    evictionPolicy,
    frames: [], // sorted by time ascending: { time, positions, byteSize, checksum, lastAccess }
    bytesUsed: 0,
    accessTick: 0,
    stats: {
      hits: 0,
      misses: 0,
      evictions: 0,
      inserts: 0
    }
  };
}

function evictOne(cache) {
  if (cache.frames.length === 0) return;
  let victimIndex = 0;
  if (cache.evictionPolicy === 'lru') {
    let oldestTick = cache.frames[0].lastAccess;
    for (let i = 1; i < cache.frames.length; i++) {
      if (cache.frames[i].lastAccess < oldestTick) {
        oldestTick = cache.frames[i].lastAccess;
        victimIndex = i;
      }
    }
  }
  const [removed] = cache.frames.splice(victimIndex, 1);
  cache.bytesUsed -= removed.byteSize;
  cache.stats.evictions += 1;
}

export function pushCacheFrame(cache, time, positions, frameTopologyHash) {
  if (!cache || !Array.isArray(cache.frames)) throw new TypeError('Invalid deformable cache.');
  if (!isFiniteNum(time) || time < 0) throw new RangeError('Frame time must be a finite non-negative number.');
  if (frameTopologyHash !== undefined && frameTopologyHash !== cache.topologyHash) {
    throw new RangeError(`Frame topologyHash mismatch: expected "${cache.topologyHash}", got "${String(frameTopologyHash)}".`);
  }

  const pos = validatePositionsArray(positions, cache.vertexCount, 'positions');
  const byteSize = pos.byteLength;
  const checksum = computePositionsChecksum(pos);

  // Replace existing frame at identical timestamp (within epsilon) without growing count.
  const eps = 1e-6;
  const existingIdx = cache.frames.findIndex((f) => Math.abs(f.time - time) <= eps);
  if (existingIdx !== -1) {
    const old = cache.frames[existingIdx];
    cache.bytesUsed -= old.byteSize;
    cache.frames[existingIdx] = { time, positions: pos, byteSize, checksum, lastAccess: ++cache.accessTick };
    cache.bytesUsed += byteSize;
    cache.stats.inserts += 1;
    return cache.frames[existingIdx];
  }

  while (cache.frames.length >= cache.maxFrames || cache.bytesUsed + byteSize > cache.maxBytes) {
    if (cache.frames.length === 0) break;
    evictOne(cache);
  }

  const entry = { time, positions: pos, byteSize, checksum, lastAccess: ++cache.accessTick };
  // Insert keeping frames sorted ascending by time.
  let lo = 0, hi = cache.frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cache.frames[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  cache.frames.splice(lo, 0, entry);
  cache.bytesUsed += byteSize;
  cache.stats.inserts += 1;
  return entry;
}

export function sampleCacheFrame(cache, time, { interpolation = 'linear', verifyChecksum = true } = {}) {
  if (!cache || !Array.isArray(cache.frames)) throw new TypeError('Invalid deformable cache.');
  if (!isFiniteNum(time)) throw new RangeError('Sample time must be a finite number.');
  if (cache.frames.length === 0) {
    cache.stats.misses += 1;
    throw new RangeError('Cannot sample from an empty deformable cache.');
  }

  const frames = cache.frames;
  const tick = ++cache.accessTick;
  const checkFrame = (f) => {
    if (verifyChecksum) {
      const actual = computePositionsChecksum(f.positions);
      if (actual !== f.checksum) {
        throw new Error(`Cache frame corruption detected at t=${f.time}: expected checksum ${f.checksum}, got ${actual}.`);
      }
    }
    f.lastAccess = tick;
  };

  if (time <= frames[0].time) {
    checkFrame(frames[0]);
    cache.stats.hits += 1;
    return {
      time: frames[0].time,
      positions: Float32Array.from(frames[0].positions),
      exact: Math.abs(time - frames[0].time) <= 1e-6,
      interpolated: false,
      topologyHash: cache.topologyHash
    };
  }
  const last = frames[frames.length - 1];
  if (time >= last.time) {
    checkFrame(last);
    cache.stats.hits += 1;
    return {
      time: last.time,
      positions: Float32Array.from(last.positions),
      exact: Math.abs(time - last.time) <= 1e-6,
      interpolated: false,
      topologyHash: cache.topologyHash
    };
  }

  // Binary search for bracketing frames [frames[lo - 1], frames[lo]]
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].time < time) lo = mid + 1;
    else hi = mid;
  }

  const hiFrame = frames[lo];
  const loFrame = frames[lo - 1];
  const eps = 1e-6;
  if (Math.abs(hiFrame.time - time) <= eps) {
    checkFrame(hiFrame);
    cache.stats.hits += 1;
    return {
      time: hiFrame.time,
      positions: Float32Array.from(hiFrame.positions),
      exact: true,
      interpolated: false,
      topologyHash: cache.topologyHash
    };
  }
  if (Math.abs(loFrame.time - time) <= eps) {
    checkFrame(loFrame);
    cache.stats.hits += 1;
    return {
      time: loFrame.time,
      positions: Float32Array.from(loFrame.positions),
      exact: true,
      interpolated: false,
      topologyHash: cache.topologyHash
    };
  }

  if (interpolation === 'step') {
    const chosen = (time - loFrame.time) <= (hiFrame.time - time) ? loFrame : hiFrame;
    checkFrame(chosen);
    cache.stats.hits += 1;
    return {
      time: chosen.time,
      positions: Float32Array.from(chosen.positions),
      exact: false,
      interpolated: false,
      topologyHash: cache.topologyHash
    };
  }

  // Linear interpolation between loFrame and hiFrame
  checkFrame(loFrame);
  checkFrame(hiFrame);
  const span = hiFrame.time - loFrame.time;
  const t = span > 1e-12 ? (time - loFrame.time) / span : 0;
  const out = new Float32Array(cache.vertexCount * 3);
  const a = loFrame.positions, b = hiFrame.positions;
  for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  cache.stats.hits += 1;
  return {
    time,
    positions: out,
    exact: false,
    interpolated: true,
    topologyHash: cache.topologyHash
  };
}

export function clearDeformableCache(cache) {
  cache.frames.length = 0;
  cache.bytesUsed = 0;
}

export function verifyCacheIntegrity(cache) {
  const issues = [];
  if (!cache || !Array.isArray(cache.frames)) {
    return failResult([makePhysicsIssue('CACHE_INVALID', 'error', 'Invalid cache object.')]);
  }
  const recomputedHash = computeTopologyHash(cache.vertexCount, cache.indices);
  if (cache.topologyHash !== recomputedHash) {
    issues.push(makePhysicsIssue('CACHE_TOPOLOGY_MISMATCH', 'error', `Cache topologyHash "${cache.topologyHash}" does not match indices hash "${recomputedHash}".`));
  }
  let prevTime = -Infinity;
  let totalBytes = 0;
  for (let i = 0; i < cache.frames.length; i++) {
    const f = cache.frames[i];
    if (!isFiniteNum(f.time) || f.time < prevTime) {
      issues.push(makePhysicsIssue('CACHE_TIME_ORDER', 'error', `Frame ${i} has non-monotonic or non-finite time ${String(f.time)}.`));
    }
    prevTime = f.time;
    if (!(f.positions instanceof Float32Array) || f.positions.length !== cache.vertexCount * 3) {
      issues.push(makePhysicsIssue('CACHE_FRAME_SIZE', 'error', `Frame ${i} has invalid positions length.`));
      continue;
    }
    totalBytes += f.positions.byteLength;
    for (let k = 0; k < f.positions.length; k++) {
      if (!Number.isFinite(f.positions[k])) {
        issues.push(makePhysicsIssue('CACHE_FRAME_NAN', 'error', `Frame ${i} contains non-finite value at index ${k}.`));
        break;
      }
    }
    const actualChecksum = computePositionsChecksum(f.positions);
    if (actualChecksum !== f.checksum) {
      issues.push(makePhysicsIssue('CACHE_FRAME_CORRUPT', 'error', `Frame ${i} (t=${f.time}) checksum mismatch: expected ${f.checksum}, got ${actualChecksum}.`));
    }
  }
  if (totalBytes !== cache.bytesUsed) {
    issues.push(makePhysicsIssue('CACHE_BYTES_DRIFT', 'warning', `Tracked bytesUsed (${cache.bytesUsed}) differs from actual (${totalBytes}).`));
  }
  const hasErrors = issues.some((it) => it.severity === 'error');
  return hasErrors ? failResult(issues) : okResult({ frameCount: cache.frames.length, bytesUsed: totalBytes, topologyHash: recomputedHash }, issues);
}

// ---------- Mesh Correspondence & Barycentric LOD Proxy Transfer ----------

function closestPointBarycentric(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0, ax, ay, az];

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0, bx, by, bz];

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [1 - v, v, 0, ax + abx * v, ay + aby * v, az + abz * v];
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1, cx, cy, cz];

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [1 - w, 0, w, ax + acx * w, ay + acy * w, az + acz * w];
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return [0, 1 - w, w, bx + (cx - bx) * w, by + (cy - by) * w, bz + (cz - bz) * w];
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const u = 1 - v - w;
  return [u, v, w, ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
}

function triangleNormal(pos, a, b, c) {
  const ia = a * 3, ib = b * 3, ic = c * 3;
  const e1x = pos[ib] - pos[ia], e1y = pos[ib + 1] - pos[ia + 1], e1z = pos[ib + 2] - pos[ia + 2];
  const e2x = pos[ic] - pos[ia], e2y = pos[ic + 1] - pos[ia + 1], e2z = pos[ic + 2] - pos[ia + 2];
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz);
  if (len <= 1e-12) return [0, 1, 0];
  return [nx / len, ny / len, nz / len];
}

export function createBarycentricTransferMap(proxyMesh, highResMesh) {
  if (!proxyMesh?.positions || !proxyMesh?.indices || !highResMesh?.positions || !highResMesh?.indices) {
    throw new TypeError('proxyMesh and highResMesh must each have positions and indices.');
  }
  const pPos = proxyMesh.positions;
  const pIdx = proxyMesh.indices;
  const hPos = highResMesh.positions;
  const hCount = hPos.length / 3;
  const pCount = pPos.length / 3;
  const pTriCount = pIdx.length / 3;

  const entries = new Array(hCount);
  for (let i = 0; i < hCount; i++) {
    const px = hPos[i * 3], py = hPos[i * 3 + 1], pz = hPos[i * 3 + 2];
    if (!isFiniteNum(px) || !isFiniteNum(py) || !isFiniteNum(pz)) {
      throw new RangeError(`highResMesh vertex ${i} must be finite.`);
    }
    let bestD2 = Infinity;
    let bestTri = 0;
    let bestU = 1, bestV = 0, bestW = 0;
    let bestCx = 0, bestCy = 0, bestCz = 0;

    for (let t = 0; t < pTriCount; t++) {
      const a = pIdx[t * 3], b = pIdx[t * 3 + 1], c = pIdx[t * 3 + 2];
      const [u, v, w, cx, cy, cz] = closestPointBarycentric(
        px, py, pz,
        pPos[a * 3], pPos[a * 3 + 1], pPos[a * 3 + 2],
        pPos[b * 3], pPos[b * 3 + 1], pPos[b * 3 + 2],
        pPos[c * 3], pPos[c * 3 + 1], pPos[c * 3 + 2]
      );
      const dx = px - cx, dy = py - cy, dz = pz - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestTri = t;
        bestU = u; bestV = v; bestW = w;
        bestCx = cx; bestCy = cy; bestCz = cz;
      }
    }

    const a = pIdx[bestTri * 3], b = pIdx[bestTri * 3 + 1], c = pIdx[bestTri * 3 + 2];
    const n = triangleNormal(pPos, a, b, c);
    const ox = px - bestCx, oy = py - bestCy, oz = pz - bestCz;
    const normalOffset = ox * n[0] + oy * n[1] + oz * n[2];
    // Tangential offset in case high-res extends slightly past proxy edge
    const tx = ox - n[0] * normalOffset;
    const ty = oy - n[1] * normalOffset;
    const tz = oz - n[2] * normalOffset;

    entries[i] = {
      triIndex: bestTri,
      barycentric: [bestU, bestV, bestW],
      normalOffset,
      tangentOffset: [tx, ty, tz]
    };
  }

  return {
    proxyVertexCount: pCount,
    proxyTopologyHash: computeTopologyHash(pCount, pIdx),
    proxyIndices: Uint32Array.from(pIdx),
    highResVertexCount: hCount,
    highResTopologyHash: computeTopologyHash(hCount, highResMesh.indices),
    highResIndices: Uint32Array.from(highResMesh.indices),
    highResUvs: highResMesh.uvs ? Float32Array.from(highResMesh.uvs) : null,
    highResMaterialIds: highResMesh.materialIds ? Uint32Array.from(highResMesh.materialIds) : null,
    entries
  };
}

export function applyBarycentricTransfer(map, proxyPositions) {
  const pos = validatePositionsArray(proxyPositions, map.proxyVertexCount, 'proxyPositions');
  const out = new Float32Array(map.highResVertexCount * 3);
  const pIdx = map.proxyIndices;

  for (let i = 0; i < map.highResVertexCount; i++) {
    const e = map.entries[i];
    const a = pIdx[e.triIndex * 3];
    const b = pIdx[e.triIndex * 3 + 1];
    const c = pIdx[e.triIndex * 3 + 2];
    const [u, v, w] = e.barycentric;
    const bx = pos[a * 3] * u + pos[b * 3] * v + pos[c * 3] * w;
    const by = pos[a * 3 + 1] * u + pos[b * 3 + 1] * v + pos[c * 3 + 1] * w;
    const bz = pos[a * 3 + 2] * u + pos[b * 3 + 2] * v + pos[c * 3 + 2] * w;
    const n = triangleNormal(pos, a, b, c);
    out[i * 3] = bx + n[0] * e.normalOffset + e.tangentOffset[0];
    out[i * 3 + 1] = by + n[1] * e.normalOffset + e.tangentOffset[1];
    out[i * 3 + 2] = bz + n[2] * e.normalOffset + e.tangentOffset[2];
  }

  return {
    positions: out,
    indices: map.highResIndices,
    uvs: map.highResUvs,
    materialIds: map.highResMaterialIds,
    topologyHash: map.highResTopologyHash
  };
}

export function createMeshCorrespondence(sourceMesh, targetMesh) {
  if (!sourceMesh?.positions || !sourceMesh?.indices || !targetMesh?.positions || !targetMesh?.indices) {
    throw new TypeError('sourceMesh and targetMesh must each have positions and indices.');
  }
  const srcCount = sourceMesh.positions.length / 3;
  const tgtCount = targetMesh.positions.length / 3;
  const srcHash = computeTopologyHash(srcCount, sourceMesh.indices);
  const tgtHash = computeTopologyHash(tgtCount, targetMesh.indices);

  if (srcHash === tgtHash) {
    return {
      mode: 'identity',
      sourceTopologyHash: srcHash,
      targetTopologyHash: tgtHash,
      vertexCount: tgtCount,
      uvs: targetMesh.uvs ? Float32Array.from(targetMesh.uvs) : (sourceMesh.uvs ? Float32Array.from(sourceMesh.uvs) : null),
      materialIds: targetMesh.materialIds ? Uint32Array.from(targetMesh.materialIds) : (sourceMesh.materialIds ? Uint32Array.from(sourceMesh.materialIds) : null),
      indices: Uint32Array.from(targetMesh.indices),
      apply(sourcePositions) {
        return {
          positions: validatePositionsArray(sourcePositions, srcCount, 'sourcePositions'),
          indices: this.indices,
          uvs: this.uvs,
          materialIds: this.materialIds,
          topologyHash: this.targetTopologyHash
        };
      }
    };
  }

  const map = createBarycentricTransferMap(sourceMesh, targetMesh);
  return {
    mode: 'barycentric',
    sourceTopologyHash: srcHash,
    targetTopologyHash: tgtHash,
    vertexCount: tgtCount,
    uvs: map.highResUvs,
    materialIds: map.highResMaterialIds,
    indices: map.highResIndices,
    map,
    apply(sourcePositions) {
      return applyBarycentricTransfer(map, sourcePositions);
    }
  };
}

// ---------- Bake Contract Export & Verification ----------

export function exportClothVertexCache(cache, {
  targetId = 'cloth',
  space = 'local',
  fps = 30,
  interpolation = 'linear',
  provenance = {},
  maxError = 0
} = {}) {
  const integrity = verifyCacheIntegrity(cache);
  if (!integrity.ok) {
    const first = integrity.issues.find((it) => it.severity === 'error');
    throw new Error(`Cannot export corrupt deformable cache: ${first ? first.message : 'unknown error'}`);
  }
  if (cache.frames.length === 0) {
    throw new RangeError('Cannot export empty deformable cache.');
  }
  const startTime = cache.frames[0].time;
  const endTime = cache.frames[cache.frames.length - 1].time;

  const bakeFrames = cache.frames.map((f) => ({
    time: f.time,
    positions: Array.from(f.positions),
    checksum: f.checksum
  }));

  const bake = createBakeSampleContract({
    targetKind: 'vertex-cache',
    targetId,
    space,
    units: 'm',
    fps,
    startTime,
    endTime,
    topologyChanging: false,
    topologyHash: cache.topologyHash,
    interpolation,
    provenance: {
      solver: 'sculta-xpbd-cloth',
      version: 1,
      ...provenance
    },
    maxError,
    frames: bakeFrames
  });

  // Attach preserved mesh metadata so consumers can verify UVs, materials, and topology.
  bake.vertexCount = cache.vertexCount;
  bake.indices = Array.from(cache.indices);
  if (cache.uvs) bake.uvs = Array.from(cache.uvs);
  if (cache.materialIds) bake.materialIds = Array.from(cache.materialIds);

  return bake;
}

export function validateDeformableBake(bake) {
  const base = validateBakeContract(bake);
  const issues = [...base.issues];
  if (!base.ok) return failResult(issues);

  if (bake.targetKind !== 'vertex-cache') {
    issues.push(makePhysicsIssue('DEFORM_BAKE_KIND', 'error', `Expected targetKind "vertex-cache", got "${String(bake.targetKind)}".`));
  }
  if (bake.topologyChanging === true) {
    issues.push(makePhysicsIssue('DEFORM_BAKE_TOPO_CHANGE', 'error', 'Deformable vertex-cache bake must have topologyChanging: false.'));
  }
  if (!Array.isArray(bake.indices) || bake.indices.length === 0 || bake.indices.length % 3 !== 0) {
    issues.push(makePhysicsIssue('DEFORM_BAKE_INDICES', 'error', 'Bake indices must be a non-empty flat triangle array.'));
  }
  if (!Number.isInteger(bake.vertexCount) || bake.vertexCount <= 0) {
    issues.push(makePhysicsIssue('DEFORM_BAKE_VCOUNT', 'error', 'Bake vertexCount must be a positive integer.'));
  }
  if (Number.isInteger(bake.vertexCount) && Array.isArray(bake.indices) && bake.indices.length > 0) {
    const actualHash = computeTopologyHash(bake.vertexCount, bake.indices);
    if (bake.topologyHash !== actualHash) {
      issues.push(makePhysicsIssue('DEFORM_BAKE_HASH_MISMATCH', 'error', `Bake topologyHash "${bake.topologyHash}" does not match indices hash "${actualHash}".`));
    }
    if (bake.uvs !== undefined && bake.uvs.length !== bake.vertexCount * 2) {
      issues.push(makePhysicsIssue('DEFORM_BAKE_UV_LEN', 'error', `uvs length (${bake.uvs.length}) does not match vertexCount * 2 (${bake.vertexCount * 2}).`));
    }
    const triCount = bake.indices.length / 3;
    if (bake.materialIds !== undefined && bake.materialIds.length !== triCount) {
      issues.push(makePhysicsIssue('DEFORM_BAKE_MAT_LEN', 'error', `materialIds length (${bake.materialIds.length}) does not match triangleCount (${triCount}).`));
    }
  }
  if (!Array.isArray(bake.frames) || bake.frames.length === 0) {
    issues.push(makePhysicsIssue('DEFORM_BAKE_NO_FRAMES', 'error', 'Bake must contain at least one frame.'));
  } else {
    let prevTime = -Infinity;
    for (let i = 0; i < bake.frames.length; i++) {
      const f = bake.frames[i];
      if (!isFiniteNum(f?.time) || f.time < prevTime) {
        issues.push(makePhysicsIssue('DEFORM_BAKE_TIME', 'error', `Bake frame ${i} has non-monotonic or invalid time.`));
      }
      prevTime = f?.time ?? prevTime;
      if (!Array.isArray(f?.positions) || f.positions.length !== bake.vertexCount * 3) {
        issues.push(makePhysicsIssue('DEFORM_BAKE_FRAME_LEN', 'error', `Bake frame ${i} positions length mismatch.`));
        continue;
      }
      if (!f.positions.every(isFiniteNum)) {
        issues.push(makePhysicsIssue('DEFORM_BAKE_FRAME_NAN', 'error', `Bake frame ${i} contains NaN/Infinity.`));
        continue;
      }
      if (f.checksum !== undefined) {
        const actual = computePositionsChecksum(f.positions);
        if (actual !== f.checksum) {
          issues.push(makePhysicsIssue('DEFORM_BAKE_FRAME_CORRUPT', 'error', `Bake frame ${i} checksum mismatch: expected ${f.checksum}, got ${actual}.`));
        }
      }
    }
  }
  const hasErrors = issues.some((it) => it.severity === 'error');
  return hasErrors ? failResult(issues) : okResult(bake, issues);
}
