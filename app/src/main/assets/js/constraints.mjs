// G5.09: Bone constraint solver implementing all 10 rig-contract types:
// hinge, swingTwist, cone, rotationLimit, translationLimit, aim,
// copyTransform, parent, ik, stretchTo.
// Includes dependency-cycle detection, deterministic topological solve order,
// simultaneous stacked controls, influence blending, and baking to animation tracks.

import {
  CONSTRAINT_TYPES,
  composeMatrix,
  multiply,
  invert,
  transformPoint,
  worldRestMatrices,
  worldPoseMatrices,
  quatIdentity,
  quatNormalize,
  quatInverse,
  quatMultiply,
  quatRotateVec,
  quatFromAxisAngle,
  quatFromEulerXYZ,
  quatSlerp,
  makeIssue,
  okResult,
  failResult
} from './rig-contract.mjs';
import { createAnimationTrack } from './animation-core.mjs';
import { sampleRigPose } from './rigging-core.mjs';
import { decomposeMatrix } from './skeleton-edit.mjs';
import {
  quaternionBetweenDirs,
  swingTwistDecompose,
  clampSwingTwist,
  solveRigChainIK
} from './ik-solvers.mjs';

const CONSTRAINT_TYPE_SET = new Set(CONSTRAINT_TYPES);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const lerpVec3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
const normVec = (v, fallback = [0, 1, 0]) => {
  const l = vlen(v);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [...fallback];
};

// Inverse of rig-contract quatFromEulerXYZ (intrinsic XYZ: R = Rx * Ry * Rz)
export function eulerXYZFromQuat(q) {
  const qn = quatNormalize(q);
  const x = qn[0], y = qn[1], z = qn[2], w = qn[3];
  const m00 = 1 - 2 * (y * y + z * z);
  const m01 = 2 * (x * y - w * z);
  const m02 = 2 * (x * z + w * y);
  const m11 = 1 - 2 * (x * x + z * z);
  const m12 = 2 * (y * z - w * x);
  const m21 = 2 * (y * z + w * x);
  const m22 = 1 - 2 * (x * x + y * y);

  const sinY = clamp(m02, -1, 1);
  const ry = Math.asin(sinY);
  let rx, rz;
  if (Math.abs(sinY) < 0.999999) {
    rx = Math.atan2(-m12, m22);
    rz = Math.atan2(-m01, m00);
  } else {
    rx = Math.atan2(m21, m11);
    rz = 0;
  }
  return [rx, ry, rz];
}

function buildPoseMap(rig, poseMap) {
  const out = new Map();
  for (const b of rig.bones) {
    const src = poseMap instanceof Map ? poseMap.get(b.id) : (poseMap && poseMap[b.id]);
    out.set(b.id, src ? structuredClone(src) : structuredClone(b.restTransform));
  }
  return out;
}

function getConstraintChain(rig, constraint) {
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  const chainLen = Math.max(2, Number.isInteger(constraint.params?.chainLength) ? constraint.params.chainLength : 3);
  const rev = [];
  let cur = byId.get(constraint.boneId);
  while (cur && rev.length < chainLen) {
    rev.push(cur.id);
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return rev.reverse();
}

function getControlledBoneIds(rig, constraint) {
  if (constraint.type === 'ik') return getConstraintChain(rig, constraint);
  return [constraint.boneId];
}

function getDependencyBoneIds(rig, constraint) {
  const deps = new Set();
  if (constraint.targetBoneId) deps.add(constraint.targetBoneId);
  if (constraint.params?.poleBoneId) deps.add(constraint.params.poleBoneId);
  return [...deps];
}

// ---------- Graph, Cycle Detection & Topological Solve Order ----------

export function buildConstraintGraph(rig, constraints = []) {
  const active = constraints.filter((c) => c && c.enabled !== false);
  const producersByBone = new Map();
  for (const c of active) {
    for (const bid of getControlledBoneIds(rig, c)) {
      if (!producersByBone.has(bid)) producersByBone.set(bid, []);
      producersByBone.get(bid).push(c.id);
    }
  }
  // Constraint A depends on constraint B if B writes to a bone A reads (target/pole)
  // and B is not the exact same constraint.
  const edges = new Map(); // constraintId -> Set(dependentConstraintId)
  const inDegree = new Map();
  const byId = new Map();
  for (const c of active) {
    byId.set(c.id, c);
    edges.set(c.id, new Set());
    inDegree.set(c.id, 0);
  }
  for (const c of active) {
    const depBones = getDependencyBoneIds(rig, c);
    for (const db of depBones) {
      const producers = producersByBone.get(db) || [];
      for (const pid of producers) {
        if (pid === c.id) continue;
        // Skip self-bone stacking dependency (handled by array order)
        const prod = byId.get(pid);
        if (prod.boneId === c.boneId && c.type !== 'ik' && prod.type !== 'ik') continue;
        if (!edges.get(pid).has(c.id)) {
          edges.get(pid).add(c.id);
          inDegree.set(c.id, inDegree.get(c.id) + 1);
        }
      }
    }
  }
  return { active, byId, edges, inDegree, producersByBone };
}

export function detectConstraintCycles(rig, constraints = []) {
  const { active, byId, edges } = buildConstraintGraph(rig, constraints);
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const stack = [];
  const cycles = [];
  const seenSig = new Set();

  const dfs = (id) => {
    state.set(id, 1);
    stack.push(id);
    for (const nxt of edges.get(id) || []) {
      const st = state.get(nxt) || 0;
      if (st === 1) {
        const start = stack.indexOf(nxt);
        const cycle = stack.slice(start).concat(nxt);
        const sig = cycle.slice(0, -1).sort().join('->');
        if (!seenSig.has(sig)) {
          seenSig.add(sig);
          const bonePath = cycle.map((cid) => byId.get(cid)?.boneId || cid);
          cycles.push(
            makeIssue(
              'CONSTRAINT_CYCLE',
              'error',
              `Dependency cycle detected among constraints: ${cycle.join(' → ')} (bones: ${bonePath.join(' → ')}).`,
              { boneId: byId.get(nxt)?.boneId }
            )
          );
        }
      } else if (st === 0) {
        dfs(nxt);
      }
    }
    stack.pop();
    state.set(id, 2);
  };

  for (const c of active) {
    if ((state.get(c.id) || 0) === 0) dfs(c.id);
  }
  return cycles;
}

export function topologicalSolveOrder(rig, constraints = []) {
  const issues = detectConstraintCycles(rig, constraints);
  if (issues.length) return failResult(issues);

  const { active, byId, edges, inDegree } = buildConstraintGraph(rig, constraints);
  const indexOrder = new Map(active.map((c, i) => [c.id, i]));
  const depthByBone = new Map();
  for (const b of rig.bones) {
    const pd = b.parentId ? (depthByBone.get(b.parentId) ?? 0) + 1 : 0;
    depthByBone.set(b.id, pd);
  }

  const ready = active
    .filter((c) => inDegree.get(c.id) === 0)
    .map((c) => c.id);

  const cmp = (aId, bId) => {
    const a = byId.get(aId), b = byId.get(bId);
    const pa = Number.isFinite(a.params?.priority) ? a.params.priority : 0;
    const pb = Number.isFinite(b.params?.priority) ? b.params.priority : 0;
    if (pa !== pb) return pa - pb;
    const da = depthByBone.get(a.boneId) ?? 0;
    const db = depthByBone.get(b.boneId) ?? 0;
    if (da !== db) return da - db;
    return indexOrder.get(aId) - indexOrder.get(bId);
  };

  const ordered = [];
  while (ready.length) {
    ready.sort(cmp);
    const id = ready.shift();
    ordered.push(byId.get(id));
    for (const nxt of edges.get(id) || []) {
      const d = inDegree.get(nxt) - 1;
      inDegree.set(nxt, d);
      if (d === 0) ready.push(nxt);
    }
  }
  if (ordered.length !== active.length) {
    return failResult([makeIssue('CONSTRAINT_CYCLE', 'error', 'Unable to topologically sort constraints due to a cycle.')]);
  }
  return okResult(ordered);
}

// ---------- Individual Constraint Evaluators ----------

function blendTransform(baseTr, targetTr, influence) {
  const t = clamp(influence, 0, 1);
  if (t >= 1 - 1e-9) return structuredClone(targetTr);
  if (t <= 1e-9) return structuredClone(baseTr);
  return {
    position: lerpVec3(baseTr.position, targetTr.position, t),
    quaternion: quatSlerp(baseTr.quaternion, targetTr.quaternion, t),
    scale: lerpVec3(baseTr.scale, targetTr.scale, t)
  };
}

function getWorldTargetPos(constraint, rig, worldMats) {
  if (constraint.targetBoneId && rig.boneIndexById.has(constraint.targetBoneId)) {
    const m = worldMats[rig.boneIndexById.get(constraint.targetBoneId)];
    return [m[12], m[13], m[14]];
  }
  if (Array.isArray(constraint.params?.targetPosition) && constraint.params.targetPosition.length === 3) {
    return [...constraint.params.targetPosition];
  }
  return null;
}

function applySingleConstraint(rig, poseMap, restWorld, constraint, issues) {
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  const bone = byId.get(constraint.boneId);
  if (!bone) {
    issues.push(makeIssue('CONSTRAINT_BONE_MISSING', 'error', `Constraint "${constraint.id}" targets unknown bone "${constraint.boneId}".`, { boneId: constraint.boneId }));
    return;
  }
  if (!CONSTRAINT_TYPE_SET.has(constraint.type)) {
    issues.push(makeIssue('CONSTRAINT_TYPE_UNKNOWN', 'error', `Unsupported constraint type "${constraint.type}".`, { boneId: constraint.boneId }));
    return;
  }
  const influence = constraint.influence === undefined ? 1 : clamp(Number(constraint.influence), 0, 1);
  if (influence <= 1e-9) return;
  const p = constraint.params || {};
  const curTr = poseMap.get(bone.id);
  const restTr = bone.restTransform;
  let nextTr = structuredClone(curTr);

  switch (constraint.type) {
    case 'hinge': {
      const axis = normVec(p.axis ?? [0, 0, 1], [0, 0, 1]);
      const relQ = quatMultiply(quatInverse(restTr.quaternion), curTr.quaternion);
      const { twistAngle } = swingTwistDecompose(relQ, axis);
      const minA = Number.isFinite(p.min) ? p.min : -Math.PI;
      const maxA = Number.isFinite(p.max) ? p.max : Math.PI;
      const clampedAngle = clamp(twistAngle, minA, maxA);
      nextTr.quaternion = quatNormalize(quatMultiply(restTr.quaternion, quatFromAxisAngle(axis, clampedAngle)));
      break;
    }

    case 'swingTwist': {
      const axis = normVec(p.axis ?? [0, 1, 0], [0, 1, 0]);
      const relQ = quatMultiply(quatInverse(restTr.quaternion), curTr.quaternion);
      const clampedRel = clampSwingTwist(relQ, axis, {
        maxSwing: Number.isFinite(p.maxSwing) ? p.maxSwing : undefined,
        minTwist: Number.isFinite(p.minTwist) ? p.minTwist : undefined,
        maxTwist: Number.isFinite(p.maxTwist) ? p.maxTwist : undefined
      });
      nextTr.quaternion = quatNormalize(quatMultiply(restTr.quaternion, clampedRel));
      break;
    }

    case 'cone': {
      const boneAxis = normVec(p.boneAxis ?? p.axis ?? [0, 1, 0], [0, 1, 0]);
      const maxAngle = Number.isFinite(p.maxAngle) ? Math.max(0, p.maxAngle) : Math.PI;
      const relQ = quatMultiply(quatInverse(restTr.quaternion), curTr.quaternion);
      const clampedRel = clampSwingTwist(relQ, boneAxis, { maxSwing: maxAngle });
      nextTr.quaternion = quatNormalize(quatMultiply(restTr.quaternion, clampedRel));
      break;
    }

    case 'rotationLimit': {
      const relQ = quatMultiply(quatInverse(restTr.quaternion), curTr.quaternion);
      const [rx, ry, rz] = eulerXYZFromQuat(relQ);
      const minX = Number.isFinite(p.minX) ? p.minX : (Number.isFinite(p.maxX) ? -p.maxX : -Math.PI);
      const maxX = Number.isFinite(p.maxX) ? p.maxX : Math.PI;
      const minY = Number.isFinite(p.minY) ? p.minY : (Number.isFinite(p.maxY) ? -p.maxY : -Math.PI);
      const maxY = Number.isFinite(p.maxY) ? p.maxY : Math.PI;
      const minZ = Number.isFinite(p.minZ) ? p.minZ : (Number.isFinite(p.maxZ) ? -p.maxZ : -Math.PI);
      const maxZ = Number.isFinite(p.maxZ) ? p.maxZ : Math.PI;
      const clampedQ = quatFromEulerXYZ(clamp(rx, minX, maxX), clamp(ry, minY, maxY), clamp(rz, minZ, maxZ));
      nextTr.quaternion = quatNormalize(quatMultiply(restTr.quaternion, clampedQ));
      break;
    }

    case 'translationLimit': {
      const relative = p.relative !== false;
      const base = relative ? restTr.position : [0, 0, 0];
      const min = Array.isArray(p.min) ? p.min : [-Infinity, -Infinity, -Infinity];
      const max = Array.isArray(p.max) ? p.max : [Infinity, Infinity, Infinity];
      nextTr.position = [
        clamp(curTr.position[0], base[0] + min[0], base[0] + max[0]),
        clamp(curTr.position[1], base[1] + min[1], base[1] + max[1]),
        clamp(curTr.position[2], base[2] + min[2], base[2] + max[2])
      ];
      break;
    }

    case 'aim': {
      const worldMats = worldPoseMatrices(rig, poseMap);
      const targetPos = getWorldTargetPos(constraint, rig, worldMats);
      if (!targetPos) break;
      const bIdx = rig.boneIndexById.get(bone.id);
      const bPos = [worldMats[bIdx][12], worldMats[bIdx][13], worldMats[bIdx][14]];
      const toTarget = sub(targetPos, bPos);
      if (vlen(toTarget) < 1e-8) break;
      const aimAxis = normVec(p.aimAxis ?? [0, 1, 0], [0, 1, 0]);
      const bDecomp = decomposeMatrix(worldMats[bIdx]);
      const curWorldDir = quatRotateVec(bDecomp.quaternion, aimAxis);
      const deltaW = quaternionBetweenDirs(curWorldDir, toTarget);
      const newWorldQ = quatNormalize(quatMultiply(deltaW, bDecomp.quaternion));
      const pWorldQ = bone.parentId
        ? decomposeMatrix(worldMats[rig.boneIndexById.get(bone.parentId)]).quaternion
        : quatIdentity();
      nextTr.quaternion = quatNormalize(quatMultiply(quatInverse(pWorldQ), newWorldQ));
      break;
    }

    case 'copyTransform': {
      if (!constraint.targetBoneId || !rig.boneIndexById.has(constraint.targetBoneId)) break;
      const space = p.space ?? 'world';
      const mask = {
        position: p.mask?.position !== false,
        rotation: p.mask?.rotation !== false,
        scale: p.mask?.scale !== false
      };
      let copied;
      if (space === 'local') {
        copied = structuredClone(poseMap.get(constraint.targetBoneId));
      } else {
        const worldMats = worldPoseMatrices(rig, poseMap);
        const targetWorld = worldMats[rig.boneIndexById.get(constraint.targetBoneId)];
        const pWorldInv = bone.parentId
          ? invert(worldMats[rig.boneIndexById.get(bone.parentId)])
          : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        copied = decomposeMatrix(multiply(pWorldInv, targetWorld));
      }
      if (mask.position) nextTr.position = copied.position;
      if (mask.rotation) nextTr.quaternion = copied.quaternion;
      if (mask.scale) nextTr.scale = copied.scale;
      break;
    }

    case 'parent': {
      if (!constraint.targetBoneId || !rig.boneIndexById.has(constraint.targetBoneId)) break;
      const worldMats = worldPoseMatrices(rig, poseMap);
      const bIdx = rig.boneIndexById.get(bone.id);
      const tIdx = rig.boneIndexById.get(constraint.targetBoneId);
      const offsetMat = Array.isArray(p.offsetMatrix) && p.offsetMatrix.length === 16
        ? p.offsetMatrix
        : (p.maintainOffset === false
            ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
            : multiply(invert(restWorld[tIdx]), restWorld[bIdx]));
      const drivenWorld = multiply(worldMats[tIdx], offsetMat);
      const pWorldInv = bone.parentId
        ? invert(worldMats[rig.boneIndexById.get(bone.parentId)])
        : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      nextTr = decomposeMatrix(multiply(pWorldInv, drivenWorld));
      break;
    }

    case 'ik': {
      const worldMats = worldPoseMatrices(rig, poseMap);
      const targetPos = getWorldTargetPos(constraint, rig, worldMats);
      if (!targetPos) break;
      const chain = getConstraintChain(rig, constraint);
      if (chain.length < 2) break;
      let polePos = null;
      if (p.poleBoneId && rig.boneIndexById.has(p.poleBoneId)) {
        const pm = worldMats[rig.boneIndexById.get(p.poleBoneId)];
        polePos = [pm[12], pm[13], pm[14]];
      } else if (Array.isArray(p.polePosition) && p.polePosition.length === 3) {
        polePos = [...p.polePosition];
      }
      const res = solveRigChainIK(rig, poseMap, chain, targetPos, {
        solver: p.solver ?? 'auto',
        pole: polePos,
        iterations: p.iterations,
        tolerance: p.tolerance,
        coneLimits: p.coneLimits,
        limits: p.limits
      });
      if (!res.ok) {
        issues.push(...res.issues);
        return;
      }
      for (const cid of chain) {
        poseMap.set(cid, blendTransform(poseMap.get(cid), res.value.poseMap.get(cid), influence));
      }
      if (!res.value.reached) {
        issues.push(makeIssue('CONSTRAINT_IK_UNREACHED', 'info', `IK constraint "${constraint.id}" did not fully reach target (${res.value.reason}, error=${res.value.error.toFixed(4)}).`, { boneId: bone.id }));
      }
      return;
    }

    case 'stretchTo': {
      const worldMats = worldPoseMatrices(rig, poseMap);
      const targetPos = getWorldTargetPos(constraint, rig, worldMats);
      if (!targetPos) break;
      const bIdx = rig.boneIndexById.get(bone.id);
      const bPos = [worldMats[bIdx][12], worldMats[bIdx][13], worldMats[bIdx][14]];
      const toTarget = sub(targetPos, bPos);
      const dist = vlen(toTarget);
      if (dist < 1e-8) break;
      const stretchAxis = normVec(p.stretchAxis ?? [0, 1, 0], [0, 1, 0]);
      const restLength = Number.isFinite(p.restLength) && p.restLength > 1e-8 ? p.restLength : 1;
      const minScale = Number.isFinite(p.minScale) ? p.minScale : 0.05;
      const maxScale = Number.isFinite(p.maxScale) ? p.maxScale : 10;
      const factor = clamp(dist / restLength, minScale, maxScale);
      const invSqrt = p.volumePreserve === false ? 1 : 1 / Math.sqrt(factor);

      // Aim along stretchAxis toward target
      const bDecomp = decomposeMatrix(worldMats[bIdx]);
      const curWorldDir = quatRotateVec(bDecomp.quaternion, stretchAxis);
      const deltaW = quaternionBetweenDirs(curWorldDir, toTarget);
      const newWorldQ = quatNormalize(quatMultiply(deltaW, bDecomp.quaternion));
      const pWorldQ = bone.parentId
        ? decomposeMatrix(worldMats[rig.boneIndexById.get(bone.parentId)]).quaternion
        : quatIdentity();
      nextTr.quaternion = quatNormalize(quatMultiply(quatInverse(pWorldQ), newWorldQ));

      // Apply stretch scale along dominant axis component
      const ax = [Math.abs(stretchAxis[0]), Math.abs(stretchAxis[1]), Math.abs(stretchAxis[2])];
      const major = ax[0] >= ax[1] && ax[0] >= ax[2] ? 0 : (ax[1] >= ax[2] ? 1 : 2);
      nextTr.scale = [
        major === 0 ? restTr.scale[0] * factor : restTr.scale[0] * invSqrt,
        major === 1 ? restTr.scale[1] * factor : restTr.scale[1] * invSqrt,
        major === 2 ? restTr.scale[2] * factor : restTr.scale[2] * invSqrt
      ];
      break;
    }
  }

  poseMap.set(bone.id, blendTransform(curTr, nextTr, influence));
}

// ---------- Public Evaluation & Baking API ----------

export function evaluateConstraints(rig, poseMap, constraints = [], options = {}) {
  try {
    if (!rig?.bones?.length) return failResult([makeIssue('CONSTRAINT_INVALID_RIG', 'error', 'A valid rig is required.')]);
    if (!Array.isArray(constraints)) return failResult([makeIssue('CONSTRAINT_INVALID_LIST', 'error', 'Constraints must be an array.')]);

    const orderRes = topologicalSolveOrder(rig, constraints);
    if (!orderRes.ok) return orderRes;

    const workingPose = buildPoseMap(rig, poseMap);
    const restWorld = worldRestMatrices(rig);
    const passes = Number.isInteger(options.passes) ? clamp(options.passes, 1, 8) : 1;
    const issues = [];

    for (let pass = 0; pass < passes; pass++) {
      for (const c of orderRes.value) {
        applySingleConstraint(rig, workingPose, restWorld, c, issues);
      }
    }

    const hasErrors = issues.some((it) => it.severity === 'error');
    if (hasErrors) return failResult(issues);

    const worldMatrices = worldPoseMatrices(rig, workingPose);
    return okResult({
      poseMap: workingPose,
      worldMatrices,
      solveOrder: orderRes.value.map((c) => c.id)
    }, issues);
  } catch (err) {
    return failResult([makeIssue('CONSTRAINT_EVAL_FAILED', 'error', err.message)]);
  }
}

export function bakeConstraintsToTracks(rig, tracks = [], constraints = [], options = {}) {
  try {
    if (!rig?.bones?.length) return failResult([makeIssue('BAKE_INVALID_RIG', 'error', 'A valid rig is required.')]);
    const fps = Number.isFinite(options.fps) && options.fps > 0 ? Math.min(120, options.fps) : 30;
    const startTime = Number.isFinite(options.startTime) ? Math.max(0, options.startTime) : 0;
    let endTime = Number.isFinite(options.endTime) ? options.endTime : null;
    if (endTime === null) {
      endTime = 0;
      for (const t of tracks) {
        for (const k of t.keyframes || []) endTime = Math.max(endTime, k.time);
      }
    }
    if (endTime < startTime) return failResult([makeIssue('BAKE_INVALID_RANGE', 'error', 'endTime must be >= startTime.')]);

    const cycleCheck = detectConstraintCycles(rig, constraints);
    if (cycleCheck.length) return failResult(cycleCheck);

    const step = 1 / fps;
    const times = [];
    for (let t = startTime; t < endTime - 1e-7; t += step) times.push(Number(t.toFixed(6)));
    times.push(Number(endTime.toFixed(6)));

    const affectedSet = new Set(tracks.map((t) => t.objectId));
    for (const c of constraints) {
      if (c && c.enabled !== false) {
        for (const bid of getControlledBoneIds(rig, c)) affectedSet.add(bid);
      }
    }

    const keysByBone = new Map([...affectedSet].map((id) => [id, []]));
    let maxResidual = 0;
    const issues = [];

    for (const time of times) {
      const sampled = sampleRigPose(rig, tracks, time);
      const poseMap = new Map(sampled.map((p) => [p.boneId, p.transform]));
      const solved = evaluateConstraints(rig, poseMap, constraints, { passes: options.passes ?? 1 });
      if (!solved.ok) return solved;

      const bakedWorld = worldPoseMatrices(rig, solved.value.poseMap);
      for (let i = 0; i < rig.bones.length; i++) {
        const bp = transformPoint(bakedWorld[i], [0, 0, 0]);
        const lp = transformPoint(solved.value.worldMatrices[i], [0, 0, 0]);
        maxResidual = Math.max(maxResidual, vlen(sub(bp, lp)));
      }
      for (const boneId of affectedSet) {
        keysByBone.get(boneId).push({
          time,
          transform: structuredClone(solved.value.poseMap.get(boneId))
        });
      }
    }

    const bakedTracks = [...keysByBone.entries()].map(([id, keyframes]) => createAnimationTrack(id, keyframes));
    return okResult({
      tracks: bakedTracks,
      frameCount: times.length,
      maxResidual,
      bakedBoneIds: [...affectedSet]
    }, issues);
  } catch (err) {
    return failResult([makeIssue('BAKE_FAILED', 'error', err.message)]);
  }
}
