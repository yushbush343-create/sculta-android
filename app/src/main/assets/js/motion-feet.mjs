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

const smoothWeight = (times, i, [a, b], blend) => {
  const away = i < a ? times[a] - times[i] : i > b ? times[i] - times[b] : 0;
  const u = blend > 0 ? Math.max(0, 1 - away / blend) : away ? 0 : 1;
  return u * u * (3 - 2 * u);
};

// lock(span) is the planted point. Inside a contact the joint goes there. Around it, the offset the joint had
// at that end of the contact fades out: aiming at the planted point itself would drag a leaving foot backwards.
// Between two close contacts the offsets cross-fade, the nearer one dominating.
function corrections(times, positions, spans, lock, blend) {
  const weight = times.map(() => 0), delta = times.map(() => [0, 0, 0]), total = times.map(() => 0);
  for (const span of spans) {
    const planted = lock(span);
    times.forEach((_, i) => {
      const w = smoothWeight(times, i, span, blend);
      if (!w || weight[i] === 1) return;
      const from = positions[Math.min(span[1], Math.max(span[0], i))];
      const offset = planted.map((v, k) => v - from[k]);
      weight[i] = Math.max(weight[i], w);
      if (w === 1) { delta[i] = offset; total[i] = 0; return; }
      const share = w / (1 - w);
      delta[i] = delta[i].map((v, k) => (v * total[i] + offset[k] * share) / (total[i] + share));
      total[i] += share;
    });
  }
  return { weight, delta: delta.map((d, i) => weight[i] === 1 ? d : d.map(v => v * weight[i])) };
}

// ground(x, z) → floor height, so slopes and stairs work. Thresholds default to fractions of body height.
// A toe bone under the foot gets its own contacts and wins over the ankle, so it stays put while the heel lifts.
// Run on travelling motion: an in-place cycle slides by design.
export function lockFeet(motion, { ground, height, speed, heightFraction = 0.05, speedFraction = 0.5,
  minDuration = 0.1, blend = 0.1, toes = true } = {}) {
  const { rig } = motion, chains = legChains(rig), hips = hipsOf(rig), roles = semanticRoles(rig);
  if (!chains.length) throw new Error('No hip–knee–foot chain found on this rig.');
  const size = heightOf(rig), floor = restFloor(rig), rest = worldOf(rig).positions;
  const level = ground ?? (() => floor);
  height ??= heightFraction * size; speed ??= speedFraction * size;
  if (![height, speed, minDuration, blend].every(v => Number.isFinite(v) && v >= 0))
    throw new Error('Contact thresholds must be numbers of zero or more.');
  const times = timeGrid(motion.duration, motion.fps), sample = poseSampler(motion), poses = times.map(sample);
  const worlds = poses.map(p => worldOf(rig, p));
  // Contacts of one joint: detected spans, and the planted point each span locks to.
  const contact = id => {
    const clearance = rest.get(id)[1] - floor, positions = worlds.map(w => w.positions.get(id));
    const found = detectContacts(positions, times, { ground: level, ankle: clearance, height, speed, minDuration: 0 });
    const lasts = ([a, b]) => times[b] - times[a];
    const spans = found.filter(s => lasts(s) >= minDuration - 1e-9), longest = Math.max(0, ...found.map(lasts));
    const planted = (x, z) => [x, level(x, z) + clearance, z];
    const mean = ([a, b], k) => positions.slice(a, b + 1).reduce((s, p) => s + p[k], 0) / (b - a + 1);
    return { id, positions, spans, longest, planted, lock: span => planted(mean(span, 0), mean(span, 2)) };
  };
  const legs = chains.map(chain => {
    const [thigh, knee, foot] = chain;
    const ankle = contact(foot), heel = corrections(times, ankle.positions, ankle.spans, ankle.lock, blend);
    const toeId = toes ? rig.bones.find(b => b.parentId === foot && roles.get(b.id)?.startsWith('toe.'))?.id : undefined;
    const toe = toeId && contact(toeId);
    let ball = null;
    if (toe) ball = corrections(times, toe.positions, toe.spans, span => {
      // Take over from where a flat-foot lock already put the toe, so the hand-over does not slide.
      let i = span[0];
      while (i <= span[1] && heel.weight[i] < 1) i++;
      if (i > span[1]) return toe.lock(span);
      const at = toe.positions[i].map((v, k) => v + heel.delta[i][k]);
      return toe.planted(at[0], at[2]);
    }, blend);
    const weight = times.map((_, i) => Math.max(heel.weight[i], ball?.weight[i] ?? 0));
    const target = ankle.positions.map((p, i) => p.map((v, k) =>
      v + (ball ? ball.delta[i][k] + (1 - ball.weight[i]) * heel.delta[i][k] : heel.delta[i][k])));
    const reach = [[thigh, knee], [knee, foot]].reduce((s, [a, b]) => s + Math.hypot(...rest.get(a).map((v, k) => v - rest.get(b)[k])), 0);
    return { chain, ankle, toe, weight, target, reach: reach * 0.999 };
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
  const measure = c => ({ boneId: c.id, contacts: c.spans.map(([a, b]) => [times[a], times[b]]), longestRun: c.longest,
    before: slide(c.positions, c.spans), after: slide(after.map(w => w.get(c.id)), c.spans) });
  const report = legs.map(l => ({ ...measure(l.ankle), toe: l.toe ? measure(l.toe) : null }));
  return { motion: result, report, maxPelvisDrop: Math.max(0, ...drop), unreachedFrames: unreached, height: size };
}
