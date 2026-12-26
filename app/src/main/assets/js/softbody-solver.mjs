// Gap 7 soft-body solver (G7.08 XPBD foundation, G7.09 volume/bending, G7.10 collision/coupling).
// Pure ES module, no DOM. Small-steps XPBD (Macklin/Muller 2019): per substep, integrate,
// project constraints with compliance/h^2, then derive velocity. A mass-spring mode is
// included only as a benchmark baseline. The step loop never allocates.

import { sampleField } from './sim-field.mjs';
import { assertPhysicsScene, snapshotScene, PHYSICS_CONVENTIONS } from './physics-contract.mjs';

export const SOFTBODY_SOLVERS = Object.freeze(['xpbd', 'massspring']);

export const SOFTBODY_DEFAULTS = Object.freeze({
  solver: 'xpbd',
  substeps: 6,
  iterations: 1,
  gravity: [0, -9.81, 0],
  damping: 0.4,
  density: 100,
  edgeCompliance: 1e-6,
  volumeCompliance: 1e-6,
  bendCompliance: 1e-4,
  springStiffness: 4000,
  springDamping: 2,
  particleRadius: 0.02,
  friction: 0.4,
  selfCollision: false,
  selfCollisionRadius: 0.02,
  inversionRatio: 0.1
});

const RANGES = {
  substeps: [1, 64, true],
  iterations: [1, 16, true],
  damping: [0, 100],
  density: [1e-6, 1e9],
  edgeCompliance: [0, 1],
  volumeCompliance: [0, 1],
  bendCompliance: [0, 1],
  springStiffness: [0, 1e9],
  springDamping: [0, 1e6],
  particleRadius: [0, 10],
  friction: [0, 10],
  selfCollisionRadius: [0, 10],
  inversionRatio: [0, 1]
};

function fin(v) { return typeof v === 'number' && Number.isFinite(v); }

function checkVec3(v, label) {
  if (!Array.isArray(v) && !ArrayBuffer.isView(v)) throw new TypeError(`${label} must be a 3-vector.`);
  if (v.length !== 3 || !fin(v[0]) || !fin(v[1]) || !fin(v[2])) throw new RangeError(`${label} must be 3 finite numbers.`);
}

export function normalizeSoftBodyParams(input = {}, base = SOFTBODY_DEFAULTS) {
  if (!input || typeof input !== 'object') throw new TypeError('Soft-body params must be an object.');
  const out = { ...base, gravity: [...base.gravity] };
  for (const key of Object.keys(input)) {
    const v = input[key];
    if (v === undefined) continue;
    if (key === 'solver') {
      if (!SOFTBODY_SOLVERS.includes(v)) throw new RangeError(`Unknown solver "${String(v)}".`);
      out.solver = v;
    } else if (key === 'gravity') {
      checkVec3(v, 'gravity');
      out.gravity = [v[0], v[1], v[2]];
    } else if (key === 'selfCollision') {
      out.selfCollision = Boolean(v);
    } else if (RANGES[key]) {
      const [lo, hi, int] = RANGES[key];
      if (!fin(v) || v < lo || v > hi || (int && !Number.isInteger(v))) {
        throw new RangeError(`${key} must be a finite${int ? ' integer' : ' number'} in [${lo}, ${hi}].`);
      }
      out[key] = v;
    } else {
      throw new RangeError(`Unknown soft-body parameter "${key}".`);
    }
  }
  return out;
}

// ---------- mesh helpers ----------

// Conforming Kuhn (6-tet) box lattice; returns {positions, tets, triangles-free, index(i,j,k)}.
export function createTetLattice(nx, ny, nz, size = [1, 1, 1], origin = [0, 0, 0]) {
  for (const n of [nx, ny, nz]) if (!Number.isInteger(n) || n < 1 || n > 64) throw new RangeError('Lattice cell counts must be integers in [1, 64].');
  checkVec3(size, 'size');
  checkVec3(origin, 'origin');
  const vx = nx + 1, vy = ny + 1, vz = nz + 1;
  const idx = (i, j, k) => (k * vy + j) * vx + i;
  const positions = new Float64Array(vx * vy * vz * 3);
  for (let k = 0; k < vz; k++) for (let j = 0; j < vy; j++) for (let i = 0; i < vx; i++) {
    const o = idx(i, j, k) * 3;
    positions[o] = origin[0] + (i / nx) * size[0];
    positions[o + 1] = origin[1] + (j / ny) * size[1];
    positions[o + 2] = origin[2] + (k / nz) * size[2];
  }
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const tets = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    for (const p of perms) {
      const c = [i, j, k];
      const a = idx(c[0], c[1], c[2]);
      c[p[0]]++; const b = idx(c[0], c[1], c[2]);
      c[p[1]]++; const d = idx(c[0], c[1], c[2]);
      c[p[2]]++; const e = idx(c[0], c[1], c[2]);
      tets.push(a, b, d, e);
    }
  }
  return { positions, tets: Uint32Array.from(tets), index: idx, dims: [vx, vy, vz] };
}

function nextPow2(n) { let p = 1; while (p < n) p <<= 1; return p; }

function tetVolume(x, a, b, c, d) {
  const ax = x[b * 3] - x[a * 3], ay = x[b * 3 + 1] - x[a * 3 + 1], az = x[b * 3 + 2] - x[a * 3 + 2];
  const bx = x[c * 3] - x[a * 3], by = x[c * 3 + 1] - x[a * 3 + 1], bz = x[c * 3 + 2] - x[a * 3 + 2];
  const cx = x[d * 3] - x[a * 3], cy = x[d * 3 + 1] - x[a * 3 + 1], cz = x[d * 3 + 2] - x[a * 3 + 2];
  return (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
}

// ---------- creation ----------

export function createSoftBody(desc = {}) {
  const { positions, tets, triangles, extraEdges, masses, pinGroups, pins, colliders, rigids } = desc;
  if (!positions || positions.length === 0 || positions.length % 3 !== 0) throw new RangeError('positions must be a non-empty flat xyz array.');
  const n = positions.length / 3;
  for (let i = 0; i < positions.length; i++) if (!fin(positions[i])) throw new RangeError('positions contain NaN/Infinity.');
  const params = normalizeSoftBodyParams(desc.params ?? {});
  const body = {
    kind: 'sculta.softbody',
    n,
    params,
    x: Float64Array.from(positions),
    rest: Float64Array.from(positions),
    prev: new Float64Array(n * 3),
    v: new Float64Array(n * 3),
    safe: new Float64Array(n * 3),
    safeV: new Float64Array(n * 3),
    w: new Float64Array(n),
    baseW: new Float64Array(n),
    pinned: new Uint8Array(n),
    pinGroups: {},
    time: 0,
    steps: 0,
    diverged: false,
    colliders: [],
    rigids: [],
    stats: { contacts: 0, selfContacts: 0 }
  };
  const tetArr = tets ? Uint32Array.from(tets) : new Uint32Array(0);
  if (tetArr.length % 4 !== 0) throw new RangeError('tets length must be a multiple of 4.');
  for (const i of tetArr) if (i >= n) throw new RangeError('tet index out of range.');
  const triArr = triangles ? Uint32Array.from(triangles) : null;
  if (triArr) {
    if (triArr.length % 3 !== 0) throw new RangeError('triangles length must be a multiple of 3.');
    for (const i of triArr) if (i >= n) throw new RangeError('triangle index out of range.');
  }
  // Orient tets to positive rest volume; drop degenerates.
  const tl = [];
  const vol0 = [];
  for (let t = 0; t < tetArr.length; t += 4) {
    let a = tetArr[t], b = tetArr[t + 1], c = tetArr[t + 2], d = tetArr[t + 3];
    let v = tetVolume(body.x, a, b, c, d);
    if (v < 0) { const s = c; c = d; d = s; v = -v; }
    if (v < 1e-14) continue;
    tl.push(a, b, c, d);
    vol0.push(v);
  }
  body.tets = Uint32Array.from(tl);
  body.tetVol0 = Float64Array.from(vol0);
  body.restVolume = vol0.reduce((s, v) => s + v, 0);

  // Masses
  const m = new Float64Array(n);
  if (masses) {
    if (masses.length !== n) throw new RangeError('masses length must equal vertex count.');
    for (let i = 0; i < n; i++) { if (!fin(masses[i]) || masses[i] <= 0) throw new RangeError('masses must be finite and > 0.'); m[i] = masses[i]; }
  } else if (vol0.length) {
    for (let t = 0; t < vol0.length; t++) for (let k = 0; k < 4; k++) m[tl[t * 4 + k]] += (vol0[t] * params.density) / 4;
    for (let i = 0; i < n; i++) if (m[i] <= 0) m[i] = 1e-3;
  } else {
    m.fill(1);
  }
  body.mass = m;
  for (let i = 0; i < n; i++) { body.baseW[i] = 1 / m[i]; body.w[i] = body.baseW[i]; }

  // Edges (unique), from tets + triangles + extra
  const edgeSet = new Map();
  const addEdge = (a, b) => { if (a === b) return; const lo = Math.min(a, b), hi = Math.max(a, b); edgeSet.set(lo * n + hi, [lo, hi]); };
  for (let t = 0; t < tl.length; t += 4) for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) addEdge(tl[t + a], tl[t + b]);
  if (triArr) for (let t = 0; t < triArr.length; t += 3) { addEdge(triArr[t], triArr[t + 1]); addEdge(triArr[t + 1], triArr[t + 2]); addEdge(triArr[t + 2], triArr[t]); }
  if (extraEdges) for (let e = 0; e + 1 < extraEdges.length; e += 2) { if (extraEdges[e] >= n || extraEdges[e + 1] >= n) throw new RangeError('extra edge index out of range.'); addEdge(extraEdges[e], extraEdges[e + 1]); }
  const el = [];
  for (const [a, b] of edgeSet.values()) el.push(a, b);
  body.edges = Uint32Array.from(el);
  body.edgeRest = new Float64Array(el.length / 2);
  for (let e = 0; e < body.edgeRest.length; e++) body.edgeRest[e] = dist(body.x, el[e * 2], el[e * 2 + 1]);

  // Bending pairs from surface triangles (given, else tet boundary)
  let surf = triArr;
  if (!surf && tl.length) {
    const faces = new Map();
    const fk = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];
    for (let t = 0; t < tl.length; t += 4) for (const f of fk) {
      const tri = [tl[t + f[0]], tl[t + f[1]], tl[t + f[2]]];
      const key = [...tri].sort((p, q) => p - q).join(',');
      const rec = faces.get(key);
      if (rec) rec.count++; else faces.set(key, { tri, count: 1 });
    }
    const s = [];
    for (const r of faces.values()) if (r.count === 1) s.push(...r.tri);
    surf = Uint32Array.from(s);
  }
  const bend = [];
  if (surf) {
    const hinge = new Map();
    for (let t = 0; t < surf.length; t += 3) {
      const tri = [surf[t], surf[t + 1], surf[t + 2]];
      for (let k = 0; k < 3; k++) {
        const a = tri[k], b = tri[(k + 1) % 3], o = tri[(k + 2) % 3];
        const key = Math.min(a, b) * n + Math.max(a, b);
        const list = hinge.get(key);
        if (list) list.push(o); else hinge.set(key, [o]);
      }
    }
    const seen = new Set();
    for (const list of hinge.values()) {
      if (list.length !== 2 || list[0] === list[1]) continue;
      const lo = Math.min(list[0], list[1]), hi = Math.max(list[0], list[1]);
      const key = lo * n + hi;
      if (seen.has(key) || edgeSet.has(key)) continue;
      seen.add(key);
      bend.push(lo, hi);
    }
    body.surface = surf;
  }
  body.bend = Uint32Array.from(bend);
  body.bendRest = new Float64Array(bend.length / 2);
  for (let e = 0; e < body.bendRest.length; e++) body.bendRest[e] = dist(body.x, bend[e * 2], bend[e * 2 + 1]);

  // Self-collision hash (preallocated)
  const table = nextPow2(Math.max(16, n * 2));
  body.hash = {
    mask: table - 1,
    cellStart: new Int32Array(table + 1),
    cellEntries: new Int32Array(n),
    cellOf: new Int32Array(n),
    stamp: new Int32Array(n),
    qid: 0
  };
  body.scratch = new Float64Array(16);

  if (pinGroups) for (const [name, list] of Object.entries(pinGroups)) definePinGroup(body, name, list);
  if (pins) pinVertices(body, pins, true);
  if (colliders) for (const c of colliders) addCollider(body, c);
  if (rigids) for (const r of rigids) body.rigids.push(r);
  body.initial = { x: Float64Array.from(body.x), v: new Float64Array(n * 3) };
  body.safe.set(body.x);
  return body;
}

function dist(x, a, b) {
  const dx = x[a * 3] - x[b * 3], dy = x[a * 3 + 1] - x[b * 3 + 1], dz = x[a * 3 + 2] - x[b * 3 + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// ---------- pins, colliders, rigid bodies ----------

export function definePinGroup(body, name, indices) {
  if (typeof name !== 'string' || !name) throw new TypeError('Pin group needs a name.');
  const list = Array.from(indices);
  for (const i of list) if (!Number.isInteger(i) || i < 0 || i >= body.n) throw new RangeError('pin index out of range.');
  body.pinGroups[name] = Uint32Array.from(list);
  return body;
}

export function pinVertices(body, groupOrIndices, pinned = true) {
  const list = typeof groupOrIndices === 'string' ? body.pinGroups[groupOrIndices] : groupOrIndices;
  if (!list) throw new RangeError(`Unknown pin group "${String(groupOrIndices)}".`);
  for (const i of list) {
    if (!Number.isInteger(i) || i < 0 || i >= body.n) throw new RangeError('pin index out of range.');
    body.pinned[i] = pinned ? 1 : 0;
    body.w[i] = pinned ? 0 : body.baseW[i];
  }
  return body;
}

// Teleport a pinned group by delta (kinematic drive). Pins stay pinned.
export function movePinGroup(body, name, delta) {
  checkVec3(delta, 'delta');
  const list = body.pinGroups[name];
  if (!list) throw new RangeError(`Unknown pin group "${name}".`);
  for (const i of list) { body.x[i * 3] += delta[0]; body.x[i * 3 + 1] += delta[1]; body.x[i * 3 + 2] += delta[2]; }
  return body;
}

const COLLIDER_TYPES = ['plane', 'sphere', 'box', 'capsule', 'field'];
const hit = new Float64Array(4);

export function addCollider(body, c) {
  if (!c || !COLLIDER_TYPES.includes(c.type)) throw new RangeError(`Collider type must be one of ${COLLIDER_TYPES.join(', ')}.`);
  const out = { type: c.type, friction: c.friction === undefined ? body.params.friction : c.friction, rigid: c.rigid ?? null };
  if (!fin(out.friction) || out.friction < 0) throw new RangeError('collider friction must be finite >= 0.');
  if (c.type === 'field') {
    if (!c.field?.dist || out.rigid) throw new RangeError('A field collider needs a still distance grid.');
    out.field = c.field;
  } else if (c.type === 'plane') {
    checkVec3(c.normal, 'plane normal');
    const l = Math.hypot(c.normal[0], c.normal[1], c.normal[2]);
    if (l < 1e-9) throw new RangeError('plane normal must be non-zero.');
    if (!fin(c.offset)) throw new RangeError('plane offset must be finite.');
    out.normal = [c.normal[0] / l, c.normal[1] / l, c.normal[2] / l];
    out.offset = c.offset / l;
  } else if (c.type === 'sphere') {
    checkVec3(c.center, 'sphere center');
    if (!fin(c.radius) || c.radius <= 0) throw new RangeError('sphere radius must be > 0.');
    out.center = [...c.center]; out.radius = c.radius;
  } else if (c.type === 'box') {
    checkVec3(c.center, 'box center'); checkVec3(c.half, 'box half');
    if (c.half.some((h) => h <= 0)) throw new RangeError('box half extents must be > 0.');
    out.center = [...c.center]; out.half = [...c.half];
  } else {
    checkVec3(c.a, 'capsule a'); checkVec3(c.b, 'capsule b');
    if (!fin(c.radius) || c.radius <= 0) throw new RangeError('capsule radius must be > 0.');
    out.a = [...c.a]; out.b = [...c.b]; out.radius = c.radius;
  }
  if (out.rigid) prepareRigid(out.rigid);
  body.colliders.push(out);
  return out;
}

export function createRigid(opts = {}) {
  const r = {
    position: opts.position ? [...opts.position] : [0, 0, 0],
    velocity: opts.velocity ? [...opts.velocity] : [0, 0, 0],
    mass: opts.mass === undefined ? 1 : opts.mass,
    mode: opts.mode ?? 'oneway',
    gravity: opts.gravity !== false
  };
  prepareRigid(r);
  return r;
}

function prepareRigid(r) {
  checkVec3(r.position, 'rigid position'); checkVec3(r.velocity, 'rigid velocity');
  if (!fin(r.mass) || r.mass <= 0) throw new RangeError('rigid mass must be finite > 0.');
  if (r.mode !== 'oneway' && r.mode !== 'twoway') throw new RangeError('rigid mode must be "oneway" or "twoway".');
  r.prev = r.prev ?? [r.position[0], r.position[1], r.position[2]];
  r.impulse = r.impulse ?? [0, 0, 0];
}

// Contact against collider. Sets scratch[0..2]=outward normal; returns penetration depth (>0 means touching).
function contact(c, px, py, pz, r, s) {
  if (c.type === 'field') {
    sampleField(c.field, px, py, pz, hit);
    s[0] = hit[1]; s[1] = hit[2]; s[2] = hit[3];
    return r - hit[0];
  }
  const ro = c.rigid ? c.rigid.position : null;
  const ox = ro ? ro[0] : 0, oy = ro ? ro[1] : 0, oz = ro ? ro[2] : 0;
  if (c.type === 'plane') {
    const n = c.normal;
    s[0] = n[0]; s[1] = n[1]; s[2] = n[2];
    return r - (n[0] * (px - ox) + n[1] * (py - oy) + n[2] * (pz - oz) - c.offset);
  }
  if (c.type === 'sphere') {
    const dx = px - (c.center[0] + ox), dy = py - (c.center[1] + oy), dz = pz - (c.center[2] + oz);
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const rr = c.radius + r;
    if (d >= rr) return 0;
    if (d < 1e-12) { s[0] = 0; s[1] = 1; s[2] = 0; return rr; }
    s[0] = dx / d; s[1] = dy / d; s[2] = dz / d;
    return rr - d;
  }
  if (c.type === 'capsule') {
    const ax = c.a[0] + ox, ay = c.a[1] + oy, az = c.a[2] + oz;
    const abx = c.b[0] + ox - ax, aby = c.b[1] + oy - ay, abz = c.b[2] + oz - az;
    const l2 = abx * abx + aby * aby + abz * abz;
    let t = l2 > 0 ? ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - (ax + abx * t), dy = py - (ay + aby * t), dz = pz - (az + abz * t);
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const rr = c.radius + r;
    if (d >= rr) return 0;
    if (d < 1e-12) { s[0] = 0; s[1] = 1; s[2] = 0; return rr; }
    s[0] = dx / d; s[1] = dy / d; s[2] = dz / d;
    return rr - d;
  }
  // box (axis aligned)
  const lx = px - (c.center[0] + ox), ly = py - (c.center[1] + oy), lz = pz - (c.center[2] + oz);
  const hx = c.half[0], hy = c.half[1], hz = c.half[2];
  const qx = Math.abs(lx) - hx, qy = Math.abs(ly) - hy, qz = Math.abs(lz) - hz;
  if (qx > r || qy > r || qz > r) {
    // outside bounding inflated box: may still be outside rounded corner
    const ex = qx > 0 ? qx : 0, ey = qy > 0 ? qy : 0, ez = qz > 0 ? qz : 0;
    if (ex * ex + ey * ey + ez * ez >= r * r) return 0;
  }
  if (qx > 0 || qy > 0 || qz > 0) {
    const ex = qx > 0 ? qx : 0, ey = qy > 0 ? qy : 0, ez = qz > 0 ? qz : 0;
    const d = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (d >= r) return 0;
    if (d < 1e-12) return 0;
    s[0] = (lx < 0 ? -ex : ex) / d; s[1] = (ly < 0 ? -ey : ey) / d; s[2] = (lz < 0 ? -ez : ez) / d;
    return r - d;
  }
  // inside: exit through the shallowest face
  let ax = qx, axis = 0;
  if (qy > ax) { ax = qy; axis = 1; }
  if (qz > ax) { ax = qz; axis = 2; }
  s[0] = 0; s[1] = 0; s[2] = 0;
  const lv = axis === 0 ? lx : axis === 1 ? ly : lz;
  s[axis] = lv < 0 ? -1 : 1;
  return r - ax;
}

// ---------- stepping ----------

function solveDistance(x, w, a, b, rest, alpha) {
  const ia = a * 3, ib = b * 3;
  const dx = x[ia] - x[ib], dy = x[ia + 1] - x[ib + 1], dz = x[ia + 2] - x[ib + 2];
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (len < 1e-12) return;
  const ws = w[a] + w[b];
  if (ws === 0) return;
  const lam = -(len - rest) / (ws + alpha);
  const f = lam / len;
  x[ia] += w[a] * f * dx; x[ia + 1] += w[a] * f * dy; x[ia + 2] += w[a] * f * dz;
  x[ib] -= w[b] * f * dx; x[ib + 1] -= w[b] * f * dy; x[ib + 2] -= w[b] * f * dz;
}

function solveVolume(body, t, alpha) {
  const x = body.x, w = body.w, tets = body.tets;
  const i0 = tets[t * 4] * 3, i1 = tets[t * 4 + 1] * 3, i2 = tets[t * 4 + 2] * 3, i3 = tets[t * 4 + 3] * 3;
  const ax = x[i1] - x[i0], ay = x[i1 + 1] - x[i0 + 1], az = x[i1 + 2] - x[i0 + 2];
  const bx = x[i2] - x[i0], by = x[i2 + 1] - x[i0 + 1], bz = x[i2 + 2] - x[i0 + 2];
  const cx = x[i3] - x[i0], cy = x[i3 + 1] - x[i0 + 1], cz = x[i3 + 2] - x[i0 + 2];
  // gradients of V wrt p1,p2,p3
  // Constraint is normalised by rest volume (C = V/V0 - 1) so compliance is dimensionless and mesh-scale independent.
  const V0 = body.tetVol0[t];
  const s6 = 1 / (6 * V0);
  const g1x = (by * cz - bz * cy) * s6, g1y = (bz * cx - bx * cz) * s6, g1z = (bx * cy - by * cx) * s6;
  const g2x = (cy * az - cz * ay) * s6, g2y = (cz * ax - cx * az) * s6, g2z = (cx * ay - cy * ax) * s6;
  const g3x = (ay * bz - az * by) * s6, g3y = (az * bx - ax * bz) * s6, g3z = (ax * by - ay * bx) * s6;
  const g0x = -(g1x + g2x + g3x), g0y = -(g1y + g2y + g3y), g0z = -(g1z + g2z + g3z);
  const V = ax * (by * cz - bz * cy) / 6 + ay * (bz * cx - bx * cz) / 6 + az * (bx * cy - by * cx) / 6;
  const a0 = tets[t * 4], a1 = tets[t * 4 + 1], a2 = tets[t * 4 + 2], a3 = tets[t * 4 + 3];
  const ws = w[a0] * (g0x * g0x + g0y * g0y + g0z * g0z) + w[a1] * (g1x * g1x + g1y * g1y + g1z * g1z) +
    w[a2] * (g2x * g2x + g2y * g2y + g2z * g2z) + w[a3] * (g3x * g3x + g3y * g3y + g3z * g3z);
  if (ws < 1e-30) return;
  let C = V / V0 - 1, al = alpha;
  if (V < body.params.inversionRatio * V0) {
    // inversion clamp: stiff (zero-compliance) push back to a safe minimum volume
    C = V / V0 - body.params.inversionRatio;
    al = 0;
  }
  const lam = -C / (ws + al);
  x[i0] += w[a0] * lam * g0x; x[i0 + 1] += w[a0] * lam * g0y; x[i0 + 2] += w[a0] * lam * g0z;
  x[i1] += w[a1] * lam * g1x; x[i1 + 1] += w[a1] * lam * g1y; x[i1 + 2] += w[a1] * lam * g1z;
  x[i2] += w[a2] * lam * g2x; x[i2 + 1] += w[a2] * lam * g2y; x[i2 + 2] += w[a2] * lam * g2z;
  x[i3] += w[a3] * lam * g3x; x[i3 + 1] += w[a3] * lam * g3y; x[i3 + 2] += w[a3] * lam * g3z;
}

function solveSelfCollision(body) {
  const { x, w, n, rest } = body;
  const h = body.hash;
  const r = body.params.selfCollisionRadius;
  const D = 2 * r;
  if (D <= 0) return 0;
  const inv = 1 / D, mask = h.mask;
  const cs = h.cellStart, ce = h.cellEntries, co = h.cellOf;
  cs.fill(0);
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(x[i * 3] * inv), cy = Math.floor(x[i * 3 + 1] * inv), cz = Math.floor(x[i * 3 + 2] * inv);
    const k = (Math.imul(cx, 92837111) ^ Math.imul(cy, 689287499) ^ Math.imul(cz, 283923481)) & mask;
    co[i] = k;
    cs[k + 1]++;
  }
  for (let k = 0; k < mask + 1; k++) cs[k + 1] += cs[k];
  // fill (reuse stamp as write cursor temporarily is unsafe; use cellStart shifting instead)
  for (let i = 0; i < n; i++) { ce[cs[co[i]]++] = i; }
  // after fill cs[k] == original end of bucket k; original start == cs[k-1] (or 0)
  let hits = 0;
  const D2 = D * D, rest2 = D2;
  for (let i = 0; i < n; i++) {
    const px = x[i * 3], py = x[i * 3 + 1], pz = x[i * 3 + 2];
    const cx = Math.floor(px * inv), cy = Math.floor(py * inv), cz = Math.floor(pz * inv);
    const qid = ++h.qid;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const k = (Math.imul(cx + dx, 92837111) ^ Math.imul(cy + dy, 689287499) ^ Math.imul(cz + dz, 283923481)) & mask;
      const start = k === 0 ? 0 : cs[k - 1], end = cs[k];
      for (let e = start; e < end; e++) {
        const j = ce[e];
        if (j <= i || h.stamp[j] === qid) continue;
        h.stamp[j] = qid;
        const ex = x[j * 3] - px, ey = x[j * 3 + 1] - py, ez = x[j * 3 + 2] - pz;
        const d2 = ex * ex + ey * ey + ez * ez;
        if (d2 >= D2 || d2 < 1e-24) continue;
        const rx = rest[j * 3] - rest[i * 3], ry = rest[j * 3 + 1] - rest[i * 3 + 1], rz = rest[j * 3 + 2] - rest[i * 3 + 2];
        if (rx * rx + ry * ry + rz * rz < rest2) continue; // rest-neighbours are not self-contacts
        const ws = w[i] + w[j];
        if (ws === 0) continue;
        const d = Math.sqrt(d2);
        const corr = (D - d) / (ws * d);
        x[i * 3] -= w[i] * corr * ex; x[i * 3 + 1] -= w[i] * corr * ey; x[i * 3 + 2] -= w[i] * corr * ez;
        x[j * 3] += w[j] * corr * ex; x[j * 3 + 1] += w[j] * corr * ey; x[j * 3 + 2] += w[j] * corr * ez;
        hits++;
      }
    }
  }
  return hits;
}

function solveColliders(body, h) {
  const { x, prev, w, n } = body;
  const s = body.scratch;
  const r = body.params.particleRadius;
  const cols = body.colliders;
  let hits = 0;
  for (let ci = 0; ci < cols.length; ci++) {
    const c = cols[ci];
    const rg = c.rigid;
    const two = rg !== null && rg.mode === 'twoway';
    const wr = two ? 1 / rg.mass : 0;
    for (let i = 0; i < n; i++) {
      const wi = w[i];
      if (wi === 0) continue;
      const i3 = i * 3;
      // skin: how far each lattice point sat outside the surface it carries.
      const d = contact(c, x[i3], x[i3 + 1], x[i3 + 2], body.skin ? r - body.skin[i] : r, s);
      if (d <= 0) continue;
      hits++;
      const nx = s[0], ny = s[1], nz = s[2];
      const wsum = wi + wr;
      const fp = wi / wsum;
      x[i3] += nx * d * fp; x[i3 + 1] += ny * d * fp; x[i3 + 2] += nz * d * fp;
      let rdx = 0, rdy = 0, rdz = 0;
      if (rg) { rdx = rg.position[0] - rg.prev[0]; rdy = rg.position[1] - rg.prev[1]; rdz = rg.position[2] - rg.prev[2]; }
      if (two) {
        const fr = wr / wsum;
        rg.position[0] -= nx * d * fr; rg.position[1] -= ny * d * fr; rg.position[2] -= nz * d * fr;
        const k = d * fr * rg.mass / h;
        rg.impulse[0] -= nx * k; rg.impulse[1] -= ny * k; rg.impulse[2] -= nz * k;
      }
      // Coulomb-limited friction on relative tangential displacement
      const mu = c.friction;
      if (mu > 0) {
        let tx = x[i3] - prev[i3] - rdx, ty = x[i3 + 1] - prev[i3 + 1] - rdy, tz = x[i3 + 2] - prev[i3 + 2] - rdz;
        const tn = tx * nx + ty * ny + tz * nz;
        tx -= nx * tn; ty -= ny * tn; tz -= nz * tn;
        const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
        if (tl > 1e-12) {
          const f = tl <= mu * d ? 1 : (mu * d) / tl;
          x[i3] -= tx * f * fp; x[i3 + 1] -= ty * f * fp; x[i3 + 2] -= tz * f * fp;
          if (two) {
            const fr = wr / wsum;
            rg.position[0] += tx * f * fr; rg.position[1] += ty * f * fr; rg.position[2] += tz * f * fr;
          }
        }
      }
    }
  }
  return hits;
}

export function stepSoftBody(body, dt) {
  if (!fin(dt) || dt <= 0 || dt > 0.25) throw new RangeError('dt must be finite in (0, 0.25].');
  const p = body.params;
  const sub = p.substeps, h = dt / sub;
  const { x, prev, v, w, n } = body;
  const g = p.gravity;
  const gx = g[0], gy = g[1], gz = g[2];
  const xpbd = p.solver === 'xpbd';
  const aE = p.edgeCompliance / (h * h), aV = p.volumeCompliance / (h * h), aB = p.bendCompliance / (h * h);
  const edges = body.edges, edgeRest = body.edgeRest, bend = body.bend, bendRest = body.bendRest;
  const ne = edgeRest.length, nt = body.tetVol0.length, nb = bendRest.length;
  body.safe.set(x); body.safeV.set(v);
  const rigids = body.rigids;
  for (const c of body.colliders) if (c.rigid) { c.rigid.impulse[0] = 0; c.rigid.impulse[1] = 0; c.rigid.impulse[2] = 0; }
  let contacts = 0, selfHits = 0;
  const damp = Math.max(0, 1 - p.damping * h);
  for (let s = 0; s < sub; s++) {
    for (let k = 0; k < rigids.length; k++) {
      const r = rigids[k];
      r.prev[0] = r.position[0]; r.prev[1] = r.position[1]; r.prev[2] = r.position[2];
      if (r.mode === 'twoway' && r.gravity) { r.velocity[0] += gx * h; r.velocity[1] += gy * h; r.velocity[2] += gz * h; }
      r.position[0] += r.velocity[0] * h; r.position[1] += r.velocity[1] * h; r.position[2] += r.velocity[2] * h;
    }
    if (xpbd) {
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        prev[i3] = x[i3]; prev[i3 + 1] = x[i3 + 1]; prev[i3 + 2] = x[i3 + 2];
        if (w[i] === 0) continue;
        v[i3] += gx * h; v[i3 + 1] += gy * h; v[i3 + 2] += gz * h;
        x[i3] += v[i3] * h; x[i3 + 1] += v[i3 + 1] * h; x[i3 + 2] += v[i3 + 2] * h;
      }
      for (let it = 0; it < p.iterations; it++) {
        for (let t = 0; t < nt; t++) solveVolume(body, t, aV);
        for (let e = 0; e < ne; e++) solveDistance(x, w, edges[e * 2], edges[e * 2 + 1], edgeRest[e], aE);
        for (let e = 0; e < nb; e++) solveDistance(x, w, bend[e * 2], bend[e * 2 + 1], bendRest[e], aB);
      }
      if (p.selfCollision) selfHits += solveSelfCollision(body);
      contacts += solveColliders(body, h);
      for (let i = 0; i < n * 3; i++) v[i] = (x[i] - prev[i]) / h * damp;
    } else {
      // explicit mass-spring baseline (semi-implicit Euler), no volume term
      const k = p.springStiffness, cd = p.springDamping;
      body.force = body.force ?? new Float64Array(n * 3);
      const f = body.force;
      f.fill(0);
      for (let e = 0; e < ne; e++) {
        const a = edges[e * 2] * 3, b = edges[e * 2 + 1] * 3;
        const dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2];
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (len < 1e-12) continue;
        const nx = dx / len, ny = dy / len, nz = dz / len;
        const rv = (v[a] - v[b]) * nx + (v[a + 1] - v[b + 1]) * ny + (v[a + 2] - v[b + 2]) * nz;
        const mag = -k * (len - edgeRest[e]) - cd * rv;
        f[a] += nx * mag; f[a + 1] += ny * mag; f[a + 2] += nz * mag;
        f[b] -= nx * mag; f[b + 1] -= ny * mag; f[b + 2] -= nz * mag;
      }
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        prev[i3] = x[i3]; prev[i3 + 1] = x[i3 + 1]; prev[i3 + 2] = x[i3 + 2];
        if (w[i] === 0) continue;
        v[i3] += (gx + f[i3] * w[i]) * h; v[i3 + 1] += (gy + f[i3 + 1] * w[i]) * h; v[i3 + 2] += (gz + f[i3 + 2] * w[i]) * h;
        v[i3] *= damp; v[i3 + 1] *= damp; v[i3 + 2] *= damp;
        x[i3] += v[i3] * h; x[i3 + 1] += v[i3 + 1] * h; x[i3 + 2] += v[i3 + 2] * h;
      }
      if (p.selfCollision) selfHits += solveSelfCollision(body);
      contacts += solveColliders(body, h);
      for (let i = 0; i < n * 3; i++) v[i] = (x[i] - prev[i]) / h;
    }
    for (let k = 0; k < rigids.length; k++) {
      const r = rigids[k];
      if (r.mode === 'twoway') {
        r.velocity[0] = (r.position[0] - r.prev[0]) / h; r.velocity[1] = (r.position[1] - r.prev[1]) / h; r.velocity[2] = (r.position[2] - r.prev[2]) / h;
      }
    }
  }
  // divergence guard: never publish non-finite state
  let sum = 0;
  for (let i = 0; i < n * 3; i++) sum += x[i] + v[i];
  if (!Number.isFinite(sum)) {
    x.set(body.safe); v.set(body.safeV);
    body.diverged = true;
  }
  body.stats.contacts = contacts;
  body.stats.selfContacts = selfHits;
  body.time += dt;
  body.steps++;
  return body;
}

// ---------- snapshot / reset ----------

export function snapshotSoftBody(body) {
  return {
    x: Float64Array.from(body.x), v: Float64Array.from(body.v),
    pinned: Uint8Array.from(body.pinned), time: body.time, steps: body.steps,
    rigids: body.rigids.map((r) => ({ position: [...r.position], velocity: [...r.velocity] }))
  };
}

export function restoreSoftBody(body, snap) {
  if (!snap || snap.x.length !== body.x.length) throw new RangeError('Snapshot does not match soft body.');
  body.x.set(snap.x); body.v.set(snap.v); body.prev.set(snap.x);
  body.pinned.set(snap.pinned);
  for (let i = 0; i < body.n; i++) body.w[i] = body.pinned[i] ? 0 : body.baseW[i];
  body.time = snap.time; body.steps = snap.steps; body.diverged = false;
  snap.rigids.forEach((s, k) => {
    const r = body.rigids[k];
    if (!r) return;
    r.position[0] = s.position[0]; r.position[1] = s.position[1]; r.position[2] = s.position[2];
    r.velocity[0] = s.velocity[0]; r.velocity[1] = s.velocity[1]; r.velocity[2] = s.velocity[2];
    r.prev[0] = r.position[0]; r.prev[1] = r.position[1]; r.prev[2] = r.position[2];
  });
  return body;
}

export function resetSoftBody(body) {
  body.x.set(body.initial.x); body.v.fill(0); body.prev.set(body.initial.x);
  body.time = 0; body.steps = 0; body.diverged = false;
  return body;
}

// ---------- metrics ----------

export function getSoftBodyMetrics(body) {
  const { x, v, mass, n } = body;
  const g = body.params.gravity;
  let ke = 0, pe = 0, nonFinite = false;
  for (let i = 0; i < n; i++) {
    const i3 = i * 3;
    ke += 0.5 * mass[i] * (v[i3] * v[i3] + v[i3 + 1] * v[i3 + 1] + v[i3 + 2] * v[i3 + 2]);
    pe -= mass[i] * (g[0] * x[i3] + g[1] * x[i3 + 1] + g[2] * x[i3 + 2]);
    if (!Number.isFinite(x[i3] + x[i3 + 1] + x[i3 + 2])) nonFinite = true;
  }
  let vol = 0, inverted = 0, minRatio = Infinity;
  const tets = body.tets;
  for (let t = 0; t < body.tetVol0.length; t++) {
    const V = tetVolume(x, tets[t * 4], tets[t * 4 + 1], tets[t * 4 + 2], tets[t * 4 + 3]);
    vol += V;
    const ratio = V / body.tetVol0[t];
    if (ratio < minRatio) minRatio = ratio;
    if (V <= 0) inverted++;
  }
  let maxStrain = 0;
  for (let e = 0; e < body.edgeRest.length; e++) {
    const s = Math.abs(dist(x, body.edges[e * 2], body.edges[e * 2 + 1]) / body.edgeRest[e] - 1);
    if (s > maxStrain) maxStrain = s;
  }
  return {
    volume: vol,
    restVolume: body.restVolume,
    volumeDrift: body.restVolume > 0 ? vol / body.restVolume - 1 : 0,
    kinetic: ke,
    potential: pe,
    mechanical: ke + pe,
    maxEdgeStrain: maxStrain,
    invertedTets: inverted,
    minTetRatio: minRatio === Infinity ? 1 : minRatio,
    finite: !nonFinite,
    diverged: body.diverged
  };
}

// RMS distance to rest shape after removing translation (centroid alignment).
export function shapeError(body) {
  const { x, rest, n } = body;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += x[i * 3] - rest[i * 3]; cy += x[i * 3 + 1] - rest[i * 3 + 1]; cz += x[i * 3 + 2] - rest[i * 3 + 2]; }
  cx /= n; cy /= n; cz /= n;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i * 3] - rest[i * 3] - cx, dy = x[i * 3 + 1] - rest[i * 3 + 1] - cy, dz = x[i * 3 + 2] - rest[i * 3 + 2] - cz;
    s += dx * dx + dy * dy + dz * dz;
  }
  return Math.sqrt(s / n);
}

// ---------- snapshot-safe scene edit ops (pure: return a new scene) ----------

function findIndex(scene, id) {
  const i = scene.softBodies.findIndex((s) => s.id === id);
  if (i < 0) throw new RangeError(`Soft body "${id}" not found.`);
  return i;
}

export function addSoftBodyRecord(scene, record) {
  const next = snapshotScene(scene);
  if (!record || typeof record.id !== 'string' || !record.id.trim()) throw new TypeError('Soft body record needs a string id.');
  if (next.softBodies.some((s) => s.id === record.id)) throw new RangeError(`Duplicate soft body id "${record.id}".`);
  const params = normalizeSoftBodyParams(record.params ?? {}, { ...SOFTBODY_DEFAULTS, gravity: [...(next.gravity ?? PHYSICS_CONVENTIONS.defaultGravity)] });
  next.softBodies.push({ id: record.id, kind: 'xpbd-softbody', targetId: String(record.targetId ?? record.id), params, pinGroups: structuredClone(record.pinGroups ?? {}) });
  return assertPhysicsScene(next);
}

export function updateSoftBodyParams(scene, id, patch) {
  const next = snapshotScene(scene);
  const rec = next.softBodies[findIndex(next, id)];
  rec.params = normalizeSoftBodyParams(patch, rec.params);
  return assertPhysicsScene(next);
}

export function removeSoftBodyRecord(scene, id) {
  const next = snapshotScene(scene);
  next.softBodies.splice(findIndex(next, id), 1);
  return assertPhysicsScene(next);
}
