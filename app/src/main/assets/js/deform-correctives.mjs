// Gap 5 (G5.10): Corrective deformation, volume-preserving skinning (DQS),
// half-angle follower bones, and multi-angle deformation benchmarking.
// Standard skeletal representation: follower bones bake directly into ordinary tracks
// compatible with glTF, Binary FBX, and Roblox Studio without a competing exporter.

import {
  makeIssue,
  okResult,
  failResult,
  multiply,
  transformPoint,
  quatIdentity,
  quatNormalize,
  quatConjugate,
  quatMultiply,
  quatDot,
  quatSlerp,
  quatFromAxisAngle,
  inverseBindMatrices,
  worldPoseMatrices
} from './rig-contract.mjs';
import { createRig, sampleRigPose, validateRigAnimationTracks } from './rigging-core.mjs';
import { animationDuration } from './animation-core.mjs';

function matrixToQuat(m) {
  // Column-major upper-left 3x3 rotation extraction (normalized columns to handle scale).
  const sx = Math.hypot(m[0], m[1], m[2]) || 1;
  const sy = Math.hypot(m[4], m[5], m[6]) || 1;
  const sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const r00 = m[0] / sx, r10 = m[1] / sx, r20 = m[2] / sx;
  const r01 = m[4] / sy, r11 = m[5] / sy, r21 = m[6] / sy;
  const r02 = m[8] / sz, r12 = m[9] / sz, r22 = m[10] / sz;
  const trace = r00 + r11 + r22;
  let x, y, z, w;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s;
    x = (r21 - r12) * s;
    y = (r02 - r20) * s;
    z = (r10 - r01) * s;
  } else if (r00 > r11 && r00 > r22) {
    const s = 2 * Math.sqrt(1 + r00 - r11 - r22);
    w = (r21 - r12) / s;
    x = 0.25 * s;
    y = (r01 + r10) / s;
    z = (r02 + r20) / s;
  } else if (r11 > r22) {
    const s = 2 * Math.sqrt(1 + r11 - r00 - r22);
    w = (r02 - r20) / s;
    x = (r01 + r10) / s;
    y = 0.25 * s;
    z = (r12 + r21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + r22 - r00 - r11);
    w = (r10 - r01) / s;
    x = (r02 + r20) / s;
    y = (r12 + r21) / s;
    z = 0.25 * s;
  }
  return quatNormalize([x, y, z, w]);
}

function matrixToDualQuat(m) {
  const q0 = matrixToQuat(m);
  const tx = m[12], ty = m[13], tz = m[14];
  // qe = 0.5 * [tx, ty, tz, 0] * q0
  const x = q0[0], y = q0[1], z = q0[2], w = q0[3];
  const qe = [
    0.5 * (tx * w + ty * z - tz * y),
    0.5 * (ty * w + tz * x - tx * z),
    0.5 * (tz * w + tx * y - ty * x),
    -0.5 * (tx * x + ty * y + tz * z)
  ];
  return [q0, qe];
}

function getSkinMatrices(rig, binding, poseTransforms) {
  const ibm = inverseBindMatrices(rig);
  const world = worldPoseMatrices(rig, poseTransforms);
  const idxMap = new Map(rig.bones.map((b, i) => [b.id, i]));
  return binding.boneIds.map((id) => {
    const bi = idxMap.get(id);
    if (bi === undefined) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    return multiply(world[bi], ibm[bi]);
  });
}

/**
 * Evaluate Linear Blend Skinning (LBS).
 */
export function evaluateLBS(mesh, rig, binding, poseTransforms = {}) {
  const pos = mesh.positions;
  const vCount = binding.vertexCount;
  const stride = binding.influencesPerVertex;
  const skinMats = getSkinMatrices(rig, binding, poseTransforms);
  const out = new Float32Array(vCount * 3);

  for (let v = 0; v < vCount; v++) {
    const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    let x = 0, y = 0, z = 0;
    const base = v * stride;
    for (let k = 0; k < stride; k++) {
      const w = binding.weights[base + k];
      if (!w || w <= 0) continue;
      const m = skinMats[binding.indices[base + k]];
      if (!m) continue;
      const tp = transformPoint(m, p);
      x += tp[0] * w;
      y += tp[1] * w;
      z += tp[2] * w;
    }
    out[v * 3] = x;
    out[v * 3 + 1] = y;
    out[v * 3 + 2] = z;
  }
  return out;
}

/**
 * Evaluate Dual-Quaternion Skinning (DQS, Kavan et al. 2007/2008) with hemisphere sign alignment.
 */
export function evaluateDQS(mesh, rig, binding, poseTransforms = {}) {
  const pos = mesh.positions;
  const vCount = binding.vertexCount;
  const stride = binding.influencesPerVertex;
  const skinMats = getSkinMatrices(rig, binding, poseTransforms);
  const skinDQs = skinMats.map(matrixToDualQuat);
  const out = new Float32Array(vCount * 3);

  for (let v = 0; v < vCount; v++) {
    const base = v * stride;
    let rx = 0, ry = 0, rz = 0, rw = 0;
    let ex = 0, ey = 0, ez = 0, ew = 0;
    let refQ = null;

    for (let k = 0; k < stride; k++) {
      const w = binding.weights[base + k];
      if (!w || w <= 0) continue;
      const dq = skinDQs[binding.indices[base + k]];
      if (!dq) continue;
      const [q0, qe] = dq;
      let sign = 1;
      if (!refQ) refQ = q0;
      else if (quatDot(refQ, q0) < 0) sign = -1;
      const ws = w * sign;
      rx += q0[0] * ws; ry += q0[1] * ws; rz += q0[2] * ws; rw += q0[3] * ws;
      ex += qe[0] * ws; ey += qe[1] * ws; ez += qe[2] * ws; ew += qe[3] * ws;
    }

    const norm = Math.hypot(rx, ry, rz, rw);
    if (norm < 1e-12) {
      out[v * 3] = pos[v * 3];
      out[v * 3 + 1] = pos[v * 3 + 1];
      out[v * 3 + 2] = pos[v * 3 + 2];
      continue;
    }
    const invN = 1 / norm;
    rx *= invN; ry *= invN; rz *= invN; rw *= invN;
    ex *= invN; ey *= invN; ez *= invN; ew *= invN;

    // Rigid transform from unit dual quaternion: p' = R(q0)*p + t
    const px = pos[v * 3], py = pos[v * 3 + 1], pz = pos[v * 3 + 2];
    const cx1 = ry * pz - rz * py + rw * px;
    const cy1 = rz * px - rx * pz + rw * py;
    const cz1 = rx * py - ry * px + rw * pz;
    const rotX = px + 2 * (ry * cz1 - rz * cy1);
    const rotY = py + 2 * (rz * cx1 - rx * cz1);
    const rotZ = pz + 2 * (rx * cy1 - ry * cx1);

    // Translation t = 2 * qe * conj(q0)
    const tx = 2 * (-ew * rx + ex * rw - ey * rz + ez * ry);
    const ty = 2 * (-ew * ry + ey * rw - ez * rx + ex * rz);
    const tz = 2 * (-ew * rz + ez * rw - ex * ry + ey * rx);

    out[v * 3] = rotX + tx;
    out[v * 3 + 1] = rotY + ty;
    out[v * 3 + 2] = rotZ + tz;
  }
  return out;
}

/**
 * Evaluate hybrid LBS/DQS blend (dqsBlend in [0, 1]) to mitigate DQS joint bulging.
 */
export function evaluateHybridSkin(mesh, rig, binding, poseTransforms = {}, dqsBlend = 0.5) {
  const t = Math.max(0, Math.min(1, Number(dqsBlend)));
  if (t <= 0) return evaluateLBS(mesh, rig, binding, poseTransforms);
  if (t >= 1) return evaluateDQS(mesh, rig, binding, poseTransforms);
  const lbs = evaluateLBS(mesh, rig, binding, poseTransforms);
  const dqs = evaluateDQS(mesh, rig, binding, poseTransforms);
  const out = new Float32Array(lbs.length);
  const s = 1 - t;
  for (let i = 0; i < lbs.length; i++) out[i] = lbs[i] * s + dqs[i] * t;
  return out;
}

function signedMeshVolume(positions, indices) {
  let vol = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    vol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return vol;
}

/**
 * Measure strain, volume preservation, cross-section thickness, collapsed faces, and inversions.
 */
export function measureDeformationMetrics(restMesh, posedPositions, indices) {
  const rest = restMesh.positions;
  const tris = indices ?? restMesh.indices;
  const vCount = rest.length / 3;
  const restVol = Math.abs(signedMeshVolume(rest, tris));
  const posedVol = Math.abs(signedMeshVolume(posedPositions, tris));
  const volumeRatio = restVol > 1e-9 ? posedVol / restVol : 1;

  // Unique edges strain
  const edges = new Map();
  let maxEdgeStretch = 1;
  let minEdgeRatio = 1;
  let sumStrain = 0;
  let edgeCount = 0;
  let collapsedFaces = 0;
  let invertedFaces = 0;

  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    const ax = rest[a * 3], ay = rest[a * 3 + 1], az = rest[a * 3 + 2];
    const ux = rest[b * 3] - ax, uy = rest[b * 3 + 1] - ay, uz = rest[b * 3 + 2] - az;
    const vx = rest[c * 3] - ax, vy = rest[c * 3 + 1] - ay, vz = rest[c * 3 + 2] - az;
    const rnx = uy * vz - uz * vy, rny = uz * vx - ux * vz, rnz = ux * vy - uy * vx;
    const rArea = Math.hypot(rnx, rny, rnz);

    const pax = posedPositions[a * 3], pay = posedPositions[a * 3 + 1], paz = posedPositions[a * 3 + 2];
    const pux = posedPositions[b * 3] - pax, puy = posedPositions[b * 3 + 1] - pay, puz = posedPositions[b * 3 + 2] - paz;
    const pvx = posedPositions[c * 3] - pax, pvy = posedPositions[c * 3 + 1] - pay, pvz = posedPositions[c * 3 + 2] - paz;
    const pnx = puy * pvz - puz * pvy, pny = puz * pvx - pux * pvz, pnz = pux * pvy - puy * pvx;
    const pArea = Math.hypot(pnx, pny, pnz);

    if (rArea > 1e-9) {
      if (pArea / rArea < 0.05) collapsedFaces++;
      else if (rnx * pnx + rny * pny + rnz * pnz < -0.5 * rArea * pArea) invertedFaces++;
    }

    for (const [p0, p1] of [[a, b], [b, c], [c, a]]) {
      const lo = Math.min(p0, p1), hi = Math.max(p0, p1);
      const key = `${lo}:${hi}`;
      if (edges.has(key)) continue;
      edges.set(key, 1);
      const rLen = Math.hypot(rest[p0 * 3] - rest[p1 * 3], rest[p0 * 3 + 1] - rest[p1 * 3 + 1], rest[p0 * 3 + 2] - rest[p1 * 3 + 2]);
      if (rLen < 1e-8) continue;
      const pLen = Math.hypot(
        posedPositions[p0 * 3] - posedPositions[p1 * 3],
        posedPositions[p0 * 3 + 1] - posedPositions[p1 * 3 + 1],
        posedPositions[p0 * 3 + 2] - posedPositions[p1 * 3 + 2]
      );
      const ratio = pLen / rLen;
      if (ratio > maxEdgeStretch) maxEdgeStretch = ratio;
      if (ratio < minEdgeRatio) minEdgeRatio = ratio;
      sumStrain += Math.abs(ratio - 1);
      edgeCount++;
    }
  }

  // Approximate cross-section thickness near mesh centroid using radial slices along Y
  const sliceCount = 8;
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const y = rest[i * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanY = Math.max(1e-5, maxY - minY);
  const restSlices = Array.from({ length: sliceCount }, () => []);
  const posedSlices = Array.from({ length: sliceCount }, () => []);
  for (let i = 0; i < vCount; i++) {
    const s = Math.min(sliceCount - 1, Math.max(0, Math.floor(((rest[i * 3 + 1] - minY) / spanY) * sliceCount)));
    restSlices[s].push(i);
    posedSlices[s].push(i);
  }
  let minThicknessRatio = 1;
  for (let s = 0; s < sliceCount; s++) {
    const verts = restSlices[s];
    if (verts.length < 3) continue;
    let rcx = 0, rcy = 0, rcz = 0, pcx = 0, pcy = 0, pcz = 0;
    for (const v of verts) {
      rcx += rest[v * 3]; rcy += rest[v * 3 + 1]; rcz += rest[v * 3 + 2];
      pcx += posedPositions[v * 3]; pcy += posedPositions[v * 3 + 1]; pcz += posedPositions[v * 3 + 2];
    }
    rcx /= verts.length; rcy /= verts.length; rcz /= verts.length;
    pcx /= verts.length; pcy /= verts.length; pcz /= verts.length;
    let rSum = 0, pSum = 0;
    for (const v of verts) {
      rSum += Math.hypot(rest[v * 3] - rcx, rest[v * 3 + 1] - rcy, rest[v * 3 + 2] - rcz);
      pSum += Math.hypot(posedPositions[v * 3] - pcx, posedPositions[v * 3 + 1] - pcy, posedPositions[v * 3 + 2] - pcz);
    }
    if (rSum > 1e-6) {
      const ratio = pSum / rSum;
      if (ratio < minThicknessRatio) minThicknessRatio = ratio;
    }
  }

  return {
    volumeRatio,
    maxEdgeStretch,
    minEdgeRatio,
    meanStrain: edgeCount ? sumStrain / edgeCount : 0,
    minThicknessRatio,
    collapsedFaces,
    invertedFaces
  };
}

/**
 * Compare LBS, DQS, and hybrid skinning across standard bend/twist angles.
 */
export function compareSkinningAtAngles(doc, boneId, axis = [1, 0, 0], anglesDeg = [60, 90, 120, 130, 150], options = {}) {
  if (!doc?.rig?.bones?.length || !doc?.mesh?.positions || !doc?.binding) {
    return failResult([makeIssue('DEFORM_INVALID_INPUT', 'error', 'Valid doc with rig, mesh, and binding is required.')]);
  }
  const bone = doc.rig.bones.find((b) => b.id === boneId);
  if (!bone) {
    return failResult([makeIssue('DEFORM_UNKNOWN_BONE', 'error', `Bone "${boneId}" not found in rig.`)]);
  }
  const dqsBlend = options.dqsBlend ?? 0.5;
  const rows = anglesDeg.map((angleDeg) => {
    const rad = (angleDeg * Math.PI) / 180;
    const pose = {
      [boneId]: {
        position: [...bone.restTransform.position],
        quaternion: quatMultiply(bone.restTransform.quaternion, quatFromAxisAngle(axis, rad)),
        scale: [...bone.restTransform.scale]
      }
    };
    const lbsPos = evaluateLBS(doc.mesh, doc.rig, doc.binding, pose);
    const dqsPos = evaluateDQS(doc.mesh, doc.rig, doc.binding, pose);
    const hybPos = evaluateHybridSkin(doc.mesh, doc.rig, doc.binding, pose, dqsBlend);
    return {
      angleDeg,
      lbs: measureDeformationMetrics(doc.mesh, lbsPos, doc.mesh.indices),
      dqs: measureDeformationMetrics(doc.mesh, dqsPos, doc.mesh.indices),
      hybrid: measureDeformationMetrics(doc.mesh, hybPos, doc.mesh.indices)
    };
  });
  return okResult({ boneId, axis, dqsBlend, rows });
}

/**
 * Pure operation: add a half-angle / corrective follower bone under a joint.
 * Stores driver spec inside extension.correctives so it persists in project-core v5
 * and bakes to standard bone tracks for glTF/FBX/Roblox export.
 */
export function addHalfAngleFollower(doc, jointBoneId, options = {}) {
  if (!doc?.rig?.bones?.length) {
    return failResult([makeIssue('DEFORM_INVALID_INPUT', 'error', 'A valid rig document is required.')]);
  }
  const joint = doc.rig.bones.find((b) => b.id === jointBoneId);
  if (!joint) {
    return failResult([makeIssue('DEFORM_UNKNOWN_BONE', 'error', `Joint bone "${jointBoneId}" not found.`)]);
  }
  const followerId = options.id ?? `${jointBoneId}_half`;
  if (doc.rig.bones.some((b) => b.id === followerId)) {
    return failResult([makeIssue('DEFORM_DUP_FOLLOWER', 'error', `Follower bone ID "${followerId}" already exists.`)]);
  }
  const ratio = Math.max(0, Math.min(1, Number(options.ratio ?? 0.5)));
  const bulgeScale = Number(options.bulgeScale ?? 0);

  const bones = [
    ...doc.rig.bones.map((b) => ({
      id: b.id,
      name: b.name,
      parentId: b.parentId,
      restTransform: structuredClone(b.restTransform)
    })),
    {
      id: followerId,
      name: options.name ?? `${joint.name}_Half`,
      parentId: joint.parentId ?? joint.id,
      restTransform: structuredClone(joint.restTransform)
    }
  ];
  const rig = createRig(bones);
  const ext = doc.extension ? structuredClone(doc.extension) : {
    schema: 'sculta.rig-ext',
    version: 1,
    boneMeta: {},
    constraints: [],
    controls: [],
    landmarks: {},
    faceRig: null,
    correctives: [],
    retargetMaps: [],
    targetProfile: null
  };
  ext.correctives = [
    ...(ext.correctives ?? []),
    {
      id: `corr_${followerId}`,
      kind: 'halfAngleFollower',
      followerBoneId: followerId,
      driverBoneId: jointBoneId,
      ratio,
      bulgeScale
    }
  ];
  return okResult({
    ...doc,
    rig,
    extension: ext
  });
}

/**
 * Evaluate follower bone local transforms for a given pose.
 */
export function evaluateFollowerTransforms(doc, poseTransforms = {}) {
  const correctives = doc?.extension?.correctives ?? [];
  const out = {};
  for (const c of correctives) {
    if (c?.kind !== 'halfAngleFollower') continue;
    const driver = doc.rig.bones.find((b) => b.id === c.driverBoneId);
    const follower = doc.rig.bones.find((b) => b.id === c.followerBoneId);
    if (!driver || !follower) continue;
    const dPose = poseTransforms instanceof Map ? poseTransforms.get(c.driverBoneId) : poseTransforms[c.driverBoneId];
    const dq = dPose?.quaternion ?? driver.restTransform.quaternion;
    const restQ = driver.restTransform.quaternion;
    const delta = quatNormalize(quatMultiply(dq, quatConjugate(restQ)));
    const halfDelta = quatSlerp(quatIdentity(), delta, c.ratio ?? 0.5);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(delta[3])));
    const bulge = 1 + (c.bulgeScale ?? 0) * Math.sin(Math.min(Math.PI, angle) * 0.5);
    out[c.followerBoneId] = {
      position: [...follower.restTransform.position],
      quaternion: quatNormalize(quatMultiply(halfDelta, follower.restTransform.quaternion)),
      scale: follower.restTransform.scale.map((s) => s * bulge)
    };
  }
  return out;
}

/**
 * Bake half-angle follower bone transforms into standard animation tracks compatible with glTF/FBX/Roblox.
 */
export function bakeCorrectiveTracks(doc, sourceTracks = [], options = {}) {
  if (!doc?.rig?.bones?.length || !Array.isArray(sourceTracks)) {
    return failResult([makeIssue('DEFORM_INVALID_INPUT', 'error', 'Valid doc and sourceTracks are required.')]);
  }
  const correctives = (doc.extension?.correctives ?? []).filter((c) => c?.kind === 'halfAngleFollower');
  if (!correctives.length) return okResult([...sourceTracks]);

  const sampleRate = Math.max(1, Math.min(120, options.sampleRate ?? 30));
  const duration = Math.max(0, animationDuration(sourceTracks));
  const frameCount = Math.max(1, Math.ceil(duration * sampleRate) + 1);
  const followerIds = new Set(correctives.map((c) => c.followerBoneId));
  const baked = new Map(correctives.map((c) => [c.followerBoneId, { objectId: c.followerBoneId, keyframes: [] }]));

  for (let f = 0; f < frameCount; f++) {
    const time = duration === 0 ? 0 : Math.min(duration, f / sampleRate);
    const poseArr = sampleRigPose(doc.rig, sourceTracks, time);
    const poseMap = new Map(poseArr.map((p) => [p.boneId, p.transform]));
    const fTr = evaluateFollowerTransforms(doc, poseMap);
    for (const [id, trObj] of baked) {
      if (fTr[id]) trObj.keyframes.push({ time, transform: fTr[id] });
    }
  }

  const kept = sourceTracks.filter((t) => !followerIds.has(t.objectId));
  return okResult(validateRigAnimationTracks(doc.rig, [...kept, ...baked.values()]));
}
