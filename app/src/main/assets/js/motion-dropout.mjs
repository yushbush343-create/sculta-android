// Gap 6 (G6.14): find capture dropouts without being told where they are, per bone and channel.
// Two signatures: a value that leaps away and leaps back, and a moving value that freezes and then
// jumps to catch up. A smooth stop, a real hold or one-way fast motion matches neither.
import { quatAngleDeg, worldOf } from './motion-core.mjs';
import { removeRange, fillGaps } from './motion-repair.mjs';

const median = list => list.length ? [...list].sort((a, b) => a - b)[list.length >> 1] : 0;

// step(i, j): change between two keys. Returns [first, last, reason] of bad keys.
function badRuns(count, step, { floor, still, catchUp, maxRun }) {
  const steps = Array.from({ length: count }, (_, i) => i ? step(i - 1, i) : 0);
  const typical = median(steps.slice(1)); // all steps: glitches on a still bone must not count as normal
  const limit = Math.max(floor, 5 * typical), runs = [];
  for (let i = 1; i < count; i++) {
    if (steps[i] > limit) { // leaps away: look for the leap back
      for (let j = i + 1; j < count && j - i <= maxRun; j++) if (steps[j] > limit &&
        step(i - 1, j) < Math.max(limit, 1.5 * typical * (j - i + 1)) && step(i - 1, j) < Math.min(steps[i], steps[j])) {
        runs.push([i, j - 1, 'jump']);
        i = j;
        break;
      }
    } else if (steps[i] <= still && steps[i - 1] > still) { // stops dead while moving
      let j = i;
      while (j + 1 < count && steps[j + 1] <= still) j++;
      if (j - i + 1 >= 3 && j - i + 1 <= maxRun && j + 1 < count && steps[j + 1] > Math.max(catchUp, 2 * typical))
        runs.push([i, j, 'frozen']);
      i = j;
    }
  }
  return runs;
}

// Returns [{boneId, start, end, reason}] in seconds, merged per bone.
export function findDropouts(motion, { jumpDeg = 15, maxSeconds = 0.5 } = {}) {
  if (![jumpDeg, maxSeconds].every(v => Number.isFinite(v) && v > 0)) throw new Error('Dropout limits must be above zero.');
  const ys = [...worldOf(motion.rig).positions.values()].map(p => p[1]);
  const size = Math.max(...ys) - Math.min(...ys) || 1, maxRun = Math.max(1, Math.round(maxSeconds * motion.fps));
  const found = [];
  for (const { objectId, keyframes: keys } of motion.tracks) {
    const turn = (i, j) => quatAngleDeg(keys[i].transform.quaternion, keys[j].transform.quaternion);
    const move = (i, j) => Math.hypot(...keys[i].transform.position.map((v, k) => v - keys[j].transform.position[k]));
    const runs = [...badRuns(keys.length, turn, { floor: jumpDeg, still: 2e-4, catchUp: 1, maxRun }),
      ...badRuns(keys.length, move, { floor: 0.05 * size, still: 1e-9 * size, catchUp: 0.002 * size, maxRun })]
      .sort((a, b) => a[0] - b[0]);
    let last = null;
    for (const [a, b, reason] of runs) {
      if (last && a <= last.b + 1) { last.b = Math.max(last.b, b); last.end = keys[last.b].time; continue; }
      found.push(last = { boneId: objectId, start: keys[a].time, end: keys[b].time, reason, b });
    }
  }
  return found.map(({ b, ...gap }) => gap);
}

// Drop the bad keys and interpolate across them from the good ones on both sides.
export function repairDropouts(motion, found) {
  let holed = motion;
  for (const { boneId, start, end } of found) holed = removeRange(holed, start, Math.max(end, start + 1e-6), [boneId]);
  const longest = Math.max(0, ...found.map(g => g.end - g.start));
  return fillGaps(holed, { maxGap: longest + 2 / motion.fps }).motion;
}
