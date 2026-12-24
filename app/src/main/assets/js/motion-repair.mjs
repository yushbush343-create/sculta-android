// Gap 6 (G6.14): range repair, gap interpolation, filtering and key reduction with measured error.
import * as T from '../vendor/three/build/three.module.js';
import { sampleAnimationTrack, createAnimationTrack } from './animation-core.mjs';
import { cleanMotion } from './motion-cleanup.mjs';
import { quatDot, quatNormalize } from './rig-contract.mjs';
import { timeGrid, quatAngleDeg, compareMotion, poseSampler, tracksFromPoses } from './motion-core.mjs';

// Mark a bad stretch of capture as missing. The first and last keys always stay.
export function removeRange(motion, start, end, bones) {
  if (![start, end].every(Number.isFinite) || end <= start) throw new Error('Choose a start time before the end time.');
  const only = bones && new Set(bones);
  return { ...motion, tracks: motion.tracks.map(t => only && !only.has(t.objectId) ? t :
    { ...t, keyframes: t.keyframes.filter((k, i) => !i || i === t.keyframes.length - 1 || k.time < start - 1e-9 || k.time > end + 1e-9) }) };
}

// Least-jerk fill: the curve with the smallest squared third difference that stays close to the keys on both
// sides of the hole. Six keys a side average out capture noise; a fixed end slope would amplify it.
// shortcut: accuracy falls off for holes near half a movement cycle, and solving holes of several
// hundred frames loses precision; fillGaps only fills short ones unless asked.
const ANCHORS = 6, SMOOTHING = 0.1;

function fillHole(keys, i, missing, fps) {
  const near = keys.slice(Math.max(0, i - ANCHORS + 1), i + 1 + ANCHORS), left = near.indexOf(keys[i]) + 1;
  const t = [...near.slice(0, left).map(k => k.time), ...missing, ...near.slice(left).map(k => k.time)];
  const rowOf = k => k < left ? k : k + missing.length, order = Math.min(3, near.length - 1), n = t.length;
  // Normal equations (W + λDᵀD)x = Wv, banded because each difference spans order + 1 neighbours.
  const band = Array.from({ length: n }, () => new Array(order + 1).fill(0)); // band[r][d] = A[r][r - d]
  near.forEach((_, k) => { band[rowOf(k)][0] += 1; });
  for (let s = 0; s + order < n; s++) {
    const c = Array.from({ length: order + 1 }, (_, a) => {
      let w = 1; // order! × divided difference, in frames: [-1, 3, -3, 1] on an even grid
      for (let b = 0, k = 1; b <= order; b++) if (b !== a) w *= k++ / ((t[s + a] - t[s + b]) * fps);
      return w;
    });
    for (let a = 0; a <= order; a++) for (let b = 0; b <= a; b++) band[s + a][a - b] += SMOOTHING * c[a] * c[b];
  }
  for (let r = 0; r < n; r++) for (let d = Math.min(order, r); d >= 0; d--) { // banded Cholesky, in place
    let v = band[r][d];
    for (let e = d + 1; e <= Math.min(order, r); e++) v -= band[r][e] * band[r - d][e - d];
    band[r][d] = d ? v / band[r - d][0] : Math.sqrt(v);
  }
  const solve = values => {
    const x = new Array(n).fill(0);
    near.forEach((_, k) => { x[rowOf(k)] = values[k]; });
    for (let r = 0; r < n; r++) {
      for (let d = 1; d <= Math.min(order, r); d++) x[r] -= band[r][d] * x[r - d];
      x[r] /= band[r][0];
    }
    for (let r = n - 1; r >= 0; r--) {
      for (let d = 1; d <= order && r + d < n; d++) x[r] -= band[r + d][d] * x[r + d];
      x[r] /= band[r][0];
    }
    return x;
  };
  const ref = keys[i].transform.quaternion, out = missing.map(time => ({ time, transform: {} }));
  const [a, b] = [left - 1, left + missing.length];
  for (const field of ['position', 'quaternion', 'scale']) {
    const values = near.map(k => field === 'quaternion' && quatDot(k.transform[field], ref) < 0 ?
      k.transform[field].map(v => -v) : k.transform[field]);
    const curves = values[0].map((_, c) => {
      const column = values.map(v => v[c]), x = solve(column);
      // The curve must meet the two keys that border the hole.
      const miss = [column[left - 1] - x[a], column[left] - x[b]];
      return missing.map((time, m) => {
        const u = (time - t[a]) / (t[b] - t[a]);
        return x[left + m] + (1 - u) * miss[0] + u * miss[1];
      });
    });
    out.forEach((key, m) => {
      const value = curves.map(curve => curve[m]);
      key.transform[field] = field === 'quaternion' ? quatNormalize(value) : value;
    });
  }
  return out;
}

// Fill samples missing from the frame grid. Holes longer than maxGap seconds are reported, not invented.
export function fillGaps(motion, { maxGap = 0.5 } = {}) {
  const grid = timeGrid(motion.duration, motion.fps), tolerance = 0.25 / motion.fps;
  let filled = 0;
  const unfilled = [];
  const tracks = motion.tracks.map(track => {
    const keys = track.keyframes, holes = new Map();
    if (keys.length < 2) return track;
    let i = 0;
    for (const time of grid) {
      while (i < keys.length - 2 && keys[i + 1].time <= time + tolerance) i++;
      const a = keys[i], b = keys[i + 1];
      if (time < a.time + tolerance || time > b.time - tolerance) continue;
      if (b.time - a.time > maxGap + 1.5 / motion.fps) {
        if (!unfilled.some(g => g.boneId === track.objectId && g.start === a.time)) unfilled.push({ boneId: track.objectId, start: a.time, end: b.time });
        continue;
      }
      (holes.get(i) ?? holes.set(i, []).get(i)).push(time);
    }
    const added = [...holes].flatMap(([at, missing]) => fillHole(keys, at, missing, motion.fps));
    filled += added.length;
    return added.length ? createAnimationTrack(track.objectId, [...keys, ...added]) : track;
  });
  return { motion: { ...motion, tracks }, filled, unfilled };
}

// Downsampling: move the new keys so the lines between them best match every source sample (least squares,
// ends fixed). Picking points off the curve would put all of the error on one side of it.
function fitLinear(motion, times, poses, source, sample) {
  const n = times.length, step = motion.duration / (n - 1), samples = source.map(sample);
  const at = source.map(t => { const i = Math.min(n - 2, Math.floor(t / step + 1e-9)); return [i, t / step - i]; });
  for (const { id } of motion.rig.bones) for (const field of ['position', 'quaternion', 'scale']) {
    const values = samples.map(p => p.get(id)[field]);
    if (field === 'quaternion') for (let k = 1; k < values.length; k++)
      if (quatDot(values[k], values[k - 1]) < 0) values[k] = values[k].map(v => -v);
    const columns = values[0].map((_, c) => {
      const diag = new Array(n).fill(0), upper = new Array(n).fill(0), rhs = new Array(n).fill(0);
      at.forEach(([i, u], k) => {
        diag[i] += (1 - u) ** 2; diag[i + 1] += u * u; upper[i] += u * (1 - u);
        rhs[i] += (1 - u) * values[k][c]; rhs[i + 1] += u * values[k][c];
      });
      const x = new Array(n), first = values[0][c], last = values.at(-1)[c];
      x[0] = first; x[n - 1] = last;
      if (n > 2) { // Thomas algorithm on the interior keys
        rhs[1] -= upper[0] * first; rhs[n - 2] -= upper[n - 2] * last;
        for (let i = 2; i < n - 1; i++) {
          const m = upper[i - 1] / diag[i - 1];
          diag[i] -= m * upper[i - 1]; rhs[i] -= m * rhs[i - 1];
        }
        for (let i = n - 2; i > 0; i--) x[i] = (rhs[i] - (i < n - 2 ? upper[i] * x[i + 1] : 0)) / diag[i];
      }
      return x;
    });
    poses.forEach((pose, i) => {
      const value = columns.map(column => column[i]);
      pose.get(id)[field] = field === 'quaternion' ? quatNormalize(value) : value;
    });
  }
}

// Re-key every bone at another frame rate. The error is measured at the source's own frame times.
export function resampleMotion(motion, fps) {
  if (!Number.isFinite(fps) || fps < 1 || fps > 240) throw new Error('Resample to between 1 and 240 fps.');
  const times = timeGrid(motion.duration, fps), sample = poseSampler(motion), poses = times.map(sample);
  if (fps < motion.fps) fitLinear(motion, times, poses, timeGrid(motion.duration, motion.fps), sample);
  const out = { ...motion, fps: (times.length - 1) / motion.duration, tracks: tracksFromPoses(motion.rig, times, poses) };
  const error = compareMotion(motion, out, { times: timeGrid(motion.duration, motion.fps) });
  return { motion: out, maxPosition: error.maxPosition, maxAngleDeg: error.maxAngleDeg };
}

// Spike removal and smoothing reuse the clip cleanup from the graph editor.
export function filterMotion(motion, { spike = 0, smooth = 0 } = {}) {
  const tracks = [];
  motion.tracks.forEach((t, i) => {
    const times = t.keyframes.map(k => k.time), values = f => t.keyframes.flatMap(k => k.transform[f]);
    tracks.push(new T.VectorKeyframeTrack(`b${i}.position`, times, values('position')),
      new T.QuaternionKeyframeTrack(`b${i}.quaternion`, times, values('quaternion')),
      new T.VectorKeyframeTrack(`b${i}.scale`, times, values('scale')));
  });
  const clip = cleanMotion(new T.AnimationClip('motion', motion.duration, tracks), { fps: motion.fps, spike, smooth });
  return { ...motion, tracks: motion.tracks.map((t, i) => {
    const [p, q, s] = clip.tracks.slice(3 * i, 3 * i + 3);
    return { objectId: t.objectId, keyframes: Array.from(p.times, (time, k) => ({ time: k === p.times.length - 1 ? motion.duration : time,
      transform: { position: Array.from(p.values.slice(3 * k, 3 * k + 3)), quaternion: Array.from(q.values.slice(4 * k, 4 * k + 4)),
        scale: Array.from(s.values.slice(3 * k, 3 * k + 3)) } })) };
  }) };
}

// Split at the worst key until every original sample is reproduced within tolerance (local channels).
export function reduceKeys(motion, { position = 0.001, angleDeg = 0.5, scale = 0.001 } = {}) {
  if (![position, angleDeg, scale].every(v => Number.isFinite(v) && v >= 0)) throw new Error('Tolerances cannot be negative.');
  let before = 0, after = 0;
  const far = (x, y) => Math.hypot(...x.map((v, k) => v - y[k]));
  const tracks = motion.tracks.map(track => {
    const keys = track.keyframes;
    before += keys.length;
    if (keys.length < 3 || track.step || keys.some(k => k.ease)) { after += keys.length; return track; }
    const keep = new Set([0, keys.length - 1]), stack = [[0, keys.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop(), segment = { objectId: track.objectId, keyframes: [keys[a], keys[b]] };
      let worst = -1, score = 1;
      for (let i = a + 1; i < b; i++) {
        const got = sampleAnimationTrack(segment, keys[i].time), want = keys[i].transform;
        const s = Math.max(far(got.position, want.position) / (position || 1e-12),
          quatAngleDeg(got.quaternion, want.quaternion) / (angleDeg || 1e-12), far(got.scale, want.scale) / (scale || 1e-12));
        if (s > score) { score = s; worst = i; }
      }
      if (worst >= 0) { keep.add(worst); stack.push([a, worst], [worst, b]); }
    }
    after += keep.size;
    return { ...track, keyframes: [...keep].sort((x, y) => x - y).map(i => keys[i]) };
  });
  const reduced = { ...motion, tracks };
  const error = compareMotion(motion, reduced, { times: timeGrid(motion.duration, motion.fps) });
  return { motion: reduced, before, after, maxPosition: error.maxPosition, maxAngleDeg: error.maxAngleDeg };
}
