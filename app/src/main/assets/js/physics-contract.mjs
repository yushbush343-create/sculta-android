// Shared Gap 7 physics & simulation interface contract. Owned by the coordinator.
// Workers import from this module and must not modify it.

export const PHYSICS_SCHEMA = 'sculta.physics-scene';
export const PHYSICS_SCHEMA_VERSION = 1;
export const BAKE_CONTRACT_SCHEMA = 'sculta.physics-bake';
export const BAKE_CONTRACT_VERSION = 1;

export const PHYSICS_CONVENTIONS = Object.freeze({
  handedness: 'right-handed',
  upAxis: [0, 1, 0],
  units: 'm',
  timeUnit: 's',
  quaternionOrder: 'xyzw',
  transformSpace: 'parent-local-trs',
  defaultFixedDt: 1 / 60,
  defaultMaxSubsteps: 4,
  defaultGravity: [0, -9.81, 0],
  transformWriterRule: 'Single writer per target: simulation OR animation (never both simultaneously)'
});

export const QUALITY_PROFILES = Object.freeze(['low', 'balanced', 'high', 'offline-bake', 'custom']);
export const BODY_MODES = Object.freeze(['static', 'kinematic', 'dynamic']);
export const COLLIDER_SHAPES = Object.freeze(['box', 'sphere', 'capsule', 'cylinder', 'convexHull', 'compound', 'triangleMesh']);
export const CONSTRAINT_KINDS = Object.freeze(['fixed', 'hinge', 'slider', 'ball', 'coneTwist', 'distance', 'spring']);
export const BAKE_TARGET_KINDS = Object.freeze(['object', 'skeleton', 'vertex-cache', 'mesh-sequence', 'flipbook']);
export const TRANSFORM_WRITERS = Object.freeze(['simulation', 'animation', 'blended']);

const QUALITY_SET = new Set(QUALITY_PROFILES);
const BAKE_KIND_SET = new Set(BAKE_TARGET_KINDS);
const SEVERITIES = new Set(['error', 'warning', 'info']);
const MAX_LIST = 4096;

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isVec(v, len) {
  return Array.isArray(v) && v.length === len && v.every(isFiniteNum);
}

function cloneJson(v, label, issues) {
  if (v === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(v));
  } catch {
    issues.push(makePhysicsIssue('PHYS_NOT_SERIALIZABLE', 'error', `${label} must be JSON-serializable.`));
    return undefined;
  }
}

// ---------- Deterministic Seeded PRNG (Mulberry32) ----------

export function createSeededRng(seed = 1) {
  let state = (Number(seed) >>> 0) || 1;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Issue & Result Envelope ----------

export function makePhysicsIssue(code, severity, message, extra = {}) {
  if (!code || typeof code !== 'string') throw new TypeError('Issue code must be a non-empty string.');
  if (!SEVERITIES.has(severity)) throw new RangeError(`Invalid issue severity: ${String(severity)}.`);
  const issue = { code, severity, message: String(message ?? '') };
  if (extra.id != null) issue.id = String(extra.id);
  if (extra.field != null) issue.field = String(extra.field);
  if (extra.repair && typeof extra.repair === 'object' && typeof extra.repair.id === 'string' && typeof extra.repair.label === 'string' && typeof extra.repair.apply === 'function') {
    issue.repair = { id: extra.repair.id, label: extra.repair.label, apply: extra.repair.apply };
  }
  return issue;
}

export function okResult(value, issues = []) {
  return { ok: true, value, issues: Array.isArray(issues) ? [...issues] : [] };
}

export function failResult(issues, value = null) {
  return { ok: false, value, issues: Array.isArray(issues) ? [...issues] : [issues] };
}

// ---------- Physics Scene Document ----------

const ARRAY_SECTIONS = [
  'bodies', 'colliders', 'constraints', 'softBodies', 'cloths',
  'liquids', 'volumes', 'fractures', 'vehicles', 'ragdolls', 'bakeTargets'
];

export function createPhysicsScene(overrides = {}) {
  if (!isPlainObject(overrides)) throw new TypeError('Physics scene overrides must be an object.');
  const scene = {
    schema: PHYSICS_SCHEMA,
    version: PHYSICS_SCHEMA_VERSION,
    seed: overrides.seed === undefined ? 1337 : (Number(overrides.seed) >>> 0),
    fixedDt: overrides.fixedDt === undefined ? PHYSICS_CONVENTIONS.defaultFixedDt : Number(overrides.fixedDt),
    maxSubsteps: overrides.maxSubsteps === undefined ? PHYSICS_CONVENTIONS.defaultMaxSubsteps : Number(overrides.maxSubsteps),
    gravity: overrides.gravity === undefined ? [...PHYSICS_CONVENTIONS.defaultGravity] : [...overrides.gravity],
    qualityProfile: overrides.qualityProfile ?? 'balanced',
    bodies: [],
    colliders: [],
    constraints: [],
    softBodies: [],
    cloths: [],
    liquids: [],
    volumes: [],
    fractures: [],
    vehicles: [],
    ragdolls: [],
    bakeTargets: []
  };
  for (const key of ARRAY_SECTIONS) {
    if (Array.isArray(overrides[key])) scene[key] = structuredClone(overrides[key]);
  }
  return assertPhysicsScene(scene);
}

export function validatePhysicsScene(doc) {
  const issues = [];
  if (!isPlainObject(doc)) {
    return failResult([makePhysicsIssue('PHYS_NOT_OBJECT', 'error', 'Physics scene must be a plain object.')]);
  }
  if (doc.schema !== PHYSICS_SCHEMA) {
    issues.push(makePhysicsIssue('PHYS_SCHEMA_MISMATCH', 'error', `Expected schema "${PHYSICS_SCHEMA}", got "${String(doc.schema)}".`));
  }
  if (doc.version !== PHYSICS_SCHEMA_VERSION) {
    issues.push(makePhysicsIssue('PHYS_VERSION_UNSUPPORTED', 'error', `Unsupported physics scene version: ${String(doc.version)}.`));
  }
  const seed = doc.seed === undefined ? 1337 : doc.seed;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    issues.push(makePhysicsIssue('PHYS_SEED_INVALID', 'error', 'seed must be an unsigned 32-bit integer.'));
  }
  const fixedDt = doc.fixedDt === undefined ? PHYSICS_CONVENTIONS.defaultFixedDt : doc.fixedDt;
  if (!isFiniteNum(fixedDt) || fixedDt <= 0 || fixedDt > 0.25) {
    issues.push(makePhysicsIssue('PHYS_DT_INVALID', 'error', 'fixedDt must be a finite number in (0, 0.25] seconds.'));
  }
  const maxSubsteps = doc.maxSubsteps === undefined ? PHYSICS_CONVENTIONS.defaultMaxSubsteps : doc.maxSubsteps;
  if (!Number.isInteger(maxSubsteps) || maxSubsteps < 1 || maxSubsteps > 32) {
    issues.push(makePhysicsIssue('PHYS_SUBSTEPS_INVALID', 'error', 'maxSubsteps must be an integer in [1, 32].'));
  }
  const gravity = doc.gravity === undefined ? [...PHYSICS_CONVENTIONS.defaultGravity] : doc.gravity;
  if (!isVec(gravity, 3)) {
    issues.push(makePhysicsIssue('PHYS_GRAVITY_INVALID', 'error', 'gravity must be a 3-element array of finite numbers.'));
  }
  const qualityProfile = doc.qualityProfile === undefined ? 'balanced' : doc.qualityProfile;
  if (!QUALITY_SET.has(qualityProfile)) {
    issues.push(makePhysicsIssue('PHYS_PROFILE_INVALID', 'error', `Unsupported qualityProfile "${String(qualityProfile)}".`));
  }

  const normalized = {
    schema: PHYSICS_SCHEMA,
    version: PHYSICS_SCHEMA_VERSION,
    seed: Number.isInteger(seed) ? seed : 1337,
    fixedDt: isFiniteNum(fixedDt) ? fixedDt : PHYSICS_CONVENTIONS.defaultFixedDt,
    maxSubsteps: Number.isInteger(maxSubsteps) ? maxSubsteps : PHYSICS_CONVENTIONS.defaultMaxSubsteps,
    gravity: isVec(gravity, 3) ? gravity.map(Number) : [...PHYSICS_CONVENTIONS.defaultGravity],
    qualityProfile: QUALITY_SET.has(qualityProfile) ? qualityProfile : 'balanced'
  };

  for (const key of ARRAY_SECTIONS) {
    const raw = doc[key] === undefined ? [] : doc[key];
    if (!Array.isArray(raw) || raw.length > MAX_LIST) {
      issues.push(makePhysicsIssue('PHYS_SECTION_INVALID', 'error', `${key} must be an array of at most ${MAX_LIST} items.`, { field: key }));
      normalized[key] = [];
      continue;
    }
    const seenIds = new Set();
    const cleaned = [];
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!isPlainObject(item)) {
        issues.push(makePhysicsIssue('PHYS_ITEM_INVALID', 'error', `${key}[${i}] must be a plain object.`, { field: key }));
        continue;
      }
      if (item.id !== undefined) {
        if (typeof item.id !== 'string' || !item.id.trim() || item.id.length > 128) {
          issues.push(makePhysicsIssue('PHYS_ID_INVALID', 'error', `${key}[${i}].id must be a non-empty string <= 128 chars.`, { field: key }));
        } else if (seenIds.has(item.id)) {
          issues.push(makePhysicsIssue('PHYS_DUP_ID', 'error', `Duplicate id "${item.id}" in ${key}.`, { id: item.id, field: key }));
        } else {
          seenIds.add(item.id);
        }
      }
      const cloned = cloneJson(item, `${key}[${i}]`, issues);
      if (cloned !== undefined) cleaned.push(cloned);
    }
    normalized[key] = cleaned;
  }

  const hasErrors = issues.some((it) => it.severity === 'error');
  return hasErrors ? failResult(issues, null) : okResult(normalized, issues);
}

export function assertPhysicsScene(doc) {
  const res = validatePhysicsScene(doc);
  if (!res.ok) {
    const first = res.issues.find((it) => it.severity === 'error');
    throw new RangeError(first ? first.message : 'Invalid physics scene.');
  }
  return res.value;
}

// ---------- Pure Snapshot & Reset ----------

export function snapshotScene(scene) {
  return structuredClone(assertPhysicsScene(scene));
}

export function restoreScene(snapshot) {
  return snapshotScene(snapshot);
}

// ---------- Fixed Timestep Accumulator ----------

export function advanceFixedSteps(accumulatorSec, frameDtSec, fixedDt = PHYSICS_CONVENTIONS.defaultFixedDt, maxSubsteps = PHYSICS_CONVENTIONS.defaultMaxSubsteps) {
  if (!isFiniteNum(accumulatorSec) || !isFiniteNum(frameDtSec) || !isFiniteNum(fixedDt) || fixedDt <= 0) {
    throw new TypeError('Timestep inputs must be finite and fixedDt > 0.');
  }
  const dt = Math.max(0, frameDtSec);
  const cap = Math.max(1, Math.min(32, Math.floor(maxSubsteps)));
  const maxAccum = fixedDt * cap;
  const clamped = Math.min(accumulatorSec + dt, maxAccum);
  const steps = Math.floor(clamped / fixedDt);
  const dropped = Math.max(0, Math.floor((accumulatorSec + dt) / fixedDt) - cap);
  return {
    steps,
    remainder: clamped - steps * fixedDt,
    droppedSteps: dropped
  };
}

// ---------- Gap 6 Compatible Physics Bake Contract ----------

export function createBakeSampleContract(opts = {}) {
  const bake = {
    schema: BAKE_CONTRACT_SCHEMA,
    version: BAKE_CONTRACT_VERSION,
    targetKind: opts.targetKind ?? 'object',
    targetId: String(opts.targetId ?? 'unnamed'),
    space: opts.space ?? 'local',
    units: opts.units ?? 'm',
    fps: opts.fps === undefined ? 30 : Number(opts.fps),
    startTime: opts.startTime === undefined ? 0 : Number(opts.startTime),
    endTime: opts.endTime === undefined ? 0 : Number(opts.endTime),
    topologyChanging: Boolean(opts.topologyChanging),
    topologyHash: String(opts.topologyHash ?? 'none'),
    interpolation: opts.interpolation ?? 'linear',
    provenance: isPlainObject(opts.provenance) ? structuredClone(opts.provenance) : { solver: 'unknown', seed: 0 },
    maxError: opts.maxError === undefined ? 0 : Number(opts.maxError)
  };
  if (opts.tracks !== undefined) bake.tracks = structuredClone(opts.tracks);
  if (opts.frames !== undefined) bake.frames = structuredClone(opts.frames);
  if (opts.flipbook !== undefined) bake.flipbook = structuredClone(opts.flipbook);
  const res = validateBakeContract(bake);
  if (!res.ok) {
    const first = res.issues.find((it) => it.severity === 'error');
    throw new RangeError(first ? first.message : 'Invalid physics bake contract.');
  }
  return res.value;
}

export function validateBakeContract(bake) {
  const issues = [];
  if (!isPlainObject(bake)) {
    return failResult([makePhysicsIssue('BAKE_NOT_OBJECT', 'error', 'Bake record must be a plain object.')]);
  }
  if (bake.schema !== BAKE_CONTRACT_SCHEMA) {
    issues.push(makePhysicsIssue('BAKE_SCHEMA_MISMATCH', 'error', `Expected schema "${BAKE_CONTRACT_SCHEMA}", got "${String(bake.schema)}".`));
  }
  if (bake.version !== BAKE_CONTRACT_VERSION) {
    issues.push(makePhysicsIssue('BAKE_VERSION_UNSUPPORTED', 'error', `Unsupported bake contract version: ${String(bake.version)}.`));
  }
  if (!BAKE_KIND_SET.has(bake.targetKind)) {
    issues.push(makePhysicsIssue('BAKE_KIND_INVALID', 'error', `Invalid bake targetKind "${String(bake.targetKind)}".`));
  }
  if (bake.topologyChanging === true && bake.targetKind === 'skeleton') {
    issues.push(makePhysicsIssue('BAKE_TOPOLOGY_SKELETON_MISMATCH', 'error', 'Topology-changing simulations must not be labeled as skeleton animation. Use mesh-sequence or flipbook.'));
  }
  if (bake.space !== 'local' && bake.space !== 'world') {
    issues.push(makePhysicsIssue('BAKE_SPACE_INVALID', 'error', 'space must be "local" or "world".'));
  }
  if (!isFiniteNum(bake.fps) || bake.fps <= 0 || bake.fps > 240) {
    issues.push(makePhysicsIssue('BAKE_FPS_INVALID', 'error', 'fps must be in (0, 240].'));
  }
  if (!isFiniteNum(bake.startTime) || !isFiniteNum(bake.endTime) || bake.endTime < bake.startTime) {
    issues.push(makePhysicsIssue('BAKE_TIME_INVALID', 'error', 'endTime must be >= startTime and both finite.'));
  }
  if (!isFiniteNum(bake.maxError) || bake.maxError < 0) {
    issues.push(makePhysicsIssue('BAKE_ERROR_INVALID', 'error', 'maxError must be a non-negative finite number.'));
  }
  const hasErrors = issues.some((it) => it.severity === 'error');
  return hasErrors ? failResult(issues, null) : okResult(bake, issues);
}

// ---------- Integration Hook Guards ----------

export function validatePhysicsMcpTools(defs) {
  const issues = [];
  if (!Array.isArray(defs)) {
    return failResult([makePhysicsIssue('MCP_NOT_ARRAY', 'error', 'Physics MCP tools must be an array.')]);
  }
  const seen = new Set();
  for (let i = 0; i < defs.length; i++) {
    const t = defs[i];
    if (!isPlainObject(t)) {
      issues.push(makePhysicsIssue('MCP_ENTRY_INVALID', 'error', `Tool at index ${i} must be an object.`));
      continue;
    }
    if (typeof t.name !== 'string' || !/^sculta_[a-z0-9_]+$/.test(t.name)) {
      issues.push(makePhysicsIssue('MCP_NAME_INVALID', 'error', `Tool name "${String(t.name)}" must match ^sculta_[a-z0-9_]+$.`));
    } else if (seen.has(t.name)) {
      issues.push(makePhysicsIssue('MCP_DUP_NAME', 'error', `Duplicate MCP tool name "${t.name}".`));
    } else {
      seen.add(t.name);
    }
    if (typeof t.description !== 'string' || !t.description.trim()) {
      issues.push(makePhysicsIssue('MCP_DESC_MISSING', 'error', `Tool "${t.name}" requires a non-empty description.`));
    }
    if (!isPlainObject(t.inputSchema) || t.inputSchema.type !== 'object') {
      issues.push(makePhysicsIssue('MCP_SCHEMA_INVALID', 'error', `Tool "${t.name}" inputSchema must be an object schema.`));
    }
    if (typeof t.handler !== 'function') {
      issues.push(makePhysicsIssue('MCP_HANDLER_MISSING', 'error', `Tool "${t.name}" requires handler(ctx, args).`));
    }
  }
  const hasErrors = issues.some((it) => it.severity === 'error');
  return hasErrors ? failResult(issues, null) : okResult(defs, issues);
}

export function assertPhysicsPanelHost(host) {
  if (!isPlainObject(host)) throw new TypeError('Physics panel host must be an object.');
  for (const key of ['getScene', 'setScene']) {
    if (typeof host[key] !== 'function') throw new TypeError(`Physics panel host requires ${key}().`);
  }
  if (!('root' in host) || !('viewport' in host)) {
    throw new TypeError('Physics panel host requires root and viewport properties.');
  }
  return host;
}
