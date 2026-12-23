// Gap 6 (G6.14): range repair, gap interpolation, filtering and key reduction with measured error.
import * as T from '../vendor/three/build/three.module.js';
import { sampleAnimationTrack, createAnimationTrack } from './animation-core.mjs';
import { cleanMotion } from './motion-cleanup.mjs';
import { quatDot, quatNormalize } from './rig-contract.mjs';
import { timeGrid, quatAngleDeg, compareMotion } from './motion-core.mjs';

// Mark a bad stretch of capture as missing. The first and last keys always stay.
export function removeRange(motion, start, end, bones) {
  if (![start, end].every(Number.isFinite) || end <= start) throw new Error('Choose a start time before the end time.');
  const only = bones && new Set(bones);
  return { ...motion, tracks: motion.tracks.map(t => only && !only.has(t.objectId) ? t :
    { ...t, keyframes: t.keyframes.filter((k, i) => !i || i === t.keyframes.length - 1 || k.time < start - 1e-9 || k.time > end + 1e-9) }) };
}

// Slope at the first of up to three samples, from the quadratic through them.
function slope(times, values) {
  const [t0, t1, t2] = times, [v0, v1, v2] = values;
  if (t1 === undefined) return 0;
  const d1 = (v1 - v0) / (t1 - t0);
  return t2 === undefined ? d1 : d1 - ((v2 - v1) / (t2 - t1) - d1) / (t2 - t0) * (t1 - t0);
}

// Cubic Hermite across a hole, with velocities measured only from the keys outside it.
// shortcut: one-sided slopes follow noise; run spike removal before filling noisy capture.
function hermite(keys, i, time, field) {
  const a = keys[i], b = keys[i + 1], span = b.time - a.time, u = (time - a.time) / span;
  const sides = [[a, keys[i - 1], keys[i - 2]], [b, keys[i + 2], keys[i + 3]]].map(side => side.filter(Boolean));
  const ref = a.transform[field];
  const value = k => field === 'quaternion' && quatDot(k.transform[field], ref) < 0 ? k.transform[field].map(v => -v) : k.transform[field];
  const u2 = u * u, u3 = u2 * u;
  return ref.map((_, c) => {
    const [m0, m1] = sides.map(side => slope(side.map(k => k.time), side.map(k => value(k)[c])) * span);
    return (2 * u3 - 3 * u2 + 1) * value(a)[c] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * value(b)[c] + (u3 - u2) * m1;
  });
}

// Fill samples missing from the frame grid. Holes longer than maxGap seconds are reported, not invented.
export function fillGaps(motion, { maxGap = 0.5 } = {}) {
  const grid = timeGrid(motion.duration, motion.fps), tolerance = 0.25 / motion.fps;
  let filled = 0;
  const unfilled = [];
  const tracks = motion.tracks.map(track => {
    const keys = track.keyframes, added = [];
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
      added.push({ time, transform: { position: hermite(keys, i, time, 'position'),
        quaternion: quatNormalize(hermite(keys, i, time, 'quaternion')), scale: hermite(keys, i, time, 'scale') } });
    }
    filled += added.length;
    return added.length ? createAnimationTrack(track.objectId, [...keys, ...added]) : track;
  });
  return { motion: { ...motion, tracks }, filled, unfilled };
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
