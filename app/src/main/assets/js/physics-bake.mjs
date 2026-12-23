// Gap 7 bake module (G7.29 rigid/ragdoll track baking, G7.30 caches).
// Pure functions. Output is Gap 6 compatible (createAnimationTrack) and wrapped by
// the shared bake contract. Never mutates inputs; never overwrites authored clips.
import { createAnimationTrack } from './animation-core.mjs';
import { createBakeSampleContract, validateBakeContract, makePhysicsIssue } from './physics-contract.mjs';

export const BAKE_LIMITS = Object.freeze({
  maxFps: 240,
  maxSamples: 20000,
  maxKeysPerTrack: 10000,
  maxMorphTargetsHardCap: 128,
  defaultMorphTargets: 32,
  maxCacheFrames: 4096,
  maxCacheVertices: 2_000_000,
  maxFlipbookFrames: 4096,
  maxAtlasSize: 8192
});

export const DEFAULT_TOLERANCES = Object.freeze({ position: 1e-3, rotation: 1e-3, scale: 1e-3 });

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

function finiteVec(v, n, label) {
  if (!Array.isArray(v) && !ArrayBuffer.isView(v)) throw new TypeError(`${label} must have ${n} numbers.`);
  if (v.length !== n) throw new TypeError(`${label} must have ${n} numbers.`);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    if (!fin(v[i])) throw new RangeError(`${label} contains NaN/Infinity.`);
    out[i] = v[i];
  }
  return out;
}

function checkFps(fps) {
  if (!fin(fps) || fps <= 0 || fps > BAKE_LIMITS.maxFps) throw new RangeError('fps must be in (0, 240].');
  return fps;
}

// ---------- quaternion / sample math ----------

function qdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; }

function qnorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (l < 1e-8) throw new RangeError('Quaternion cannot be zero.');
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function quatAngle(a, b) {
  const d = Math.min(1, Math.abs(qdot(a, b)));
  return 2 * Math.acos(d);
}

function qslerp(a, b, t) {
  let e = b;
  let d = qdot(a, e);
  if (d < 0) { e = e.map((v) => -v); d = -d; }
  if (d > 0.9995) {
    const r = a.map((v, i) => v + (e[i] - v) * t);
    return qnorm(r);
  }
  const th = Math.acos(Math.min(1, d));
  const s = Math.sin(th);
  const l = Math.sin((1 - t) * th) / s;
  const r = Math.sin(t * th) / s;
  return a.map((v, i) => v * l + e[i] * r);
}

const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Validate and normalize a raw sample stream: [{time, position?, quaternion?, scale?}]. */
export function normalizeSampleStream(samples) {
  if (!Array.isArray(samples) || samples.length === 0) throw new TypeError('Sample stream must be a non-empty array.');
  if (samples.length > BAKE_LIMITS.maxSamples) throw new RangeError('Sample stream exceeds the sample limit.');
  const out = samples.map((s, i) => {
    if (!s || typeof s !== 'object') throw new TypeError(`Sample ${i} must be an object.`);
    if (!fin(s.time)) throw new RangeError(`Sample ${i} time must be finite.`);
    return {
      time: s.time,
      position: finiteVec(s.position ?? [0, 0, 0], 3, `Sample ${i} position`),
      quaternion: qnorm(finiteVec(s.quaternion ?? [0, 0, 0, 1], 4, `Sample ${i} quaternion`)),
      scale: finiteVec(s.scale ?? [1, 1, 1], 3, `Sample ${i} scale`)
    };
  });
  out.sort((a, b) => a.time - b.time);
  for (let i = 1; i < out.length; i++) {
    if (out[i].time === out[i - 1].time) throw new RangeError('Duplicate sample timestamps.');
  }
  return out;
}

/** Flip signs so consecutive quaternions share a hemisphere (dot >= 0). Returns new array. */
export function enforceQuaternionContinuity(quats) {
  const out = [];
  for (let i = 0; i < quats.length; i++) {
    let q = quats[i].slice();
    if (i > 0 && qdot(out[i - 1], q) < 0) q = q.map((v) => -v);
    out.push(q);
  }
  return out;
}

function sampleAt(samples, t) {
  if (t <= samples[0].time) return samples[0];
  const last = samples[samples.length - 1];
  if (t >= last.time) return last;
  let lo = 0, hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].time <= t) lo = mid; else hi = mid;
  }
  const a = samples[lo], b = samples[hi];
  const u = (t - a.time) / (b.time - a.time);
  return {
    time: t,
    position: lerp3(a.position, b.position, u),
    quaternion: qslerp(a.quaternion, b.quaternion, u),
    scale: lerp3(a.scale, b.scale, u)
  };
}

/** Resample to uniform timestamps t_i = start + i/fps (computed, not accumulated). */
export function resampleUniform(samples, fps, range = {}) {
  checkFps(fps);
  const s = normalizeSampleStream(samples);
  const start = range.startTime ?? s[0].time;
  const end = range.endTime ?? s[s.length - 1].time;
  if (!fin(start) || !fin(end) || end < start) throw new RangeError('Invalid bake time range.');
  const count = Math.floor((end - start) * fps + 1e-9) + 1;
  if (count > BAKE_LIMITS.maxSamples) throw new RangeError('Bake would exceed the sample limit.');
  const frames = [];
  for (let i = 0; i < count; i++) {
    const t = start + i / fps;
    const v = sampleAt(s, t);
    frames.push({ time: t, position: v.position.slice(), quaternion: v.quaternion.slice(), scale: v.scale.slice() });
  }
  const cont = enforceQuaternionContinuity(frames.map((f) => f.quaternion));
  frames.forEach((f, i) => { f.quaternion = cont[i]; });
  return frames;
}

function interpKeys(a, b, t) {
  const u = b.time === a.time ? 0 : (t - a.time) / (b.time - a.time);
  return {
    position: lerp3(a.position, b.position, u),
    quaternion: qslerp(a.quaternion, b.quaternion, u),
    scale: lerp3(a.scale, b.scale, u)
  };
}

function frameError(f, g) {
  return {
    position: dist3(f.position, g.position),
    rotation: quatAngle(f.quaternion, g.quaternion),
    scale: dist3(f.scale, g.scale)
  };
}

/** Error-bounded key reduction (Ramer-Douglas-Peucker with slerp/lerp reconstruction). */
export function reduceKeyframes(frames, tolerances = {}) {
  const tol = { ...DEFAULT_TOLERANCES, ...tolerances };
  for (const k of ['position', 'rotation', 'scale']) {
    if (!fin(tol[k]) || tol[k] < 0) throw new RangeError(`Tolerance ${k} must be finite and >= 0.`);
  }
  const n = frames.length;
  if (n <= 2) return { keys: frames.slice(), maxError: measureError(frames, frames) };
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let worst = -1, worstScore = 1;
    for (let k = i + 1; k < j; k++) {
      const e = frameError(frames[k], interpKeys(frames[i], frames[j], frames[k].time));
      const score = Math.max(
        tol.position > 0 ? e.position / tol.position : (e.position > 0 ? Infinity : 0),
        tol.rotation > 0 ? e.rotation / tol.rotation : (e.rotation > 0 ? Infinity : 0),
        tol.scale > 0 ? e.scale / tol.scale : (e.scale > 0 ? Infinity : 0)
      );
      if (score > worstScore) { worstScore = score; worst = k; }
    }
    if (worst >= 0) { keep[worst] = 1; stack.push([i, worst], [worst, j]); }
  }
  const keys = frames.filter((_, i) => keep[i]);
  const cont = enforceQuaternionContinuity(keys.map((k) => k.quaternion));
  const fixed = keys.map((k, i) => ({ ...k, quaternion: cont[i] }));
  return { keys: fixed, maxError: measureError(frames, fixed) };
}

/** Max reconstruction error of `keys` against dense `frames`. */
export function measureError(frames, keys) {
  const m = { position: 0, rotation: 0, scale: 0 };
  let j = 0;
  for (const f of frames) {
    while (j < keys.length - 2 && keys[j + 1].time <= f.time) j++;
    const rec = keys.length === 1 ? keys[0] : interpKeys(keys[j], keys[j + 1], Math.min(Math.max(f.time, keys[j].time), keys[j + 1].time));
    const e = frameError(f, rec);
    m.position = Math.max(m.position, e.position);
    m.rotation = Math.max(m.rotation, e.rotation);
    m.scale = Math.max(m.scale, e.scale);
  }
  return m;
}

function toKeyframes(keys, t0 = 0) {
  return keys.map((k) => ({
    time: k.time - t0,
    transform: { position: k.position, quaternion: k.quaternion, scale: k.scale }
  }));
}

function bakeOne(targetId, samples, fps, tolerances, range, reduce) {
  const dense = resampleUniform(samples, fps, range);
  const { keys, maxError } = reduce === false
    ? { keys: dense, maxError: { position: 0, rotation: 0, scale: 0 } }
    : reduceKeyframes(dense, tolerances);
  if (keys.length > BAKE_LIMITS.maxKeysPerTrack) throw new RangeError('Baked track exceeds the keyframe limit.');
  const t0 = dense[0].time;
  const track = createAnimationTrack(targetId, toKeyframes(keys, t0));
  return { track, maxError, denseCount: dense.length, keyCount: keys.length, startTime: t0, endTime: dense[dense.length - 1].time };
}

function provenanceOf(opts, extra) {
  return {
    solver: String(opts.solver ?? 'unknown'),
    seed: Number.isFinite(opts.seed) ? opts.seed : 0,
    sourceHash: opts.sourceHash == null ? undefined : String(opts.sourceHash),
    bakedBy: 'sculta.physics-bake',
    ...extra
  };
}

/** G7.29: bake one rigid body sample stream into a Gap 6 object track + bake contract. */
export function bakeRigidBodyTrack(opts = {}) {
  const fps = checkFps(opts.fps ?? 30);
  const targetId = String(opts.targetId ?? '');
  const r = bakeOne(targetId, opts.samples, fps, opts.tolerances, opts, opts.reduce);
  const maxError = Math.max(r.maxError.position, 0);
  const contract = createBakeSampleContract({
    targetKind: 'object', targetId, space: opts.space ?? 'local', units: 'm', fps,
    startTime: 0, endTime: r.endTime - r.startTime, interpolation: 'linear',
    provenance: provenanceOf(opts, { kind: 'rigid', denseSamples: r.denseCount, keyframes: r.keyCount, maxPositionError: r.maxError.position, maxRotationErrorRad: r.maxError.rotation, maxScaleError: r.maxError.scale }),
    maxError,
    tracks: [r.track]
  });
  return { track: r.track, contract, metrics: { ...r.maxError, denseCount: r.denseCount, keyCount: r.keyCount } };
}

/**
 * G7.29: bake ragdoll bones into a NEW editable clip. Existing clips are never
 * modified; a colliding id is rejected rather than overwritten.
 * opts.bones = { boneId: samples[] }
 */
export function bakeRagdollClip(opts = {}) {
  const fps = checkFps(opts.fps ?? 30);
  const bones = opts.bones;
  if (!bones || typeof bones !== 'object' || Array.isArray(bones)) throw new TypeError('bones must be an object map of boneId -> samples.');
  const ids = Object.keys(bones).sort();
  if (!ids.length) throw new TypeError('At least one bone is required.');
  const existing = Array.isArray(opts.existingClips) ? opts.existingClips : [];
  const clipId = String(opts.clipId ?? `bake-${String(opts.skeletonId ?? 'skeleton')}`);
  if (existing.some((c) => c && c.id === clipId)) throw new RangeError(`Clip "${clipId}" already exists; bakes never overwrite authored clips.`);
  // Shared time range so all bones stay in sync.
  let start = Infinity, end = -Infinity;
  for (const id of ids) {
    const s = normalizeSampleStream(bones[id]);
    start = Math.min(start, s[0].time); end = Math.max(end, s[s.length - 1].time);
  }
  const range = { startTime: opts.startTime ?? start, endTime: opts.endTime ?? end };
  const tracks = [];
  const worst = { position: 0, rotation: 0, scale: 0 };
  let keyCount = 0, denseCount = 0;
  for (const id of ids) {
    const r = bakeOne(id, bones[id], fps, opts.tolerances, range, opts.reduce);
    tracks.push(r.track); keyCount += r.keyCount; denseCount += r.denseCount;
    for (const k of Object.keys(worst)) worst[k] = Math.max(worst[k], r.maxError[k]);
  }
  const duration = range.endTime - range.startTime;
  const contract = createBakeSampleContract({
    targetKind: 'skeleton', targetId: String(opts.skeletonId ?? 'skeleton'), space: opts.space ?? 'local', units: 'm', fps,
    startTime: 0, endTime: duration, interpolation: 'linear', topologyChanging: false,
    provenance: provenanceOf(opts, { kind: 'ragdoll', bones: ids.length, denseSamples: denseCount, keyframes: keyCount, maxPositionError: worst.position, maxRotationErrorRad: worst.rotation, maxScaleError: worst.scale }),
    maxError: worst.position,
    tracks
  });
  const clip = {
    id: clipId,
    name: String(opts.name ?? `Baked ${clipId}`),
    duration,
    fps,
    tracks,
    provenance: contract.provenance
  };
  return { clip, clips: [...existing, clip], contract, metrics: { ...worst, denseCount, keyCount } };
}

// ---------- G7.30 caches ----------

function fnv1a(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h;
}
const hex8 = (n) => n.toString(16).padStart(8, '0');

/** Stable topology hash over vertex count + triangle indices (+ optional UVs). 64-bit-ish hex. */
export function computeTopologyHash(vertexCount, indices, uvs) {
  if (!Number.isInteger(vertexCount) || vertexCount < 0) throw new RangeError('vertexCount must be a non-negative integer.');
  if (!indices || typeof indices.length !== 'number') throw new TypeError('indices required.');
  if (indices.length % 3 !== 0) throw new RangeError('indices length must be a multiple of 3.');
  let s = `v${vertexCount}|`;
  for (let i = 0; i < indices.length; i++) {
    const x = indices[i];
    if (!Number.isInteger(x) || x < 0 || x >= vertexCount) throw new RangeError(`Index ${i} is out of range.`);
    s += x + ',';
  }
  if (uvs) {
    s += '|uv';
    for (let i = 0; i < uvs.length; i++) {
      if (!fin(uvs[i])) throw new RangeError('UVs contain NaN/Infinity.');
      s += Math.fround(uvs[i]) + ',';
    }
  }
  return hex8(fnv1a(s, 0x811c9dc5)) + hex8(fnv1a(s, 0x01000193 ^ 0x9e3779b9));
}

export function frameChecksum(arr) {
  let a = 0x811c9dc5, b = 0x12345678;
  for (let i = 0; i < arr.length; i++) {
    const bits = Math.round(arr[i] * 1e6);
    a = Math.imul(a ^ (bits & 0xffff), 16777619) >>> 0;
    a = Math.imul(a ^ ((bits >> 16) & 0xffff), 16777619) >>> 0;
    b = (Math.imul(b, 31) + bits) >>> 0;
  }
  return hex8(a) + hex8(b);
}

function checkPositions(arr, expectLen, label) {
  if (!arr || typeof arr.length !== 'number') throw new TypeError(`${label} positions required.`);
  if (arr.length !== expectLen) throw new RangeError(`${label} has ${arr.length} floats, expected ${expectLen}.`);
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    if (!fin(arr[i])) throw new RangeError(`${label} contains NaN/Infinity.`);
    out[i] = arr[i];
  }
  return out;
}

function checkCacheBudget(vertexCount, frameCount) {
  if (!Number.isInteger(vertexCount) || vertexCount <= 0) throw new RangeError('vertexCount must be a positive integer.');
  if (frameCount < 1 || frameCount > BAKE_LIMITS.maxCacheFrames) throw new RangeError('Frame count out of range.');
  if (vertexCount * frameCount > BAKE_LIMITS.maxCacheVertices * 4) throw new RangeError('Cache exceeds the vertex-sample budget.');
  if (vertexCount > BAKE_LIMITS.maxCacheVertices) throw new RangeError('Too many vertices.');
}

/** Topology-preserving per-vertex position cache (cloth, soft body, deformable). */
export function createVertexCacheBake(opts = {}) {
  const fps = checkFps(opts.fps ?? 30);
  const { vertexCount, indices } = opts;
  const frames = opts.frames;
  if (!Array.isArray(frames) || !frames.length) throw new TypeError('frames required.');
  checkCacheBudget(vertexCount, frames.length);
  const hash = computeTopologyHash(vertexCount, indices, opts.uvs);
  const out = frames.map((f, i) => {
    const positions = checkPositions(f, vertexCount * 3, `Frame ${i}`);
    return { time: i / fps, positions, checksum: frameChecksum(positions) };
  });
  return createBakeSampleContract({
    targetKind: 'vertex-cache', targetId: String(opts.targetId ?? ''), space: opts.space ?? 'local', fps,
    startTime: 0, endTime: (frames.length - 1) / fps, topologyChanging: false, topologyHash: hash,
    interpolation: 'linear',
    provenance: provenanceOf(opts, { kind: opts.simKind ?? 'deformable', vertexCount, triangleCount: indices.length / 3, representation: 'vertex-cache' }),
    maxError: 0, frames: out
  });
}

function solveSym(A, b, n) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[n] / row[i]));
}

/**
 * Morph-target representation: capped target count, topology preserving.
 * Targets are greedy farthest-frame deltas from the base (frame 0); per-frame
 * weights come from a ridge least-squares fit. Reports reconstruction maxError.
 */
export function createMorphTargetBake(opts = {}) {
  const fps = checkFps(opts.fps ?? 30);
  const { vertexCount, indices, frames } = opts;
  if (!Array.isArray(frames) || frames.length < 1) throw new TypeError('frames required.');
  checkCacheBudget(vertexCount, frames.length);
  const cap = Math.min(opts.maxTargets ?? BAKE_LIMITS.defaultMorphTargets, BAKE_LIMITS.maxMorphTargetsHardCap);
  if (!Number.isInteger(cap) || cap < 1) throw new RangeError('maxTargets must be a positive integer.');
  const hash = computeTopologyHash(vertexCount, indices, opts.uvs);
  const len = vertexCount * 3;
  const P = frames.map((f, i) => checkPositions(f, len, `Frame ${i}`));
  const base = P[0];
  const D = P.map((p) => p.map((v, i) => v - base[i]));
  const chosen = [];
  const resid = D.map((d) => d.slice());
  const norm2 = (v) => v.reduce((s, x) => s + x * x, 0);
  const tolSq = (opts.tolerance ?? 1e-4) ** 2 * vertexCount;
  while (chosen.length < cap) {
    let best = -1, bestN = tolSq;
    for (let f = 1; f < D.length; f++) { const n = norm2(resid[f]); if (n > bestN) { bestN = n; best = f; } }
    if (best < 0) break;
    chosen.push(best);
    // Re-fit residuals with current targets (ridge LS).
    const T = chosen.map((c) => D[c]);
    const G = T.map((a) => T.map((b) => a.reduce((s, x, i) => s + x * b[i], 0) + (a === b ? 1e-9 : 0)));
    for (let f = 0; f < D.length; f++) {
      const rhs = T.map((a) => a.reduce((s, x, i) => s + x * D[f][i], 0));
      const w = solveSym(G, rhs, T.length);
      resid[f] = D[f].map((x, i) => x - T.reduce((s, t, k) => s + w[k] * t[i], 0));
    }
  }
  const T = chosen.map((c) => D[c]);
  const G = T.map((a) => T.map((b) => a.reduce((s, x, i) => s + x * b[i], 0) + (a === b ? 1e-9 : 0)));
  const weights = D.map((d) => {
    if (!T.length) return [];
    const rhs = T.map((a) => a.reduce((s, x, i) => s + x * d[i], 0));
    return solveSym(G, rhs, T.length);
  });
  let maxError = 0;
  D.forEach((d, f) => {
    for (let v = 0; v < vertexCount; v++) {
      let e2 = 0;
      for (let a = 0; a < 3; a++) {
        const i = v * 3 + a;
        const rec = T.reduce((s, t, k) => s + weights[f][k] * t[i], 0);
        e2 += (d[i] - rec) ** 2;
      }
      maxError = Math.max(maxError, Math.sqrt(e2));
    }
  });
  const out = weights.map((w, i) => ({ time: i / fps, weights: w.map((x) => (Math.abs(x) < 1e-12 ? 0 : x)) }));
  const bake = createBakeSampleContract({
    targetKind: 'vertex-cache', targetId: String(opts.targetId ?? ''), space: opts.space ?? 'local', fps,
    startTime: 0, endTime: (frames.length - 1) / fps, topologyChanging: false, topologyHash: hash,
    interpolation: 'linear',
    provenance: provenanceOf(opts, { kind: opts.simKind ?? 'deformable', representation: 'morph-targets', vertexCount, targetCount: chosen.length, maxTargets: cap, sourceFrames: frames.length }),
    maxError, frames: out
  });
  return { bake, basePositions: base, targets: T.map((t) => t.slice()), targetFrames: chosen, maxError };
}

/** Changing-topology simulation (fracture, liquid surface, volume mesh). Always topologyChanging. */
export function createMeshSequenceBake(opts = {}) {
  const fps = checkFps(opts.fps ?? 30);
  const frames = opts.frames;
  if (!Array.isArray(frames) || !frames.length) throw new TypeError('frames required.');
  if (frames.length > BAKE_LIMITS.maxCacheFrames) throw new RangeError('Frame count out of range.');
  let total = 0;
  const out = frames.map((f, i) => {
    if (!f || typeof f !== 'object') throw new TypeError(`Frame ${i} must be an object.`);
    const vc = f.vertexCount ?? (f.positions ? f.positions.length / 3 : 0);
    const positions = checkPositions(f.positions, vc * 3, `Frame ${i}`);
    total += vc;
    if (total > BAKE_LIMITS.maxCacheVertices * 4) throw new RangeError('Mesh sequence exceeds the vertex budget.');
    const idx = Array.from(f.indices ?? []);
    return {
      time: i / fps, positions, indices: idx, vertexCount: vc,
      topologyHash: computeTopologyHash(vc, idx), checksum: frameChecksum(positions)
    };
  });
  const combined = hex8(fnv1a(out.map((f) => f.topologyHash).join('|'), 0x811c9dc5));
  const kind = opts.targetKind ?? 'mesh-sequence';
  return createBakeSampleContract({
    targetKind: kind, targetId: String(opts.targetId ?? ''), space: opts.space ?? 'local', fps,
    startTime: 0, endTime: (frames.length - 1) / fps, topologyChanging: true, topologyHash: combined,
    interpolation: 'step',
    provenance: provenanceOf(opts, { kind: opts.simKind ?? 'fracture', representation: 'mesh-sequence', frames: frames.length }),
    maxError: 0, frames: out
  });
}

/** Flipbook sprite-sheet descriptor (smoke, fire, liquid impostor). Baked approximation, not live volume. */
export function createFlipbookBake(opts = {}) {
  const fps = checkFps(opts.fps ?? 24);
  const { columns, rows, frameWidth, frameHeight } = opts;
  for (const [k, v] of Object.entries({ columns, rows, frameWidth, frameHeight })) {
    if (!Number.isInteger(v) || v < 1) throw new RangeError(`${k} must be a positive integer.`);
  }
  const frameCount = opts.frameCount ?? columns * rows;
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > columns * rows || frameCount > BAKE_LIMITS.maxFlipbookFrames) {
    throw new RangeError('frameCount must fit within columns*rows.');
  }
  const width = columns * frameWidth, height = rows * frameHeight;
  if (width > BAKE_LIMITS.maxAtlasSize || height > BAKE_LIMITS.maxAtlasSize) throw new RangeError('Atlas exceeds the maximum size.');
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const c = i % columns, r = Math.floor(i / columns);
    frames.push({ time: i / fps, index: i, column: c, row: r, uv: [c / columns, 1 - (r + 1) / rows, (c + 1) / columns, 1 - r / rows] });
  }
  return createBakeSampleContract({
    targetKind: 'flipbook', targetId: String(opts.targetId ?? ''), fps,
    startTime: 0, endTime: (frameCount - 1) / fps, topologyChanging: Boolean(opts.topologyChanging),
    interpolation: 'step',
    provenance: provenanceOf(opts, { kind: opts.simKind ?? 'volume', representation: 'flipbook', approximation: 'baked-2d-sprites', notLiveVolumetric: true }),
    maxError: 0,
    frames,
    flipbook: { columns, rows, frameWidth, frameHeight, frameCount, atlasWidth: width, atlasHeight: height, loop: opts.loop !== false }
  });
}

/** Contract-level guard: topology-changing sims must not be labeled skeleton animation. */
export function checkTopologyLabel(opts) {
  const res = validateBakeContract({
    schema: 'sculta.physics-bake', version: 1, space: 'local', fps: 30, startTime: 0, endTime: 0, maxError: 0,
    ...opts
  });
  return res.issues.filter((i) => i.code === 'BAKE_TOPOLOGY_SKELETON_MISMATCH');
}

/** Detect corruption in a baked cache. Returns an issue list (empty array = healthy). */
export function verifyBakeCache(bake, expected = {}) {
  const issues = [];
  const bad = (code, msg) => issues.push(makePhysicsIssue(code, 'error', msg));
  const v = validateBakeContract(bake);
  if (!v.ok) return v.issues;
  const frames = bake.frames;
  if (!Array.isArray(frames) || !frames.length) { bad('CACHE_NO_FRAMES', 'Cache has no frames.'); return issues; }
  const rep = bake.provenance?.representation;
  if (rep === 'morph-targets') {
    const k = bake.provenance.targetCount;
    frames.forEach((f, i) => {
      if (!Array.isArray(f.weights) || f.weights.length !== k || !f.weights.every(fin)) bad('CACHE_MORPH_WEIGHTS', `Frame ${i} has invalid morph weights.`);
    });
  } else if (bake.targetKind === 'vertex-cache') {
    const n = bake.provenance?.vertexCount * 3;
    frames.forEach((f, i) => {
      if (!Array.isArray(f.positions) || f.positions.length !== n) return bad('CACHE_FRAME_LENGTH', `Frame ${i} has wrong vertex count.`);
      if (!f.positions.every(fin)) return bad('CACHE_NONFINITE', `Frame ${i} contains NaN/Infinity.`);
      if (f.checksum !== frameChecksum(f.positions)) bad('CACHE_CHECKSUM', `Frame ${i} checksum mismatch.`);
    });
  } else if (bake.targetKind === 'mesh-sequence') {
    frames.forEach((f, i) => {
      if (!Array.isArray(f.positions) || f.positions.length !== f.vertexCount * 3 || !f.positions.every(fin)) return bad('CACHE_FRAME_LENGTH', `Frame ${i} is malformed.`);
      if (f.checksum !== frameChecksum(f.positions)) bad('CACHE_CHECKSUM', `Frame ${i} checksum mismatch.`);
      try { if (computeTopologyHash(f.vertexCount, f.indices) !== f.topologyHash) bad('CACHE_TOPOLOGY_HASH', `Frame ${i} topology hash mismatch.`); }
      catch (e) { bad('CACHE_INDICES', `Frame ${i}: ${e.message}`); }
    });
  } else if (bake.targetKind === 'flipbook') {
    const fb = bake.flipbook;
    if (!fb || frames.length !== fb.frameCount) bad('CACHE_FLIPBOOK', 'Flipbook frame count does not match descriptor.');
  }
  for (let i = 1; i < frames.length; i++) {
    if (!(frames[i].time > frames[i - 1].time)) { bad('CACHE_TIME_ORDER', 'Frame times must be strictly increasing.'); break; }
  }
  if (expected.indices && bake.targetKind === 'vertex-cache') {
    try {
      if (computeTopologyHash(bake.provenance.vertexCount, expected.indices, expected.uvs) !== bake.topologyHash) bad('CACHE_TOPOLOGY_MISMATCH', 'Cache topology does not match the target mesh.');
    } catch (e) { bad('CACHE_TOPOLOGY_MISMATCH', e.message); }
  }
  return issues;
}
