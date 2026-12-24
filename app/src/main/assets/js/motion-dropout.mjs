// Gap 6 (G6.14): find capture dropouts without being told where they are, per bone and channel.
// Signatures: a value that leaps away and leaps back; a moving value that stops dead and then jumps to
// catch up; a leap or dead stop that lasts to either end of the clip. A smooth stop, a real hold or
// one-way fast motion matches none. A real instantaneous pop and return looks the same as a dropout.
import { quatAngleDeg, worldOf } from './motion-core.mjs';
import { removeRange, fillGaps } from './motion-repair.mjs';

const median = list => list.length ? [...list].sort((a, b) => a - b)[list.length >> 1] : 0;

// step(i, j): change between two keys. Returns [first, last, reason, repairable] of bad keys.
// A run without good keys on both sides, or longer than maxRun, is reported and never filled.
function badRuns(count, step, { floor, still, catchUp, maxRun }) {
  const steps = Array.from({ length: count }, (_, i) => i ? step(i - 1, i) : 0);
  const typical = median(steps.slice(1)); // all steps: glitches on a still bone must not count as normal
  const limit = Math.max(floor, 5 * typical), runs = [];
  const hold = Math.max(still, 0.25 * typical); // a frozen sensor value may still carry noise
  let returned = 0; // a leap out of a bad stretch is not motion that then stopped
  const exact = (a, b) => steps.slice(a, b).every(s => s <= still);
  const leapBack = i => { // index of the step that returns from the leap at i, or 0
    for (let j = i + 1; j < count; j++) {
      // Past maxRun only a value that sat still while away counts.
      if (j - i > maxRun && steps[j - 1] > hold) return 0;
      if (steps[j] > limit && step(i - 1, j) < Math.max(limit, 1.5 * typical * (j - i + 1)) &&
        step(i - 1, j) < Math.min(steps[i], steps[j])) return j;
    }
    return 0;
  };
  for (let i = 1; i < count; i++) {
    if (steps[i] > limit) {
      const back = leapBack(i);
      // No way back: whichever side of the leap never moves is the bad one (the shorter if both).
      const lead = !back && exact(1, i), trail = !back && exact(i + 1, count);
      if (back) { runs.push([i, back - 1, 'jump', back - i <= maxRun]); i = returned = back; }
      else if (trail && (!lead || count - i <= i)) { runs.push([i, count - 1, 'lost', false]); break; }
      else if (lead) { runs.push([0, i - 1, 'lost', false]); returned = i; }
    } else if (i > 1 && i - 1 !== returned && steps[i] <= hold && steps[i - 1] > hold) { // stops dead while moving
      let j = i;
      while (j + 1 < count && steps[j + 1] <= hold) j++;
      const frozen = exact(i, j + 1), length = j - i + 1;
      if (steps[i - 1] > Math.max(catchUp, 3 * hold) || (frozen && steps[i - 1] > catchUp)) {
        if (j === count - 1) { if (frozen && length >= 3) runs.push([i, j, 'frozen', false]); }
        else {
          // One or two repeated keys also need a jump clearly larger than the motion on either side.
          const need = !frozen ? Math.max(catchUp, 2 * typical) : length >= 3 ? catchUp :
            Math.max(catchUp, 0.75 * (steps[i - 1] + (steps[j + 2] ?? steps[i - 1])));
          if (steps[j + 1] > need && (frozen || length >= 3)) runs.push([i, j, 'frozen', length <= maxRun]);
        }
      }
      i = j;
    }
  }
  return runs;
}

// Returns [{boneId, start, end, reason, repair}] in seconds, merged per bone.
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
    for (const [a, b, reason, repair] of runs) {
      if (last && a <= last.b + 1) {
        last.b = Math.max(last.b, b); last.end = keys[last.b].time; last.repair &&= repair; continue;
      }
      found.push(last = { boneId: objectId, start: keys[a].time, end: keys[b].time, reason, repair, b });
    }
  }
  return found.map(({ b, ...gap }) => gap);
}

// Drop the bad keys and interpolate across them from the good ones on both sides.
export function repairDropouts(motion, found) {
  const fix = found.filter(g => g.repair !== false);
  if (!fix.length) return motion;
  let holed = motion;
  for (const { boneId, start, end } of fix) holed = removeRange(holed, start, Math.max(end, start + 1e-6), [boneId]);
  const longest = Math.max(...fix.map(g => g.end - g.start));
  return fillGaps(holed, { maxGap: longest + 2 / motion.fps }).motion;
}
