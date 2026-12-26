// Gap 7 Cloth Solver (G7.11, G7.12) — Pure XPBD cloth with presets, sewing constraints,
// wind/gust forces, spatial-hash self-collision with rest-distance exclusion, and
// substepped swept contact against animated sphere, capsule, and triangle-mesh colliders.
// Preserves existing Gap 3 clothing.mjs / wardrobe-collider.mjs untouched.

import { sampleField } from './sim-field.mjs';
import { PHYSICS_CONVENTIONS, createSeededRng } from './physics-contract.mjs';

export const CLOTH_PRESETS = Object.freeze({
  silk: Object.freeze({
    name: 'silk',
    density: 0.06,
    stretchStiffness: 0.9,
    shearStiffness: 0.45,
    bendStiffness: 0.05,
    stretchCompliance: 1e-6,
    shearCompliance: 8e-5,
    bendCompliance: 5e-3,
    damping: 0.015,
    thickness: 0.0025,
    friction: 0.15,
    airDrag: 0.85,
    restitution: 0.02
  }),
  cotton: Object.freeze({
    name: 'cotton',
    density: 0.16,
    stretchStiffness: 0.94,
    shearStiffness: 0.65,
    bendStiffness: 0.25,
    stretchCompliance: 4e-7,
    shearCompliance: 4e-5,
    bendCompliance: 1.2e-3,
    damping: 0.025,
    thickness: 0.004,
    friction: 0.4,
    airDrag: 0.65,
    restitution: 0.02
  }),
  denim: Object.freeze({
    name: 'denim',
    density: 0.38,
    stretchStiffness: 0.98,
    shearStiffness: 0.82,
    bendStiffness: 0.62,
    stretchCompliance: 1e-7,
    shearCompliance: 1e-5,
    bendCompliance: 2e-4,
    damping: 0.04,
    thickness: 0.006,
    friction: 0.52,
    airDrag: 0.45,
    restitution: 0.01
  }),
  leather: Object.freeze({
    name: 'leather',
    density: 0.72,
    stretchStiffness: 0.99,
    shearStiffness: 0.9,
    bendStiffness: 0.86,
    stretchCompliance: 5e-8,
    shearCompliance: 5e-6,
    bendCompliance: 5e-5,
    damping: 0.055,
    thickness: 0.008,
    friction: 0.45,
    airDrag: 0.3,
    restitution: 0.03
  }),
  canvas: Object.freeze({
    name: 'canvas',
    density: 0.32,
    stretchStiffness: 0.96,
    shearStiffness: 0.78,
    bendStiffness: 0.5,
    stretchCompliance: 2e-7,
    shearCompliance: 2e-5,
    bendCompliance: 4e-4,
    damping: 0.035,
    thickness: 0.0055,
    friction: 0.48,
    airDrag: 0.55,
    restitution: 0.02
  }),
  flag: Object.freeze({
    name: 'flag',
    density: 0.11,
    stretchStiffness: 0.93,
    shearStiffness: 0.6,
    bendStiffness: 0.12,
    stretchCompliance: 6e-7,
    shearCompliance: 5e-5,
    bendCompliance: 2.5e-3,
    damping: 0.012,
    thickness: 0.003,
    friction: 0.25,
    airDrag: 1.15,
    restitution: 0.01
  })
});

export const CLOTH_PRESET_NAMES = Object.freeze(Object.keys(CLOTH_PRESETS));

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function assertFiniteNum(v, label) {
  if (!isFiniteNum(v)) throw new RangeError(`${label} must be a finite number.`);
  return v;
}

function assertVec3(v, label) {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(isFiniteNum)) {
    throw new TypeError(`${label} must be a 3-element array of finite numbers.`);
  }
  return [v[0], v[1], v[2]];
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function stiffnessToCompliance(stiffness, baseScale) {
  const s = clamp(stiffness, 0, 1);
  if (s >= 1) return 0;
  return baseScale * Math.pow(1 - s, 2) / Math.max(s, 0.02);
}

// Deterministic FNV-1a 32-bit hash for mesh topology verification.
export function computeTopologyHash(vertexCount, indices) {
  if (!Number.isInteger(vertexCount) || vertexCount < 0) {
    throw new RangeError('vertexCount must be a non-negative integer.');
  }
  let h = 0x811c9dc5 >>> 0;
  const mix = (n) => {
    h ^= (n >>> 0) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= ((n >>> 8) & 0xff);
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= ((n >>> 16) & 0xff);
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= ((n >>> 24) & 0xff);
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  mix(vertexCount);
  mix(indices.length);
  for (let i = 0; i < indices.length; i++) mix(indices[i]);
  return h.toString(16).padStart(8, '0');
}

export function getClothPreset(name = 'cotton', overrides = {}) {
  if (!Object.hasOwn(CLOTH_PRESETS, name)) {
    throw new RangeError(`Unknown cloth preset: ${String(name)}. Valid presets: ${CLOTH_PRESET_NAMES.join(', ')}.`);
  }
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new TypeError('Preset overrides must be a plain object.');
  }
  const out = { ...CLOTH_PRESETS[name] };
  const limits = {
    density: [1e-4, 20],
    stretchStiffness: [0, 1],
    shearStiffness: [0, 1],
    bendStiffness: [0, 1],
    stretchCompliance: [0, 1],
    shearCompliance: [0, 1],
    bendCompliance: [0, 1],
    damping: [0, 1],
    thickness: [1e-4, 0.2],
    friction: [0, 1],
    airDrag: [0, 10],
    restitution: [0, 1]
  };
  for (const [k, v] of Object.entries(overrides)) {
    if (!Object.hasOwn(limits, k)) {
      throw new RangeError(`Unknown cloth preset setting: ${k}.`);
    }
    const [lo, hi] = limits[k];
    if (!isFiniteNum(v) || v < lo || v > hi) {
      throw new RangeError(`${k} must be a finite number in [${lo}, ${hi}].`);
    }
    out[k] = v;
  }
  // If user overrode stiffness without explicit compliance, derive compliance to match.
  if ('stretchStiffness' in overrides && !('stretchCompliance' in overrides)) {
    out.stretchCompliance = stiffnessToCompliance(out.stretchStiffness, 1e-4);
  }
  if ('shearStiffness' in overrides && !('shearCompliance' in overrides)) {
    out.shearCompliance = stiffnessToCompliance(out.shearStiffness, 5e-4);
  }
  if ('bendStiffness' in overrides && !('bendCompliance' in overrides)) {
    out.bendCompliance = stiffnessToCompliance(out.bendStiffness, 1e-2);
  }
  return out;
}

function edgeKey(a, b, count) {
  return a < b ? a * count + b : b * count + a;
}

function dist3Arr(p, a, b) {
  const ia = a * 3, ib = b * 3;
  return Math.hypot(p[ib] - p[ia], p[ib + 1] - p[ia + 1], p[ib + 2] - p[ia + 2]);
}

function buildTopology(positions, indices) {
  const n = positions.length / 3;
  const edgeMap = new Map();
  const faceOpposite = new Map();
  const near = Array.from({ length: n }, () => new Set());
  const triCount = indices.length / 3;

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3], i1 = indices[t * 3 + 1], i2 = indices[t * 3 + 2];
    const verts = [i0, i1, i2];
    for (let k = 0; k < 3; k++) {
      const a = verts[k], b = verts[(k + 1) % 3], c = verts[(k + 2) % 3];
      const key = edgeKey(a, b, n);
      if (!edgeMap.has(key)) edgeMap.set(key, [a, b]);
      let opp = faceOpposite.get(key);
      if (!opp) { opp = []; faceOpposite.set(key, opp); }
      opp.push(c);
      near[a].add(b);
      near[b].add(a);
    }
  }

  // Separate structural (stretch) edges vs diagonal (shear) edges using quad heuristic:
  // If two triangles share an interior edge and the 4 vertices form a roughly planar quad
  // with interior edge longer than the minimum edge of both triangles, classify it as shear.
  const stretchConstraints = [];
  const shearConstraints = [];
  const bendConstraints = [];

  for (const [key, [a, b]] of edgeMap.entries()) {
    const rest = dist3Arr(positions, a, b);
    const opp = faceOpposite.get(key);
    let isDiag = false;
    if (opp && opp.length === 2) {
      const c = opp[0], d = opp[1];
      const ac = dist3Arr(positions, a, c);
      const bc = dist3Arr(positions, b, c);
      const ad = dist3Arr(positions, a, d);
      const bd = dist3Arr(positions, b, d);
      const maxPerim = Math.max(ac, bc, ad, bd);
      if (rest > maxPerim * 1.15) isDiag = true;
      bendConstraints.push({ a: c, b: d, rest: dist3Arr(positions, c, d), lambda: 0 });
    }
    const constraint = { a, b, rest, lambda: 0 };
    if (isDiag) shearConstraints.push(constraint);
    else stretchConstraints.push(constraint);
  }

  // Two-hop neighborhood for fast self-collision exclusion.
  const exclude = Array.from({ length: n }, (_, i) => {
    const set = new Set([i]);
    for (const nb of near[i]) {
      set.add(nb);
      for (const nb2 of near[nb]) set.add(nb2);
    }
    return set;
  });

  return { stretchConstraints, shearConstraints, bendConstraints, near, exclude };
}

function normalizeWind(wind) {
  if (!wind) {
    return { direction: [1, 0, 0], speed: 0, gustStrength: 0, gustFrequency: 0.7, turbulence: 0 };
  }
  if (typeof wind !== 'object' || Array.isArray(wind)) {
    throw new TypeError('wind must be a plain object.');
  }
  const dir = wind.direction === undefined ? [1, 0, 0] : assertVec3(wind.direction, 'wind.direction');
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  const ndir = len > 1e-9 ? [dir[0] / len, dir[1] / len, dir[2] / len] : [1, 0, 0];
  const speed = wind.speed === undefined ? 0 : assertFiniteNum(wind.speed, 'wind.speed');
  const gustStrength = wind.gustStrength === undefined ? 0 : assertFiniteNum(wind.gustStrength, 'wind.gustStrength');
  const gustFrequency = wind.gustFrequency === undefined ? 0.7 : assertFiniteNum(wind.gustFrequency, 'wind.gustFrequency');
  const turbulence = wind.turbulence === undefined ? 0 : assertFiniteNum(wind.turbulence, 'wind.turbulence');
  if (speed < 0 || gustStrength < 0 || gustFrequency < 0 || turbulence < 0) {
    throw new RangeError('wind speed, gustStrength, gustFrequency, and turbulence must be non-negative.');
  }
  return { direction: ndir, speed, gustStrength, gustFrequency, turbulence };
}

function collectPinnedSet(vertexCount, pinned = [], pinGroups = {}) {
  const set = new Set();
  if (pinned) {
    for (const idx of pinned) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
        throw new RangeError(`Pinned vertex index out of range: ${String(idx)}.`);
      }
      set.add(idx);
    }
  }
  const normalizedGroups = {};
  if (pinGroups && typeof pinGroups === 'object') {
    for (const [groupName, verts] of Object.entries(pinGroups)) {
      if (!Array.isArray(verts)) throw new TypeError(`Pin group "${groupName}" must be an array of vertex indices.`);
      normalizedGroups[groupName] = [];
      for (const idx of verts) {
        if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
          throw new RangeError(`Pin group "${groupName}" vertex index out of range: ${String(idx)}.`);
        }
        normalizedGroups[groupName].push(idx);
        set.add(idx);
      }
    }
  }
  return { pinnedSet: set, pinGroups: normalizedGroups };
}

function computeInverseMasses(positions, indices, density, pinnedSet) {
  const n = positions.length / 3;
  const mass = new Float32Array(n);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3] - ax, by = positions[b * 3 + 1] - ay, bz = positions[b * 3 + 2] - az;
    const cx = positions[c * 3] - ax, cy = positions[c * 3 + 1] - ay, cz = positions[c * 3 + 2] - az;
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
    const triMass = Math.max(0.5 * Math.hypot(nx, ny, nz) * density, 1e-6);
    const share = triMass / 3;
    mass[a] += share;
    mass[b] += share;
    mass[c] += share;
  }
  const invMass = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    invMass[i] = pinnedSet.has(i) ? 0 : (mass[i] > 1e-9 ? 1 / mass[i] : 0);
  }
  return invMass;
}

export function createClothState({
  positions,
  indices,
  uvs = null,
  materialIds = null,
  material = 'cotton',
  overrides = {},
  pinned = [],
  pinGroups = {},
  seams = [],
  attachments = [],
  thickness,
  gravity = PHYSICS_CONVENTIONS.defaultGravity,
  wind = null,
  seed = 1337,
  substeps = 4,
  iterations = 4,
  selfCollision = true,
  restExclusionDistance = null
} = {}) {
  if (!positions || typeof positions.length !== 'number' || positions.length === 0 || positions.length % 3 !== 0) {
    throw new TypeError('Cloth positions must be a non-empty flat array of XYZ triples.');
  }
  if (!indices || typeof indices.length !== 'number' || indices.length === 0 || indices.length % 3 !== 0) {
    throw new TypeError('Cloth indices must be a non-empty flat array of triangle triples.');
  }
  const n = positions.length / 3;
  const pos = Float32Array.from(positions);
  for (let i = 0; i < pos.length; i++) {
    if (!Number.isFinite(pos[i])) throw new RangeError(`Cloth position at index ${i} must be finite.`);
  }
  const idx = Uint32Array.from(indices);
  for (let i = 0; i < idx.length; i++) {
    if (!Number.isInteger(idx[i]) || idx[i] < 0 || idx[i] >= n) {
      throw new RangeError(`Cloth index out of range at ${i}: ${idx[i]}.`);
    }
  }
  let uvCopy = null;
  if (uvs !== null && uvs !== undefined) {
    if (uvs.length !== n * 2) throw new RangeError(`uvs length (${uvs.length}) must equal vertexCount * 2 (${n * 2}).`);
    uvCopy = Float32Array.from(uvs);
    for (let i = 0; i < uvCopy.length; i++) {
      if (!Number.isFinite(uvCopy[i])) throw new RangeError(`UV at index ${i} must be finite.`);
    }
  }
  let matCopy = null;
  const triCount = idx.length / 3;
  if (materialIds !== null && materialIds !== undefined) {
    if (materialIds.length !== triCount) {
      throw new RangeError(`materialIds length (${materialIds.length}) must equal triangle count (${triCount}).`);
    }
    matCopy = Uint32Array.from(materialIds);
  }

  const preset = getClothPreset(material, overrides);
  const effectiveThickness = thickness === undefined ? preset.thickness : assertFiniteNum(thickness, 'thickness');
  if (effectiveThickness <= 0 || effectiveThickness > 0.2) {
    throw new RangeError('thickness must be in (0, 0.2].');
  }
  if (!Number.isInteger(substeps) || substeps < 1 || substeps > 32) {
    throw new RangeError('substeps must be an integer in [1, 32].');
  }
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 16) {
    throw new RangeError('iterations must be an integer in [1, 16].');
  }
  const grav = assertVec3(gravity, 'gravity');
  const normWind = normalizeWind(wind);
  const { pinnedSet, pinGroups: normalizedPinGroups } = collectPinnedSet(n, pinned, pinGroups);

  const normSeams = [];
  for (let i = 0; i < seams.length; i++) {
    const s = seams[i];
    if (!s || !Number.isInteger(s.a) || !Number.isInteger(s.b) || s.a < 0 || s.a >= n || s.b < 0 || s.b >= n || s.a === s.b) {
      throw new RangeError(`Invalid seam constraint at index ${i}.`);
    }
    const restLength = s.restLength === undefined ? 0 : assertFiniteNum(s.restLength, `seams[${i}].restLength`);
    const stiffness = s.stiffness === undefined ? 1 : assertFiniteNum(s.stiffness, `seams[${i}].stiffness`);
    if (restLength < 0 || stiffness < 0 || stiffness > 1) {
      throw new RangeError(`seams[${i}] restLength must be >= 0 and stiffness in [0, 1].`);
    }
    normSeams.push({ a: s.a, b: s.b, restLength, stiffness, active: s.active !== false, lambda: 0 });
  }

  const normAttachments = [];
  for (let i = 0; i < attachments.length; i++) {
    const a = attachments[i];
    if (!a || !Number.isInteger(a.vertex) || a.vertex < 0 || a.vertex >= n) {
      throw new RangeError(`Invalid attachment constraint at index ${i}.`);
    }
    const target = assertVec3(a.target, `attachments[${i}].target`);
    const stiffness = a.stiffness === undefined ? 1 : assertFiniteNum(a.stiffness, `attachments[${i}].stiffness`);
    if (stiffness < 0 || stiffness > 1) {
      throw new RangeError(`attachments[${i}].stiffness must be in [0, 1].`);
    }
    normAttachments.push({ vertex: a.vertex, target, stiffness, active: a.active !== false });
  }

  const topo = buildTopology(pos, idx);
  const invMass = computeInverseMasses(pos, idx, preset.density, pinnedSet);
  const restExclusion = restExclusionDistance === null
    ? effectiveThickness * 2.2
    : assertFiniteNum(restExclusionDistance, 'restExclusionDistance');

  const seedU32 = (Number(seed) >>> 0) || 1;
  return {
    positions: pos,
    restPositions: Float32Array.from(pos),
    prevPositions: Float32Array.from(pos),
    velocities: new Float32Array(n * 3),
    indices: idx,
    uvs: uvCopy,
    materialIds: matCopy,
    vertexCount: n,
    triangleCount: triCount,
    topologyHash: computeTopologyHash(n, idx),
    preset,
    material: material,
    overrides: { ...overrides },
    thickness: effectiveThickness,
    restExclusionDistance: Math.max(0, restExclusion),
    pinned: pinnedSet,
    pinGroups: normalizedPinGroups,
    seams: normSeams,
    attachments: normAttachments,
    gravity: grav,
    wind: normWind,
    seed: seedU32,
    substeps,
    iterations,
    selfCollision: Boolean(selfCollision),
    time: 0,
    stepCount: 0,
    invMass,
    stretchConstraints: topo.stretchConstraints,
    shearConstraints: topo.shearConstraints,
    bendConstraints: topo.bendConstraints,
    near: topo.near,
    exclude: topo.exclude
  };
}

// Helper to build a rectangular cloth grid (flag, curtain, drape, test swatch).
export function createClothGrid({
  width = 1,
  height = 1,
  segmentsX = 8,
  segmentsY = 8,
  origin = [0, 0, 0],
  orientation = 'xy',
  pinMode = 'top',
  material = 'cotton',
  overrides = {},
  wind = null,
  seams = [],
  seed = 1337,
  substeps = 4,
  iterations = 4,
  selfCollision = true,
  thickness
} = {}) {
  assertFiniteNum(width, 'width');
  assertFiniteNum(height, 'height');
  if (width <= 0 || height <= 0) throw new RangeError('width and height must be > 0.');
  if (!Number.isInteger(segmentsX) || segmentsX < 1 || !Number.isInteger(segmentsY) || segmentsY < 1) {
    throw new RangeError('segmentsX and segmentsY must be integers >= 1.');
  }
  const orig = assertVec3(origin, 'origin');
  const cols = segmentsX + 1, rows = segmentsY + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices = new Uint32Array(segmentsX * segmentsY * 6);
  const materialIds = new Uint32Array(segmentsX * segmentsY * 2);

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const u = x / segmentsX;
      const v = y / segmentsY;
      const lx = (u - 0.5) * width;
      const ly = (1 - v) * height;
      if (orientation === 'xz') {
        positions[i * 3] = orig[0] + lx;
        positions[i * 3 + 1] = orig[1];
        positions[i * 3 + 2] = orig[2] + (v - 0.5) * height;
      } else {
        positions[i * 3] = orig[0] + lx;
        positions[i * 3 + 1] = orig[1] + ly;
        positions[i * 3 + 2] = orig[2];
      }
      uvs[i * 2] = u;
      uvs[i * 2 + 1] = 1 - v;
    }
  }

  let ti = 0;
  for (let y = 0; y < segmentsY; y++) {
    for (let x = 0; x < segmentsX; x++) {
      const a = y * cols + x;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if ((x + y) % 2 === 0) {
        indices[ti * 3] = a; indices[ti * 3 + 1] = c; indices[ti * 3 + 2] = b; ti++;
        indices[ti * 3] = b; indices[ti * 3 + 1] = c; indices[ti * 3 + 2] = d; ti++;
      } else {
        indices[ti * 3] = a; indices[ti * 3 + 1] = c; indices[ti * 3 + 2] = d; ti++;
        indices[ti * 3] = a; indices[ti * 3 + 1] = d; indices[ti * 3 + 2] = b; ti++;
      }
    }
  }

  const pinGroups = {};
  if (pinMode === 'top') {
    pinGroups.top = Array.from({ length: cols }, (_, x) => x);
  } else if (pinMode === 'left') {
    pinGroups.left = Array.from({ length: rows }, (_, y) => y * cols);
  } else if (pinMode === 'corners') {
    pinGroups.corners = [0, cols - 1];
  } else if (pinMode === 'none') {
    // no pins
  } else {
    throw new RangeError(`Unknown pinMode: ${String(pinMode)}.`);
  }

  return createClothState({
    positions,
    indices,
    uvs,
    materialIds,
    material,
    overrides,
    pinGroups,
    seams,
    wind,
    seed,
    substeps,
    iterations,
    selfCollision,
    thickness
  });
}

// Pure JSON-serializable snapshot for undo/reset/persistence.
export function snapshotClothState(state) {
  return {
    positions: Array.from(state.positions),
    restPositions: Array.from(state.restPositions),
    prevPositions: Array.from(state.prevPositions),
    velocities: Array.from(state.velocities),
    indices: Array.from(state.indices),
    uvs: state.uvs ? Array.from(state.uvs) : null,
    materialIds: state.materialIds ? Array.from(state.materialIds) : null,
    material: state.material,
    overrides: { ...state.overrides },
    thickness: state.thickness,
    restExclusionDistance: state.restExclusionDistance,
    pinned: Array.from(state.pinned),
    pinGroups: structuredClone(state.pinGroups),
    seams: state.seams.map((s) => ({ a: s.a, b: s.b, restLength: s.restLength, stiffness: s.stiffness, active: s.active })),
    attachments: state.attachments.map((a) => ({ vertex: a.vertex, target: [...a.target], stiffness: a.stiffness, active: a.active })),
    gravity: [...state.gravity],
    wind: structuredClone(state.wind),
    seed: state.seed,
    substeps: state.substeps,
    iterations: state.iterations,
    selfCollision: state.selfCollision,
    time: state.time,
    stepCount: state.stepCount
  };
}

export function restoreClothState(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') throw new TypeError('Cloth snapshot must be an object.');
  const state = createClothState({
    positions: snapshot.restPositions ?? snapshot.positions,
    indices: snapshot.indices,
    uvs: snapshot.uvs ?? null,
    materialIds: snapshot.materialIds ?? null,
    material: snapshot.material ?? 'cotton',
    overrides: snapshot.overrides ?? {},
    pinned: snapshot.pinned ?? [],
    pinGroups: snapshot.pinGroups ?? {},
    seams: snapshot.seams ?? [],
    attachments: snapshot.attachments ?? [],
    thickness: snapshot.thickness,
    gravity: snapshot.gravity ?? PHYSICS_CONVENTIONS.defaultGravity,
    wind: snapshot.wind ?? null,
    seed: snapshot.seed ?? 1337,
    substeps: snapshot.substeps ?? 4,
    iterations: snapshot.iterations ?? 4,
    selfCollision: snapshot.selfCollision ?? true,
    restExclusionDistance: snapshot.restExclusionDistance ?? null
  });
  const n3 = state.vertexCount * 3;
  if (snapshot.positions && snapshot.positions.length === n3) {
    for (let i = 0; i < n3; i++) state.positions[i] = assertFiniteNum(snapshot.positions[i], `snapshot.positions[${i}]`);
  }
  if (snapshot.prevPositions && snapshot.prevPositions.length === n3) {
    for (let i = 0; i < n3; i++) state.prevPositions[i] = assertFiniteNum(snapshot.prevPositions[i], `snapshot.prevPositions[${i}]`);
  } else {
    state.prevPositions.set(state.positions);
  }
  if (snapshot.velocities && snapshot.velocities.length === n3) {
    for (let i = 0; i < n3; i++) state.velocities[i] = assertFiniteNum(snapshot.velocities[i], `snapshot.velocities[${i}]`);
  }
  state.time = assertFiniteNum(snapshot.time ?? 0, 'snapshot.time');
  state.stepCount = Number.isInteger(snapshot.stepCount) && snapshot.stepCount >= 0 ? snapshot.stepCount : 0;
  return state;
}

// ---------- XPBD Constraint Solvers ----------

function solveDistanceConstraint(pos, invMass, a, b, restLen, compliance, subDt, c) {
  const wa = invMass[a], wb = invMass[b];
  const wSum = wa + wb;
  if (wSum <= 0) return;

  const ia = a * 3, ib = b * 3;
  const dx = pos[ib] - pos[ia];
  const dy = pos[ib + 1] - pos[ia + 1];
  const dz = pos[ib + 2] - pos[ia + 2];
  const d = Math.hypot(dx, dy, dz);
  if (d < 1e-9) return;

  const C = d - restLen;
  const alpha = compliance / (subDt * subDt);
  const deltaLambda = (-C - alpha * c.lambda) / (wSum + alpha);
  c.lambda += deltaLambda;

  const s = deltaLambda / d;
  const nx = dx * s, ny = dy * s, nz = dz * s;
  if (wa > 0) {
    pos[ia] -= nx * wa;
    pos[ia + 1] -= ny * wa;
    pos[ia + 2] -= nz * wa;
  }
  if (wb > 0) {
    pos[ib] += nx * wb;
    pos[ib + 1] += ny * wb;
    pos[ib + 2] += nz * wb;
  }
}

// ---------- Spatial Hash Self-Collision ----------

function resolveSelfCollisions(state, minDist) {
  const pos = state.positions;
  const n = state.vertexCount;
  const invMass = state.invMass;
  const exclude = state.exclude;
  const restPos = state.restPositions;
  const restExcSq = state.restExclusionDistance * state.restExclusionDistance;
  const cellSize = Math.max(minDist, 1e-4);
  const invCell = 1 / cellSize;
  const grid = new Map();

  const keyOf = (cx, cy, cz) => `${cx},${cy},${cz}`;
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(pos[i * 3] * invCell);
    const cy = Math.floor(pos[i * 3 + 1] * invCell);
    const cz = Math.floor(pos[i * 3 + 2] * invCell);
    const k = keyOf(cx, cy, cz);
    let bucket = grid.get(k);
    if (!bucket) { bucket = []; grid.set(k, bucket); }
    bucket.push(i);
  }

  let contacts = 0;
  const minDistSq = minDist * minDist;
  for (let i = 0; i < n; i++) {
    const ix = pos[i * 3], iy = pos[i * 3 + 1], iz = pos[i * 3 + 2];
    const cx = Math.floor(ix * invCell);
    const cy = Math.floor(iy * invCell);
    const cz = Math.floor(iz * invCell);
    const exSet = exclude[i];
    const wi = invMass[i];

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(keyOf(cx + dx, cy + dy, cz + dz));
          if (!bucket) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            const j = bucket[bi];
            if (j <= i) continue;
            if (exSet.has(j)) continue;
            // Rest-distance exclusion prevents rest-folded seams/creases from exploding.
            const rdx = restPos[j * 3] - restPos[i * 3];
            const rdy = restPos[j * 3 + 1] - restPos[i * 3 + 1];
            const rdz = restPos[j * 3 + 2] - restPos[i * 3 + 2];
            if (rdx * rdx + rdy * rdy + rdz * rdz < restExcSq) continue;

            const vx = pos[j * 3] - pos[i * 3];
            const vy = pos[j * 3 + 1] - pos[i * 3 + 1];
            const vz = pos[j * 3 + 2] - pos[i * 3 + 2];
            const d2 = vx * vx + vy * vy + vz * vz;
            if (d2 >= minDistSq) continue;

            const wj = invMass[j];
            const wSum = wi + wj;
            if (wSum <= 0) continue;

            const d = Math.sqrt(d2);
            const nx = d > 1e-9 ? vx / d : 0;
            const ny = d > 1e-9 ? vy / d : 1;
            const nz = d > 1e-9 ? vz / d : 0;
            const push = (minDist - d) / wSum;
            if (wi > 0) {
              pos[i * 3] -= nx * push * wi;
              pos[i * 3 + 1] -= ny * push * wi;
              pos[i * 3 + 2] -= nz * push * wi;
            }
            if (wj > 0) {
              pos[j * 3] += nx * push * wj;
              pos[j * 3 + 1] += ny * push * wj;
              pos[j * 3 + 2] += nz * push * wj;
            }
            contacts++;
          }
        }
      }
    }
  }
  return contacts;
}

// ---------- Animated Collider Helpers & Swept Contact ----------

function lerp3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function closestPointOnSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const l2 = abx * abx + aby * aby + abz * abz;
  const t = l2 > 1e-12 ? clamp((apx * abx + apy * aby + apz * abz) / l2, 0, 1) : 0;
  return [ax + abx * t, ay + aby * t, az + abz * t];
}

function closestPointOnTriangle(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return [ax, ay, az];

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return [bx, by, bz];

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [ax + abx * v, ay + aby * v, az + abz * v];
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return [cx, cy, cz];

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [ax + acx * w, ay + acy * w, az + acz * w];
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return [bx + (cx - bx) * w, by + (cy - by) * w, bz + (cz - bz) * w];
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return [ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
}

const fieldHit = new Float64Array(4);
function validateCollider(col, idx) {
  if (!col || typeof col !== 'object') throw new TypeError(`colliders[${idx}] must be an object.`);
  const type = col.type ?? (col.center ? 'sphere' : col.a && col.b ? 'capsule' : null);
  if (type === 'sphere') {
    const center = assertVec3(col.center, `colliders[${idx}].center`);
    const prevCenter = col.prevCenter ? assertVec3(col.prevCenter, `colliders[${idx}].prevCenter`) : center;
    const radius = assertFiniteNum(col.radius, `colliders[${idx}].radius`);
    if (radius <= 0) throw new RangeError(`colliders[${idx}].radius must be > 0.`);
    const friction = col.friction === undefined ? 0.4 : clamp(assertFiniteNum(col.friction, `colliders[${idx}].friction`), 0, 1);
    return { type: 'sphere', center, prevCenter, radius, friction };
  }
  if (type === 'capsule') {
    const a = assertVec3(col.a, `colliders[${idx}].a`);
    const b = assertVec3(col.b, `colliders[${idx}].b`);
    const prevA = col.prevA ? assertVec3(col.prevA, `colliders[${idx}].prevA`) : a;
    const prevB = col.prevB ? assertVec3(col.prevB, `colliders[${idx}].prevB`) : b;
    const radius = assertFiniteNum(col.radius, `colliders[${idx}].radius`);
    if (radius <= 0) throw new RangeError(`colliders[${idx}].radius must be > 0.`);
    const friction = col.friction === undefined ? 0.4 : clamp(assertFiniteNum(col.friction, `colliders[${idx}].friction`), 0, 1);
    return { type: 'capsule', a, b, prevA, prevB, radius, friction };
  }
  if (type === 'mesh') {
    if (!col.positions || col.positions.length % 3 !== 0 || !col.indices || col.indices.length % 3 !== 0) {
      throw new TypeError(`colliders[${idx}] mesh must have flat positions and indices triples.`);
    }
    const friction = col.friction === undefined ? 0.4 : clamp(assertFiniteNum(col.friction, `colliders[${idx}].friction`), 0, 1);
    return {
      type: 'mesh',
      positions: col.positions,
      prevPositions: col.prevPositions ?? col.positions,
      indices: col.indices,
      friction
    };
  }
  if (type === 'field') {
    if (!col.field?.dist) throw new TypeError(`colliders[${idx}] needs a distance grid.`);
    return { type, field: col.field, floor: col.floor ?? -Infinity, friction: clamp(assertFiniteNum(col.friction ?? 0.4, `colliders[${idx}].friction`), 0, 1) };
  }
  throw new RangeError(`Unsupported collider type at colliders[${idx}]: ${String(col.type)}.`);
}

function resolveColliderContacts(state, colliders, subU, thickness, prevSubU = subU) {
  const pos = state.positions;
  const prev = state.prevPositions;
  const n = state.vertexCount;
  const invMass = state.invMass;
  const clothFriction = state.preset.friction;
  let contacts = 0;

  for (let ci = 0; ci < colliders.length; ci++) {
    const col = colliders[ci];
    const mu = clamp((clothFriction + col.friction) * 0.5, 0, 1);

    if (col.type === 'field') {
      for (let i = 0; i < n; i++) {
        if (invMass[i] <= 0) continue;
        const idx = i * 3;
        sampleField(col.field, pos[idx], pos[idx + 1], pos[idx + 2], fieldHit);
        let push = thickness - fieldHit[0];
        if (pos[idx + 1] - col.floor < thickness && !(push > thickness - pos[idx + 1] + col.floor)) {
          push = thickness - pos[idx + 1] + col.floor;
          fieldHit[1] = 0; fieldHit[2] = 1; fieldHit[3] = 0;
        }
        if (push <= 1e-6) continue;
        for (let k = 0; k < 3; k++) {
          pos[idx + k] += fieldHit[k + 1] * push;
          prev[idx + k] += (pos[idx + k] - prev[idx + k]) * mu;
        }
        contacts++;
      }
    } else if (col.type === 'sphere') {
      const c = lerp3(col.prevCenter, col.center, subU);
      const r = col.radius + thickness;
      for (let i = 0; i < n; i++) {
        if (invMass[i] <= 0) continue;
        const idx = i * 3;
        const dx = pos[idx] - c[0], dy = pos[idx + 1] - c[1], dz = pos[idx + 2] - c[2];
        const d = Math.hypot(dx, dy, dz);
        if (d < r - 1e-6) {
          const nx = d > 1e-9 ? dx / d : 0;
          const ny = d > 1e-9 ? dy / d : 1;
          const nz = d > 1e-9 ? dz / d : 0;
          pos[idx] = c[0] + nx * r;
          pos[idx + 1] = c[1] + ny * r;
          pos[idx + 2] = c[2] + nz * r;
          prev[idx] += (pos[idx] - prev[idx]) * mu;
          prev[idx + 1] += (pos[idx + 1] - prev[idx + 1]) * mu;
          prev[idx + 2] += (pos[idx + 2] - prev[idx + 2]) * mu;
          contacts++;
        }
      }
    } else if (col.type === 'capsule') {
      const a = lerp3(col.prevA, col.a, subU);
      const b = lerp3(col.prevB, col.b, subU);
      const r = col.radius + thickness;
      for (let i = 0; i < n; i++) {
        if (invMass[i] <= 0) continue;
        const idx = i * 3;
        const px = pos[idx], py = pos[idx + 1], pz = pos[idx + 2];
        const cp = closestPointOnSegment(px, py, pz, a[0], a[1], a[2], b[0], b[1], b[2]);
        const dx = px - cp[0], dy = py - cp[1], dz = pz - cp[2];
        const d = Math.hypot(dx, dy, dz);
        if (d < r - 1e-6) {
          let nx, ny, nz;
          if (d > 1e-9) {
            nx = dx / d; ny = dy / d; nz = dz / d;
          } else {
            const ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
            const perp = Math.abs(ax) < Math.abs(ay) + Math.abs(az) ? [0, az, -ay] : [-az, 0, ax];
            const plen = Math.hypot(perp[0], perp[1], perp[2]);
            nx = plen > 1e-9 ? perp[0] / plen : 1;
            ny = plen > 1e-9 ? perp[1] / plen : 0;
            nz = plen > 1e-9 ? perp[2] / plen : 0;
          }
          pos[idx] = cp[0] + nx * r;
          pos[idx + 1] = cp[1] + ny * r;
          pos[idx + 2] = cp[2] + nz * r;
          prev[idx] += (pos[idx] - prev[idx]) * mu;
          prev[idx + 1] += (pos[idx + 1] - prev[idx + 1]) * mu;
          prev[idx + 2] += (pos[idx + 2] - prev[idx + 2]) * mu;
          contacts++;
        }
      }
    } else if (col.type === 'mesh') {
      const mpos = col.positions;
      const mprev = col.prevPositions;
      const midx = col.indices;
      for (let i = 0; i < n; i++) {
        if (invMass[i] <= 0) continue;
        const idx = i * 3;
        const px = pos[idx], py = pos[idx + 1], pz = pos[idx + 2];
        const ppx = prev[idx], ppy = prev[idx + 1], ppz = prev[idx + 2];
        for (let t = 0; t < midx.length; t += 3) {
          const v0 = midx[t] * 3, v1 = midx[t + 1] * 3, v2 = midx[t + 2] * 3;
          const ax = mprev[v0] + (mpos[v0] - mprev[v0]) * subU;
          const ay = mprev[v0 + 1] + (mpos[v0 + 1] - mprev[v0 + 1]) * subU;
          const az = mprev[v0 + 2] + (mpos[v0 + 2] - mprev[v0 + 2]) * subU;
          const bx = mprev[v1] + (mpos[v1] - mprev[v1]) * subU;
          const by = mprev[v1 + 1] + (mpos[v1 + 1] - mprev[v1 + 1]) * subU;
          const bz = mprev[v1 + 2] + (mpos[v1 + 2] - mprev[v1 + 2]) * subU;
          const cx = mprev[v2] + (mpos[v2] - mprev[v2]) * subU;
          const cy = mprev[v2 + 1] + (mpos[v2 + 1] - mprev[v2 + 1]) * subU;
          const cz = mprev[v2 + 2] + (mpos[v2 + 2] - mprev[v2 + 2]) * subU;

          const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
          const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
          let fnx = e1y * e2z - e1z * e2y;
          let fny = e1z * e2x - e1x * e2z;
          let fnz = e1x * e2y - e1y * e2x;
          const flen = Math.hypot(fnx, fny, fnz);
          if (flen <= 1e-9) continue;
          fnx /= flen; fny /= flen; fnz /= flen;

          const cp = closestPointOnTriangle(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz);
          const dx = px - cp[0], dy = py - cp[1], dz = pz - cp[2];
          const d = Math.hypot(dx, dy, dz);

          // Check swept crossing between previous substep pose and current substep pose
          let sweptCross = false;
          let crossSign = 1;
          if (prevSubU !== subU) {
            const pax = mprev[v0] + (mpos[v0] - mprev[v0]) * prevSubU;
            const pay = mprev[v0 + 1] + (mpos[v0 + 1] - mprev[v0 + 1]) * prevSubU;
            const paz = mprev[v0 + 2] + (mpos[v0 + 2] - mprev[v0 + 2]) * prevSubU;
            const prevSigned = (ppx - pax) * fnx + (ppy - pay) * fny + (ppz - paz) * fnz;
            const currSigned = (px - ax) * fnx + (py - ay) * fny + (pz - az) * fnz;
            if ((prevSigned > 0 && currSigned < 0) || (prevSigned < 0 && currSigned > 0)) {
              // Ensure vertex projection onto current triangle plane lies inside/near triangle
              const planeDist = Math.abs(currSigned);
              if (Math.abs(d - planeDist) < thickness * 2 + 1e-3) {
                sweptCross = true;
                crossSign = prevSigned >= 0 ? 1 : -1;
              }
            }
          }

          if (d < thickness - 1e-6 || sweptCross) {
            const side = sweptCross ? crossSign : ((dx * fnx + dy * fny + dz * fnz) >= 0 ? 1 : -1);
            pos[idx] = cp[0] + fnx * thickness * side;
            pos[idx + 1] = cp[1] + fny * thickness * side;
            pos[idx + 2] = cp[2] + fnz * thickness * side;
            prev[idx] += (pos[idx] - prev[idx]) * mu;
            prev[idx + 1] += (pos[idx + 1] - prev[idx + 1]) * mu;
            prev[idx + 2] += (pos[idx + 2] - prev[idx + 2]) * mu;
            contacts++;
            break;
          }
        }
      }
    }
  }
  return contacts;
}

// ---------- Aerodynamic Wind Force ----------

function applyWindForces(state, wind, time, subDt) {
  if (!wind || (wind.speed <= 0 && wind.gustStrength <= 0 && wind.turbulence <= 0)) return;
  const pos = state.positions;
  const vel = state.velocities;
  const idx = state.indices;
  const invMass = state.invMass;
  const drag = state.preset.airDrag;

  const gust = wind.gustStrength * Math.sin(time * wind.gustFrequency * Math.PI * 2);
  const rng = createSeededRng((state.seed ^ Math.floor(time * 1000)) >>> 0);
  const turb = wind.turbulence;
  const wx = wind.direction[0] * (wind.speed + gust) + (turb > 0 ? (rng() - 0.5) * 2 * turb : 0);
  const wy = wind.direction[1] * (wind.speed + gust) + (turb > 0 ? (rng() - 0.5) * 2 * turb : 0);
  const wz = wind.direction[2] * (wind.speed + gust) + (turb > 0 ? (rng() - 0.5) * 2 * turb : 0);

  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    const ia = a * 3, ib = b * 3, ic = c * 3;
    const e1x = pos[ib] - pos[ia], e1y = pos[ib + 1] - pos[ia + 1], e1z = pos[ib + 2] - pos[ia + 2];
    const e2x = pos[ic] - pos[ia], e2y = pos[ic + 1] - pos[ia + 1], e2z = pos[ic + 2] - pos[ia + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const area2 = Math.hypot(nx, ny, nz);
    if (area2 < 1e-9) continue;

    const vx = wx - (vel[ia] + vel[ib] + vel[ic]) / 3;
    const vy = wy - (vel[ia + 1] + vel[ib + 1] + vel[ic + 1]) / 3;
    const vz = wz - (vel[ia + 2] + vel[ib + 2] + vel[ic + 2]) / 3;
    const dot = (nx * vx + ny * vy + nz * vz) / area2;
    const area = area2 * 0.5;
    // Combine normal aerodynamic pressure + slight tangential drag so wind parallel to a flag still ripples it.
    const fScale = drag * area * subDt / 3;
    const fx = ((nx / area2) * dot * 1.0 + vx * 0.18) * fScale;
    const fy = ((ny / area2) * dot * 1.0 + vy * 0.18) * fScale;
    const fz = ((nz / area2) * dot * 1.0 + vz * 0.18) * fScale;

    if (invMass[a] > 0) { vel[ia] += fx * invMass[a]; vel[ia + 1] += fy * invMass[a]; vel[ia + 2] += fz * invMass[a]; }
    if (invMass[b] > 0) { vel[ib] += fx * invMass[b]; vel[ib + 1] += fy * invMass[b]; vel[ib + 2] += fz * invMass[b]; }
    if (invMass[c] > 0) { vel[ic] += fx * invMass[c]; vel[ic + 1] += fy * invMass[c]; vel[ic + 2] += fz * invMass[c]; }
  }
}

// ---------- Main XPBD Step ----------

export function stepCloth(state, dt = PHYSICS_CONVENTIONS.defaultFixedDt, colliders = [], opts = {}) {
  if (!state || !state.positions || !state.indices) throw new TypeError('Invalid cloth state.');
  assertFiniteNum(dt, 'dt');
  if (dt <= 0 || dt > 0.25) throw new RangeError('dt must be in (0, 0.25] seconds.');
  if (!Array.isArray(colliders)) throw new TypeError('colliders must be an array.');
  const validatedColliders = colliders.map(validateCollider);

  const substeps = opts.substeps ?? state.substeps;
  const iterations = opts.iterations ?? state.iterations;
  const selfCollide = opts.selfCollision ?? state.selfCollision;
  const wind = opts.wind !== undefined ? normalizeWind(opts.wind) : state.wind;
  const gravity = opts.gravity !== undefined ? assertVec3(opts.gravity, 'gravity') : state.gravity;

  if (!Number.isInteger(substeps) || substeps < 1 || substeps > 32) {
    throw new RangeError('substeps must be an integer in [1, 32].');
  }
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 16) {
    throw new RangeError('iterations must be an integer in [1, 16].');
  }

  const subDt = dt / substeps;
  const pos = state.positions;
  const prev = state.prevPositions;
  const vel = state.velocities;
  const invMass = state.invMass;
  const n = state.vertexCount;
  const dampingFactor = Math.max(0, 1 - state.preset.damping);
  const { stretchCompliance, shearCompliance, bendCompliance } = state.preset;

  let selfCollisionPairs = 0;
  let colliderContacts = 0;

  for (let s = 0; s < substeps; s++) {
    const subTime = state.time + (s + 1) * subDt;
    const prevSubU = s / substeps;
    const subU = (s + 1) / substeps;

    // 1. Reset Lagrange multipliers
    for (let i = 0; i < state.stretchConstraints.length; i++) state.stretchConstraints[i].lambda = 0;
    for (let i = 0; i < state.shearConstraints.length; i++) state.shearConstraints[i].lambda = 0;
    for (let i = 0; i < state.bendConstraints.length; i++) state.bendConstraints[i].lambda = 0;
    for (let i = 0; i < state.seams.length; i++) state.seams[i].lambda = 0;

    // 2. Apply gravity + wind forces & predict positions
    applyWindForces(state, wind, subTime, subDt);

    for (let i = 0; i < n; i++) {
      const idx = i * 3;
      if (invMass[i] <= 0) {
        prev[idx] = pos[idx];
        prev[idx + 1] = pos[idx + 1];
        prev[idx + 2] = pos[idx + 2];
        vel[idx] = vel[idx + 1] = vel[idx + 2] = 0;
        continue;
      }
      prev[idx] = pos[idx];
      prev[idx + 1] = pos[idx + 1];
      prev[idx + 2] = pos[idx + 2];

      vel[idx] = (vel[idx] + gravity[0] * subDt) * dampingFactor;
      vel[idx + 1] = (vel[idx + 1] + gravity[1] * subDt) * dampingFactor;
      vel[idx + 2] = (vel[idx + 2] + gravity[2] * subDt) * dampingFactor;

      pos[idx] += vel[idx] * subDt;
      pos[idx + 1] += vel[idx + 1] * subDt;
      pos[idx + 2] += vel[idx + 2] * subDt;
    }

    // 3. Solve XPBD constraints (stretch, shear, bend, seams, attachments)
    for (let it = 0; it < iterations; it++) {
      for (let i = 0; i < state.stretchConstraints.length; i++) {
        const c = state.stretchConstraints[i];
        solveDistanceConstraint(pos, invMass, c.a, c.b, c.rest, stretchCompliance, subDt, c);
      }
      for (let i = 0; i < state.shearConstraints.length; i++) {
        const c = state.shearConstraints[i];
        solveDistanceConstraint(pos, invMass, c.a, c.b, c.rest, shearCompliance, subDt, c);
      }
      for (let i = 0; i < state.bendConstraints.length; i++) {
        const c = state.bendConstraints[i];
        solveDistanceConstraint(pos, invMass, c.a, c.b, c.rest, bendCompliance, subDt, c);
      }
      for (let i = 0; i < state.seams.length; i++) {
        const seam = state.seams[i];
        if (!seam.active) continue;
        const sc = stiffnessToCompliance(seam.stiffness, 1e-4);
        solveDistanceConstraint(pos, invMass, seam.a, seam.b, seam.restLength, sc, subDt, seam);
      }
      for (let i = 0; i < state.attachments.length; i++) {
        const att = state.attachments[i];
        if (!att.active || invMass[att.vertex] <= 0) continue;
        const idx = att.vertex * 3;
        pos[idx] += (att.target[0] - pos[idx]) * att.stiffness;
        pos[idx + 1] += (att.target[1] - pos[idx + 1]) * att.stiffness;
        pos[idx + 2] += (att.target[2] - pos[idx + 2]) * att.stiffness;
      }

      // 4. Swept / interpolated collider contacts
      if (validatedColliders.length > 0) {
        colliderContacts += resolveColliderContacts(state, validatedColliders, subU, state.thickness, prevSubU);
      }
    }

    // 5. Spatial-hash self-collision once per substep (after constraint solve)
    if (selfCollide) {
      selfCollisionPairs += resolveSelfCollisions(state, state.thickness * 2);
    }

    // 6. Update velocities from corrected positions
    const invDt = 1 / subDt;
    for (let i = 0; i < n; i++) {
      if (invMass[i] <= 0) continue;
      const idx = i * 3;
      vel[idx] = (pos[idx] - prev[idx]) * invDt;
      vel[idx + 1] = (pos[idx + 1] - prev[idx + 1]) * invDt;
      vel[idx + 2] = (pos[idx + 2] - prev[idx + 2]) * invDt;
    }
  }

  state.time += dt;
  state.stepCount += 1;

  const stats = computeClothStats(state);
  return {
    time: state.time,
    stepCount: state.stepCount,
    substeps,
    iterations,
    selfCollisionPairs,
    colliderContacts,
    maxStretch: stats.maxStretch,
    meanStretch: stats.meanStretch,
    finite: stats.finite,
    topologyHash: state.topologyHash
  };
}

export function computeClothStats(state) {
  let maxStretch = 0;
  let sumStretch = 0;
  let count = 0;
  const allEdges = [state.stretchConstraints, state.shearConstraints];
  for (const list of allEdges) {
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.rest <= 1e-9) continue;
      const ratio = dist3Arr(state.positions, c.a, c.b) / c.rest;
      if (ratio > maxStretch) maxStretch = ratio;
      sumStretch += ratio;
      count++;
    }
  }
  let finite = true;
  for (let i = 0; i < state.positions.length; i++) {
    if (!Number.isFinite(state.positions[i])) { finite = false; break; }
  }
  return {
    maxStretch,
    meanStretch: count > 0 ? sumStretch / count : 1,
    finite
  };
}

// ---------- Gap 3 clothing.mjs Interoperability ----------

const GAP3_PRESET_MAP = Object.freeze({
  cotton: 'cotton',
  silk: 'silk',
  denim: 'denim',
  leather: 'leather',
  wool: 'canvas'
});

export function fromGap3Garment(garment, opts = {}) {
  if (!garment || !garment.positions || !garment.indices) {
    throw new TypeError('Expected a Gap 3 garment object with positions and indices.');
  }
  const fabricName = garment.fabric?.name ?? opts.material ?? 'cotton';
  const mappedPreset = GAP3_PRESET_MAP[fabricName] ?? 'cotton';
  const pinned = garment.pinned instanceof Set ? Array.from(garment.pinned) : (Array.isArray(garment.pinned) ? garment.pinned : []);
  const overrides = { ...(opts.overrides ?? {}) };
  if (garment.fabric && isFiniteNum(garment.fabric.thickness) && overrides.thickness === undefined) {
    overrides.thickness = garment.fabric.thickness;
  }
  if (garment.fabric && isFiniteNum(garment.fabric.friction) && overrides.friction === undefined) {
    overrides.friction = garment.fabric.friction;
  }
  if (garment.fabric && isFiniteNum(garment.fabric.damping) && overrides.damping === undefined) {
    overrides.damping = garment.fabric.damping;
  }
  return createClothState({
    positions: garment.positions,
    indices: garment.indices,
    pinned,
    material: mappedPreset,
    overrides,
    wind: opts.wind ?? null,
    gravity: opts.gravity ?? PHYSICS_CONVENTIONS.defaultGravity,
    seed: opts.seed ?? 1337,
    substeps: opts.substeps ?? 4,
    iterations: opts.iterations ?? 4,
    selfCollision: opts.selfCollision ?? true
  });
}

export function toGap3Garment(state) {
  return {
    positions: Float32Array.from(state.positions),
    indices: Uint32Array.from(state.indices),
    pinned: new Set(state.pinned),
    fabric: {
      stretch: state.preset.stretchStiffness,
      bend: state.preset.bendStiffness,
      damping: state.preset.damping,
      thickness: state.thickness,
      friction: state.preset.friction
    }
  };
}
