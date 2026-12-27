// Contact geometry for the live rigid world: rounded points/segments and convex polytopes, plus
// static triangle meshes. Every query is pure and ordered, so a run replays exactly.
export const NARROW_LIMITS = Object.freeze({ hullPoints: 32, meshTriangles: 20000 });

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const neg = (a) => [-a[0], -a[1], -a[2]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null; };

/** Rotation matrix (row major, 9 numbers) of an xyzw quaternion. */
export function quatMatrix([x, y, z, w]) {
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}
const turn = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

// ---------- polytopes ----------

/** Outward faces and edges (each with its two face normals) of loops wound counter-clockwise from outside. */
function polytope(verts, loops) {
  const normals = loops.map((l) => {
    const n = [0, 0, 0]; // Newell: steady for near-collinear corners
    l.forEach((id, i) => { const a = verts[id], b = verts[l[(i + 1) % l.length]]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); });
    return unit(n);
  });
  const open = new Map(), edges = [];
  loops.forEach((l, f) => l.forEach((a, i) => {
    const b = l[(i + 1) % l.length], twin = open.get(`${b}:${a}`);
    if (twin === undefined) open.set(`${a}:${b}`, f);
    else edges.push([b, a, twin, f]);
  }));
  return { verts, loops, normals, edges };
}

function boxPolytope([x, y, z]) {
  const v = [];
  for (let i = 0; i < 8; i++) v.push([i & 1 ? x : -x, i & 2 ? y : -y, i & 4 ? z : -z]);
  return polytope(v, [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]);
}

function cylinderPolytope(radius, half, sides = 20) {
  const v = [], top = [], bottom = [], loops = [];
  for (let i = 0; i < sides; i++) {
    const a = 2 * Math.PI * i / sides, x = Math.cos(a) * radius, z = Math.sin(a) * radius;
    v.push([x, -half, z], [x, half, z]);
    bottom.push(2 * i); top.unshift(2 * i + 1);
    const n = 2 * ((i + 1) % sides);
    loops.push([2 * i, 2 * i + 1, n + 1, n]);
  }
  return polytope(v, [...loops, top, bottom]);
}

/** Convex hull of a small point set, coplanar triangles merged. Returns null when the points have no volume. */
export function hullPolytope(points) {
  const span = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k])));
  const size = Math.max(...span), eps = size * 1e-5;
  const pts = [];
  for (const p of points) if (!pts.some((q) => Math.hypot(...sub(p, q)) <= eps * 4)) pts.push([...p]);
  if (pts.length < 4) return null;
  // shortcut: O(n^4) face search, fine up to NARROW_LIMITS.hullPoints; use quickhull for more points
  const loops = [], planes = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) for (let k = j + 1; k < pts.length; k++) {
    const n0 = cross(sub(pts[j], pts[i]), sub(pts[k], pts[i]));
    if (Math.hypot(...n0) < size * size * 1e-6) continue;
    let n = unit(n0), above = false, below = false;
    for (const p of pts) { const d = dot(n, sub(p, pts[i])); if (d > eps) above = true; else if (d < -eps) below = true; if (above && below) break; }
    if (above === below) continue;
    if (above) n = neg(n);
    const d = dot(n, pts[i]);
    if (planes.some((p) => dot(p.n, n) > 1 - 1e-7 && Math.abs(p.d - d) <= eps * 2)) continue;
    planes.push({ n, d });
    const on = pts.map((p, id) => id).filter((id) => Math.abs(dot(n, pts[id]) - d) <= eps);
    const c = on.reduce((s, id) => add(s, pts[id], 1 / on.length), [0, 0, 0]);
    const u = unit(sub(pts[on[0]], c)), w = cross(n, u);
    const angle = (id) => Math.atan2(dot(sub(pts[id], c), w), dot(sub(pts[id], c), u));
    loops.push(on.sort((a, b) => angle(a) - angle(b)));
  }
  if (loops.length < 4) return null;
  const poly = polytope(pts, loops);
  return poly.normals.every(Boolean) && poly.edges.length ? poly : null;
}

/** Up to `limit` extreme points of a cloud, spread evenly over all directions. */
export function extremePoints(points, limit = NARROW_LIMITS.hullPoints) {
  const best = new Set(), dirs = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (Math.abs(x) + Math.abs(y) + Math.abs(z) === 3 || Math.abs(x) + Math.abs(y) + Math.abs(z) === 1) dirs.push([x, y, z]);
  for (let i = 0; i < 48; i++) { const y = 1 - 2 * (i + 0.5) / 48, r = Math.sqrt(1 - y * y), a = i * 2.399963229728653; dirs.push([Math.cos(a) * r, y, Math.sin(a) * r]); }
  for (const d of dirs) {
    let top = -Infinity, id = 0;
    for (let i = 0; i < points.length; i++) { const v = dot(points[i], d); if (v > top + 1e-9) { top = v; id = i; } }
    best.add(id);
    if (best.size >= limit) break;
  }
  return [...best].map((i) => points[i]);
}

/** Volume and centroid of a closed polytope. */
export function polytopeMass({ verts, loops }) {
  let volume = 0;
  const c = [0, 0, 0];
  for (const l of loops) for (let i = 2; i < l.length; i++) {
    const a = verts[l[0]], b = verts[l[i - 1]], d = verts[l[i]], v = dot(a, cross(b, d)) / 6;
    volume += v;
    for (let k = 0; k < 3; k++) c[k] += v * (a[k] + b[k] + d[k]) / 4;
  }
  return { volume, centroid: volume > 0 ? c.map((x) => x / volume) : [0, 0, 0] };
}

// ---------- static triangle meshes ----------

/** World-space triangles as thin prisms behind their surface, in a grid over x and z. */
function meshSurface(body) {
  const { positions, indices } = body.mesh, m = quatMatrix(body.rotation), tris = [];
  const point = (i) => add(turn(m, [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]]), body.position);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < indices.length; i += 3) {
    const v = [point(indices[i]), point(indices[i + 1]), point(indices[i + 2])], n = unit(cross(sub(v[1], v[0]), sub(v[2], v[0])));
    if (!n) continue;
    const lo = [0, 1, 2].map((k) => Math.min(v[0][k], v[1][k], v[2][k])), hi = [0, 1, 2].map((k) => Math.max(v[0][k], v[1][k], v[2][k]));
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], lo[k]); max[k] = Math.max(max[k], hi[k]); }
    tris.push({ v, n, lo, hi, poly: null });
  }
  const thick = Math.max(1e-4, Math.hypot(...sub(max, min)) * 0.02);
  const cells = Math.max(1, Math.min(64, Math.ceil(Math.sqrt(tris.length)))), grid = new Map();
  const cell = (k, x) => Math.max(0, Math.min(cells - 1, Math.floor((x - min[k]) / (max[k] - min[k] || 1) * cells)));
  tris.forEach((t, id) => {
    for (let x = cell(0, t.lo[0]); x <= cell(0, t.hi[0]); x++) for (let z = cell(2, t.lo[2]); z <= cell(2, t.hi[2]); z++) {
      const key = x * cells + z;
      if (grid.has(key)) grid.get(key).push(id); else grid.set(key, [id]);
    }
  });
  return { min, max, query(lo, hi) {
    const ids = new Set();
    for (let x = cell(0, lo[0]); x <= cell(0, hi[0]); x++) for (let z = cell(2, lo[2]); z <= cell(2, hi[2]); z++) {
      for (const id of grid.get(x * cells + z) ?? []) { const t = tris[id]; if ([0, 1, 2].every((k) => t.lo[k] <= hi[k] && lo[k] <= t.hi[k])) ids.add(id); }
    }
    return [...ids].sort((a, b) => a - b).map((id) => {
      const t = tris[id];
      t.poly ??= polytope([...t.v, ...t.v.map((p) => add(p, t.n, -thick))], [[0, 1, 2], [3, 5, 4], [0, 3, 4, 1], [1, 4, 5, 2], [2, 5, 3, 0]]);
      return { id, n: t.n, poly: t.poly };
    });
  } };
}

// ---------- shapes in world space ----------

const shapes = new WeakMap();
function local(body) {
  let s = shapes.get(body);
  if (s) return s;
  if (body.shape === 'sphere') s = { radius: body.radius };
  else if (body.shape === 'capsule') s = { radius: body.radius, half: body.halfHeight };
  else if (body.shape === 'triangleMesh') s = { surface: meshSurface(body) };
  else if (body.shape === 'cylinder') s = { poly: cylinderPolytope(body.radius, body.halfHeight) };
  else if (body.shape === 'convexHull') s = { poly: hullPolytope(body.points) };
  else s = { poly: boxPolytope(body.halfExtents) };
  shapes.set(body, s);
  return s;
}

/** Where a body's surface is now. Rebuild after it moves. */
export function place(body) {
  const s = local(body);
  if (s.surface) return { surface: s.surface, min: s.surface.min, max: s.surface.max, center: body.position };
  const m = quatMatrix(body.rotation), c = body.position;
  if (s.poly) {
    const verts = s.poly.verts.map((v) => add(turn(m, v), c));
    const min = [...verts[0]], max = [...verts[0]];
    for (const v of verts) for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
    return { center: c, min, max, poly: { verts, loops: s.poly.loops, edges: s.poly.edges, normals: s.poly.normals.map((n) => turn(m, n)) } };
  }
  const axis = turn(m, [0, s.half ?? 0, 0]), a = sub(c, axis), b = add(c, axis);
  return { center: c, a, b, radius: s.radius, point: !s.half,
    min: [0, 1, 2].map((k) => Math.min(a[k], b[k]) - s.radius), max: [0, 1, 2].map((k) => Math.max(a[k], b[k]) + s.radius) };
}

export function localPolytope(body) { return local(body).poly ?? null; }

// ---------- pair tests: contacts carry the normal from A to B; depth < 0 is a gap within `margin` ----------

function closestOnSegments(p, q, r, s) {
  const d1 = sub(q, p), d2 = sub(s, r), w = sub(p, r), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, w);
  const clamp = (x) => Math.max(0, Math.min(1, x));
  let t = 0, u = 0;
  if (a <= 1e-12) u = e <= 1e-12 ? 0 : clamp(f / e);
  else {
    const c = dot(d1, w);
    if (e <= 1e-12) t = clamp(-c / a);
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      t = den > 1e-12 * a * e ? clamp((b * f - c * e) / den) : 0.5;
      u = (b * t + f) / e;
      if (u < 0) { u = 0; t = clamp(-c / a); } else if (u > 1) { u = 1; t = clamp((b - c) / a); }
    }
  }
  return [add(p, d1, t), add(r, d2, u)];
}

/** Signed distance from a point to a polytope: {d, n (outward), q (surface point)}. */
function pointPolytope(p, poly) {
  let top = -Infinity, face = 0;
  for (let f = 0; f < poly.loops.length; f++) { const d = dot(poly.normals[f], sub(p, poly.verts[poly.loops[f][0]])); if (d > top) { top = d; face = f; } }
  if (top <= 0) return { d: top, n: poly.normals[face], q: add(p, poly.normals[face], -top) };
  let best = null;
  for (let f = 0; f < poly.loops.length; f++) {
    const n = poly.normals[f], loop = poly.loops[f], h = dot(n, sub(p, poly.verts[loop[0]]));
    if (h < 0) continue;
    const on = add(p, n, -h);
    let q = on, inside = true;
    for (let i = 0; i < loop.length; i++) {
      const a = poly.verts[loop[i]], b = poly.verts[loop[(i + 1) % loop.length]];
      if (dot(cross(n, sub(b, a)), sub(on, a)) < 0) {
        const e = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(on, a), e) / dot(e, e))), c = add(a, e, t);
        if (inside || Math.hypot(...sub(on, c)) < Math.hypot(...sub(on, q))) q = c;
        inside = false;
      }
    }
    const d = Math.hypot(...sub(p, q));
    if (!best || d < best.d) best = { d, q, n };
  }
  return { d: best.d, n: best.d > 1e-9 ? unit(sub(p, best.q)) : best.n, q: best.q };
}

function roundRound(A, B, margin) {
  const hit = (p, q) => {
    const d = sub(q, p), len = Math.hypot(...d), depth = A.radius + B.radius - len;
    if (depth <= -margin) return null;
    const n = len > 1e-9 ? d.map((v) => v / len) : [0, 1, 0];
    return { normal: n, depth, point: add(p, n, A.radius - depth / 2) };
  };
  const [p, q] = closestOnSegments(A.a, A.b, B.a, B.b), out = [hit(p, q)];
  if (!A.point && !B.point) { // two capsules lying along each other need both ends held
    const u = unit(sub(A.b, A.a)), v = unit(sub(B.b, B.a));
    if (u && v && Math.abs(dot(u, v)) > 0.995) for (const end of [A.a, A.b]) { const [x, y] = closestOnSegments(end, end, B.a, B.b); if (Math.hypot(...sub(x, p)) > A.radius * 0.1) out.push(hit(x, y)); }
  }
  return out.filter(Boolean);
}

/** Polytope P against a rounded body R; normals point P -> R. */
function polyRound(P, R, margin) {
  const out = [];
  const hit = (p) => { const { d, n, q } = pointPolytope(p, P), depth = R.radius - d; if (depth > -margin) out.push({ normal: n, depth, point: add(q, n, -depth / 2) }); };
  if (R.point) { hit(R.a); return out; }
  let lo = 0, hi = 1;
  const at = (t) => add(R.a, sub(R.b, R.a), t);
  for (let i = 0; i < 24; i++) { const x = lo + (hi - lo) / 3, y = hi - (hi - lo) / 3; if (pointPolytope(at(x), P).d <= pointPolytope(at(y), P).d) hi = y; else lo = x; }
  const t = (lo + hi) / 2;
  hit(R.a); hit(R.b);
  if (t > 0.05 && t < 0.95) hit(at(t));
  return out;
}

/** Keep at most four points that still hold the patch flat. */
function thin(points) {
  if (points.length <= 4) return points;
  const pick = (score) => points.reduce((m, p) => (score(p) > score(m) ? p : m), points[0]);
  const a = pick((p) => p.depth), b = pick((p) => Math.hypot(...sub(p.point, a.point)));
  const side = (p) => dot(cross(sub(b.point, a.point), sub(p.point, a.point)), a.normal);
  return [...new Set([a, b, pick(side), pick((p) => -side(p))])];
}

function faceContacts(ref, inc, f, flip, margin) {
  const n = ref.normals[f], loop = ref.loops[f], origin = ref.verts[loop[0]];
  let low = Infinity, g = 0;
  for (let i = 0; i < inc.loops.length; i++) { const d = dot(inc.normals[i], n); if (d < low - 1e-9) { low = d; g = i; } }
  let patch = inc.loops[g].map((i) => inc.verts[i]);
  for (let i = 0; i < loop.length && patch.length; i++) {
    const a = ref.verts[loop[i]], out = cross(sub(ref.verts[loop[(i + 1) % loop.length]], a), n), next = [];
    for (let j = 0; j < patch.length; j++) {
      const p = patch[j], q = patch[(j + 1) % patch.length], dp = dot(out, sub(p, a)), dq = dot(out, sub(q, a));
      if (dp <= 0) next.push(p);
      if (dp * dq < 0) next.push(add(p, sub(q, p), dp / (dp - dq)));
    }
    patch = next;
  }
  const normal = flip ? neg(n) : n;
  return thin(patch.map((p) => { const depth = -dot(n, sub(p, origin)); return { normal, depth, point: add(p, n, depth / 2) }; }).filter((c) => c.depth > -margin));
}

/** Separating-axis test with a clipped face patch or one edge-edge point. `top` limits a terrain triangle to its own face. */
function polyPoly(A, B, margin, top = -1) {
  const gap = (P, Q, f) => { const n = P.normals[f], o = P.verts[P.loops[f][0]]; let low = Infinity; for (const v of Q.verts) { const d = n[0] * (v[0] - o[0]) + n[1] * (v[1] - o[1]) + n[2] * (v[2] - o[2]); if (d < low) low = d; } return low; };
  let sa = -Infinity, fa = -1, sb = -Infinity, fb = -1;
  for (let f = 0; f < A.loops.length; f++) {
    const s = gap(A, B, f);
    if (s >= margin) return [];
    if (s > sa + 1e-7 && (top < 0 || f === top)) { sa = s; fa = f; }
  }
  for (let f = 0; f < B.loops.length; f++) {
    const s = gap(B, A, f);
    if (s >= margin) return [];
    if (s > sb + 1e-7 && (top < 0 || dot(B.normals[f], A.normals[top]) < -0.2)) { sb = s; fb = f; }
  }
  let se = -Infinity, edge = null;
  // Everything about B's edges that does not depend on A's edge, worked out once.
  const others = B.edges.map(([k, l, h, m]) => { const c = neg(B.normals[h]), d = neg(B.normals[m]); return { k, l, c, d, dc: cross(d, c) }; });
  for (const [i, j, f, g] of A.edges) {
    if (top >= 0 && f !== top && g !== top) continue;
    const a = A.normals[f], b = A.normals[g], ea = sub(A.verts[j], A.verts[i]), ba = cross(b, a);
    for (const { k, l, c, d, dc } of others) {
      const cba = dot(c, ba), dba = dot(d, ba);
      if (cba * dba >= 0) continue;
      const adc = dot(a, dc), bdc = dot(b, dc);
      if (adc * bdc >= 0 || cba * bdc <= 0) continue; // the arcs miss: not a face of the Minkowski sum
      const eb = sub(B.verts[l], B.verts[k]), x = cross(ea, eb), len = Math.hypot(...x);
      if (len < 1e-4 * Math.hypot(...ea) * Math.hypot(...eb)) continue;
      let n = x.map((v) => v / len);
      if (dot(n, add(a, b)) < 0) n = neg(n);
      const s = dot(n, sub(B.verts[k], A.verts[i]));
      if (s >= margin) return [];
      if (s > se + 1e-7) { se = s; edge = { n, p: [A.verts[i], A.verts[j], B.verts[k], B.verts[l]] }; }
    }
  }
  const slack = 2e-3 * Math.min(1, Math.hypot(...sub(B.verts[0], B.verts[B.verts.length - 1])));
  if (edge && se > Math.max(sa, sb) + slack) {
    const [p, q] = closestOnSegments(...edge.p);
    return [{ normal: edge.n, depth: -se, point: add(p, sub(q, p), 0.5) }];
  }
  if (fa < 0 && fb < 0) return [];
  return sb > sa + slack ? faceContacts(B, A, fb, true, margin) : faceContacts(A, B, fa, false, margin);
}

const flipped = (list) => list.map((c) => ({ ...c, normal: neg(c.normal) }));

function meshContacts(M, B, margin) {
  const out = [];
  for (const { n, poly } of M.surface.query(B.min.map((v) => v - margin), B.max.map((v) => v + margin))) {
    const hits = B.poly ? polyPoly(poly, B.poly, margin, 0) : polyRound(poly, B, margin);
    for (const c of hits) if (dot(c.normal, n) > 0.2) out.push(c);
  }
  const groups = [];
  for (const c of out) { const g = groups.find((x) => dot(x[0].normal, c.normal) > 0.98); if (g) g.push(c); else groups.push([c]); }
  return groups.flatMap(thin);
}

/** Contacts between two placed shapes, normals from A to B. */
export function contactsBetween(A, B, margin = 0) {
  if (A.surface && B.surface) return [];
  if (A.surface) return meshContacts(A, B, margin);
  if (B.surface) return flipped(meshContacts(B, A, margin));
  if (A.poly && B.poly) return polyPoly(A.poly, B.poly, margin);
  if (A.poly) return polyRound(A.poly, B, margin);
  if (B.poly) return flipped(polyRound(B.poly, A, margin));
  return roundRound(A, B, margin);
}
