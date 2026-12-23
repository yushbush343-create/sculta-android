// Gap 6 (G6.13–18): shared motion shape {rig, tracks, duration, fps} using the editor's own rig tracks,
// plus world-space sampling and comparison. All distances are in the rig's units.
import { compileAnimationTrack } from './animation-core.mjs';
import { composeMatrix, multiply, quatMultiply, quatNormalize, quatDot } from './rig-contract.mjs';

export const MAX_FRAMES = 10000; // createAnimationTrack's key limit

export function timeGrid(duration, fps) {
  const frames = Math.max(1, Math.round(duration * fps));
  if (frames + 1 > MAX_FRAMES) throw new Error(`Motion needs more than ${MAX_FRAMES} frames. Trim it or lower the frame rate.`);
  return Array.from({ length: frames + 1 }, (_, i) => duration * i / frames);
}

// Returns t => Map(boneId → local transform). Tracks are compiled once, not per sample.
export function poseSampler(motion) {
  const samplers = new Map(motion.tracks.filter(t => t.keyframes.length)
    .map(t => [t.objectId, compileAnimationTrack(t)]));
  return time => new Map(motion.rig.bones.map(b =>
    [b.id, samplers.get(b.id)?.(time) ?? structuredClone(b.restTransform)]));
}

export function worldOf(rig, pose) {
  const matrices = new Map(), rotations = new Map(), positions = new Map();
  for (const b of rig.bones) { // createRig orders parents first
    const t = pose?.get(b.id) ?? b.restTransform;
    const local = composeMatrix(t), m = b.parentId ? multiply(matrices.get(b.parentId), local) : local;
    matrices.set(b.id, m);
    positions.set(b.id, [m[12], m[13], m[14]]);
    rotations.set(b.id, b.parentId ? quatNormalize(quatMultiply(rotations.get(b.parentId), t.quaternion)) : quatNormalize(t.quaternion));
  }
  return { matrices, positions, rotations };
}

export const quatAngleDeg = (a, b) => {
  const d = Math.abs(quatDot(quatNormalize(a), quatNormalize(b)));
  return d > 1 - 1e-12 ? 0 : 2 * Math.acos(d) * 180 / Math.PI;
};

export function tracksFromPoses(rig, times, poses) {
  return rig.bones.map(b => ({
    objectId: b.id,
    keyframes: times.map((time, i) => ({ time, transform: poses[i].get(b.id) }))
  }));
}

// World-space difference of two motions. idMap: bone id in a → bone id in b.
export function compareMotion(a, b, { times = timeGrid(a.duration, a.fps * 2), idMap } = {}) {
  const sa = poseSampler(a), sb = poseSampler(b);
  const pairs = a.rig.bones.map(bone => [bone.id, idMap ? idMap.get(bone.id) : bone.id])
    .filter(([, other]) => b.rig.boneIndexById.has(other));
  if (!pairs.length) throw new Error('The two motions share no bones.');
  let maxPosition = 0, maxAngleDeg = 0, sum = 0, worst = null;
  for (const time of times) {
    const wa = worldOf(a.rig, sa(time)), wb = worldOf(b.rig, sb(time));
    for (const [x, y] of pairs) {
      const d = Math.hypot(...wa.positions.get(x).map((v, k) => v - wb.positions.get(y)[k]));
      const angle = quatAngleDeg(wa.rotations.get(x), wb.rotations.get(y));
      sum += d * d;
      if (d > maxPosition) { maxPosition = d; worst = x; }
      maxAngleDeg = Math.max(maxAngleDeg, angle);
    }
  }
  return { bones: pairs.length, samples: times.length, maxPosition, maxAngleDeg,
    rmsPosition: Math.sqrt(sum / (times.length * pairs.length)), worst };
}
