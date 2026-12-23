// Gap 6 (G6.16): root motion extraction, in-place conversion, trajectory editing and loop closure.
// The travel lives in exactly one place: the hips, the rig root bone, or a returned trajectory.
import { invert, transformPoint, quatMultiply, quatConjugate, quatNormalize, quatSlerp } from './rig-contract.mjs';
import { poseSampler, worldOf, timeGrid, tracksFromPoses, quatAngleDeg } from './motion-core.mjs';

function poses(motion) {
  const times = timeGrid(motion.duration, motion.fps), sample = poseSampler(motion);
  return { times, list: times.map(sample) };
}

// Move one bone by a world offset, leaving its ancestors alone.
export function shiftBone(rig, pose, boneId, offset) {
  const world = worldOf(rig, pose), parent = rig.bones[rig.boneIndexById.get(boneId)].parentId;
  const target = world.positions.get(boneId).map((v, k) => v + offset[k]);
  pose.get(boneId).position = parent ? transformPoint(invert(world.matrices.get(parent)), target) : target;
}

export function trajectoryOf(motion, hips) {
  const { times, list } = poses(motion);
  const start = worldOf(motion.rig, list[0]).positions.get(hips);
  return times.map((time, i) => {
    const p = worldOf(motion.rig, list[i]).positions.get(hips);
    return { time, position: [p[0] - start[0], 0, p[2] - start[2]] };
  });
}

// mode 'inPlace' removes travel and returns it; 'bone' hands it to the rig root bone.
export function extractRootMotion(motion, hips, { mode = 'inPlace' } = {}) {
  const rootId = motion.rig.rootId;
  if (mode === 'bone' && rootId === hips) throw new Error('This rig has no root bone above the hips to carry the travel.');
  const trajectory = trajectoryOf(motion, hips), { times, list } = poses(motion);
  list.forEach((pose, i) => {
    const d = trajectory[i].position;
    shiftBone(motion.rig, pose, hips, [-d[0], 0, -d[2]]);
    if (mode === 'bone') shiftBone(motion.rig, pose, rootId, d);
  });
  return { motion: { ...motion, tracks: tracksFromPoses(motion.rig, times, list) }, trajectory };
}

// Put an (optionally scaled or turned) trajectory back on an in-place motion.
export function applyTrajectory(motion, boneId, trajectory, { scale = 1, yawDeg = 0 } = {}) {
  if (!Number.isFinite(scale) || !Number.isFinite(yawDeg)) throw new Error('Travel scale and direction must be numbers.');
  const { times, list } = poses(motion), a = yawDeg * Math.PI / 180;
  if (trajectory.length !== times.length) throw new Error('The trajectory belongs to a different motion.');
  list.forEach((pose, i) => {
    const [x, , z] = trajectory[i].position;
    shiftBone(motion.rig, pose, boneId, [scale * (x * Math.cos(a) + z * Math.sin(a)), 0, scale * (z * Math.cos(a) - x * Math.sin(a))]);
  });
  return { ...motion, tracks: tracksFromPoses(motion.rig, times, list) };
}

// Pose difference between the first and last frame, ignoring intended travel of the hips.
export function loopGap(motion, hips, { keepTravel = true } = {}) {
  const sample = poseSampler(motion), a = sample(0), b = sample(motion.duration);
  const wa = worldOf(motion.rig, a).positions.get(hips), wb = worldOf(motion.rig, b).positions.get(hips);
  let angle = 0, position = Math.abs(wa[1] - wb[1]);
  if (!keepTravel) position = Math.hypot(...wa.map((v, k) => v - wb[k]));
  for (const bone of motion.rig.bones) {
    angle = Math.max(angle, quatAngleDeg(a.get(bone.id).quaternion, b.get(bone.id).quaternion));
    if (bone.id !== hips && bone.id !== motion.rig.rootId)
      position = Math.max(position, Math.hypot(...a.get(bone.id).position.map((v, k) => v - b.get(bone.id).position[k])));
  }
  return { angleDeg: angle, position };
}

// Spread the first/last mismatch over the last `blend` seconds so frame 0 and the end match.
export function closeLoop(motion, hips, { blend = motion.duration, keepTravel = true } = {}) {
  if (!(blend > 0)) throw new Error('Loop blend needs a positive length.');
  const before = loopGap(motion, hips, { keepTravel }), { times, list } = poses(motion);
  const first = list[0], last = list.at(-1), end = structuredClone(last);
  const length = Math.min(blend, motion.duration);
  const w0 = worldOf(motion.rig, first).positions.get(hips), wN = worldOf(motion.rig, last).positions.get(hips);
  list.forEach((pose, i) => {
    const u = Math.max(0, (times[i] - (motion.duration - length)) / length), w = u * u * (3 - 2 * u);
    if (!w) return;
    for (const bone of motion.rig.bones) {
      const t = pose.get(bone.id), from = first.get(bone.id), to = end.get(bone.id);
      const fix = quatMultiply(from.quaternion, quatConjugate(to.quaternion));
      t.quaternion = quatNormalize(quatMultiply(quatSlerp([0, 0, 0, 1], fix[3] < 0 ? fix.map(v => -v) : fix, w), t.quaternion));
      t.scale = t.scale.map((v, k) => v + w * (from.scale[k] - to.scale[k]));
      if (bone.id !== hips && bone.id !== motion.rig.rootId) t.position = t.position.map((v, k) => v + w * (from.position[k] - to.position[k]));
    }
    shiftBone(motion.rig, pose, hips, [keepTravel ? 0 : w * (w0[0] - wN[0]), w * (w0[1] - wN[1]), keepTravel ? 0 : w * (w0[2] - wN[2])]);
  });
  const closed = { ...motion, tracks: tracksFromPoses(motion.rig, times, list) };
  return { motion: closed, before, after: loopGap(closed, hips, { keepTravel }) };
}
