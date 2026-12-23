// Sculta Gap 7 — Ragdoll generation (G7.27) & animated-to-ragdoll transitions (G7.28).
// Pure, snapshot-safe operations built on physics-contract.mjs and rig-contract.mjs.
// Zero dependencies on editor UI, viewport, MCP, or in-progress Gap 6 modules.

import {
  PHYSICS_CONVENTIONS,
  createBakeSampleContract,
  createSeededRng,
  failResult,
  makePhysicsIssue,
  okResult
} from './physics-contract.mjs';
import {
  invert,
  multiply,
  quatConjugate,
  quatDot,
  quatFromAxisAngle,
  quatIdentity,
  quatInverse,
  quatLength,
  quatMultiply,
  quatNormalize,
  quatRotateVec,
  quatSlerp,
  worldRestMatrices
} from './rig-contract.mjs';

export const RAGDOLL_SCHEMA = 'sculta.ragdoll';
export const RAGDOLL_VERSION = 1;

export const RAGDOLL_STATES = Object.freeze([
  'animation',
  'blending',
  'simulation',
  'recovering'
]);

export const RAGDOLL_ALLOWED_TRANSITIONS = Object.freeze({
  animation: Object.freeze(['blending', 'simulation']),
  blending: Object.freeze(['simulation', 'recovering', 'animation']),
  simulation: Object.freeze(['recovering', 'animation']),
  recovering: Object.freeze(['animation', 'simulation', 'blending'])
});

// ---------- Internal Numeric & Vector Guards ----------

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function assertFiniteVec(v, len, label) {
  if (!Array.isArray(v) || v.length !== len || !v.every(isFiniteNum)) {
    throw new TypeError(`${label} must be an array of ${len} finite numbers.`);
  }
  return v.map(Number);
}

function assertFinitePositive(v, label) {
  if (!isFiniteNum(v) || v <= 0) {
    throw new RangeError(`${label} must be a finite positive number.`);
  }
  return Number(v);
}

function assertFiniteNonNegative(v, label) {
  if (!isFiniteNum(v) || v < 0) {
    throw new RangeError(`${label} must be a finite non-negative number.`);
  }
  return Number(v);
}

function assertUnitQuat(q, label) {
  const arr = assertFiniteVec(q, 4, label);
  const len = quatLength(arr);
  if (!isFiniteNum(len) || len < 1e-8) {
    throw new RangeError(`${label} cannot be a zero-length quaternion.`);
  }
  return [arr[0] / len, arr[1] / len, arr[2] / len, arr[3] / len];
}

function vecAdd(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function vecSub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vecScale(v, s) {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function vecLen(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function vecNormalize(v, fallback = [0, 1, 0]) {
  const l = vecLen(v);
  if (!isFiniteNum(l) || l < 1e-8) return [...fallback];
  return [v[0] / l, v[1] / l, v[2] / l];
}

function vecCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function vecDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function orthogonalUnit(axis) {
  const a = vecNormalize(axis);
  const ref = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  return vecNormalize(vecCross(a, ref), [1, 0, 0]);
}

function quatFromTo(fromDir, toDir) {
  const f = vecNormalize(fromDir, [0, 1, 0]);
  const t = vecNormalize(toDir, [0, 1, 0]);
  const d = Math.max(-1, Math.min(1, vecDot(f, t)));
  if (d > 0.999999) return quatIdentity();
  if (d < -0.999999) {
    const ortho = orthogonalUnit(f);
    return quatFromAxisAngle(ortho, Math.PI);
  }
  const c = vecCross(f, t);
  return quatNormalize([c[0], c[1], c[2], 1 + d]);
}

function matrixExtractPosition(m) {
  return [m[12], m[13], m[14]];
}

function matrixExtractQuaternion(m) {
  const m00 = m[0], m10 = m[1], m20 = m[2];
  const m01 = m[4], m11 = m[5], m21 = m[6];
  const m02 = m[8], m12 = m[9], m22 = m[10];
  // Orthonormalize column lengths before extracting quaternion.
  const sx = Math.hypot(m00, m10, m20) || 1;
  const sy = Math.hypot(m01, m11, m21) || 1;
  const sz = Math.hypot(m02, m12, m22) || 1;
  const r00 = m00 / sx, r10 = m10 / sx, r20 = m20 / sx;
  const r01 = m01 / sy, r11 = m11 / sy, r21 = m21 / sy;
  const r02 = m02 / sz, r12 = m12 / sz, r22 = m22 / sz;
  const trace = r00 + r11 + r22;
  let x, y, z, w;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    w = 0.25 / s;
    x = (r21 - r12) * s;
    y = (r02 - r20) * s;
    z = (r10 - r01) * s;
  } else if (r00 > r11 && r00 > r22) {
    const s = 2.0 * Math.sqrt(1.0 + r00 - r11 - r22);
    w = (r21 - r12) / s;
    x = 0.25 * s;
    y = (r01 + r10) / s;
    z = (r02 + r20) / s;
  } else if (r11 > r22) {
    const s = 2.0 * Math.sqrt(1.0 + r11 - r00 - r22);
    w = (r02 - r20) / s;
    x = (r01 + r10) / s;
    y = 0.25 * s;
    z = (r12 + r21) / s;
  } else {
    const s = 2.0 * Math.sqrt(1.0 + r22 - r00 - r11);
    w = (r10 - r01) / s;
    x = (r02 + r20) / s;
    y = (r12 + r21) / s;
    z = 0.25 * s;
  }
  return quatNormalize([x, y, z, w]);
}

function quatToRotVec(q) {
  let u = quatNormalize(q);
  if (u[3] < 0) u = [-u[0], -u[1], -u[2], -u[3]];
  const sinHalf = Math.hypot(u[0], u[1], u[2]);
  if (sinHalf < 1e-8) return [0, 0, 0];
  const angle = 2 * Math.atan2(sinHalf, Math.max(-1, Math.min(1, u[3])));
  const scale = angle / sinHalf;
  return [u[0] * scale, u[1] * scale, u[2] * scale];
}

function rotVecToQuat(v) {
  const angle = vecLen(v);
  if (angle < 1e-8) return quatIdentity();
  return quatFromAxisAngle([v[0] / angle, v[1] / angle, v[2] / angle], angle);
}

function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function canonicalPairKey(a, b) {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

function cloneTrs(tr = {}) {
  const p = assertFiniteVec(tr.position ?? [0, 0, 0], 3, 'TRS.position');
  const q = assertUnitQuat(tr.quaternion ?? [0, 0, 0, 1], 'TRS.quaternion');
  const s = assertFiniteVec(tr.scale ?? [1, 1, 1], 3, 'TRS.scale');
  return { position: p, quaternion: q, scale: s };
}

// ---------- Anatomical Classification & Limits ----------

const ANATOMICAL_PROFILES = Object.freeze({
  pelvis:   { massWeight: 2.0,  radiusRatio: 0.36, preferShape: 'box',     jointType: 'coneTwist', swing1: 0.40, swing2: 0.35, twist: 0.35 },
  torso:    { massWeight: 1.8,  radiusRatio: 0.34, preferShape: 'capsule', jointType: 'coneTwist', swing1: 0.45, swing2: 0.35, twist: 0.35 },
  abdomen:  { massWeight: 1.4,  radiusRatio: 0.42, preferShape: 'box',     jointType: 'coneTwist', swing1: 0.35, swing2: 0.30, twist: 0.25 },
  neck:     { massWeight: 0.4,  radiusRatio: 0.28, preferShape: 'capsule', jointType: 'coneTwist', swing1: 0.65, swing2: 0.55, twist: 0.65 },
  head:     { massWeight: 0.85, radiusRatio: 0.46, preferShape: 'capsule', jointType: 'coneTwist', swing1: 0.55, swing2: 0.45, twist: 0.55 },
  shoulder: { massWeight: 0.85, radiusRatio: 0.19, preferShape: 'capsule', jointType: 'coneTwist', swing1: 1.45, swing2: 1.15, twist: 1.05 },
  elbow:    { massWeight: 0.55, radiusRatio: 0.16, preferShape: 'capsule', jointType: 'hinge',     hingeMin: 0.0,  hingeMax: 2.45 },
  hand:     { massWeight: 0.25, radiusRatio: 0.22, preferShape: 'box',     jointType: 'coneTwist', swing1: 0.60, swing2: 0.45, twist: 0.30 },
  hip:      { massWeight: 1.1,  radiusRatio: 0.22, preferShape: 'capsule', jointType: 'coneTwist', swing1: 1.25, swing2: 0.95, twist: 0.65 },
  knee:     { massWeight: 0.7,  radiusRatio: 0.17, preferShape: 'capsule', jointType: 'hinge',     hingeMin: 0.0,  hingeMax: 2.35 },
  foot:     { massWeight: 0.28, radiusRatio: 0.20, preferShape: 'box',     jointType: 'coneTwist', swing1: 0.55, swing2: 0.40, twist: 0.30 },
  coxa:     { massWeight: 0.42, radiusRatio: 0.13, preferShape: 'capsule', jointType: 'coneTwist', swing1: 1.10, swing2: 0.85, twist: 0.45 },
  femur:    { massWeight: 0.32, radiusRatio: 0.10, preferShape: 'capsule', jointType: 'hinge',     hingeMin: -0.2, hingeMax: 1.85 },
  wing:     { massWeight: 0.32, radiusRatio: 0.10, preferShape: 'capsule', jointType: 'coneTwist', swing1: 1.20, swing2: 0.85, twist: 0.40 },
  tail:     { massWeight: 0.20, radiusRatio: 0.16, preferShape: 'capsule', jointType: 'coneTwist', swing1: 0.75, swing2: 0.75, twist: 0.35 },
  default:  { massWeight: 0.50, radiusRatio: 0.18, preferShape: 'capsule', jointType: 'coneTwist', swing1: 0.85, swing2: 0.85, twist: 0.45 }
});

export function classifyBoneAnatomy(bone) {
  const key = `${bone?.id ?? ''} ${bone?.name ?? ''}`.toLowerCase();
  if (/(pelvis|hips?\b|root\b|body\b)/.test(key) && !/(hip\.(l|r)|_hip)/.test(key)) return 'pelvis';
  if (/(abdomen)/.test(key)) return 'abdomen';
  if (/(spine|chest|torso)/.test(key)) return 'torso';
  if (/(neck)/.test(key)) return 'neck';
  if (/(head)/.test(key)) return 'head';
  if (/(wing)/.test(key)) return 'wing';
  if (/(tail)/.test(key)) return 'tail';
  if (/(coxa)/.test(key)) return 'coxa';
  if (/(femur)/.test(key)) return 'femur';
  if (/(elbow|_el\b|forearm|arm\.(l|r)|arm[0-9]+_el)/.test(key)) return 'elbow';
  if (/(shoulder|_sh\b|upperarm|arm[0-9]+_sh)/.test(key)) return 'shoulder';
  if (/(hand|wrist|_ha\b)/.test(key)) return 'hand';
  if (/(knee|shin|leg\.(l|r))/.test(key)) return 'knee';
  if (/(hip\.(l|r)|_hip|thigh)/.test(key)) return 'hip';
  if (/(foot|ankle|paw|claw)/.test(key)) return 'foot';
  return 'default';
}

function computeInertiaDiagonal(mass, collider) {
  if (collider.shape === 'box') {
    const [hx, hy, hz] = collider.size;
    const wx = 2 * hx, wy = 2 * hy, wz = 2 * hz;
    const k = mass / 12;
    return [
      Math.max(1e-5, k * (wy * wy + wz * wz)),
      Math.max(1e-5, k * (wx * wx + wz * wz)),
      Math.max(1e-5, k * (wx * wx + wy * wy))
    ];
  }
  // Capsule aligned along local +Y: cylinder + hemisphere approximation.
  const r = collider.radius;
  const h = Math.max(0.02, collider.halfHeight * 2);
  const iAxial = Math.max(1e-5, 0.5 * mass * r * r);
  const iTrans = Math.max(1e-5, (mass / 12) * (3 * r * r + h * h) + 0.1 * mass * r * r);
  return [iTrans, iAxial, iTrans];
}

export function computeRagdollTopologyHash(boneIds, parentMap) {
  const parts = boneIds.map((id) => `${id}:${parentMap[id] ?? ''}`);
  return fnv1aHex(parts.join('|'));
}

// ---------- G7.27: Ragdoll Generation from Skeletons ----------

function validateRigInput(rig) {
  if (!isPlainObject(rig) || !Array.isArray(rig.bones) || rig.bones.length === 0) {
    throw new TypeError('A valid rig object with a non-empty bones array is required.');
  }
  const seen = new Set();
  for (let i = 0; i < rig.bones.length; i++) {
    const b = rig.bones[i];
    if (!isPlainObject(b) || typeof b.id !== 'string' || !b.id.trim()) {
      throw new TypeError(`rig.bones[${i}] must have a non-empty string id.`);
    }
    if (seen.has(b.id)) {
      throw new RangeError(`Duplicate bone id "${b.id}" in rig.`);
    }
    seen.add(b.id);
    if (b.parentId !== null && b.parentId !== undefined && typeof b.parentId !== 'string') {
      throw new TypeError(`rig.bones[${i}].parentId must be null or a string.`);
    }
    const tr = b.restTransform ?? b;
    cloneTrs(tr);
  }
  for (const b of rig.bones) {
    if (b.parentId && !seen.has(b.parentId)) {
      throw new RangeError(`Bone "${b.id}" references missing parentId "${b.parentId}".`);
    }
  }
}

export function generateRagdollFromRig(rig, options = {}) {
  if (!isPlainObject(options)) throw new TypeError('options must be a plain object.');
  validateRigInput(rig);

  const seed = options.seed === undefined ? 1337 : (Number(options.seed) >>> 0);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer.');
  }
  const totalMass = options.totalMass === undefined ? 70 : assertFinitePositive(options.totalMass, 'totalMass');
  const colliderFit = options.colliderFit ?? 'auto';
  if (!['auto', 'capsule', 'box'].includes(colliderFit)) {
    throw new RangeError(`Invalid colliderFit "${String(colliderFit)}".`);
  }
  const collisionGroup = options.collisionGroup === undefined ? 1 : Number(options.collisionGroup);
  if (!Number.isInteger(collisionGroup) || collisionGroup < 0 || collisionGroup > 31) {
    throw new RangeError('collisionGroup must be an integer in [0, 31].');
  }
  const friction = options.friction === undefined ? 0.6 : assertFiniteNonNegative(options.friction, 'friction');
  const restitution = options.restitution === undefined ? 0.05 : assertFiniteNonNegative(options.restitution, 'restitution');
  if (restitution > 1) throw new RangeError('restitution must be in [0, 1].');
  const linearDamping = options.linearDamping === undefined ? 0.05 : assertFiniteNonNegative(options.linearDamping, 'linearDamping');
  const angularDamping = options.angularDamping === undefined ? 0.1 : assertFiniteNonNegative(options.angularDamping, 'angularDamping');
  const excludeGrandparents = Boolean(options.excludeGrandparents);
  const excludeCloseSiblings = options.excludeCloseSiblings === undefined ? true : Boolean(options.excludeCloseSiblings);
  const massOverrides = isPlainObject(options.massOverrides) ? options.massOverrides : {};
  const jointOverrides = isPlainObject(options.jointOverrides) ? options.jointOverrides : {};

  // Deterministic PRNG reserved for future subtle jitter/sampling hooks; unused for structural layout.
  createSeededRng(seed);

  const bones = rig.bones;
  const boneIds = bones.map((b) => b.id);
  const boneById = new Map(bones.map((b) => [b.id, b]));
  const indexById = new Map(bones.map((b, i) => [b.id, i]));
  const childrenById = new Map(bones.map((b) => [b.id, []]));
  const parentMap = {};
  const restTransforms = {};

  for (const b of bones) {
    const pid = b.parentId ?? null;
    parentMap[b.id] = pid;
    if (pid) childrenById.get(pid).push(b.id);
    restTransforms[b.id] = cloneTrs(b.restTransform ?? b);
  }

  const worldMatrices = worldRestMatrices(rig);
  const worldPositions = new Map();
  const worldQuats = new Map();
  for (let i = 0; i < bones.length; i++) {
    worldPositions.set(bones[i].id, matrixExtractPosition(worldMatrices[i]));
    worldQuats.set(bones[i].id, matrixExtractQuaternion(worldMatrices[i]));
  }

  // First pass: fit colliders and raw mass weights.
  const rawBodies = [];
  let rawWeightSum = 0;
  let fixedOverrideMassSum = 0;

  for (const b of bones) {
    const anatClass = classifyBoneAnatomy(b);
    const profile = ANATOMICAL_PROFILES[anatClass];
    const pWorld = worldPositions.get(b.id);
    const qWorld = worldQuats.get(b.id);
    const childIds = childrenById.get(b.id);

    // Derive segment vector in world space.
    let segWorld = [0, 0.2, 0];
    let isLeaf = false;
    if (childIds.length > 0) {
      let sx = 0, sy = 0, sz = 0;
      for (const cid of childIds) {
        const d = vecSub(worldPositions.get(cid), pWorld);
        sx += d[0]; sy += d[1]; sz += d[2];
      }
      segWorld = [sx / childIds.length, sy / childIds.length, sz / childIds.length];
      if (vecLen(segWorld) < 0.04) {
        // Fallback to first non-degenerate child.
        for (const cid of childIds) {
          const d = vecSub(worldPositions.get(cid), pWorld);
          if (vecLen(d) >= 0.04) {
            segWorld = d;
            break;
          }
        }
      }
    } else if (parentMap[b.id]) {
      isLeaf = true;
      const d = vecSub(pWorld, worldPositions.get(parentMap[b.id]));
      segWorld = vecScale(d, 0.55);
    }

    const segLen = Math.max(0.06, Math.min(2.5, vecLen(segWorld) || 0.16));
    const segDirWorld = vecNormalize(segWorld, [0, 1, 0]);
    const qWorldInv = quatInverse(qWorld);
    const segDirLocal = quatRotateVec(qWorldInv, segDirWorld);
    const shape = colliderFit === 'auto' ? profile.preferShape : colliderFit;

    const baseRadius = Math.max(0.025, Math.min(0.32, segLen * profile.radiusRatio));
    let collider;
    if (shape === 'box') {
      const hx = baseRadius;
      const hy = Math.max(0.025, segLen * 0.45);
      const hz = baseRadius * (anatClass === 'pelvis' || anatClass === 'abdomen' ? 1.1 : 0.9);
      collider = {
        shape: 'box',
        size: [hx, hy, hz],
        radius: Math.max(hx, hy, hz),
        halfHeight: hy,
        length: hy * 2,
        localOffset: vecScale(segDirLocal, isLeaf ? segLen * 0.25 : segLen * 0.5),
        orientation: quatFromTo([0, 1, 0], segDirLocal)
      };
    } else {
      const halfHeight = Math.max(0.02, segLen * 0.5 - baseRadius * 0.35);
      collider = {
        shape: 'capsule',
        size: [baseRadius, halfHeight],
        radius: baseRadius,
        halfHeight,
        length: halfHeight * 2 + baseRadius * 2,
        localOffset: vecScale(segDirLocal, isLeaf ? segLen * 0.25 : segLen * 0.5),
        orientation: quatFromTo([0, 1, 0], segDirLocal)
      };
    }

    const hasOverride = Object.prototype.hasOwnProperty.call(massOverrides, b.id);
    const overrideMass = hasOverride ? assertFinitePositive(massOverrides[b.id], `massOverrides.${b.id}`) : null;
    const rawVolumeFactor = Math.max(0.08, Math.pow(segLen, 0.75) * Math.pow(baseRadius + 0.05, 1.25));
    const rawWeight = profile.massWeight * rawVolumeFactor;

    if (overrideMass !== null) {
      fixedOverrideMassSum += overrideMass;
    } else {
      rawWeightSum += rawWeight;
    }

    rawBodies.push({
      bone: b,
      anatClass,
      collider,
      segLen,
      segDirWorld,
      segDirLocal,
      pWorld,
      qWorld,
      overrideMass,
      rawWeight
    });
  }

  // Normalize non-overridden masses so totalMass matches requested mass.
  const remainingMass = Math.max(0.001, totalMass - fixedOverrideMassSum);
  const bodies = [];
  let minMass = Infinity;
  let maxMass = -Infinity;
  let computedTotalMass = 0;

  for (const rb of rawBodies) {
    const mass = rb.overrideMass !== null
      ? rb.overrideMass
      : Math.max(0.05, (remainingMass * rb.rawWeight) / (rawWeightSum || 1));
    const inertia = computeInertiaDiagonal(mass, rb.collider);
    minMass = Math.min(minMass, mass);
    maxMass = Math.max(maxMass, mass);
    computedTotalMass += mass;

    bodies.push({
      id: `rd_body_${rb.bone.id}`,
      boneId: rb.bone.id,
      name: rb.bone.name ?? rb.bone.id,
      parentId: parentMap[rb.bone.id],
      anatomicalClass: rb.anatClass,
      mass,
      inertia,
      collider: rb.collider,
      restLocal: cloneTrs(restTransforms[rb.bone.id]),
      restWorld: {
        position: [...rb.pWorld],
        quaternion: [...rb.qWorld],
        scale: [...restTransforms[rb.bone.id].scale]
      },
      collisionGroup,
      collisionMask: 0xffffffff,
      friction,
      restitution,
      linearDamping,
      angularDamping
    });
  }

  // Second pass: parent-child joints with anatomical limits.
  const bodyByBoneId = new Map(bodies.map((b) => [b.boneId, b]));
  const joints = [];
  let coneTwistCount = 0;
  let hingeCount = 0;

  for (const body of bodies) {
    if (!body.parentId) continue;
    const parentBody = bodyByBoneId.get(body.parentId);
    const profile = ANATOMICAL_PROFILES[body.anatomicalClass];
    const override = isPlainObject(jointOverrides[body.boneId]) ? jointOverrides[body.boneId] : null;
    const type = override?.type ?? profile.jointType;
    if (type !== 'coneTwist' && type !== 'hinge') {
      throw new RangeError(`Unsupported ragdoll joint type "${String(type)}" for bone "${body.boneId}".`);
    }

    const parentWorldMat = worldMatrices[indexById.get(body.parentId)];
    const parentWorldInv = invert(parentWorldMat);
    const anchorWorld = [...body.restWorld.position];
    const a = anchorWorld;
    const anchorParentLocal = [
      parentWorldInv[0] * a[0] + parentWorldInv[4] * a[1] + parentWorldInv[8] * a[2] + parentWorldInv[12],
      parentWorldInv[1] * a[0] + parentWorldInv[5] * a[1] + parentWorldInv[9] * a[2] + parentWorldInv[13],
      parentWorldInv[2] * a[0] + parentWorldInv[6] * a[1] + parentWorldInv[10] * a[2] + parentWorldInv[14]
    ];

    const segAxis = override?.axis
      ? vecNormalize(assertFiniteVec(override.axis, 3, `jointOverrides.${body.boneId}.axis`))
      : (type === 'hinge' ? [1, 0, 0] : vecNormalize(vecSub(body.restWorld.position, parentBody.restWorld.position), [0, 1, 0]));
    const normal = orthogonalUnit(segAxis);

    const joint = {
      id: `rd_joint_${body.boneId}`,
      type,
      parentBoneId: body.parentId,
      childBoneId: body.boneId,
      parentBodyId: parentBody.id,
      childBodyId: body.id,
      anchorWorld,
      anchorParentLocal,
      anchorChildLocal: [0, 0, 0],
      axis: segAxis,
      normal,
      restLength: Math.max(0.01, vecLen(vecSub(body.restWorld.position, parentBody.restWorld.position))),
      stiffness: override?.stiffness !== undefined ? assertFiniteNonNegative(override.stiffness, 'joint.stiffness') : 0.85,
      damping: override?.damping !== undefined ? assertFiniteNonNegative(override.damping, 'joint.damping') : 0.25
    };

    if (type === 'hinge') {
      joint.limits = {
        min: override?.hingeMin !== undefined ? assertFiniteNumOrThrow(override.hingeMin, 'hingeMin') : (profile.hingeMin ?? 0),
        max: override?.hingeMax !== undefined ? assertFiniteNumOrThrow(override.hingeMax, 'hingeMax') : (profile.hingeMax ?? 2.2)
      };
      if (joint.limits.min > joint.limits.max) {
        throw new RangeError(`Hinge limits invalid for "${body.boneId}": min > max.`);
      }
      hingeCount++;
    } else {
      joint.limits = {
        swing1: override?.swingLimit ?? profile.swing1 ?? 0.85,
        swing2: override?.swingLimit ?? profile.swing2 ?? 0.85,
        twist: override?.twistLimit ?? profile.twist ?? 0.45
      };
      for (const k of ['swing1', 'swing2', 'twist']) {
        assertFiniteNonNegative(joint.limits[k], `joint.limits.${k}`);
        if (joint.limits[k] > Math.PI) {
          throw new RangeError(`coneTwist limit ${k} for "${body.boneId}" must be <= PI.`);
        }
      }
      coneTwistCount++;
    }

    joints.push(joint);
  }

  // Third pass: adjacent-bone collision filtering.
  const excludedSet = new Set();
  const adjacentPairs = [];
  const overlapPairs = [];

  const addExcluded = (a, b, bucket) => {
    if (!a || !b || a === b) return;
    const key = canonicalPairKey(a, b);
    if (!excludedSet.has(key)) {
      excludedSet.add(key);
      const pair = a < b ? [a, b] : [b, a];
      bucket.push(pair);
    }
  };

  // Direct parent-child always excluded.
  for (const b of bodies) {
    if (b.parentId) addExcluded(b.parentId, b.boneId, adjacentPairs);
    if (excludeGrandparents && b.parentId && parentMap[b.parentId]) {
      addExcluded(parentMap[b.parentId], b.boneId, adjacentPairs);
    }
  }

  // Close siblings sharing same parent excluded to prevent rest-pose interpenetration explosions.
  if (excludeCloseSiblings) {
    for (const childIds of childrenById.values()) {
      for (let i = 0; i < childIds.length; i++) {
        const bi = bodyByBoneId.get(childIds[i]);
        for (let j = i + 1; j < childIds.length; j++) {
          const bj = bodyByBoneId.get(childIds[j]);
          const dist = vecLen(vecSub(bi.restWorld.position, bj.restWorld.position));
          if (dist < (bi.collider.radius + bj.collider.radius) * 1.15) {
            addExcluded(bi.boneId, bj.boneId, overlapPairs);
          }
        }
      }
    }
  }

  const excludedPairs = [...adjacentPairs, ...overlapPairs].sort((p, q) =>
    p[0] === q[0] ? p[1].localeCompare(q[1]) : p[0].localeCompare(q[0])
  );

  const capsuleCount = bodies.filter((b) => b.collider.shape === 'capsule').length;
  const boxCount = bodies.filter((b) => b.collider.shape === 'box').length;
  const topologyHash = computeRagdollTopologyHash(boneIds, parentMap);

  return {
    schema: RAGDOLL_SCHEMA,
    version: RAGDOLL_VERSION,
    name: rig.name ?? 'ragdoll',
    seed,
    topologyHash,
    boneIds,
    parentMap,
    restTransforms,
    bodies,
    joints,
    collisionFilters: {
      excludedPairs,
      adjacentPairs,
      overlapPairs,
      pairCount: excludedPairs.length
    },
    totalMass: computedTotalMass,
    metrics: {
      bodyCount: bodies.length,
      jointCount: joints.length,
      coneTwistCount,
      hingeCount,
      capsuleCount,
      boxCount,
      excludedPairCount: excludedPairs.length,
      totalMass: computedTotalMass,
      minMass: minMass === Infinity ? 0 : minMass,
      maxMass: maxMass === -Infinity ? 0 : maxMass
    }
  };
}

function assertFiniteNumOrThrow(v, label) {
  if (!isFiniteNum(v)) throw new TypeError(`${label} must be a finite number.`);
  return Number(v);
}

export function shouldBodiesCollide(ragdoll, boneIdA, boneIdB) {
  if (!ragdoll || !boneIdA || !boneIdB || boneIdA === boneIdB) return false;
  const bodyA = ragdoll.bodies.find((b) => b.boneId === boneIdA);
  const bodyB = ragdoll.bodies.find((b) => b.boneId === boneIdB);
  if (!bodyA || !bodyB) return false;
  const groupBitA = 1 << bodyA.collisionGroup;
  const groupBitB = 1 << bodyB.collisionGroup;
  if ((bodyA.collisionMask & groupBitB) === 0 || (bodyB.collisionMask & groupBitA) === 0) return false;
  const targetA = boneIdA < boneIdB ? boneIdA : boneIdB;
  const targetB = boneIdA < boneIdB ? boneIdB : boneIdA;
  for (const [x, y] of ragdoll.collisionFilters.excludedPairs) {
    if (x === targetA && y === targetB) return false;
  }
  return true;
}

export function validateRagdoll(ragdoll) {
  const issues = [];
  if (!isPlainObject(ragdoll)) {
    return failResult([makePhysicsIssue('RAGDOLL_NOT_OBJECT', 'error', 'Ragdoll must be a plain object.')]);
  }
  if (ragdoll.schema !== RAGDOLL_SCHEMA) {
    issues.push(makePhysicsIssue('RAGDOLL_SCHEMA', 'error', `Expected schema "${RAGDOLL_SCHEMA}".`));
  }
  if (ragdoll.version !== RAGDOLL_VERSION) {
    issues.push(makePhysicsIssue('RAGDOLL_VERSION', 'error', `Unsupported ragdoll version: ${String(ragdoll.version)}.`));
  }
  if (!Array.isArray(ragdoll.bodies) || ragdoll.bodies.length === 0) {
    issues.push(makePhysicsIssue('RAGDOLL_EMPTY', 'error', 'Ragdoll must contain at least one body.'));
    return failResult(issues, null);
  }
  const seenBones = new Set();
  for (const b of ragdoll.bodies) {
    if (!b.boneId || seenBones.has(b.boneId)) {
      issues.push(makePhysicsIssue('RAGDOLL_DUP_BONE', 'error', `Duplicate or missing boneId "${String(b.boneId)}".`, { id: b.boneId }));
    }
    seenBones.add(b.boneId);
    if (!isFiniteNum(b.mass) || b.mass <= 0) {
      issues.push(makePhysicsIssue('RAGDOLL_MASS', 'error', `Body "${b.id}" mass must be finite and > 0.`, { id: b.id }));
    }
    if (!Array.isArray(b.inertia) || b.inertia.length !== 3 || b.inertia.some((v) => !isFiniteNum(v) || v <= 0)) {
      issues.push(makePhysicsIssue('RAGDOLL_INERTIA', 'error', `Body "${b.id}" inertia must be 3 positive finite numbers.`, { id: b.id }));
    }
    if (!b.collider || !['capsule', 'box'].includes(b.collider.shape)) {
      issues.push(makePhysicsIssue('RAGDOLL_COLLIDER', 'error', `Body "${b.id}" has unsupported collider shape.`, { id: b.id }));
    } else if (!Array.isArray(b.collider.size) || b.collider.size.some((v) => !isFiniteNum(v) || v <= 0)) {
      issues.push(makePhysicsIssue('RAGDOLL_COLLIDER_SIZE', 'error', `Body "${b.id}" collider size must be positive and finite.`, { id: b.id }));
    }
  }
  for (const j of (ragdoll.joints ?? [])) {
    if (!seenBones.has(j.parentBoneId) || !seenBones.has(j.childBoneId)) {
      issues.push(makePhysicsIssue('RAGDOLL_JOINT_BONE', 'error', `Joint "${j.id}" references missing bone.`, { id: j.id }));
    }
    if (j.type !== 'coneTwist' && j.type !== 'hinge') {
      issues.push(makePhysicsIssue('RAGDOLL_JOINT_TYPE', 'error', `Joint "${j.id}" has invalid type "${String(j.type)}".`, { id: j.id }));
    }
  }
  const hasErrors = issues.some((it) => it.severity === 'error');
  return hasErrors ? failResult(issues, null) : okResult(ragdoll, issues);
}

export function ragdollToPhysicsSceneFragment(ragdoll) {
  const res = validateRagdoll(ragdoll);
  if (!res.ok) throw new RangeError(res.issues[0]?.message ?? 'Invalid ragdoll.');
  return {
    bodies: ragdoll.bodies.map((b) => ({
      id: b.id,
      boneId: b.boneId,
      mode: 'dynamic',
      mass: b.mass,
      inertia: [...b.inertia],
      friction: b.friction,
      restitution: b.restitution,
      linearDamping: b.linearDamping,
      angularDamping: b.angularDamping,
      position: [...b.restWorld.position],
      quaternion: [...b.restWorld.quaternion],
      collisionGroup: b.collisionGroup,
      collisionMask: b.collisionMask
    })),
    colliders: ragdoll.bodies.map((b) => ({
      id: `rd_col_${b.boneId}`,
      bodyId: b.id,
      shape: b.collider.shape,
      size: [...b.collider.size],
      localOffset: [...b.collider.localOffset],
      orientation: [...b.collider.orientation]
    })),
    constraints: ragdoll.joints.map((j) => ({
      id: j.id,
      kind: j.type,
      bodyA: j.parentBodyId,
      bodyB: j.childBodyId,
      anchor: [...j.anchorWorld],
      axis: [...j.axis],
      normal: [...j.normal],
      limits: structuredClone(j.limits)
    })),
    ragdolls: [{
      id: `ragdoll_${ragdoll.name}`,
      topologyHash: ragdoll.topologyHash,
      boneIds: [...ragdoll.boneIds],
      excludedPairs: structuredClone(ragdoll.collisionFilters.excludedPairs),
      totalMass: ragdoll.totalMass
    }]
  };
}

// ---------- G7.28: Single Transform Writer Ownership ----------

export function getBoneWriterOwnership(ragdoll, state) {
  if (!RAGDOLL_STATES.includes(state)) {
    throw new RangeError(`Invalid ragdoll state "${String(state)}".`);
  }
  const writer = state === 'animation'
    ? 'animation'
    : state === 'simulation'
      ? 'simulation'
      : 'blended';
  const ownership = {};
  for (const id of ragdoll.boneIds) {
    ownership[id] = writer;
  }
  return ownership;
}

export function assertSingleTransformWriter(ownershipMap, boneIds = null) {
  if (!isPlainObject(ownershipMap)) {
    throw new TypeError('ownershipMap must be a plain object keyed by boneId.');
  }
  const validWriters = new Set(['animation', 'simulation', 'blended']);
  const keys = boneIds ?? Object.keys(ownershipMap);
  for (const id of keys) {
    const val = ownershipMap[id];
    if (Array.isArray(val)) {
      throw new RangeError(`Competing transform writers detected on bone "${id}": ${JSON.stringify(val)}.`);
    }
    if (!validWriters.has(val)) {
      throw new RangeError(`Invalid transform writer "${String(val)}" on bone "${id}".`);
    }
  }
  return true;
}

// ---------- G7.28: Pose Matching & PD Spring Active Ragdoll ----------

export function computePoseMatchVelocities(prevPoseWorld, currPoseWorld, dt, options = {}) {
  if (!isPlainObject(prevPoseWorld) || !isPlainObject(currPoseWorld)) {
    throw new TypeError('prevPoseWorld and currPoseWorld must be plain objects keyed by boneId.');
  }
  const stepDt = assertFinitePositive(dt, 'dt');
  const maxLinearSpeed = options.maxLinearSpeed === undefined ? 50 : assertFinitePositive(options.maxLinearSpeed, 'maxLinearSpeed');
  const maxAngularSpeed = options.maxAngularSpeed === undefined ? 40 : assertFinitePositive(options.maxAngularSpeed, 'maxAngularSpeed');

  const out = {};
  for (const boneId of Object.keys(currPoseWorld)) {
    const prev = prevPoseWorld[boneId];
    const curr = currPoseWorld[boneId];
    if (!prev || !curr) continue;

    const p0 = assertFiniteVec(prev.position, 3, `prevPoseWorld.${boneId}.position`);
    const p1 = assertFiniteVec(curr.position, 3, `currPoseWorld.${boneId}.position`);
    const q0 = assertUnitQuat(prev.quaternion, `prevPoseWorld.${boneId}.quaternion`);
    const q1 = assertUnitQuat(curr.quaternion, `currPoseWorld.${boneId}.quaternion`);

    let linVel = vecScale(vecSub(p1, p0), 1 / stepDt);
    const linSpeed = vecLen(linVel);
    if (linSpeed > maxLinearSpeed) {
      linVel = vecScale(linVel, maxLinearSpeed / linSpeed);
    }

    const qDelta = quatNormalize(quatMultiply(q1, quatInverse(q0)));
    let angVel = vecScale(quatToRotVec(qDelta), 1 / stepDt);
    const angSpeed = vecLen(angVel);
    if (angSpeed > maxAngularSpeed) {
      angVel = vecScale(angVel, maxAngularSpeed / angSpeed);
    }

    out[boneId] = { linear: linVel, angular: angVel };
  }
  return out;
}

export function computePdTorque(currentQuat, targetQuat, currentAngVel, params = {}) {
  const qCurr = assertUnitQuat(currentQuat, 'currentQuat');
  const qTarg = assertUnitQuat(targetQuat, 'targetQuat');
  const omega = assertFiniteVec(currentAngVel ?? [0, 0, 0], 3, 'currentAngVel');
  const stiffness = params.stiffness === undefined ? 120 : assertFiniteNonNegative(params.stiffness, 'stiffness');
  const damping = params.damping === undefined ? 18 : assertFiniteNonNegative(params.damping, 'damping');
  const maxTorque = params.maxTorque === undefined ? 200 : assertFinitePositive(params.maxTorque, 'maxTorque');

  const qErr = quatNormalize(quatMultiply(qTarg, quatConjugate(qCurr)));
  const errVec = quatToRotVec(qErr);
  let torque = vecSub(vecScale(errVec, stiffness), vecScale(omega, damping));
  const mag = vecLen(torque);
  if (mag > maxTorque) {
    torque = vecScale(torque, maxTorque / mag);
  }
  return torque;
}

export function blendPoses(animPoseLocal, simPoseLocal, blendWeight, ragdoll) {
  if (!isFiniteNum(blendWeight)) throw new TypeError('blendWeight must be a finite number.');
  const w = Math.max(0, Math.min(1, blendWeight));
  const boneIds = ragdoll?.boneIds ?? Object.keys(animPoseLocal);
  const out = {};

  for (const boneId of boneIds) {
    const a = animPoseLocal[boneId];
    const s = simPoseLocal[boneId];
    if (!a && !s) continue;
    if (!a) {
      out[boneId] = cloneTrs(s);
      continue;
    }
    if (!s) {
      out[boneId] = cloneTrs(a);
      continue;
    }
    const ta = cloneTrs(a);
    const ts = cloneTrs(s);
    out[boneId] = {
      position: [
        ta.position[0] + (ts.position[0] - ta.position[0]) * w,
        ta.position[1] + (ts.position[1] - ta.position[1]) * w,
        ta.position[2] + (ts.position[2] - ta.position[2]) * w
      ],
      quaternion: quatSlerp(ta.quaternion, ts.quaternion, w),
      scale: [
        ta.scale[0] + (ts.scale[0] - ta.scale[0]) * w,
        ta.scale[1] + (ts.scale[1] - ta.scale[1]) * w,
        ta.scale[2] + (ts.scale[2] - ta.scale[2]) * w
      ]
    };
  }
  return out;
}

// ---------- Forward Kinematics Helper ----------

export function localPoseToWorldPose(ragdoll, localPose) {
  const cache = new Map();
  const compute = (id) => {
    if (cache.has(id)) return cache.get(id);
    const tr = cloneTrs(localPose[id] ?? ragdoll.restTransforms[id]);
    const pid = ragdoll.parentMap[id];
    if (!pid) {
      cache.set(id, tr);
      return tr;
    }
    const pw = compute(pid);
    const rotated = quatRotateVec(pw.quaternion, [
      tr.position[0] * pw.scale[0],
      tr.position[1] * pw.scale[1],
      tr.position[2] * pw.scale[2]
    ]);
    const world = {
      position: vecAdd(pw.position, rotated),
      quaternion: quatNormalize(quatMultiply(pw.quaternion, tr.quaternion)),
      scale: [pw.scale[0] * tr.scale[0], pw.scale[1] * tr.scale[1], pw.scale[2] * tr.scale[2]]
    };
    cache.set(id, world);
    return world;
  };
  const out = {};
  for (const id of ragdoll.boneIds) out[id] = compute(id);
  return out;
}

export function worldPoseToLocalPose(ragdoll, worldPose) {
  const out = {};
  for (const id of ragdoll.boneIds) {
    const w = cloneTrs(worldPose[id]);
    const pid = ragdoll.parentMap[id];
    if (!pid || !worldPose[pid]) {
      out[id] = w;
      continue;
    }
    const pw = cloneTrs(worldPose[pid]);
    const pInvQ = quatInverse(pw.quaternion);
    const relP = quatRotateVec(pInvQ, vecSub(w.position, pw.position));
    out[id] = {
      position: [
        pw.scale[0] !== 0 ? relP[0] / pw.scale[0] : 0,
        pw.scale[1] !== 0 ? relP[1] / pw.scale[1] : 0,
        pw.scale[2] !== 0 ? relP[2] / pw.scale[2] : 0
      ],
      quaternion: quatNormalize(quatMultiply(pInvQ, w.quaternion)),
      scale: [
        pw.scale[0] !== 0 ? w.scale[0] / pw.scale[0] : 1,
        pw.scale[1] !== 0 ? w.scale[1] / pw.scale[1] : 1,
        pw.scale[2] !== 0 ? w.scale[2] / pw.scale[2] : 1
      ]
    };
  }
  return out;
}

// ---------- G7.28: Mock Gap 6 Timeline Adapter ----------

export function createTimelineAdapter(ragdoll, options = {}) {
  const duration = options.duration === undefined ? 2.0 : assertFinitePositive(options.duration, 'duration');
  const fps = options.fps === undefined ? 30 : assertFinitePositive(options.fps, 'fps');
  const sampler = typeof options.sampler === 'function' ? options.sampler : null;
  const rootVelocity = options.rootVelocity
    ? assertFiniteVec(options.rootVelocity, 3, 'rootVelocity')
    : [0, 0, 0];

  function samplePoseAtTime(timeSec) {
    if (!isFiniteNum(timeSec)) throw new TypeError('timeSec must be a finite number.');
    const t = Math.max(0, Math.min(duration, timeSec));
    if (sampler) {
      const raw = sampler(t, ragdoll);
      const out = {};
      for (const id of ragdoll.boneIds) {
        out[id] = cloneTrs(raw?.[id] ?? ragdoll.restTransforms[id]);
      }
      return out;
    }
    // Deterministic procedural motion fallback for standalone testing.
    const out = {};
    for (let i = 0; i < ragdoll.boneIds.length; i++) {
      const id = ragdoll.boneIds[i];
      const base = cloneTrs(ragdoll.restTransforms[id]);
      if (!ragdoll.parentMap[id]) {
        base.position = vecAdd(base.position, vecScale(rootVelocity, t));
        base.quaternion = quatNormalize(quatMultiply(base.quaternion, quatFromAxisAngle([0, 1, 0], Math.sin(t * 2) * 0.1)));
      } else {
        const phase = t * 3 + i * 0.35;
        base.quaternion = quatNormalize(quatMultiply(base.quaternion, quatFromAxisAngle([1, 0, 0], Math.sin(phase) * 0.12)));
      }
      out[id] = base;
    }
    return out;
  }

  function sampleWorldPoseAtTime(timeSec) {
    return localPoseToWorldPose(ragdoll, samplePoseAtTime(timeSec));
  }

  function sampleVelocityFrame(timeSec, dt = 1 / fps) {
    const stepDt = assertFinitePositive(dt, 'dt');
    const prev = sampleWorldPoseAtTime(Math.max(0, timeSec - stepDt));
    const curr = sampleWorldPoseAtTime(timeSec);
    return computePoseMatchVelocities(prev, curr, stepDt);
  }

  return {
    schema: 'sculta.gap6-timeline-adapter',
    version: 1,
    getDuration: () => duration,
    getFps: () => fps,
    getBoneIds: () => [...ragdoll.boneIds],
    samplePoseAtTime,
    sampleWorldPoseAtTime,
    sampleVelocityFrame
  };
}

// ---------- G7.28: State Machine Controller ----------

function defaultSimStep(state, ragdoll, dt, targetWorldPose, opts) {
  const gravity = opts.gravity;
  const floorY = opts.floorY;
  const activeDrive = opts.activeDriveStrength;
  const nextWorld = {};
  const nextVel = {};

  for (const b of ragdoll.bodies) {
    const id = b.boneId;
    const prevPose = cloneTrs(state.simWorldPose[id]);
    const prevV = state.velocities[id] ?? { linear: [0, 0, 0], angular: [0, 0, 0] };

    const linDamp = Math.max(0, 1 - b.linearDamping * dt);
    const angDamp = Math.max(0, 1 - b.angularDamping * dt);

    let v = [
      (prevV.linear[0] + gravity[0] * dt) * linDamp,
      (prevV.linear[1] + gravity[1] * dt) * linDamp,
      (prevV.linear[2] + gravity[2] * dt) * linDamp
    ];
    let omega = vecScale(prevV.angular, angDamp);

    // Optional PD active-ragdoll drive toward animated target orientation.
    // Uses backward-Euler stabilization: denom = I + kd*dt + kp*dt^2
    // so light limbs (spider legs, wings, tail tips) cannot explode or overshoot.
    if (activeDrive > 0 && targetWorldPose?.[id]) {
      const kp = opts.pdStiffness * activeDrive;
      const kd = opts.pdDamping * activeDrive;
      const torque = computePdTorque(prevPose.quaternion, targetWorldPose[id].quaternion, omega, {
        stiffness: kp,
        damping: kd,
        maxTorque: opts.pdMaxTorque
      });
      const dt2 = dt * dt;
      omega = [
        omega[0] + (torque[0] * dt) / (b.inertia[0] + kd * dt + kp * dt2),
        omega[1] + (torque[1] * dt) / (b.inertia[1] + kd * dt + kp * dt2),
        omega[2] + (torque[2] * dt) / (b.inertia[2] + kd * dt + kp * dt2)
      ];
    }

    let pos = vecAdd(prevPose.position, vecScale(v, dt));
    const minY = floorY + b.collider.radius * 0.5;
    if (pos[1] < minY) {
      pos[1] = minY;
      if (v[1] < 0) v[1] = -v[1] * b.restitution;
      const fric = Math.max(0, 1 - b.friction * 8 * dt);
      v[0] *= fric;
      v[2] *= fric;
      omega = vecScale(omega, fric);
    }

    const dq = rotVecToQuat(vecScale(omega, dt));
    const quat = quatNormalize(quatMultiply(dq, prevPose.quaternion));

    nextWorld[id] = { position: pos, quaternion: quat, scale: [...prevPose.scale] };
    nextVel[id] = { linear: v, angular: omega };
  }

  // Distance constraint projection (PBD-like position pass) to keep skeleton joints attached.
  for (let iter = 0; iter < 3; iter++) {
    for (const j of ragdoll.joints) {
      const p = nextWorld[j.parentBoneId];
      const c = nextWorld[j.childBoneId];
      if (!p || !c) continue;
      const delta = vecSub(c.position, p.position);
      const dist = vecLen(delta);
      if (dist < 1e-6) continue;
      const err = dist - j.restLength;
      if (Math.abs(err) < 1e-5) continue;
      const dir = vecScale(delta, 1 / dist);
      const corr = vecScale(dir, err * 0.5 * j.stiffness);
      p.position = vecAdd(p.position, corr);
      c.position = vecSub(c.position, corr);
    }
  }

  // Re-enforce floor clamp after joint projection.
  for (const b of ragdoll.bodies) {
    const pose = nextWorld[b.boneId];
    const minY = floorY + b.collider.radius * 0.5;
    if (pose.position[1] < minY) pose.position[1] = minY;
  }

  return { worldPose: nextWorld, velocities: nextVel };
}

export function createRagdollController(ragdoll, options = {}) {
  const valid = validateRagdoll(ragdoll);
  if (!valid.ok) throw new RangeError(valid.issues[0]?.message ?? 'Invalid ragdoll.');

  const gravity = options.gravity
    ? assertFiniteVec(options.gravity, 3, 'gravity')
    : [...PHYSICS_CONVENTIONS.defaultGravity];
  const floorY = options.floorY === undefined ? 0 : assertFiniteNumOrThrow(options.floorY, 'floorY');
  const blendDuration = options.blendDuration === undefined ? 0.25 : assertFinitePositive(options.blendDuration, 'blendDuration');
  const recoveryDuration = options.recoveryDuration === undefined ? 0.35 : assertFinitePositive(options.recoveryDuration, 'recoveryDuration');
  const pdStiffness = options.pdStiffness === undefined ? 120 : assertFiniteNonNegative(options.pdStiffness, 'pdStiffness');
  const pdDamping = options.pdDamping === undefined ? 18 : assertFiniteNonNegative(options.pdDamping, 'pdDamping');
  const pdMaxTorque = options.pdMaxTorque === undefined ? 200 : assertFinitePositive(options.pdMaxTorque, 'pdMaxTorque');
  const activeDriveStrength = options.activeDriveStrength === undefined ? 0 : Math.max(0, Math.min(1, assertFiniteNonNegative(options.activeDriveStrength, 'activeDriveStrength')));
  const customSimStep = typeof options.simStep === 'function' ? options.simStep : null;

  const initialLocal = {};
  for (const id of ragdoll.boneIds) initialLocal[id] = cloneTrs(ragdoll.restTransforms[id]);
  const initialWorld = localPoseToWorldPose(ragdoll, initialLocal);

  let state = {
    mode: 'animation',
    time: 0,
    transitionElapsed: 0,
    blendWeight: 0, // 0 = pure animation, 1 = pure simulation
    lastAnimLocalPose: structuredClone(initialLocal),
    lastOutputLocalPose: structuredClone(initialLocal),
    simWorldPose: structuredClone(initialWorld),
    velocities: Object.fromEntries(ragdoll.boneIds.map((id) => [id, { linear: [0, 0, 0], angular: [0, 0, 0] }])),
    transitionHistory: [{ mode: 'animation', time: 0, reason: 'init' }],
    history: []
  };

  function setMode(nextMode, reason = 'manual') {
    if (!RAGDOLL_STATES.includes(nextMode)) {
      throw new RangeError(`Invalid ragdoll state "${String(nextMode)}".`);
    }
    if (nextMode === state.mode) return false;
    const allowed = RAGDOLL_ALLOWED_TRANSITIONS[state.mode];
    if (!allowed.includes(nextMode)) {
      throw new RangeError(`Illegal ragdoll state transition: ${state.mode} -> ${nextMode}.`);
    }
    state.mode = nextMode;
    state.transitionElapsed = 0;
    state.transitionHistory.push({ mode: nextMode, time: state.time, reason });
    return true;
  }

  function triggerRagdoll(timelineAdapter = null, { blend = true, poseMatchDt = 1 / 60 } = {}) {
    if (timelineAdapter) {
      const animLocal = timelineAdapter.samplePoseAtTime(state.time);
      const animWorld = localPoseToWorldPose(ragdoll, animLocal);
      const vel = timelineAdapter.sampleVelocityFrame(state.time, poseMatchDt);
      state.lastAnimLocalPose = animLocal;
      state.simWorldPose = animWorld;
      state.velocities = vel;
    } else {
      state.simWorldPose = localPoseToWorldPose(ragdoll, state.lastOutputLocalPose);
    }
    if (blend && state.mode === 'animation') {
      state.blendWeight = 0;
      setMode('blending', 'trigger-blend');
    } else {
      state.blendWeight = 1;
      setMode('simulation', 'trigger-sim');
    }
    return state.mode;
  }

  function triggerRecovery() {
    if (state.mode === 'animation') return state.mode;
    setMode('recovering', 'trigger-recovery');
    return state.mode;
  }

  function step(dt, timelineAdapter = null) {
    const stepDt = assertFinitePositive(dt, 'dt');
    state.time += stepDt;

    const animLocal = timelineAdapter
      ? timelineAdapter.samplePoseAtTime(state.time)
      : structuredClone(state.lastAnimLocalPose);
    state.lastAnimLocalPose = animLocal;
    const animWorld = localPoseToWorldPose(ragdoll, animLocal);

    if (state.mode === 'animation') {
      state.blendWeight = 0;
      state.simWorldPose = structuredClone(animWorld);
      state.lastOutputLocalPose = structuredClone(animLocal);
    } else {
      // Advance simulation while in blending, simulation, or recovering.
      const simResult = customSimStep
        ? customSimStep(structuredClone(state), ragdoll, stepDt, animWorld)
        : defaultSimStep(state, ragdoll, stepDt, animWorld, {
            gravity, floorY, activeDriveStrength, pdStiffness, pdDamping, pdMaxTorque
          });
      state.simWorldPose = simResult.worldPose;
      state.velocities = simResult.velocities;
      const simLocal = worldPoseToLocalPose(ragdoll, state.simWorldPose);

      if (state.mode === 'blending') {
        state.transitionElapsed += stepDt;
        state.blendWeight = Math.min(1, state.transitionElapsed / blendDuration);
        state.lastOutputLocalPose = blendPoses(animLocal, simLocal, state.blendWeight, ragdoll);
        if (state.blendWeight >= 1 - 1e-9) {
          state.blendWeight = 1;
          setMode('simulation', 'blend-complete');
        }
      } else if (state.mode === 'simulation') {
        state.blendWeight = 1;
        state.lastOutputLocalPose = simLocal;
      } else if (state.mode === 'recovering') {
        state.transitionElapsed += stepDt;
        const t = Math.min(1, state.transitionElapsed / recoveryDuration);
        state.blendWeight = 1 - t;
        state.lastOutputLocalPose = blendPoses(animLocal, simLocal, state.blendWeight, ragdoll);
        if (t >= 1 - 1e-9) {
          state.blendWeight = 0;
          setMode('animation', 'recovery-complete');
          state.lastOutputLocalPose = structuredClone(animLocal);
        }
      }
    }

    const writers = getBoneWriterOwnership(ragdoll, state.mode);
    assertSingleTransformWriter(writers, ragdoll.boneIds);

    const frame = {
      time: state.time,
      mode: state.mode,
      blendWeight: state.blendWeight,
      writers,
      localPose: structuredClone(state.lastOutputLocalPose)
    };
    state.history.push(frame);
    return frame;
  }

  return {
    getMode: () => state.mode,
    getTime: () => state.time,
    getBlendWeight: () => state.blendWeight,
    getWriters: () => getBoneWriterOwnership(ragdoll, state.mode),
    getTransitionHistory: () => structuredClone(state.transitionHistory),
    getHistory: () => structuredClone(state.history),
    getCurrentPose: () => structuredClone(state.lastOutputLocalPose),
    getCurrentWorldPose: () => localPoseToWorldPose(ragdoll, state.lastOutputLocalPose),
    getVelocities: () => structuredClone(state.velocities),
    triggerRagdoll,
    triggerRecovery,
    setMode,
    step,
    snapshot: () => structuredClone(state),
    restore: (snap) => {
      if (!isPlainObject(snap) || !RAGDOLL_STATES.includes(snap.mode)) {
        throw new RangeError('Invalid ragdoll controller snapshot.');
      }
      state = structuredClone(snap);
    },
    bake: (bakeOpts = {}) => bakeRagdollToContract(state.history, ragdoll, {
      ...bakeOpts,
      transitionHistory: state.transitionHistory
    })
  };
}

// ---------- G7.28: Bake Ragdoll Tracks to Gap 6 Compatible Contract ----------

export function bakeRagdollToContract(frames, ragdoll, opts = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new RangeError('Cannot bake empty frame history.');
  }
  const valid = validateRagdoll(ragdoll);
  if (!valid.ok) throw new RangeError(valid.issues[0]?.message ?? 'Invalid ragdoll.');
  if (opts.topologyChanging === true) {
    // Delegate directly to contract guard so standard error code is raised.
    return createBakeSampleContract({
      targetKind: 'skeleton',
      topologyChanging: true,
      targetId: opts.targetId ?? ragdoll.name
    });
  }

  const fps = opts.fps === undefined ? 60 : assertFinitePositive(opts.fps, 'fps');
  const startTime = frames[0].time;
  const endTime = frames[frames.length - 1].time;
  const tracks = {};

  for (const boneId of ragdoll.boneIds) {
    const times = [];
    const positions = [];
    const quaternions = [];
    const scales = [];
    let prevQ = null;

    for (const f of frames) {
      const tr = f.localPose?.[boneId];
      if (!tr) continue;
      times.push(f.time);
      positions.push([...tr.position]);
      let q = assertUnitQuat(tr.quaternion, `bake.${boneId}.quaternion`);
      // Enforce hemisphere continuity so slerp/keyframe interpolation never flips 360°.
      if (prevQ && quatDot(prevQ, q) < 0) {
        q = [-q[0], -q[1], -q[2], -q[3]];
      }
      prevQ = q;
      quaternions.push(q);
      scales.push([...tr.scale]);
    }

    tracks[boneId] = { boneId, times, positions, quaternions, scales };
  }

  return createBakeSampleContract({
    targetKind: 'skeleton',
    targetId: opts.targetId ?? `ragdoll_${ragdoll.name}`,
    space: 'local',
    units: 'm',
    fps,
    startTime,
    endTime,
    topologyChanging: false,
    topologyHash: ragdoll.topologyHash,
    interpolation: 'linear',
    maxError: opts.maxError ?? 0,
    provenance: {
      solver: 'sculta-ragdoll-pd',
      seed: ragdoll.seed,
      frameCount: frames.length,
      stateTransitions: structuredClone(opts.transitionHistory ?? [])
    },
    tracks
  });
}
