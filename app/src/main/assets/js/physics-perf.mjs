// Gap 7 (G7.32): Android CPU/GPU quality profiles, spatial-hash broadphase,
// sleeping controller, typed-array buffer pool, adaptive substep tuner,
// budget monitor (p50/p95/droppedSteps/warnings), and cooperative cancellation.
//
// Targets Tecno Spark 10 Pro (Android 13, MediaTek Helio G88, Mali-G52 MC2, 8 GB RAM).
// Standalone module: imports only from ./physics-contract.mjs.

import {
  PHYSICS_CONVENTIONS,
  QUALITY_PROFILES,
  advanceFixedSteps,
  failResult,
  makePhysicsIssue,
  okResult
} from './physics-contract.mjs';

export const TARGET_DEVICE = Object.freeze({
  model: 'Tecno Spark 10 Pro',
  os: 'Android 13',
  soc: 'MediaTek Helio G88',
  gpu: 'Mali-G52 MC2',
  ramGb: 8
});

export const PROFILE_BUDGETS = Object.freeze({
  low: Object.freeze({
    name: 'low',
    label: 'Low (Mobile Safe)',
    maxBodies: 64,
    maxConstraints: 32,
    maxSoftVertices: 512,
    maxClothVertices: 600,
    maxLiquidParticles: 1500,
    maxVolumeVoxels: 32768, // 32^3
    maxFragments: 48,
    maxSubsteps: 2,
    solverIterations: 4,
    targetFrameMs: 33.33,
    targetStepMs: 8.0,
    targetMemoryMb: 256,
    workerThreads: 1,
    allowLiveVolumetrics: false,
    allowExportDowngrade: false
  }),
  balanced: Object.freeze({
    name: 'balanced',
    label: 'Balanced (Tecno Spark 10 Pro)',
    maxBodies: 128,
    maxConstraints: 64,
    maxSoftVertices: 1536,
    maxClothVertices: 1600,
    maxLiquidParticles: 4000,
    maxVolumeVoxels: 65536, // 40^3 ~ 64k
    maxFragments: 96,
    maxSubsteps: 4,
    solverIterations: 8,
    targetFrameMs: 33.33,
    targetStepMs: 12.0,
    targetMemoryMb: 512,
    workerThreads: 2,
    allowLiveVolumetrics: true,
    allowExportDowngrade: false
  }),
  high: Object.freeze({
    name: 'high',
    label: 'High (Flagship / Desktop Preview)',
    maxBodies: 256,
    maxConstraints: 128,
    maxSoftVertices: 4096,
    maxClothVertices: 4096,
    maxLiquidParticles: 12000,
    maxVolumeVoxels: 262144, // 64^3
    maxFragments: 256,
    maxSubsteps: 6,
    solverIterations: 12,
    targetFrameMs: 16.67,
    targetStepMs: 10.0,
    targetMemoryMb: 1024,
    workerThreads: 4,
    allowLiveVolumetrics: true,
    allowExportDowngrade: false
  }),
  'offline-bake': Object.freeze({
    name: 'offline-bake',
    label: 'Offline Bake (Full Quality)',
    maxBodies: 1024,
    maxConstraints: 512,
    maxSoftVertices: 16384,
    maxClothVertices: 16384,
    maxLiquidParticles: 100000,
    maxVolumeVoxels: 2097152, // 128^3
    maxFragments: 1024,
    maxSubsteps: 8,
    solverIterations: 20,
    targetFrameMs: 250.0,
    targetStepMs: 200.0,
    targetMemoryMb: 2048,
    workerThreads: 4,
    allowLiveVolumetrics: true,
    allowExportDowngrade: false
  }),
  custom: Object.freeze({
    name: 'custom',
    label: 'Custom',
    maxBodies: 128,
    maxConstraints: 64,
    maxSoftVertices: 1536,
    maxClothVertices: 1600,
    maxLiquidParticles: 4000,
    maxVolumeVoxels: 65536,
    maxFragments: 96,
    maxSubsteps: 4,
    solverIterations: 8,
    targetFrameMs: 33.33,
    targetStepMs: 12.0,
    targetMemoryMb: 512,
    workerThreads: 2,
    allowLiveVolumetrics: true,
    allowExportDowngrade: false
  })
});

const PROFILE_SET = new Set(QUALITY_PROFILES);
const NUMERIC_BUDGET_KEYS = [
  'maxBodies', 'maxConstraints', 'maxSoftVertices', 'maxClothVertices',
  'maxLiquidParticles', 'maxVolumeVoxels', 'maxFragments', 'maxSubsteps',
  'solverIterations', 'targetFrameMs', 'targetStepMs', 'targetMemoryMb', 'workerThreads'
];

function isFinitePositive(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

/**
 * Resolve a quality profile name plus optional custom overrides.
 * Never allows silently enabling export downgrade.
 */
export function resolveProfile(profileName = 'balanced', overrides = {}) {
  if (!PROFILE_SET.has(profileName)) {
    return failResult([
      makePhysicsIssue('PERF_PROFILE_INVALID', 'error', `Unknown quality profile "${String(profileName)}".`)
    ]);
  }
  const base = PROFILE_BUDGETS[profileName];
  const merged = { ...base };
  const issues = [];

  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
    for (const key of NUMERIC_BUDGET_KEYS) {
      if (overrides[key] === undefined) continue;
      const val = overrides[key];
      if (!isFinitePositive(val)) {
        issues.push(makePhysicsIssue('PERF_BUDGET_INVALID', 'error', `${key} must be a positive finite number.`, { field: key }));
      } else {
        merged[key] = Number(val);
      }
    }
    if (overrides.allowLiveVolumetrics !== undefined) {
      merged.allowLiveVolumetrics = Boolean(overrides.allowLiveVolumetrics);
    }
    if (overrides.allowExportDowngrade === true) {
      issues.push(makePhysicsIssue(
        'PERF_EXPORT_DOWNGRADE_FORBIDDEN',
        'error',
        'Profiles must never silently reduce export quality (allowExportDowngrade cannot be true).'
      ));
    }
  }

  merged.allowExportDowngrade = false;

  if (issues.some((i) => i.severity === 'error')) {
    return failResult(issues);
  }

  // Warn when custom/overridden settings exceed Tecno Spark 10 Pro balanced guidelines
  if (profileName === 'custom' || (overrides && Object.keys(overrides).length > 0)) {
    const bal = PROFILE_BUDGETS.balanced;
    if (merged.maxLiquidParticles > bal.maxLiquidParticles || merged.maxVolumeVoxels > bal.maxVolumeVoxels) {
      issues.push(makePhysicsIssue(
        'PERF_MOBILE_BUDGET_HIGH',
        'warning',
        `Custom settings exceed ${TARGET_DEVICE.model} real-time preview budget; consider offline bake for export.`
      ));
    }
  }

  return okResult(Object.freeze(merged), issues);
}

/**
 * Count simulation entities inside a physicsScene document.
 */
export function measureSceneComplexity(scene) {
  if (!scene || typeof scene !== 'object') {
    return {
      bodies: 0, constraints: 0, softVertices: 0, clothVertices: 0,
      liquidParticles: 0, volumeVoxels: 0, fragments: 0, vehicles: 0, ragdolls: 0
    };
  }
  const sum = (arr, fn) => Array.isArray(arr) ? arr.reduce((acc, it) => acc + fn(it), 0) : 0;
  return {
    bodies: (scene.bodies?.length ?? 0) + sum(scene.ragdolls, (r) => r?.boneCount ?? 15) + sum(scene.vehicles, (v) => 1 + (v?.wheels?.length ?? 4)),
    constraints: (scene.constraints?.length ?? 0) + sum(scene.ragdolls, (r) => Math.max(0, (r?.boneCount ?? 15) - 1)),
    softVertices: sum(scene.softBodies, (s) => Number(s?.vertexCount ?? 0) || 0),
    clothVertices: sum(scene.cloths, (c) => Number(c?.vertexCount ?? 0) || 0),
    liquidParticles: sum(scene.liquids, (l) => Number(l?.maxParticles ?? l?.particleCount ?? 0) || 0),
    volumeVoxels: sum(scene.volumes, (v) => {
      if (Number(v?.voxelCount) > 0) return Number(v.voxelCount);
      if (Array.isArray(v?.resolution) && v.resolution.length === 3) {
        return Number(v.resolution[0]) * Number(v.resolution[1]) * Number(v.resolution[2]);
      }
      return 0;
    }),
    fragments: sum(scene.fractures, (f) => Number(f?.fragmentCount ?? f?.maxFragments ?? 0) || 0),
    vehicles: scene.vehicles?.length ?? 0,
    ragdolls: scene.ragdolls?.length ?? 0
  };
}

/**
 * Validate a physicsScene against a quality profile budget.
 */
export function checkSceneBudget(scene, profileOrName = 'balanced') {
  const profRes = typeof profileOrName === 'string'
    ? resolveProfile(profileOrName)
    : okResult(profileOrName);
  if (!profRes.ok) return profRes;
  const profile = profRes.value;
  const counts = measureSceneComplexity(scene);
  const warnings = [];
  const checks = [
    ['bodies', 'maxBodies', 'body count'],
    ['constraints', 'maxConstraints', 'constraint count'],
    ['softVertices', 'maxSoftVertices', 'soft-body vertices'],
    ['clothVertices', 'maxClothVertices', 'cloth vertices'],
    ['liquidParticles', 'maxLiquidParticles', 'liquid particles'],
    ['volumeVoxels', 'maxVolumeVoxels', 'volume voxels'],
    ['fragments', 'maxFragments', 'fracture fragments']
  ];
  for (const [countKey, limitKey, label] of checks) {
    const val = counts[countKey];
    const limit = profile[limitKey];
    if (val > limit) {
      warnings.push(makePhysicsIssue(
        'PERF_SCENE_OVER_BUDGET',
        'warning',
        `${label} (${val}) exceeds "${profile.name}" budget (${limit}).`,
        { field: countKey }
      ));
    }
  }
  return okResult({
    profile: profile.name,
    withinBudget: warnings.length === 0,
    counts,
    limits: {
      maxBodies: profile.maxBodies,
      maxConstraints: profile.maxConstraints,
      maxSoftVertices: profile.maxSoftVertices,
      maxClothVertices: profile.maxClothVertices,
      maxLiquidParticles: profile.maxLiquidParticles,
      maxVolumeVoxels: profile.maxVolumeVoxels,
      maxFragments: profile.maxFragments
    },
    warnings
  }, warnings);
}

// ---------- Spatial-Hash Broadphase ----------

function aabbsOverlap(a, b) {
  return (
    a.min[0] <= b.max[0] && a.max[0] >= b.min[0] &&
    a.min[1] <= b.max[1] && a.max[1] >= b.min[1] &&
    a.min[2] <= b.max[2] && a.max[2] >= b.min[2]
  );
}

/**
 * Deterministic 3D spatial-hash broadphase with reusable bucket arrays.
 */
export function createSpatialHash(cellSize = 2.0) {
  if (!isFinitePositive(cellSize)) throw new RangeError('cellSize must be a positive finite number.');
  const invCell = 1 / cellSize;
  const items = new Map(); // id -> { id, min, max, keys: [] }
  const buckets = new Map(); // hashKey -> array of ids
  const pairSeen = new Set();
  const reusablePairs = [];

  const cellKey = (x, y, z) => `${x},${y},${z}`;

  function insertIntoBuckets(entry) {
    entry.keys.length = 0;
    const x0 = Math.floor(entry.min[0] * invCell);
    const y0 = Math.floor(entry.min[1] * invCell);
    const z0 = Math.floor(entry.min[2] * invCell);
    const x1 = Math.floor(entry.max[0] * invCell);
    const y1 = Math.floor(entry.max[1] * invCell);
    const z1 = Math.floor(entry.max[2] * invCell);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const k = cellKey(x, y, z);
          let list = buckets.get(k);
          if (!list) {
            list = [];
            buckets.set(k, list);
          }
          list.push(entry.id);
          entry.keys.push(k);
        }
      }
    }
  }

  function removeFromBuckets(entry) {
    for (let i = 0; i < entry.keys.length; i++) {
      const k = entry.keys[i];
      const list = buckets.get(k);
      if (!list) continue;
      const idx = list.indexOf(entry.id);
      if (idx !== -1) {
        const last = list.pop();
        if (idx < list.length) list[idx] = last;
      }
      if (list.length === 0) buckets.delete(k);
    }
    entry.keys.length = 0;
  }

  return {
    cellSize,
    upsert(id, min, max) {
      if (typeof id !== 'string' || !id) throw new TypeError('SpatialHash item id must be a non-empty string.');
      let entry = items.get(id);
      if (entry) {
        removeFromBuckets(entry);
        entry.min[0] = min[0]; entry.min[1] = min[1]; entry.min[2] = min[2];
        entry.max[0] = max[0]; entry.max[1] = max[1]; entry.max[2] = max[2];
      } else {
        entry = {
          id,
          min: [min[0], min[1], min[2]],
          max: [max[0], max[1], max[2]],
          keys: []
        };
        items.set(id, entry);
      }
      insertIntoBuckets(entry);
    },
    remove(id) {
      const entry = items.get(id);
      if (!entry) return false;
      removeFromBuckets(entry);
      items.delete(id);
      return true;
    },
    clear() {
      items.clear();
      buckets.clear();
      pairSeen.clear();
      reusablePairs.length = 0;
    },
    queryPairs() {
      pairSeen.clear();
      reusablePairs.length = 0;
      for (const list of buckets.values()) {
        const len = list.length;
        if (len < 2) continue;
        for (let i = 0; i < len; i++) {
          const idA = list[i];
          const a = items.get(idA);
          for (let j = i + 1; j < len; j++) {
            const idB = list[j];
            const pairKey = idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`;
            if (pairSeen.has(pairKey)) continue;
            pairSeen.add(pairKey);
            const b = items.get(idB);
            if (aabbsOverlap(a, b)) {
              reusablePairs.push(idA < idB ? [idA, idB] : [idB, idA]);
            }
          }
        }
      }
      return reusablePairs.slice();
    },
    queryAabb(min, max) {
      const found = new Set();
      const probe = { min, max };
      const x0 = Math.floor(min[0] * invCell);
      const y0 = Math.floor(min[1] * invCell);
      const z0 = Math.floor(min[2] * invCell);
      const x1 = Math.floor(max[0] * invCell);
      const y1 = Math.floor(max[1] * invCell);
      const z1 = Math.floor(max[2] * invCell);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          for (let z = z0; z <= z1; z++) {
            const list = buckets.get(cellKey(x, y, z));
            if (!list) continue;
            for (let i = 0; i < list.length; i++) {
              const id = list[i];
              if (found.has(id)) continue;
              if (aabbsOverlap(items.get(id), probe)) found.add(id);
            }
          }
        }
      }
      return Array.from(found).sort();
    },
    stats() {
      return {
        itemCount: items.size,
        bucketCount: buckets.size,
        cellSize
      };
    }
  };
}

// ---------- Sleeping Controller ----------

function vecMagSq(v) {
  if (!Array.isArray(v) || v.length < 3) return 0;
  return v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
}

/**
 * Tracks idle durations for dynamic rigid bodies and puts them to sleep cleanly.
 */
export function createSleepController(opts = {}) {
  const linearThresholdSq = (opts.linearThreshold ?? 0.05) ** 2;
  const angularThresholdSq = (opts.angularThreshold ?? 0.05) ** 2;
  const sleepDelaySec = Math.max(0.05, Number(opts.sleepDelaySec ?? 0.5));
  const timers = new Map(); // id -> idleSec
  const sleeping = new Set();

  return {
    update(bodies, dt = PHYSICS_CONVENTIONS.defaultFixedDt) {
      const stepDt = Math.max(0, Number(dt) || 0);
      const sleepingIds = [];
      const wokeIds = [];
      const activeIds = new Set();

      for (const body of bodies ?? []) {
        if (!body || typeof body.id !== 'string') continue;
        if (body.mode === 'static' || body.mode === 'kinematic') continue;
        activeIds.add(body.id);

        const linSq = vecMagSq(body.linearVelocity);
        const angSq = vecMagSq(body.angularVelocity);
        const isIdle = linSq <= linearThresholdSq && angSq <= angularThresholdSq;

        if (!isIdle || body.forceWake) {
          timers.set(body.id, 0);
          if (sleeping.delete(body.id)) wokeIds.push(body.id);
        } else {
          const next = (timers.get(body.id) ?? 0) + stepDt;
          timers.set(body.id, next);
          if (next >= sleepDelaySec && !sleeping.has(body.id)) {
            sleeping.add(body.id);
            sleepingIds.push(body.id);
          }
        }
      }

      // Prune removed bodies
      for (const id of timers.keys()) {
        if (!activeIds.has(id)) {
          timers.delete(id);
          sleeping.delete(id);
        }
      }

      return {
        sleepingIds,
        wokeIds,
        asleepCount: sleeping.size,
        awakeCount: activeIds.size - sleeping.size
      };
    },
    isSleeping(id) {
      return sleeping.has(id);
    },
    wake(id) {
      timers.set(id, 0);
      return sleeping.delete(id);
    },
    wakeAll() {
      const count = sleeping.size;
      timers.clear();
      sleeping.clear();
      return count;
    },
    reset() {
      timers.clear();
      sleeping.clear();
    }
  };
}

// ---------- Typed-Array Buffer Pool ----------

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Reusable typed-array pool for Float32Array and Uint32Array with zero-leak tracking.
 */
export function createBufferPool(opts = {}) {
  const zeroOnRelease = Boolean(opts.zeroOnRelease ?? true);
  const f32Buckets = new Map(); // capacity -> Float32Array[]
  const u32Buckets = new Map(); // capacity -> Uint32Array[]
  const borrowed = new Set(); // active typed array instances
  let hits = 0;
  let misses = 0;
  let allocatedBytes = 0;
  let peakBytes = 0;

  function acquire(kind, minLength) {
    const len = Math.max(0, Math.floor(Number(minLength) || 0));
    const cap = len === 0 ? 0 : nextPow2(len);
    const map = kind === 'f32' ? f32Buckets : u32Buckets;
    const list = map.get(cap);
    let buf;
    if (list && list.length > 0) {
      buf = list.pop();
      hits += 1;
    } else {
      buf = kind === 'f32' ? new Float32Array(cap) : new Uint32Array(cap);
      allocatedBytes += buf.byteLength;
      if (allocatedBytes > peakBytes) peakBytes = allocatedBytes;
      misses += 1;
    }
    borrowed.add(buf);
    return buf;
  }

  function release(buf) {
    if (!(buf instanceof Float32Array) && !(buf instanceof Uint32Array)) {
      throw new TypeError('BufferPool.release expects a Float32Array or Uint32Array.');
    }
    if (!borrowed.has(buf)) {
      throw new Error('BufferPool double-release or foreign buffer detected.');
    }
    borrowed.delete(buf);
    if (zeroOnRelease && buf.length > 0) buf.fill(0);
    const map = buf instanceof Float32Array ? f32Buckets : u32Buckets;
    const cap = buf.length;
    let list = map.get(cap);
    if (!list) {
      list = [];
      map.set(cap, list);
    }
    list.push(buf);
  }

  function pooledCount() {
    let total = 0;
    for (const list of f32Buckets.values()) total += list.length;
    for (const list of u32Buckets.values()) total += list.length;
    return total;
  }

  return {
    acquireFloat32(minLength) { return acquire('f32', minLength); },
    acquireUint32(minLength) { return acquire('u32', minLength); },
    release,
    stats() {
      return {
        borrowed: borrowed.size,
        pooled: pooledCount(),
        allocatedBytes,
        peakBytes,
        hits,
        misses,
        leaks: borrowed.size
      };
    },
    clear() {
      const leaks = borrowed.size;
      borrowed.clear();
      f32Buckets.clear();
      u32Buckets.clear();
      allocatedBytes = 0;
      return { cleared: true, leaks };
    }
  };
}

// ---------- Adaptive Substep Tuner ----------

export function createAdaptiveSubstepTuner(opts = {}) {
  const fixedDt = isFinitePositive(opts.fixedDt) ? opts.fixedDt : PHYSICS_CONVENTIONS.defaultFixedDt;
  const minSubsteps = Math.max(1, Math.floor(opts.minSubsteps ?? 1));
  const maxSubsteps = Math.max(minSubsteps, Math.min(32, Math.floor(opts.maxSubsteps ?? PHYSICS_CONVENTIONS.defaultMaxSubsteps)));
  const targetStepMs = isFinitePositive(opts.targetStepMs) ? opts.targetStepMs : 12.0;

  let currentSubsteps = maxSubsteps;
  let accumulator = 0;
  let emaStepMs = 0;
  let totalDropped = 0;

  return {
    step(frameDtSec, lastStepMs = 0) {
      if (Number.isFinite(lastStepMs) && lastStepMs >= 0) {
        emaStepMs = emaStepMs === 0 ? lastStepMs : (emaStepMs * 0.8 + lastStepMs * 0.2);
        if (emaStepMs > targetStepMs * 1.15 && currentSubsteps > minSubsteps) {
          currentSubsteps -= 1;
        } else if (emaStepMs < targetStepMs * 0.6 && currentSubsteps < maxSubsteps) {
          currentSubsteps += 1;
        }
      }
      const res = advanceFixedSteps(accumulator, frameDtSec, fixedDt, currentSubsteps);
      accumulator = res.remainder;
      totalDropped += res.droppedSteps;
      return {
        ...res,
        currentSubsteps,
        emaStepMs,
        totalDropped
      };
    },
    getState() {
      return { fixedDt, minSubsteps, maxSubsteps, currentSubsteps, accumulator, emaStepMs, totalDropped };
    },
    reset() {
      currentSubsteps = maxSubsteps;
      accumulator = 0;
      emaStepMs = 0;
      totalDropped = 0;
    }
  };
}

// ---------- Budget Monitor & Cooperative Cancellation ----------

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function createBudgetMonitor(profileOrName = 'balanced', opts = {}) {
  const profRes = typeof profileOrName === 'string'
    ? resolveProfile(profileOrName)
    : okResult(profileOrName);
  const profile = profRes.ok ? profRes.value : PROFILE_BUDGETS.balanced;
  const maxSamples = Math.max(16, Math.floor(opts.maxSamples ?? 600));

  const frameSamples = [];
  const stepSamples = [];
  let droppedSteps = 0;
  let peakMemoryMb = 0;

  return {
    record(sample = {}) {
      const frameMs = Number(sample.frameMs);
      const stepMs = Number(sample.stepMs);
      const dropped = Number(sample.droppedSteps ?? 0);
      const memMb = Number(sample.memoryMb ?? 0);

      if (Number.isFinite(frameMs) && frameMs >= 0) {
        if (frameSamples.length >= maxSamples) frameSamples.shift();
        frameSamples.push(frameMs);
      }
      if (Number.isFinite(stepMs) && stepMs >= 0) {
        if (stepSamples.length >= maxSamples) stepSamples.shift();
        stepSamples.push(stepMs);
      }
      if (Number.isFinite(dropped) && dropped > 0) droppedSteps += Math.floor(dropped);
      if (Number.isFinite(memMb) && memMb > peakMemoryMb) peakMemoryMb = memMb;
    },
    summary() {
      const fs = [...frameSamples].sort((a, b) => a - b);
      const ss = [...stepSamples].sort((a, b) => a - b);
      const p50FrameMs = percentile(fs, 50);
      const p95FrameMs = percentile(fs, 95);
      const p50StepMs = percentile(ss, 50);
      const p95StepMs = percentile(ss, 95);
      const warnings = [];

      if (p95FrameMs > profile.targetFrameMs) {
        warnings.push(`p95 frame time (${p95FrameMs.toFixed(2)} ms) exceeds "${profile.name}" budget (${profile.targetFrameMs.toFixed(2)} ms).`);
      }
      if (p95StepMs > profile.targetStepMs) {
        warnings.push(`p95 step time (${p95StepMs.toFixed(2)} ms) exceeds "${profile.name}" budget (${profile.targetStepMs.toFixed(2)} ms).`);
      }
      if (peakMemoryMb > profile.targetMemoryMb) {
        warnings.push(`Peak memory (${peakMemoryMb.toFixed(1)} MB) exceeds "${profile.name}" budget (${profile.targetMemoryMb} MB).`);
      }
      if (droppedSteps > 0) {
        warnings.push(`${droppedSteps} simulation substep(s) were dropped due to bounded catch-up.`);
      }

      return {
        profile: profile.name,
        sampleCount: frameSamples.length,
        p50FrameMs,
        p95FrameMs,
        p50StepMs,
        p95StepMs,
        droppedSteps,
        peakMemoryMb,
        overBudget: warnings.length > 0,
        warnings
      };
    },
    reset() {
      frameSamples.length = 0;
      stepSamples.length = 0;
      droppedSteps = 0;
      peakMemoryMb = 0;
    }
  };
}

export function createCancelToken() {
  let cancelled = false;
  let cancelReason = '';
  return {
    cancel(reason = 'Cancelled by user.') {
      if (!cancelled) {
        cancelled = true;
        cancelReason = String(reason);
      }
    },
    isCancelled() {
      return cancelled;
    },
    reason() {
      return cancelReason;
    },
    throwIfCancelled() {
      if (cancelled) {
        const err = new Error(cancelReason || 'Cancelled.');
        err.name = 'AbortError';
        throw err;
      }
    }
  };
}

/**
 * Execute bounded simulation steps cooperatively with cancellation.
 * Preserves lastSafeSnapshot so cancelled runs never corrupt caller scenes.
 */
export function runCancelableSteps(totalSteps, token, stepFn, getSnapshot = null) {
  const count = Math.max(0, Math.floor(Number(totalSteps) || 0));
  let completedSteps = 0;
  let lastSafeSnapshot = typeof getSnapshot === 'function' ? structuredClone(getSnapshot()) : null;

  for (let i = 0; i < count; i++) {
    if (token && token.isCancelled()) {
      return okResult({
        cancelled: true,
        reason: token.reason(),
        completedSteps,
        totalSteps: count,
        lastSafeSnapshot
      }, [makePhysicsIssue('PERF_CANCELLED', 'info', `Simulation cancelled at step ${completedSteps}/${count}: ${token.reason()}`)]);
    }
    stepFn(i);
    completedSteps += 1;
    if (typeof getSnapshot === 'function') {
      lastSafeSnapshot = structuredClone(getSnapshot());
    }
  }

  return okResult({
    cancelled: false,
    reason: '',
    completedSteps,
    totalSteps: count,
    lastSafeSnapshot
  });
}
