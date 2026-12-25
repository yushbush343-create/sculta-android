// Gap 7 (G7.07) rigid-body constraints: 7 kinds, motors, limits, breakage,
// sequential-impulse solver and pure scene editor ops.
// Pure JS, deterministic (no Math.random, no clocks). Conventions follow
// physics-contract.mjs: right-handed, +Y up, quaternions xyzw, SI units.
import {
  CONSTRAINT_KINDS, assertPhysicsScene, makePhysicsIssue, okResult, failResult, createSeededRng
} from './physics-contract.mjs';

export const CONSTRAINT_SOLVER = Object.freeze({
  defaultIterations: 30,
  baumgarte: 0.2,
  maxBiasSpeed: 6,
  maxIterations: 256
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isVec = (v, n = 3) => Array.isArray(v) && v.length === n && v.every(isNum);

// ---------- small vector / quaternion math (arrays) ----------
export const M = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm(a, fb = [1, 0, 0]) {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [...fb];
  },
  clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v),
  qmul: (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ],
  qconj: (q) => [-q[0], -q[1], -q[2], q[3]],
  qnorm(q) {
    const l = Math.hypot(q[0], q[1], q[2], q[3]);
    return l > 1e-12 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
  },
  qrot(q, v) {
    const u = [q[0], q[1], q[2]];
    const t = M.scale(M.cross(u, v), 2);
    return M.add(M.add(v, M.scale(t, q[3])), M.cross(u, t));
  },
  qaxis(axis, angle) {
    const a = M.norm(axis);
    const s = Math.sin(angle / 2);
    return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)];
  },
  perp(a) {
    const n = M.norm(a);
    const h = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const t1 = M.norm(M.cross(n, h));
    return [t1, M.cross(n, t1)];
  },
  integrateQ(q, w, dt) {
    const dq = M.qmul([w[0], w[1], w[2], 0], q);
    return M.qnorm([q[0] + 0.5 * dt * dq[0], q[1] + 0.5 * dt * dq[1], q[2] + 0.5 * dt * dq[2], q[3] + 0.5 * dt * dq[3]]);
  },
  wrap(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }
};

// ---------- bodies ----------
export function normalizeBody(b) {
  if (!isObj(b)) throw new TypeError('Body must be an object.');
  if (typeof b.id !== 'string' || !b.id) throw new TypeError('Body id must be a non-empty string.');
  const mode = b.mode ?? 'dynamic';
  if (!['static', 'kinematic', 'dynamic'].includes(mode)) throw new RangeError(`Body ${b.id}: invalid mode.`);
  const position = b.position ?? [0, 0, 0];
  const rotation = b.rotation ?? [0, 0, 0, 1];
  const lv = b.linearVelocity ?? [0, 0, 0];
  const av = b.angularVelocity ?? [0, 0, 0];
  const mass = b.mass ?? 1;
  if (!isVec(position) || !isVec(rotation, 4) || !isVec(lv) || !isVec(av)) throw new RangeError(`Body ${b.id}: vectors must be finite.`);
  if (!isNum(mass) || (mode === 'dynamic' && mass <= 0)) throw new RangeError(`Body ${b.id}: mass must be finite and > 0.`);
  const inertia = b.inertia ?? [mass / 6, mass / 6, mass / 6];
  if (!isVec(inertia) || inertia.some((x) => x <= 0)) throw new RangeError(`Body ${b.id}: inertia must be 3 positive numbers.`);
  return {
    id: b.id, mode, mass, inertia: [...inertia],
    position: [...position], rotation: M.qnorm(rotation),
    linearVelocity: [...lv], angularVelocity: [...av],
    linearDamping: isNum(b.linearDamping) ? b.linearDamping : 0.01,
    angularDamping: isNum(b.angularDamping) ? b.angularDamping : 0.02
  };
}

const invMass = (b) => (b.mode === 'dynamic' ? 1 / b.mass : 0);
function invInertiaApply(b, v) {
  if (b.mode !== 'dynamic') return [0, 0, 0];
  const l = M.qrot(M.qconj(b.rotation), v);
  return M.qrot(b.rotation, [l[0] / b.inertia[0], l[1] / b.inertia[1], l[2] / b.inertia[2]]);
}
const WORLD_BODY = Object.freeze({ id: '__world', mode: 'static', mass: 1, inertia: [1, 1, 1], position: [0, 0, 0], rotation: [0, 0, 0, 1], linearVelocity: [0, 0, 0], angularVelocity: [0, 0, 0] });

// ---------- constraint spec ----------
const FORCE_KEYS = ['breakForce', 'breakTorque'];

function fail(issues, code, msg, field, id) {
  issues.push(makePhysicsIssue(code, 'error', msg, { field, id }));
}

// Scenes saved before the solver used joints hold limits as [min, max].
const limitRange = (l) => (Array.isArray(l) && l.length === 2 ? { min: l[0], max: l[1] } : l);

export function validateConstraintSpec(spec, bodyIds = null) {
  const issues = [];
  if (!isObj(spec)) return failResult([makePhysicsIssue('CON_NOT_OBJECT', 'error', 'Constraint must be an object.')]);
  const id = typeof spec.id === 'string' ? spec.id : undefined;
  if (!id || id.length > 128) fail(issues, 'CON_ID_INVALID', 'Constraint id must be a non-empty string <= 128 chars.', 'id', id);
  if (!CONSTRAINT_KINDS.includes(spec.kind)) fail(issues, 'CON_KIND_INVALID', `Unknown constraint kind "${String(spec.kind)}".`, 'kind', id);
  const a = spec.bodyA ?? null;
  const b = spec.bodyB ?? null;
  if (a !== null && typeof a !== 'string') fail(issues, 'CON_BODY_INVALID', 'bodyA must be a string or null.', 'bodyA', id);
  if (b !== null && typeof b !== 'string') fail(issues, 'CON_BODY_INVALID', 'bodyB must be a string or null.', 'bodyB', id);
  if (a === null && b === null) fail(issues, 'CON_BODY_INVALID', 'At least one body is required.', 'bodyA', id);
  if (a !== null && a === b) fail(issues, 'CON_BODY_SAME', 'bodyA and bodyB must differ.', 'bodyB', id);
  if (bodyIds) {
    for (const [k, v] of [['bodyA', a], ['bodyB', b]]) {
      if (typeof v === 'string' && !bodyIds.has(v)) fail(issues, 'CON_BODY_MISSING', `${k} "${v}" does not exist.`, k, id);
    }
  }
  for (const k of ['anchorA', 'anchorB', 'axisA', 'axisB']) {
    if (spec[k] !== undefined && !isVec(spec[k])) fail(issues, 'CON_VEC_INVALID', `${k} must be 3 finite numbers.`, k, id);
  }
  for (const k of ['axisA', 'axisB']) {
    if (isVec(spec[k]) && M.len(spec[k]) < 1e-9) fail(issues, 'CON_AXIS_ZERO', `${k} must be non-zero.`, k, id);
  }
  if (spec.refRotation !== undefined && (!isVec(spec.refRotation, 4) || Math.hypot(...spec.refRotation) < 1e-9)) {
    fail(issues, 'CON_QUAT_INVALID', 'refRotation must be a finite non-zero quaternion.', 'refRotation', id);
  }
  for (const k of FORCE_KEYS) {
    const v = spec[k];
    if (v !== undefined && v !== null && (!isNum(v) || v <= 0)) fail(issues, 'CON_BREAK_INVALID', `${k} must be a finite number > 0 or null (unbreakable).`, k, id);
  }
  const nonNeg = ['stiffness', 'damping', 'restLength', 'length', 'minLength', 'maxLength'];
  for (const k of nonNeg) {
    if (spec[k] !== undefined && spec[k] !== null && (!isNum(spec[k]) || spec[k] < 0)) fail(issues, 'CON_PARAM_INVALID', `${k} must be a finite number >= 0.`, k, id);
  }
  if (isNum(spec.minLength) && isNum(spec.maxLength) && spec.minLength > spec.maxLength) fail(issues, 'CON_LIMIT_ORDER', 'minLength must be <= maxLength.', 'minLength', id);
  if (spec.limits !== undefined && spec.limits !== null) {
    const l = limitRange(spec.limits);
    if (!isObj(l) || !isNum(l.min) || !isNum(l.max) || l.min > l.max) fail(issues, 'CON_LIMIT_INVALID', 'limits needs finite min <= max.', 'limits', id);
    else if (spec.kind === 'hinge' && (l.min < -Math.PI || l.max > Math.PI)) fail(issues, 'CON_LIMIT_RANGE', 'Hinge limits must be within [-PI, PI].', 'limits', id);
  }
  if (spec.twist !== undefined && spec.twist !== null) {
    const t = spec.twist;
    if (!isObj(t) || !isNum(t.min) || !isNum(t.max) || t.min > t.max || t.min < -Math.PI || t.max > Math.PI) fail(issues, 'CON_LIMIT_INVALID', 'twist needs finite -PI <= min <= max <= PI.', 'twist', id);
  }
  if (spec.coneAngle !== undefined && (!isNum(spec.coneAngle) || spec.coneAngle < 0 || spec.coneAngle > Math.PI)) fail(issues, 'CON_LIMIT_INVALID', 'coneAngle must be in [0, PI].', 'coneAngle', id);
  if (spec.motor !== undefined && spec.motor !== null) {
    const m = spec.motor;
    if (!isObj(m) || !['velocity', 'position'].includes(m.mode) || !isNum(m.target)) fail(issues, 'CON_MOTOR_INVALID', 'motor needs mode velocity|position and finite target.', 'motor', id);
    else {
      const mx = m.maxForce ?? m.maxTorque;
      if (!isNum(mx) || mx < 0) fail(issues, 'CON_MOTOR_INVALID', 'motor.maxForce (or maxTorque) must be finite >= 0.', 'motor', id);
      for (const k of ['gain', 'maxSpeed']) if (m[k] !== undefined && (!isNum(m[k]) || m[k] <= 0)) fail(issues, 'CON_MOTOR_INVALID', `motor.${k} must be finite > 0.`, 'motor', id);
      if (spec.kind !== 'hinge' && spec.kind !== 'slider') fail(issues, 'CON_MOTOR_KIND', 'Motors are supported on hinge and slider only.', 'motor', id);
    }
  }
  return issues.some((i) => i.severity === 'error') ? failResult(issues, null) : okResult(null, issues);
}

export function normalizeConstraint(spec, bodyIds = null) {
  const v = validateConstraintSpec(spec, bodyIds);
  if (!v.ok) return v;
  const m = spec.motor ? {
    mode: spec.motor.mode, target: spec.motor.target,
    maxForce: spec.motor.maxForce ?? spec.motor.maxTorque,
    gain: spec.motor.gain ?? 10, maxSpeed: spec.motor.maxSpeed ?? 10
  } : null;
  const c = {
    id: spec.id, kind: spec.kind, bodyA: spec.bodyA ?? null, bodyB: spec.bodyB ?? null,
    anchorA: [...(spec.anchorA ?? [0, 0, 0])], anchorB: [...(spec.anchorB ?? [0, 0, 0])],
    axisA: M.norm(spec.axisA ?? [1, 0, 0]), axisB: M.norm(spec.axisB ?? spec.axisA ?? [1, 0, 0]),
    refRotation: M.qnorm(spec.refRotation ?? [0, 0, 0, 1]),
    limits: spec.limits ? { min: limitRange(spec.limits).min, max: limitRange(spec.limits).max } : null,
    twist: spec.twist ? { min: spec.twist.min, max: spec.twist.max } : null,
    coneAngle: spec.coneAngle ?? Math.PI,
    length: spec.length ?? null, minLength: spec.minLength ?? null, maxLength: spec.maxLength ?? null,
    stiffness: spec.stiffness ?? 0, damping: spec.damping ?? 0, restLength: spec.restLength ?? 0,
    motor: m, breakForce: spec.breakForce ?? null, breakTorque: spec.breakTorque ?? null,
    enabled: spec.enabled !== false, collideConnected: spec.collideConnected === true, broken: spec.broken === true
  };
  return okResult(c, v.issues);
}

export function createConstraint(spec, bodyIds = null) {
  const r = normalizeConstraint(spec, bodyIds);
  if (!r.ok) throw new RangeError(r.issues.find((i) => i.severity === 'error').message);
  return r.value;
}

/**
 * Build a constraint from world-space description. `worldAnchor` / `worldAxis`
 * are converted to body-local frames so the constraint is satisfied at creation.
 */
export function attachConstraint(bodies, spec) {
  const map = bodies instanceof Map ? bodies : new Map(bodies.map((b) => [b.id, b]));
  const A = spec.bodyA ? map.get(spec.bodyA) : WORLD_BODY;
  const B = spec.bodyB ? map.get(spec.bodyB) : WORLD_BODY;
  if (!A || !B) throw new RangeError('attachConstraint: unknown body.');
  const out = { ...spec };
  if (spec.worldAnchor) {
    if (!isVec(spec.worldAnchor)) throw new RangeError('worldAnchor must be finite.');
    out.anchorA = M.qrot(M.qconj(A.rotation), M.sub(spec.worldAnchor, A.position));
    out.anchorB = M.qrot(M.qconj(B.rotation), M.sub(spec.worldAnchor, B.position));
  }
  if (spec.worldAxis) {
    if (!isVec(spec.worldAxis) || M.len(spec.worldAxis) < 1e-9) throw new RangeError('worldAxis must be finite and non-zero.');
    out.axisA = M.qrot(M.qconj(A.rotation), M.norm(spec.worldAxis));
    out.axisB = M.qrot(M.qconj(B.rotation), M.norm(spec.worldAxis));
  }
  out.refRotation = M.qmul(M.qconj(A.rotation), B.rotation);
  delete out.worldAnchor; delete out.worldAxis;
  if (['distance', 'spring'].includes(spec.kind) && spec.worldAnchor === undefined) {
    // distance/spring use anchors as given.
  }
  const pA = M.add(A.position, M.qrot(A.rotation, out.anchorA ?? [0, 0, 0]));
  const pB = M.add(B.position, M.qrot(B.rotation, out.anchorB ?? [0, 0, 0]));
  const d = M.len(M.sub(pB, pA));
  if (spec.kind === 'distance' && out.length === undefined && out.minLength === undefined && out.maxLength === undefined) out.length = d;
  if (spec.kind === 'spring' && out.restLength === undefined) out.restLength = d;
  return createConstraint(out);
}

// ---------- world ----------
export function createConstraintWorld(opts = {}) {
  const bodies = (opts.bodies ?? []).map(normalizeBody);
  const ids = new Set();
  for (const b of bodies) {
    if (ids.has(b.id)) throw new RangeError(`Duplicate body id ${b.id}.`);
    ids.add(b.id);
  }
  const gravity = opts.gravity ?? [0, -9.81, 0];
  if (!isVec(gravity)) throw new RangeError('gravity must be finite.');
  const iterations = opts.iterations ?? CONSTRAINT_SOLVER.defaultIterations;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > CONSTRAINT_SOLVER.maxIterations) throw new RangeError('iterations out of range.');
  const constraints = (opts.constraints ?? []).map((c) => createConstraint(c, ids));
  const cids = new Set();
  for (const c of constraints) {
    if (cids.has(c.id)) throw new RangeError(`Duplicate constraint id ${c.id}.`);
    cids.add(c.id);
  }
  return {
    bodies, constraints, gravity: [...gravity], iterations,
    seed: (Number(opts.seed ?? 1337) >>> 0), time: 0, stepCount: 0, brokenLog: []
  };
}

export const snapshotWorld = (w) => structuredClone(w);
export const restoreWorld = (s) => structuredClone(s);

export function worldDigest(w) {
  // FNV-1a over fixed-precision state; used for determinism tests.
  let h = 0x811c9dc5;
  const feed = (x) => {
    const s = Number(x).toFixed(9);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  };
  for (const b of w.bodies) { b.position.forEach(feed); b.rotation.forEach(feed); b.linearVelocity.forEach(feed); }
  for (const c of w.constraints) feed(c.broken ? 1 : 0);
  return (h >>> 0).toString(16).padStart(8, '0');
}

function bodyMap(world) {
  return new Map(world.bodies.map((b) => [b.id, b]));
}

// ---------- row construction ----------
function jointFrame(A, B, c) {
  const rA = M.qrot(A.rotation, c.anchorA);
  const rB = M.qrot(B.rotation, c.anchorB);
  const pA = M.add(A.position, rA);
  const pB = M.add(B.position, rB);
  return { rA, rB, pA, pB, d: M.sub(pB, pA) };
}

function relAngularError(A, B, c) {
  const target = M.qmul(A.rotation, c.refRotation);
  let qe = M.qmul(B.rotation, M.qconj(target));
  if (qe[3] < 0) qe = [-qe[0], -qe[1], -qe[2], -qe[3]];
  return [2 * qe[0], 2 * qe[1], 2 * qe[2]];
}

function hingeAngle(A, B, c) {
  const ax = M.qrot(A.rotation, c.axisA);
  const [refA] = M.perp(c.axisA);
  const refBLocal = M.qrot(M.qconj(c.refRotation), refA);
  const ra = M.qrot(A.rotation, refA);
  const rb = M.qrot(B.rotation, refBLocal);
  return Math.atan2(M.dot(M.cross(ra, rb), ax), M.dot(ra, rb));
}

function twistAngle(A, B, c) {
  const ql = M.qmul(M.qconj(c.refRotation), M.qmul(M.qconj(A.rotation), B.rotation));
  const q = ql[3] < 0 ? [-ql[0], -ql[1], -ql[2], -ql[3]] : ql;
  return M.wrap(2 * Math.atan2(M.dot([q[0], q[1], q[2]], c.axisB), q[3]));
}

const ZERO = [0, 0, 0];
const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function mkRow(ci, n, rA, rB, a, rhs, lo, hi, extra = null) {
  return { ci, n, rA, rB, a, rhs, lo, hi, gamma: 0, lambda: 0, ...(extra ?? {}) };
}
const neg = (r) => ({ n: M.scale(r.n, -1), rA: r.rA, rB: r.rB, a: M.scale(r.a, -1) });

/** Build rows for a constraint. `err` accumulates residuals when provided. */
function buildRows(rows, ci, c, A, B, dt, err) {
  const beta = CONSTRAINT_SOLVER.baumgarte;
  const maxB = CONSTRAINT_SOLVER.maxBiasSpeed;
  const bias = (C) => M.clamp(-beta * C / dt, -maxB, maxB);
  const { rA, rB, d } = jointFrame(A, B, c);
  const pointRows = () => {
    for (const e of AXES) rows.push(mkRow(ci, e, rA, rB, ZERO, bias(M.dot(d, e)), -Infinity, Infinity));
    err.lin = Math.max(err.lin, M.len(d));
  };
  const angLock = () => {
    const e = relAngularError(A, B, c);
    for (let i = 0; i < 3; i++) rows.push(mkRow(ci, ZERO, ZERO, ZERO, AXES[i], bias(e[i]), -Infinity, Infinity, { torque: true }));
    err.ang = Math.max(err.ang, M.len(e));
  };
  // one-sided limit on scalar x with jacobian j (x increases along j): min <= x <= max.
  const limit = (j, x, min, max) => {
    if (isNum(max)) {
      const viol = x - max;
      const rhs = viol > 0 ? Math.min(maxB, beta * viol / dt) : viol / dt;
      const u = neg(j);
      rows.push(mkRow(ci, u.n, u.rA, u.rB, u.a, rhs, 0, Infinity, { limit: true, torque: j.torque }));
      if (viol > 0) err.limit = Math.max(err.limit, viol);
    }
    if (isNum(min)) {
      const viol = min - x;
      const rhs = viol > 0 ? Math.min(maxB, beta * viol / dt) : viol / dt;
      rows.push(mkRow(ci, j.n, j.rA, j.rB, j.a, rhs, 0, Infinity, { limit: true, torque: j.torque }));
      if (viol > 0) err.limit = Math.max(err.limit, viol);
    }
  };
  const motorRow = (j, x, isAngle) => {
    const m = c.motor;
    if (!m) return;
    let target = m.target;
    if (m.mode === 'position') {
      const e = isAngle ? M.wrap(m.target - x) : m.target - x;
      target = M.clamp(m.gain * e, -m.maxSpeed, m.maxSpeed);
    }
    const cap = m.maxForce * dt;
    rows.push(mkRow(ci, j.n, j.rA, j.rB, j.a, target, -cap, cap, { motor: true, torque: j.torque }));
  };

  switch (c.kind) {
    case 'ball':
      pointRows();
      break;
    case 'fixed':
      pointRows();
      angLock();
      break;
    case 'hinge': {
      pointRows();
      const axA = M.qrot(A.rotation, c.axisA);
      const axB = M.qrot(B.rotation, c.axisB);
      const e = M.cross(axA, axB);
      const [t1, t2] = M.perp(axA);
      for (const t of [t1, t2]) rows.push(mkRow(ci, ZERO, ZERO, ZERO, t, bias(M.dot(e, t)), -Infinity, Infinity, { torque: true }));
      err.ang = Math.max(err.ang, M.len(e));
      const j = { n: ZERO, rA: ZERO, rB: ZERO, a: axA, torque: true };
      const ang = hingeAngle(A, B, c);
      motorRow(j, ang, true);
      if (c.limits) limit(j, ang, c.limits.min, c.limits.max);
      break;
    }
    case 'slider': {
      const ax = M.norm(M.qrot(A.rotation, c.axisA));
      const [t1, t2] = M.perp(ax);
      let lat = 0;
      for (const t of [t1, t2]) {
        const C = M.dot(d, t);
        lat = Math.max(lat, Math.abs(C));
        rows.push(mkRow(ci, t, rA, rB, ZERO, bias(C), -Infinity, Infinity));
      }
      err.lin = Math.max(err.lin, lat);
      angLock();
      const x = M.dot(d, ax);
      const j = { n: ax, rA, rB, a: ZERO };
      motorRow(j, x, false);
      if (c.limits) limit(j, x, c.limits.min, c.limits.max);
      break;
    }
    case 'coneTwist': {
      pointRows();
      const axA = M.qrot(A.rotation, c.axisA);
      const axB = M.qrot(B.rotation, c.axisB);
      const swing = Math.acos(M.clamp(M.dot(axA, axB), -1, 1));
      if (c.coneAngle < Math.PI) {
        let n = M.cross(axA, axB);
        if (M.len(n) < 1e-9) n = M.perp(axA)[0];
        n = M.norm(n);
        // swing increases when B rotates about +n (axA x axB).
        limit({ n: ZERO, rA: ZERO, rB: ZERO, a: n, torque: true }, swing, null, c.coneAngle);
      }
      if (c.twist) limit({ n: ZERO, rA: ZERO, rB: ZERO, a: axB, torque: true }, twistAngle(A, B, c), c.twist.min, c.twist.max);
      break;
    }
    case 'distance': {
      const x = M.len(d);
      const n = x > 1e-9 ? M.scale(d, 1 / x) : [0, 1, 0];
      const j = { n, rA, rB, a: ZERO };
      const mn = c.minLength ?? c.length;
      const mx = c.maxLength ?? c.length;
      if (mn !== null && mx !== null && mn === mx) {
        rows.push(mkRow(ci, n, rA, rB, ZERO, bias(x - mn), -Infinity, Infinity));
        err.lin = Math.max(err.lin, Math.abs(x - mn));
      } else limit(j, x, mn, mx);
      break;
    }
    case 'spring': {
      const x = M.len(d);
      const n = x > 1e-9 ? M.scale(d, 1 / x) : [0, 1, 0];
      const k = c.stiffness;
      const cd = c.damping;
      if (k > 0 || cd > 0) {
        const gamma = 1 / (dt * (cd + dt * k));
        rows.push(mkRow(ci, n, rA, rB, ZERO, -(x - c.restLength) * dt * k * gamma, -Infinity, Infinity, { gamma, spring: true }));
      }
      break;
    }
    default:
      break;
  }
}

function prepRow(r, A, B) {
  r.aA = M.add(M.cross(r.rA, r.n), r.a);
  r.aB = M.add(M.cross(r.rB, r.n), r.a);
  r.IaA = invInertiaApply(A, r.aA);
  r.IaB = invInertiaApply(B, r.aB);
  r.K = (invMass(A) + invMass(B)) * M.dot(r.n, r.n) + M.dot(r.aA, r.IaA) + M.dot(r.aB, r.IaB);
}

function solveRow(r, A, B) {
  const cdot = M.dot(r.n, M.sub(B.linearVelocity, A.linearVelocity)) + M.dot(r.aB, B.angularVelocity) - M.dot(r.aA, A.angularVelocity);
  const denom = r.K + r.gamma;
  if (denom < 1e-12) return;
  const raw = (r.rhs - cdot - r.gamma * r.lambda) / denom;
  const next = M.clamp(r.lambda + raw, r.lo, r.hi);
  const dl = next - r.lambda;
  r.lambda = next;
  if (dl === 0) return;
  const ia = invMass(A);
  const ib = invMass(B);
  if (A.mode === 'dynamic') {
    A.linearVelocity = M.sub(A.linearVelocity, M.scale(r.n, ia * dl));
    A.angularVelocity = M.sub(A.angularVelocity, M.scale(r.IaA, dl));
  }
  if (B.mode === 'dynamic') {
    B.linearVelocity = M.add(B.linearVelocity, M.scale(r.n, ib * dl));
    B.angularVelocity = M.add(B.angularVelocity, M.scale(r.IaB, dl));
  }
}

function resolveBodies(world) {
  const map = bodyMap(world);
  return (c) => [c.bodyA ? map.get(c.bodyA) : WORLD_COPY(), c.bodyB ? map.get(c.bodyB) : WORLD_COPY()];
}
const WORLD_COPY = () => structuredClone(WORLD_BODY);

/** Measure current constraint residuals without stepping. */
export function measureConstraints(world) {
  const res = resolveBodies(world);
  const out = [];
  for (const c of world.constraints) {
    const [A, B] = res(c);
    const err = { lin: 0, ang: 0, limit: 0 };
    buildRows([], 0, c, A, B, 1, err);
    out.push({ id: c.id, linear: err.lin, angular: err.ang, limit: err.limit, broken: c.broken });
  }
  return out;
}

/** Joint state for scripting/inspection: hinge angle, slider position, length. */
export function constraintState(world, id) {
  const c = world.constraints.find((k) => k.id === id);
  if (!c) throw new RangeError(`Unknown constraint ${id}.`);
  const [A, B] = resolveBodies(world)(c);
  const { d } = jointFrame(A, B, c);
  if (c.kind === 'hinge') return { angle: hingeAngle(A, B, c) };
  if (c.kind === 'slider') return { position: M.dot(d, M.qrot(A.rotation, c.axisA)) };
  if (c.kind === 'coneTwist') {
    return { swing: Math.acos(M.clamp(M.dot(M.qrot(A.rotation, c.axisA), M.qrot(B.rotation, c.axisB)), -1, 1)), twist: twistAngle(A, B, c) };
  }
  return { length: M.len(d) };
}

/** Solver rows for every working joint. Call solve() per iteration, then finish() to read loads and break joints. */
export function prepareJoints(constraints, bodyOf, dt) {
  const rows = [];
  const live = [];
  const cur = { lin: 0, ang: 0, limit: 0 };
  const ends = (c) => [c.bodyA ? bodyOf(c.bodyA) : WORLD_BODY, c.bodyB ? bodyOf(c.bodyB) : WORLD_BODY];
  constraints.forEach((c, i) => {
    if (!c.enabled || c.broken) return;
    const [A, B] = ends(c);
    live.push(i);
    buildRows(rows, i, c, A, B, dt, cur);
  });
  const pairs = rows.map((r) => ends(constraints[r.ci]));
  rows.forEach((r, i) => prepRow(r, pairs[i][0], pairs[i][1]));
  return {
    rowCount: rows.length,
    solve() {
      for (let i = 0; i < rows.length; i++) solveRow(rows[i], pairs[i][0], pairs[i][1]);
    },
    // reaction accounting and breakage
    finish({ step, time }) {
      const loads = new Map();
      for (const r of rows) {
        const l = loads.get(r.ci) ?? { f: [0, 0, 0], t: [0, 0, 0] };
        if (r.torque) l.t = M.add(l.t, M.scale(r.a, r.lambda));
        else l.f = M.add(l.f, M.scale(r.n, r.lambda));
        loads.set(r.ci, l);
      }
      const newlyBroken = [];
      const forces = [];
      for (const i of live) {
        const c = constraints[i];
        const l = loads.get(i) ?? { f: [0, 0, 0], t: [0, 0, 0] };
        const force = M.len(l.f) / dt;
        const torque = M.len(l.t) / dt;
        forces.push({ id: c.id, force, torque });
        if ((c.breakForce !== null && force > c.breakForce) || (c.breakTorque !== null && torque > c.breakTorque)) {
          c.broken = true;
          c.enabled = false;
          newlyBroken.push({ id: c.id, step, time, force, torque });
        }
      }
      return { forces, newlyBroken };
    }
  };
}

/** Step the world by dt. Mutates `world`; returns diagnostics. */
export function stepConstraintWorld(world, dt = 1 / 60) {
  if (!isNum(dt) || dt <= 0 || dt > 0.1) throw new RangeError('dt must be finite in (0, 0.1].');
  const map = bodyMap(world);
  for (const b of world.bodies) {
    if (b.mode !== 'dynamic') continue;
    b.linearVelocity = M.add(b.linearVelocity, M.scale(world.gravity, dt));
    b.linearVelocity = M.scale(b.linearVelocity, Math.max(0, 1 - b.linearDamping * dt));
    b.angularVelocity = M.scale(b.angularVelocity, Math.max(0, 1 - b.angularDamping * dt));
  }
  const joints = prepareJoints(world.constraints, (id) => map.get(id), dt);
  for (let it = 0; it < world.iterations; it++) joints.solve();
  const { forces, newlyBroken } = joints.finish({ step: world.stepCount, time: world.time });
  world.brokenLog.push(...newlyBroken);
  for (const b of world.bodies) {
    if (b.mode === 'static') continue;
    b.position = M.add(b.position, M.scale(b.linearVelocity, dt));
    b.rotation = M.integrateQ(b.rotation, b.angularVelocity, dt);
  }
  world.time += dt;
  world.stepCount += 1;
  const residual = measureConstraints(world).filter((m) => !m.broken);
  return {
    step: world.stepCount, rows: joints.rowCount, iterations: world.iterations,
    residual: {
      linear: residual.reduce((m, x) => Math.max(m, x.linear), 0),
      angular: residual.reduce((m, x) => Math.max(m, x.angular), 0),
      limit: residual.reduce((m, x) => Math.max(m, x.limit), 0)
    },
    forces, newlyBroken, broken: world.constraints.filter((c) => c.broken).map((c) => c.id)
  };
}

export function simulateConstraints(world, steps, dt = 1 / 60, onStep = null) {
  let last = null;
  for (let i = 0; i < steps; i++) {
    last = stepConstraintWorld(world, dt);
    if (onStep) onStep(world, last, i);
  }
  return last;
}

// ---------- scene bridge ----------
export function worldFromScene(scene, opts = {}) {
  const s = assertPhysicsScene(scene);
  return createConstraintWorld({
    bodies: s.bodies, constraints: s.constraints, gravity: s.gravity, seed: s.seed,
    iterations: opts.iterations
  });
}

export function applyWorldToScene(scene, world) {
  const s = structuredClone(assertPhysicsScene(scene));
  const map = bodyMap(world);
  for (const b of s.bodies) {
    const w = map.get(b.id);
    if (!w || (b.mode ?? 'dynamic') === 'static') continue;
    b.position = [...w.position];
    b.rotation = [...w.rotation];
    b.linearVelocity = [...w.linearVelocity];
    b.angularVelocity = [...w.angularVelocity];
  }
  const cmap = new Map(world.constraints.map((c) => [c.id, c]));
  for (const c of s.constraints) {
    const w = cmap.get(c.id);
    if (w) { c.broken = w.broken; c.enabled = w.enabled; }
  }
  return assertPhysicsScene(s);
}

// ---------- pure editor ops (scene in -> result envelope, scene never mutated) ----------
function sceneIds(s) {
  return new Set(s.bodies.map((b) => b.id).filter((x) => typeof x === 'string'));
}

function commit(scene, mutate) {
  let s;
  try { s = structuredClone(assertPhysicsScene(scene)); } catch (e) {
    return failResult([makePhysicsIssue('CON_SCENE_INVALID', 'error', e.message)]);
  }
  const res = mutate(s);
  if (!res.ok) return res;
  try { return okResult(assertPhysicsScene(s), res.issues); } catch (e) {
    return failResult([makePhysicsIssue('CON_SCENE_INVALID', 'error', e.message)]);
  }
}

function findIdx(s, id) {
  return s.constraints.findIndex((c) => c.id === id);
}

const missing = (id) => failResult([makePhysicsIssue('CON_NOT_FOUND', 'error', `Constraint "${id}" not found.`, { id })]);

export function addConstraint(scene, spec) {
  return commit(scene, (s) => {
    const n = normalizeConstraint(spec, sceneIds(s));
    if (!n.ok) return n;
    if (findIdx(s, n.value.id) >= 0) return failResult([makePhysicsIssue('CON_DUP_ID', 'error', `Constraint "${n.value.id}" exists.`, { id: n.value.id })]);
    s.constraints.push(n.value);
    return okResult(null, n.issues);
  });
}

export function updateConstraint(scene, id, patch) {
  return commit(scene, (s) => {
    const i = findIdx(s, id);
    if (i < 0) return missing(id);
    if (!isObj(patch)) return failResult([makePhysicsIssue('CON_NOT_OBJECT', 'error', 'patch must be an object.')]);
    if (patch.id !== undefined && patch.id !== id) return failResult([makePhysicsIssue('CON_ID_IMMUTABLE', 'error', 'Constraint id cannot change.', { id })]);
    const n = normalizeConstraint({ ...s.constraints[i], ...patch, id }, sceneIds(s));
    if (!n.ok) return n;
    s.constraints[i] = n.value;
    return okResult(null, n.issues);
  });
}

export function removeConstraint(scene, id) {
  return commit(scene, (s) => {
    const i = findIdx(s, id);
    if (i < 0) return missing(id);
    s.constraints.splice(i, 1);
    return okResult(null);
  });
}

export const setConstraintMotor = (scene, id, motor) => updateConstraint(scene, id, { motor });
export const setConstraintLimits = (scene, id, limits) => updateConstraint(scene, id, { limits });
export const setConstraintBreak = (scene, id, { breakForce = null, breakTorque = null } = {}) => updateConstraint(scene, id, { breakForce, breakTorque });
export const resetBrokenConstraint = (scene, id) => updateConstraint(scene, id, { broken: false, enabled: true });

/** Seeded demo chain generator for deterministic fixtures (hanging links). */
export function createChainScene(base, { links = 5, spacing = 0.5, seed = 1, jitter = 0, kind = 'ball', breakForce = null } = {}) {
  const rng = createSeededRng(seed);
  const bodies = [{ id: 'anchor', mode: 'static', position: [0, 5, 0] }];
  const constraints = [];
  for (let i = 0; i < links; i++) {
    const jx = jitter ? (rng() - 0.5) * jitter : 0;
    bodies.push({ id: `link${i}`, mode: 'dynamic', mass: 1, position: [(i + 1) * spacing + jx, 5, 0], rotation: [0, 0, 0, 1] });
  }
  const map = new Map(bodies.map((b) => [b.id, normalizeBody(b)]));
  for (let i = 0; i < links; i++) {
    const a = i === 0 ? 'anchor' : `link${i - 1}`;
    const pa = map.get(a).position;
    const pb = map.get(`link${i}`).position;
    constraints.push(attachConstraint(map, { id: `c${i}`, kind, bodyA: a, bodyB: `link${i}`, worldAnchor: M.scale(M.add(pa, pb), 0.5), worldAxis: [0, 0, 1], breakForce }));
  }
  const scene = structuredClone(assertPhysicsScene(base));
  scene.bodies = bodies;
  scene.constraints = constraints;
  return assertPhysicsScene(scene);
}
