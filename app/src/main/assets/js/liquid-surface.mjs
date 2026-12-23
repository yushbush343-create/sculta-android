// Sculta Gap 7 (G7.17) liquid surface reconstruction.
// Pure functions: particle positions -> scalar density field -> iso-surface mesh.
// Method: naive surface nets (one vertex per sign-changing cell, quads per sign-changing
// grid edge). Surface nets needs no 256-entry lookup tables, produces watertight meshes
// for closed iso-surfaces and is a documented alternative to marching cubes.
// This module never touches Gap 4 shader contracts: it only emits optional material-slot
// metadata that a host may bind to an existing material id.

export const LIQUID_PARTICLE_CLASS = Object.freeze({ bulk: 0, spray: 1, droplet: 2, foam: 3 });
export const LIQUID_SURFACE_VERSION = 1;
const MAX_FIELD_CELLS = 2_500_000;

function requireFiniteArray(arr, count, label) {
  if (!arr || typeof arr.length !== 'number' || arr.length < count * 3) {
    throw new RangeError(`${label} must hold at least ${count * 3} numbers.`);
  }
  for (let i = 0; i < count * 3; i++) {
    if (!Number.isFinite(arr[i])) throw new RangeError(`${label}[${i}] must be finite.`);
  }
}

function posNum(v, label) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new RangeError(`${label} must be a positive finite number.`);
  return v;
}

export function createLiquidMaterialSlot(opts = {}) {
  // Metadata only. Gap 4 material ids are referenced by string and never resolved here.
  return {
    slot: String(opts.slot ?? 'liquid'),
    materialId: opts.materialId == null ? null : String(opts.materialId),
    hint: {
      kind: 'liquid',
      ior: Number.isFinite(opts.ior) ? opts.ior : 1.33,
      transmission: Number.isFinite(opts.transmission) ? opts.transmission : 1,
      roughness: Number.isFinite(opts.roughness) ? opts.roughness : 0.05
    }
  };
}

// Classify particles into bulk / spray / droplet / foam by neighbour count and speed.
export function classifyLiquidParticles(positions, count, velocities, opts = {}) {
  requireFiniteArray(positions, count, 'positions');
  requireFiniteArray(velocities, count, 'velocities');
  const spacing = posNum(opts.spacing ?? 0.05, 'spacing');
  const radius = spacing * 1.5;
  const foamSpeed = opts.foamSpeed ?? 1.0;
  const expected = opts.expectedNeighbors ?? 18;
  const sprayMax = Math.max(1, Math.round(expected * 0.06));
  const dropletMax = Math.round(expected * 0.3);
  const foamMax = Math.round(expected * 0.75);
  const labels = new Uint8Array(count);
  const grid = new Map();
  const key = (x, y, z) => `${x},${y},${z}`;
  const inv = 1 / radius;
  for (let i = 0; i < count; i++) {
    const k = key(Math.floor(positions[3 * i] * inv), Math.floor(positions[3 * i + 1] * inv), Math.floor(positions[3 * i + 2] * inv));
    let b = grid.get(k);
    if (!b) { b = []; grid.set(k, b); }
    b.push(i);
  }
  const r2 = radius * radius;
  const neighbors = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const px = positions[3 * i], py = positions[3 * i + 1], pz = positions[3 * i + 2];
    const cx = Math.floor(px * inv), cy = Math.floor(py * inv), cz = Math.floor(pz * inv);
    let c = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const b = grid.get(key(cx + dx, cy + dy, cz + dz));
      if (!b) continue;
      for (const j of b) {
        if (j === i) continue;
        const ex = positions[3 * j] - px, ey = positions[3 * j + 1] - py, ez = positions[3 * j + 2] - pz;
        if (ex * ex + ey * ey + ez * ez <= r2) c++;
      }
    }
    neighbors[i] = c;
    const sp = Math.hypot(velocities[3 * i], velocities[3 * i + 1], velocities[3 * i + 2]);
    if (c <= sprayMax) labels[i] = LIQUID_PARTICLE_CLASS.spray;
    else if (c <= dropletMax) labels[i] = LIQUID_PARTICLE_CLASS.droplet;
    else if (c <= foamMax && sp >= foamSpeed) labels[i] = LIQUID_PARTICLE_CLASS.foam;
    else labels[i] = LIQUID_PARTICLE_CLASS.bulk;
  }
  const counts = { bulk: 0, spray: 0, droplet: 0, foam: 0 };
  const names = ['bulk', 'spray', 'droplet', 'foam'];
  for (let i = 0; i < count; i++) counts[names[labels[i]]]++;
  return { labels, neighbors, counts };
}

// Build scalar density field. Interior of a lattice at `spacing` evaluates to ~1.
export function buildLiquidDensityField(positions, count, opts = {}) {
  requireFiniteArray(positions, count, 'positions');
  const spacing = posNum(opts.spacing ?? 0.05, 'spacing');
  let cell = posNum(opts.cellSize ?? spacing, 'cellSize');
  const support = (opts.supportScale ?? 2.0) * spacing;
  const mask = opts.mask ?? null;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity, used = 0;
  for (let i = 0; i < count; i++) {
    if (mask && !mask[i]) continue;
    used++;
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (used === 0) return { empty: true, nx: 0, ny: 0, nz: 0, cell, origin: [0, 0, 0], data: new Float32Array(0), iso: opts.iso ?? 0.5 };
  const pad = support + cell;
  const ox = minX - pad, oy = minY - pad, oz = minZ - pad;
  const dimsFor = (c) => [Math.ceil((maxX + pad - ox) / c) + 1, Math.ceil((maxY + pad - oy) / c) + 1, Math.ceil((maxZ + pad - oz) / c) + 1];
  let [nx, ny, nz] = dimsFor(cell);
  let coarsened = false;
  while (nx * ny * nz > MAX_FIELD_CELLS) {
    cell *= 1.25; coarsened = true;
    [nx, ny, nz] = dimsFor(cell);
  }
  // Calibrate: lattice sum of kernel weights at rest spacing.
  const w = (q2) => { const t = 1 - q2; return t > 0 ? t * t * t : 0; };
  const S2 = support * support;
  let lattice = 0;
  const L = Math.ceil(support / spacing);
  for (let a = -L; a <= L; a++) for (let b = -L; b <= L; b++) for (let c = -L; c <= L; c++) {
    lattice += w((spacing * spacing * (a * a + b * b + c * c)) / S2);
  }
  const norm = 1 / lattice;
  const data = new Float32Array(nx * ny * nz);
  const inv = 1 / cell;
  const reach = Math.ceil(support * inv);
  for (let i = 0; i < count; i++) {
    if (mask && !mask[i]) continue;
    const px = positions[3 * i], py = positions[3 * i + 1], pz = positions[3 * i + 2];
    const gx = Math.round((px - ox) * inv), gy = Math.round((py - oy) * inv), gz = Math.round((pz - oz) * inv);
    for (let z = Math.max(0, gz - reach); z <= Math.min(nz - 1, gz + reach); z++) {
      const dz = oz + z * cell - pz;
      for (let y = Math.max(0, gy - reach); y <= Math.min(ny - 1, gy + reach); y++) {
        const dy = oy + y * cell - py;
        const base = (z * ny + y) * nx;
        for (let x = Math.max(0, gx - reach); x <= Math.min(nx - 1, gx + reach); x++) {
          const dx = ox + x * cell - px;
          const q2 = (dx * dx + dy * dy + dz * dz) / S2;
          if (q2 < 1) data[base + x] += norm * w(q2);
        }
      }
    }
  }
  return { empty: false, nx, ny, nz, cell, origin: [ox, oy, oz], data, iso: opts.iso ?? 0.5, coarsened };
}

const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

export function extractIsoSurface(field) {
  const { nx, ny, nz, cell, origin, data, iso } = field;
  if (field.empty || nx < 2 || ny < 2 || nz < 2) return { positions: new Float32Array(0), indices: new Uint32Array(0) };
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const verts = [];
  const at = (x, y, z) => data[(z * ny + y) * nx + x];
  const val = new Float64Array(8);
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      const o = CORNERS[c];
      val[c] = at(x + o[0], y + o[1], z + o[2]);
      if (val[c] >= iso) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of EDGES) {
      const ia = (mask >> a) & 1, ib = (mask >> b) & 1;
      if (ia === ib) continue;
      const t = (iso - val[a]) / (val[b] - val[a]);
      const oa = CORNERS[a], ob = CORNERS[b];
      sx += oa[0] + (ob[0] - oa[0]) * t;
      sy += oa[1] + (ob[1] - oa[1]) * t;
      sz += oa[2] + (ob[2] - oa[2]) * t;
      n++;
    }
    cellVert[(z * cy + y) * cx + x] = verts.length / 3;
    verts.push(origin[0] + (x + sx / n) * cell, origin[1] + (y + sy / n) * cell, origin[2] + (z + sz / n) * cell);
  }
  const idx = [];
  const cv = (x, y, z) => cellVert[(z * cy + y) * cx + x];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, d, c, a, c, b);
    else idx.push(a, b, c, a, c, d);
  };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const s0 = at(x, y, z) >= iso, s1 = at(x + 1, y, z) >= iso;
    if (s0 !== s1) quad(cv(x, y - 1, z - 1), cv(x, y, z - 1), cv(x, y, z), cv(x, y - 1, z), !s0);
  }
  for (let z = 1; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const s0 = at(x, y, z) >= iso, s1 = at(x, y + 1, z) >= iso;
    if (s0 !== s1) quad(cv(x - 1, y, z - 1), cv(x - 1, y, z), cv(x, y, z), cv(x, y, z - 1), !s0);
  }
  for (let z = 0; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const s0 = at(x, y, z) >= iso, s1 = at(x, y, z + 1) >= iso;
    if (s0 !== s1) quad(cv(x - 1, y - 1, z), cv(x, y - 1, z), cv(x, y, z), cv(x - 1, y, z), !s0);
  }
  return { positions: Float32Array.from(verts), indices: Uint32Array.from(idx) };
}

// Laplacian smoothing; Taubin (lambda|mu) alternation by default so volume does not shrink.
export function smoothMeshLaplacian(positions, indices, opts = {}) {
  const iterations = Math.max(0, Math.floor(opts.iterations ?? 2));
  const lambda = opts.lambda ?? 0.5;
  const mu = opts.taubin === false ? lambda : -(opts.mu ?? 0.53);
  const vc = positions.length / 3;
  const out = Float32Array.from(positions);
  if (iterations === 0 || vc === 0) return out;
  const adj = Array.from({ length: vc }, () => new Set());
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    adj[a].add(b); adj[a].add(c); adj[b].add(a); adj[b].add(c); adj[c].add(a); adj[c].add(b);
  }
  const tmp = new Float32Array(out.length);
  const pass = (f) => {
    for (let v = 0; v < vc; v++) {
      const nb = adj[v];
      if (nb.size === 0) { tmp[3 * v] = out[3 * v]; tmp[3 * v + 1] = out[3 * v + 1]; tmp[3 * v + 2] = out[3 * v + 2]; continue; }
      let ax = 0, ay = 0, az = 0;
      for (const j of nb) { ax += out[3 * j]; ay += out[3 * j + 1]; az += out[3 * j + 2]; }
      ax /= nb.size; ay /= nb.size; az /= nb.size;
      tmp[3 * v] = out[3 * v] + f * (ax - out[3 * v]);
      tmp[3 * v + 1] = out[3 * v + 1] + f * (ay - out[3 * v + 1]);
      tmp[3 * v + 2] = out[3 * v + 2] + f * (az - out[3 * v + 2]);
    }
    out.set(tmp);
  };
  for (let it = 0; it < iterations; it++) { pass(lambda); pass(mu); }
  return out;
}

export function computeSmoothVertexNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; // area-weighted
    for (const o of [a, b, c]) { normals[o] += nx; normals[o + 1] += ny; normals[o + 2] += nz; }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (l > 1e-20) { normals[i] /= l; normals[i + 1] /= l; normals[i + 2] /= l; } else normals[i + 1] = 1;
  }
  return normals;
}

export function meshSignedVolume(positions, indices) {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    v += positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1])
      - positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c])
      + positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
  }
  return v / 6;
}

// Full pipeline. `velocities` is optional; when given, spray/droplet/foam classification is
// returned and spray/droplet particles are excluded from the main surface by default.
export function extractLiquidSurface(positions, count, opts = {}) {
  requireFiniteArray(positions, count, 'positions');
  const spacing = posNum(opts.spacing ?? 0.05, 'spacing');
  let classification = null;
  let mask = null;
  if (opts.velocities) {
    classification = classifyLiquidParticles(positions, count, opts.velocities, { spacing, foamSpeed: opts.foamSpeed });
    if (opts.excludeSpray !== false) {
      mask = new Uint8Array(count);
      for (let i = 0; i < count; i++) {
        const l = classification.labels[i];
        mask[i] = l === LIQUID_PARTICLE_CLASS.spray || l === LIQUID_PARTICLE_CLASS.droplet ? 0 : 1;
      }
    }
  }
  const field = buildLiquidDensityField(positions, count, { spacing, cellSize: opts.cellSize, iso: opts.iso, supportScale: opts.supportScale, mask });
  const raw = extractIsoSurface(field);
  const smoothed = smoothMeshLaplacian(raw.positions, raw.indices, {
    iterations: opts.smoothIterations ?? 2, lambda: opts.lambda, mu: opts.mu, taubin: opts.taubin
  });
  const normals = computeSmoothVertexNormals(smoothed, raw.indices);
  const slot = createLiquidMaterialSlot(opts.material);
  const secondary = [];
  if (classification) {
    for (let i = 0; i < count; i++) {
      const l = classification.labels[i];
      if (l !== LIQUID_PARTICLE_CLASS.bulk) secondary.push({ index: i, kind: l });
    }
  }
  return {
    version: LIQUID_SURFACE_VERSION,
    positions: smoothed,
    normals,
    indices: raw.indices,
    vertexCount: smoothed.length / 3,
    triangleCount: raw.indices.length / 3,
    materialSlots: [{ index: 0, name: slot.slot, materialId: slot.materialId, hint: slot.hint }],
    groups: [{ start: 0, count: raw.indices.length, materialSlot: 0 }],
    field: { nx: field.nx, ny: field.ny, nz: field.nz, cell: field.cell, iso: field.iso, coarsened: Boolean(field.coarsened) },
    secondary,
    classification: classification ? classification.counts : null
  };
}
