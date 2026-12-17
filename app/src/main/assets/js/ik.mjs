// Phase 57: IK/FK limb control. A limb is root -> mid -> tip (shoulder/elbow/wrist or hip/knee/ankle).
// FK stores one world rotation per bone applied to that bone's rest direction. IK stores a target and a pole.
// Switching modes recomputes the other representation from the current pose, so nothing visibly moves.
// Pure math with arrays; quaternions are [x, y, z, w].
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); if (l < 1e-12) throw new RangeError('Cannot normalise a zero-length vector.'); return mul(a, 1 / l); };
const lerp = (a, b, t) => add(mul(a, 1 - t), mul(b, t));
const finite = (v, label) => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) throw new TypeError(`${label} must be three finite numbers.`);
  return v;
};

export function rotateByQuaternion(q, v) {
  const u = [q[0], q[1], q[2]], t = mul(cross(u, v), 2);
  return add(add(v, mul(t, q[3])), cross(u, t));
}

// Shortest rotation taking direction a onto direction b.
export function quaternionBetween(a, b) {
  a = unit(a); b = unit(b);
  const d = dot(a, b);
  if (d > .999999) return [0, 0, 0, 1];
  if (d < -.999999) {
    const axis = unit(cross(Math.abs(a[0]) < .9 ? [1, 0, 0] : [0, 1, 0], a));
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(a, b), q = [c[0], c[1], c[2], 1 + d], l = Math.hypot(...q);
  return q.map((v) => v / l);
}

export function chainLengths(chain) {
  return [len(sub(chain.mid, chain.root)), len(sub(chain.tip, chain.mid))];
}

// Interior bend of the limb in radians: 0 is straight, larger is more flexed.
export function flexion(chain) {
  return Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(chain.root, chain.mid)), unit(sub(chain.tip, chain.mid))))));
}

// Analytic two-bone IK. The mid joint bends toward the pole, bone lengths are preserved, and an unreachable
// target leaves the limb straight and pointing at it. `limits` ({min, max} flexion in radians) clamp the bend; when
// the clamp applies, the tip stops short of or beyond the target rather than breaking the limit.
export function solveTwoBone(root, lengths, target, pole, limits) {
  finite(root, 'Root'); finite(target, 'Target'); finite(pole, 'Pole');
  const [l1, l2] = lengths;
  if (![l1,l2].every(l=>Number.isFinite(l)&&l>1e-12)) throw new RangeError('Bone lengths must be positive.');
  const toTarget = sub(target, root);
  let d = len(toTarget);
  const dir = d > 1e-9 ? mul(toTarget, 1 / d) : [0, 1, 0];
  const reachMax = l1 + l2 - 1e-9, reachMin = Math.abs(l1 - l2) + 1e-9;
  d = Math.min(reachMax, Math.max(reachMin, d));
  const bendFor = (dist) => Math.PI - Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2))));
  if (limits) {
    const f = bendFor(d), clamped = Math.min(limits.max, Math.max(limits.min, f));
    if (clamped !== f) d = Math.sqrt(Math.max(0, l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(Math.PI - clamped)));
  }
  // Mid sits on the circle of points l1 from the root and l2 from the tip, on the pole's side of the root-tip line.
  const along = d > 1e-12 ? (l1 * l1 - l2 * l2 + d * d) / (2 * d) : 0;
  const height = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  let off = sub(pole, root);
  off = sub(off, mul(dir, dot(off, dir)));
  if (len(off) < 1e-9) off = cross(dir, Math.abs(dir[1]) < .9 ? [0, 1, 0] : [1, 0, 0]);
  off = unit(off);
  const tip = add(root, mul(dir, d));
  return { root, mid: add(add(root, mul(dir, along)), mul(off, height)), tip, reached: d >= len(toTarget) - 1e-6 && d <= len(toTarget) + 1e-6 };
}

// FK positions: each bone's world rotation turns its rest direction.
export function fkPositions(root, restDirs, lengths, rotations) {
  const mid = add(root, mul(rotateByQuaternion(rotations[0], restDirs[0]), lengths[0]));
  return { root, mid, tip: add(mid, mul(rotateByQuaternion(rotations[1], restDirs[1]), lengths[1])) };
}

// The FK rotations that reproduce `chain` exactly.
export function fkFromPositions(chain, restDirs) {
  return [quaternionBetween(restDirs[0], sub(chain.mid, chain.root)), quaternionBetween(restDirs[1], sub(chain.tip, chain.mid))];
}

// A limb control keeps both representations. `restDirs` are the bone directions in the rest pose.
export function createLimbControl(chain, { limits = null } = {}) {
  for (const k of ['root', 'mid', 'tip']) finite(chain[k], k);
  const lengths = chainLengths(chain), restDirs = [unit(sub(chain.mid, chain.root)), unit(sub(chain.tip, chain.mid))];
  return { root: chain.root, lengths, restDirs, limits, mode: 'fk', influence: 1, fk: fkFromPositions(chain, restDirs), target: chain.tip, pole: chain.mid };
}

export function currentPose(control) {
  if (control.mode === 'fk') return fkPositions(control.root, control.restDirs, control.lengths, control.fk);
  const ik = solveTwoBone(control.root, control.lengths, control.target, control.pole, control.limits);
  const fk = fkPositions(control.root, control.restDirs, control.lengths, control.fk);
  const t = control.influence ?? 1;
  return t >= 1 ? ik : { root: ik.root, mid: lerp(fk.mid, ik.mid, t), tip: lerp(fk.tip, ik.tip, t) };
}

// Pose-preserving switch: capture the visible pose, then store it in the representation of the new mode.
export function switchMode(control, mode) {
  if (mode !== 'fk' && mode !== 'ik') throw new RangeError('Mode must be fk or ik.');
  if (mode === control.mode) return control;
  const pose = currentPose(control);
  if (mode === 'ik') { control.target = pose.tip; control.pole = pose.mid; control.influence = 1; }
  else control.fk = fkFromPositions(pose, control.restDirs);
  control.mode = mode;
  return control;
}

export function setTarget(control, target, pole) {
  if (control.mode !== 'ik') throw new Error('Switch to IK before moving the target.');
  control.target = finite(target, 'Target');
  if (pole) control.pole = finite(pole, 'Pole');
  return control;
}

// FABRIK for longer chains (spine, tail). Keeps lengths and the root fixed; leaves the chain straight at an unreachable target.
export function solveChain(points, target, { iterations = 24, tolerance = 1e-4 } = {}) {
  if (!Array.isArray(points) || points.length < 2) throw new RangeError('A chain needs at least two points.');
  points.forEach((p, i) => finite(p, `Point ${i}`)); finite(target, 'Target');
  const lengths = points.slice(1).map((p, i) => len(sub(p, points[i]))), total = lengths.reduce((a, b) => a + b, 0);
  if(lengths.some(d=>d<=1e-12)) throw new RangeError('Chain bones need nonzero lengths.');
  if(points.length===3){
    const {root,mid,tip}=solveTwoBone(points[0],lengths,target,points[1]);
    return [root,mid,tip];
  }
  const out = points.map((p) => [...p]), root = out[0];
  if (len(sub(target, root)) >= total) {
    const dir = unit(sub(target, root));
    for (let i = 1; i < out.length; i++) out[i] = add(out[i - 1], mul(dir, lengths[i - 1]));
    return out;
  }
  for (let it = 0; it < iterations && len(sub(out.at(-1), target)) > tolerance; it++) {
    out[out.length - 1] = [...target];
    for (let i = out.length - 2; i >= 0; i--) out[i] = add(out[i + 1], mul(unit(sub(out[i], out[i + 1])), lengths[i]));
    out[0] = [...root];
    for (let i = 1; i < out.length; i++) out[i] = add(out[i - 1], mul(unit(sub(out[i], out[i - 1])), lengths[i - 1]));
  }
  return out;
}

// Joint limits for a ball joint: the bone may not leave a cone of `maxAngle` radians around `axis`.
export function limitCone(direction, axis, maxAngle) {
  const d = unit(direction), a = unit(axis), angle = Math.acos(Math.max(-1, Math.min(1, dot(d, a))));
  if (angle <= maxAngle) return d;
  const side = sub(d, mul(a, dot(d, a)));
  const perpendicular = len(side) < 1e-9 ? cross(a, Math.abs(a[1]) < .9 ? [0, 1, 0] : [1, 0, 0]) : side;
  return add(mul(a, Math.cos(maxAngle)), mul(unit(perpendicular), Math.sin(maxAngle)));
}
