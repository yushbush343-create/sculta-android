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

    let segAxis;
    if (override?.axis) {
      segAxis = vecNormalize(assertFiniteVec(override.axis, 3, `jointOverrides.${body.boneId}.axis`));
    } else if (type === 'hinge') {
      const parentSeg = vecNormalize(vecSub(body.restWorld.position, parentBody.restWorld.position), [0, -1, 0]);
      if (body.anatomicalClass === 'femur') {
        const radialAxis = vecCross(parentSeg, [0, 1, 0]);
        segAxis = vecLen(radialAxis) > 1e-4 ? vecNormalize(radialAxis) : [0, 0, 1];
      } else if (Math.abs(vecDot(parentSeg, [1, 0, 0])) > 0.7) {
        // Horizontal T-pose limbs (.L along +X, .R along -X) flex forward (+Z) around -Y / +Y.
        segAxis = parentSeg[0] >= 0 ? [0, -1, 0] : [0, 1, 0];
      } else {
        segAxis = [1, 0, 0];
      }
    } else {
      segAxis = vecNormalize(vecSub(body.restWorld.position, parentBody.restWorld.position), [0, 1, 0]);
    }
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

// ---------- G7.28: Articulated Multi-Body XPBD Ragdoll Dynamics & Controller ----------

function clampNum(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampVecLen(v, maxLen) {
  const len = vecLen(v);
  if (len <= maxLen || len < 1e-12) return v;
  const s = maxLen / len;
  return [v[0] * s, v[1] * s, v[2] * s];
}

function smoothstep01(t) {
  const c = clampNum(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function applyWorldInvInertia(qCol, invI, vec) {
  const qInv = quatConjugate(qCol);
  const local = quatRotateVec(qInv, vec);
  return quatRotateVec(qCol, [local[0] * invI[0], local[1] * invI[1], local[2] * invI[2]]);
}

function applyWorldInertia(qCol, inertia, vec) {
  const qInv = quatConjugate(qCol);
  const local = quatRotateVec(qInv, vec);
  return quatRotateVec(qCol, [local[0] * inertia[0], local[1] * inertia[1], local[2] * inertia[2]]);
}

function integrateQuatDelta(q, dTheta, maxStepRad = 0.5) {
  const ang = vecLen(dTheta);
  if (!isFiniteNum(ang) || ang < 1e-10) return q;
  const clamped = ang > maxStepRad ? maxStepRad : ang;
  const inv = 1 / ang;
  return quatNormalize(quatMultiply(quatFromAxisAngle([dTheta[0] * inv, dTheta[1] * inv, dTheta[2] * inv], clamped), q));
}

function decomposeSwingTwist(qDev, axis) {
  const q = qDev[3] < 0 ? [-qDev[0], -qDev[1], -qDev[2], -qDev[3]] : qDev;
  const proj = q[0] * axis[0] + q[1] * axis[1] + q[2] * axis[2];
  const tx = proj * axis[0];
  const ty = proj * axis[1];
  const tz = proj * axis[2];
  const tw = q[3];
  const tLen = Math.hypot(tx, ty, tz, tw);
  const qTwist = tLen < 1e-6 ? [0, 0, 0, 1] : [tx / tLen, ty / tLen, tz / tLen, tw / tLen];
  let qSwing = quatNormalize(quatMultiply(q, quatConjugate(qTwist)));
  if (qSwing[3] < 0) qSwing = [-qSwing[0], -qSwing[1], -qSwing[2], -qSwing[3]];
  const twistDot = qTwist[0] * axis[0] + qTwist[1] * axis[1] + qTwist[2] * axis[2];
  const twistAngle = 2 * Math.atan2(twistDot, clampNum(qTwist[3], -1, 1));
  return { qSwing, qTwist, twistAngle };
}

function buildRagdollSolverMeta(ragdoll) {
  const count = ragdoll.bodies.length;
  const indexByBoneId = new Map();
  const rng = createSeededRng((ragdoll.seed ?? 1337) ^ 0x9e3779b9);

  const bodiesMeta = [];
  for (let i = 0; i < count; i++) {
    const b = ragdoll.bodies[i];
    indexByBoneId.set(b.boneId, i);
    const invMass = 1 / b.mass;
    // Regularize extreme inertia anisotropy (thin capsules can have 60:1 iTrans/iAxial ratio)
    // so iterative Gauss-Seidel XPBD joint & contact solves cannot trigger axial spin blowups.
    const maxI = Math.max(b.inertia[0], b.inertia[1], b.inertia[2], 1e-4);
    const minSolverI = maxI * 0.28;
    const solverInertia = [
      Math.max(b.inertia[0], minSolverI),
      Math.max(b.inertia[1], minSolverI),
      Math.max(b.inertia[2], minSolverI)
    ];
    const invInertia = [1 / solverInertia[0], 1 / solverInertia[1], 1 / solverInertia[2]];
    const col = b.collider;
    let boxCorners = null;
    if (col.shape === 'box') {
      const [hx, hy, hz] = col.size;
      boxCorners = [
        [-hx, -hy, -hz], [hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz],
        [-hx, -hy, hz], [hx, -hy, hz], [-hx, hy, hz], [hx, hy, hz]
      ];
    }
    // Subtle deterministic anatomical COM eccentricity (fixed body-local offset acting as a
    // conservative gravitational potential so upright symmetric/stilt rest poses buckle and
    // collapse promptly under gravity without ever injecting artificial energy at rest).
    const isCore = b.anatomicalClass === 'pelvis' || b.anatomicalClass === 'torso'
      || b.anatomicalClass === 'head' || b.anatomicalClass === 'neck'
      || b.anatomicalClass === 'abdomen';
    const eccMag = isCore
      ? Math.max(0.022, Math.min(0.048, col.radius * 0.30))
      : Math.min(0.010, col.radius * 0.08);
    const rx = (rng() - 0.5) * 1.4;
    const rz = 0.8 + (rng() - 0.5) * 0.8; // Natural anterior (+Z) COM bias for realistic forward/diagonal collapse.
    const eccNorm = Math.hypot(rx, rz) || 1;
    const eccentricity = [(rx / eccNorm) * eccMag, 0, (rz / eccNorm) * eccMag];

    bodiesMeta.push({
      index: i,
      boneId: b.boneId,
      body: b,
      isRoot: !b.parentId,
      mass: b.mass,
      invMass,
      inertia: solverInertia,
      invInertia,
      localOffset: [...col.localOffset],
      colQuat: [...col.orientation],
      shape: col.shape,
      size: [...col.size],
      radius: col.radius,
      halfHeight: col.halfHeight,
      boxCorners,
      eccentricity,
      friction: b.friction,
      restitution: b.restitution,
      linearDamping: b.linearDamping,
      angularDamping: b.angularDamping
    });
  }

  // Compute topological depth for each bone so joints are ordered parent-before-child.
  const depthByBoneId = new Map();
  const getDepth = (id) => {
    if (depthByBoneId.has(id)) return depthByBoneId.get(id);
    const pid = ragdoll.parentMap[id];
    const d = pid ? getDepth(pid) + 1 : 0;
    depthByBoneId.set(id, d);
    return d;
  };
  for (const id of ragdoll.boneIds) getDepth(id);

  const jointsMeta = [];
  for (let i = 0; i < ragdoll.joints.length; i++) {
    const j = ragdoll.joints[i];
    const parentIdx = indexByBoneId.get(j.parentBoneId);
    const childIdx = indexByBoneId.get(j.childBoneId);
    if (parentIdx === undefined || childIdx === undefined) continue;
    const pb = ragdoll.bodies[parentIdx];
    const cb = ragdoll.bodies[childIdx];
    const pRestInv = quatConjugate(pb.restWorld.quaternion);
    const qRel0 = quatNormalize(quatMultiply(pRestInv, cb.restWorld.quaternion));
    const qRel0Inv = quatConjugate(qRel0);
    const axisParent = vecNormalize(quatRotateVec(pRestInv, j.axis), [1, 0, 0]);
    const normalParent = vecNormalize(quatRotateVec(pRestInv, j.normal), orthogonalUnit(axisParent));
    const binormalParent = vecNormalize(vecCross(axisParent, normalParent), [0, 0, 1]);

    jointsMeta.push({
      index: jointsMeta.length,
      depth: depthByBoneId.get(j.childBoneId) ?? 1,
      joint: j,
      type: j.type,
      limits: j.limits,
      parentIdx,
      childIdx,
      anchorParentLocal: [...j.anchorParentLocal],
      anchorChildLocal: [...j.anchorChildLocal],
      rChildLocal: vecSub(j.anchorChildLocal, cb.collider.localOffset),
      qRel0,
      qRel0Inv,
      axisParent,
      normalParent,
      binormalParent,
      restLength: j.restLength,
      stiffness: j.stiffness,
      damping: j.damping
    });
  }

  jointsMeta.sort((a, b) => a.depth - b.depth);
  for (let i = 0; i < jointsMeta.length; i++) jointsMeta[i].index = i;

  return { count, indexByBoneId, bodiesMeta, jointsMeta };
}

function computeBodyMinSurfaceY(x, qCol, bm) {
  if (bm.shape === 'capsule') {
    const axis = quatRotateVec(qCol, [0, 1, 0]);
    const h = bm.halfHeight;
    return Math.min(x[1] + axis[1] * h, x[1] - axis[1] * h) - bm.radius;
  }
  let minY = Infinity;
  for (let k = 0; k < 8; k++) {
    const cOff = quatRotateVec(qCol, bm.boxCorners[k]);
    const cy = x[1] + cOff[1];
    if (cy < minY) minY = cy;
  }
  return minY;
}

function computeRagdollKineticEnergy(worldPose, velocities, meta) {
  let ke = 0;
  for (let i = 0; i < meta.count; i++) {
    const bm = meta.bodiesMeta[i];
    const tr = worldPose[bm.boneId];
    const vel = velocities[bm.boneId];
    if (!tr || !vel) continue;
    const rCom = quatRotateVec(tr.quaternion, bm.localOffset);
    const vCom = vecAdd(vel.linear, vecCross(vel.angular, rCom));
    const linE = 0.5 * bm.mass * (vCom[0] * vCom[0] + vCom[1] * vCom[1] + vCom[2] * vCom[2]);
    const qCol = quatNormalize(quatMultiply(tr.quaternion, bm.colQuat));
    const Iw = applyWorldInertia(qCol, bm.inertia, vel.angular);
    const rotE = 0.5 * vecDot(vel.angular, Iw);
    ke += linE + Math.max(0, rotE);
  }
  return ke;
}

function defaultSimStep(state, ragdoll, dt, targetWorldPose, opts, meta) {
  const gravity = opts.gravity;
  const floorY = opts.floorY;
  const activeDrive = opts.effectiveActiveDrive ?? opts.activeDriveStrength ?? 0;
  const recoveryAlpha = opts.recoveryAlpha ?? 0;
  const mode = state.mode;
  const n = meta.count;
  const bodiesMeta = meta.bodiesMeta;
  const jointsMeta = meta.jointsMeta;
  const jointCount = jointsMeta.length;

  // Fast path: cleanly settled sleeping ragdoll stays still with zero jitter.
  if (state.sleeping && mode === 'simulation' && activeDrive <= 0) {
    const stillWorld = {};
    const zeroVel = {};
    for (let i = 0; i < n; i++) {
      const id = bodiesMeta[i].boneId;
      stillWorld[id] = cloneTrs(state.simWorldPose[id]);
      zeroVel[id] = { linear: [0, 0, 0], angular: [0, 0, 0] };
    }
    return {
      worldPose: stillWorld,
      velocities: zeroVel,
      sleeping: true,
      settleTimer: state.settleTimer ?? 0
    };
  }

  // Convert bone-origin world pose & velocity into COM rigid-body working buffers.
  const x = new Array(n);
  const q = new Array(n);
  const qCol = new Array(n);
  const scales = new Array(n);
  const v = new Array(n);
  const omega = new Array(n);
  const prevX = new Array(n);
  const prevQ = new Array(n);
  const preSolveV = new Array(n);
  const preSolveOmega = new Array(n);

  for (let i = 0; i < n; i++) {
    const bm = bodiesMeta[i];
    const pose = cloneTrs(state.simWorldPose[bm.boneId]);
    const vel = state.velocities[bm.boneId] ?? { linear: [0, 0, 0], angular: [0, 0, 0] };
    const rCom = quatRotateVec(pose.quaternion, bm.localOffset);
    x[i] = vecAdd(pose.position, rCom);
    q[i] = pose.quaternion;
    qCol[i] = quatNormalize(quatMultiply(q[i], bm.colQuat));
    scales[i] = pose.scale;
    omega[i] = [...vel.angular];
    v[i] = vecAdd(vel.linear, vecCross(vel.angular, rCom));
  }

  const substeps = Math.max(4, Math.min(12, Math.ceil(dt * 240)));
  const h = dt / substeps;
  const solverIterations = 8;
  const gravityMag = vecLen(gravity);
  let anyGroundContactLastSubstep = false;

  for (let sub = 0; sub < substeps; sub++) {
    // 1. Semi-implicit symplectic velocity update & pose prediction.
    for (let i = 0; i < n; i++) {
      const bm = bodiesMeta[i];
      prevX[i] = [x[i][0], x[i][1], x[i][2]];
      prevQ[i] = [q[i][0], q[i][1], q[i][2], q[i][3]];

      const linDamp = Math.exp(-Math.max(bm.linearDamping, 0.18) * h);
      const angDamp = Math.exp(-Math.max(bm.angularDamping, 0.35) * h);

      let vi = [
        (v[i][0] + gravity[0] * h) * linDamp,
        (v[i][1] + gravity[1] * h) * linDamp,
        (v[i][2] + gravity[2] * h) * linDamp
      ];
      let wi = vecScale(omega[i], angDamp);

      // Conservative anatomical COM eccentricity gravity torque while elevated (breaks knife-edge
      // upright equilibrium; fades smoothly to zero once collapsed onto the floor so settled bodies rest cleanly).
      if (gravityMag > 1e-6) {
        const heightAboveFloor = x[i][1] - floorY;
        const elevFactor = clampNum((heightAboveFloor - bm.radius * 1.6) / Math.max(0.08, bm.radius * 1.4), 0, 1);
        if (elevFactor > 0) {
          const rEccW = quatRotateVec(q[i], bm.eccentricity);
          const scaleG = bm.mass * elevFactor;
          const tauEcc = vecCross(rEccW, [gravity[0] * scaleG, gravity[1] * scaleG, gravity[2] * scaleG]);
          const dWEcc = vecScale(applyWorldInvInertia(qCol[i], bm.invInertia, tauEcc), h);
          wi = vecAdd(wi, dWEcc);
        }
      }

      // Backward-Euler stabilized PD active-ragdoll / recovery drive.
      const targetTr = targetWorldPose?.[bm.boneId];
      if (activeDrive > 0 && targetTr) {
        const kp = opts.pdStiffness * activeDrive;
        const kd = opts.pdDamping * activeDrive;
        const torqueW = computePdTorque(q[i], targetTr.quaternion, wi, {
          stiffness: kp,
          damping: kd,
          maxTorque: opts.pdMaxTorque
        });
        const tLoc = quatRotateVec(quatConjugate(qCol[i]), torqueW);
        const h2 = h * h;
        const dWLoc = [
          (tLoc[0] * h) / (bm.inertia[0] + kd * h + kp * h2),
          (tLoc[1] * h) / (bm.inertia[1] + kd * h + kp * h2),
          (tLoc[2] * h) / (bm.inertia[2] + kd * h + kp * h2)
        ];
        wi = vecAdd(wi, quatRotateVec(qCol[i], dWLoc));

        // During recovery, gently pull root COM toward target animation root with backward-Euler spring.
        if (recoveryAlpha > 0 && bm.isRoot) {
          const targetCom = vecAdd(targetTr.position, quatRotateVec(targetTr.quaternion, bm.localOffset));
          const posErr = vecSub(targetCom, x[i]);
          const kpLin = 80 * recoveryAlpha;
          const kdLin = 18 * recoveryAlpha;
          const denom = bm.mass + kdLin * h + kpLin * h2;
          const fLin = vecSub(vecScale(posErr, kpLin), vecScale(vi, kdLin));
          vi = vecAdd(vi, vecScale(fLin, h / denom));
        }
      }

      vi = clampVecLen(vi, 60);
      wi = clampVecLen(wi, 40);

      preSolveV[i] = [vi[0], vi[1], vi[2]];
      preSolveOmega[i] = [wi[0], wi[1], wi[2]];
      v[i] = vi;
      omega[i] = wi;

      x[i] = vecAdd(x[i], vecScale(vi, h));
      q[i] = quatNormalize(quatMultiply(rotVecToQuat(vecScale(wi, h)), q[i]));
      qCol[i] = quatNormalize(quatMultiply(q[i], bm.colQuat));
    }

    // Track accumulated ground contacts & joint limit hits during positional XPBD iterations.
    const bodyContactAcc = new Array(n);
    const jointLimitHits = new Array(jointCount);

    // 2. Iterative XPBD positional & angular constraint projection.
    for (let iter = 0; iter < solverIterations; iter++) {
      const forward = (iter & 1) === 0;

      // 2a. Parent-child ball-and-socket joint anchor constraints (exact segment length & socket attachment).
      for (let stepIdx = 0; stepIdx < jointCount; stepIdx++) {
        const jm = jointsMeta[forward ? stepIdx : jointCount - 1 - stepIdx];
        const a = jm.parentIdx;
        const b = jm.childIdx;
        const ma = bodiesMeta[a];
        const mb = bodiesMeta[b];
        const sA = scales[a];
        const aParentScaled = [
          jm.anchorParentLocal[0] * sA[0] - ma.localOffset[0],
          jm.anchorParentLocal[1] * sA[1] - ma.localOffset[1],
          jm.anchorParentLocal[2] * sA[2] - ma.localOffset[2]
        ];
        const rA = quatRotateVec(q[a], aParentScaled);
        const rB = quatRotateVec(q[b], jm.rChildLocal);
        const dpX = (x[b][0] + rB[0]) - (x[a][0] + rA[0]);
        const dpY = (x[b][1] + rB[1]) - (x[a][1] + rA[1]);
        const dpZ = (x[b][2] + rB[2]) - (x[a][2] + rA[2]);
        const c = Math.hypot(dpX, dpY, dpZ);
        if (c < 1e-9) continue;

        const invC = 1 / c;
        const dir = [dpX * invC, dpY * invC, dpZ * invC];
        const rnA = vecCross(rA, dir);
        const rnB = vecCross(rB, dir);
        const invIrnA = applyWorldInvInertia(qCol[a], ma.invInertia, rnA);
        const invIrnB = applyWorldInvInertia(qCol[b], mb.invInertia, rnB);
        const wSum = ma.invMass + mb.invMass + vecDot(rnA, invIrnA) + vecDot(rnB, invIrnB);
        if (wSum < 1e-12) continue;

        const lambda = c / wSum;
        const px = dir[0] * lambda;
        const py = dir[1] * lambda;
        const pz = dir[2] * lambda;
        x[a][0] += px * ma.invMass;
        x[a][1] += py * ma.invMass;
        x[a][2] += pz * ma.invMass;
        x[b][0] -= px * mb.invMass;
        x[b][1] -= py * mb.invMass;
        x[b][2] -= pz * mb.invMass;
        q[a] = integrateQuatDelta(q[a], vecScale(invIrnA, lambda));
        q[b] = integrateQuatDelta(q[b], vecScale(invIrnB, -lambda));
        qCol[a] = quatNormalize(quatMultiply(q[a], ma.colQuat));
        qCol[b] = quatNormalize(quatMultiply(q[b], mb.colQuat));
      }

      // 2b. Joint angular limit projection (hinge & swing-twist cone).
      for (let stepIdx = 0; stepIdx < jointCount; stepIdx++) {
        const jm = jointsMeta[forward ? stepIdx : jointCount - 1 - stepIdx];
        const a = jm.parentIdx;
        const b = jm.childIdx;
        const ma = bodiesMeta[a];
        const mb = bodiesMeta[b];

        const qRel = quatNormalize(quatMultiply(quatConjugate(q[a]), q[b]));
        let qDev = quatNormalize(quatMultiply(qRel, jm.qRel0Inv));
        if (qDev[3] < 0) qDev = [-qDev[0], -qDev[1], -qDev[2], -qDev[3]];

        const { qSwing, twistAngle } = decomposeSwingTwist(qDev, jm.axisParent);
        let qAllowed = null;
        let hitLimitStop = false;

        if (jm.type === 'hinge') {
          const clampedPhi = clampNum(twistAngle, jm.limits.min, jm.limits.max);
          const swingSin = Math.hypot(qSwing[0], qSwing[1], qSwing[2]);
          const swingAngle = 2 * Math.atan2(swingSin, clampNum(qSwing[3], -1, 1));
          const phiViol = Math.abs(clampedPhi - twistAngle);
          if (phiViol > 1e-5 || swingAngle > 1e-5) {
            qAllowed = quatFromAxisAngle(jm.axisParent, clampedPhi);
            hitLimitStop = phiViol > 1e-4 || swingAngle > 1e-4;
          }
        } else {
          const clampedTwist = clampNum(twistAngle, -jm.limits.twist, jm.limits.twist);
          const twistViol = Math.abs(clampedTwist - twistAngle);
          const swingVec = quatToRotVec(qSwing);
          const s1 = vecDot(swingVec, jm.normalParent);
          const s2 = vecDot(swingVec, jm.binormalParent);
          const lim1 = Math.max(1e-4, jm.limits.swing1);
          const lim2 = Math.max(1e-4, jm.limits.swing2);
          const ellipse = Math.hypot(s1 / lim1, s2 / lim2);
          if (twistViol > 1e-5 || ellipse > 1 + 1e-5) {
            const qTwistClamped = quatFromAxisAngle(jm.axisParent, clampedTwist);
            let qSwingClamped = qSwing;
            if (ellipse > 1) {
              const k = 1 / ellipse;
              const clampedVec = [
                jm.normalParent[0] * (s1 * k) + jm.binormalParent[0] * (s2 * k),
                jm.normalParent[1] * (s1 * k) + jm.binormalParent[1] * (s2 * k),
                jm.normalParent[2] * (s1 * k) + jm.binormalParent[2] * (s2 * k)
              ];
              qSwingClamped = rotVecToQuat(clampedVec);
            }
            qAllowed = quatNormalize(quatMultiply(qSwingClamped, qTwistClamped));
            hitLimitStop = true;
          }
        }

        if (qAllowed) {
          const qErrLocal = quatNormalize(quatMultiply(qAllowed, quatConjugate(qDev)));
          const dThetaLocal = quatToRotVec(qErrLocal);
          const dThetaWorld = quatRotateVec(q[a], dThetaLocal);
          const theta = vecLen(dThetaWorld);
          if (theta > 1e-7) {
            const u = vecScale(dThetaWorld, 1 / theta);
            const invIuA = applyWorldInvInertia(qCol[a], ma.invInertia, u);
            const invIuB = applyWorldInvInertia(qCol[b], mb.invInertia, u);
            const wSum = vecDot(u, invIuA) + vecDot(u, invIuB);
            if (wSum > 1e-12) {
              const lambdaAng = theta / wSum;
              q[a] = integrateQuatDelta(q[a], vecScale(invIuA, -lambdaAng));
              q[b] = integrateQuatDelta(q[b], vecScale(invIuB, lambdaAng));
              qCol[a] = quatNormalize(quatMultiply(q[a], ma.colQuat));
              qCol[b] = quatNormalize(quatMultiply(q[b], mb.colQuat));
              if (hitLimitStop) {
                jointLimitHits[jm.index] = u;
              }
            }
          }
        }
      }

      // 2c. Ground-plane (floorY) capsule/box contact resolution with live per-point penetration,
      //     off-center torque & static Coulomb friction.
      for (let i = 0; i < n; i++) {
        const bm = bodiesMeta[i];
        const pointCount = bm.shape === 'capsule' ? 2 : 8;
        let acc = bodyContactAcc[i];

        for (let k = 0; k < pointCount; k++) {
          let px, py, pz, pen;
          if (bm.shape === 'capsule') {
            const axis = quatRotateVec(qCol[i], [0, 1, 0]);
            const sign = k === 0 ? bm.halfHeight : -bm.halfHeight;
            px = x[i][0] + axis[0] * sign;
            py = x[i][1] + axis[1] * sign - bm.radius;
            pz = x[i][2] + axis[2] * sign;
            pen = floorY - py;
          } else {
            const cOff = quatRotateVec(qCol[i], bm.boxCorners[k]);
            px = x[i][0] + cOff[0];
            py = x[i][1] + cOff[1];
            pz = x[i][2] + cOff[2];
            pen = floorY - py;
          }
          if (pen <= 0) continue;

          if (!acc) {
            acc = { totalLambdaN: 0, rxSum: 0, rySum: 0, rzSum: 0, wSum: 0 };
            bodyContactAcc[i] = acc;
          }

          const rC = [px - x[i][0], py - x[i][1], pz - x[i][2]];
          // n = [0, 1, 0], so rC x n = [-rC[2], 0, rC[0]]
          const rn = [-rC[2], 0, rC[0]];
          const invIrn = applyWorldInvInertia(qCol[i], bm.invInertia, rn);
          const wN = bm.invMass + vecDot(rn, invIrn);
          if (wN < 1e-12) continue;

          const lambdaN = pen / wN;
          x[i][1] += bm.invMass * lambdaN;
          q[i] = integrateQuatDelta(q[i], vecScale(invIrn, lambdaN));
          qCol[i] = quatNormalize(quatMultiply(q[i], bm.colQuat));

          acc.totalLambdaN += lambdaN;
          acc.rxSum += rC[0] * lambdaN;
          acc.rySum += rC[1] * lambdaN;
          acc.rzSum += rC[2] * lambdaN;
          acc.wSum += lambdaN;

          // Static Coulomb friction via material-point tangential slip cancellation.
          if (bm.friction > 0) {
            const rLocal = quatRotateVec(quatConjugate(q[i]), rC);
            const pPrev = vecAdd(prevX[i], quatRotateVec(prevQ[i], rLocal));
            const pNow = vecAdd(x[i], quatRotateVec(q[i], rLocal));
            const slipX = pNow[0] - pPrev[0];
            const slipZ = pNow[2] - pPrev[2];
            const slip = Math.hypot(slipX, slipZ);
            if (slip > 1e-9) {
              const tx = slipX / slip;
              const tz = slipZ / slip;
              const tVec = [tx, 0, tz];
              const rt = vecCross(rC, tVec);
              const invIrt = applyWorldInvInertia(qCol[i], bm.invInertia, rt);
              const wT = bm.invMass + vecDot(rt, invIrt);
              if (wT > 1e-12) {
                const lambdaT = slip / wT;
                const appliedT = Math.min(lambdaT, bm.friction * lambdaN * 1.25);
                x[i][0] -= bm.invMass * appliedT * tx;
                x[i][2] -= bm.invMass * appliedT * tz;
                q[i] = integrateQuatDelta(q[i], vecScale(invIrt, -appliedT));
                qCol[i] = quatNormalize(quatMultiply(q[i], bm.colQuat));
              }
            }
          }
        }
      }
    }

    // 3. XPBD velocity derivation from physically solved poses (BEFORE split-impulse closure
    //    and floor-clearance shift so zero phantom lift velocity is ever injected).
    const invH = 1 / h;
    for (let i = 0; i < n; i++) {
      v[i] = [
        (x[i][0] - prevX[i][0]) * invH,
        (x[i][1] - prevX[i][1]) * invH,
        (x[i][2] - prevX[i][2]) * invH
      ];
      const dq = quatNormalize(quatMultiply(q[i], quatConjugate(prevQ[i])));
      omega[i] = vecScale(quatToRotVec(dq), invH);
    }

    // 3b. Split-impulse position-only exact anchor closure & floor clearance:
    //     guarantees exact segment lengths (<1e-4 m) and zero floor tunneling without injecting velocity.
    for (let pass = 0; pass < 6; pass++) {
      let maxErr = 0;
      for (let stepIdx = 0; stepIdx < jointCount; stepIdx++) {
        const jm = jointsMeta[stepIdx];
        const a = jm.parentIdx;
        const b = jm.childIdx;
        const ma = bodiesMeta[a];
        const mb = bodiesMeta[b];
        const sA = scales[a];
        const aParentScaled = [
          jm.anchorParentLocal[0] * sA[0] - ma.localOffset[0],
          jm.anchorParentLocal[1] * sA[1] - ma.localOffset[1],
          jm.anchorParentLocal[2] * sA[2] - ma.localOffset[2]
        ];
        const rA = quatRotateVec(q[a], aParentScaled);
        const rB = quatRotateVec(q[b], jm.rChildLocal);
        const dpX = (x[b][0] + rB[0]) - (x[a][0] + rA[0]);
        const dpY = (x[b][1] + rB[1]) - (x[a][1] + rA[1]);
        const dpZ = (x[b][2] + rB[2]) - (x[a][2] + rA[2]);
        const err = Math.hypot(dpX, dpY, dpZ);
        if (err > maxErr) maxErr = err;
        if (err < 1e-6) continue;
        const wTot = ma.invMass + mb.invMass;
        const wa = ma.invMass / wTot;
        const wb = mb.invMass / wTot;
        x[a][0] += dpX * wa;
        x[a][1] += dpY * wa;
        x[a][2] += dpZ * wa;
        x[b][0] -= dpX * wb;
        x[b][1] -= dpY * wb;
        x[b][2] -= dpZ * wb;
      }
      if (maxErr < 1e-5) break;
    }

    // Exact topological residual closure if any chain still exceeds 0.1 mm.
    for (let stepIdx = 0; stepIdx < jointCount; stepIdx++) {
      const jm = jointsMeta[stepIdx];
      const a = jm.parentIdx;
      const b = jm.childIdx;
      const ma = bodiesMeta[a];
      const sA = scales[a];
      const aParentScaled = [
        jm.anchorParentLocal[0] * sA[0] - ma.localOffset[0],
        jm.anchorParentLocal[1] * sA[1] - ma.localOffset[1],
        jm.anchorParentLocal[2] * sA[2] - ma.localOffset[2]
      ];
      const rA = quatRotateVec(q[a], aParentScaled);
      const rB = quatRotateVec(q[b], jm.rChildLocal);
      const targetBX = x[a][0] + rA[0] - rB[0];
      const targetBY = x[a][1] + rA[1] - rB[1];
      const targetBZ = x[a][2] + rA[2] - rB[2];
      const err = Math.hypot(x[b][0] - targetBX, x[b][1] - targetBY, x[b][2] - targetBZ);
      if (err > 1e-4) {
        x[b][0] = targetBX;
        x[b][1] = targetBY;
        x[b][2] = targetBZ;
      }
    }

    // Position-only uniform vertical clearance shift if any collider surface dipped below floorY.
    let lowestY = Infinity;
    for (let i = 0; i < n; i++) {
      const low = computeBodyMinSurfaceY(x[i], qCol[i], bodiesMeta[i]);
      if (low < lowestY) lowestY = low;
    }
    if (lowestY < floorY) {
      const lift = floorY - lowestY;
      for (let i = 0; i < n; i++) x[i][1] += lift;
    }

    // 4. Velocity-level contact pass: restitution, split-impulse depenetration clamp,
    //    dynamic Coulomb tangential friction, and rolling/micro-jitter damping.
    anyGroundContactLastSubstep = false;
    let activeContactBodies = 0;
    for (let i = 0; i < n; i++) {
      if (bodyContactAcc[i] && bodyContactAcc[i].wSum > 0) activeContactBodies++;
    }
    const perContactWeightShare = activeContactBodies > 0
      ? (ragdoll.totalMass * Math.abs(gravity[1]) * h) / activeContactBodies
      : 0;

    for (let i = 0; i < n; i++) {
      const acc = bodyContactAcc[i];
      if (!acc || acc.wSum <= 0) continue;
      anyGroundContactLastSubstep = true;
      const bm = bodiesMeta[i];
      const rC = [acc.rxSum / acc.wSum, acc.rySum / acc.wSum, acc.rzSum / acc.wSum];

      const vPre = vecAdd(preSolveV[i], vecCross(preSolveOmega[i], rC));
      const vnPre = vPre[1];
      const vCur = vecAdd(v[i], vecCross(omega[i], rC));
      const vnCur = vCur[1];

      // Restitution only above natural bounce velocity threshold (prevents micro-bounce at rest).
      const bounceThresh = 0.55;
      const vnTarget = vnPre < -bounceThresh ? -bm.restitution * vnPre : 0;
      // Split-impulse clamp: never turn initial/deep depenetration into upward launch velocity.
      const vnMax = Math.max(vnTarget, Math.max(0, vnPre));

      if (vnCur < vnTarget || vnCur > vnMax) {
        const desiredVn = vnCur < vnTarget ? vnTarget : vnMax;
        const dVn = desiredVn - vnCur;
        const rn = [-rC[2], 0, rC[0]];
        const invIrn = applyWorldInvInertia(qCol[i], bm.invInertia, rn);
        const wN = bm.invMass + vecDot(rn, invIrn);
        if (wN > 1e-12) {
          const jN = dVn / wN;
          v[i][1] += bm.invMass * jN;
          omega[i] = vecAdd(omega[i], vecScale(invIrn, jN));
        }
      }

      // Dynamic Coulomb tangential friction impulse at contact point (accounting for articulated load share).
      const vAfterN = vecAdd(v[i], vecCross(omega[i], rC));
      const vtSpeed = Math.hypot(vAfterN[0], vAfterN[2]);
      if (vtSpeed > 1e-8 && bm.friction > 0) {
        const tx = vAfterN[0] / vtSpeed;
        const tz = vAfterN[2] / vtSpeed;
        const tVec = [tx, 0, tz];
        const rt = vecCross(rC, tVec);
        const invIrt = applyWorldInvInertia(qCol[i], bm.invInertia, rt);
        const wT = bm.invMass + vecDot(rt, invIrt);
        if (wT > 1e-12) {
          const normalImpulse = Math.max(acc.totalLambdaN * invH, bm.mass * Math.abs(gravity[1]) * h, perContactWeightShare * 0.65);
          const jMax = bm.friction * normalImpulse;
          const jT = Math.min(vtSpeed / wT, jMax);
          v[i][0] -= bm.invMass * jT * tx;
          v[i][2] -= bm.invMass * jT * tz;
          omega[i] = vecAdd(omega[i], vecScale(invIrt, -jT));
        }
      }

      // Contact rolling/spin damping & near-rest micro-jitter dissipation.
      const spinDamp = Math.exp(-Math.max(4.0, bm.friction * 11.0) * h);
      omega[i] = vecScale(omega[i], spinDamp);
      const linFloorDamp = Math.exp(-Math.max(1.2, bm.friction * 3.5) * h);
      v[i][0] *= linFloorDamp;
      v[i][2] *= linFloorDamp;
      if (vecLen(v[i]) < 0.3 && vecLen(omega[i]) < 0.65) {
        v[i] = vecScale(v[i], Math.exp(-9.0 * h));
        omega[i] = vecScale(omega[i], Math.exp(-11.0 * h));
      }
    }

    // 5. Velocity-level joint angular damping & limit stop cushioning.
    for (let stepIdx = 0; stepIdx < jointCount; stepIdx++) {
      const jm = jointsMeta[stepIdx];
      const a = jm.parentIdx;
      const b = jm.childIdx;
      const ma = bodiesMeta[a];
      const mb = bodiesMeta[b];

      // Soft biological joint resistance proportional to joint damping.
      const wRel = vecSub(omega[b], omega[a]);
      const wRelMag = vecLen(wRel);
      if (wRelMag > 1e-8) {
        const dampFraction = Math.min(0.5, (0.4 + jm.damping * 3.2) * h * 10.0);
        const u = vecScale(wRel, 1 / wRelMag);
        const invIuA = applyWorldInvInertia(qCol[a], ma.invInertia, u);
        const invIuB = applyWorldInvInertia(qCol[b], mb.invInertia, u);
        const wSum = vecDot(u, invIuA) + vecDot(u, invIuB);
        if (wSum > 1e-12) {
          const jW = (wRelMag * dampFraction) / wSum;
          omega[a] = vecAdd(omega[a], vecScale(invIuA, jW));
          omega[b] = vecSub(omega[b], vecScale(invIuB, jW));
        }
      }

      // Cushion angular velocity driving into an active joint limit with dull restitution.
      const uLim = jointLimitHits[jm.index];
      if (uLim) {
        const relRate = vecDot(vecSub(omega[b], omega[a]), uLim);
        if (relRate < 0) {
          const limitRestitution = 0.04;
          const invIuA = applyWorldInvInertia(qCol[a], ma.invInertia, uLim);
          const invIuB = applyWorldInvInertia(qCol[b], mb.invInertia, uLim);
          const wSum = vecDot(uLim, invIuA) + vecDot(uLim, invIuB);
          if (wSum > 1e-12) {
            const jLim = ((1 + limitRestitution) * (-relRate)) / wSum;
            omega[a] = vecSub(omega[a], vecScale(invIuA, jLim));
            omega[b] = vecAdd(omega[b], vecScale(invIuB, jLim));
          }
        }
      }
    }

    // Safety velocity clamps.
    for (let i = 0; i < n; i++) {
      v[i] = clampVecLen(v[i], 60);
      omega[i] = clampVecLen(omega[i], 40);
    }
  }

  // Convert COM state back to bone-origin world pose & velocities, and evaluate sleep/settle.
  const nextWorld = {};
  const nextVel = {};
  let maxLinSpeed = 0;
  let maxAngSpeed = 0;
  let totalKE = 0;

  for (let i = 0; i < n; i++) {
    const bm = bodiesMeta[i];
    const rCom = quatRotateVec(q[i], bm.localOffset);
    const pBone = vecSub(x[i], rCom);
    const vBone = vecSub(v[i], vecCross(omega[i], rCom));

    const linSpd = vecLen(v[i]);
    const angSpd = vecLen(omega[i]);
    if (linSpd > maxLinSpeed) maxLinSpeed = linSpd;
    if (angSpd > maxAngSpeed) maxAngSpeed = angSpd;

    const Iw = applyWorldInertia(qCol[i], bm.inertia, omega[i]);
    totalKE += 0.5 * bm.mass * linSpd * linSpd + Math.max(0, 0.5 * vecDot(omega[i], Iw));

    nextWorld[bm.boneId] = { position: pBone, quaternion: q[i], scale: [...scales[i]] };
    nextVel[bm.boneId] = { linear: vBone, angular: omega[i] };
  }

  let nextSleeping = false;
  let nextSettleTimer = state.settleTimer ?? 0;
  if (mode === 'simulation' && activeDrive <= 0 && anyGroundContactLastSubstep) {
    const specificKE = totalKE / Math.max(1e-6, ragdoll.totalMass);
    const nearRest = (maxLinSpeed < 0.12 && maxAngSpeed < 0.28)
      || (specificKE < 0.004 && maxLinSpeed < 0.18 && maxAngSpeed < 0.4);
    if (nearRest) {
      nextSettleTimer += dt;
      if (nextSettleTimer >= 0.28) {
        nextSleeping = true;
        for (let i = 0; i < n; i++) {
          nextVel[bodiesMeta[i].boneId] = { linear: [0, 0, 0], angular: [0, 0, 0] };
        }
      }
    } else {
      nextSettleTimer = Math.max(0, nextSettleTimer - dt * 2);
    }
  } else {
    nextSettleTimer = 0;
  }

  return {
    worldPose: nextWorld,
    velocities: nextVel,
    sleeping: nextSleeping,
    settleTimer: nextSettleTimer
  };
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

  const solverMeta = buildRagdollSolverMeta(ragdoll);

  const initialLocal = {};
  for (const id of ragdoll.boneIds) initialLocal[id] = cloneTrs(ragdoll.restTransforms[id]);
  const initialWorld = localPoseToWorldPose(ragdoll, initialLocal);

  let state = {
    mode: 'animation',
    time: 0,
    transitionElapsed: 0,
    blendWeight: 0, // 0 = pure animation, 1 = pure simulation
    sleeping: false,
    settleTimer: 0,
    lastAnimLocalPose: structuredClone(initialLocal),
    lastOutputLocalPose: structuredClone(initialLocal),
    simWorldPose: structuredClone(initialWorld),
    velocities: Object.fromEntries(ragdoll.boneIds.map((id) => [id, { linear: [0, 0, 0], angular: [0, 0, 0] }])),
    transitionHistory: [{ mode: 'animation', time: 0, reason: 'init' }],
    history: []
  };

  function wake() {
    state.sleeping = false;
    state.settleTimer = 0;
  }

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
    wake();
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
    wake();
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
    wake();
    setMode('recovering', 'trigger-recovery');
    return state.mode;
  }

  function applyImpulse(boneId, impulse, worldPoint = undefined) {
    const idx = solverMeta.indexByBoneId.get(boneId);
    if (idx === undefined) {
      throw new RangeError(`Unknown ragdoll boneId "${String(boneId)}".`);
    }
    const J = assertFiniteVec(impulse, 3, 'impulse');
    const pt = worldPoint === undefined || worldPoint === null
      ? null
      : assertFiniteVec(worldPoint, 3, 'worldPoint');

    const bm = solverMeta.bodiesMeta[idx];
    const pose = cloneTrs(state.simWorldPose[boneId]);
    const prevVel = state.velocities[boneId] ?? { linear: [0, 0, 0], angular: [0, 0, 0] };

    const rCom = quatRotateVec(pose.quaternion, bm.localOffset);
    const comPos = vecAdd(pose.position, rCom);
    const vComOld = vecAdd(prevVel.linear, vecCross(prevVel.angular, rCom));

    const deltaLinear = vecScale(J, bm.invMass);
    let deltaAngular = [0, 0, 0];
    if (pt) {
      const lever = vecSub(pt, comPos);
      const torqueImpulse = vecCross(lever, J);
      const qCol = quatNormalize(quatMultiply(pose.quaternion, bm.colQuat));
      deltaAngular = applyWorldInvInertia(qCol, bm.invInertia, torqueImpulse);
    }

    const vComNew = clampVecLen(vecAdd(vComOld, deltaLinear), 60);
    const omegaNew = clampVecLen(vecAdd(prevVel.angular, deltaAngular), 40);
    const vBoneNew = vecSub(vComNew, vecCross(omegaNew, rCom));

    state.velocities[boneId] = { linear: vBoneNew, angular: omegaNew };
    wake();

    return {
      boneId,
      deltaLinear,
      deltaAngular,
      linear: [...vBoneNew],
      angular: [...omegaNew]
    };
  }

  function getKineticEnergy() {
    if (state.mode === 'animation') return 0;
    return computeRagdollKineticEnergy(state.simWorldPose, state.velocities, solverMeta);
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
      state.sleeping = false;
      state.settleTimer = 0;
      state.simWorldPose = structuredClone(animWorld);
      state.lastOutputLocalPose = structuredClone(animLocal);
    } else {
      // Determine effective backward-Euler PD drive (ramps up smoothly during recovering).
      let effectiveActiveDrive = activeDriveStrength;
      let recoveryAlpha = 0;
      if (state.mode === 'recovering') {
        const nextElapsed = state.transitionElapsed + stepDt;
        const tRec = clampNum(nextElapsed / recoveryDuration, 0, 1);
        recoveryAlpha = smoothstep01(tRec);
        effectiveActiveDrive = Math.max(activeDriveStrength, 0.25 + 0.75 * recoveryAlpha);
      }

      // Advance simulation while in blending, simulation, or recovering.
      const simResult = customSimStep
        ? customSimStep(structuredClone(state), ragdoll, stepDt, animWorld)
        : defaultSimStep(state, ragdoll, stepDt, animWorld, {
            gravity,
            floorY,
            activeDriveStrength,
            effectiveActiveDrive,
            recoveryAlpha,
            pdStiffness,
            pdDamping,
            pdMaxTorque
          }, solverMeta);
      state.simWorldPose = simResult.worldPose;
      state.velocities = simResult.velocities;
      if (typeof simResult.sleeping === 'boolean') state.sleeping = simResult.sleeping;
      if (isFiniteNum(simResult.settleTimer)) state.settleTimer = simResult.settleTimer;
      const simLocal = worldPoseToLocalPose(ragdoll, state.simWorldPose);

      if (state.mode === 'blending') {
        state.transitionElapsed += stepDt;
        const t = Math.min(1, state.transitionElapsed / blendDuration);
        state.blendWeight = smoothstep01(t);
        state.lastOutputLocalPose = blendPoses(animLocal, simLocal, state.blendWeight, ragdoll);
        if (t >= 1 - 1e-9) {
          state.blendWeight = 1;
          setMode('simulation', 'blend-complete');
        }
      } else if (state.mode === 'simulation') {
        state.blendWeight = 1;
        state.lastOutputLocalPose = simLocal;
      } else if (state.mode === 'recovering') {
        state.transitionElapsed += stepDt;
        const t = Math.min(1, state.transitionElapsed / recoveryDuration);
        state.blendWeight = 1 - smoothstep01(t);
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
    getKineticEnergy,
    isSleeping: () => Boolean(state.sleeping),
    wake,
    applyImpulse,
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
      if (typeof state.sleeping !== 'boolean') state.sleeping = false;
      if (!isFiniteNum(state.settleTimer)) state.settleTimer = 0;
      if (state.sleeping && state.velocities) {
        for (const id of ragdoll.boneIds) {
          const vel = state.velocities[id];
          if (vel && (vecLen(vel.linear) > 0.05 || vecLen(vel.angular) > 0.1)) {
            wake();
            break;
          }
        }
      }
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
