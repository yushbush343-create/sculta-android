// Gap 7 (G7.06) collider editing: shapes, layers/masks, sensors, CCD sweep and contact reporting.
// Edit operations are pure (doc, args) => okResult/failResult and never mutate their input.
import { okResult, failResult, makePhysicsIssue, COLLIDER_SHAPES } from './physics-contract.mjs';

export const COLLIDER_LIMITS = Object.freeze({ hullPoints: 256, triangles: 65536, compoundChildren: 32, compoundDepth: 3 });
export const DEFAULT_LAYER = 1;
export const DEFAULT_MASK = 0xffff;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isVec = (v, n) => Array.isArray(v) && v.length === n && v.every(isNum);
const issue = (code, message, extra) => makePhysicsIssue(code, 'error', message, extra);
const fail = (code, message, extra) => failResult([issue(code, message, extra)]);

// ---------- quaternion / vector helpers ----------

export function rotateVec(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

// ---------- validation of one collider shape description ----------

function checkLayerMask(c, issues) {
  for (const key of ['layer', 'mask']) {
    if (c[key] !== undefined && (!Number.isInteger(c[key]) || c[key] < 0 || c[key] > 0xffffffff)) {
      issues.push(issue('COLLIDER_LAYER_INVALID', `${key} must be an unsigned 32-bit integer.`, { id: c.id, field: key }));
    }
  }
}

function checkShape(c, issues, depth, ownerMode) {
  const at = c.id ?? '(unnamed)';
  const pos = (arr, n, name) => {
    if (!isVec(arr, n) || arr.some((x) => x <= 0)) issues.push(issue('COLLIDER_SIZE_INVALID', `${name} must be ${n} finite positive numbers.`, { id: at, field: name }));
  };
  if (!COLLIDER_SHAPES.includes(c.shape)) {
    issues.push(issue('COLLIDER_SHAPE_INVALID', `Unknown collider shape "${String(c.shape)}".`, { id: at, field: 'shape' }));
    return;
  }
  switch (c.shape) {
    case 'box': pos(c.halfExtents, 3, 'halfExtents'); break;
    case 'sphere': if (!isNum(c.radius) || c.radius <= 0) issues.push(issue('COLLIDER_SIZE_INVALID', 'radius must be finite and > 0.', { id: at, field: 'radius' })); break;
    case 'capsule': case 'cylinder':
      if (!isNum(c.radius) || c.radius <= 0) issues.push(issue('COLLIDER_SIZE_INVALID', 'radius must be finite and > 0.', { id: at, field: 'radius' }));
      if (!isNum(c.height) || c.height <= 0) issues.push(issue('COLLIDER_SIZE_INVALID', 'height must be finite and > 0.', { id: at, field: 'height' }));
      break;
    case 'convexHull': {
      const p = c.points;
      if (!Array.isArray(p) || p.length < 4 || p.length > COLLIDER_LIMITS.hullPoints || !p.every((v) => isVec(v, 3))) {
        issues.push(issue('COLLIDER_HULL_INVALID', `convexHull needs 4-${COLLIDER_LIMITS.hullPoints} finite [x,y,z] points.`, { id: at, field: 'points' }));
      } else if (isFlat(p)) {
        issues.push(issue('COLLIDER_HULL_DEGENERATE', 'convexHull points are coplanar or collinear; it has no volume.', { id: at, field: 'points' }));
      }
      break;
    }
    case 'triangleMesh': {
      const { vertices: v, indices: ix } = c;
      if (!Array.isArray(v) || v.length < 3 || !v.every((p) => isVec(p, 3))) issues.push(issue('COLLIDER_MESH_INVALID', 'triangleMesh needs >= 3 finite vertices.', { id: at, field: 'vertices' }));
      else if (!Array.isArray(ix) || ix.length < 3 || ix.length % 3 !== 0 || ix.length / 3 > COLLIDER_LIMITS.triangles || !ix.every((i) => Number.isInteger(i) && i >= 0 && i < v.length)) {
        issues.push(issue('COLLIDER_MESH_INVALID', 'triangleMesh indices must be in-range integers, a multiple of 3.', { id: at, field: 'indices' }));
      }
      if (ownerMode !== undefined && ownerMode !== 'static') {
        issues.push(issue('COLLIDER_DYNAMIC_CONCAVE', `Concave triangleMesh "${at}" is only allowed on static bodies; use convexHull or compound for ${ownerMode} bodies.`, { id: at, field: 'shape' }));
      }
      break;
    }
    case 'compound': {
      const ch = c.children;
      if (depth >= COLLIDER_LIMITS.compoundDepth) { issues.push(issue('COLLIDER_COMPOUND_DEPTH', 'compound nesting too deep.', { id: at })); break; }
      if (!Array.isArray(ch) || ch.length < 1 || ch.length > COLLIDER_LIMITS.compoundChildren) { issues.push(issue('COLLIDER_COMPOUND_INVALID', `compound needs 1-${COLLIDER_LIMITS.compoundChildren} children.`, { id: at, field: 'children' })); break; }
      for (const child of ch) {
        if (!isObj(child)) { issues.push(issue('COLLIDER_COMPOUND_INVALID', 'compound child must be an object.', { id: at })); continue; }
        checkTransform(child, issues, at);
        checkShape({ ...child, id: child.id ?? `${at}/child` }, issues, depth + 1, ownerMode);
      }
      break;
    }
  }
}

function isFlat(points) {
  const [a] = points;
  let b = null, n = null;
  for (const p of points) {
    const d = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    if (!b) { if (Math.hypot(...d) > 1e-9) b = d; continue; }
    const cr = [b[1] * d[2] - b[2] * d[1], b[2] * d[0] - b[0] * d[2], b[0] * d[1] - b[1] * d[0]];
    if (!n) { if (Math.hypot(...cr) > 1e-9) n = cr; continue; }
    if (Math.abs(cr[0] * 0 + n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) > 1e-9 * Math.hypot(...n) * Math.max(1, Math.hypot(...d))) return false;
  }
  return true;
}

function checkTransform(c, issues, id) {
  if (c.offset !== undefined && !isVec(c.offset, 3)) issues.push(issue('COLLIDER_TRANSFORM_INVALID', 'offset must be 3 finite numbers.', { id, field: 'offset' }));
  if (c.rotation !== undefined && (!isVec(c.rotation, 4) || Math.hypot(...c.rotation) < 1e-6)) issues.push(issue('COLLIDER_TRANSFORM_INVALID', 'rotation must be a non-zero finite xyzw quaternion.', { id, field: 'rotation' }));
}

export function validateCollider(c, ownerMode) {
  if (!isObj(c)) return fail('COLLIDER_NOT_OBJECT', 'Collider must be a plain object.');
  const issues = [];
  if (typeof c.id !== 'string' || !c.id.trim() || c.id.length > 128) issues.push(issue('COLLIDER_ID_INVALID', 'Collider id must be a non-empty string <= 128 chars.'));
  if (c.bodyId !== undefined && (typeof c.bodyId !== 'string' || !c.bodyId)) issues.push(issue('COLLIDER_BODY_INVALID', 'bodyId must be a non-empty string.', { id: c.id }));
  checkTransform(c, issues, c.id);
  checkLayerMask(c, issues);
  for (const key of ['sensor', 'ccd']) if (c[key] !== undefined && typeof c[key] !== 'boolean') issues.push(issue('COLLIDER_FLAG_INVALID', `${key} must be boolean.`, { id: c.id, field: key }));
  for (const [key, lo, hi] of [['friction', 0, 10], ['restitution', 0, 1]]) {
    if (c[key] !== undefined && (!isNum(c[key]) || c[key] < lo || c[key] > hi)) issues.push(issue('COLLIDER_MATERIAL_INVALID', `${key} must be in [${lo}, ${hi}].`, { id: c.id, field: key }));
  }
  checkShape(c, issues, 0, ownerMode);
  return issues.some((i) => i.severity === 'error') ? failResult(issues) : okResult(c);
}

function normalize(c) {
  const out = { layer: DEFAULT_LAYER, mask: DEFAULT_MASK, sensor: false, ccd: false, offset: [0, 0, 0], rotation: [0, 0, 0, 1], ...structuredClone(c) };
  const l = Math.hypot(...out.rotation);
  out.rotation = out.rotation.map((v) => v / l);
  return out;
}

function bodyMode(doc, bodyId) {
  if (bodyId === undefined) return undefined;
  const b = (doc.bodies ?? []).find((x) => x.id === bodyId);
  return b ? (b.mode ?? b.motion ?? 'dynamic') : null;
}

function list(doc) { return Array.isArray(doc?.colliders) ? doc.colliders : []; }
function withColliders(doc, colliders) { return { ...structuredClone(doc), colliders }; }

// ---------- pure edit ops ----------

export function addCollider(doc, args = {}) {
  if (!isObj(doc)) return fail('PHYS_DOC_INVALID', 'Scene document must be an object.');
  const collider = args.collider;
  if (!isObj(collider)) return fail('COLLIDER_NOT_OBJECT', 'args.collider must be an object.');
  const mode = bodyMode(doc, collider.bodyId);
  if (mode === null) return fail('COLLIDER_BODY_MISSING', `Body "${collider.bodyId}" does not exist.`, { id: collider.id });
  const v = validateCollider(collider, mode);
  if (!v.ok) return v;
  if (list(doc).some((x) => x.id === collider.id)) return fail('COLLIDER_DUP_ID', `Collider "${collider.id}" already exists.`, { id: collider.id });
  return okResult(withColliders(doc, [...structuredClone(list(doc)), normalize(collider)]));
}

export function updateCollider(doc, args = {}) {
  if (!isObj(doc)) return fail('PHYS_DOC_INVALID', 'Scene document must be an object.');
  const idx = list(doc).findIndex((x) => x.id === args.id);
  if (idx < 0) return fail('COLLIDER_NOT_FOUND', `Collider "${String(args.id)}" not found.`, { id: args.id });
  if (!isObj(args.patch) || args.patch.id !== undefined && args.patch.id !== args.id) return fail('COLLIDER_PATCH_INVALID', 'patch must be an object and cannot change id.', { id: args.id });
  const next = { ...list(doc)[idx], ...structuredClone(args.patch) };
  const mode = bodyMode(doc, next.bodyId);
  if (mode === null) return fail('COLLIDER_BODY_MISSING', `Body "${next.bodyId}" does not exist.`, { id: args.id });
  const v = validateCollider(next, mode);
  if (!v.ok) return v;
  const all = structuredClone(list(doc));
  all[idx] = normalize(next);
  return okResult(withColliders(doc, all));
}

export function removeCollider(doc, args = {}) {
  if (!isObj(doc)) return fail('PHYS_DOC_INVALID', 'Scene document must be an object.');
  if (!list(doc).some((x) => x.id === args.id)) return fail('COLLIDER_NOT_FOUND', `Collider "${String(args.id)}" not found.`, { id: args.id });
  return okResult(withColliders(doc, structuredClone(list(doc)).filter((x) => x.id !== args.id)));
}

export function setColliderFilter(doc, args = {}) {
  const patch = {};
  for (const k of ['layer', 'mask', 'sensor', 'ccd']) if (args[k] !== undefined) patch[k] = args[k];
  return updateCollider(doc, { id: args.id, patch });
}

// ---------- whole-scene check (used before simulation and on body-mode changes) ----------

export function hasConcaveCollider(doc, bodyId) {
  const concave = (c) => c.shape === 'triangleMesh' || (c.shape === 'compound' && (c.children ?? []).some(concave));
  return list(doc).some((c) => c.bodyId === bodyId && concave(c));
}

export function validateColliders(doc) {
  const issues = [];
  const seen = new Set();
  for (const c of list(doc)) {
    if (seen.has(c.id)) issues.push(issue('COLLIDER_DUP_ID', `Duplicate collider id "${c.id}".`, { id: c.id }));
    seen.add(c.id);
    const mode = bodyMode(doc, c.bodyId);
    if (mode === null) { issues.push(issue('COLLIDER_BODY_MISSING', `Body "${c.bodyId}" does not exist.`, { id: c.id })); continue; }
    const v = validateCollider(c, mode);
    if (!v.ok) issues.push(...v.issues);
  }
  return issues.some((i) => i.severity === 'error') ? failResult(issues) : okResult(doc);
}

// ---------- layers & masks ----------

export function canCollide(a, b) {
  const la = a.layer ?? DEFAULT_LAYER, lb = b.layer ?? DEFAULT_LAYER;
  const ma = a.mask ?? DEFAULT_MASK, mb = b.mask ?? DEFAULT_MASK;
  return ((la & mb) !== 0) && ((lb & ma) !== 0);
}

// ---------- bounds & proxies ----------

function shapePoints(c) {
  switch (c.shape) {
    case 'box': { const [x, y, z] = c.halfExtents; const p = []; for (const a of [-x, x]) for (const b of [-y, y]) for (const d of [-z, z]) p.push([a, b, d]); return p; }
    case 'sphere': return [[-c.radius, -c.radius, -c.radius], [c.radius, c.radius, c.radius]];
    case 'capsule': { const h = c.height / 2 + c.radius; return [[-c.radius, -h, -c.radius], [c.radius, h, c.radius]]; }
    case 'cylinder': { const h = c.height / 2; return [[-c.radius, -h, -c.radius], [c.radius, h, c.radius]]; }
    case 'convexHull': return c.points;
    case 'triangleMesh': return c.vertices;
    case 'compound': return c.children.flatMap((ch) => {
      const q = normQ(ch.rotation), o = ch.offset ?? [0, 0, 0];
      return shapePoints(ch).map((p) => { const r = rotateVec(q, p); return [r[0] + o[0], r[1] + o[1], r[2] + o[2]]; });
    });
    default: return [[0, 0, 0]];
  }
}
const normQ = (q) => { if (!q) return [0, 0, 0, 1]; const l = Math.hypot(...q); return q.map((v) => v / l); };

/** World AABB of a collider given the body pose ({position, rotation}). Rotated primitives use their rotated box bounds. */
export function colliderBounds(c, pose = {}) {
  const bq = normQ(pose.rotation), bp = pose.position ?? [0, 0, 0];
  const cq = normQ(c.rotation), co = c.offset ?? [0, 0, 0];
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of shapePoints(c)) {
    const l = rotateVec(cq, p);
    const w = rotateVec(bq, [l[0] + co[0], l[1] + co[1], l[2] + co[2]]);
    for (let i = 0; i < 3; i++) { const v = w[i] + bp[i]; if (v < min[i]) min[i] = v; if (v > max[i]) max[i] = v; }
  }
  return { min, max };
}

const overlapAabb = (a, b) => [0, 1, 2].every((i) => a.min[i] <= b.max[i] && b.min[i] <= a.max[i]);

function proxyOf(c, pose) {
  const aabb = colliderBounds(c, pose);
  if (c.shape === 'sphere') {
    const centre = [0, 1, 2].map((i) => (aabb.min[i] + aabb.max[i]) / 2);
    return { kind: 'sphere', centre, radius: c.radius, aabb };
  }
  return { kind: 'aabb', aabb };
}

function sphereAabb(s, box) {
  let d2 = 0;
  for (let i = 0; i < 3; i++) { const v = Math.max(box.min[i], Math.min(s.centre[i], box.max[i])) - s.centre[i]; d2 += v * v; }
  return d2 <= s.radius * s.radius;
}

function proxiesOverlap(a, b) {
  if (a.kind === 'sphere' && b.kind === 'sphere') {
    return Math.hypot(a.centre[0] - b.centre[0], a.centre[1] - b.centre[1], a.centre[2] - b.centre[2]) <= a.radius + b.radius;
  }
  if (a.kind === 'sphere') return sphereAabb(a, b.aabb);
  if (b.kind === 'sphere') return sphereAabb(b, a.aabb);
  return overlapAabb(a.aabb, b.aabb);
}

// ---------- contact reporting ----------

/**
 * Report contact pairs between colliders. `bodies` maps bodyId -> {position, rotation}.
 * Pairs on the same body never contact. Sensor pairs are reported as kind "trigger" (no response).
 * Overlap is exact for sphere/sphere and sphere/box-bounds; other shapes use rotated bounds (conservative).
 * With `previous` (an earlier report's pair keys) enter/stay/exit events are produced.
 */
export function reportContacts(colliders, bodies = {}, previous = []) {
  const items = [...colliders].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((c) => ({ c, p: proxyOf(c, bodies[c.bodyId]) }));
  const pairs = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (a.c.bodyId !== undefined && a.c.bodyId === b.c.bodyId) continue;
      if (!canCollide(a.c, b.c)) continue;
      if (!proxiesOverlap(a.p, b.p)) continue;
      pairs.push({ a: a.c.id, b: b.c.id, kind: a.c.sensor || b.c.sensor ? 'trigger' : 'contact' });
    }
  }
  const prev = new Set(previous.map((p) => `${p.a}|${p.b}`));
  const now = new Set(pairs.map((p) => `${p.a}|${p.b}`));
  const events = [];
  for (const p of pairs) events.push({ ...p, event: prev.has(`${p.a}|${p.b}`) ? 'stay' : 'enter' });
  for (const k of prev) if (!now.has(k)) { const [a, b] = k.split('|'); events.push({ a, b, kind: 'contact', event: 'exit' }); }
  return { pairs, events };
}

// ---------- CCD sweep ----------

/**
 * Sweep a sphere of `radius` from `from` to `to` against collider bounds (ray vs. bounds expanded by radius).
 * Returns { hit, t, point, collider, tunneling } where t is the first fraction in [0,1].
 * `tunneling` is true when the discrete end pose misses the collider although the path crossed it.
 */
export function ccdSweepCheck(args, colliders, bodies = {}) {
  const { from, to, radius = 0 } = args ?? {};
  if (!isVec(from, 3) || !isVec(to, 3) || !isNum(radius) || radius < 0) return fail('CCD_ARGS_INVALID', 'from/to must be finite vec3 and radius >= 0.');
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  let best = null;
  for (const c of colliders) {
    if (c.sensor) continue;
    if (args.layer !== undefined && !canCollide({ layer: args.layer, mask: args.mask }, c)) continue;
    const b = colliderBounds(c, bodies[c.bodyId]);
    let t0 = 0, t1 = 1, ok = true;
    for (let i = 0; i < 3 && ok; i++) {
      const lo = b.min[i] - radius, hi = b.max[i] + radius;
      if (Math.abs(d[i]) < 1e-12) { if (from[i] < lo || from[i] > hi) ok = false; continue; }
      let ta = (lo - from[i]) / d[i], tb = (hi - from[i]) / d[i];
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) ok = false;
    }
    if (!ok) continue;
    const endInside = [0, 1, 2].every((i) => to[i] >= b.min[i] - radius && to[i] <= b.max[i] + radius);
    if (!best || t0 < best.t) best = { t: t0, collider: c.id, tunneling: !endInside };
  }
  if (!best) return okResult({ hit: false, t: 1, point: [...to], collider: null, tunneling: false });
  return okResult({ hit: true, t: best.t, point: [0, 1, 2].map((i) => from[i] + d[i] * best.t), collider: best.collider, tunneling: best.tunneling });
}
