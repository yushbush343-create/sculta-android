// G5.08: Generalized IK/FK solvers extending ik.mjs with swing-twist decomposition,
// CCD, constrained FABRIK, analytic two-bone IK with end orientation & continuity,
// target spaces, moving-parent rig chains, unreachable feedback, and pure IK/FK switching.

import {
  composeMatrix,
  multiply,
  invert,
  transformPoint,
  worldPoseMatrices,
  quatIdentity,
  quatDot,
  quatNormalize,
  quatConjugate,
  quatInverse,
  quatMultiply,
  quatRotateVec,
  quatFromAxisAngle,
  quatSlerp,
  makeIssue,
  okResult,
  failResult
} from './rig-contract.mjs';
import { solveTwoBone, solveChain, limitCone } from './ik.mjs';
import { decomposeMatrix } from './skeleton-edit.mjs';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function isVec3(v) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function normVec(v, fallback = [0, 1, 0]) {
  const l = vlen(v);
  if (!Number.isFinite(l) || l < 1e-12) return [...fallback];
  return [v[0] / l, v[1] / l, v[2] / l];
}

function perpendicularHint(axis) {
  const ref = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  return normVec(cross(axis, ref), [1, 0, 0]);
}

function buildPoseMap(rig, poseMap) {
  const out = new Map();
  for (const b of rig.bones) {
    const src = poseMap instanceof Map ? poseMap.get(b.id) : (poseMap && poseMap[b.id]);
    out.set(b.id, src ? structuredClone(src) : structuredClone(b.restTransform));
  }
  return out;
}

// ---------- Quaternion / Swing-Twist / Cone Helpers ----------

export function quaternionBetweenDirs(a, b) {
  const ua = normVec(a, [0, 0, 0]);
  const ub = normVec(b, [0, 0, 0]);
  if (vlen(ua) < 1e-9 || vlen(ub) < 1e-9) return quatIdentity();
  const d = dot(ua, ub);
  // A 0.0014 rad dead zone can leave ~0.5 mm residual foot drift on
  // metre-scale rigs. Retain sub-degree corrections except roundoff.
  if (d > 1 - 1e-12) return quatIdentity();
  if (d < -0.999999) {
    const axis = perpendicularHint(ua);
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(ua, ub);
  return quatNormalize([c[0], c[1], c[2], 1 + d]);
}

// Norel / Allen Chou swing-twist decomposition: q = swing * twist.
// Handles the 180-degree singularity cleanly.
export function swingTwistDecompose(q, axis = [0, 1, 0]) {
  const qn = quatNormalize(q);
  const u = normVec(axis, [0, 1, 0]);
  const r = [qn[0], qn[1], qn[2]];
  const p = mul(u, dot(r, u));
  const twistLen = Math.hypot(p[0], p[1], p[2], qn[3]);
  let twist;
  if (twistLen < 1e-9) {
    // 180° pure swing singularity: twist is identity, entire rotation is swing.
    twist = quatIdentity();
  } else {
    twist = [p[0] / twistLen, p[1] / twistLen, p[2] / twistLen, qn[3] / twistLen];
    if (twist[3] < 0) twist = [-twist[0], -twist[1], -twist[2], -twist[3]];
  }
  const swing = quatNormalize(quatMultiply(qn, quatConjugate(twist)));
  const twistSin = dot([twist[0], twist[1], twist[2]], u);
  let twistAngle = 2 * Math.atan2(twistSin, twist[3]);
  if (twistAngle > Math.PI) twistAngle -= 2 * Math.PI;
  if (twistAngle < -Math.PI) twistAngle += 2 * Math.PI;
  return { swing, twist, twistAngle };
}

export function clampSwingTwist(q, axis = [0, 1, 0], limits = {}) {
  const u = normVec(axis, [0, 1, 0]);
  const { swing, twistAngle } = swingTwistDecompose(q, u);
  let clampedTwistAngle = twistAngle;
  if (Number.isFinite(limits.minTwist)) clampedTwistAngle = Math.max(limits.minTwist, clampedTwistAngle);
  if (Number.isFinite(limits.maxTwist)) clampedTwistAngle = Math.min(limits.maxTwist, clampedTwistAngle);
  const clampedTwist = quatFromAxisAngle(u, clampedTwistAngle);

  let clampedSwing = swing;
  if (Number.isFinite(limits.maxSwing) && limits.maxSwing >= 0) {
    const swW = clamp(swing[3] < 0 ? -swing[3] : swing[3], -1, 1);
    const swingAngle = 2 * Math.acos(swW);
    if (swingAngle > limits.maxSwing) {
      const sign = swing[3] < 0 ? -1 : 1;
      const swVec = [swing[0] * sign, swing[1] * sign, swing[2] * sign];
      const swAxis = normVec(swVec, perpendicularHint(u));
      clampedSwing = quatFromAxisAngle(swAxis, limits.maxSwing);
    }
  }
  return quatNormalize(quatMultiply(clampedSwing, clampedTwist));
}

export function clampConeDirection(direction, axis, maxAngleRad) {
  if (!Number.isFinite(maxAngleRad) || maxAngleRad >= Math.PI - 1e-7) return normVec(direction, axis);
  const safeMax = Math.max(0, maxAngleRad);
  if (vlen(direction) < 1e-12 || vlen(axis) < 1e-12) return normVec(axis, [0, 1, 0]);
  return limitCone(direction, axis, safeMax);
}

// ---------- Target Space Conversion ----------

export function resolveTargetPosition(target, space = 'world', context = {}) {
  if (!isVec3(target)) throw new TypeError('IK target must be a 3D finite vector.');
  if (space === 'world' || !space) return [...target];
  if (space === 'parent' && context.parentWorld) {
    return transformPoint(context.parentWorld, target);
  }
  if (space === 'local' && context.rootWorld) {
    return transformPoint(context.rootWorld, target);
  }
  if (space === 'bone' && context.targetBoneWorld) {
    return transformPoint(context.targetBoneWorld, target);
  }
  return [...target];
}

// ---------- Analytic Two-Bone IK ----------

export function solveTwoBoneIK(options = {}) {
  try {
    const {
      root,
      lengths,
      target,
      pole = null,
      restDirs = [[1, 0, 0], [1, 0, 0]],
      endOrientation = null,
      targetSpace = 'world',
      parentWorld = null,
      limits = null,
      previousMid = null
    } = options;

    if (!isVec3(root)) return failResult([makeIssue('IK_INVALID_ROOT', 'error', 'Root must be a finite vec3.')]);
    if (!isVec3(target)) return failResult([makeIssue('IK_INVALID_TARGET', 'error', 'Target must be a finite vec3.')]);
    if (!Array.isArray(lengths) || lengths.length !== 2 || !lengths.every((l) => Number.isFinite(l) && l > 1e-9)) {
      return failResult([makeIssue('IK_INVALID_LENGTHS', 'error', 'Two-bone IK requires two positive lengths.')]);
    }
    const targetWorld = resolveTargetPosition(target, targetSpace, { parentWorld });
    const [l1, l2] = lengths;
    const rawDist = vlen(sub(targetWorld, root));
    const reachMax = l1 + l2;
    const reachMin = Math.abs(l1 - l2);

    // Pole selection with continuity fallback when pole lies near the limb line
    const toTarget = sub(targetWorld, root);
    const dir = rawDist > 1e-9 ? normVec(toTarget) : normVec(restDirs[0], [0, 1, 0]);
    let effectivePole = pole && isVec3(pole) ? [...pole] : null;
    if (effectivePole) {
      const off = sub(effectivePole, root);
      const proj = sub(off, mul(dir, dot(off, dir)));
      if (vlen(proj) < 1e-6) {
        if (previousMid && isVec3(previousMid)) {
          const prevOff = sub(previousMid, root);
          const prevProj = sub(prevOff, mul(dir, dot(prevOff, dir)));
          if (vlen(prevProj) > 1e-6) effectivePole = add(root, prevProj);
        }
      }
    } else if (previousMid && isVec3(previousMid)) {
      effectivePole = [...previousMid];
    } else {
      effectivePole = add(root, perpendicularHint(dir));
    }

    const mappedLimits = limits && (Number.isFinite(limits.minFlex) || Number.isFinite(limits.maxFlex) || Number.isFinite(limits.min) || Number.isFinite(limits.max))
      ? {
          min: Number.isFinite(limits.minFlex) ? limits.minFlex : (Number.isFinite(limits.min) ? limits.min : 0),
          max: Number.isFinite(limits.maxFlex) ? limits.maxFlex : (Number.isFinite(limits.max) ? limits.max : Math.PI)
        }
      : undefined;

    const solved = solveTwoBone(root, [l1, l2], targetWorld, effectivePole, mappedLimits);
    const error = vlen(sub(solved.tip, targetWorld));
    const reached = error <= 1e-4;
    let reason = 'reached';
    if (!reached) {
      if (rawDist > reachMax - 1e-6) reason = 'too_far';
      else if (rawDist < reachMin + 1e-6) reason = 'too_close';
      else reason = 'limited';
    }

    const rot0 = quaternionBetweenDirs(restDirs[0], sub(solved.mid, solved.root));
    const rot1 = quaternionBetweenDirs(restDirs[1], sub(solved.tip, solved.mid));
    const endQuaternion = endOrientation ? quatNormalize(endOrientation) : rot1;

    return okResult({
      solver: 'two-bone',
      root: solved.root,
      mid: solved.mid,
      tip: solved.tip,
      rotations: [rot0, rot1],
      endQuaternion,
      reached,
      reason,
      distance: rawDist,
      reachMin,
      reachMax,
      error
    });
  } catch (err) {
    return failResult([makeIssue('IK_TWOBONE_FAILED', 'error', err.message)]);
  }
}

// ---------- FABRIK Long-Chain Solver ----------

function computeChainLengths(points) {
  const lens = [];
  for (let i = 0; i < points.length - 1; i++) lens.push(vlen(sub(points[i + 1], points[i])));
  return lens;
}

function rotationsFromPoints(points, restPoints) {
  const rots = [];
  for (let i = 0; i < points.length - 1; i++) {
    const restDir = sub(restPoints[i + 1], restPoints[i]);
    const curDir = sub(points[i + 1], points[i]);
    rots.push(quaternionBetweenDirs(restDir, curDir));
  }
  return rots;
}

export function solveFABRIK(points, target, options = {}) {
  try {
    if (!Array.isArray(points) || points.length < 2 || !points.every(isVec3)) {
      return failResult([makeIssue('IK_INVALID_CHAIN', 'error', 'FABRIK requires at least 2 finite 3D points.')]);
    }
    if (!isVec3(target)) return failResult([makeIssue('IK_INVALID_TARGET', 'error', 'Target must be a finite vec3.')]);
    const lengths = computeChainLengths(points);
    if (lengths.some((l) => l <= 1e-10)) {
      return failResult([makeIssue('IK_ZERO_LENGTH_BONE', 'error', 'Chain contains a zero-length bone.')]);
    }
    const totalReach = lengths.reduce((s, l) => s + l, 0);
    const iterations = Number.isInteger(options.iterations) ? Math.max(1, options.iterations) : 32;
    const tolerance = Number.isFinite(options.tolerance) ? Math.max(1e-7, options.tolerance) : 1e-4;
    const pinRoot = options.pinRoot !== false;
    const coneLimits = options.coneLimits;
    const hasCones = coneLimits != null;
    const coneFor = (i) => Array.isArray(coneLimits) ? coneLimits[i] : coneLimits;

    const root = [...points[0]];
    const rawDist = vlen(sub(target, root));
    let out;

    if (!hasCones && pinRoot) {
      // Delegate core unconstrained/fold-safe FABRIK to existing ik.mjs implementation.
      out = solveChain(points, target, { iterations, tolerance });
    } else {
      out = points.map((p) => [...p]);
      for (let it = 0; it < iterations; it++) {
        if (vlen(sub(out.at(-1), target)) <= tolerance) break;
        // Backward pass (tip -> root)
        out[out.length - 1] = [...target];
        for (let i = out.length - 2; i >= 0; i--) {
          const dir = normVec(sub(out[i], out[i + 1]), sub(points[i], points[i + 1]));
          out[i] = add(out[i + 1], mul(dir, lengths[i]));
        }
        // Forward pass (root -> tip)
        if (pinRoot) out[0] = [...root];
        for (let i = 0; i < out.length - 1; i++) {
          let dir = normVec(sub(out[i + 1], out[i]), sub(points[i + 1], points[i]));
          if (hasCones) {
            const c = coneFor(i);
            if (Number.isFinite(c) && c >= 0 && c < Math.PI) {
              const refAxis = i === 0
                ? normVec(sub(points[1], points[0]))
                : normVec(sub(out[i], out[i - 1]));
              dir = clampConeDirection(dir, refAxis, c);
            }
          }
          out[i + 1] = add(out[i], mul(dir, lengths[i]));
        }
      }
    }

    const error = vlen(sub(out.at(-1), target));
    const reached = error <= Math.max(tolerance, 1e-3);
    const reason = reached ? 'reached' : (rawDist > totalReach - 1e-6 ? 'too_far' : (hasCones ? 'limited' : 'max_iterations'));

    return okResult({
      solver: 'fabrik',
      points: out,
      lengths,
      totalReach,
      reached,
      reason,
      error,
      iterations,
      rotations: rotationsFromPoints(out, points)
    });
  } catch (err) {
    return failResult([makeIssue('IK_FABRIK_FAILED', 'error', err.message)]);
  }
}

// ---------- CCD Long-Chain Solver ----------

export function solveCCD(points, target, options = {}) {
  try {
    if (!Array.isArray(points) || points.length < 2 || !points.every(isVec3)) {
      return failResult([makeIssue('IK_INVALID_CHAIN', 'error', 'CCD requires at least 2 finite 3D points.')]);
    }
    if (!isVec3(target)) return failResult([makeIssue('IK_INVALID_TARGET', 'error', 'Target must be a finite vec3.')]);
    const lengths = computeChainLengths(points);
    if (lengths.some((l) => l <= 1e-10)) {
      return failResult([makeIssue('IK_ZERO_LENGTH_BONE', 'error', 'Chain contains a zero-length bone.')]);
    }
    const totalReach = lengths.reduce((s, l) => s + l, 0);
    const iterations = Number.isInteger(options.iterations) ? Math.max(1, options.iterations) : 48;
    const tolerance = Number.isFinite(options.tolerance) ? Math.max(1e-7, options.tolerance) : 1e-3;
    const damping = Number.isFinite(options.damping) ? clamp(options.damping, 0.05, 1) : 1;
    const maxStep = Number.isFinite(options.maxStepAngle) ? Math.max(1e-4, options.maxStepAngle) : Math.PI;
    const coneLimits = options.coneLimits;
    const coneFor = (i) => Array.isArray(coneLimits) ? coneLimits[i] : coneLimits;
    const restDirs = points.slice(1).map((p, i) => normVec(sub(p, points[i])));
    const out = points.map((p) => [...p]);
    let usedIterations = 0;

    for (let it = 0; it < iterations; it++) {
      usedIterations = it + 1;
      if (vlen(sub(out.at(-1), target)) <= tolerance) break;
      for (let i = out.length - 2; i >= 0; i--) {
        const pivot = out[i];
        const toEff = sub(out.at(-1), pivot);
        const toTgt = sub(target, pivot);
        if (vlen(toEff) < 1e-9 || vlen(toTgt) < 1e-9) continue;
        let q = quaternionBetweenDirs(toEff, toTgt);
        const angle = 2 * Math.acos(clamp(Math.abs(q[3]), -1, 1));
        if (angle < 1e-7) continue;
        const scaled = Math.min(angle * damping, maxStep);
        if (scaled < angle - 1e-9) {
          q = quatSlerp(quatIdentity(), q, scaled / angle);
        }
        // Apply q to all downstream points around pivot
        for (let j = i + 1; j < out.length; j++) {
          out[j] = add(pivot, quatRotateVec(q, sub(out[j], pivot)));
        }
        // Enforce optional cone limit around rest direction (relative to parent direction)
        const c = coneFor(i);
        if (Number.isFinite(c) && c >= 0 && c < Math.PI) {
          const refAxis = i === 0 ? restDirs[0] : normVec(sub(out[i], out[i - 1]));
          const segDir = normVec(sub(out[i + 1], out[i]));
          const clampedDir = clampConeDirection(segDir, refAxis, c);
          if (vlen(sub(clampedDir, segDir)) > 1e-7) {
            const corr = quaternionBetweenDirs(segDir, clampedDir);
            for (let j = i + 1; j < out.length; j++) {
              out[j] = add(pivot, quatRotateVec(corr, sub(out[j], pivot)));
            }
          }
        }
      }
    }

    // Re-enforce exact bone lengths along final directions to prevent drift
    for (let i = 0; i < out.length - 1; i++) {
      const dir = normVec(sub(out[i + 1], out[i]), restDirs[i]);
      out[i + 1] = add(out[i], mul(dir, lengths[i]));
    }

    const error = vlen(sub(out.at(-1), target));
    const rawDist = vlen(sub(target, points[0]));
    const reached = error <= Math.max(tolerance, 5e-3);
    const reason = reached ? 'reached' : (rawDist > totalReach - 1e-6 ? 'too_far' : (coneLimits != null ? 'limited' : 'max_iterations'));

    return okResult({
      solver: 'ccd',
      points: out,
      lengths,
      totalReach,
      reached,
      reason,
      error,
      iterations: usedIterations,
      rotations: rotationsFromPoints(out, points)
    });
  } catch (err) {
    return failResult([makeIssue('IK_CCD_FAILED', 'error', err.message)]);
  }
}

export function solveChainIK(points, target, options = {}) {
  const mode = options.solver ?? 'auto';
  if (mode === 'ccd') return solveCCD(points, target, options);
  if (mode === 'fabrik') return solveFABRIK(points, target, options);
  if (mode === 'two-bone' || (mode === 'auto' && Array.isArray(points) && points.length === 3)) {
    const lengths = computeChainLengths(points);
    const restDirs = [normVec(sub(points[1], points[0])), normVec(sub(points[2], points[1]))];
    const res = solveTwoBoneIK({
      root: points[0],
      lengths,
      target,
      pole: options.pole ?? points[1],
      restDirs,
      limits: options.limits,
      previousMid: options.previousMid ?? points[1]
    });
    if (!res.ok) return res;
    const v = res.value;
    return okResult({
      solver: 'two-bone',
      points: [v.root, v.mid, v.tip],
      lengths,
      totalReach: lengths[0] + lengths[1],
      reached: v.reached,
      reason: v.reason,
      error: v.error,
      iterations: 1,
      rotations: v.rotations
    });
  }
  return solveFABRIK(points, target, options);
}

// ---------- Rig-Space Chain Solver (handles moving parents!) ----------

export function solveRigChainIK(rig, poseMap, chainBoneIds, target, options = {}) {
  try {
    if (!rig?.bones?.length) return failResult([makeIssue('IK_INVALID_RIG', 'error', 'A valid rig is required.')]);
    if (!Array.isArray(chainBoneIds) || chainBoneIds.length < 2) {
      return failResult([makeIssue('IK_INVALID_CHAIN', 'error', 'Chain requires at least 2 bone IDs.')]);
    }
    const byId = new Map(rig.bones.map((b) => [b.id, b]));
    for (let i = 0; i < chainBoneIds.length; i++) {
      const id = chainBoneIds[i];
      if (!byId.has(id)) return failResult([makeIssue('IK_BONE_MISSING', 'error', `Chain bone "${id}" not found.`, { boneId: id })]);
      if (i > 0 && byId.get(id).parentId !== chainBoneIds[i - 1]) {
        return failResult([makeIssue('IK_NON_CONTIGUOUS', 'error', `Bone "${id}" is not a direct child of "${chainBoneIds[i - 1]}".`, { boneId: id })]);
      }
    }

    const workingPose = buildPoseMap(rig, poseMap);
    const initialWorld = worldPoseMatrices(rig, workingPose);
    const chainPoints = chainBoneIds.map((id) => {
      const m = initialWorld[rig.boneIndexById.get(id)];
      return [m[12], m[13], m[14]];
    });

    const rootBone = byId.get(chainBoneIds[0]);
    const parentWorld = rootBone.parentId ? initialWorld[rig.boneIndexById.get(rootBone.parentId)] : null;
    const rootWorld = initialWorld[rig.boneIndexById.get(chainBoneIds[0])];
    const targetBoneWorld = options.targetBoneId && byId.has(options.targetBoneId)
      ? initialWorld[rig.boneIndexById.get(options.targetBoneId)]
      : null;

    const targetWorld = resolveTargetPosition(target, options.targetSpace ?? 'world', {
      parentWorld,
      rootWorld,
      targetBoneWorld
    });

    let poleWorld = options.pole ?? null;
    if (poleWorld && options.poleSpace && options.poleSpace !== 'world') {
      poleWorld = resolveTargetPosition(poleWorld, options.poleSpace, { parentWorld, rootWorld });
    }

    const solved = solveChainIK(chainPoints, targetWorld, { ...options, pole: poleWorld });
    if (!solved.ok) return solved;
    const desiredPts = solved.value.points;

    // Apply desired world segment directions back into parent-local quaternions cleanly.
    for (let i = 0; i < chainBoneIds.length - 1; i++) {
      const id = chainBoneIds[i];
      const nextId = chainBoneIds[i + 1];
      const bone = byId.get(id);
      const curWorldMats = worldPoseMatrices(rig, workingPose);
      const boneIdx = rig.boneIndexById.get(id);
      const nextIdx = rig.boneIndexById.get(nextId);
      const bonePos = [curWorldMats[boneIdx][12], curWorldMats[boneIdx][13], curWorldMats[boneIdx][14]];
      const nextPos = [curWorldMats[nextIdx][12], curWorldMats[nextIdx][13], curWorldMats[nextIdx][14]];
      const curDir = sub(nextPos, bonePos);
      const desDir = sub(desiredPts[i + 1], bonePos);
      if (vlen(curDir) < 1e-9 || vlen(desDir) < 1e-9) continue;

      const deltaW = quaternionBetweenDirs(curDir, desDir);
      const boneDecomp = decomposeMatrix(curWorldMats[boneIdx]);
      const newWorldQ = quatNormalize(quatMultiply(deltaW, boneDecomp.quaternion));
      const parentWorldQ = bone.parentId
        ? decomposeMatrix(curWorldMats[rig.boneIndexById.get(bone.parentId)]).quaternion
        : quatIdentity();
      let newLocalQ = quatNormalize(quatMultiply(quatInverse(parentWorldQ), newWorldQ));

      // Apply optional rest-relative cone limit
      if (options.coneLimits != null) {
        const c = Array.isArray(options.coneLimits) ? options.coneLimits[i] : options.coneLimits;
        if (Number.isFinite(c) && c >= 0 && c < Math.PI) {
          const restQ = bone.restTransform.quaternion;
          const relQ = quatMultiply(quatInverse(restQ), newLocalQ);
          const segAxis = normVec(byId.get(nextId).restTransform.position);
          const clampedRel = clampSwingTwist(relQ, segAxis, { maxSwing: c });
          newLocalQ = quatNormalize(quatMultiply(restQ, clampedRel));
        }
      }

      const prev = workingPose.get(id);
      workingPose.set(id, { ...prev, quaternion: newLocalQ });
    }

    if (options.endOrientation) {
      const endId = chainBoneIds.at(-1);
      const endBone = byId.get(endId);
      const curWorldMats = worldPoseMatrices(rig, workingPose);
      const parentWorldQ = endBone.parentId
        ? decomposeMatrix(curWorldMats[rig.boneIndexById.get(endBone.parentId)]).quaternion
        : quatIdentity();
      const localEndQ = quatNormalize(quatMultiply(quatInverse(parentWorldQ), quatNormalize(options.endOrientation)));
      const prev = workingPose.get(endId);
      workingPose.set(endId, { ...prev, quaternion: localEndQ });
    }

    const finalWorld = worldPoseMatrices(rig, workingPose);
    const tipMat = finalWorld[rig.boneIndexById.get(chainBoneIds.at(-1))];
    const finalTip = [tipMat[12], tipMat[13], tipMat[14]];
    const finalError = vlen(sub(finalTip, targetWorld));

    return okResult({
      poseMap: workingPose,
      chainWorldPoints: chainBoneIds.map((id) => {
        const m = finalWorld[rig.boneIndexById.get(id)];
        return [m[12], m[13], m[14]];
      }),
      solver: solved.value.solver,
      reached: finalError <= Math.max(options.tolerance ?? 1e-3, 1e-3),
      reason: finalError <= Math.max(options.tolerance ?? 1e-3, 1e-3) ? 'reached' : solved.value.reason,
      error: finalError,
      iterations: solved.value.iterations
    });
  } catch (err) {
    return failResult([makeIssue('IK_RIG_SOLVE_FAILED', 'error', err.message)]);
  }
}

// ---------- Pose-Preserving IK/FK Switching ----------

export function createIKFKSwitchState(rig, poseMap, chainBoneIds, options = {}) {
  try {
    if (!rig?.bones?.length || !Array.isArray(chainBoneIds) || chainBoneIds.length < 2) {
      return failResult([makeIssue('IKFK_INVALID_ARGS', 'error', 'Valid rig and chain of >=2 bones required.')]);
    }
    const cleanPose = buildPoseMap(rig, poseMap);
    const worldMats = worldPoseMatrices(rig, cleanPose);
    const tipIdx = rig.boneIndexById.get(chainBoneIds.at(-1));
    const midIdx = rig.boneIndexById.get(chainBoneIds[Math.floor(chainBoneIds.length / 2)]);
    if (tipIdx === undefined || midIdx === undefined) {
      return failResult([makeIssue('IKFK_BONE_MISSING', 'error', 'Chain bone missing in rig.')]);
    }
    const tipDecomp = decomposeMatrix(worldMats[tipIdx]);
    const midDecomp = decomposeMatrix(worldMats[midIdx]);
    return okResult({
      rig,
      chainBoneIds: [...chainBoneIds],
      mode: options.mode === 'ik' ? 'ik' : 'fk',
      influence: Number.isFinite(options.influence) ? clamp(options.influence, 0, 1) : 1,
      fkPose: Object.fromEntries(chainBoneIds.map((id) => [id, structuredClone(cleanPose.get(id))])),
      target: tipDecomp.position,
      pole: midDecomp.position,
      endOrientation: tipDecomp.quaternion,
      solver: options.solver ?? 'auto',
      coneLimits: options.coneLimits ?? null,
      limits: options.limits ?? null
    });
  } catch (err) {
    return failResult([makeIssue('IKFK_CREATE_FAILED', 'error', err.message)]);
  }
}

export function switchIKFK(state, targetMode, poseMap) {
  try {
    if (targetMode !== 'ik' && targetMode !== 'fk') {
      return failResult([makeIssue('IKFK_INVALID_MODE', 'error', `Invalid mode "${targetMode}"; expected "ik" or "fk".`)]);
    }
    const basePose = buildPoseMap(state.rig, poseMap);
    if (targetMode === 'ik') {
      // Capture exact current FK world state so switching to IK causes zero pop.
      const worldMats = worldPoseMatrices(state.rig, basePose);
      const tipIdx = state.rig.boneIndexById.get(state.chainBoneIds.at(-1));
      const midIdx = state.rig.boneIndexById.get(state.chainBoneIds[Math.floor(state.chainBoneIds.length / 2)]);
      const tipDecomp = decomposeMatrix(worldMats[tipIdx]);
      const midDecomp = decomposeMatrix(worldMats[midIdx]);
      return okResult({
        ...state,
        mode: 'ik',
        fkPose: Object.fromEntries(state.chainBoneIds.map((id) => [id, structuredClone(basePose.get(id))])),
        target: tipDecomp.position,
        pole: midDecomp.position,
        endOrientation: tipDecomp.quaternion,
        poseMap: basePose
      });
    }
    // Switching IK -> FK: evaluate IK at current target/pole, blend with FK by influence, store as FK.
    const solved = solveRigChainIK(state.rig, basePose, state.chainBoneIds, state.target, {
      solver: state.solver,
      pole: state.pole,
      endOrientation: state.endOrientation,
      coneLimits: state.coneLimits,
      limits: state.limits
    });
    if (!solved.ok) return solved;
    const outPose = buildPoseMap(state.rig, basePose);
    const t = clamp(state.influence ?? 1, 0, 1);
    for (const id of state.chainBoneIds) {
      const ikTr = solved.value.poseMap.get(id);
      const fkTr = state.fkPose[id] ?? basePose.get(id);
      outPose.set(id, {
        position: ikTr.position.map((v, k) => fkTr.position[k] + (v - fkTr.position[k]) * t),
        quaternion: quatSlerp(fkTr.quaternion, ikTr.quaternion, t),
        scale: ikTr.scale.map((v, k) => fkTr.scale[k] + (v - fkTr.scale[k]) * t)
      });
    }
    return okResult({
      ...state,
      mode: 'fk',
      fkPose: Object.fromEntries(state.chainBoneIds.map((id) => [id, structuredClone(outPose.get(id))])),
      poseMap: outPose
    });
  } catch (err) {
    return failResult([makeIssue('IKFK_SWITCH_FAILED', 'error', err.message)]);
  }
}
