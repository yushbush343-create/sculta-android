// Shared Gap 5 rigging interface contract. Owned by the coordinator.
// Workers import from this module and must not modify it.

export const RIG_EXT_SCHEMA = 'sculta.rig-ext';
export const RIG_EXT_VERSION = 1;

export const RIG_CONVENTIONS = Object.freeze({
  handedness: 'right-handed',
  upAxis: [0, 1, 0],
  leftAxis: [1, 0, 0],
  forwardAxis: [0, 0, 1],
  units: 'scene',
  quaternionOrder: 'xyzw',
  matrixOrder: 'column-major',
  transformSpace: 'parent-local-trs',
  inverseBind: 'inverse-world-rest',
  internalMaxBones: 256,
  defaultInfluencesPerVertex: 4,
  editOpRule: '(doc, args) => newDoc (pure, snapshot-safe for undo/redo)'
});

export const CONSTRAINT_TYPES = Object.freeze([
  'hinge',
  'swingTwist',
  'cone',
  'rotationLimit',
  'translationLimit',
  'aim',
  'copyTransform',
  'parent',
  'ik',
  'stretchTo'
]);

const CONSTRAINT_TYPE_SET = new Set(CONSTRAINT_TYPES);
const SIDES = new Set(['L', 'R', 'C', 'left', 'right', 'center', null, undefined]);
const SEVERITIES = new Set(['error', 'warning', 'info']);
const MAX_EXT_LIST = 2048;

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function assertVec(v, len, label) {
  if (!Array.isArray(v) || v.length !== len || !v.every(isFiniteNum)) {
    throw new TypeError(`${label} must be an array of ${len} finite numbers.`);
  }
  return v.map(Number);
}

// ---------- Issue & Solver Envelope Helpers ----------

export function makeIssue(code, severity, message, extra = {}) {
  if (!code || typeof code !== 'string') throw new TypeError('Issue code must be a non-empty string.');
  if (!SEVERITIES.has(severity)) throw new RangeError(`Invalid issue severity: ${String(severity)}.`);
  const issue = {
    code,
    severity,
    message: String(message ?? '')
  };
  if (extra.boneId != null) issue.boneId = String(extra.boneId);
  if (extra.vertex != null) issue.vertex = Number(extra.vertex);
  if (extra.repair && typeof extra.repair === 'object') {
    if (typeof extra.repair.id !== 'string' || typeof extra.repair.label !== 'string' || typeof extra.repair.apply !== 'function') {
      throw new TypeError('Issue repair must have { id, label, apply(doc) }.');
    }
    issue.repair = {
      id: extra.repair.id,
      label: extra.repair.label,
      apply: extra.repair.apply
    };
  }
  return issue;
}

export function makeResult(ok, value, issues = []) {
  return { ok: Boolean(ok), value, issues: Array.isArray(issues) ? [...issues] : [] };
}

export function okResult(value, issues = []) {
  return makeResult(true, value, issues);
}

export function failResult(issues, value = null) {
  return makeResult(false, value, Array.isArray(issues) ? issues : [issues]);
}

// ---------- Quaternion Utilities ([x, y, z, w]) ----------

export function quatIdentity() {
  return [0, 0, 0, 1];
}

export function quatDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}

export function quatLength(q) {
  return Math.hypot(q[0], q[1], q[2], q[3]);
}

export function quatNormalize(q) {
  const len = quatLength(q);
  if (!Number.isFinite(len) || len < 1e-12) throw new RangeError('Cannot normalize a zero or non-finite quaternion.');
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export function quatConjugate(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function quatInverse(q) {
  const n2 = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3];
  if (!Number.isFinite(n2) || n2 < 1e-24) throw new RangeError('Cannot invert a zero or non-finite quaternion.');
  return [-q[0] / n2, -q[1] / n2, -q[2] / n2, q[3] / n2];
}

export function quatMultiply(a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ];
}

export function quatRotateVec(q, v) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx)
  ];
}

export function quatFromAxisAngle(axis, angleRad) {
  const ax = axis[0], ay = axis[1], az = axis[2];
  const len = Math.hypot(ax, ay, az);
  if (!Number.isFinite(len) || len < 1e-12 || !isFiniteNum(angleRad)) return quatIdentity();
  const half = angleRad * 0.5;
  const s = Math.sin(half) / len;
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

export function quatFromEulerXYZ(rx, ry, rz) {
  const cx = Math.cos(rx * 0.5), sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5), sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5), sz = Math.sin(rz * 0.5);
  return quatNormalize([
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz
  ]);
}

export function quatSlerp(a, b, t) {
  const qa = quatNormalize(a);
  let qb = quatNormalize(b);
  let dot = quatDot(qa, qb);
  if (dot < 0) {
    qb = [-qb[0], -qb[1], -qb[2], -qb[3]];
    dot = -dot;
  }
  const u = Math.max(0, Math.min(1, Number(t)));
  if (dot > 0.9995) {
    return quatNormalize([
      qa[0] + (qb[0] - qa[0]) * u,
      qa[1] + (qb[1] - qa[1]) * u,
      qa[2] + (qb[2] - qa[2]) * u,
      qa[3] + (qb[3] - qa[3]) * u
    ]);
  }
  const theta0 = Math.acos(Math.min(1, dot));
  const theta = theta0 * u;
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.sin(theta0 - theta) / sinTheta0;
  const s1 = Math.sin(theta) / sinTheta0;
  return quatNormalize([
    s0 * qa[0] + s1 * qb[0],
    s0 * qa[1] + s1 * qb[1],
    s0 * qa[2] + s1 * qb[2],
    s0 * qa[3] + s1 * qb[3]
  ]);
}

// ---------- Column-Major 4x4 Matrix Utilities ----------

export function identityMatrix() {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ];
}

export function composeMatrix(transform = {}) {
  const p = transform.position ?? [0, 0, 0];
  const qRaw = transform.quaternion ?? [0, 0, 0, 1];
  const s = transform.scale ?? [1, 1, 1];
  assertVec(p, 3, 'Transform position');
  assertVec(qRaw, 4, 'Transform quaternion');
  assertVec(s, 3, 'Transform scale');
  const q = quatNormalize(qRaw);
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const sx = s[0], sy = s[1], sz = s[2];
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    p[0], p[1], p[2], 1
  ];
}

export function multiply(a, b) {
  const out = new Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export function invert(m) {
  if (!Array.isArray(m) || m.length !== 16 || !m.every(isFiniteNum)) {
    throw new TypeError('Matrix must be an array of 16 finite numbers.');
  }
  const m00 = m[0], m01 = m[1], m02 = m[2], m03 = m[3];
  const m10 = m[4], m11 = m[5], m12 = m[6], m13 = m[7];
  const m20 = m[8], m21 = m[9], m22 = m[10], m23 = m[11];
  const m30 = m[12], m31 = m[13], m32 = m[14], m33 = m[15];

  const b00 = m00 * m11 - m01 * m10;
  const b01 = m00 * m12 - m02 * m10;
  const b02 = m00 * m13 - m03 * m10;
  const b03 = m01 * m12 - m02 * m11;
  const b04 = m01 * m13 - m03 * m11;
  const b05 = m02 * m13 - m03 * m12;
  const b06 = m20 * m31 - m21 * m30;
  const b07 = m20 * m32 - m22 * m30;
  const b08 = m20 * m33 - m23 * m30;
  const b09 = m21 * m32 - m22 * m31;
  const b10 = m21 * m33 - m23 * m31;
  const b11 = m22 * m33 - m23 * m32;

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-18) {
    throw new RangeError('Matrix is singular and cannot be inverted.');
  }
  const invDet = 1 / det;
  return [
    (m11 * b11 - m12 * b10 + m13 * b09) * invDet,
    (m02 * b10 - m01 * b11 - m03 * b09) * invDet,
    (m31 * b05 - m32 * b04 + m33 * b03) * invDet,
    (m22 * b04 - m21 * b05 - m23 * b03) * invDet,
    (m12 * b08 - m10 * b11 - m13 * b07) * invDet,
    (m00 * b11 - m02 * b08 + m03 * b07) * invDet,
    (m32 * b02 - m30 * b05 - m33 * b01) * invDet,
    (m20 * b05 - m22 * b02 + m23 * b01) * invDet,
    (m10 * b10 - m11 * b08 + m13 * b06) * invDet,
    (m01 * b08 - m00 * b10 - m03 * b06) * invDet,
    (m30 * b04 - m31 * b02 + m33 * b00) * invDet,
    (m21 * b02 - m20 * b04 - m23 * b00) * invDet,
    (m11 * b07 - m10 * b09 - m12 * b06) * invDet,
    (m00 * b09 - m01 * b07 + m02 * b06) * invDet,
    (m31 * b01 - m30 * b03 - m32 * b00) * invDet,
    (m20 * b03 - m21 * b01 + m22 * b00) * invDet
  ];
}

export function transformPoint(m, p) {
  const x = p[0], y = p[1], z = p[2];
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  const invW = Math.abs(w) > 1e-12 ? 1 / w : 1;
  return [
    (m[0] * x + m[4] * y + m[8] * z + m[12]) * invW,
    (m[1] * x + m[5] * y + m[9] * z + m[13]) * invW,
    (m[2] * x + m[6] * y + m[10] * z + m[14]) * invW
  ];
}

export function transformDirection(m, v) {
  const x = v[0], y = v[1], z = v[2];
  return [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z
  ];
}

export function worldRestMatrices(rig) {
  if (!rig || !Array.isArray(rig.bones) || !rig.bones.length) {
    throw new TypeError('A valid rig with bones is required.');
  }
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  const cache = new Map();
  const visiting = new Set();
  const compute = (id) => {
    if (cache.has(id)) return cache.get(id);
    if (visiting.has(id)) throw new RangeError(`Cycle detected at bone ${id}.`);
    const bone = byId.get(id);
    if (!bone) throw new RangeError(`Unknown bone ID: ${id}.`);
    visiting.add(id);
    const local = composeMatrix(bone.restTransform ?? bone);
    const world = bone.parentId ? multiply(compute(bone.parentId), local) : local;
    visiting.delete(id);
    cache.set(id, world);
    return world;
  };
  return rig.bones.map((b) => compute(b.id));
}

export function inverseBindMatrices(rig) {
  return worldRestMatrices(rig).map((m) => invert(m));
}

export function worldPoseMatrices(rig, poseTransformsById = null) {
  if (!rig || !Array.isArray(rig.bones) || !rig.bones.length) {
    throw new TypeError('A valid rig with bones is required.');
  }
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  const cache = new Map();
  const visiting = new Set();
  const compute = (id) => {
    if (cache.has(id)) return cache.get(id);
    if (visiting.has(id)) throw new RangeError(`Cycle detected at bone ${id}.`);
    const bone = byId.get(id);
    if (!bone) throw new RangeError(`Unknown bone ID: ${id}.`);
    visiting.add(id);
    const tr = poseTransformsById instanceof Map
      ? poseTransformsById.get(id)
      : (poseTransformsById && poseTransformsById[id]);
    const local = composeMatrix(tr ?? bone.restTransform ?? bone);
    const world = bone.parentId ? multiply(compute(bone.parentId), local) : local;
    visiting.delete(id);
    cache.set(id, world);
    return world;
  };
  return rig.bones.map((b) => compute(b.id));
}

// ---------- Rig Extension Document ----------

export function createRigExtension(overrides = {}) {
  if (!isPlainObject(overrides)) throw new TypeError('Rig extension overrides must be an object.');
  return {
    schema: RIG_EXT_SCHEMA,
    version: RIG_EXT_VERSION,
    boneMeta: isPlainObject(overrides.boneMeta) ? structuredClone(overrides.boneMeta) : {},
    constraints: Array.isArray(overrides.constraints) ? structuredClone(overrides.constraints) : [],
    controls: Array.isArray(overrides.controls) ? structuredClone(overrides.controls) : [],
    landmarks: isPlainObject(overrides.landmarks) ? structuredClone(overrides.landmarks) : {},
    faceRig: overrides.faceRig == null ? null : structuredClone(overrides.faceRig),
    correctives: Array.isArray(overrides.correctives) ? structuredClone(overrides.correctives) : [],
    retargetMaps: Array.isArray(overrides.retargetMaps) ? structuredClone(overrides.retargetMaps) : [],
    targetProfile: overrides.targetProfile == null ? null : structuredClone(overrides.targetProfile)
  };
}

function cloneJsonSafe(value, label, issues) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    issues.push(makeIssue('EXT_NOT_SERIALIZABLE', 'error', `${label} must be JSON-serializable.`));
    return undefined;
  }
}

export function validateRigExtension(rig, ext) {
  const issues = [];
  if (!rig || !Array.isArray(rig.bones)) {
    issues.push(makeIssue('EXT_INVALID_RIG', 'error', 'A rig object with a bones array is required.'));
    return failResult(issues, null);
  }
  const boneIds = new Set(rig.bones.map((b) => b.id));
  if (!isPlainObject(ext)) {
    issues.push(makeIssue('EXT_NOT_OBJECT', 'error', 'Rig extension must be a plain object.'));
    return failResult(issues, null);
  }
  if (ext.schema !== RIG_EXT_SCHEMA) {
    issues.push(makeIssue('EXT_SCHEMA_MISMATCH', 'error', `Expected schema "${RIG_EXT_SCHEMA}", got "${String(ext.schema)}".`));
  }
  if (ext.version !== RIG_EXT_VERSION) {
    issues.push(makeIssue('EXT_VERSION_UNSUPPORTED', 'error', `Unsupported rig extension version: ${String(ext.version)}.`));
  }

  // boneMeta
  const boneMeta = {};
  if (ext.boneMeta !== undefined) {
    if (!isPlainObject(ext.boneMeta)) {
      issues.push(makeIssue('EXT_BONE_META_INVALID', 'error', 'boneMeta must be an object keyed by bone ID.'));
    } else {
      for (const [id, meta] of Object.entries(ext.boneMeta)) {
        if (!boneIds.has(id)) {
          issues.push(makeIssue('EXT_BONE_META_UNKNOWN_BONE', 'error', `boneMeta references unknown bone "${id}".`, { boneId: id }));
          continue;
        }
        if (!isPlainObject(meta)) {
          issues.push(makeIssue('EXT_BONE_META_ENTRY', 'error', `boneMeta["${id}"] must be an object.`, { boneId: id }));
          continue;
        }
        if (meta.side !== undefined && !SIDES.has(meta.side)) {
          issues.push(makeIssue('EXT_BONE_META_SIDE', 'error', `Invalid side "${String(meta.side)}" for bone "${id}".`, { boneId: id }));
        }
        if (meta.tags !== undefined && (!Array.isArray(meta.tags) || !meta.tags.every((t) => typeof t === 'string'))) {
          issues.push(makeIssue('EXT_BONE_META_TAGS', 'error', `tags for bone "${id}" must be an array of strings.`, { boneId: id }));
        }
        if (meta.length !== undefined && meta.length !== null && (!isFiniteNum(meta.length) || meta.length < 0)) {
          issues.push(makeIssue('EXT_BONE_META_LENGTH', 'error', `length for bone "${id}" must be a non-negative finite number.`, { boneId: id }));
        }
        const entry = {};
        if (meta.side !== undefined) entry.side = meta.side;
        if (meta.tags !== undefined) entry.tags = [...meta.tags];
        if (meta.length !== undefined) entry.length = meta.length;
        if (meta.rigidSegmentId !== undefined) entry.rigidSegmentId = meta.rigidSegmentId;
        if (meta.attachment !== undefined) entry.attachment = cloneJsonSafe(meta.attachment, `boneMeta.${id}.attachment`, issues);
        boneMeta[id] = entry;
      }
    }
  }

  // constraints
  const constraints = [];
  if (ext.constraints !== undefined) {
    if (!Array.isArray(ext.constraints) || ext.constraints.length > MAX_EXT_LIST) {
      issues.push(makeIssue('EXT_CONSTRAINTS_INVALID', 'error', `constraints must be an array of at most ${MAX_EXT_LIST} items.`));
    } else {
      const seenIds = new Set();
      for (let i = 0; i < ext.constraints.length; i++) {
        const c = ext.constraints[i];
        if (!isPlainObject(c)) {
          issues.push(makeIssue('EXT_CONSTRAINT_ENTRY', 'error', `Constraint at index ${i} must be an object.`));
          continue;
        }
        const cid = typeof c.id === 'string' ? c.id.trim() : '';
        if (!cid || cid.length > 128) {
          issues.push(makeIssue('EXT_CONSTRAINT_ID', 'error', `Constraint at index ${i} requires a valid id.`));
        } else if (seenIds.has(cid)) {
          issues.push(makeIssue('EXT_CONSTRAINT_DUP_ID', 'error', `Duplicate constraint id "${cid}".`));
        } else {
          seenIds.add(cid);
        }
        if (!CONSTRAINT_TYPE_SET.has(c.type)) {
          issues.push(makeIssue('EXT_CONSTRAINT_TYPE', 'error', `Unsupported constraint type "${String(c.type)}".`, { boneId: c.boneId }));
        }
        if (typeof c.boneId !== 'string' || !boneIds.has(c.boneId)) {
          issues.push(makeIssue('EXT_CONSTRAINT_BONE', 'error', `Constraint "${cid || i}" references unknown boneId "${String(c.boneId)}".`, { boneId: c.boneId }));
        }
        if (c.targetBoneId != null && c.targetBoneId !== '' && !boneIds.has(c.targetBoneId)) {
          issues.push(makeIssue('EXT_CONSTRAINT_TARGET', 'error', `Constraint "${cid || i}" references unknown targetBoneId "${String(c.targetBoneId)}".`, { boneId: c.boneId }));
        }
        const enabled = c.enabled === undefined ? true : c.enabled;
        if (typeof enabled !== 'boolean') {
          issues.push(makeIssue('EXT_CONSTRAINT_ENABLED', 'error', `Constraint "${cid || i}" enabled must be a boolean.`, { boneId: c.boneId }));
        }
        const influence = c.influence === undefined ? 1 : c.influence;
        if (!isFiniteNum(influence) || influence < 0 || influence > 1) {
          issues.push(makeIssue('EXT_CONSTRAINT_INFLUENCE', 'error', `Constraint "${cid || i}" influence must be in [0, 1].`, { boneId: c.boneId }));
        }
        if (c.params !== undefined && !isPlainObject(c.params)) {
          issues.push(makeIssue('EXT_CONSTRAINT_PARAMS', 'error', `Constraint "${cid || i}" params must be a plain object.`, { boneId: c.boneId }));
        }
        const entry = {
          id: cid,
          type: c.type,
          boneId: c.boneId,
          params: c.params ? (cloneJsonSafe(c.params, `constraints[${i}].params`, issues) ?? {}) : {},
          enabled: Boolean(enabled),
          influence: isFiniteNum(influence) ? influence : 1
        };
        if (c.targetBoneId != null && c.targetBoneId !== '') entry.targetBoneId = c.targetBoneId;
        constraints.push(entry);
      }
    }
  }

  const controls = ext.controls === undefined ? [] : (Array.isArray(ext.controls) && ext.controls.length <= MAX_EXT_LIST
    ? (cloneJsonSafe(ext.controls, 'controls', issues) ?? [])
    : (issues.push(makeIssue('EXT_CONTROLS_INVALID', 'error', 'controls must be an array.')), []));

  const landmarks = ext.landmarks === undefined ? {} : (isPlainObject(ext.landmarks)
    ? (cloneJsonSafe(ext.landmarks, 'landmarks', issues) ?? {})
    : (issues.push(makeIssue('EXT_LANDMARKS_INVALID', 'error', 'landmarks must be a plain object.')), {}));

  const faceRig = ext.faceRig == null ? null : (isPlainObject(ext.faceRig)
    ? (cloneJsonSafe(ext.faceRig, 'faceRig', issues) ?? null)
    : (issues.push(makeIssue('EXT_FACERIG_INVALID', 'error', 'faceRig must be null or a plain object.')), null));

  const correctives = ext.correctives === undefined ? [] : (Array.isArray(ext.correctives) && ext.correctives.length <= MAX_EXT_LIST
    ? (cloneJsonSafe(ext.correctives, 'correctives', issues) ?? [])
    : (issues.push(makeIssue('EXT_CORRECTIVES_INVALID', 'error', 'correctives must be an array.')), []));

  const retargetMaps = ext.retargetMaps === undefined ? [] : (Array.isArray(ext.retargetMaps) && ext.retargetMaps.length <= MAX_EXT_LIST
    ? (cloneJsonSafe(ext.retargetMaps, 'retargetMaps', issues) ?? [])
    : (issues.push(makeIssue('EXT_RETARGETMAPS_INVALID', 'error', 'retargetMaps must be an array.')), []));

  const targetProfile = ext.targetProfile == null ? null : (typeof ext.targetProfile === 'string' || isPlainObject(ext.targetProfile)
    ? (cloneJsonSafe(ext.targetProfile, 'targetProfile', issues) ?? null)
    : (issues.push(makeIssue('EXT_TARGET_PROFILE_INVALID', 'error', 'targetProfile must be null, a string, or a plain object.')), null));

  const hasErrors = issues.some((it) => it.severity === 'error');
  const value = {
    schema: RIG_EXT_SCHEMA,
    version: RIG_EXT_VERSION,
    boneMeta,
    constraints,
    controls,
    landmarks,
    faceRig,
    correctives,
    retargetMaps,
    targetProfile
  };
  return makeResult(!hasErrors, hasErrors ? null : value, issues);
}

export function assertRigExtension(rig, ext) {
  const result = validateRigExtension(rig, ext);
  if (!result.ok) {
    const first = result.issues.find((it) => it.severity === 'error');
    throw new RangeError(first ? first.message : 'Invalid rig extension.');
  }
  return result.value;
}

// ---------- SkinBinding Validation ----------

export function validateSkinBinding(binding, rig = null, tolerance = 1e-4) {
  const issues = [];
  if (!isPlainObject(binding)) {
    return failResult([makeIssue('SKIN_NOT_OBJECT', 'error', 'SkinBinding must be an object.')]);
  }
  const { vertexCount, influencesPerVertex, boneIds, indices, weights } = binding;
  if (!Number.isInteger(vertexCount) || vertexCount < 0) {
    issues.push(makeIssue('SKIN_VERTEX_COUNT', 'error', 'vertexCount must be a non-negative integer.'));
  }
  if (!Number.isInteger(influencesPerVertex) || influencesPerVertex < 1 || influencesPerVertex > 32) {
    issues.push(makeIssue('SKIN_INFLUENCES_COUNT', 'error', 'influencesPerVertex must be an integer between 1 and 32.'));
  }
  if (!Array.isArray(boneIds) || !boneIds.every((id) => typeof id === 'string' && id.length > 0)) {
    issues.push(makeIssue('SKIN_BONE_IDS', 'error', 'boneIds must be an array of non-empty strings.'));
  } else {
    const seen = new Set();
    for (const id of boneIds) {
      if (seen.has(id)) issues.push(makeIssue('SKIN_DUPLICATE_BONE_ID', 'error', `Duplicate boneId "${id}" in SkinBinding.`, { boneId: id }));
      seen.add(id);
    }
    if (rig?.bones) {
      const rigIds = new Set(rig.bones.map((b) => b.id));
      for (const id of boneIds) {
        if (!rigIds.has(id)) issues.push(makeIssue('SKIN_UNKNOWN_BONE_ID', 'error', `SkinBinding boneId "${id}" is missing from rig.`, { boneId: id }));
      }
    }
  }
  if (!(indices instanceof Uint16Array) && !(indices instanceof Uint32Array)) {
    issues.push(makeIssue('SKIN_INDICES_TYPE', 'error', 'indices must be a Uint16Array or Uint32Array.'));
  }
  if (!(weights instanceof Float32Array)) {
    issues.push(makeIssue('SKIN_WEIGHTS_TYPE', 'error', 'weights must be a Float32Array.'));
  }
  if (issues.some((it) => it.severity === 'error')) {
    return failResult(issues, null);
  }

  const expected = vertexCount * influencesPerVertex;
  if (indices.length !== expected) {
    issues.push(makeIssue('SKIN_INDICES_LENGTH', 'error', `Expected ${expected} skin indices, got ${indices.length}.`));
  }
  if (weights.length !== expected) {
    issues.push(makeIssue('SKIN_WEIGHTS_LENGTH', 'error', `Expected ${expected} skin weights, got ${weights.length}.`));
  }
  if (issues.some((it) => it.severity === 'error')) {
    return failResult(issues, null);
  }

  if (influencesPerVertex > 4) {
    issues.push(makeIssue('SKIN_EXTENDED_INFLUENCES', 'warning', `SkinBinding uses ${influencesPerVertex} influences/vertex; ordinary portable/Roblox paths use 4.`));
  }

  const maxBoneIdx = boneIds.length;
  for (let v = 0; v < vertexCount; v++) {
    const base = v * influencesPerVertex;
    let sum = 0;
    let hasPositive = false;
    for (let k = 0; k < influencesPerVertex; k++) {
      const idx = indices[base + k];
      const w = weights[base + k];
      if (!Number.isFinite(w)) {
        issues.push(makeIssue('SKIN_NONFINITE_WEIGHT', 'error', `Vertex ${v} has non-finite weight at slot ${k}.`, { vertex: v }));
        continue;
      }
      if (w < 0) {
        issues.push(makeIssue('SKIN_NEGATIVE_WEIGHT', 'error', `Vertex ${v} has negative weight ${w} at slot ${k}.`, { vertex: v }));
        continue;
      }
      if (w > 0 && idx >= maxBoneIdx) {
        issues.push(makeIssue('SKIN_INDEX_OUT_OF_RANGE', 'error', `Vertex ${v} references bone index ${idx} >= ${maxBoneIdx}.`, { vertex: v }));
        continue;
      }
      if (idx >= maxBoneIdx) {
        issues.push(makeIssue('SKIN_INDEX_OUT_OF_RANGE', 'error', `Vertex ${v} slot ${k} has bone index ${idx} >= ${maxBoneIdx}.`, { vertex: v }));
      }
      if (w > 0) hasPositive = true;
      sum += w;
    }
    if (!hasPositive) {
      issues.push(makeIssue('SKIN_UNASSIGNED_VERTEX', 'error', `Vertex ${v} has no positive skin weight.`, { vertex: v }));
    } else if (Math.abs(sum - 1) > tolerance) {
      issues.push(makeIssue('SKIN_UNNORMALIZED_VERTEX', 'error', `Vertex ${v} weights sum to ${sum.toFixed(6)}, expected 1.`, { vertex: v }));
    }
    if (issues.length > 500) {
      issues.push(makeIssue('SKIN_ISSUES_TRUNCATED', 'warning', 'Stopped collecting skin issues after 500 entries.'));
      break;
    }
  }

  const hasErrors = issues.some((it) => it.severity === 'error');
  return makeResult(!hasErrors, hasErrors ? null : binding, issues);
}

// ---------- Integration Hook Guards ----------

export function validateMcpToolDefs(defs) {
  const issues = [];
  if (!Array.isArray(defs)) {
    return failResult([makeIssue('MCP_NOT_ARRAY', 'error', 'MCP tool definitions must be an array.')]);
  }
  const seen = new Set();
  for (let i = 0; i < defs.length; i++) {
    const t = defs[i];
    if (!isPlainObject(t)) {
      issues.push(makeIssue('MCP_ENTRY_INVALID', 'error', `Tool at index ${i} must be an object.`));
      continue;
    }
    if (typeof t.name !== 'string' || !/^sculta_[a-z0-9_]+$/.test(t.name)) {
      issues.push(makeIssue('MCP_NAME_INVALID', 'error', `Tool name "${String(t.name)}" must match ^sculta_[a-z0-9_]+$.`));
    } else if (seen.has(t.name)) {
      issues.push(makeIssue('MCP_DUPLICATE_NAME', 'error', `Duplicate MCP tool name "${t.name}".`));
    } else {
      seen.add(t.name);
    }
    if (typeof t.description !== 'string' || !t.description.trim()) {
      issues.push(makeIssue('MCP_DESCRIPTION', 'error', `Tool "${t.name}" requires a non-empty description.`));
    }
    if (!isPlainObject(t.inputSchema) || t.inputSchema.type !== 'object') {
      issues.push(makeIssue('MCP_SCHEMA', 'error', `Tool "${t.name}" inputSchema must be a JSON object schema.`));
    }
    if (typeof t.handler !== 'function') {
      issues.push(makeIssue('MCP_HANDLER', 'error', `Tool "${t.name}" requires a handler(ctx, args) function.`));
    }
  }
  const hasErrors = issues.some((it) => it.severity === 'error');
  return makeResult(!hasErrors, hasErrors ? null : defs, issues);
}

export function assertPanelHost(host) {
  if (!isPlainObject(host)) throw new TypeError('Panel host must be an object.');
  for (const key of ['getRig', 'setRig', 'getMesh']) {
    if (typeof host[key] !== 'function') throw new TypeError(`Panel host requires ${key}().`);
  }
  if (!('root' in host) || !('viewport' in host)) {
    throw new TypeError('Panel host requires root and viewport properties.');
  }
  return host;
}
