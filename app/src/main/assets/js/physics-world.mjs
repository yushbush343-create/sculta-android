// Gap 7 (G7.04) multi-object rigid-body world: deterministic pure-JS impulse solver.
// This is the headless fallback/reference; Jolt (physics-core.mjs) remains the primary backend.
// Collision shapes: sphere and box (box contacts use the rotated-box world bounds, so boxes are best
// kept axis-aligned; sphere contacts are exact and spin through friction). Edit ops are pure.
import { createConstraint, prepareJoints } from './physics-constraints.mjs';
import { advanceFixedSteps, createSeededRng, okResult, failResult, makePhysicsIssue, PHYSICS_CONVENTIONS } from './physics-contract.mjs';
import { hasConcaveCollider, canCollide, rotateVec } from './physics-colliders.mjs';

export const WORLD_LIMITS = Object.freeze({ bodies: 512, velocityIterations: 16 });
export const SLEEP = Object.freeze({ linear: 0.05, angular: 0.05, time: 0.5 });
const MODES = ['static', 'kinematic', 'dynamic'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isVec = (v, n) => Array.isArray(v) && v.length === n && v.every(isNum) && v.every((x) => Math.abs(x) <= 1e6);
const bad = (code, message, extra) => makePhysicsIssue(code, 'error', message, extra);

// ---------- body description ----------

/** Validate and normalize a body description. Returns okResult(body) / failResult. */
export function normalizeBody(input) {
  const issues = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return failResult([bad('BODY_NOT_OBJECT', 'Body must be an object.')]);
  const id = input.id;
  if (typeof id !== 'string' || !id.trim() || id.length > 128) issues.push(bad('BODY_ID_INVALID', 'Body id must be a non-empty string <= 128 chars.'));
  const mode = input.mode ?? input.motion ?? 'dynamic';
  if (!MODES.includes(mode)) issues.push(bad('BODY_MODE_INVALID', `mode must be one of ${MODES.join(', ')}.`, { id }));
  const shape = input.shape ?? 'box';
  if (shape !== 'box' && shape !== 'sphere') issues.push(bad('BODY_SHAPE_INVALID', 'World bodies support "box" and "sphere" shapes.', { id }));
  const b = {
    id, mode, shape,
    halfExtents: input.halfExtents ?? [0.5, 0.5, 0.5],
    radius: input.radius ?? 0.5,
    mass: input.mass ?? 1,
    position: input.position ?? [0, 0, 0],
    rotation: input.rotation ?? [0, 0, 0, 1],
    linearVelocity: input.linearVelocity ?? [0, 0, 0],
    angularVelocity: input.angularVelocity ?? [0, 0, 0],
    gravityScale: input.gravityScale ?? 1,
    linearDamping: input.linearDamping ?? 0,
    angularDamping: input.angularDamping ?? 0.05,
    friction: input.friction ?? 0.5,
    restitution: input.restitution ?? 0,
    group: input.group ?? 1,
    mask: input.mask ?? 0xffff,
    allowSleep: input.allowSleep ?? true,
    sleeping: false,
    sleepTime: 0
  };
  if (shape === 'box' && (!isVec(b.halfExtents, 3) || b.halfExtents.some((x) => x <= 0))) issues.push(bad('BODY_SIZE_INVALID', 'halfExtents must be 3 finite positive numbers.', { id }));
  if (shape === 'sphere' && (!isNum(b.radius) || b.radius <= 0)) issues.push(bad('BODY_SIZE_INVALID', 'radius must be finite and > 0.', { id }));
  if (!isNum(b.mass) || b.mass <= 0 || b.mass > 1e6) issues.push(bad('BODY_MASS_INVALID', 'mass must be finite in (0, 1e6].', { id }));
  if (!isVec(b.position, 3)) issues.push(bad('BODY_POSITION_INVALID', 'position must be 3 finite numbers.', { id }));
  if (!isVec(b.rotation, 4) || Math.hypot(...b.rotation) < 1e-6) issues.push(bad('BODY_ROTATION_INVALID', 'rotation must be a finite non-zero xyzw quaternion.', { id }));
  if (!isVec(b.linearVelocity, 3) || !isVec(b.angularVelocity, 3)) issues.push(bad('BODY_VELOCITY_INVALID', 'velocities must be 3 finite numbers.', { id }));
  for (const [k, lo, hi] of [['friction', 0, 10], ['restitution', 0, 1], ['linearDamping', 0, 100], ['angularDamping', 0, 100], ['gravityScale', -100, 100]]) {
    if (!isNum(b[k]) || b[k] < lo || b[k] > hi) issues.push(bad('BODY_PARAM_INVALID', `${k} must be finite in [${lo}, ${hi}].`, { id, field: k }));
  }
  for (const k of ['group', 'mask']) if (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > 0xffffffff) issues.push(bad('BODY_FILTER_INVALID', `${k} must be an unsigned 32-bit integer.`, { id, field: k }));
  let inertia = input.inertia;
  if (inertia !== undefined) {
    if (!isVec(inertia, 3) || inertia.some((x) => x <= 0)) issues.push(bad('BODY_INERTIA_INVALID', 'inertia must be 3 finite positive principal moments.', { id }));
  }
  if (issues.length) return failResult(issues);
  const l = Math.hypot(...b.rotation);
  b.rotation = b.rotation.map((x) => x / l);
  b.position = [...b.position]; b.linearVelocity = [...b.linearVelocity]; b.angularVelocity = [...b.angularVelocity];
  b.halfExtents = [...b.halfExtents];
  b.inertia = inertia ? [...inertia] : inertiaTensor(b);
  if (mode !== 'dynamic') { b.linearVelocity = mode === 'kinematic' ? b.linearVelocity : [0, 0, 0]; if (mode === 'static') b.angularVelocity = [0, 0, 0]; }
  return okResult(b);
}

/** Principal moments of inertia (local frame) for a solid box or sphere. */
export function inertiaTensor(b) {
  const m = b.mass;
  if (b.shape === 'sphere') { const i = 0.4 * m * b.radius * b.radius; return [i, i, i]; }
  const [x, y, z] = b.halfExtents.map((h) => 2 * h);
  return [m * (y * y + z * z) / 12, m * (x * x + z * z) / 12, m * (x * x + y * y) / 12];
}

// ---------- geometry ----------

function bounds(b) {
  if (b.shape === 'sphere') return { min: b.position.map((p) => p - b.radius), max: b.position.map((p) => p + b.radius) };
  const [hx, hy, hz] = b.halfExtents;
  const axes = [[hx, 0, 0], [0, hy, 0], [0, 0, hz]].map((a) => rotateVec(b.rotation, a));
  const e = [0, 1, 2].map((i) => Math.abs(axes[0][i]) + Math.abs(axes[1][i]) + Math.abs(axes[2][i]));
  return { min: b.position.map((p, i) => p - e[i]), max: b.position.map((p, i) => p + e[i]) };
}
const centreOf = (a) => a.min.map((v, i) => (v + a.max[i]) / 2);

/** Returns {normal (from a to b), depth, point} or null. */
function narrow(a, b) {
  if (a.shape === 'sphere' && b.shape === 'sphere') {
    const d = b.position.map((v, i) => v - a.position[i]);
    const len = Math.hypot(...d), r = a.radius + b.radius;
    if (len >= r) return null;
    const n = len > 1e-9 ? d.map((v) => v / len) : [0, 1, 0];
    return { normal: n, depth: r - len, point: a.position.map((v, i) => v + n[i] * a.radius) };
  }
  if (a.shape === 'sphere' || b.shape === 'sphere') {
    const flip = b.shape === 'sphere';
    const s = flip ? b : a, o = flip ? a : b;
    const box = bounds(o);
    const closest = s.position.map((v, i) => Math.max(box.min[i], Math.min(v, box.max[i])));
    const d = s.position.map((v, i) => v - closest[i]);
    const len = Math.hypot(...d);
    let n, depth;
    if (len > 1e-9) {
      if (len >= s.radius) return null;
      n = d.map((v) => v / len); depth = s.radius - len; // n points box -> sphere
    } else { // centre inside the box: push out the nearest face
      let best = Infinity, axis = 1, sign = 1;
      for (let i = 0; i < 3; i++) {
        const lo = s.position[i] - box.min[i], hi = box.max[i] - s.position[i];
        if (lo < best) { best = lo; axis = i; sign = -1; }
        if (hi < best) { best = hi; axis = i; sign = 1; }
      }
      n = [0, 0, 0]; n[axis] = sign; depth = best + s.radius;
    }
    return { depth, point: closest, _n: n, _sphereIsA: !flip };
  }
  const A = bounds(a), B = bounds(b);
  let best = Infinity, axis = 0;
  for (let i = 0; i < 3; i++) {
    const o = Math.min(A.max[i], B.max[i]) - Math.max(A.min[i], B.min[i]);
    if (o <= 0) return null;
    if (o < best) { best = o; axis = i; }
  }
  const n = [0, 0, 0];
  n[axis] = centreOf(B)[axis] >= centreOf(A)[axis] ? 1 : -1;
  const pt = [0, 1, 2].map((i) => (Math.max(A.min[i], B.min[i]) + Math.min(A.max[i], B.max[i])) / 2);
  return { normal: n, depth: best, point: pt };
}

// sphere/box narrowphase helper returning a->b normals
function collide(a, b) {
  const r = narrow(a, b);
  if (!r) return null;
  if (r._n) {
    // _n points box -> sphere. a->b: if a is the sphere, a->b is sphere->box = -_n; else a is box, a->b = _n.
    return { normal: r._sphereIsA ? r._n.map((v) => -v) : [...r._n], depth: r.depth, point: r.point };
  }
  return r;
}

// ---------- world ----------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function invMass(b) { return b.mode === 'dynamic' ? 1 / b.mass : 0; }
function invInertiaWorld(b, v) {
  if (b.mode !== 'dynamic') return [0, 0, 0];
  // Rotate v into local frame, scale by inverse principal moments, rotate back.
  const conj = [-b.rotation[0], -b.rotation[1], -b.rotation[2], b.rotation[3]];
  const l = rotateVec(conj, v);
  return rotateVec(b.rotation, [l[0] / b.inertia[0], l[1] / b.inertia[1], l[2] / b.inertia[2]]);
}

function integrateQuat(q, w, dt) {
  const [x, y, z, ww] = q;
  const dq = [0.5 * (w[0] * ww + w[1] * z - w[2] * y), 0.5 * (w[1] * ww + w[2] * x - w[0] * z), 0.5 * (w[2] * ww + w[0] * y - w[1] * x), 0.5 * (-w[0] * x - w[1] * y - w[2] * z)];
  const r = [x + dq[0] * dt, y + dq[1] * dt, z + dq[2] * dt, ww + dq[3] * dt];
  const l = Math.hypot(...r);
  return r.map((v) => v / l);
}

export function createRigidWorld(config = {}) {
  const seed = config.seed === undefined ? 1337 : Number(config.seed) >>> 0;
  const fixedDt = config.fixedDt ?? PHYSICS_CONVENTIONS.defaultFixedDt;
  const maxSubsteps = config.maxSubsteps ?? PHYSICS_CONVENTIONS.defaultMaxSubsteps;
  const gravity = config.gravity ?? [...PHYSICS_CONVENTIONS.defaultGravity];
  if (!isNum(fixedDt) || fixedDt <= 0 || fixedDt > 0.1) throw new RangeError('fixedDt must be finite in (0, 0.1].');
  if (!isVec(gravity, 3)) throw new RangeError('gravity must be 3 finite numbers.');
  const iterations = Math.max(1, Math.min(WORLD_LIMITS.velocityIterations, Math.floor(config.iterations ?? 16)));

  let rng = createSeededRng(seed);
  let draws = 0;
  let accumulator = 0;
  let stepCount = 0;
  let bodies = [];
  let contacts = [];
  let prevImpulses = new Map();
  const initial = [];

  const find = (id) => bodies.find((b) => b.id === id);
  const addBody = (input) => {
    const res = normalizeBody(input);
    if (!res.ok) throw new RangeError(res.issues[0].message);
    if (find(res.value.id)) throw new RangeError(`Duplicate body id "${res.value.id}".`);
    if (bodies.length >= WORLD_LIMITS.bodies) throw new RangeError(`Use at most ${WORLD_LIMITS.bodies} bodies.`);
    bodies.push(res.value);
    initial.push(structuredClone(res.value));
    return res.value.id;
  };
  for (const b of config.bodies ?? []) addBody(b);
  const bodyIds = new Set(bodies.map((b) => b.id));
  let joints = (config.constraints ?? []).map((c) => createConstraint(c, bodyIds));
  const initialJoints = structuredClone(joints);
  const working = () => joints.filter((c) => c.enabled && !c.broken);

  function wake(b) { b.sleeping = false; b.sleepTime = 0; }

  function stepFixed(dt = fixedDt) {
    // 1. integrate velocities
    for (const b of bodies) {
      if (b.mode !== 'dynamic' || b.sleeping) continue;
      for (let i = 0; i < 3; i++) b.linearVelocity[i] += gravity[i] * b.gravityScale * dt;
      const ld = Math.max(0, 1 - b.linearDamping * dt), ad = Math.max(0, 1 - b.angularDamping * dt);
      for (let i = 0; i < 3; i++) { b.linearVelocity[i] *= ld; b.angularVelocity[i] *= ad; }
    }
    // 2. broadphase (sorted by id => deterministic) + narrowphase
    const linked = new Set(working().filter((c) => !c.collideConnected).map((c) => [c.bodyA, c.bodyB].sort().join('|')));
    const order = [...bodies].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    const boxes = new Map(order.map((b) => [b.id, bounds(b)]));
    const found = [];
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const a = order[i], b = order[j];
        if (a.mode !== 'dynamic' && b.mode !== 'dynamic') continue;
        if (a.sleeping && b.sleeping) continue;
        if (a.sleeping && b.mode !== 'dynamic') continue;
        if (b.sleeping && a.mode !== 'dynamic') continue;
        if (!canCollide({ layer: a.group, mask: a.mask }, { layer: b.group, mask: b.mask })) continue;
        if (linked.has(`${a.id}|${b.id}`)) continue;
        const A = boxes.get(a.id), B = boxes.get(b.id);
        if (![0, 1, 2].every((k) => A.min[k] <= B.max[k] && B.min[k] <= A.max[k])) continue;
        const c = collide(a, b);
        if (!c) continue;
        const key = `${a.id}|${b.id}`;
        found.push({ key, a, b, ...c, jn: prevImpulses.get(key) ?? 0, jt: [0, 0] });
      }
    }
    // Waking: an awake, moving body touching a sleeper wakes it.
    for (const c of found) {
      const moving = (x) => !x.sleeping && Math.hypot(...x.linearVelocity) > SLEEP.linear * 4;
      if (c.a.sleeping && moving(c.b)) wake(c.a);
      if (c.b.sleeping && moving(c.a)) wake(c.b);
    }
    // A joint carries motion too, so a chain wakes link by link.
    const stirring = (b) => b && !b.sleeping && (b.mode === 'dynamic' || Math.hypot(...b.linearVelocity, ...b.angularVelocity) > 0);
    for (let changed = true; changed;) {
      changed = false;
      for (const c of working()) {
        const a = find(c.bodyA), b = find(c.bodyB);
        for (const [from, to] of [[a, b], [b, a]]) {
          if (to?.sleeping && stirring(from)) { wake(to); changed = true; }
        }
      }
    }
    const active = found.filter((c) => !(c.a.sleeping && c.b.sleeping));
    // 3. sequential impulses with warm starting
    active.sort((p, q) => p.point[1] - q.point[1]);
    for (const c of active) {
      const rv = sub(velAt(c.b, c.point), velAt(c.a, c.point));
      c.vn0 = dot(rv, c.normal);
      c.rest = c.vn0 < -1 ? Math.max(c.a.restitution, c.b.restitution) : 0;
      c.mu = Math.sqrt(c.a.friction * c.b.friction);
      if (c.jn > 0 && c.rest === 0) {
        const j = c.normal.map((v) => v * c.jn);
        applyImpulse(c.a, j.map((v) => -v), c.point);
        applyImpulse(c.b, j, c.point);
      } else {
        c.jn = 0;
      }
    }
    const jointSolver = prepareJoints(joints.filter((c) => ![c.bodyA, c.bodyB].some((id) => find(id)?.sleeping)), find, dt);
    for (let it = 0; it < iterations; it++) {
      jointSolver.solve();
      for (const c of active) solveContact(c, dt);
      for (let q = active.length - 1; q >= 0; q--) solveContact(active[q], dt);
    }
    jointSolver.finish({ step: stepCount, time: stepCount * fixedDt });
    const nextImpulses = new Map();
    for (const c of active) if (c.jn > 0) nextImpulses.set(c.key, c.jn);
    prevImpulses = nextImpulses;
    // 4. position correction (split impulse, mass weighted) and integration
    for (let pass = 0; pass < 4; pass++) {
      for (const c of active) {
        const fresh = pass === 0 ? c : collide(c.a, c.b);
        if (!fresh) continue;
        const ia = invMass(c.a), ib = invMass(c.b);
        const total = ia + ib;
        if (total === 0) continue;
        const corr = Math.max(fresh.depth - 0.001, 0) * 0.5 / total;
        for (let k = 0; k < 3; k++) {
          c.a.position[k] -= fresh.normal[k] * corr * ia;
          c.b.position[k] += fresh.normal[k] * corr * ib;
        }
      }
    }
    for (const b of bodies) {
      if (b.mode === 'static' || b.sleeping) continue;
      for (let i = 0; i < 3; i++) b.position[i] += b.linearVelocity[i] * dt;
      b.rotation = integrateQuat(b.rotation, b.angularVelocity, dt);
    }
    // 5. island-aware sleeping: only put a connected group of dynamic bodies to sleep together
    // so a lower body never sleeps out from under an awake body resting on it.
    const dynIndex = new Map();
    const dynamicBodies = bodies.filter((b) => b.mode === 'dynamic');
    for (let i = 0; i < dynamicBodies.length; i++) dynIndex.set(dynamicBodies[i].id, i);
    const parent = dynamicBodies.map((_, i) => i);
    const findRoot = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    const unite = (x, y) => { const rx = findRoot(x), ry = findRoot(y); if (rx !== ry) parent[rx] = ry; };
    for (const c of found) {
      if (c.a.mode === 'dynamic' && c.b.mode === 'dynamic') unite(dynIndex.get(c.a.id), dynIndex.get(c.b.id));
    }
    for (const c of working()) {
      if (dynIndex.has(c.bodyA) && dynIndex.has(c.bodyB)) unite(dynIndex.get(c.bodyA), dynIndex.get(c.bodyB));
    }
    const islands = new Map();
    for (let i = 0; i < dynamicBodies.length; i++) {
      const b = dynamicBodies[i];
      if (b.sleeping) continue;
      const touching = active.some((c) => c.a === b || c.b === b);
      const slow = Math.hypot(...b.linearVelocity) < SLEEP.linear && Math.hypot(...b.angularVelocity) < SLEEP.angular;
      if (b.allowSleep && slow && touching) b.sleepTime += dt;
      else b.sleepTime = 0;
      const r = findRoot(i);
      if (!islands.has(r)) islands.set(r, []);
      islands.get(r).push(b);
    }
    for (const group of islands.values()) {
      if (group.every((b) => b.allowSleep && b.sleepTime >= SLEEP.time)) {
        for (const b of group) { b.sleeping = true; b.linearVelocity = [0, 0, 0]; b.angularVelocity = [0, 0, 0]; }
      }
    }
    contacts = active.map((c) => ({ a: c.a.id, b: c.b.id, normal: c.normal, depth: c.depth, impulse: c.jn }));
    stepCount++;
  }

  function velAt(b, p) {
    const r = sub(p, b.position);
    const w = cross(b.angularVelocity, r);
    return [b.linearVelocity[0] + w[0], b.linearVelocity[1] + w[1], b.linearVelocity[2] + w[2]];
  }

  function applyImpulse(b, j, p) {
    const im = invMass(b);
    if (im === 0) return;
    for (let i = 0; i < 3; i++) b.linearVelocity[i] += j[i] * im;
    // Boxes take contact impulses at the centre of mass (stable stacking); spheres spin from friction.
    if (b.shape === 'sphere') {
      const dw = invInertiaWorld(b, cross(sub(p, b.position), j));
      for (let i = 0; i < 3; i++) b.angularVelocity[i] += dw[i];
    }
  }

  function solveContact(c, dt) {
    const { a, b, normal: n } = c;
    const ia = invMass(a), ib = invMass(b);
    const effective = (dir) => {
      let k = ia + ib;
      for (const [body, im] of [[a, ia], [b, ib]]) {
        if (im > 0 && body.shape === 'sphere') { const rc = cross(sub(c.point, body.position), dir); k += dot(cross(invInertiaWorld(body, rc), sub(c.point, body.position)), dir); }
      }
      return k;
    };
    const kn = effective(n);
    if (kn <= 0) return;
    // normal
    let rv = sub(velAt(b, c.point), velAt(a, c.point));
    const vn = dot(rv, n);
    const bias = -c.rest * c.vn0;
    let lambda = -(vn - Math.max(0, bias)) / kn;
    const old = c.jn;
    c.jn = Math.max(0, old + lambda);
    lambda = c.jn - old;
    const jn = n.map((v) => v * lambda);
    applyImpulse(a, jn.map((v) => -v), c.point);
    applyImpulse(b, jn, c.point);
    // friction (Coulomb)
    rv = sub(velAt(b, c.point), velAt(a, c.point));
    const vt = rv.map((v, i) => v - n[i] * vn);
    const vtl = Math.hypot(...vt);
    if (vtl < 1e-9) return;
    const t = vt.map((v) => v / vtl);
    const kt = effective(t);
    if (kt <= 0) return;
    let jt = -vtl / kt;
    const maxF = c.mu * c.jn;
    const oldT = c.jt[0];
    c.jt[0] = Math.max(-maxF, Math.min(maxF, oldT + jt));
    jt = c.jt[0] - oldT;
    const ji = t.map((v) => v * jt);
    applyImpulse(a, ji.map((v) => -v), c.point);
    applyImpulse(b, ji, c.point);
  }

  const view = (b) => ({
    id: b.id, mode: b.mode, position: [...b.position], rotation: [...b.rotation],
    linearVelocity: [...b.linearVelocity], angularVelocity: [...b.angularVelocity], sleeping: b.sleeping
  });

  return {
    get time() { return stepCount * fixedDt; },
    get stepCount() { return stepCount; },
    get seed() { return seed; },
    fixedDt, gravity: [...gravity],
    addBody,
    removeBody(id) { const i = bodies.findIndex((b) => b.id === id); if (i < 0) return false; bodies.splice(i, 1); joints = joints.filter((c) => c.bodyA !== id && c.bodyB !== id); return true; },
    getBody(id) { const b = find(id); return b ? view(b) : null; },
    ids() { return bodies.map((b) => b.id); },
    bodies() { return bodies.map(view); },
    constraints() { return structuredClone(joints); },
    contacts() { return structuredClone(contacts); },
    isSleeping(id) { return Boolean(find(id)?.sleeping); },
    wake(id) { const b = find(id); if (b) wake(b); },
    random() { draws++; return rng(); },
    /** Teleport/drive a kinematic or any body; resets sleep. */
    setVelocity(id, lin, ang = [0, 0, 0]) {
      const b = find(id);
      if (!b) throw new RangeError(`Unknown body "${id}".`);
      if (!isVec(lin, 3) || !isVec(ang, 3)) throw new RangeError('velocity must be finite vec3.');
      if (b.mode === 'static') throw new RangeError('Cannot set velocity of a static body.');
      b.linearVelocity = [...lin]; b.angularVelocity = [...ang]; wake(b);
    },
    applyImpulse(id, impulse) {
      const b = find(id);
      if (!b || !isVec(impulse, 3)) throw new RangeError('applyImpulse needs an existing body and finite vec3.');
      if (b.mode !== 'dynamic') return;
      for (let i = 0; i < 3; i++) b.linearVelocity[i] += impulse[i] / b.mass;
      wake(b);
    },
    stepFixed,
    /** Advance by a frame time using the shared fixed-step accumulator. Returns steps taken. */
    step(frameDt) {
      const r = advanceFixedSteps(accumulator, frameDt, fixedDt, maxSubsteps);
      for (let i = 0; i < r.steps; i++) stepFixed(fixedDt);
      accumulator = r.remainder;
      return r;
    },
    stepN(n) { for (let i = 0; i < n; i++) stepFixed(fixedDt); },
    totalMomentum() {
      const p = [0, 0, 0];
      for (const b of bodies) if (b.mode === 'dynamic') for (let i = 0; i < 3; i++) p[i] += b.mass * b.linearVelocity[i];
      return p;
    },
    kineticEnergy() {
      let e = 0;
      for (const b of bodies) if (b.mode === 'dynamic') e += 0.5 * b.mass * dot(b.linearVelocity, b.linearVelocity);
      return e;
    },
    snapshot() {
      return structuredClone({ schema: 'sculta.rigid-world-snapshot', version: 1, seed, draws, accumulator, stepCount, bodies, constraints: joints, prevImpulses: [...prevImpulses.entries()] });
    },
    restore(snap) {
      if (!snap || snap.schema !== 'sculta.rigid-world-snapshot' || snap.version !== 1 || !Array.isArray(snap.bodies)) throw new RangeError('Invalid world snapshot.');
      const next = [];
      for (const raw of snap.bodies) {
        const res = normalizeBody(raw);
        if (!res.ok) throw new RangeError(res.issues[0].message);
        res.value.sleeping = Boolean(raw.sleeping); res.value.sleepTime = isNum(raw.sleepTime) ? raw.sleepTime : 0;
        next.push(res.value);
      }
      const nextJoints = Array.isArray(snap.constraints)
        ? snap.constraints.map((c) => createConstraint(c, new Set(next.map((b) => b.id)))) : joints;
      if (snap.seed !== seed) throw new RangeError('Snapshot seed does not match this world.');
      bodies = next; joints = nextJoints; stepCount = snap.stepCount; accumulator = snap.accumulator; contacts = [];
      prevImpulses = new Map(Array.isArray(snap.prevImpulses) ? snap.prevImpulses : []);
      rng = createSeededRng(seed); draws = 0;
      for (let i = 0; i < snap.draws; i++) { rng(); draws++; }
    },
    /** Return to the authored state with no hidden velocity, accumulator or RNG progress. */
    reset() {
      bodies = initial.map((b) => structuredClone(b));
      joints = structuredClone(initialJoints);
      accumulator = 0; stepCount = 0; contacts = []; prevImpulses = new Map(); rng = createSeededRng(seed); draws = 0;
    }
  };
}

// ---------- pure scene-document edit ops ----------

const sceneBodies = (doc) => (Array.isArray(doc?.bodies) ? doc.bodies : []);
const clone = (v) => structuredClone(v);

export function addRigidBody(doc, args = {}) {
  if (!doc || typeof doc !== 'object') return failResult([bad('PHYS_DOC_INVALID', 'Scene document must be an object.')]);
  const res = normalizeBody(args.body);
  if (!res.ok) return res;
  if (sceneBodies(doc).some((b) => b.id === res.value.id)) return failResult([bad('BODY_DUP_ID', `Body "${res.value.id}" already exists.`, { id: res.value.id })]);
  if (sceneBodies(doc).length >= WORLD_LIMITS.bodies) return failResult([bad('BODY_LIMIT', `Use at most ${WORLD_LIMITS.bodies} bodies.`)]);
  const { sleeping, sleepTime, ...stored } = res.value;
  return okResult({ ...clone(doc), bodies: [...clone(sceneBodies(doc)), stored] });
}

export function updateRigidBody(doc, args = {}) {
  const i = sceneBodies(doc).findIndex((b) => b.id === args.id);
  if (i < 0) return failResult([bad('BODY_NOT_FOUND', `Body "${String(args.id)}" not found.`, { id: args.id })]);
  if (!args.patch || typeof args.patch !== 'object' || Array.isArray(args.patch) || (args.patch.id !== undefined && args.patch.id !== args.id)) {
    return failResult([bad('BODY_PATCH_INVALID', 'patch must be an object and cannot change id.', { id: args.id })]);
  }
  const prev = sceneBodies(doc)[i];
  const merged = { ...prev, ...clone(args.patch) };
  // A mass/size change without an explicit inertia patch re-derives inertia.
  if (args.patch.inertia === undefined) delete merged.inertia;
  const res = normalizeBody(merged);
  if (!res.ok) return res;
  if (res.value.mode !== 'static' && hasConcaveCollider(doc, args.id)) {
    return failResult([bad('COLLIDER_DYNAMIC_CONCAVE', `Body "${args.id}" has a concave triangleMesh collider and must stay static.`, { id: args.id, field: 'mode' })]);
  }
  const { sleeping, sleepTime, ...stored } = res.value;
  const bodies = clone(sceneBodies(doc));
  bodies[i] = stored;
  return okResult({ ...clone(doc), bodies });
}

export function removeRigidBody(doc, args = {}) {
  if (!sceneBodies(doc).some((b) => b.id === args.id)) return failResult([bad('BODY_NOT_FOUND', `Body "${String(args.id)}" not found.`, { id: args.id })]);
  const next = clone(doc);
  next.bodies = next.bodies.filter((b) => b.id !== args.id);
  if (Array.isArray(next.colliders)) next.colliders = next.colliders.filter((c) => c.bodyId !== args.id);
  return okResult(next);
}

/** Build a runtime world from a scene document (bodies section + seed/fixedDt/gravity). */
export function worldFromScene(doc, overrides = {}) {
  return createRigidWorld({ seed: doc.seed, fixedDt: doc.fixedDt, maxSubsteps: doc.maxSubsteps, gravity: doc.gravity, bodies: sceneBodies(doc), ...overrides });
}
