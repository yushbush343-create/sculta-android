// Gap 7 (G7.04) multi-object rigid-body world: deterministic pure-JS impulse solver.
// Boxes, spheres, capsules, cylinders, convex hulls and static triangle meshes collide at their real,
// rotated surface (physics-narrow.mjs) with up to four points a patch, so bodies tip, tumble and roll.
// Fast bodies are caught before they pass through (speculative contacts). Edit ops are pure.
import { createConstraint, prepareJoints } from './physics-constraints.mjs';
import { advanceFixedSteps, createSeededRng, okResult, failResult, makePhysicsIssue, PHYSICS_CONVENTIONS } from './physics-contract.mjs';
import { hasConcaveCollider, canCollide } from './physics-colliders.mjs';
import { NARROW_LIMITS, contactsBetween, localPolytope, place, quatMatrix } from './physics-narrow.mjs';

export const WORLD_LIMITS = Object.freeze({ bodies: 512, velocityIterations: 16 });
export const SLEEP = Object.freeze({ linear: 0.05, angular: 0.05, time: 0.5 });
const MODES = ['static', 'kinematic', 'dynamic'];
const SHAPES = ['box', 'sphere', 'capsule', 'cylinder', 'convexHull', 'triangleMesh'];
const SLOP = 0.001; // penetration left in place so a resting patch keeps touching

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
  if (!SHAPES.includes(shape)) issues.push(bad('BODY_SHAPE_INVALID', `World bodies support ${SHAPES.join(', ')}.`, { id }));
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
    ...(['capsule', 'cylinder'].includes(shape) ? { halfHeight: input.halfHeight } : {}),
    ...(shape === 'convexHull' ? { points: input.points } : {}),
    ...(shape === 'triangleMesh' ? { mesh: input.mesh } : {}),
    ...(input.ignore ? { ignore: input.ignore } : {}),
    allowSleep: input.allowSleep ?? true,
    sleeping: false,
    sleepTime: 0
  };
  if (shape === 'box' && (!isVec(b.halfExtents, 3) || b.halfExtents.some((x) => x <= 0))) issues.push(bad('BODY_SIZE_INVALID', 'halfExtents must be 3 finite positive numbers.', { id }));
  if (['sphere', 'capsule', 'cylinder'].includes(shape) && (!isNum(b.radius) || b.radius <= 0)) issues.push(bad('BODY_SIZE_INVALID', 'radius must be finite and > 0.', { id }));
  if (['capsule', 'cylinder'].includes(shape) && (!isNum(b.halfHeight) || b.halfHeight <= 0)) issues.push(bad('BODY_SIZE_INVALID', 'halfHeight must be finite and > 0.', { id }));
  if (shape === 'convexHull' && (!Array.isArray(b.points) || b.points.length > NARROW_LIMITS.hullPoints || !b.points.every((p) => isVec(p, 3)) || !localPolytope({ shape, points: b.points }))) {
    issues.push(bad('BODY_HULL_INVALID', `convexHull needs 4-${NARROW_LIMITS.hullPoints} finite points with volume.`, { id }));
  }
  if (shape === 'triangleMesh') {
    const { positions, indices } = b.mesh ?? {};
    if (mode !== 'static') issues.push(bad('BODY_MESH_DYNAMIC', 'triangleMesh bodies must be static.', { id }));
    if (!positions?.length || positions.length % 3 || !positions.every(isNum) || !indices?.length || indices.length % 3 || indices.length > 3 * NARROW_LIMITS.meshTriangles || !indices.every((i) => Number.isInteger(i) && i >= 0 && i < positions.length / 3)) {
      issues.push(bad('BODY_MESH_INVALID', `triangleMesh needs 1-${NARROW_LIMITS.meshTriangles} valid triangles.`, { id }));
    }
  }
  if (b.ignore && (!Array.isArray(b.ignore) || !b.ignore.every((x) => typeof x === 'string'))) issues.push(bad('BODY_FILTER_INVALID', 'ignore must be a list of body ids.', { id }));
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
  b.rotation = Math.abs(l - 1) < 1e-12 ? [...b.rotation] : b.rotation.map((x) => x / l); // a restored snapshot must replay bit for bit
  b.position = [...b.position]; b.linearVelocity = [...b.linearVelocity]; b.angularVelocity = [...b.angularVelocity];
  b.halfExtents = [...b.halfExtents];
  b.inertia = inertia ? [...inertia] : inertiaTensor(b);
  if (mode !== 'dynamic') { b.linearVelocity = mode === 'kinematic' ? b.linearVelocity : [0, 0, 0]; if (mode === 'static') b.angularVelocity = [0, 0, 0]; }
  return okResult(b);
}

/** Principal moments of inertia (local frame) of the solid shape. */
export function inertiaTensor(b) {
  const m = b.mass;
  if (b.shape === 'sphere') { const i = 0.4 * m * b.radius * b.radius; return [i, i, i]; }
  if (b.shape === 'cylinder' || b.shape === 'capsule') {
    // shortcut: a capsule counts as the cylinder of its full length; split off the caps if spin must be exact
    const r2 = b.radius * b.radius, h = 2 * (b.halfHeight + (b.shape === 'capsule' ? b.radius : 0)), side = m * (3 * r2 + h * h) / 12;
    return [side, m * r2 / 2, side];
  }
  let size = b.halfExtents.map((h) => 2 * h);
  // shortcut: a hull spins like the box around it; integrate its volume if spin must be exact
  if (b.shape === 'convexHull') size = [0, 1, 2].map((k) => Math.max(...b.points.map((p) => p[k])) - Math.min(...b.points.map((p) => p[k])));
  const [x, y, z] = size;
  return [m * (y * y + z * z) / 12, m * (x * x + z * z) / 12, m * (x * x + y * y) / 12];
}

// ---------- world ----------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function invMass(b) { return b.mode === 'dynamic' ? 1 / b.mass : 0; }
/** World inverse inertia (row major 3x3), or null when nothing can turn the body. */
function inverseInertia(b) {
  if (b.mode !== 'dynamic') return null;
  const m = quatMatrix(b.rotation), out = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[3 * r + c] = m[3 * r] * m[3 * c] / b.inertia[0] + m[3 * r + 1] * m[3 * c + 1] / b.inertia[1] + m[3 * r + 2] * m[3 * c + 2] / b.inertia[2];
  return out;
}
const mul = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
/** Two unit directions across a contact normal. */
function tangents(n) {
  const a = Math.abs(n[0]) > 0.7 ? [0, 1, 0] : [1, 0, 0], u = cross(n, a), l = Math.hypot(...u), t = u.map((v) => v / l);
  return [t, cross(n, t)];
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
  let prevImpulses = new Map(); // pair key -> last step's points and impulses, for warm starting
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
    const placed = new Map(order.map((b) => [b.id, place(b)]));
    const speed = new Map(order.map((b) => [b.id, Math.hypot(...b.linearVelocity)]));
    const found = [];
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const a = order[i], b = order[j];
        if (a.mode !== 'dynamic' && b.mode !== 'dynamic') continue;
        if (a.sleeping && b.sleeping) continue;
        if (a.sleeping && b.mode !== 'dynamic') continue;
        if (b.sleeping && a.mode !== 'dynamic') continue;
        if (!canCollide({ layer: a.group, mask: a.mask }, { layer: b.group, mask: b.mask })) continue;
        const key = `${a.id}|${b.id}`;
        if (linked.has(key) || a.ignore?.includes(b.id) || b.ignore?.includes(a.id)) continue;
        const A = placed.get(a.id), B = placed.get(b.id), margin = 0.004 + (speed.get(a.id) + speed.get(b.id)) * dt;
        if (!(A.min[0] - margin <= B.max[0] && B.min[0] - margin <= A.max[0] && A.min[1] - margin <= B.max[1] && B.min[1] - margin <= A.max[1] && A.min[2] - margin <= B.max[2] && B.min[2] - margin <= A.max[2])) continue;
        const points = contactsBetween(A, B, margin);
        if (points.length) found.push({ key, a, b, points });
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
    const inertia = new Map(bodies.map((b) => [b, b.sleeping ? null : inverseInertia(b)]));
    const solving = [];
    for (const pair of active) {
      const old = [...(prevImpulses.get(pair.key) ?? [])];
      for (const c of pair.points) {
        c.a = pair.a; c.b = pair.b; c.ia = invMass(c.a); c.ib = invMass(c.b);
        c.Ia = inertia.get(c.a); c.Ib = inertia.get(c.b);
        c.ra = sub(c.point, c.a.position); c.rb = sub(c.point, c.b.position);
        c.mu = Math.sqrt(c.a.friction * c.b.friction);
        c.rows = [c.normal, ...tangents(c.normal)].map((dir) => {
          const ta = cross(c.ra, dir), tb = cross(c.rb, dir), wa = c.Ia ? mul(c.Ia, ta) : [0, 0, 0], wb = c.Ib ? mul(c.Ib, tb) : [0, 0, 0];
          return { dir, ta, tb, wa, wb, mass: 1 / (c.ia + c.ib + dot(ta, wa) + dot(tb, wb)), sum: 0 };
        });
        const vn = rowSpeed(c, c.rows[0]), bounce = Math.max(c.a.restitution, c.b.restitution);
        // A gap may close this step but not go negative; a real hit leaves at the bounce speed.
        c.target = c.depth < 0 ? c.depth / dt : 0;
        if (vn < -1 && bounce > 0 && c.depth - vn * dt > 0) c.target = -bounce * vn;
        else {
          let near = -1, best = 0.0025 + 0.05 * Math.hypot(...c.ra);
          old.forEach((p, i) => { const d = Math.hypot(...sub(p.point, c.point)); if (d < best) { best = d; near = i; } });
          if (near >= 0) { const [p] = old.splice(near, 1); c.rows.forEach((row, i) => push(c, row, p.sums[i])); }
        }
        solving.push(c);
      }
    }
    solving.sort((p, q) => p.point[1] - q.point[1]);
    const jointSolver = prepareJoints(joints.filter((c) => ![c.bodyA, c.bodyB].some((id) => find(id)?.sleeping)), find, dt);
    for (let it = 0; it < iterations; it++) {
      jointSolver.solve();
      for (const c of solving) solveContact(c);
      for (let q = solving.length - 1; q >= 0; q--) solveContact(solving[q]);
    }
    jointSolver.finish({ step: stepCount, time: stepCount * fixedDt });
    prevImpulses = new Map();
    for (const pair of active) {
      const kept = pair.points.filter((c) => c.rows[0].sum > 0).map((c) => ({ point: c.point, sums: c.rows.map((row) => row.sum) }));
      if (kept.length) prevImpulses.set(pair.key, kept);
    }
    // 4. position correction (split impulse, mass weighted) and integration
    const deepest = (points) => points.reduce((m, c) => (c.depth > m.depth ? c : m), points[0]);
    for (let pass = 0; pass < 4; pass++) {
      const moved = new Set();
      for (const pair of active) {
        const { a, b } = pair;
        if (pass > 0 && !pair.deep) continue;
        const points = pass === 0 ? pair.points : contactsBetween(a.mode === 'dynamic' ? place(a) : placed.get(a.id), b.mode === 'dynamic' ? place(b) : placed.get(b.id));
        const hit = points.length ? deepest(points) : null;
        pair.deep = Boolean(hit && hit.depth > SLOP);
        const total = invMass(a) + invMass(b);
        if (!pair.deep || total === 0) continue;
        moved.add(a).add(b);
        const corr = (hit.depth - SLOP) * 0.5 / total;
        for (let k = 0; k < 3; k++) {
          a.position[k] -= hit.normal[k] * corr * invMass(a);
          b.position[k] += hit.normal[k] * corr * invMass(b);
        }
      }
      if (!moved.size) break;
      for (const pair of active) if (moved.has(pair.a) || moved.has(pair.b)) pair.deep = true;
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
    const touched = new Set(active.flatMap((c) => [c.a, c.b]));
    for (let i = 0; i < dynamicBodies.length; i++) {
      const b = dynamicBodies[i];
      if (b.sleeping) continue;
      const touching = touched.has(b);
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
    contacts = active.map((pair) => ({ pair, hit: deepest(pair.points), impulse: pair.points.reduce((s, c) => s + c.rows[0].sum, 0) }))
      .filter(({ hit, impulse }) => hit.depth >= 0 || impulse > 0)
      .map(({ pair, hit, impulse }) => ({ a: pair.a.id, b: pair.b.id, normal: hit.normal, depth: hit.depth, impulse, points: pair.points.length }));
    stepCount++;
  }

  /** Relative speed of B against A along one contact row. */
  function rowSpeed({ a, b }, { dir, ta, tb }) {
    return dot(dir, b.linearVelocity) + dot(tb, b.angularVelocity) - dot(dir, a.linearVelocity) - dot(ta, a.angularVelocity);
  }

  function push({ a, b, ia, ib }, row, j) {
    row.sum += j;
    for (let i = 0; i < 3; i++) {
      a.linearVelocity[i] -= row.dir[i] * j * ia; a.angularVelocity[i] -= row.wa[i] * j;
      b.linearVelocity[i] += row.dir[i] * j * ib; b.angularVelocity[i] += row.wb[i] * j;
    }
  }

  function solveContact(c) {
    const [n, t, u] = c.rows;
    push(c, n, Math.max(0, n.sum + (c.target - rowSpeed(c, n)) * n.mass) - n.sum);
    // friction (Coulomb cone over both tangents)
    let x = t.sum - rowSpeed(c, t) * t.mass, y = u.sum - rowSpeed(c, u) * u.mass;
    const length = Math.hypot(x, y), limit = c.mu * n.sum;
    if (length > limit) { x *= limit / length; y *= limit / length; }
    push(c, t, x - t.sum); push(c, u, y - u.sum);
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
    /** Kick a body; with a world `point` off its centre it also spins. */
    applyImpulse(id, impulse, point) {
      const b = find(id);
      if (point !== undefined && !isVec(point, 3)) throw new RangeError('applyImpulse point must be a finite vec3.');
      if (!b || !isVec(impulse, 3)) throw new RangeError('applyImpulse needs an existing body and finite vec3.');
      if (b.mode !== 'dynamic') return;
      for (let i = 0; i < 3; i++) b.linearVelocity[i] += impulse[i] / b.mass;
      if (point) mul(inverseInertia(b), cross(sub(point, b.position), impulse)).forEach((w, i) => { b.angularVelocity[i] += w; });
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
