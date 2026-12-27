// Stretchy fabric you can pull until it rips. Works in the tidy space of model-sim.mjs: model about 1 wide, floor at y 0.
import { buildField, sampleField } from './sim-field.mjs';

/** tight: how much smaller than the body it was made. limit: stretch it survives. run: chance that a rip ladders up and down. fray: threads left across a rip. */
export const TEAR_FABRICS = Object.freeze({
  tights: { color: 0x2a211f, opacity: 0.66, roughness: 0.45, tight: 0.2, give: 1.2e-5, limit: 2.7, run: 0.3, fray: 0.45 },
  cotton: { color: 0xe8e2d4, opacity: 1, roughness: 0.95, tight: 0.08, give: 4e-6, limit: 1.7, run: 0.03, fray: 0.15 },
  denim: { color: 0x35507a, opacity: 1, roughness: 0.9, tight: 0.05, give: 1e-6, limit: 1.45, run: 0.05, fray: 0.35 },
  rubber: { color: 0xc22f3d, opacity: 1, roughness: 0.25, tight: 0.32, give: 3e-5, limit: 4, run: 0, fray: 0 },
  paper: { color: 0xf4f1e8, opacity: 1, roughness: 1, tight: 0.02, give: 5e-7, limit: 1.25, run: 0, fray: 0 }
});
export const TEAR_LIMITS = Object.freeze({ points: 6500, threads: 1500 });
const OFFSET = 0.013, MARGIN = 0.008, SUBSTEPS = 4, ITERATIONS = 3;

/** Even mesh on the surface `offset` outside a field (surface nets), without inner skins. */
export function skinOfField(f, offset = OFFSET) {
  const [nx, ny, nz] = f.dims, sy = nx, sz = nx * ny, D = f.dist, id = new Int32Array(sz * nz).fill(-1), positions = [], indices = [];
  const corner = [0, 1, sy, sy + 1, sz, sz + 1, sz + sy, sz + sy + 1], edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const c = x + sy * y + sz * z, at = [0, 0, 0];
    let hits = 0;
    for (const [a, b] of edges) {
      const p = D[c + corner[a]] - offset, q = D[c + corner[b]] - offset;
      if ((p < 0) === (q < 0)) continue;
      const t = p / (p - q);
      for (let k = 0; k < 3; k++) at[k] += (a >> k & 1) + ((b >> k & 1) - (a >> k & 1)) * t;
      hits++;
    }
    if (!hits) continue;
    id[c] = positions.length / 3;
    positions.push(f.origin[0] + (x + at[0] / hits) * f.h, f.origin[1] + (y + at[1] / hits) * f.h, f.origin[2] + (z + at[2] / hits) * f.h);
  }
  const step = [1, sy, sz];
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) for (let k = 0; k < 3; k++) {
    const c = x + sy * y + sz * z, inside = D[c] < offset;
    if (inside === D[c + step[k]] < offset) continue;
    const u = step[(k + 1) % 3], v = step[(k + 2) % 3], q = [id[c - u - v], id[c - v], id[c], id[c - u]];
    if (!inside) q.reverse();
    // Alternate the diagonal so rips do not all lean one way.
    if ((x + y + z) & 1) indices.push(q[0], q[1], q[2], q[0], q[2], q[3]); else indices.push(q[1], q[2], q[3], q[1], q[3], q[0]);
  }
  const root = Int32Array.from({ length: positions.length / 3 }, (_, i) => i), find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (let t = 0; t < indices.length; t += 3) { root[find(indices[t + 1])] = find(indices[t]); root[find(indices[t + 2])] = find(indices[t]); }
  const volume = new Float64Array(root.length), P = positions;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [3 * indices[t], 3 * indices[t + 1], 3 * indices[t + 2]];
    volume[find(indices[t])] += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  const map = new Int32Array(root.length).fill(-1), out = [], tris = [];
  for (let t = 0; t < indices.length; t += 3) if (volume[find(indices[t])] > 0) for (let k = 0; k < 3; k++) {
    const i = indices[t + k];
    if (map[i] < 0) { map[i] = out.length / 3; out.push(P[3 * i], P[3 * i + 1], P[3 * i + 2]); }
    tris.push(map[i]);
  }
  return { positions: Float32Array.from(out), indices: Uint32Array.from(tris) };
}

function wrap(parts) {
  let cells = 72, skin;
  for (let i = 0; i < 4; i++) {
    skin = skinOfField(buildField(parts, { cells }));
    const count = skin.positions.length / 3;
    if (count <= TEAR_LIMITS.points) break;
    cells = Math.floor(cells * Math.sqrt(TEAR_LIMITS.points / count) * 0.96);
  }
  if (!skin.indices.length) throw Error('There is nothing here to wrap.');
  return skin;
}

function curtain(field, size) {
  const n = 64, positions = new Float32Array((n + 1) ** 2 * 3), indices = [], pinned = [];
  const x = (field.min[0] + field.max[0]) / 2, z = field.max[2] + 0.08;
  for (let j = 0, i = 0; j <= n; j++) for (let k = 0; k <= n; k++, i++) {
    positions.set([x + (k / n - 0.5) * size, 0.03 + (1 - j / n) * size, z + 0.012 * Math.sin(k * 0.55)], 3 * i);
    if (!j) pinned.push(i);
    if (j < n && k < n) { const a = i, b = i + n + 1; if ((j + k) & 1) indices.push(a, b, a + 1, a + 1, b, b + 1); else indices.push(a, b, b + 1, a, b + 1, a + 1); }
  }
  return { positions, indices: Uint32Array.from(indices), pinned };
}

export function createTear(parts, { fabric = 'tights', shape = 'wrap', what = 'whole', size = 1.2, seed = 1 } = {}) {
  const look = TEAR_FABRICS[fabric], field = buildField(parts, { cells: 84 });
  const wanted = what === 'selected' ? parts.filter((p) => p.selected) : parts;
  if (!wanted.length) throw Error('Select a part first.');
  const made = shape === 'curtain' ? curtain(field, size) : wrap(wanted), { indices: tri } = made;
  const pos = Float64Array.from(made.positions), n = pos.length / 3, prev = pos.slice(), vel = new Float64Array(3 * n), weight = new Float64Array(n).fill(1);
  for (const i of made.pinned ?? []) weight[i] = 0;
  let state = seed >>> 0 || 1;
  const random = () => { state = Math.imul(state ^ state >>> 15, 1 | state); state ^= state + Math.imul(state ^ state >>> 7, 61 | state); return ((state ^ state >>> 14) >>> 0) / 4294967296; };
  // Edges and who uses them.
  const ends = [], sides = [], known = new Map(), around = Array.from({ length: n }, () => []);
  for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = tri[t + k], b = tri[t + (k + 1) % 3], key = Math.min(a, b) * n + Math.max(a, b);
    let e = known.get(key);
    if (e === undefined) { known.set(key, e = ends.length / 2); ends.push(a, b); sides.push([]); around[a].push(e); around[b].push(e); }
    sides[e].push(t / 3);
  }
  const m = sides.length, rest = new Float64Array(m), limit = new Float64Array(m), strain = new Float64Array(m), whole = new Uint8Array(m).fill(1), live = new Uint8Array(tri.length / 3).fill(1), threads = new Set(), runs = [], grabs = new Map();
  const length = (e) => { const a = 3 * ends[2 * e], b = 3 * ends[2 * e + 1]; return Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]); };
  const tight = shape === 'curtain' ? 0 : look.tight;
  let mean = 0;
  for (let e = 0; e < m; e++) mean += length(e) / m;
  // Tiny edges would count a hair of movement as a huge stretch.
  for (let e = 0; e < m; e++) { rest[e] = Math.max(0.6 * mean, length(e) * (1 - tight)); limit[e] = 1 + (look.limit - 1) * (0.85 + 0.3 * random()); }
  let revision = 1, torn = 0, touched = false;

  function dropTriangle(t, fray) {
    if (!live[t]) return;
    live[t] = 0; revision++;
    for (let k = 0; k < 3; k++) {
      const a = tri[3 * t + k], b = tri[3 * t + (k + 1) % 3], e = known.get(Math.min(a, b) * n + Math.max(a, b));
      if (!whole[e] || sides[e].some((s) => live[s])) continue;
      if (threads.size < TEAR_LIMITS.threads && random() < fray) threads.add(e);
      else whole[e] = 0;
    }
  }
  function snap(e, fray = look.fray) {
    if (!whole[e]) return;
    whole[e] = 0; torn++; revision++;
    threads.delete(e);
    for (const t of sides[e]) dropTriangle(t, fray);
  }
  /** A ladder: the rip climbs one stitch at a time and leaves threads across. */
  function ladder() {
    for (let r = runs.length - 1; r >= 0; r--) {
      const run = runs[r];
      let best = -1, rise = 0.5;
      for (const e of around[run.at]) {
        if (!whole[e]) continue;
        const other = ends[2 * e] === run.at ? ends[2 * e + 1] : ends[2 * e], up = (pos[3 * other + 1] - pos[3 * run.at + 1]) * run.way / (length(e) || 1);
        if (up > rise) { rise = up; best = e; }
      }
      if (best < 0 || run.left-- <= 0) { runs.splice(r, 1); continue; }
      run.at = ends[2 * best] === run.at ? ends[2 * best + 1] : ends[2 * best];
      snap(best, 0.85);
    }
  }
  const out = [0, 0, 0, 0];
  function substep(h) {
    const damp = Math.exp(-5 * h), soft = look.give / (h * h);
    for (let i = 0; i < n; i++) {
      for (let k = 3 * i; k < 3 * i + 3; k++) { prev[k] = pos[k]; if (weight[i]) { vel[k] *= damp; if (k % 3 === 1) vel[k] -= 9.81 * h * 0.35; pos[k] += vel[k] * h; } }
    }
    for (const g of grabs.values()) {
      // Move toward the finger at a steady top speed, so a fast swipe stretches before it rips.
      const d = g.to.map((x, k) => x - g.now[k]), far = Math.hypot(...d), go = far ? Math.min(1, 2.5 * h / far) : 0;
      for (let k = 0; k < 3; k++) g.now[k] += d[k] * go;
      for (const [i, off] of g.points) for (let k = 0; k < 3; k++) pos[3 * i + k] = g.now[k] + off[k];
      // Fabric near the finger follows part of the way, which makes the tent shape.
      for (const [i, w, home] of g.near) for (let k = 0; k < 3; k++) { const want = home[k] + w * (g.now[k] - g.from[k]) - pos[3 * i + k]; if (weight[i]) pos[3 * i + k] += 0.12 * w * want; }
    }
    for (let it = 0; it < ITERATIONS; it++) for (let e = 0; e < m; e++) {
      if (!whole[e]) continue;
      const i = ends[2 * e], j = ends[2 * e + 1], wi = weight[i], wj = weight[j], w = wi + wj;
      if (!w) continue;
      const a = 3 * i, b = 3 * j, x = pos[a] - pos[b], y = pos[a + 1] - pos[b + 1], z = pos[a + 2] - pos[b + 2], l = Math.sqrt(x * x + y * y + z * z);
      if (l < 1e-9) continue;
      let c = (l - rest[e]) / l;
      if (c < 0) c *= 0.2; // cloth folds more easily than it stretches
      const s = c / (w + soft);
      pos[a] -= wi * s * x; pos[a + 1] -= wi * s * y; pos[a + 2] -= wi * s * z;
      pos[b] += wj * s * x; pos[b + 1] += wj * s * y; pos[b + 2] += wj * s * z;
    }
    for (let i = 0; i < n; i++) {
      if (!weight[i]) continue;
      const a = 3 * i;
      sampleField(field, pos[a], pos[a + 1], pos[a + 2], out);
      let nxt = out[1], nyt = out[2], nzt = out[3], push = MARGIN - out[0];
      if (pos[a + 1] < 0.004 && 0.004 - pos[a + 1] > push) { push = 0.004 - pos[a + 1]; nxt = nzt = 0; nyt = 1; }
      if (push > -0.002) {
        if (push > 0) { push = Math.min(push, 0.03); pos[a] += nxt * push; pos[a + 1] += nyt * push; pos[a + 2] += nzt * push; }
        const x = pos[a] - prev[a], y = pos[a + 1] - prev[a + 1], z = pos[a + 2] - prev[a + 2], d = x * nxt + y * nyt + z * nzt, tx = x - d * nxt, ty = y - d * nyt, tz = z - d * nzt, slide = Math.hypot(tx, ty, tz);
        const keep = slide < 6e-5 ? 1 : 0.35;
        pos[a] -= tx * keep; pos[a + 1] -= ty * keep; pos[a + 2] -= tz * keep;
      }
      for (let k = a; k < a + 3; k++) vel[k] = Math.max(-8, Math.min(8, (pos[k] - prev[k]) / h));
    }
  }
  function rip() {
    const over = [];
    for (let e = 0; e < m; e++) if (whole[e]) { const x = strain[e] += 0.35 * (length(e) / (rest[e] * limit[e]) - strain[e]); if (x > 1) over.push([x, e]); }
    // Only the worst few go at once, so a rip grows instead of the cloth bursting.
    over.sort((a, b) => b[0] - a[0]);
    for (const [, e] of over.slice(0, 14)) {
      const at = ends[2 * e];
      snap(e);
      if (runs.length < 24 && random() < look.run) for (const way of [1, -1]) runs.push({ at, way, left: 4 + Math.floor(random() * 22) });
    }
  }
  // Until someone touches it, stitches that are stretched just by being worn learn to hold.
  const settle = () => { for (let e = 0; e < m; e++) limit[e] = Math.max(limit[e], 1.3 * length(e) / rest[e]); };
  const near = (p, radius) => { const found = []; for (let i = 0; i < n; i++) if (Math.hypot(pos[3 * i] - p[0], pos[3 * i + 1] - p[1], pos[3 * i + 2] - p[2]) <= radius) found.push(i); return found; };
  const attached = (i) => around[i].some((e) => whole[e]);

  // Threads are thin three-sided tubes behind the cloth points in one fixed buffer.
  const shown = new Float32Array(3 * n + TEAR_LIMITS.threads * 18);
  let index = Uint32Array.from(tri), drawn = 1;
  function surface() {
    shown.set(pos);
    let v = 3 * n;
    const list = [...threads];
    for (const e of list) {
      const a = 3 * ends[2 * e], b = 3 * ends[2 * e + 1], x = pos[b] - pos[a], y = pos[b + 1] - pos[a + 1], z = pos[b + 2] - pos[a + 2], l = Math.hypot(x, y, z) || 1;
      let ux = -z, uy = 0, uz = x, s = Math.hypot(ux, uz);
      if (s < 1e-9) { ux = 1; uz = 0; s = 1; }
      ux /= s; uz /= s;
      const wx = (y * uz - z * uy) / l, wy = (z * ux - x * uz) / l, wz = (x * uy - y * ux) / l;
      for (const c of [a, b]) for (let k = 0; k < 3; k++) { const p = 0.0011 * Math.cos(k * 2.0944), q = 0.0011 * Math.sin(k * 2.0944); shown[v++] = pos[c] + ux * p + wx * q; shown[v++] = pos[c + 1] + uy * p + wy * q; shown[v++] = pos[c + 2] + uz * p + wz * q; }
    }
    shown.fill(0, v);
    if (drawn !== revision) {
      const next = [];
      for (let t = 0; t < live.length; t++) if (live[t]) next.push(tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]);
      list.forEach((_, i) => { const o = n + 6 * i; for (let k = 0; k < 3; k++) { const q = (k + 1) % 3; next.push(o + k, o + 3 + k, o + q, o + q, o + 3 + k, o + 3 + q); } });
      index = Uint32Array.from(next); drawn = revision;
    }
    return { positions: shown, indices: index, revision };
  }
  for (let i = 0; i < 80; i++) substep(1 / 240); // settle
  return {
    fabric, look,
    step(dt) { for (let s = 0; s < SUBSTEPS; s++) substep(dt / SUBSTEPS); if (touched) rip(); else settle(); ladder(); if (!pos.every(Number.isFinite)) throw Error('The fabric got unstable. Start again.'); },
    surface,
    /** The same surface without unused points and tiny loose scraps, for a real part. */
    final() {
      const s = surface(), map = new Map(), positions = [], root = Int32Array.from({ length: n }, (_, i) => i), sum = new Uint32Array(n);
      const find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
      for (let e = 0; e < m; e++) if (whole[e]) root[find(ends[2 * e])] = find(ends[2 * e + 1]);
      for (let i = 0; i < n; i++) sum[find(i)]++;
      const list = [...threads], scrap = (i) => sum[find(i < n ? i : ends[2 * list[Math.floor((i - n) / 6)]])] < 0.01 * n;
      const indices = Uint32Array.from(s.indices.filter((_, k) => !scrap(s.indices[k - k % 3])), (i) => { let j = map.get(i); if (j === undefined) { map.set(i, j = positions.length / 3); positions.push(s.positions[3 * i], s.positions[3 * i + 1], s.positions[3 * i + 2]); } return j; });
      return { positions: Float32Array.from(positions), indices };
    },
    nearest(p) { let best = -1, far = Infinity; for (let i = 0; i < n; i++) if (attached(i)) { const d = Math.hypot(pos[3 * i] - p[0], pos[3 * i + 1] - p[1], pos[3 * i + 2] - p[2]); if (d < far) { far = d; best = i; } } return best < 0 ? null : { point: [pos[3 * best], pos[3 * best + 1], pos[3 * best + 2]], distance: far }; },
    grab(id, point, radius = 0.03) {
      this.release(id);
      const points = near(point, radius).filter((i) => weight[i] && attached(i)).map((i) => [i, [0, 1, 2].map((k) => pos[3 * i + k] - point[k])]);
      if (!points.length) return false;
      for (const [i] of points) { weight[i] = 0; vel.fill(0, 3 * i, 3 * i + 3); }
      const reach = radius * 5, held = new Set(points.map(([i]) => i));
      const beside = near(point, reach).filter((i) => !held.has(i) && weight[i]).map((i) => { const home = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]; return [i, (1 - Math.hypot(...home.map((x, k) => x - point[k])) / reach) ** 1.5, home]; });
      touched = true;
      grabs.set(id, { points, near: beside, from: [...point], now: [...point], to: [...point] });
      return true;
    },
    drag(id, to) { const g = grabs.get(id); if (g) g.to = [...to]; },
    release(id) { const g = grabs.get(id); if (g) { for (const [i] of g.points) weight[i] = 1; grabs.delete(id); } },
    /** Scissors with a small radius, a hole with a big one. */
    cut(point, radius) { touched = true; let count = 0; for (const i of near(point, radius)) for (const e of around[i]) if (whole[e]) { snap(e, 0); count++; } return count; },
    info: () => ({ points: n, fabric, torn, threads: threads.size, left: Math.round(1000 * live.reduce((s, x) => s + x, 0) / live.length) / 10 })
  };
}
