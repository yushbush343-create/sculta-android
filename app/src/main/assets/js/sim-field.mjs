// Signed-distance grid of the visible model, so cloth, jelly and liquid can touch its real surface.
const LIMITS = Object.freeze({ triangles: 800000, cells: 96 });

function closest(px, py, pz, A, B, C, out) { // closest point on a triangle (Ericson)
  const abx = B[0] - A[0], aby = B[1] - A[1], abz = B[2] - A[2], acx = C[0] - A[0], acy = C[1] - A[1], acz = C[2] - A[2];
  const apx = px - A[0], apy = py - A[1], apz = pz - A[2];
  let v = 0, w = 0;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 > 0 || d2 > 0) {
    const bpx = px - B[0], bpy = py - B[1], bpz = pz - B[2], d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = px - C[0], cpy = py - C[1], cpz = pz - C[2], d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) v = 1;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
    else if (d6 >= 0 && d5 <= d6) w = 1;
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / (d4 - d3 + d5 - d6); v = 1 - w; }
    else { const k = 1 / (va + vb + vc); v = vb * k; w = vc * k; }
  }
  const x = A[0] + abx * v + acx * w - px, y = A[1] + aby * v + acy * w - py, z = A[2] + abz * v + acz * w - pz;
  return Math.sqrt(x * x + y * y + z * z);
}

/** For each point, the first point in the same place. */
export function joinPoints(positions) {
  const ids = new Map(), at = new Uint32Array(positions.length / 3);
  let lo = Infinity, hi = -Infinity;
  for (const x of positions) { if (x < lo) lo = x; if (x > hi) hi = x; }
  const grain = Math.max(hi - lo, 1e-9) * 1e-5;
  for (let i = 0; i < at.length; i++) {
    const key = `${Math.round(positions[3 * i] / grain)},${Math.round(positions[3 * i + 1] / grain)},${Math.round(positions[3 * i + 2] / grain)}`;
    if (!ids.has(key)) ids.set(key, i);
    at[i] = ids.get(key);
  }
  return at;
}

/** True when every edge is used once in each direction after joining equal points. */
export function isClosed(positions, indices) {
  const at = joinPoints(positions), edges = new Map();
  for (let t = 0; t < indices.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = at[indices[t + k]], b = at[indices[t + (k + 1) % 3]];
    if (a === b) continue;
    const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
    const next = (edges.get(key) ?? 0) + (a < b ? 1 : -1);
    if (next) edges.set(key, next); else edges.delete(key);
  }
  return edges.size === 0;
}

/** parts: [{positions, indices}] in one space. Closed parts are solid; open ones become thin shells. */
export function buildField(parts, { cells = 72 } = {}) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  for (const { positions, indices } of parts) {
    triangles += indices.length / 3;
    for (let i = 0; i < positions.length; i++) { const k = i % 3; if (positions[i] < min[k]) min[k] = positions[i]; if (positions[i] > max[k]) max[k] = positions[i]; }
  }
  if (!triangles) throw Error('The model has no triangles.');
  if (triangles > LIMITS.triangles) throw Error(`This model has ${triangles} triangles. Simulation takes ${LIMITS.triangles}; reduce it first.`);
  const h = Math.max(...max.map((x, k) => x - min[k])) / Math.min(cells, LIMITS.cells), pad = 3;
  // The tiny offset keeps grid lines off the vertices and edges of tidy models.
  const origin = min.map((x, k) => x - (pad + 0.0137 * (k + 1)) * h), dims = max.map((x, k) => Math.ceil((x - origin[k]) / h) + pad + 1);
  const [nx, ny, nz] = dims, sy = nx, sz = nx * ny, total = sz * nz, field = new Float32Array(total).fill(1e9);
  const tri = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const { positions, indices } of parts) {
    const dist = new Float32Array(total).fill(1e9), solid = isClosed(positions, indices), cross = solid ? new Int16Array(total) : null;
    for (let t = 0; t < indices.length; t += 3) {
      for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) tri[v][k] = (positions[3 * indices[t + v] + k] - origin[k]) / h;
      const [A, B, C] = tri, lo = [0, 0, 0], hi = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.max(0, Math.ceil(Math.min(A[k], B[k], C[k]) - 1.8));
        hi[k] = Math.min(dims[k] - 1, Math.floor(Math.max(A[k], B[k], C[k]) + 1.8));
      }
      for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
        const d = closest(x, y, z, A, B, C), c = x + sy * y + sz * z;
        if (d < dist[c]) dist[c] = d;
      }
      if (!solid) continue;
      const area = (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]);
      if (Math.abs(area) < 1e-12) continue;
      for (let z = Math.ceil(Math.min(A[2], B[2], C[2])); z <= Math.max(A[2], B[2], C[2]); z++) for (let y = Math.ceil(Math.min(A[1], B[1], C[1])); y <= Math.max(A[1], B[1], C[1]); y++) {
        const v = ((y - A[1]) * (C[2] - A[2]) - (z - A[2]) * (C[1] - A[1])) / area, w = ((B[1] - A[1]) * (z - A[2]) - (B[2] - A[2]) * (y - A[1])) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        const x = Math.max(0, Math.ceil(A[0] + v * (B[0] - A[0]) + w * (C[0] - A[0])));
        if (x < nx) cross[x + sy * y + sz * z] += area > 0 ? 1 : -1;
      }
    }
    // Spread distances out of the narrow band so deep points still know the way out.
    const relax = (c, o, d) => { if (dist[o] + d < dist[c]) dist[c] = dist[o] + d; };
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const c = x + sy * y + sz * z; if (x) relax(c, c - 1, 1); if (y) relax(c, c - sy, 1); if (z) relax(c, c - sz, 1); }
    for (let z = nz - 1; z >= 0; z--) for (let y = ny - 1; y >= 0; y--) for (let x = nx - 1; x >= 0; x--) { const c = x + sy * y + sz * z; if (x < nx - 1) relax(c, c + 1, 1); if (y < ny - 1) relax(c, c + sy, 1); if (z < nz - 1) relax(c, c + sz, 1); }
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0, inside = 0; x < nx; x++) {
      const c = x + sy * y + sz * z;
      if (solid) inside += cross[c];
      const d = (solid ? (inside ? -dist[c] : dist[c]) : dist[c] - 0.6) * h;
      if (d < field[c]) field[c] = d;
    }
  }
  return { origin, h, dims, dist: field, min, max };
}

/** Writes [distance, nx, ny, nz] into out; distance is large outside the grid. */
export function sampleField(f, px, py, pz, out) {
  const [nx, ny, nz] = f.dims, x = (px - f.origin[0]) / f.h, y = (py - f.origin[1]) / f.h, z = (pz - f.origin[2]) / f.h;
  if (!(x >= 0 && y >= 0 && z >= 0 && x < nx - 1 && y < ny - 1 && z < nz - 1)) { out[0] = 1e9; out[1] = 0; out[2] = 1; out[3] = 0; return out; }
  const i = x | 0, j = y | 0, k = z | 0, u = x - i, v = y - j, w = z - k, c = i + nx * (j + ny * k), D = f.dist, sy = nx, sz = nx * ny;
  const a = D[c], b = D[c + 1], d = D[c + sy], e = D[c + sy + 1], g = D[c + sz], h = D[c + sz + 1], m = D[c + sz + sy], n = D[c + sz + sy + 1];
  const ad = a + (b - a) * u, de = d + (e - d) * u, gh = g + (h - g) * u, mn = m + (n - m) * u, lo = ad + (de - ad) * v, hi = gh + (mn - gh) * v;
  const gx = ((b - a) * (1 - v) + (e - d) * v) * (1 - w) + ((h - g) * (1 - v) + (n - m) * v) * w, gy = (de - ad) * (1 - w) + (mn - gh) * w, gz = hi - lo, l = Math.hypot(gx, gy, gz);
  out[0] = lo + (hi - lo) * w;
  if (l > 1e-12) { out[1] = gx / l; out[2] = gy / l; out[3] = gz / l; } else { out[1] = 0; out[2] = 1; out[3] = 0; }
  return out;
}
