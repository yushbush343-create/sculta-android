// Playback of the elbow and knee bend shapes stored in projects saved with the first generated body.
// The joint's swing picks the two nearest direction sectors and the two bracketing angle samples.
import { Quaternion, Vector3 } from '../vendor/three/build/three.module.js';

export const bendShapeName = (id, sector, angle) => `Joint_bend_${id}_${sector}_${angle}`;

export function bendShapeNames(config) {
  const out = [];
  for (let k = 0; k < config.sectors; k++) for (const a of config.angles) out.push(bendShapeName(config.id, k, a));
  return out;
}

export function validBendConfig(c) {
  const unit = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && Math.abs(Math.hypot(...v) - 1) < 1e-5;
  return typeof c?.id === 'string' && Number.isFinite(c.amount) && c.amount >= 0 && c.amount <= 1 && unit(c.axis) && unit(c.flex) &&
    Math.abs(c.axis[0] * c.flex[0] + c.axis[1] * c.flex[1] + c.axis[2] * c.flex[2]) < 1e-5 &&
    Number.isInteger(c.sectors) && c.sectors >= 4 && c.sectors <= 16 && Array.isArray(c.angles) && c.angles.length >= 1 && c.angles.length <= 6 &&
    c.angles.every((a, i) => Number.isFinite(a) && a > 0 && a <= 180 && (!i || a > c.angles[i - 1]));
}

// Shape weights for one joint at a local rotation: swing about the bone picks
// the direction sectors, the swing angle the angle samples. Twist is ignored.
export function bendWeights(config, rest, quaternion) {
  const n = config.sectors * config.angles.length, out = new Array(n).fill(0);
  const delta = new Quaternion().fromArray(rest.restTransform.quaternion).invert().multiply(quaternion).normalize();
  const f = new Vector3().fromArray(config.axis), e1 = new Vector3().fromArray(config.flex), e2 = new Vector3().crossVectors(f, e1);
  const v = new Vector3(delta.x, delta.y, delta.z), along = v.dot(f);
  const twist = new Quaternion(f.x * along, f.y * along, f.z * along, delta.w);
  if (twist.lengthSq() < 1e-24) twist.identity(); else twist.normalize();
  const swing = delta.clone().multiply(twist.invert());
  const s = new Vector3(swing.x, swing.y, swing.z), sin = s.length();
  if (sin < 1e-9) return out;
  if (swing.w < 0) s.negate();
  const degrees = 2 * Math.atan2(sin, Math.abs(swing.w)) * 180 / Math.PI;
  s.divideScalar(sin);
  const step = 2 * Math.PI / config.sectors;
  let phi = Math.atan2(s.dot(e2), s.dot(e1));
  if (phi < 0) phi += 2 * Math.PI;
  const k0 = Math.min(config.sectors - 1, Math.floor(phi / step)), k1 = (k0 + 1) % config.sectors, u = phi - k0 * step;
  // Decompose the swing axis on its two neighbouring sector axes (exact to
  // first order in the rotation, unlike normalised blending).
  const c = [[k0, Math.sin(step - u) / Math.sin(step)], [k1, Math.sin(u) / Math.sin(step)]];
  const m = config.angles.length;
  for (let j = 0; j < m; j++) {
    const g = angleWeight(config.angles, j, degrees);
    if (!g) continue;
    for (const [k, w] of c) out[k * m + j] += config.amount * w * g;
  }
  return out;
}

// Weight of angle sample j: the piecewise-linear hat over [0, ...angles]
// (held at the last sample), averaged over a 20-degree window so the
// corrective's speed does not jump as a bend passes a sample (C1). Linear
// parts, including the ramp from a straight joint, are unchanged.
const SMOOTH_DEGREES = 10;
export function angleWeight(angles, j, degrees) {
  const t = [0, ...angles], y = t.map((_, i) => i === j + 1 ? 1 : 0), last = t.length - 1;
  // antiderivative of the hat, extended linearly below 0 and held past the end
  const area = x => {
    if (x <= 0) return x * x / 2 * (y[1] - y[0]) / t[1];
    let sum = 0;
    for (let i = 0; i < last; i++) {
      const a = t[i], b = t[i + 1];
      if (x <= a) return sum;
      const e = Math.min(x, b), ya = y[i], ye = ya + (y[i + 1] - ya) * (e - a) / (b - a);
      sum += (ya + ye) / 2 * (e - a);
      if (x <= b) return sum;
    }
    return sum + y[last] * (x - t[last]);
  };
  const h = Math.min(SMOOTH_DEGREES, degrees);
  if (h <= 0) return 0;
  return (area(degrees + h) - area(degrees - h)) / (2 * h);
}
