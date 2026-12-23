// Gap 8 particle collisions (G8.14) and particle interaction (G8.15).
// Colliders are static, solid and in the same space as pool positions. Fields besides {id, type, name, enabled}:
//   plane  {position, normal}            solid behind the plane
//   sphere {position, radius}
//   box    {position, extent, rotation}  extent = half sizes, rotation = XYZ Euler radians (three.js order)
//   mesh   {points}                      flat triangle list x,y,z,...; a two-sided shell, counter-clockwise = front
import { LIMITS, ident, num, vec } from './vfx-contract.mjs';

export const MAX_MESH_NUMBERS = 300000; // 33 333 triangles over all mesh colliders
const FIELDS = { plane: ['position', 'normal'], sphere: ['position', 'radius'], box: ['position', 'extent', 'rotation'], mesh: ['points'] };
const REST_SPEED = .5; // m/s: slower impacts settle; above one 1/60 s step of normal gravity
const HITS = 4; // contacts resolved per step; motion left after the last one is dropped, so nothing passes through

export function normalizeCollider(c) {
  if (c === null || typeof c !== 'object') throw new TypeError('Invalid collider.');
  const id = ident(c.id, 'collider');
  if (!Object.hasOwn(FIELDS, c.type)) throw new RangeError(`Collider ${id} has an unknown type.`);
  const stray = Object.keys(c).find(k => !['id', 'type', 'name', 'enabled', ...FIELDS[c.type]].includes(k));
  if (stray) throw new RangeError(`Collider ${id} does not take "${stray}".`);
  const out = { id, type: c.type, enabled: c.enabled !== false };
  if (c.name != null) out.name = String(c.name).slice(0, 80);
  if (c.type === 'mesh') {
    if (!Array.isArray(c.points) || !c.points.length || c.points.length % 9 || c.points.length > MAX_MESH_NUMBERS) throw new RangeError(`Collider ${id} takes whole triangles, up to ${MAX_MESH_NUMBERS / 9}.`);
    out.points = c.points.map(n => num(n, NaN, -1e4, 1e4, 'collider point'));
    return out;
  }
  out.position = vec(c.position, [0, 0, 0], 'collider position');
  if (c.type === 'plane') {
    const n = vec(c.normal, [0, 1, 0], 'collider normal'), l = Math.hypot(...n);
    if (l < 1e-6) throw new RangeError('Collider normal cannot be zero.');
    out.normal = n.map(x => x / l);
  } else if (c.type === 'sphere') out.radius = num(c.radius, 1, 1e-4, 1e4, 'collider radius');
  else {
    out.extent = vec(c.extent, [.5, .5, .5], 'collider extent', 1e-4, 1e4);
    out.rotation = vec(c.rotation, [0, 0, 0], 'collider rotation');
  }
  return out;
}

// Scene geometry to a plain mesh collider. index may be null; matrix is column-major (three.js Matrix4.elements).
export function meshCollider(id, positions, index = null, matrix = null) {
  const points = [], n = index ? index.length : positions.length / 3;
  for (let k = 0; k < n; k++) {
    const i = (index ? index[k] : k) * 3, x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (z === undefined) throw new RangeError('Invalid collider index.');
    if (matrix) for (let a = 0; a < 3; a++) points.push(matrix[a] * x + matrix[a + 4] * y + matrix[a + 8] * z + matrix[a + 12]);
    else points.push(x, y, z);
  }
  const { enabled, ...def } = normalizeCollider({ id, type: 'mesh', points });
  return def;
}

function eulerMatrix([x, y, z]) { // row-major; columns are the box axes
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
}

// Median-split bounding volume hierarchy, stored depth first: left child = node + 1, right child = link[node].
function buildTree(tri) {
  const n = tri.length / 9, order = Uint32Array.from({ length: n }, (_, i) => i), bounds = [], link = [], count = [];
  const centre = (t, a) => tri[t * 9 + a] + tri[t * 9 + a + 3] + tri[t * 9 + a + 6];
  const build = (start, end) => {
    const node = link.length, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], cl = [...lo], ch = [...hi];
    for (let k = start; k < end; k++) for (let a = 0; a < 3; a++) {
      const t = order[k], c = centre(t, a);
      for (let v = a; v < 9; v += 3) { lo[a] = Math.min(lo[a], tri[t * 9 + v]); hi[a] = Math.max(hi[a], tri[t * 9 + v]); }
      cl[a] = Math.min(cl[a], c); ch[a] = Math.max(ch[a], c);
    }
    bounds.push(...lo, ...hi); link.push(start); count.push(end - start);
    if (end - start <= 4) return;
    const size = ch.map((x, a) => x - cl[a]), axis = size.indexOf(Math.max(...size)), mid = (start + end) >> 1;
    order.subarray(start, end).sort((p, q) => centre(p, axis) - centre(q, axis) || p - q);
    count[node] = 0;
    build(start, mid);
    link[node] = link.length;
    build(mid, end);
  };
  if (n) build(0, n);
  const sorted = new Float64Array(tri.length);
  order.forEach((t, k) => { for (let v = 0; v < 9; v++) sorted[k * 9 + v] = tri[t * 9 + v]; });
  return { tri: sorted, bounds: Float64Array.from(bounds), link: Int32Array.from(link), count: Int32Array.from(count) };
}

export function createColliders(defs = []) {
  if (!Array.isArray(defs) || defs.length > LIMITS.colliders) throw new RangeError(`Colliders take at most ${LIMITS.colliders} entries.`);
  const all = defs.map(normalizeCollider);
  if (new Set(all.map(c => c.id)).size !== all.length) throw new RangeError('Collider ids must be unique.');
  const solids = all.filter(c => c.enabled && c.type !== 'mesh').map(c => (c.type === 'box' ? { ...c, m: eulerMatrix(c.rotation) } : c));
  const triangles = [], normals = [];
  if (all.reduce((n, c) => n + (c.points?.length ?? 0), 0) > MAX_MESH_NUMBERS) throw new RangeError(`Mesh colliders take up to ${MAX_MESH_NUMBERS / 9} triangles together.`);
  const area = (p, i) => {
    const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  };
  for (const c of all) if (c.type === 'mesh') {
    let used = 0;
    for (let i = 0; i < c.points.length; i += 9) if (Math.hypot(...area(c.points, i)) > 1e-12) {
      used++;
      if (c.enabled) for (let v = 0; v < 9; v++) triangles.push(c.points[i + v]);
    }
    if (!used) throw new RangeError(`Collider ${c.id} has no triangle with an area.`);
  }
  const { tri, bounds, link, count } = buildTree(triangles);
  for (let i = 0; i < tri.length; i += 9) { const n = area(tri, i), l = Math.hypot(...n); normals.push(n[0] / l, n[1] / l, n[2] / l); }

  const stack = new Int32Array(64);
  let work = 0;
  // Current sweep (p + d*t, radius R), its earliest hit (T, normal N) and how far to lift the contact (lift).
  let px, py, pz, dx, dy, dz, R, skin, T, nx, ny, nz, lift;
  // Nearest surface found by gap(): distance and direction towards the particle.
  let near, cx, cy, cz;

  const accept = (t, x, y, z, up) => { if (t < T || T > 1) { T = t; nx = x; ny = y; nz = z; lift = up + skin; } };
  const sweepSphere = (x, y, z, r) => {
    const mx = px - x, my = py - y, mz = pz - z, b = mx * dx + my * dy + mz * dz, c = mx * mx + my * my + mz * mz - r * r;
    if (!(b < 0)) return; // leaving
    if (c <= 0) { const l = Math.sqrt(c + r * r); return accept(0, mx / l, my / l, mz / l, r - l); }
    const a = dx * dx + dy * dy + dz * dz, disc = b * b - a * c;
    if (disc < 0) return;
    const t = (-b - Math.sqrt(disc)) / a;
    if (t <= 1) accept(t, (mx + dx * t) / r, (my + dy * t) / r, (mz + dz * t) / r, 0);
  };
  const sweepPlane = (c) => {
    const [x, y, z] = c.normal, s = planeGap(c), v = dx * x + dy * y + dz * z;
    if (v < 0 && s + v <= 0) accept(s > 0 ? -s / v : 0, x, y, z, s > 0 ? 0 : -s);
  };
  const planeGap = ({ position: q, normal: n }) => (px - q[0]) * n[0] + (py - q[1]) * n[1] + (pz - q[2]) * n[2] - R;
  // shortcut: a box grows by the particle radius with square corners, use a rounded box if large particles need exact corners
  const local = [0, 0, 0], dir = [0, 0, 0];
  const toLocal = ({ position: q, m }) => {
    for (let a = 0; a < 3; a++) {
      local[a] = m[a] * (px - q[0]) + m[a + 3] * (py - q[1]) + m[a + 6] * (pz - q[2]);
      dir[a] = m[a] * dx + m[a + 3] * dy + m[a + 6] * dz;
    }
  };
  const sweepBox = c => {
    toLocal(c);
    let enter = -Infinity, leave = 1, axis = 0;
    for (let a = 0; a < 3; a++) {
      const e = c.extent[a] + R, p = local[a], d = dir[a];
      if (d === 0) { if (Math.abs(p) >= e) return; continue; }
      const t0 = (-Math.sign(d) * e - p) / d, t1 = (Math.sign(d) * e - p) / d;
      if (t0 > enter) { enter = t0; axis = a; }
      leave = Math.min(leave, t1);
    }
    if (!(enter <= leave) || leave < 0) return;
    let up = 0;
    if (enter < 0) { // started inside: use the nearest face, and only when moving deeper
      up = Infinity;
      for (let a = 0; a < 3; a++) { const depth = c.extent[a] + R - Math.abs(local[a]); if (depth < up) { up = depth; axis = a; } }
      if (local[axis] * dir[axis] >= 0) return;
    }
    const s = enter < 0 ? Math.sign(local[axis]) : -Math.sign(dir[axis]), m = c.m;
    accept(Math.max(0, enter), m[axis] * s, m[axis + 3] * s, m[axis + 6] * s, up);
  };
  const inside = (i, x, y, z) => { // is the point, already on the plane, within the triangle?
    const X = normals[i / 3], Y = normals[i / 3 + 1], Z = normals[i / 3 + 2];
    for (let e = 0; e < 9; e += 3) {
      const a = i + e, b = i + (e + 3) % 9, ex = tri[b] - tri[a], ey = tri[b + 1] - tri[a + 1], ez = tri[b + 2] - tri[a + 2];
      const qx = x - tri[a], qy = y - tri[a + 1], qz = z - tri[a + 2];
      if ((ey * qz - ez * qy) * X + (ez * qx - ex * qz) * Y + (ex * qy - ey * qx) * Z < 0) return false;
    }
    return true;
  };
  const sweepTriangle = i => {
    work++;
    let X = normals[i / 3], Y = normals[i / 3 + 1], Z = normals[i / 3 + 2];
    let s = (px - tri[i]) * X + (py - tri[i + 1]) * Y + (pz - tri[i + 2]) * Z;
    if (s < 0) { s = -s; X = -X; Y = -Y; Z = -Z; }
    const v = dx * X + dy * Y + dz * Z;
    if (s > R && s + v > R) return;
    if (v < 0) {
      const t = s > R ? (R - s) / v : 0, k = s > R ? R : s;
      if (inside(i, px + dx * t - X * k, py + dy * t - Y * k, pz + dz * t - Z * k)) return accept(t, X, Y, Z, s > R ? 0 : R - s);
    }
    const dd = dx * dx + dy * dy + dz * dz;
    for (let e = 0; e < 9; e += 3) {
      const a = i + e, b = i + (e + 3) % 9, ex = tri[b] - tri[a], ey = tri[b + 1] - tri[a + 1], ez = tri[b + 2] - tri[a + 2];
      const mx = px - tri[a], my = py - tri[a + 1], mz = pz - tri[a + 2];
      sweepSphere(tri[a], tri[a + 1], tri[a + 2], R);
      const ee = ex * ex + ey * ey + ez * ez, me = mx * ex + my * ey + mz * ez, de = dx * ex + dy * ey + dz * ez, md = mx * dx + my * dy + mz * dz;
      const A = dd * ee - de * de, B = md * ee - me * de, C = (mx * mx + my * my + mz * mz - R * R) * ee - me * me;
      if (B >= 0 || A <= 1e-12 * dd * ee) continue; // leaving, or parallel (the corners cover that)
      const disc = B * B - A * C;
      if (disc < 0) continue;
      const t = Math.max(0, (-B - Math.sqrt(disc)) / A), u = (me + t * de) / ee;
      if (t > 1 || u < 0 || u > 1) continue;
      const hx = mx + dx * t - ex * u, hy = my + dy * t - ey * u, hz = mz + dz * t - ez * u, l = Math.hypot(hx, hy, hz);
      if (l > 0) accept(t, hx / l, hy / l, hz / l, Math.max(0, R - l));
    }
  };
  // Calls visit for each triangle whose grown box meets the segment p..p+d before the current hit.
  const walk = (grow, visit) => {
    if (!link.length) return;
    const ix = 1 / (dx || 1e-30), iy = 1 / (dy || 1e-30), iz = 1 / (dz || 1e-30);
    let top = 0; stack[top++] = 0;
    while (top) {
      const n = stack[--top], b = n * 6;
      const x0 = (bounds[b] - grow - px) * ix, x1 = (bounds[b + 3] + grow - px) * ix, y0 = (bounds[b + 1] - grow - py) * iy, y1 = (bounds[b + 4] + grow - py) * iy;
      const z0 = (bounds[b + 2] - grow - pz) * iz, z1 = (bounds[b + 5] + grow - pz) * iz;
      if (!(Math.max(0, Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)) <= Math.min(T, 1, Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)))) continue;
      if (count[n]) for (let k = 0; k < count[n]; k++) visit((link[n] + k) * 9);
      else { stack[top++] = link[n]; stack[top++] = n + 1; }
    }
  };
  const sweep = () => {
    T = 2;
    for (const c of solids) {
      if (c.type === 'plane') sweepPlane(c);
      else if (c.type === 'sphere') sweepSphere(...c.position, c.radius + R);
      else sweepBox(c);
    }
    walk(R + skin, sweepTriangle);
    return T <= 1;
  };
  const nearTriangle = i => {
    work++;
    const X = normals[i / 3], Y = normals[i / 3 + 1], Z = normals[i / 3 + 2];
    const s = (px - tri[i]) * X + (py - tri[i + 1]) * Y + (pz - tri[i + 2]) * Z, side = s < -R / 2 ? -1 : 1;
    const take = (l, x, y, z) => { if (l < near) { near = l; if (Math.abs(s) < R / 2) { x = X; y = Y; z = Z; } cx = x; cy = y; cz = z; } };
    if (Math.abs(s) >= near) return;
    if (inside(i, px - X * s, py - Y * s, pz - Z * s)) return take(Math.abs(s), X * side, Y * side, Z * side);
    for (let e = 0; e < 9; e += 3) {
      const a = i + e, b = i + (e + 3) % 9, ex = tri[b] - tri[a], ey = tri[b + 1] - tri[a + 1], ez = tri[b + 2] - tri[a + 2];
      const mx = px - tri[a], my = py - tri[a + 1], mz = pz - tri[a + 2], u = Math.min(1, Math.max(0, (mx * ex + my * ey + mz * ez) / (ex * ex + ey * ey + ez * ez)));
      const hx = mx - ex * u, hy = my - ey * u, hz = mz - ez * u, l = Math.hypot(hx, hy, hz);
      take(l, hx / (l || 1), hy / (l || 1), hz / (l || 1));
    }
  };
  const nearMesh = reach => {
    const x = dx, y = dy, z = dz;
    near = reach; T = 1; dx = dy = dz = 0;
    walk(reach, nearTriangle);
    dx = x; dy = y; dz = z;
    return near < reach;
  };
  // Contacts are always left exactly one skin above the surface, which is how a stuck particle is recognised
  // without hidden state, so simulation snapshots and seeking stay exact.
  const isRest = g => Math.abs(g - skin) < skin * .5;
  const resting = () => {
    for (const c of solids) {
      if (c.type === 'plane') { if (isRest(planeGap(c))) return true; }
      else if (c.type === 'sphere') { if (isRest(Math.hypot(px - c.position[0], py - c.position[1], pz - c.position[2]) - c.radius - R)) return true; }
      else {
        toLocal(c);
        if (isRest(Math.max(...local.map((x, a) => Math.abs(x) - c.extent[a] - R)))) return true;
      }
    }
    return nearMesh(R + skin * 1.5) && isRest(near - R);
  };

  // Returns the number of triangle tests done. pool.previous holds each particle's position before this step.
  function collide(pool, def, dt, emit) {
    const { enabled, response, restitution, friction, radius } = def.collision;
    work = 0;
    if (!enabled || !(solids.length || link.length)) return 0;
    const { position, previous, velocity } = pool;
    for (let i = pool.count - 1; i >= 0; i--) { // backwards: kill() moves an already handled particle into i
      const o = i * 3;
      px = previous[o]; py = previous[o + 1]; pz = previous[o + 2];
      dx = position[o] - px; dy = position[o + 1] - py; dz = position[o + 2] - pz;
      if (!Number.isFinite(px + py + pz + dx + dy + dz) || (dx === 0 && dy === 0 && dz === 0)) continue;
      // The skin must stay above Float32 rounding at far coordinates.
      skin = Math.max(1e-4, 4e-7 * Math.max(Math.abs(px), Math.abs(py), Math.abs(pz)));
      R = Math.max(radius, skin);
      if (response === 'stick' && resting()) {
        position[o] = px; position[o + 1] = py; position[o + 2] = pz;
        velocity.fill(0, o, o + 3);
        continue;
      }
      let moved = false;
      if (nearMesh(R)) { // born in the shell of a surface: start just above it
        const up = R - near + skin;
        px += cx * up; py += cy * up; pz += cz * up; moved = true;
      }
      let left = HITS, dead = false;
      while (left-- && sweep()) {
        const vn = velocity[o] * nx + velocity[o + 1] * ny + velocity[o + 2] * nz, dn = dx * nx + dy * ny + dz * nz;
        const slow = vn > -REST_SPEED, held = slow && T * -dn <= skin * 2 && lift === skin;
        px += dx * T + nx * lift; py += dy * T + ny * lift; pz += dz * T + nz * lift; moved = true;
        if (!held && emit) emit({ type: 'collide', index: i, position: [px, py, pz] });
        if (response === 'kill') { pool.kill(i); dead = true; break; }
        if (response === 'stick') { velocity.fill(0, o, o + 3); dx = dy = dz = 0; break; }
        const e = held ? 0 : restitution, rest = 1 - T;
        let keep = 1;
        if (vn < 0) { // Coulomb friction: the tangential change is limited by the normal change
          const tx = velocity[o] - nx * vn, ty = velocity[o + 1] - ny * vn, tz = velocity[o + 2] - nz * vn, l = Math.hypot(tx, ty, tz);
          keep = l > 0 ? Math.max(0, 1 + friction * (1 + e) * vn / l) : 0;
          velocity[o] = tx * keep - nx * vn * e; velocity[o + 1] = ty * keep - ny * vn * e; velocity[o + 2] = tz * keep - nz * vn * e;
        }
        const out = slow ? 0 : -dn * e; // slow particles end the step touching, so they can settle
        dx = ((dx - nx * dn) * keep + nx * out) * rest; dy = ((dy - ny * dn) * keep + ny * out) * rest; dz = ((dz - nz * dn) * keep + nz * out) * rest;
        if (!left) dx = dy = dz = 0;
      }
      if (moved && !dead) { position[o] = px + dx; position[o + 1] = py + dy; position[o + 2] = pz + dz; }
    }
    return work;
  }
  return { collide };
}

// ---- G8.15 interaction -------------------------------------------------------------------------------------
export const MAX_CHECKS = 256; // candidates looked at per particle, whatever the density
let scratch = 0, start, items, slot, cell;

// Mean push (1 - q) * separation and pull 4q(1 - q) * attraction over the neighbours found, q = distance / radius.
// Only velocities change, so the result does not depend on particle order. Returns the number of candidates checked.
export function interact(pool, def, dt) {
  const { enabled, radius, separation, attraction, neighbours } = def.interaction, n = pool.count, { position: p, velocity: v } = pool;
  if (!enabled || n < 2 || !(separation || attraction)) return 0;
  if (scratch < n) {
    scratch = Math.max(n, 256);
    start = new Uint32Array(2 ** Math.ceil(Math.log2(scratch * 2)) + 1);
    items = new Uint32Array(scratch); slot = new Uint32Array(scratch); cell = new Int32Array(scratch * 3);
  }
  const mask = start.length - 2, hash = (x, y, z) => { const h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791); return (h ^ (h >>> 15)) & mask; };
  start.fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) cell[i * 3 + a] = Math.floor(p[i * 3 + a] / radius);
    start[slot[i] = hash(cell[i * 3], cell[i * 3 + 1], cell[i * 3 + 2])]++;
  }
  for (let k = 1; k < start.length; k++) start[k] += start[k - 1];
  for (let i = n - 1; i >= 0; i--) items[--start[slot[i]]] = i; // counting sort; start[k]..start[k+1] is bucket k

  let checks = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 3, x = p[o], y = p[o + 1], z = p[o + 2];
    let ax = 0, ay = 0, az = 0, found = 0, budget = MAX_CHECKS;
    for (let k = 0; k < 27 && found < neighbours && budget > 0; k++) {
      const q = (k + 13) % 27; // own cell first
      const X = (cell[o] + q % 3 - 1) | 0, Y = (cell[o + 1] + (q / 3 | 0) % 3 - 1) | 0, Z = (cell[o + 2] + (q / 9 | 0) - 1) | 0;
      const h = hash(X, Y, Z), first = start[h], size = start[h + 1] - first;
      // Start at a different place per particle so a crowded cell does not always yield the same few neighbours.
      for (let s = 0; s < size && found < neighbours && budget > 0; s++) {
        const j = items[first + (i + s) % size], w = j * 3;
        budget--; checks++;
        if (j === i || cell[w] !== X || cell[w + 1] !== Y || cell[w + 2] !== Z) continue;
        const ex = x - p[w], ey = y - p[w + 1], ez = z - p[w + 2], d = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (!(d < radius)) continue;
        found++;
        if (d > radius * 1e-6) {
          const u = d / radius, f = (1 - u) * (separation - 4 * u * attraction) / d;
          ax += ex * f; ay += ey * f; az += ez * f;
        } else { // same spot: spread evenly over a sphere (golden angle), repeatable by index
          const c = 1 - 2 * (i + .5) / n, r = Math.sqrt(1 - c * c), g = i * 2.399963229728653;
          ax += r * Math.cos(g) * separation; ay += c * separation; az += r * Math.sin(g) * separation;
        }
      }
    }
    if (found) { const f = dt / found; v[o] += ax * f; v[o + 1] += ay * f; v[o + 2] += az * f; }
  }
  return checks;
}
