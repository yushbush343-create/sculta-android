// Gap 6 (G6.17): foot contact detection and locking with pelvis compensation and measured sliding.
import { solveRigChainIK } from './ik-solvers.mjs';
import { quatRotateVec } from './rig-contract.mjs';
import { poseSampler, worldOf, timeGrid, tracksFromPoses } from './motion-core.mjs';
import { semanticRoles, hipsOf, restFloor } from './motion-retarget.mjs';
import { shiftBone } from './motion-root.mjs';

export function legChains(rig) {
  const byId = new Map(rig.bones.map(b => [b.id, b]));
  return [...semanticRoles(rig)].filter(([, role]) => role.startsWith('foot.')).map(([foot]) => {
    const knee = byId.get(foot).parentId, thigh = byId.get(knee)?.parentId;
    return thigh ? [thigh, knee, foot] : null;
  }).filter(Boolean);
}

function heightOf(rig) {
  const ys = [...worldOf(rig).positions.values()].map(p => p[1]);
  return Math.max(...ys) - Math.min(...ys) || 1;
}

// Frames where the ankle is near the ground and slow. Returns [first, last] index pairs.
export function detectContacts(positions, times, { ground, ankle, height, speed, minDuration }) {
  const low = positions.map((p, i) => {
    const a = Math.max(0, i - 1), b = Math.min(times.length - 1, i + 1);
    const v = Math.hypot(...p.map((_, k) => positions[b][k] - positions[a][k])) / (times[b] - times[a]);
    return p[1] - ground(p[0], p[2]) - ankle <= height && v <= speed;
  });
  const spans = [];
  for (let i = 0; i < low.length; i++) {
    if (!low[i]) continue;
    let j = i;
    while (low[j + 1]) j++;
    if (times[j] - times[i] >= minDuration) spans.push([i, j]);
    i = j;
  }
  return spans;
}

// Horizontal foot travel while planted: total path and worst distance from where it landed.
export function slide(positions, spans) {
  let path = 0, drift = 0;
  for (const [a, b] of spans) for (let i = a + 1; i <= b; i++) {
    path += Math.hypot(positions[i][0] - positions[i - 1][0], positions[i][2] - positions[i - 1][2]);
    drift = Math.max(drift, Math.hypot(positions[i][0] - positions[a][0], positions[i][2] - positions[a][2]));
  }
  return { path, drift };
}

// ground(x, z) → floor height, so slopes and stairs work. Thresholds default to fractions of body height.
// Run on travelling motion: an in-place cycle slides by design.
export function lockFeet(motion, { ground, height, speed, minDuration = 0.1, blend = 0.1 } = {}) {
  const { rig } = motion, chains = legChains(rig), hips = hipsOf(rig);
  if (!chains.length) throw new Error('No hip–knee–foot chain found on this rig.');
  const size = heightOf(rig), floor = restFloor(rig), rest = worldOf(rig).positions;
  const level = ground ?? (() => floor);
  height ??= 0.05 * size; speed ??= 0.5 * size;
  const times = timeGrid(motion.duration, motion.fps), sample = poseSampler(motion), poses = times.map(sample);
  const worlds = poses.map(p => worldOf(rig, p));
  const legs = chains.map(chain => {
    const [thigh, knee, foot] = chain, ankle = rest.get(foot)[1] - floor;
    const positions = worlds.map(w => w.positions.get(foot));
    const spans = detectContacts(positions, times, { ground: level, ankle, height, speed, minDuration });
    const reach = [[thigh, knee], [knee, foot]].reduce((s, [a, b]) => s + Math.hypot(...rest.get(a).map((v, k) => v - rest.get(b)[k])), 0);
    const weight = times.map(() => 0), target = positions.map(p => p.slice());
    for (const [a, b] of spans) {
      const lock = [0, 2].map(k => positions.slice(a, b + 1).reduce((s, p) => s + p[k], 0) / (b - a + 1));
      const planted = [lock[0], level(lock[0], lock[1]) + ankle, lock[1]];
      times.forEach((t, i) => {
        const away = i < a ? times[a] - t : i > b ? t - times[b] : 0;
        const u = blend > 0 ? Math.max(0, 1 - away / blend) : away ? 0 : 1, w = u * u * (3 - 2 * u);
        if (w <= weight[i]) return;
        weight[i] = w;
        target[i] = positions[i].map((v, k) => v + w * (planted[k] - v));
      });
    }
    return { chain, ankle, spans, weight, target, positions, reach: reach * 0.999 };
  });
  // Lower the pelvis where a planted foot is out of reach, then widen and smooth so it never pops.
  const need = times.map((_, i) => Math.max(0, ...legs.filter(l => l.weight[i]).map(l => {
    const t = l.target[i], h = worlds[i].positions.get(l.chain[0]);
    const flat = Math.hypot(h[0] - t[0], h[2] - t[2]), up = h[1] - t[1];
    return Math.hypot(flat, up) <= l.reach ? 0 : up - Math.sqrt(Math.max(0, l.reach ** 2 - flat ** 2));
  })));
  const radius = Math.max(1, Math.round(blend * motion.fps));
  const around = (list, i) => list.slice(Math.max(0, i - radius), i + radius + 1);
  const wide = need.map((_, i) => Math.max(...around(need, i)));
  const drop = wide.map((_, i) => around(wide, i).reduce((s, v) => s + v, 0) / around(wide, i).length);
  let unreached = 0;
  poses.forEach((pose, i) => {
    if (drop[i]) shiftBone(rig, pose, hips, [0, -drop[i], 0]);
    for (const leg of legs) {
      if (!leg.weight[i] && !drop[i]) continue;
      const [thigh, knee, foot] = leg.chain, now = worldOf(rig, pose);
      const forward = quatRotateVec(now.rotations.get(hips), [0, 0, 0.05 * size]);
      const solved = solveRigChainIK(rig, pose, leg.chain, leg.target[i], {
        pole: now.positions.get(knee).map((v, k) => v + forward[k]), endOrientation: worlds[i].rotations.get(foot) });
      if (!solved.ok) throw new Error(solved.issues.map(x => x.message).join(' '));
      for (const id of leg.chain) pose.set(id, solved.value.poseMap.get(id));
      if (solved.value.error > 0.002 * size) unreached++;
    }
  });
  const result = { ...motion, tracks: tracksFromPoses(rig, times, poses) };
  const after = poses.map(p => worldOf(rig, p).positions);
  const report = legs.map(l => ({ boneId: l.chain[2], contacts: l.spans.map(([a, b]) => [times[a], times[b]]),
    before: slide(l.positions, l.spans), after: slide(after.map(w => w.get(l.chain[2])), l.spans) }));
  return { motion: result, report, maxPelvisDrop: Math.max(0, ...drop), unreachedFrames: unreached, height: size };
}
