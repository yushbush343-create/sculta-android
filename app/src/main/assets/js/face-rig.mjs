// Gap 5 (G5.11): General facial rigging (editable jaw, eye, lid, brow, lip, and expression controls).
// Works alongside existing facial.mjs (blend-shape / landmark displacement) and outputs
// pure bone-pose transforms compatible with Gap 3 bone-based facial exports & Roblox Dynamic Heads.

import {
  makeIssue,
  okResult,
  failResult,
  quatIdentity,
  quatNormalize,
  quatMultiply,
  quatDot,
  quatFromEulerXYZ
} from './rig-contract.mjs';
import { sampleRigPose, validateRigAnimationTracks } from './rigging-core.mjs';

const DEFAULT_CONTROL_LIMITS = Object.freeze({
  jawOpen: [0, 1],
  smile: [0, 1],
  smileL: [0, 1],
  smileR: [0, 1],
  frown: [0, 1],
  pucker: [0, 1],
  blinkL: [0, 1],
  blinkR: [0, 1],
  browRaiseL: [-1, 1],
  browRaiseR: [-1, 1],
  cheekL: [0, 1],
  cheekR: [0, 1],
  gazeYaw: [-1, 1],
  gazePitch: [-1, 1]
});

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : 0));
}

function addVec3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/**
 * Create a validated, editable face rig configuration attached to a skeleton.
 * Compatible with Gap 5 fixture faceRig maps and Roblox Dynamic Heads (RootFaceJoint + FACS).
 */
export function createFaceRigConfig(rig, mapping = {}, options = {}) {
  if (!rig?.bones?.length) {
    return failResult([makeIssue('FACE_INVALID_RIG', 'error', 'A valid rig with bones is required.')]);
  }
  const boneIds = new Set(rig.bones.map((b) => b.id));
  const missing = [];
  const checkBone = (id, label) => {
    if (id != null && id !== '' && !boneIds.has(id)) {
      missing.push(makeIssue('FACE_MISSING_BONE', 'warning', `Face control "${label}" references missing bone "${id}".`, { boneId: id }));
      return null;
    }
    return id ?? null;
  };

  const lid = mapping.lidBones ?? {};
  const lip = mapping.lipBones ?? {};
  const eyeArr = Array.isArray(mapping.eyeBones) ? mapping.eyeBones : [];
  const browArr = Array.isArray(mapping.browBones) ? mapping.browBones : [];

  const config = {
    version: 1,
    rootFaceJoint: checkBone(mapping.rootFaceJoint ?? rig.bones[0].id, 'rootFaceJoint'),
    jawBone: checkBone(mapping.jawBone ?? 'jaw', 'jawBone'),
    eyeBones: [
      checkBone(eyeArr[0] ?? 'eye.L', 'eye.L'),
      checkBone(eyeArr[1] ?? 'eye.R', 'eye.R')
    ],
    lidBones: {
      upperL: checkBone(lid.upperL ?? 'lid_upper.L', 'lid_upper.L'),
      upperR: checkBone(lid.upperR ?? 'lid_upper.R', 'lid_upper.R'),
      lowerL: checkBone(lid.lowerL ?? 'lid_lower.L', 'lid_lower.L'),
      lowerR: checkBone(lid.lowerR ?? 'lid_lower.R', 'lid_lower.R')
    },
    browBones: [
      checkBone(browArr[0] ?? 'brow.L', 'brow.L'),
      checkBone(browArr[1] ?? 'brow.R', 'brow.R')
    ],
    cheekBones: [
      checkBone(mapping.cheekBones?.[0] ?? 'cheek.L', 'cheek.L'),
      checkBone(mapping.cheekBones?.[1] ?? 'cheek.R', 'cheek.R')
    ],
    lipBones: {
      upper: checkBone(lip.upper ?? 'lip_upper', 'lip_upper'),
      lower: checkBone(lip.lower ?? 'lip_lower', 'lip_lower'),
      cornerL: checkBone(lip.cornerL ?? 'lip_corner.L', 'lip_corner.L'),
      cornerR: checkBone(lip.cornerR ?? 'lip_corner.R', 'lip_corner.R')
    },
    limits: { ...DEFAULT_CONTROL_LIMITS, ...(options.limits ?? {}) },
    scales: {
      jawMaxRad: options.jawMaxRad ?? 0.55,
      gazeMaxYawRad: options.gazeMaxYawRad ?? 0.45,
      gazeMaxPitchRad: options.gazeMaxPitchRad ?? 0.35,
      lidMaxRad: options.lidMaxRad ?? 0.65,
      browOffset: options.browOffset ?? 0.012,
      lipCornerOffset: options.lipCornerOffset ?? 0.01,
      puckerOffset: options.puckerOffset ?? 0.008
    },
    presets: {
      neutral: {},
      blink: { blinkL: 1, blinkR: 1 },
      jawOpen: { jawOpen: 1 },
      smile: { smile: 1, browRaiseL: 0.2, browRaiseR: 0.2 },
      frown: { frown: 1, browRaiseL: -0.35, browRaiseR: -0.35 },
      surprise: { jawOpen: 0.65, browRaiseL: 1, browRaiseR: 1 },
      pucker: { pucker: 1 },
      ...(options.presets ?? {})
    },
    // Roblox Dynamic Heads FACS mapping aliases
    facsMap: {
      JawDrop: 'jawOpen',
      LeftEyeClosed: 'blinkL',
      RightEyeClosed: 'blinkR',
      LeftLipCornerPuller: 'smile',
      RightLipCornerPuller: 'smile',
      LeftLipCornerDown: 'frown',
      RightLipCornerDown: 'frown',
      Pucker: 'pucker',
      LeftInnerBrowRaiser: 'browRaiseL',
      RightInnerBrowRaiser: 'browRaiseR'
    }
  };

  return okResult(config, missing);
}

/**
 * Resolve named expression presets + direct channel overrides into clamped control values.
 */
export function resolveFaceControls(faceConfig, input = {}) {
  const limits = faceConfig?.limits ?? DEFAULT_CONTROL_LIMITS;
  const resolved = {};
  for (const key of Object.keys(limits)) resolved[key] = 0;

  // Optional preset weights: { expressions: { smile: 0.6, blink: 1.0 }, controls: { jawOpen: 0.4 } }
  const exprs = input.expressions ?? {};
  const direct = input.controls ?? input;

  for (const [presetName, weight] of Object.entries(exprs)) {
    const preset = faceConfig?.presets?.[presetName];
    if (!preset || !Number.isFinite(weight)) continue;
    for (const [ctrl, val] of Object.entries(preset)) {
      if (ctrl in resolved) resolved[ctrl] += val * weight;
    }
  }

  for (const [ctrl, val] of Object.entries(direct)) {
    if (ctrl === 'expressions' || ctrl === 'controls') continue;
    const mapped = faceConfig?.facsMap?.[ctrl] ?? ctrl;
    if (mapped in resolved && Number.isFinite(val)) {
      resolved[mapped] += val;
    }
  }

  for (const [ctrl, [lo, hi]] of Object.entries(limits)) {
    resolved[ctrl] = clamp(resolved[ctrl], lo, hi);
  }
  return resolved;
}

/**
 * Evaluate pure local bone transforms for a face rig given blended controls/expressions.
 */
export function evaluateFaceRigPose(rig, faceConfig, input = {}) {
  if (!rig?.bones?.length || !faceConfig) {
    return failResult([makeIssue('FACE_INVALID_INPUT', 'error', 'Valid rig and faceConfig are required.')]);
  }
  const ctrl = resolveFaceControls(faceConfig, input);
  const s = faceConfig.scales;
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  const pose = {};

  const setOffset = (boneId, posDelta = [0, 0, 0], eulerDelta = [0, 0, 0]) => {
    if (!boneId) return;
    const b = byId.get(boneId);
    if (!b) return;
    const rest = b.restTransform;
    const dq = quatFromEulerXYZ(eulerDelta[0], eulerDelta[1], eulerDelta[2]);
    pose[boneId] = {
      position: addVec3(rest.position, posDelta),
      quaternion: quatNormalize(quatMultiply(rest.quaternion, dq)),
      scale: [...rest.scale]
    };
  };

  // Jaw opening (positive X pitch opens downward in Y-up right-handed +Z forward)
  setOffset(faceConfig.jawBone, [0, 0, 0], [ctrl.jawOpen * s.jawMaxRad, 0, 0]);

  // Eye gaze (shared yaw/pitch across L/R eyes)
  const yaw = ctrl.gazeYaw * s.gazeMaxYawRad;
  const pitch = ctrl.gazePitch * s.gazeMaxPitchRad;
  for (const eyeId of faceConfig.eyeBones ?? []) {
    setOffset(eyeId, [0, 0, 0], [pitch, yaw, 0]);
  }

  // Eyelids (upper pitches down, lower lifts slightly)
  setOffset(faceConfig.lidBones?.upperL, [0, 0, 0], [ctrl.blinkL * s.lidMaxRad, 0, 0]);
  setOffset(faceConfig.lidBones?.upperR, [0, 0, 0], [ctrl.blinkR * s.lidMaxRad, 0, 0]);
  setOffset(faceConfig.lidBones?.lowerL, [0, 0, 0], [-ctrl.blinkL * s.lidMaxRad * 0.25, 0, 0]);
  setOffset(faceConfig.lidBones?.lowerR, [0, 0, 0], [-ctrl.blinkR * s.lidMaxRad * 0.25, 0, 0]);

  // Brows (vertical translation)
  if (faceConfig.browBones?.[0]) setOffset(faceConfig.browBones[0], [0, ctrl.browRaiseL * s.browOffset, 0]);
  if (faceConfig.browBones?.[1]) setOffset(faceConfig.browBones[1], [0, ctrl.browRaiseR * s.browOffset, 0]);

  if (faceConfig.cheekBones?.[0]) setOffset(faceConfig.cheekBones[0], [0, ctrl.cheekL * s.browOffset, 0]);
  if (faceConfig.cheekBones?.[1]) setOffset(faceConfig.cheekBones[1], [0, ctrl.cheekR * s.browOffset, 0]);

  // Lips (smile, frown, pucker). Each corner adds its own side's smile to the shared one.
  const lipZ = ctrl.pucker * s.puckerOffset * 0.8;
  const corner = (side) => {
    const smile = ctrl.smile + side;
    return [smile * s.lipCornerOffset * 0.6 - ctrl.pucker * s.puckerOffset, (smile - ctrl.frown) * s.lipCornerOffset, lipZ];
  };
  const [lx, ly] = corner(ctrl.smileL);
  const [rx, ry] = corner(ctrl.smileR);
  setOffset(faceConfig.lipBones?.cornerL, [lx, ly, lipZ]);
  setOffset(faceConfig.lipBones?.cornerR, [-rx, ry, lipZ]);
  setOffset(faceConfig.lipBones?.upper, [0, ctrl.smile * s.lipCornerOffset * 0.15, lipZ]);
  setOffset(faceConfig.lipBones?.lower, [0, -ctrl.jawOpen * s.lipCornerOffset * 0.3, lipZ]);

  return okResult({ pose, controls: ctrl });
}

const lipList = (c) => [c.lipBones?.cornerL, c.lipBones?.cornerR, c.lipBones?.upper, c.lipBones?.lower];

/** The controls that have at least one bone to move, in slider order. */
export function availableFaceControls(c) {
  return Object.entries({
    jawOpen: [c.jawBone],
    smileL: [c.lipBones?.cornerL],
    smileR: [c.lipBones?.cornerR],
    frown: [c.lipBones?.cornerL, c.lipBones?.cornerR],
    pucker: lipList(c),
    blinkL: [c.lidBones?.upperL],
    blinkR: [c.lidBones?.upperR],
    browRaiseL: [c.browBones?.[0]],
    browRaiseR: [c.browBones?.[1]],
    cheekL: [c.cheekBones?.[0]],
    cheekR: [c.cheekBones?.[1]],
    gazeYaw: c.eyeBones ?? [],
    gazePitch: c.eyeBones ?? []
  }).filter(([, bones]) => bones.some(Boolean)).map(([name]) => name);
}

/**
 * Read slider values back from a posed face. `pose` maps bone ID to a local transform; bones it lacks are at rest.
 * The shared `smile` control reads back as both sides.
 */
export function faceControlsFromPose(rig, c, pose) {
  const s = c.scales;
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  const offset = (id, axis) => (pose.has(id) ? pose.get(id).position[axis] - byId.get(id).restTransform.position[axis] : 0);
  // Angle about X or Y of the turn from rest; valid for turns built as X then Y.
  const turn = (id, axis) => {
    if (!pose.has(id)) return 0;
    const [x, y, z, w] = byId.get(id).restTransform.quaternion;
    let d = quatMultiply([-x, -y, -z, w], pose.get(id).quaternion);
    if (d[3] < 0) d = d.map((v) => -v);
    return 2 * Math.atan2(d[axis], d[3]);
  };
  const { cornerL, cornerR } = c.lipBones ?? {};
  const lip = lipList(c).find((id) => id && byId.has(id));
  const pucker = lip ? offset(lip, 2) / (s.puckerOffset * 0.8) : 0;
  const side = (id, sign) => (id ? (sign * offset(id, 0) + pucker * s.puckerOffset) / (s.lipCornerOffset * 0.6) : 0);
  const smileL = side(cornerL, 1);
  const smileR = side(cornerR, -1);
  const frown = cornerL ? smileL - offset(cornerL, 1) / s.lipCornerOffset : cornerR ? smileR - offset(cornerR, 1) / s.lipCornerOffset : 0;
  const eye = c.eyeBones?.find(Boolean);
  const read = {
    jawOpen: turn(c.jawBone, 0) / s.jawMaxRad,
    smileL,
    smileR,
    frown,
    pucker,
    blinkL: turn(c.lidBones?.upperL, 0) / s.lidMaxRad,
    blinkR: turn(c.lidBones?.upperR, 0) / s.lidMaxRad,
    browRaiseL: offset(c.browBones?.[0], 1) / s.browOffset,
    browRaiseR: offset(c.browBones?.[1], 1) / s.browOffset,
    cheekL: offset(c.cheekBones?.[0], 1) / s.browOffset,
    cheekR: offset(c.cheekBones?.[1], 1) / s.browOffset,
    gazeYaw: turn(eye, 1) / s.gazeMaxYawRad,
    gazePitch: turn(eye, 0) / s.gazeMaxPitchRad
  };
  return Object.fromEntries(availableFaceControls(c).map((k) => {
    const [lo, hi] = c.limits[k];
    const v = clamp(read[k], lo, hi);
    return [k, Math.abs(v) < 1e-9 ? 0 : v];
  }));
}

/**
 * Bake a sequence of expression keyframes into standard bone animation tracks.
 * Frame 0 is kept as neutral when includeNeutralFrame0 !== false (Roblox Dynamic Head spec).
 */
export function bakeFaceRigClip(rig, faceConfig, keyframes = [], options = {}) {
  if (!rig?.bones?.length || !faceConfig || !Array.isArray(keyframes) || !keyframes.length) {
    return failResult([makeIssue('FACE_INVALID_INPUT', 'error', 'Valid rig, faceConfig, and non-empty keyframes are required.')]);
  }
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  const trackMap = new Map();

  for (const kf of sorted) {
    const res = evaluateFaceRigPose(rig, faceConfig, kf.values ?? kf.controls ?? kf);
    if (!res.ok) return res;
    for (const [boneId, transform] of Object.entries(res.value.pose)) {
      if (!trackMap.has(boneId)) trackMap.set(boneId, { objectId: boneId, keyframes: [] });
      trackMap.get(boneId).keyframes.push({ time: kf.time, transform });
    }
  }

  const tracks = validateRigAnimationTracks(rig, [...trackMap.values()]);
  return okResult({
    tracks,
    faceBoneCount: trackMap.size,
    keyframeCount: sorted.length
  });
}

/**
 * Verify that combined live expression evaluation matches baked bone tracks within numerical tolerance.
 */
export function compareFaceLiveVsBaked(rig, faceConfig, keyframes, bakedTracks) {
  if (!rig?.bones?.length || !faceConfig || !Array.isArray(keyframes) || !Array.isArray(bakedTracks)) {
    return failResult([makeIssue('FACE_INVALID_INPUT', 'error', 'Valid rig, faceConfig, keyframes, and bakedTracks are required.')]);
  }
  let maxPosError = 0;
  let maxAngleDeg = 0;
  for (const kf of keyframes) {
    const live = evaluateFaceRigPose(rig, faceConfig, kf.values ?? kf.controls ?? kf);
    if (!live.ok) return live;
    const bakedArr = sampleRigPose(rig, bakedTracks, kf.time);
    const bakedMap = new Map(bakedArr.map((p) => [p.boneId, p.transform]));
    for (const [boneId, liveTr] of Object.entries(live.value.pose)) {
      const bt = bakedMap.get(boneId);
      if (!bt) continue;
      const pe = Math.hypot(
        bt.position[0] - liveTr.position[0],
        bt.position[1] - liveTr.position[1],
        bt.position[2] - liveTr.position[2]
      );
      if (pe > maxPosError) maxPosError = pe;
      const d = Math.min(1, Math.abs(quatDot(bt.quaternion, liveTr.quaternion)));
      const ang = (2 * Math.acos(d) * 180) / Math.PI;
      if (ang > maxAngleDeg) maxAngleDeg = ang;
    }
  }
  return okResult({ maxPosError, maxAngleDeg });
}

/**
 * Retarget abstract facial control values from one face rig config to another (clamping to target limits).
 */
export function retargetFaceRigPose(srcConfig, dstRig, dstConfig, srcInput = {}) {
  if (!srcConfig || !dstRig?.bones?.length || !dstConfig) {
    return failResult([makeIssue('FACE_INVALID_INPUT', 'error', 'Valid source config, target rig, and target config are required.')]);
  }
  const controls = resolveFaceControls(srcConfig, srcInput);
  return evaluateFaceRigPose(dstRig, dstConfig, { controls });
}
