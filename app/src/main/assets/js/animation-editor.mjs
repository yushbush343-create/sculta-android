// Phase 59: Bézier keyframe editing, clip blending and nonlinear sequencing on top of animation-core.mjs.
// An editable track is { track, curves }. `curves` maps a keyframe time (as a string) to Bézier handles for the
// segment that starts or ends on that key: out is the handle leaving it, in is the handle arriving at it.
import { createAnimationTrack, sampleAnimationTrack, upsertKeyframe } from './animation-core.mjs';

export const EASES = Object.freeze({
  linear: { out: [0, 0], in: [1, 1] },
  easeIn: { out: [.42, 0], in: [1, 1] },
  easeOut: { out: [0, 0], in: [.58, 1] },
  easeInOut: { out: [.42, 0], in: [.58, 1] },
  hold: { out: [0, 0], in: [0, 0] }
});

const key = (time) => String(time);
const handle = (h, label) => {
  if (!Array.isArray(h) || h.length !== 2 || !h.every(Number.isFinite) || h[0] < 0 || h[0] > 1) throw new RangeError(`${label} handle needs x from 0 to 1 and a finite y.`);
  return h;
};

export function createEditableTrack(objectId, keyframes = [], curves = {}) {
  return { track: createAnimationTrack(objectId, keyframes), curves: { ...curves } };
}

export function setKeyframe(editable, input, ease) {
  const track = upsertKeyframe(editable.track, input);
  const curves = { ...editable.curves };
  if (ease) curves[key(Number(input.time))] = setCurve(ease);
  return { track, curves };
}

function setCurve(ease) {
  const preset = typeof ease === 'string' ? EASES[ease] : ease;
  if (!preset) throw new RangeError(`Unknown ease: ${ease}.`);
  return { out: handle(preset.out, 'Out'), in: handle(preset.in, 'In') };
}

// Changes the handles on an existing key. Only the handles you pass are replaced.
export function setKeyCurve(editable, time, ease) {
  if (!editable.track.keyframes.some((k) => k.time === time)) throw new RangeError('No keyframe at that time.');
  const next = typeof ease === 'string' ? setCurve(ease) : { ...(editable.curves[key(time)] || EASES.linear), ...(ease.out && { out: handle(ease.out, 'Out') }), ...(ease.in && { in: handle(ease.in, 'In') }) };
  return { track: editable.track, curves: { ...editable.curves, [key(time)]: next } };
}

export function removeKeyframe(editable, time) {
  const keys = editable.track.keyframes.filter((k) => k.time !== time);
  if (keys.length === editable.track.keyframes.length) throw new RangeError('No keyframe at that time.');
  const curves = { ...editable.curves };
  delete curves[key(time)];
  return { track: createAnimationTrack(editable.track.objectId, keys), curves };
}

// Cubic Bézier through (0,0), (x1,y1), (x2,y2), (1,1): the y for a given x, found by bisection.
export function bezierEase(x1, y1, x2, y2, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const at = (a, b, t) => 3 * a * (1 - t) ** 2 * t + 3 * b * (1 - t) * t * t + t ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (at(x1, x2, mid) < x) lo = mid; else hi = mid; }
  return at(y1, y2, (lo + hi) / 2);
}

export function sampleEditable(editable, time) {
  const keys = editable.track.keyframes;
  if (!keys.length) return null;
  if (time <= keys[0].time) return sampleAnimationTrack(editable.track, keys[0].time);
  if (time >= keys.at(-1).time) return sampleAnimationTrack(editable.track, keys.at(-1).time);
  let r = 1;
  while (keys[r].time < time) r++;
  const a = keys[r - 1], b = keys[r];
  if (time === b.time) return structuredClone(b.transform);
  const out = (editable.curves[key(a.time)] || EASES.linear).out, inn = (editable.curves[key(b.time)] || EASES.linear).in;
  if (out[0] === 0 && out[1] === 0 && inn[0] === 0 && inn[1] === 0) return structuredClone(a.transform); // hold
  const eased = bezierEase(out[0], out[1], inn[0], inn[1], (time - a.time) / (b.time - a.time));
  return sampleAnimationTrack(createAnimationTrack(editable.track.objectId, [a, b]), a.time + eased * (b.time - a.time));
}

export function createClip(name, editables) {
  if (!name || typeof name !== 'string') throw new TypeError('A clip needs a name.');
  const ids = editables.map((e) => e.track.objectId);
  if (new Set(ids).size !== ids.length) throw new RangeError('A clip cannot animate the same object twice.');
  const duration = Math.max(0, ...editables.flatMap((e) => e.track.keyframes.map((k) => k.time)));
  return { name, tracks: editables, duration };
}

export function sampleClip(clip, time) {
  const pose = {};
  for (const t of clip.tracks) { const s = sampleEditable(t, time); if (s) pose[t.track.objectId] = s; }
  return pose;
}

// Blends two transforms with the core sampler's interpolation (lerp for vectors, slerp for rotation).
export function mixTransform(a, b, t) {
  return sampleAnimationTrack(createAnimationTrack('mix', [{ time: 0, transform: a }, { time: 1, transform: b }]), Math.min(1, Math.max(0, t)));
}

// Objects in only one pose keep that pose. `mask` limits the blend to listed objects.
export function blendPoses(a, b, t, mask = null) {
  if (!Number.isFinite(t)) throw new TypeError('Blend amount must be a finite number.');
  const out = { ...a };
  for (const [id, tr] of Object.entries(b)) {
    if (mask && !mask.includes(id)) continue;
    out[id] = a[id] ? mixTransform(a[id], tr, t) : tr;
  }
  return out;
}

// Strip: { clip, start, speed = 1, repeat = 1, blendIn = 0, blendOut = 0, weight = 1, mask }.
export function stripLength(strip) {
  return strip.clip.duration * (strip.repeat ?? 1) / (strip.speed ?? 1);
}

export function checkSequence(strips) {
  const issues = [];
  strips.forEach((s, i) => {
    const name = `Strip ${i + 1} (${s.clip?.name ?? 'no clip'})`;
    const duration = s.clip?.duration, speed = s.speed ?? 1, repeat = s.repeat ?? 1;
    const blendIn = s.blendIn ?? 0, blendOut = s.blendOut ?? 0, weight = s.weight ?? 1;
    if (!Number.isFinite(duration) || duration <= 0) issues.push(`${name} has no animation.`);
    if (!Number.isFinite(s.start) || s.start < 0) issues.push(`${name} needs a finite start at or after zero.`);
    if (!Number.isFinite(speed) || speed <= 0) issues.push(`${name} needs a positive speed.`);
    if (!Number.isFinite(repeat) || repeat < 1) issues.push(`${name} must repeat at least once.`);
    if (![blendIn, blendOut].every(v=>Number.isFinite(v)&&v>=0)) {
      issues.push(`${name} needs nonnegative finite fade times.`);
    } else if (duration > 0 && blendIn + blendOut > duration * repeat / speed + 1e-9) {
      issues.push(`${name} blends in and out for longer than it plays.`);
    }
    if (!Number.isFinite(weight) || weight < 0 || weight > 1) issues.push(`${name} weight must be from 0 to 1.`);
    if (duration > 0 && repeat >= 1 && speed > 0 && !Number.isFinite(s.start + duration * repeat / speed)) {
      issues.push(`${name} has an invalid end time.`);
    }
  });
  return issues;
}

const envelope = (s, local) => {
  const len = stripLength(s), inn = s.blendIn ?? 0, out = s.blendOut ?? 0;
  let e = 1;
  if (inn > 0) e = Math.min(e, local / inn);
  if (out > 0) e = Math.min(e, (len - local) / out);
  return Math.max(0, Math.min(1, e)) * (s.weight ?? 1);
};

// Translate a sequence time into its source clip time and blend envelope.
export function stripSample(s,time) {
  const local=time-s.start,length=stripLength(s);
  const tolerance=Math.max(Math.abs(time),length)*Number.EPSILON*4;
  if(local < 0||local > length+tolerance) return null;
  const atEnd=local>=length-tolerance;
  const elapsed=Math.max(local,0);
  const influence=envelope(s,atEnd?length:elapsed);
  if(influence<=0) return null;
  const repeat=s.repeat??1,total=s.clip.duration;
  const source=elapsed*(s.speed??1),cycle=Math.round(source/total);
  const atRestart=cycle>0&&Math.abs(source-cycle*total)<=tolerance*(s.speed??1);
  return {time:atEnd?total*(repeat%1||1):atRestart?0:source%total,influence};
}

// Strips are layered in order: each active strip is blended over what came before by its envelope.
// `rest` is the pose a fading-in strip blends from when nothing lies beneath it.
export function evaluateSequence(strips, time, rest = {}) {
  if (!Number.isFinite(time)) throw new TypeError('The playhead time must be finite.');
  const bad = checkSequence(strips);
  if (bad.length) throw new RangeError(bad[0]);
  let pose = { ...rest };
  for (const s of strips) {
    const sample=stripSample(s,time);
    if(!sample) continue;
    pose = blendPoses(pose, sampleClip(s.clip, sample.time), sample.influence, s.mask ?? null);
  }
  return pose;
}

export const sequenceDuration = (strips) => Math.max(0, ...strips.map((s) => s.start + stripLength(s)));
