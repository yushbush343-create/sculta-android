// Gap 8 particle collisions (G8.14) and particle interaction (G8.15).
// Colliders are solid and in world space, like pool positions (vfx-sim keeps local emitters in world space too).
// Fields besides {id, type, name, enabled}:
//   plane  {position, normal}            solid behind the plane
//   sphere {position, radius}
//   box    {position, extent, rotation}  extent = half sizes, rotation = XYZ Euler radians (three.js order)
//   mesh   {points}                      flat triangle list x,y,z,...; a two-sided shell, counter-clockwise = front
//   any    {response, restitution, friction}  optional, each replaces the emitter's own collision setting
//   any    {motion: {keys: [[t, x, y, z, rx, ry, rz], ...], loop}}  absolute pose over effect time (mesh: applied to points)
import { LIMITS, ident, num, vec } from './vfx-contract.mjs';

export const MAX_MESH_NUMBERS = 300000; // 33 333 triangles over all mesh colliders
const FIELDS = { plane: ['position', 'normal'], sphere: ['position', 'radius'], box: ['position', 'extent', 'rotation'], mesh: ['points'] };
const COMMON = ['id', 'type', 'name', 'enabled', 'response', 'restitution', 'friction', 'motion'];
const RESPONSES = ['bounce', 'stick', 'kill'];
const REST_SPEED = .5; // m/s: slower impacts settle; above one 1/60 s step of normal gravity
const HITS = 4; // contacts resolved per step; motion left after the last one is dropped, so nothing passes through

export function normalizeCollider(c) {
  if (c === null || typeof c !== 'object') throw new TypeError('Invalid collider.');
  const id = ident(c.id, 'collider');
  if (!Object.hasOwn(FIELDS, c.type)) throw new RangeError(`Collider ${id} has an unknown type.`);
  const stray = Object.keys(c).find(k => ![...COMMON, ...FIELDS[c.type]].includes(k));
  if (stray) throw new RangeError(`Collider ${id} does not take "${stray}".`);
  const out = { id, type: c.type, enabled: c.enabled !== false };
  if (c.name != null) out.name = String(c.name).slice(0, 80);
  if (c.response != null) {
    if (!RESPONSES.includes(c.response)) throw new RangeError(`Collider ${id} has an unknown response.`);
    out.response = c.response;
  }
  for (const key of ['restitution', 'friction']) if (c[key] != null) out[key] = num(c[key], 0, 0, 1, `collider ${key}`);
  if (c.motion != null) {
    const { keys, loop } = c.motion;
    if (!Array.isArray(keys) || keys.length < 2 || keys.length > 64) throw new RangeError(`Collider ${id} motion takes 2 to 64 keys.`);
    out.motion = { keys: keys.map(k => vec(k, [0, 0, 0, 0, 0, 0, 0], 'collider motion key')), loop: loop !== false };
    if (out.motion.keys[0][0] !== 0 || out.motion.keys.some((k, i) => i && k[0] <= out.motion.keys[i - 1][0])) throw new RangeError(`Collider ${id} motion times must rise from 0.`);
  }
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

// Merges nearby vertices until the shell has at most `max` triangles. The error is about one cell.
function simplify(points, max) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], n = points.length / 3, slot = new Uint32Array(n);
  for (let i = 0; i < points.length; i++) { const a = i % 3; if (points[i] < lo[a]) lo[a] = points[i]; if (points[i] > hi[a]) hi[a] = points[i]; }
  const size = Math.max(...hi.map((x, a) => x - lo[a]));
  for (let cell = size / Math.min(1e5, Math.sqrt(max));;) {
    const cells = new Map(), sums = [];
    for (let v = 0, o = 0; v < n; v++, o += 3) {
      const key = ((Math.floor((points[o] - lo[0]) / cell) * 131072) + Math.floor((points[o + 1] - lo[1]) / cell)) * 131072 + Math.floor((points[o + 2] - lo[2]) / cell);
      let k = cells.get(key);
      if (k === undefined) { cells.set(key, k = cells.size); sums.push(0, 0, 0, 0); }
      slot[v] = k; k *= 4;
      sums[k] += points[o]; sums[k + 1] += points[o + 1]; sums[k + 2] += points[o + 2]; sums[k + 3]++;
    }
    const kept = [];
    for (let v = 0; v < n; v += 3) if (slot[v] !== slot[v + 1] && slot[v + 1] !== slot[v + 2] && slot[v] !== slot[v + 2]) kept.push(slot[v], slot[v + 1], slot[v + 2]);
    if (kept.length / 3 <= max) return kept.flatMap(k => [0, 1, 2].map(a => sums[k * 4 + a] / sums[k * 4 + 3]));
    cell *= Math.max(1.15, Math.sqrt(kept.length / 3 / max));
  }
}
// One mesh collider from every visible mesh under a three.js Object3D, in world space and in its current pose
// (skinning, morphs and instances included). Returns null when there is nothing to hit. Build it when the scene changes
// and hand it to createColliders beside asset.colliders; it is too large to store in the asset.
export function sceneCollider(root, { id = 'scene', maxTriangles = 20000, skip } = {}) {
  const max = num(maxTriangles, 0, 1, MAX_MESH_NUMBERS / 9, 'triangle limit'), points = [], v = root.position.clone();
  root.updateWorldMatrix(true, true);
  const visit = object => {
    if (!object.visible || skip?.(object)) return;
    const { geometry } = object, position = object.isMesh && geometry?.attributes?.position;
    if (position) {
      const index = geometry.index, range = geometry.drawRange, end = Math.min(index ? index.count : position.count, range.start + range.count);
      const instance = object.isInstancedMesh ? object.matrixWorld.clone() : null;
      for (let k = 0; k < (instance ? object.count : 1); k++) {
        if (instance) object.getMatrixAt(k, instance);
        const mirrored = object.matrixWorld.determinant() * (instance ? instance.determinant() : 1) < 0;
        for (let i = range.start; i + 2 < end; i += 3) {
          const at = points.length;
          let sum = 0;
          for (const c of mirrored ? [0, 2, 1] : [0, 1, 2]) {
            object.getVertexPosition(index ? index.getX(i + c) : i + c, v);
            if (instance) v.applyMatrix4(instance);
            v.applyMatrix4(object.matrixWorld);
            points.push(v.x, v.y, v.z); sum += v.x + v.y + v.z;
          }
          if (!Number.isFinite(sum)) points.length = at; // skip a broken triangle
        }
      }
    }
    object.children.forEach(visit);
  };
  visit(root);
  const shell = points.length / 9 > max ? simplify(points, max) : points;
  return shell.length && hasArea(shell) ? meshCollider(id, shell) : null;
}

const area = (p, i) => {
  const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
};
const solidTriangle = (p, i) => Math.hypot(...area(p, i)) > 1e-12;
const hasArea = p => { for (let i = 0; i < p.length; i += 9) if (solidTriangle(p, i)) return true; return false; };

function eulerMatrix([x, y, z]) { // row-major; columns are the box axes
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
}

// Median-split bounding volume hierarchy, stored depth first: left child = node + 1, right child = link[node].
function buildTree(tri, owners) {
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
  const normals = new Float64Array(n * 3), triangleBounds = new Float64Array(n * 6);
  for (let k = 0; k < n; k++) {
    const v = area(sorted, k * 9), l = Math.hypot(...v);
    for (let a = 0; a < 3; a++) {
      const i = k * 9 + a, x = sorted[i], y = sorted[i + 3], z = sorted[i + 6];
      normals[k * 3 + a] = v[a] / l;
      triangleBounds[k * 6 + a] = Math.min(x, y, z);
      triangleBounds[k * 6 + a + 3] = Math.max(x, y, z);
    }
  }
  return { tri: sorted, normals, triangleBounds, owner: Uint8Array.from(order, t => owners[t]), bounds: Float32Array.from(bounds), link: Int32Array.from(link), count: Int32Array.from(count) };
}

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
// Rotation by |w| radians around w, applied after m.
function turned(w, scale, m) {
  const angle = Math.hypot(...w) * scale;
  if (!angle) return m;
  const [x, y, z] = w.map(a => a * scale / angle), s = Math.sin(angle), c = Math.cos(angle), t = 1 - c;
  const r = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c], out = [];
  for (let i = 0; i < 9; i += 3) for (let k = 0; k < 3; k++) out.push(r[i] * m[k] + r[i + 1] * m[k + 3] + r[i + 2] * m[k + 6]);
  return out;
}
// Rotation vector that takes matrix a to matrix b. A half turn has no single axis and counts as a jump.
function spinOf(a, b) {
  const r = (i, k) => b[i * 3] * a[k * 3] + b[i * 3 + 1] * a[k * 3 + 1] + b[i * 3 + 2] * a[k * 3 + 2];
  const w = [(r(2, 1) - r(1, 2)) / 2, (r(0, 2) - r(2, 0)) / 2, (r(1, 0) - r(0, 1)) / 2], s = Math.hypot(...w), c = (r(0, 0) + r(1, 1) + r(2, 2) - 1) / 2;
  return s < 1e-12 ? (c < 0 ? null : [0, 0, 0]) : w.map(x => x * Math.atan2(s, c) / s);
}
function motionPose({ keys, loop }, time) {
  const end = keys.at(-1)[0], t = loop ? time % end : Math.min(time, end);
  let k = 1;
  while (k < keys.length - 1 && t > keys[k][0]) k++;
  const a = keys[k - 1], b = keys[k], u = (t - a[0]) / (b[0] - a[0]);
  return a.map((x, i) => x + (b[i] - x) * u).slice(1);
}

export function createColliders(defs = []) {
  if (!Array.isArray(defs) || defs.length > LIMITS.colliders) throw new RangeError(`Colliders take at most ${LIMITS.colliders} entries.`);
  const all = defs.map(normalizeCollider);
  if (new Set(all.map(c => c.id)).size !== all.length) throw new RangeError('Collider ids must be unique.');
  if (all.reduce((n, c) => n + (c.points?.length ?? 0), 0) > MAX_MESH_NUMBERS) throw new RangeError(`Mesh colliders take up to ${MAX_MESH_NUMBERS / 9} triangles together.`);
  for (const c of all) if (c.points && !hasArea(c.points)) throw new RangeError(`Collider ${c.id} has no triangle with an area.`);

  // A set is what is swept in one frame of reference: all still colliders in world space, or one moving collider in its own.
  const makeSet = (list, own) => {
    const solids = [], triangles = [], owners = [];
    for (const c of list) {
      const who = all.indexOf(c);
      if (c.type === 'mesh') {
        for (let i = 0; i < c.points.length; i += 9) if (solidTriangle(c.points, i)) { owners.push(who); for (let v = 0; v < 9; v++) triangles.push(c.points[i + v]); }
        continue;
      }
      const [x, y, z] = own ? [0, 0, 0] : c.position, solid = { who, type: c.type, x, y, z, radius: c.radius, extent: c.extent, normal: c.normal };
      let half = [Infinity, Infinity, Infinity];
      if (c.type === 'sphere') half = [c.radius, c.radius, c.radius];
      if (c.type === 'box') {
        const m = solid.m = own ? IDENTITY : eulerMatrix(c.rotation);
        half = [0, 3, 6].map(r => Math.abs(m[r]) * c.extent[0] + Math.abs(m[r + 1]) * c.extent[1] + Math.abs(m[r + 2]) * c.extent[2]);
      }
      [solid.x0, solid.y0, solid.z0] = [x - half[0], y - half[1], z - half[2]];
      [solid.x1, solid.y1, solid.z1] = [x + half[0], y + half[1], z + half[2]];
      solids.push(solid);
    }
    return { solids, tree: triangles.length ? buildTree(triangles, owners) : null };
  };
  const movers = new Map();
  const makeMover = c => {
    const pose = [...(c.position ?? [0, 0, 0]), ...(c.rotation ?? [0, 0, 0])], m = eulerMatrix(pose.slice(3));
    let reach = c.type === 'plane' ? Infinity : c.radius ?? 0;
    if (c.extent) reach = Math.hypot(...c.extent);
    for (let i = 0; i < (c.points?.length ?? 0); i += 3) reach = Math.max(reach, Math.hypot(c.points[i], c.points[i + 1], c.points[i + 2]));
    const mover = { set: makeSet([c], true), motion: c.motion, reach, pose, goal: pose, ticks: 0, a: pose, b: pose, ra: m, rb: m, w: [0, 0, 0], v: [0, 0, 0], lo: [], hi: [] };
    movers.set(c.id, mover);
    return mover;
  };
  for (const c of all) if (c.enabled && c.motion) makeMover(c);
  let still, moving;
  const rebuild = () => { still = makeSet(all.filter(c => c.enabled && !movers.has(c.id))); moving = [...movers.values()]; };
  rebuild();

  // Per step each mover goes from pose a to pose b with rotation vector w; both are fixed for every emitter in that step.
  let now;
  const begin = (time, dt) => {
    now = time;
    for (const m of moving) {
      if (m.motion) {
        const end = m.motion.keys.at(-1)[0], t = time ?? 0;
        m.b = motionPose(m.motion, t + dt);
        m.a = m.motion.loop && Math.floor(t / end + 1e-9) !== Math.floor((t + dt) / end + 1e-9) ? m.b : motionPose(m.motion, t); // starting over is a jump
      } else {
        m.a = m.pose;
        m.b = m.pose = m.ticks > 1 ? m.pose.map((x, k) => x + (m.goal[k] - x) / m.ticks) : m.goal;
        if (m.ticks) m.ticks--;
      }
      m.ra = eulerMatrix(m.a.slice(3)); m.rb = eulerMatrix(m.b.slice(3));
      m.w = spinOf(m.ra, m.rb);
      if (!m.w) { m.w = [0, 0, 0]; m.ra = m.rb; }
      for (let k = 0; k < 3; k++) { m.v[k] = m.b[k] - m.a[k]; m.lo[k] = Math.min(m.a[k], m.b[k]) - m.reach; m.hi[k] = Math.max(m.a[k], m.b[k]) + m.reach; }
    }
  };
  // Moves a collider from outside, for example with a bone or a scene object. `over` seconds is how long the move takes, so the
  // surface has the right speed; 0 places it without pushing anything. Not replayed by seek.
  function setTransform(id, position, rotation = [0, 0, 0], over = 1 / 60) {
    const c = all.find(x => x.id === id);
    if (!c) throw new RangeError('Unknown collider.');
    if (c.motion) throw new RangeError(`Collider ${id} already follows its own motion.`);
    const goal = [...vec(position, [0, 0, 0], 'collider position'), ...vec(rotation, [0, 0, 0], 'collider rotation')];
    num(over, 0, 0, 10, 'collider move time');
    if (!c.enabled) return;
    let m = movers.get(id);
    if (!m) { m = makeMover(c); rebuild(); }
    // Take the short way round in each angle.
    for (let k = 3; k < 6; k++) goal[k] += Math.round((m.pose[k] - goal[k]) / (2 * Math.PI)) * 2 * Math.PI;
    m.goal = goal; m.ticks = Math.max(1, Math.round(over * 60));
    if (!over) { m.pose = goal; m.ticks = 0; }
    now = NaN;
  }

  const stack = new Int32Array(64), rule = all.map(() => null);
  let work = 0, solids, tri, normals, triangleBounds, owner, bounds, link, count, who, onlyStick = false, inShell = false;
  const use = set => { solids = set.solids; if (set.tree) ({ tri, normals, triangleBounds, owner, bounds, link, count } = set.tree); else link = null; };
  // Current sweep (p + d*t, radius R), its earliest hit (T, normal N) and how far to lift the contact (lift).
  let px, py, pz, dx, dy, dz, R, skin, T, nx, ny, nz, lift, hit;
  // Nearest surface found by gap(): distance and direction towards the particle.
  let near, cx, cy, cz;

  const accept = (t, x, y, z, up) => { if (t < T || T > 1) { T = t; nx = x; ny = y; nz = z; lift = up + skin; hit = who; } };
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
    const n = c.normal, x = n[0], y = n[1], z = n[2], s = planeGap(c), v = dx * x + dy * y + dz * z;
    if (v < 0 && s + v <= 0) accept(s > 0 ? -s / v : 0, x, y, z, s > 0 ? 0 : -s);
  };
  const planeGap = c => (px - c.x) * c.normal[0] + (py - c.y) * c.normal[1] + (pz - c.z) * c.normal[2] - R;
  // shortcut: a box grows by the particle radius with square corners, use a rounded box if large particles need exact corners
  const local = [0, 0, 0], dir = [0, 0, 0];
  const toLocal = c => {
    const m = c.m, x = px - c.x, y = py - c.y, z = pz - c.z;
    for (let a = 0; a < 3; a++) {
      local[a] = m[a] * x + m[a + 3] * y + m[a + 6] * z;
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
    work++; who = owner[i / 9];
    let X = normals[i / 3], Y = normals[i / 3 + 1], Z = normals[i / 3 + 2];
    let s = (px - tri[i]) * X + (py - tri[i + 1]) * Y + (pz - tri[i + 2]) * Z;
    if (s < 0) { s = -s; X = -X; Y = -Y; Z = -Z; }
    if (s < R) inShell = true;
    const v = dx * X + dy * Y + dz * Z;
    if (s > R && (s + v > R || (R - s) / v > T)) return; // its plane is reached too late, so its edges are too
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
  // One search per particle: every still triangle it can reach in this step, for all sweeps and tests that follow.
  // With too many of them (a fast or large particle) listed stays null and walk searches along each path instead.
  const list = new Int32Array(64);
  let listed = null, candidates = 0;
  const gather = () => {
    listed = null; candidates = 0;
    if (!link) return;
    const g = Math.sqrt(dx * dx + dy * dy + dz * dz) + R + skin * 8, x0 = px - g, x1 = px + g, y0 = py - g, y1 = py + g, z0 = pz - g, z1 = pz + g;
    let top = 0; stack[top++] = 0;
    while (top) {
      const n = stack[--top], b = n * 6;
      if (bounds[b] > x1 || bounds[b + 3] < x0 || bounds[b + 1] > y1 || bounds[b + 4] < y0 || bounds[b + 2] > z1 || bounds[b + 5] < z0) continue;
      if (!count[n]) { stack[top++] = link[n]; stack[top++] = n + 1; continue; }
      if (candidates + count[n] > list.length) return;
      for (let k = link[n] * 9, end = k + count[n] * 9; k < end; k += 9) {
        const b = k / 9 * 6;
        if (triangleBounds[b] > x1 || triangleBounds[b + 3] < x0 || triangleBounds[b + 1] > y1 ||
          triangleBounds[b + 4] < y0 || triangleBounds[b + 2] > z1 || triangleBounds[b + 5] < z0) continue;
        list[candidates++] = k;
      }
    }
    listed = link;
  };
  // Float32 bounds are safe: rounding is smaller than the skin that grow includes.
  // Calls visit for each triangle whose grown box meets the segment p..p+d before the current hit.
  const walk = (grow, visit) => {
    if (!link) return;
    if (link === listed) {
      // The gathered cube covers any possible rebound; narrow it to the actual
      // segment for this contact without another tree traversal.
      const x0 = Math.min(px, px + dx) - grow, x1 = Math.max(px, px + dx) + grow;
      const y0 = Math.min(py, py + dy) - grow, y1 = Math.max(py, py + dy) + grow;
      const z0 = Math.min(pz, pz + dz) - grow, z1 = Math.max(pz, pz + dz) + grow;
      for (let k = 0; k < candidates; k++) {
        const i = list[k], b = i / 9 * 6;
        if (triangleBounds[b] > x1 || triangleBounds[b + 3] < x0 || triangleBounds[b + 1] > y1 ||
          triangleBounds[b + 4] < y0 || triangleBounds[b + 2] > z1 || triangleBounds[b + 5] < z0) continue;
        visit(i);
      }
      return;
    }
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
  // Does the motion's bounding box, grown by the particle, touch this solid's box?
  const close = c => {
    const g = R + skin * 2;
    return (dx < 0 ? px + dx : px) - g <= c.x1 && (dx < 0 ? px : px + dx) + g >= c.x0 && (dy < 0 ? py + dy : py) - g <= c.y1 && (dy < 0 ? py : py + dy) + g >= c.y0
      && (dz < 0 ? pz + dz : pz) - g <= c.z1 && (dz < 0 ? pz : pz + dz) + g >= c.z0;
  };
  const sweepSet = () => {
    for (let k = 0; k < solids.length; k++) {
      const c = solids[k];
      who = c.who;
      if (c.type === 'plane') sweepPlane(c);
      else if (!close(c)) continue;
      else if (c.type === 'sphere') sweepSphere(c.x, c.y, c.z, c.radius + R);
      else sweepBox(c);
    }
    walk(R + skin * 2, sweepTriangle);
  };
  const nearTriangle = i => {
    work++;
    if (onlyStick && rule[owner[i / 9]].response !== 'stick') return;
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
      if (rule[c.who].response !== 'stick') continue;
      if (c.type === 'plane') { if (isRest(planeGap(c))) return true; }
      else if (!close(c)) continue;
      else if (c.type === 'sphere') { if (isRest(Math.hypot(px - c.x, py - c.y, pz - c.z) - c.radius - R)) return true; }
      else {
        toLocal(c);
        if (isRest(Math.max(Math.abs(local[0]) - c.extent[0], Math.abs(local[1]) - c.extent[1], Math.abs(local[2]) - c.extent[2]) - R)) return true;
      }
    }
    if (!link) return false;
    onlyStick = true;
    const found = nearMesh(R + skin * 1.5) && isRest(near - R);
    onlyStick = false;
    return found;
  };

  // Moving colliders. The particle is at world p at fraction s of the step and heads for p + d at its end. In the collider's
  // own frame that is a straight sweep from pose(s) to pose b, so neither side can pass through the other.
  // shortcut: that path is straight, use substeps if a collider ever turns more than about half a radian per step
  let s = 0, ex, ey, ez, gx, gy, gz, frame, X, M;
  const poseAt = (m, f) => {
    if (f === 0) { X = m.a; M = m.ra; } else { X = [m.a[0] + m.v[0] * f, m.a[1] + m.v[1] * f, m.a[2] + m.v[2] * f]; M = turned(m.w, f, m.ra); }
  };
  const within = m => {
    const g = R + skin * 2;
    return Math.min(px, px + dx) - g <= m.hi[0] && Math.max(px, px + dx) + g >= m.lo[0] && Math.min(py, py + dy) - g <= m.hi[1]
      && Math.max(py, py + dy) + g >= m.lo[1] && Math.min(pz, pz + dz) - g <= m.hi[2] && Math.max(pz, pz + dz) + g >= m.lo[2];
  };
  const enter = m => { // world p, d to the collider's frame; the world values wait in g and e
    gx = px; gy = py; gz = pz; ex = dx; ey = dy; ez = dz;
    poseAt(m, s);
    const x = px - X[0], y = py - X[1], z = pz - X[2], u = px + dx - m.b[0], v = py + dy - m.b[1], w = pz + dz - m.b[2], B = m.rb;
    px = M[0] * x + M[3] * y + M[6] * z; py = M[1] * x + M[4] * y + M[7] * z; pz = M[2] * x + M[5] * y + M[8] * z;
    dx = B[0] * u + B[3] * v + B[6] * w - px; dy = B[1] * u + B[4] * v + B[7] * w - py; dz = B[2] * u + B[5] * v + B[8] * w - pz;
    use(m.set);
  };
  const leave = () => { px = gx; py = gy; pz = gz; dx = ex; dy = ey; dz = ez; use(still); };
  const worldAt = (x, m, a, k) => x[k] + m[k * 3] * a[0] + m[k * 3 + 1] * a[1] + m[k * 3 + 2] * a[2];
  const sweep = () => { // earliest hit over all sets; frame is the mover that was hit, or null
    T = 2; frame = null;
    sweepSet();
    for (const m of moving) if (within(m)) {
      const before = T;
      enter(m); sweepSet(); leave();
      if (T !== before) frame = m;
    }
    return T <= 1;
  };
  // Speed of the mover's surface at world point p, in metres per second.
  const surface = (m, x, p, dt) => {
    const [a, b, c] = m.w, u = p[0] - x[0], v = p[1] - x[1], w = p[2] - x[2];
    return [(m.v[0] + b * w - c * v) / dt, (m.v[1] + c * u - a * w) / dt, (m.v[2] + a * v - b * u) / dt];
  };
  // A stuck particle keeps its place on the surface it is on.
  const held = (pool, o, dt) => {
    const { position, velocity } = pool;
    if (resting()) { position[o] = px; position[o + 1] = py; position[o + 2] = pz; velocity[o] = velocity[o + 1] = velocity[o + 2] = 0; return true; }
    for (const m of moving) if (within(m)) {
      enter(m);
      const on = resting(), at = [px, py, pz];
      leave();
      if (!on) continue;
      const to = [0, 1, 2].map(k => worldAt(m.b, m.rb, at, k)), v = surface(m, m.b, to, dt);
      for (let k = 0; k < 3; k++) { position[o + k] = to[k]; velocity[o + k] = v[k]; }
      return true;
    }
    return false;
  };

  // Returns the number of triangle tests done. pool.previous holds each particle's position before this step.
  // time is the effect time at the start of the step; moving colliders need it.
  function collide(pool, def, dt, emit, time) {
    const { enabled, response, restitution, friction, radius } = def.collision;
    work = 0;
    // An unchanged time means another emitter in the same step.
    if (moving.length && (time === undefined || time !== now)) begin(time, dt);
    use(still);
    if (!enabled || !(solids.length || link || moving.length)) return 0;
    let sticky = false;
    all.forEach((c, k) => {
      const r = rule[k] = { response: c.response ?? response, restitution: c.restitution ?? restitution, friction: c.friction ?? friction };
      sticky ||= c.enabled && r.response === 'stick';
    });
    const { position, previous, velocity } = pool;
    for (let i = pool.count - 1; i >= 0; i--) { // backwards: kill() moves an already handled particle into i
      const o = i * 3;
      px = previous[o]; py = previous[o + 1]; pz = previous[o + 2];
      dx = position[o] - px; dy = position[o + 1] - py; dz = position[o + 2] - pz;
      if (!Number.isFinite(px + py + pz + dx + dy + dz) || (dx === 0 && dy === 0 && dz === 0 && !moving.length)) continue;
      // The skin must stay above Float32 rounding at far coordinates.
      skin = Math.max(1e-4, 4e-7 * Math.max(Math.abs(px), Math.abs(py), Math.abs(pz)));
      R = Math.max(radius, skin);
      s = 0;
      gather();
      if (sticky && held(pool, o, dt)) continue;
      inShell = false;
      let moved = false, found = sweep();
      if (inShell) { // maybe born in the shell of a mesh surface: start just above it
        if (nearMesh(R)) {
          const up = R - near + skin;
          px += cx * up; py += cy * up; pz += cz * up; moved = true;
        }
        for (const m of moving) if (m.set.tree && within(m)) {
          enter(m);
          const up = nearMesh(R) ? R - near + skin : 0;
          leave();
          if (up) { px += (M[0] * cx + M[1] * cy + M[2] * cz) * up; py += (M[3] * cx + M[4] * cy + M[5] * cz) * up; pz += (M[6] * cx + M[7] * cy + M[8] * cz) * up; moved = true; }
        }
        if (moved) { gather(); found = sweep(); }
      }
      let left = HITS, dead = false;
      while (found && left--) {
        const m = frame, { response: act, restitution: bounce, friction: grip } = rule[hit];
        let vx = velocity[o], vy = velocity[o + 1], vz = velocity[o + 2], u, world;
        if (m) enter(m); // the hit is in the mover's frame, so answer it there
        px += dx * T + nx * lift; py += dy * T + ny * lift; pz += dz * T + nz * lift; moved = true;
        if (lift > skin * 2) listed = null; // pushed out of a solid, maybe beyond the listed triangles
        s += (1 - s) * T;
        if (m) {
          const at = [px, py, pz];
          poseAt(m, s);
          world = [0, 1, 2].map(k => worldAt(X, M, at, k));
          u = surface(m, X, world, dt);
          const x = vx - u[0], y = vy - u[1], z = vz - u[2];
          vx = M[0] * x + M[3] * y + M[6] * z; vy = M[1] * x + M[4] * y + M[7] * z; vz = M[2] * x + M[5] * y + M[8] * z;
        }
        const vn = vx * nx + vy * ny + vz * nz, dn = dx * nx + dy * ny + dz * nz;
        const slow = vn > -REST_SPEED, rests = slow && T * -dn <= skin * 2 && lift === skin, e = rests ? 0 : bounce, rest = 1 - T;
        if (!rests && emit) emit({ type: 'collide', index: i, position: world ?? [px, py, pz] });
        if (act === 'kill') { if (m) leave(); pool.kill(i); dead = true; break; }
        let keep = 1;
        if (act === 'stick') { vx = vy = vz = dx = dy = dz = 0; }
        else {
          if (vn < 0) { // Coulomb friction: the tangential change is limited by the normal change
            const tx = vx - nx * vn, ty = vy - ny * vn, tz = vz - nz * vn, l = Math.hypot(tx, ty, tz);
            keep = l > 0 ? Math.max(0, 1 + grip * (1 + e) * vn / l) : 0;
            vx = tx * keep - nx * vn * e; vy = ty * keep - ny * vn * e; vz = tz * keep - nz * vn * e;
          }
          const out = slow ? 0 : -dn * e; // slow particles end the step touching, so they can settle
          dx = ((dx - nx * dn) * keep + nx * out) * rest; dy = ((dy - ny * dn) * keep + ny * out) * rest; dz = ((dz - nz * dn) * keep + nz * out) * rest;
          if (!left) dx = dy = dz = 0;
        }
        if (m) { // back to world: the contact where the surface is now, the end where it will be
          const end = [px + dx, py + dy, pz + dz], v = [vx, vy, vz];
          leave();
          [px, py, pz] = world;
          dx = worldAt(m.b, m.rb, end, 0) - px; dy = worldAt(m.b, m.rb, end, 1) - py; dz = worldAt(m.b, m.rb, end, 2) - pz;
          vx = worldAt(u, M, v, 0); vy = worldAt(u, M, v, 1); vz = worldAt(u, M, v, 2);
        }
        velocity[o] = vx; velocity[o + 1] = vy; velocity[o + 2] = vz;
        if (act === 'stick') break;
        // With no remaining displacement, static sweeps cannot hit again. Moving
        // colliders still need their relative-motion sweep.
        if (left) found = (dx !== 0 || dy !== 0 || dz !== 0 || moving.length > 0) && sweep();
      }
      if (moved && !dead) { position[o] = px + dx; position[o + 1] = py + dy; position[o + 2] = pz + dz; }
    }
    return work;
  }
  return { collide, setTransform };
}

// ---- G8.15 interaction -------------------------------------------------------------------------------------
export const MAX_CHECKS = 256; // candidates looked at per particle, whatever the density
export const FULL_RATE = 8000; // with more particles than this, each one is updated every 2nd, 3rd or 4th step
let room = 0, start, slot, order, sorted, cells;
const nearFirst = new Uint32Array(27), nearSize = new Uint32Array(27);

// Mean push (1 - q) * separation and pull 4q(1 - q) * attraction over the neighbours found, q = distance / radius.
// others: pools of other emitters whose particles count as neighbours too; they are only read. Call interact for every
// emitter before moving any. Only velocities change, so the result does not depend on particle or emitter order.
// Returns the number of candidates checked.
export function interact(pool, def, dt, others = []) {
  const { enabled, radius, separation, attraction, neighbours } = def.interaction, n = pool.count, { velocity: v, age, id } = pool;
  const total = others.reduce((sum, p) => sum + p.count, n);
  if (!enabled || !n || total < 2 || !(separation || attraction)) return 0;
  // A single exactly coincident burst has no spatial search to perform.
  // Preserve the original candidate count and repeated-sum rounding.
  const px = pool.position[0], py = pool.position[1], pz = pool.position[2];
  let coincident = n === total && Number.isFinite(px + py + pz);
  for (let i = 1; coincident && i < n; i++) {
    const k = i * 3;
    coincident = pool.position[k] === px && pool.position[k + 1] === py && pool.position[k + 2] === pz;
  }
  if (coincident) {
    const stride = Math.ceil(n / FULL_RATE), found = Math.min(n - 1, neighbours, MAX_CHECKS - 1);
    let phase = 0, checks = 0;
    for (const c of def.id) phase = (phase * 31 + c.charCodeAt(0)) % 997;
    for (let i = 0; i < n; i++) {
      if (stride > 1 && (Math.round(age[i] / dt) + id[i]) % stride) continue;
      const h = 1 - 2 * (i + .5) / n, r = Math.sqrt(1 - h * h), g = i * 2.399963229728653 + phase;
      const sx = r * Math.cos(g) * separation, sy = h * separation, sz = r * Math.sin(g) * separation;
      let ax = 0, ay = 0, az = 0;
      for (let j = 0; j < found; j++) { ax += sx; ay += sy; az += sz; }
      const f = dt * stride / found, w = i * 3;
      v[w] += ax * f; v[w + 1] += ay * f; v[w + 2] += az * f;
      checks += found + 1;
    }
    return checks;
  }
  if (room < total) {
    room = Math.max(total, 256);
    start = new Uint32Array(2 ** Math.ceil(Math.log2(room * 2)) + 1);
    slot = new Uint32Array(room); order = new Uint32Array(room); sorted = new Float32Array(room * 3); cells = new Int32Array(room * 3);
  }
  const mask = 2 ** Math.ceil(Math.log2(Math.max(total, 128) * 2)) - 1; // small groups do not pay for a table grown by a big one
  const hash = (x, y, z) => { const h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791); return (h ^ (h >>> 15)) & mask; };
  start.fill(0, 0, mask + 2);
  let at = 0;
  for (const { position: p, count } of [pool, ...others]) for (let o = 0; o < count * 3; o += 3) {
    start[slot[at++] = hash(Math.floor(p[o] / radius), Math.floor(p[o + 1] / radius), Math.floor(p[o + 2] / radius))]++;
  }
  for (let k = 1; k <= mask + 1; k++) start[k] += start[k - 1];
  // Counting sort: start[k]..start[k + 1] is bucket k. Positions are copied in that order, so neighbours are close in memory.
  for (const { position: p, count } of [pool, ...others].reverse()) for (let i = count - 1; i >= 0; i--) {
    const to = --start[slot[--at]] * 3;
    order[to / 3] = at;
    for (let a = 0; a < 3; a++) cells[to + a] = Math.floor((sorted[to + a] = p[i * 3 + a]) / radius);
  }

  // The turn comes from the particle's own age and id, so snapshots and seeking stay exact without extra state.
  const stride = Math.ceil(n / FULL_RATE), limit = radius * radius;
  let phase = 0, checks = 0, cx, cy, cz, fresh = false; // phase: two emitters on one spot must not get the same push
  for (const c of def.id) phase = (phase * 31 + c.charCodeAt(0)) % 997;
  for (let k = 0; k < total; k++) {
    const i = order[k], o = k * 3;
    if (i >= n || (stride > 1 && (Math.round(age[i] / dt) + id[i]) % stride)) continue;
    const x = sorted[o], y = sorted[o + 1], z = sorted[o + 2], X = cells[o], Y = cells[o + 1], Z = cells[o + 2];
    if (!fresh || X !== cx || Y !== cy || Z !== cz) { // particles of one cell follow each other and share the lookup
      fresh = true; cx = X; cy = Y; cz = Z;
      for (let q = 0; q < 27; q++) {
        const h = hash((X + q % 3 - 1) | 0, (Y + (q / 3 | 0) % 3 - 1) | 0, (Z + (q / 9 | 0) - 1) | 0);
        nearFirst[q] = start[h]; nearSize[q] = start[h + 1] - start[h];
      }
    }
    const fx = x / radius - Math.floor(x / radius), fy = y / radius - Math.floor(y / radius), fz = z / radius - Math.floor(z / radius);
    let ax = 0, ay = 0, az = 0, found = 0, budget = MAX_CHECKS;
    for (let c = 0; c < 27 && found < neighbours && budget > 0; c++) {
      const q = (c + 13) % 27, size = nearSize[q]; // own cell first
      if (!size) continue;
      const qx = q % 3 - 1, qy = (q / 3 | 0) % 3 - 1, qz = (q / 9 | 0) - 1;
      const gx = qx < 0 ? fx : qx && 1 - fx, gy = qy < 0 ? fy : qy && 1 - fy, gz = qz < 0 ? fz : qz && 1 - fz;
      if (gx * gx + gy * gy + gz * gz > 1) continue; // the whole cell is out of reach
      // Start at a different place per particle so a crowded cell does not always yield the same few neighbours.
      let j = nearFirst[q] + i % size;
      const last = nearFirst[q] + size;
      for (let t = 0; t < size && found < neighbours && budget > 0; t++, j++) {
        if (j === last) j -= size;
        const w = j * 3, ox = x - sorted[w], oy = y - sorted[w + 1], oz = z - sorted[w + 2], dd = ox * ox + oy * oy + oz * oz;
        budget--; checks++;
        // Cells that share a bucket must not be counted twice.
        if (!(dd < limit) || j === k || cells[w] !== ((X + qx) | 0) || cells[w + 1] !== ((Y + qy) | 0) || cells[w + 2] !== ((Z + qz) | 0)) continue;
        found++;
        const d = Math.sqrt(dd);
        if (d > radius * 1e-6) {
          const u = d / radius, f = (1 - u) * (separation - 4 * u * attraction) / d;
          ax += ox * f; ay += oy * f; az += oz * f;
        } else { // same spot: spread evenly over a sphere (golden angle), repeatable by index
          const h = 1 - 2 * (i + .5) / n, r = Math.sqrt(1 - h * h), g = i * 2.399963229728653 + phase;
          ax += r * Math.cos(g) * separation; ay += h * separation; az += r * Math.sin(g) * separation;
        }
      }
    }
    if (found) { const f = dt * stride / found, w = i * 3; v[w] += ax * f; v[w + 1] += ay * f; v[w + 2] += az * f; }
  }
  return checks;
}
