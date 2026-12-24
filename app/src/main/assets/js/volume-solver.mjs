// Gap 7 volumetric gas solver (G7.19–G7.21, G7.23): 2D/3D Eulerian smoke & fire
// with Gauss-Seidel/Jacobi pressure projection, CFL substepping, vorticity confinement,
// obstacle voxel masks, combustion approximation, bounded cache, and flipbook/bake descriptors.
// Uses shared conventions from physics-contract.mjs. Does not modify fluid-core.mjs.

import {
  QUALITY_PROFILES,
  createSeededRng,
  createBakeSampleContract,
  makePhysicsIssue,
  okResult,
  failResult
} from './physics-contract.mjs';

export const VOLUME_SCHEMA = 'sculta.volume-state';
export const VOLUME_SCHEMA_VERSION = 1;

export const VOLUME_QUALITY_PROFILES = Object.freeze({
  low: Object.freeze({ dims: Object.freeze([16, 20, 1]), iterations: 10, raySteps: 16, shadowSteps: 4, previewWidth: 64, previewHeight: 64 }),
  balanced: Object.freeze({ dims: Object.freeze([24, 32, 16]), iterations: 16, raySteps: 28, shadowSteps: 6, previewWidth: 96, previewHeight: 96 }),
  high: Object.freeze({ dims: Object.freeze([32, 48, 24]), iterations: 24, raySteps: 48, shadowSteps: 10, previewWidth: 128, previewHeight: 128 }),
  'offline-bake': Object.freeze({ dims: Object.freeze([64, 96, 48]), iterations: 40, raySteps: 96, shadowSteps: 16, previewWidth: 256, previewHeight: 256 }),
  custom: Object.freeze({ dims: Object.freeze([24, 32, 16]), iterations: 16, raySteps: 28, shadowSteps: 6, previewWidth: 96, previewHeight: 96 })
});

export const BOUNDARY_MODES = Object.freeze(['closed', 'open-top', 'open']);
export const PRESSURE_SOLVERS = Object.freeze(['gauss-seidel', 'jacobi']);
export const ADVECTION_SCHEMES = Object.freeze(['maccormack', 'semi-lagrangian']);

const QUALITY_SET = new Set(QUALITY_PROFILES);
const BOUNDARY_SET = new Set(BOUNDARY_MODES);
const SOLVER_SET = new Set(PRESSURE_SOLVERS);
const ADVECTION_SET = new Set(ADVECTION_SCHEMES);

const MAX_CELLS = 512 * 1024;
const DEFAULT_MAX_SUBSTEPS = 8;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function hash3(ix, iy, iz, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) * (2 / 4294967295) - 1;
}

function valueNoise3(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm3(x, y, z, seed) {
  return (
    valueNoise3(x, y, z, seed) * 0.5714 +
    valueNoise3(x * 2.03 + 17.1, y * 2.03 - 11.7, z * 2.03 + 5.3, seed ^ 0x9e3779b9) * 0.2857 +
    valueNoise3(x * 4.07 - 7.3, y * 4.07 + 23.9, z * 4.07 - 19.1, seed ^ 0x85ebca6b) * 0.1429
  );
}

function sampleCurlTurbulence(x, y, z, time, seed, is3D, out) {
  const freq = 4.2;
  const sx = x * freq;
  const sy = y * freq - time * 1.65;
  const sz = z * freq + time * 0.7;
  const eps = 0.08;
  const inv2Eps = 0.5 / eps;

  if (!is3D) {
    const dPsiDy = (fbm3(sx, sy + eps, sz, seed) - fbm3(sx, sy - eps, sz, seed)) * inv2Eps;
    const dPsiDx = (fbm3(sx + eps, sy, sz, seed) - fbm3(sx - eps, sy, sz, seed)) * inv2Eps;
    out[0] = dPsiDy;
    out[1] = -dPsiDx;
    out[2] = 0;
    return out;
  }

  const s1 = seed;
  const s2 = (seed ^ 0x27d4eb2d) | 0;
  const s3 = (seed ^ 0x165667b1) | 0;

  const dPzDy = (fbm3(sx, sy + eps, sz, s3) - fbm3(sx, sy - eps, sz, s3)) * inv2Eps;
  const dPyDz = (fbm3(sx, sy, sz + eps, s2) - fbm3(sx, sy, sz - eps, s2)) * inv2Eps;
  const dPxDz = (fbm3(sx, sy, sz + eps, s1) - fbm3(sx, sy, sz - eps, s1)) * inv2Eps;
  const dPzDx = (fbm3(sx + eps, sy, sz, s3) - fbm3(sx - eps, sy, sz, s3)) * inv2Eps;
  const dPyDx = (fbm3(sx + eps, sy, sz, s2) - fbm3(sx - eps, sy, sz, s2)) * inv2Eps;
  const dPxDy = (fbm3(sx, sy + eps, sz, s1) - fbm3(sx, sy - eps, sz, s1)) * inv2Eps;

  out[0] = dPzDy - dPyDz;
  out[1] = dPxDz - dPzDx;
  out[2] = dPyDx - dPxDy;
  return out;
}

function assertFiniteRange(value, name, min, max) {
  if (!isFiniteNum(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a finite number in [${min}, ${max}], got ${String(value)}.`);
  }
  return value;
}

function assertVec3(vec, name) {
  if (!Array.isArray(vec) || vec.length !== 3 || !vec.every(isFiniteNum)) {
    throw new TypeError(`${name} must be a 3-element array of finite numbers.`);
  }
  return [Number(vec[0]), Number(vec[1]), Number(vec[2])];
}

function resolveDims(dims, profile) {
  if (dims === undefined) return [...VOLUME_QUALITY_PROFILES[profile].dims];
  if (!Array.isArray(dims) || (dims.length !== 2 && dims.length !== 3)) {
    throw new TypeError('dims must be [nx, ny] or [nx, ny, nz].');
  }
  const nx = dims[0];
  const ny = dims[1];
  const nz = dims.length === 3 ? dims[2] : 1;
  for (const [label, n] of [['nx', nx], ['ny', ny], ['nz', nz]]) {
    if (!Number.isInteger(n) || n < (label === 'nz' ? 1 : 4) || n > 128) {
      throw new RangeError(`Grid dimension ${label} must be an integer in [${label === 'nz' ? 1 : 4}, 128].`);
    }
  }
  if (nx * ny * nz > MAX_CELLS) {
    throw new RangeError(`Grid cell count ${nx * ny * nz} exceeds safety limit ${MAX_CELLS}.`);
  }
  return [nx, ny, nz];
}

// Rich incandescent fire ramp: deep crimson -> fiery orange -> golden yellow -> glowing white-yellow core
const INCANDESCENT_STOPS = [
  [0.00, 0.00, 0.00, 0.00],
  [0.14, 0.48, 0.03, 0.00],
  [0.34, 0.94, 0.17, 0.01],
  [0.56, 1.00, 0.50, 0.05],
  [0.78, 1.00, 0.84, 0.24],
  [1.00, 1.00, 0.98, 0.80]
];

/**
 * Physical/artistic blackbody fire color curve.
 * Default curve ('incandescent') maps normalized temperature through:
 * deep crimson -> vivid orange -> golden yellow -> glowing white-yellow core.
 * Optional curve 'planck' preserves the classic Tanner Helland Kelvin fit.
 * Pass { hdr: true } to emit >1.0 core radiance for filmic tone mapping.
 */
export function blackbodyColor(temp, options = {}) {
  if (!isFiniteNum(temp)) return [0, 0, 0];
  const minTemp = isFiniteNum(options.minTemp) ? options.minTemp : 0.2;
  const maxTemp = isFiniteNum(options.maxTemp) ? options.maxTemp : 1.5;
  if (temp <= minTemp) return [0, 0, 0];

  const span = Math.max(1e-5, maxTemp - minTemp);
  const rawT = (temp - minTemp) / span;
  const t = clamp(rawT, 0, 1);
  const curve = options.curve ?? 'incandescent';

  if (curve === 'planck') {
    const kelvinMin = isFiniteNum(options.kelvinMin) ? options.kelvinMin : 800;
    const kelvinMax = isFiniteNum(options.kelvinMax) ? options.kelvinMax : 4200;
    const kelvin = kelvinMin + t * (kelvinMax - kelvinMin);
    const k = kelvin / 100;
    let r, g, b;
    if (k <= 66) {
      r = 255;
      g = 99.4708025861 * Math.log(Math.max(1, k)) - 161.1195681661;
      b = k <= 19 ? 0 : 138.5177312231 * Math.log(k - 10) - 305.0447927307;
    } else {
      r = 329.698727446 * Math.pow(k - 60, -0.1332047592);
      g = 288.1221695283 * Math.pow(k - 60, -0.0755148492);
      b = 255;
    }
    const intensity = clamp(t * t * 1.6, 0, 1);
    return [
      clamp(r / 255, 0, 1) * intensity,
      clamp(g / 255, 0, 1) * intensity,
      clamp(b / 255, 0, 1) * intensity
    ];
  }

  let r = 0, g = 0, b = 0;
  for (let s = 0; s < INCANDESCENT_STOPS.length - 1; s++) {
    const a = INCANDESCENT_STOPS[s];
    const c = INCANDESCENT_STOPS[s + 1];
    if (t <= c[0] || s === INCANDESCENT_STOPS.length - 2) {
      const u = clamp((t - a[0]) / Math.max(1e-5, c[0] - a[0]), 0, 1);
      const su = u * u * (3 - 2 * u);
      r = a[1] + (c[1] - a[1]) * su;
      g = a[2] + (c[2] - a[2]) * su;
      b = a[3] + (c[3] - a[3]) * su;
      break;
    }
  }

  if (options.hdr) {
    const overheat = Math.min(2.2, Math.max(0, rawT - 1));
    const energy = (0.65 + 1.85 * t * t) * (1 + 0.75 * overheat);
    return [r * energy, g * energy, b * energy];
  }

  return [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1)];
}

export function normalizeVolumeConfig(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Volume config must be a plain object.');
  }
  const qualityProfile = input.qualityProfile ?? 'balanced';
  if (!QUALITY_SET.has(qualityProfile)) {
    throw new RangeError(`Unsupported qualityProfile "${String(qualityProfile)}".`);
  }
  const profileDefaults = VOLUME_QUALITY_PROFILES[qualityProfile];
  const dims = resolveDims(input.dims, qualityProfile);
  const pressureSolver = input.pressureSolver ?? 'gauss-seidel';
  if (!SOLVER_SET.has(pressureSolver)) {
    throw new RangeError(`Unsupported pressureSolver "${String(pressureSolver)}".`);
  }
  const boundaryMode = input.boundaryMode ?? 'closed';
  if (!BOUNDARY_SET.has(boundaryMode)) {
    throw new RangeError(`Unsupported boundaryMode "${String(boundaryMode)}".`);
  }
  const advectionScheme = input.advectionScheme ?? 'maccormack';
  if (!ADVECTION_SET.has(advectionScheme)) {
    throw new RangeError(`Unsupported advectionScheme "${String(advectionScheme)}".`);
  }
  const iterations = input.iterations ?? profileDefaults.iterations;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100) {
    throw new RangeError('iterations must be an integer in [1, 100].');
  }
  const maxSubsteps = input.maxSubsteps ?? DEFAULT_MAX_SUBSTEPS;
  if (!Number.isInteger(maxSubsteps) || maxSubsteps < 1 || maxSubsteps > 32) {
    throw new RangeError('maxSubsteps must be an integer in [1, 32].');
  }
  const seed = input.seed === undefined ? 1337 : (Number(input.seed) >>> 0);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer.');
  }
  const wind = input.wind === undefined ? [0, 0, 0] : assertVec3(input.wind, 'wind');
  const worldSize = input.worldSize === undefined ? [1, 1, dims[2] === 1 ? 1 / dims[0] : 1] : assertVec3(input.worldSize, 'worldSize');
  if (worldSize[0] <= 0 || worldSize[1] <= 0 || worldSize[2] <= 0) {
    throw new RangeError('worldSize components must be > 0.');
  }
  const origin = input.origin === undefined ? [0, 0, 0] : assertVec3(input.origin, 'origin');

  return {
    qualityProfile,
    dims,
    is3D: dims[2] > 1,
    pressureSolver,
    boundaryMode,
    advectionScheme,
    iterations,
    maxSubsteps,
    seed,
    worldSize,
    origin,
    wind,
    windDrag: assertFiniteRange(input.windDrag ?? 0.5, 'windDrag', 0, 20),
    cflFactor: assertFiniteRange(input.cflFactor ?? 0.9, 'cflFactor', 0.1, 4),
    maxSpeed: assertFiniteRange(input.maxSpeed ?? 12, 'maxSpeed', 0.5, 100),
    diffusion: assertFiniteRange(input.diffusion ?? 0, 'diffusion', 0, 1),
    viscosity: assertFiniteRange(input.viscosity ?? 0, 'viscosity', 0, 1),
    buoyancy: assertFiniteRange(input.buoyancy ?? 2.2, 'buoyancy', 0, 40),
    thermalBuoyancy: assertFiniteRange(input.thermalBuoyancy ?? 2.8, 'thermalBuoyancy', 0, 40),
    smokeWeight: assertFiniteRange(input.smokeWeight ?? 0, 'smokeWeight', 0, 20),
    vorticity: assertFiniteRange(input.vorticity ?? 3.5, 'vorticity', 0, 50),
    turbulence: assertFiniteRange(input.turbulence ?? 1.35, 'turbulence', 0, 10),
    dissipation: assertFiniteRange(input.dissipation ?? 0.10, 'dissipation', 0, 10),
    fuelDissipation: assertFiniteRange(input.fuelDissipation ?? 0.14, 'fuelDissipation', 0, 10),
    ambientTemp: assertFiniteRange(input.ambientTemp ?? 0, 'ambientTemp', 0, 2),
    coolingRate: assertFiniteRange(input.coolingRate ?? 1.65, 'coolingRate', 0, 20),
    ignitionTemp: assertFiniteRange(input.ignitionTemp ?? 0.42, 'ignitionTemp', 0.05, 5),
    burnRate: assertFiniteRange(input.burnRate ?? 3.2, 'burnRate', 0, 50),
    heatRelease: assertFiniteRange(input.heatRelease ?? 2.0, 'heatRelease', 0, 20),
    smokeYield: assertFiniteRange(input.smokeYield ?? 1.45, 'smokeYield', 0, 10),
    enableFire: Boolean(input.enableFire ?? true)
  };
}

export function createVolumeSolver(input = {}) {
  const cfg = normalizeVolumeConfig(input);
  const [nx, ny, nz] = cfg.dims;
  const is3D = nz > 1;
  const sx = nx + 2;
  const sy = ny + 2;
  const sz = is3D ? nz + 2 : 1;
  const kMin = is3D ? 1 : 0;
  const kMax = is3D ? nz : 0;
  const strideY = sx;
  const strideZ = sx * sy;
  const count = sx * sy * sz;

  const at = (i, j, k = 0) => i + j * strideY + k * strideZ;

  const h = 1 / Math.max(nx, ny, nz);

  // Preallocated simulation arrays (pooled, reused every step)
  let density = new Float32Array(count);
  let density0 = new Float32Array(count);
  let fuel = new Float32Array(count);
  let fuel0 = new Float32Array(count);
  let temperature = new Float32Array(count);
  let temperature0 = new Float32Array(count);
  let u = new Float32Array(count);
  let u0 = new Float32Array(count);
  let v = new Float32Array(count);
  let v0 = new Float32Array(count);
  let w = new Float32Array(count);
  let w0 = new Float32Array(count);
  const pressure = new Float32Array(count);
  const div = new Float32Array(count);
  const curlX = new Float32Array(count);
  const curlY = new Float32Array(count);
  const curlZ = new Float32Array(count);
  const curlMag = new Float32Array(count);
  const solid = new Uint8Array(count);
  const jacobiScratch = new Float32Array(count);
  const phiHat = new Float32Array(count);
  const phiHatBack = new Float32Array(count);
  const turbScratch = [0, 0, 0];

  const emitters = [];
  let rng = createSeededRng(cfg.seed);
  let simTime = 0;
  let stepCount = 0;
  let lastSubsteps = 0;
  let lastStepMs = 0;
  let totalFuelBurned = 0;
  let totalSmokeEmitted = 0;
  let totalHeatReleased = 0;

  // Initialize ambient temperature
  temperature.fill(cfg.ambientTemp);
  temperature0.fill(cfg.ambientTemp);

  function setBounds(kind, field, zeroClosedOverride) {
    // kind: 0 = scalar/pressure/div, 1 = u (x-vel), 2 = v (y-vel), 3 = w (z-vel)
    const openTop = cfg.boundaryMode === 'open-top' || cfg.boundaryMode === 'open';
    const openSides = cfg.boundaryMode === 'open';
    const zeroClosed = zeroClosedOverride !== undefined
      ? (kind === 0 && cfg.boundaryMode === 'closed' && zeroClosedOverride)
      : (kind === 0 && cfg.boundaryMode === 'closed' && (field === density || field === fuel));

    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        // Left & right walls
        field[row] = (!openSides && kind === 1) ? -field[row + 1] : (zeroClosed ? 0 : field[row + 1]);
        field[row + nx + 1] = (!openSides && kind === 1) ? -field[row + nx] : (zeroClosed ? 0 : field[row + nx]);
      }
      const row1 = zBase + strideY;
      const rowN = zBase + ny * strideY;
      const rowTop = zBase + (ny + 1) * strideY;
      for (let i = 1; i <= nx; i++) {
        // Bottom wall (always closed floor for closed / open-top)
        field[zBase + i] = (!openSides && kind === 2) ? -field[row1 + i] : (zeroClosed ? 0 : field[row1 + i]);
        // Top wall
        field[rowTop + i] = (!openTop && kind === 2) ? -field[rowN + i] : (zeroClosed ? 0 : field[rowN + i]);
      }
    }

    if (is3D) {
      const backBase = strideZ;
      const frontBase = nz * strideZ;
      const frontWall = (nz + 1) * strideZ;
      for (let j = 1; j <= ny; j++) {
        const jOff = j * strideY;
        for (let i = 1; i <= nx; i++) {
          const ij = jOff + i;
          field[ij] = (!openSides && kind === 3) ? -field[backBase + ij] : (zeroClosed ? 0 : field[backBase + ij]);
          field[frontWall + ij] = (!openSides && kind === 3) ? -field[frontBase + ij] : (zeroClosed ? 0 : field[frontBase + ij]);
        }
      }
    }

    // Zero inside solid voxels for velocities
    if (kind >= 1) {
      for (let i = 0; i < count; i++) {
        if (solid[i]) field[i] = 0;
      }
    }
  }

  function linearSolve(kind, x, x0, a, c) {
    const invC = 1 / c;
    if (cfg.pressureSolver === 'jacobi') {
      for (let iter = 0; iter < cfg.iterations; iter++) {
        for (let k = kMin; k <= kMax; k++) {
          const zBase = k * strideZ;
          for (let j = 1; j <= ny; j++) {
            const row = zBase + j * strideY;
            for (let i = 1; i <= nx; i++) {
              const idx = row + i;
              if (solid[idx]) {
                jacobiScratch[idx] = 0;
                continue;
              }
              let sum = x[idx - 1] + x[idx + 1] + x[idx - strideY] + x[idx + strideY];
              if (is3D) sum += x[idx - strideZ] + x[idx + strideZ];
              jacobiScratch[idx] = (x0[idx] + a * sum) * invC;
            }
          }
        }
        x.set(jacobiScratch);
        setBounds(kind, x);
      }
    } else {
      // Gauss-Seidel (in-place, faster convergence for small/medium grids)
      for (let iter = 0; iter < cfg.iterations; iter++) {
        for (let k = kMin; k <= kMax; k++) {
          const zBase = k * strideZ;
          for (let j = 1; j <= ny; j++) {
            const row = zBase + j * strideY;
            for (let i = 1; i <= nx; i++) {
              const idx = row + i;
              if (solid[idx]) {
                x[idx] = 0;
                continue;
              }
              let sum = x[idx - 1] + x[idx + 1] + x[idx - strideY] + x[idx + strideY];
              if (is3D) sum += x[idx - strideZ] + x[idx + strideZ];
              x[idx] = (x0[idx] + a * sum) * invC;
            }
          }
        }
        setBounds(kind, x);
      }
    }
  }

  function diffuse(kind, x, x0, rate, dt) {
    const a = dt * rate / (h * h);
    if (a <= 0) {
      x.set(x0);
      setBounds(kind, x);
      return;
    }
    const diag = is3D ? 1 + 6 * a : 1 + 4 * a;
    linearSolve(kind, x, x0, a, diag);
  }

  function enforceSolidVelocity() {
    for (let i = 0; i < count; i++) {
      if (solid[i]) {
        u[i] = 0;
        v[i] = 0;
        w[i] = 0;
      }
    }
  }

  function project() {
    enforceSolidVelocity();
    const neighborCount = is3D ? 6 : 4;
    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        for (let i = 1; i <= nx; i++) {
          const idx = row + i;
          if (solid[idx]) {
            div[idx] = 0;
            pressure[idx] = 0;
            continue;
          }
          const du = u[idx + 1] - u[idx - 1];
          const dv = v[idx + strideY] - v[idx - strideY];
          const dw = is3D ? (w[idx + strideZ] - w[idx - strideZ]) : 0;
          div[idx] = -0.5 * h * (du + dv + dw);
          pressure[idx] = 0;
        }
      }
    }
    setBounds(0, div);
    setBounds(0, pressure);

    // Solve Poisson equation with Neumann BCs on solid faces
    const invN = 1 / neighborCount;
    for (let iter = 0; iter < cfg.iterations; iter++) {
      if (cfg.pressureSolver === 'jacobi') {
        for (let k = kMin; k <= kMax; k++) {
          const zBase = k * strideZ;
          for (let j = 1; j <= ny; j++) {
            const row = zBase + j * strideY;
            for (let i = 1; i <= nx; i++) {
              const idx = row + i;
              if (solid[idx]) { jacobiScratch[idx] = 0; continue; }
              const pC = pressure[idx];
              let sum =
                (solid[idx - 1] ? pC : pressure[idx - 1]) +
                (solid[idx + 1] ? pC : pressure[idx + 1]) +
                (solid[idx - strideY] ? pC : pressure[idx - strideY]) +
                (solid[idx + strideY] ? pC : pressure[idx + strideY]);
              if (is3D) {
                sum +=
                  (solid[idx - strideZ] ? pC : pressure[idx - strideZ]) +
                  (solid[idx + strideZ] ? pC : pressure[idx + strideZ]);
              }
              jacobiScratch[idx] = (div[idx] + sum) * invN;
            }
          }
        }
        pressure.set(jacobiScratch);
      } else {
        for (let k = kMin; k <= kMax; k++) {
          const zBase = k * strideZ;
          for (let j = 1; j <= ny; j++) {
            const row = zBase + j * strideY;
            for (let i = 1; i <= nx; i++) {
              const idx = row + i;
              if (solid[idx]) { pressure[idx] = 0; continue; }
              const pC = pressure[idx];
              let sum =
                (solid[idx - 1] ? pC : pressure[idx - 1]) +
                (solid[idx + 1] ? pC : pressure[idx + 1]) +
                (solid[idx - strideY] ? pC : pressure[idx - strideY]) +
                (solid[idx + strideY] ? pC : pressure[idx + strideY]);
              if (is3D) {
                sum +=
                  (solid[idx - strideZ] ? pC : pressure[idx - strideZ]) +
                  (solid[idx + strideZ] ? pC : pressure[idx + strideZ]);
              }
              pressure[idx] = (div[idx] + sum) * invN;
            }
          }
        }
      }
      setBounds(0, pressure);
    }

    const inv2h = 0.5 / h;
    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        for (let i = 1; i <= nx; i++) {
          const idx = row + i;
          if (solid[idx]) {
            u[idx] = 0;
            v[idx] = 0;
            w[idx] = 0;
            continue;
          }
          const pC = pressure[idx];
          const pL = solid[idx - 1] ? pC : pressure[idx - 1];
          const pR = solid[idx + 1] ? pC : pressure[idx + 1];
          const pD = solid[idx - strideY] ? pC : pressure[idx - strideY];
          const pU = solid[idx + strideY] ? pC : pressure[idx + strideY];
          u[idx] -= (pR - pL) * inv2h;
          v[idx] -= (pU - pD) * inv2h;
          if (is3D) {
            const pB = solid[idx - strideZ] ? pC : pressure[idx - strideZ];
            const pF = solid[idx + strideZ] ? pC : pressure[idx + strideZ];
            w[idx] -= (pF - pB) * inv2h;
          }
        }
      }
    }
    setBounds(1, u);
    setBounds(2, v);
    if (is3D) setBounds(3, w);
  }

  function advect(kind, out, src, uu, vv, ww, dt, ambientFill = 0, zeroClosed = false) {
    const dtOverH = dt / h;
    const maxX = nx + 0.5;
    const maxY = ny + 0.5;
    const maxZ = nz + 0.5;
    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        for (let i = 1; i <= nx; i++) {
          const idx = row + i;
          if (solid[idx]) {
            out[idx] = kind === 0 ? ambientFill : 0;
            continue;
          }
          let x = i - dtOverH * uu[idx];
          let y = j - dtOverH * vv[idx];
          if (x < 0.5) x = 0.5; else if (x > maxX) x = maxX;
          if (y < 0.5) y = 0.5; else if (y > maxY) y = maxY;
          const i0 = x | 0;
          const j0 = y | 0;
          const s1 = x - i0;
          const s0 = 1 - s1;
          const t1 = y - j0;
          const t0 = 1 - t1;

          if (!is3D) {
            const p00 = i0 + j0 * strideY;
            const p01 = p00 + strideY;
            out[idx] =
              s0 * (t0 * src[p00] + t1 * src[p01]) +
              s1 * (t0 * src[p00 + 1] + t1 * src[p01 + 1]);
          } else {
            let z = k - dtOverH * ww[idx];
            if (z < 0.5) z = 0.5; else if (z > maxZ) z = maxZ;
            const k0 = z | 0;
            const r1 = z - k0;
            const r0 = 1 - r1;
            const p000 = i0 + j0 * strideY + k0 * strideZ;
            const p010 = p000 + strideY;
            const p001 = p000 + strideZ;
            const p011 = p010 + strideZ;
            const c00 = src[p000] * t0 + src[p010] * t1;
            const c10 = src[p000 + 1] * t0 + src[p010 + 1] * t1;
            const c01 = src[p001] * t0 + src[p011] * t1;
            const c11 = src[p001 + 1] * t0 + src[p011 + 1] * t1;
            out[idx] = r0 * (s0 * c00 + s1 * c10) + r1 * (s0 * c01 + s1 * c11);
          }
        }
      }
    }
    setBounds(kind, out, zeroClosed);
  }

  /**
   * Unconditionally stable MacCormack advection (Selle et al. 2008) for crisp
   * billowing eddies: forward SL + backward SL error correction with strict
   * local stencil min/max clamping to prevent overshoot, ringing, or negatives.
   */
  function advectMacCormack(kind, out, src, uu, vv, ww, dt, ambientFill = 0, zeroClosed = false) {
    // 1. Forward semi-Lagrangian prediction (phiHat)
    advect(kind, phiHat, src, uu, vv, ww, dt, ambientFill, zeroClosed);
    // 2. Backward semi-Lagrangian reverse step (phiHatBack)
    advect(kind, phiHatBack, phiHat, uu, vv, ww, -dt, ambientFill, zeroClosed);

    // 3. Error correction + strict local min/max limiter clamp
    const dtOverH = dt / h;
    const maxX = nx + 0.5;
    const maxY = ny + 0.5;
    const maxZ = nz + 0.5;

    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        for (let i = 1; i <= nx; i++) {
          const idx = row + i;
          if (solid[idx]) {
            out[idx] = kind === 0 ? ambientFill : 0;
            continue;
          }
          let x = i - dtOverH * uu[idx];
          let y = j - dtOverH * vv[idx];
          if (x < 0.5) x = 0.5; else if (x > maxX) x = maxX;
          if (y < 0.5) y = 0.5; else if (y > maxY) y = maxY;
          const i0 = x | 0;
          const j0 = y | 0;

          const corrected = phiHat[idx] + 0.5 * (src[idx] - phiHatBack[idx]);

          if (!is3D) {
            const p00 = i0 + j0 * strideY;
            const p10 = p00 + 1;
            const p01 = p00 + strideY;
            const p11 = p01 + 1;
            if (solid[p00] || solid[p10] || solid[p01] || solid[p11]) {
              out[idx] = phiHat[idx];
              continue;
            }
            const a = src[p00], b = src[p10], c = src[p01], d = src[p11];
            const lo = Math.min(a, b, c, d);
            const hi = Math.max(a, b, c, d);
            out[idx] = corrected < lo ? lo : (corrected > hi ? hi : corrected);
          } else {
            let z = k - dtOverH * ww[idx];
            if (z < 0.5) z = 0.5; else if (z > maxZ) z = maxZ;
            const k0 = z | 0;
            const p000 = i0 + j0 * strideY + k0 * strideZ;
            const p100 = p000 + 1;
            const p010 = p000 + strideY;
            const p110 = p010 + 1;
            const p001 = p000 + strideZ;
            const p101 = p001 + 1;
            const p011 = p010 + strideZ;
            const p111 = p011 + 1;
            if (
              solid[p000] || solid[p100] || solid[p010] || solid[p110] ||
              solid[p001] || solid[p101] || solid[p011] || solid[p111]
            ) {
              out[idx] = phiHat[idx];
              continue;
            }
            const v0 = src[p000], v1 = src[p100], v2 = src[p010], v3 = src[p110];
            const v4 = src[p001], v5 = src[p101], v6 = src[p011], v7 = src[p111];
            const lo = Math.min(v0, v1, v2, v3, v4, v5, v6, v7);
            const hi = Math.max(v0, v1, v2, v3, v4, v5, v6, v7);
            out[idx] = corrected < lo ? lo : (corrected > hi ? hi : corrected);
          }
        }
      }
    }
    setBounds(kind, out, zeroClosed);
  }

  function hasNonAmbientField(arr, ambientVal) {
    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        for (let i = 1; i <= nx; i++) {
          if (Math.abs(arr[row + i] - ambientVal) > 1e-7) return true;
        }
      }
    }
    return false;
  }

  function advectScalar(out, src, dt, ambientFill, zeroClosed) {
    if (!hasNonAmbientField(src, ambientFill)) {
      out.fill(ambientFill);
      setBounds(0, out, zeroClosed);
      return;
    }
    if (cfg.advectionScheme === 'maccormack') {
      advectMacCormack(0, out, src, u, v, w, dt, ambientFill, zeroClosed);
    } else {
      advect(0, out, src, u, v, w, dt, ambientFill, zeroClosed);
    }
  }

  function applyVorticityConfinement(dt) {
    if (cfg.vorticity <= 0) return;
    // Note: finite-difference curl without 1/h already carries factor h (h * omega),
    // so Fedkiw confinement f = eps * h * (N x omega) scales by cfg.vorticity * dt.
    const forceScale = cfg.vorticity * dt * 0.65;
    if (!is3D) {
      for (let j = 1; j <= ny; j++) {
        const row = j * strideY;
        for (let i = 1; i <= nx; i++) {
          const idx = row + i;
          if (solid[idx]) { curlZ[idx] = 0; continue; }
          curlZ[idx] = 0.5 * (v[idx + 1] - v[idx - 1] - u[idx + strideY] + u[idx - strideY]);
        }
      }
      for (let j = 2; j < ny; j++) {
        const row = j * strideY;
        for (let i = 2; i < nx; i++) {
          const idx = row + i;
          if (solid[idx]) continue;
          let gx = Math.abs(curlZ[idx + 1]) - Math.abs(curlZ[idx - 1]);
          let gy = Math.abs(curlZ[idx + strideY]) - Math.abs(curlZ[idx - strideY]);
          const len = Math.hypot(gx, gy) + 1e-5;
          gx /= len;
          gy /= len;
          const force = forceScale * curlZ[idx];
          u[idx] += force * gy;
          v[idx] -= force * gx;
        }
      }
    } else {
      for (let k = 1; k <= nz; k++) {
        const zBase = k * strideZ;
        for (let j = 1; j <= ny; j++) {
          const row = zBase + j * strideY;
          for (let i = 1; i <= nx; i++) {
            const idx = row + i;
            if (solid[idx]) { curlX[idx] = curlY[idx] = curlZ[idx] = curlMag[idx] = 0; continue; }
            const dwdy = (w[idx + strideY] - w[idx - strideY]) * 0.5;
            const dvdz = (v[idx + strideZ] - v[idx - strideZ]) * 0.5;
            const dudz = (u[idx + strideZ] - u[idx - strideZ]) * 0.5;
            const dwdx = (w[idx + 1] - w[idx - 1]) * 0.5;
            const dvdx = (v[idx + 1] - v[idx - 1]) * 0.5;
            const dudy = (u[idx + strideY] - u[idx - strideY]) * 0.5;
            const cx = dwdy - dvdz;
            const cy = dudz - dwdx;
            const cz = dvdx - dudy;
            curlX[idx] = cx;
            curlY[idx] = cy;
            curlZ[idx] = cz;
            curlMag[idx] = Math.hypot(cx, cy, cz);
          }
        }
      }
      for (let k = 2; k < nz; k++) {
        const zBase = k * strideZ;
        for (let j = 2; j < ny; j++) {
          const row = zBase + j * strideY;
          for (let i = 2; i < nx; i++) {
            const idx = row + i;
            if (solid[idx]) continue;
            let gx = curlMag[idx + 1] - curlMag[idx - 1];
            let gy = curlMag[idx + strideY] - curlMag[idx - strideY];
            let gz = curlMag[idx + strideZ] - curlMag[idx - strideZ];
            const len = Math.hypot(gx, gy, gz) + 1e-5;
            gx /= len; gy /= len; gz /= len;
            u[idx] += forceScale * (gy * curlZ[idx] - gz * curlY[idx]);
            v[idx] += forceScale * (gz * curlX[idx] - gx * curlZ[idx]);
            w[idx] += forceScale * (gx * curlY[idx] - gy * curlX[idx]);
          }
        }
      }
    }
  }

  function applyEmitters(dt) {
    const invNx = 1 / nx;
    const invNy = 1 / ny;
    const invNz = is3D ? 1 / nz : 1;

    for (let eIdx = 0; eIdx < emitters.length; eIdx++) {
      const em = emitters[eIdx];
      if (!em.active) continue;
      if (simTime < em.startTime || simTime > em.endTime) continue;

      const cx = em.position[0] * nx;
      const cy = em.position[1] * ny;
      const cz = is3D ? em.position[2] * nz : 0;
      const r = Math.max(1.25, em.radius * Math.max(nx, ny));
      const turbStrength = em.turbulence ?? cfg.turbulence;
      const rOuter = turbStrength > 0 ? r * 1.45 : r;

      const iLo = Math.max(1, Math.floor(cx - rOuter));
      const iHi = Math.min(nx, Math.ceil(cx + rOuter));
      const jLo = Math.max(1, Math.floor(cy - rOuter));
      const jHi = Math.min(ny, Math.ceil(cy + rOuter));
      const kLo = is3D ? Math.max(1, Math.floor(cz - rOuter)) : 0;
      const kHi = is3D ? Math.min(nz, Math.ceil(cz + rOuter)) : 0;

      const dAmt = em.densityRate * dt;
      const fAmt = em.fuelRate * dt;
      const tAmt = em.temperatureRate * dt;
      const emSeed = (cfg.seed + Math.imul(eIdx + 1, 2654435761)) | 0;

      for (let k = kLo; k <= kHi; k++) {
        const zBase = k * strideZ;
        const zn = is3D ? (k - 0.5) * invNz : 0.5;
        for (let j = jLo; j <= jHi; j++) {
          const row = zBase + j * strideY;
          const yn = (j - 0.5) * invNy;
          for (let i = iLo; i <= iHi; i++) {
            const idx = row + i;
            if (solid[idx]) continue;
            const dx = i - cx;
            const dy = j - cy;
            const dz = is3D ? (k - cz) : 0;
            const dist = is3D ? Math.hypot(dx, dy, dz) : Math.hypot(dx, dy);

            if (dist < r) {
              const linearWt = 1 - dist / r;
              const smoothWt = linearWt * linearWt * (3 - 2 * linearWt);
              const rngJitter = em.noise > 0 ? Math.max(0.1, 1 + (rng() * 2 - 1) * em.noise) : 1;
              const xn = (i - 0.5) * invNx;
              const spatialBreakup = turbStrength > 0
                ? clamp(0.78 + 0.44 * fbm3(xn * 6.5, yn * 6.5 - simTime * 2.1, zn * 6.5 + simTime * 0.9, emSeed), 0.25, 1.35)
                : 1;
              const wt = smoothWt * rngJitter * spatialBreakup;

              if (dAmt > 0) {
                const addD = dAmt * wt;
                const nextD = Math.min(12, density[idx] + addD);
                totalSmokeEmitted += Math.max(0, nextD - density[idx]);
                density[idx] = nextD;
              }
              if (fAmt > 0) {
                fuel[idx] = Math.min(12, fuel[idx] + fAmt * wt);
              }
              if (tAmt > 0) {
                temperature[idx] = Math.min(6.0, temperature[idx] + tAmt * wt);
              }
              u[idx] += em.velocity[0] * dt * smoothWt;
              v[idx] += em.velocity[1] * dt * smoothWt;
              if (is3D) w[idx] += em.velocity[2] * dt * smoothWt;
            }

            if (turbStrength > 0 && dist < rOuter) {
              const haloWt = 1 - dist / rOuter;
              const xn = (i - 0.5) * invNx;
              sampleCurlTurbulence(xn, yn, zn, simTime, emSeed, is3D, turbScratch);
              const curlGain = turbStrength * haloWt * dt * 1.15;
              u[idx] += turbScratch[0] * curlGain;
              v[idx] += turbScratch[1] * curlGain;
              if (is3D) w[idx] += turbScratch[2] * curlGain;
            }
          }
        }
      }
    }
  }

  function applyCombustionAndCooling(dt) {
    const tempFade = Math.exp(-cfg.coolingRate * dt);
    const fuelFade = Math.exp(-cfg.fuelDissipation * dt);
    const smokeFade = Math.exp(-cfg.dissipation * dt);

    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        for (let i = 1; i <= nx; i++) {
          const idx = row + i;
          if (solid[idx]) {
            density[idx] = 0;
            fuel[idx] = 0;
            temperature[idx] = cfg.ambientTemp;
            continue;
          }
          if (cfg.enableFire && fuel[idx] > 1e-6 && temperature[idx] >= cfg.ignitionTemp) {
            const excess = clamp((temperature[idx] - cfg.ignitionTemp) / Math.max(0.1, cfg.ignitionTemp), 0, 2);
            const burn = Math.min(fuel[idx], cfg.burnRate * dt * (0.5 + 0.5 * excess) * fuel[idx]);
            fuel[idx] -= burn;
            const heat = burn * cfg.heatRelease;
            const soot = burn * cfg.smokeYield;
            temperature[idx] = Math.min(6.0, temperature[idx] + heat);
            density[idx] = Math.min(12.0, density[idx] + soot);
            totalFuelBurned += burn;
            totalHeatReleased += heat;
            totalSmokeEmitted += soot;
          }
          density[idx] *= smokeFade;
          fuel[idx] *= fuelFade;
          const tAbove = temperature[idx] - cfg.ambientTemp;
          if (tAbove > 0.35 && cfg.coolingRate > 0) {
            // Nonlinear radiative heat loss cools hot flame tips into rising dark smoke
            const radFade = Math.exp(-cfg.coolingRate * (1 + 0.55 * Math.min(3, tAbove)) * dt);
            temperature[idx] = cfg.ambientTemp + tAbove * radFade;
          } else {
            temperature[idx] = cfg.ambientTemp + tAbove * tempFade;
          }
          if (density[idx] < 1e-7) density[idx] = 0;
          if (fuel[idx] < 1e-7) fuel[idx] = 0;
        }
      }
    }
  }

  function clampVelocities() {
    const cap = cfg.maxSpeed;
    for (let i = 0; i < count; i++) {
      if (solid[i]) { u[i] = v[i] = w[i] = 0; continue; }
      u[i] = clamp(u[i], -cap, cap);
      v[i] = clamp(v[i], -cap, cap);
      if (is3D) w[i] = clamp(w[i], -cap, cap);
    }
  }

  function maxVelocityMagnitude() {
    let m = 0;
    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        for (let i = 1; i <= nx; i++) {
          const idx = row + i;
          if (solid[idx]) continue;
          const speed = is3D ? Math.hypot(u[idx], v[idx], w[idx]) : Math.hypot(u[idx], v[idx]);
          if (speed > m) m = speed;
        }
      }
    }
    return m;
  }

  function substep(dt) {
    applyEmitters(dt);

    // Buoyancy & wind forces
    const [wx, wy, wz] = cfg.wind;
    const windLerp = 1 - Math.exp(-cfg.windDrag * dt);
    const hasWind = wx !== 0 || wy !== 0 || wz !== 0;

    for (let k = kMin; k <= kMax; k++) {
      const zBase = k * strideZ;
      for (let j = 1; j <= ny; j++) {
        const row = zBase + j * strideY;
        for (let i = 1; i <= nx; i++) {
          const idx = row + i;
          if (solid[idx]) continue;
          const dVal = density[idx];
          const tDelta = temperature[idx] - cfg.ambientTemp;
          const buoy = cfg.buoyancy * dVal + cfg.thermalBuoyancy * tDelta - cfg.smokeWeight * dVal;
          v[idx] += buoy * dt;
          if (hasWind) {
            u[idx] += (wx - u[idx]) * windLerp;
            v[idx] += (wy - v[idx]) * windLerp;
            if (is3D) w[idx] += (wz - w[idx]) * windLerp;
          }
        }
      }
    }

    applyVorticityConfinement(dt);
    clampVelocities();

    // Velocity diffuse (optional) & project
    if (cfg.viscosity > 0) {
      u0.set(u); v0.set(v); if (is3D) w0.set(w);
      diffuse(1, u, u0, cfg.viscosity, dt);
      diffuse(2, v, v0, cfg.viscosity, dt);
      if (is3D) diffuse(3, w, w0, cfg.viscosity, dt);
    }
    project();

    // Velocity self-advection & project
    u0.set(u); v0.set(v); if (is3D) w0.set(w);
    advect(1, u, u0, u0, v0, w0, dt, 0, false);
    advect(2, v, v0, u0, v0, w0, dt, 0, false);
    if (is3D) advect(3, w, w0, u0, v0, w0, dt, 0, false);
    clampVelocities();
    project();

    // Scalar diffusion & advection (MacCormack default, semi-Lagrangian selectable)
    if (cfg.diffusion > 0) {
      density0.set(density);
      diffuse(0, density, density0, cfg.diffusion, dt);
      fuel0.set(fuel);
      diffuse(0, fuel, fuel0, cfg.diffusion * 0.5, dt);
      temperature0.set(temperature);
      diffuse(0, temperature, temperature0, cfg.diffusion * 0.5, dt);
    }

    density0.set(density);
    advectScalar(density, density0, dt, 0, true);

    fuel0.set(fuel);
    advectScalar(fuel, fuel0, dt, 0, true);

    temperature0.set(temperature);
    advectScalar(temperature, temperature0, dt, cfg.ambientTemp, false);

    applyCombustionAndCooling(dt);
    setBounds(0, density, true);
    setBounds(0, fuel, true);
    setBounds(0, temperature, false);

    simTime += dt;
    stepCount += 1;
  }

  function addEmitter(spec = {}) {
    if (!spec || typeof spec !== 'object') throw new TypeError('Emitter spec must be an object.');
    const pos = spec.position ?? [0.5, 0.15, 0.5];
    if (!Array.isArray(pos) || (pos.length !== 2 && pos.length !== 3) || !pos.every(isFiniteNum)) {
      throw new TypeError('Emitter position must be [x, y] or [x, y, z] in [0, 1].');
    }
    const vel = spec.velocity ?? [0, 0, 0];
    if (!Array.isArray(vel) || (vel.length !== 2 && vel.length !== 3) || !vel.every(isFiniteNum)) {
      throw new TypeError('Emitter velocity must be [vx, vy] or [vx, vy, vz].');
    }
    const isFire = spec.kind === 'fire';
    const em = {
      id: String(spec.id ?? `emitter_${emitters.length + 1}`),
      kind: isFire ? 'fire' : 'smoke',
      active: spec.active !== false,
      position: [clamp(pos[0], 0, 1), clamp(pos[1], 0, 1), is3D ? clamp(pos[2] ?? 0.5, 0, 1) : 0.5],
      radius: assertFiniteRange(spec.radius ?? 0.12, 'radius', 0.01, 0.5),
      densityRate: assertFiniteRange(spec.densityRate ?? (isFire ? 1.8 : 4.8), 'densityRate', 0, 200),
      fuelRate: assertFiniteRange(spec.fuelRate ?? (isFire ? 5.2 : 0), 'fuelRate', 0, 200),
      temperatureRate: assertFiniteRange(spec.temperatureRate ?? (isFire ? 6.8 : 0), 'temperatureRate', 0, 200),
      velocity: [vel[0], vel[1], is3D ? (vel[2] ?? 0) : 0],
      noise: assertFiniteRange(spec.noise ?? 0, 'noise', 0, 1),
      turbulence: spec.turbulence === undefined ? undefined : assertFiniteRange(spec.turbulence, 'turbulence', 0, 10),
      startTime: assertFiniteRange(spec.startTime ?? 0, 'startTime', 0, 1e6),
      endTime: assertFiniteRange(spec.endTime ?? 1e6, 'endTime', 0, 1e6)
    };
    emitters.push(em);
    return em;
  }

  function addSmokeEmitter(spec = {}) {
    return addEmitter({ ...spec, kind: 'smoke' });
  }

  function addFireEmitter(spec = {}) {
    return addEmitter({ ...spec, kind: 'fire' });
  }

  function addBlob(x, y, zOrRadius, radiusOrAmount, maybeAmount) {
    // Supports 2D addBlob(x, y, radius, amount) and 3D addBlob(x, y, z, radius, amount)
    let bx, by, bz, radius, amount;
    if (maybeAmount === undefined) {
      bx = x; by = y; bz = 0.5; radius = zOrRadius; amount = radiusOrAmount;
    } else {
      bx = x; by = y; bz = zOrRadius; radius = radiusOrAmount; amount = maybeAmount;
    }
    assertFiniteRange(bx, 'x', 0, 1);
    assertFiniteRange(by, 'y', 0, 1);
    assertFiniteRange(bz, 'z', 0, 1);
    assertFiniteRange(radius, 'radius', 0.01, 0.5);
    assertFiniteRange(amount, 'amount', 0, 1000);
    const cx = bx * nx, cy = by * ny, cz = is3D ? bz * nz : 0;
    const r = Math.max(1.25, radius * Math.max(nx, ny));
    const cells = [];
    let totalW = 0;
    const kLo = is3D ? Math.max(1, Math.floor(cz - r)) : 0;
    const kHi = is3D ? Math.min(nz, Math.ceil(cz + r)) : 0;
    for (let k = kLo; k <= kHi; k++) {
      for (let j = Math.max(1, Math.floor(cy - r)); j <= Math.min(ny, Math.ceil(cy + r)); j++) {
        for (let i = Math.max(1, Math.floor(cx - r)); i <= Math.min(nx, Math.ceil(cx + r)); i++) {
          const idx = at(i, j, k);
          if (solid[idx]) continue;
          const dist = is3D ? Math.hypot(i - cx, j - cy, k - cz) : Math.hypot(i - cx, j - cy);
          const wt = Math.max(0, 1 - dist / r);
          if (wt > 0) { cells.push([idx, wt]); totalW += wt; }
        }
      }
    }
    if (totalW <= 0) return;
    for (const [idx, wt] of cells) {
      density[idx] += amount * wt / totalW;
    }
  }

  function addFuelBlob(x, y, z, radius, fuelAmount, tempAmount = 1.0) {
    assertFiniteRange(x, 'x', 0, 1);
    assertFiniteRange(y, 'y', 0, 1);
    assertFiniteRange(z, 'z', 0, 1);
    assertFiniteRange(radius, 'radius', 0.01, 0.5);
    assertFiniteRange(fuelAmount, 'fuelAmount', 0, 1000);
    assertFiniteRange(tempAmount, 'tempAmount', 0, 1000);
    const cx = x * nx, cy = y * ny, cz = is3D ? z * nz : 0;
    const r = Math.max(1.25, radius * Math.max(nx, ny));
    const kLo = is3D ? Math.max(1, Math.floor(cz - r)) : 0;
    const kHi = is3D ? Math.min(nz, Math.ceil(cz + r)) : 0;
    for (let k = kLo; k <= kHi; k++) {
      for (let j = Math.max(1, Math.floor(cy - r)); j <= Math.min(ny, Math.ceil(cy + r)); j++) {
        for (let i = Math.max(1, Math.floor(cx - r)); i <= Math.min(nx, Math.ceil(cx + r)); i++) {
          const idx = at(i, j, k);
          if (solid[idx]) continue;
          const dist = is3D ? Math.hypot(i - cx, j - cy, k - cz) : Math.hypot(i - cx, j - cy);
          const wt = Math.max(0, 1 - dist / r);
          if (wt > 0) {
            fuel[idx] += fuelAmount * wt;
            temperature[idx] = Math.max(temperature[idx], cfg.ambientTemp + tempAmount * wt);
          }
        }
      }
    }
  }

  function addBoxObstacle(minNorm, maxNorm) {
    const lo = assertVec3(minNorm.length === 2 ? [...minNorm, 0] : minNorm, 'minNorm');
    const hi = assertVec3(maxNorm.length === 2 ? [...maxNorm, 1] : maxNorm, 'maxNorm');
    const i0 = Math.max(1, Math.floor(lo[0] * nx) + 1);
    const i1 = Math.min(nx, Math.ceil(hi[0] * nx));
    const j0 = Math.max(1, Math.floor(lo[1] * ny) + 1);
    const j1 = Math.min(ny, Math.ceil(hi[1] * ny));
    const k0 = is3D ? Math.max(1, Math.floor(lo[2] * nz) + 1) : 0;
    const k1 = is3D ? Math.min(nz, Math.ceil(hi[2] * nz)) : 0;
    for (let k = k0; k <= k1; k++) {
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const idx = at(i, j, k);
          solid[idx] = 1;
          density[idx] = 0;
          fuel[idx] = 0;
          temperature[idx] = cfg.ambientTemp;
          u[idx] = v[idx] = w[idx] = 0;
        }
      }
    }
  }

  function addSphereObstacle(centerNorm, radiusNorm) {
    const c = assertVec3(centerNorm.length === 2 ? [...centerNorm, 0.5] : centerNorm, 'centerNorm');
    const r = assertFiniteRange(radiusNorm, 'radiusNorm', 0.01, 0.5);
    for (let k = kMin; k <= kMax; k++) {
      const zn = is3D ? (k - 0.5) / nz : c[2];
      for (let j = 1; j <= ny; j++) {
        const yn = (j - 0.5) / ny;
        for (let i = 1; i <= nx; i++) {
          const xn = (i - 0.5) / nx;
          if (Math.hypot(xn - c[0], yn - c[1], zn - c[2]) <= r) {
            const idx = at(i, j, k);
            solid[idx] = 1;
            density[idx] = 0;
            fuel[idx] = 0;
            temperature[idx] = cfg.ambientTemp;
            u[idx] = v[idx] = w[idx] = 0;
          }
        }
      }
    }
  }

  function setObstacleMask(mask) {
    if (!(mask instanceof Uint8Array) || mask.length !== nx * ny * nz) {
      throw new RangeError(`Obstacle mask must be a Uint8Array of length ${nx * ny * nz}.`);
    }
    solid.fill(0);
    for (let k = 0; k < nz; k++) {
      const kk = is3D ? k + 1 : 0;
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const m = mask[i + j * nx + k * nx * ny];
          if (m) {
            const idx = at(i + 1, j + 1, kk);
            solid[idx] = 1;
            density[idx] = 0;
            fuel[idx] = 0;
            temperature[idx] = cfg.ambientTemp;
            u[idx] = v[idx] = w[idx] = 0;
          }
        }
      }
    }
  }

  function addVelocity(x, y, zOrVx, vxOrVy, maybeVz) {
    // Supports 2D addVelocity(x, y, vx, vy) and 3D addVelocity(x, y, z, vx, vy, vz) via arguments
    let bx, by, bz, vx, vy, vz;
    if (arguments.length >= 6) {
      bx = arguments[0]; by = arguments[1]; bz = arguments[2];
      vx = arguments[3]; vy = arguments[4]; vz = arguments[5];
    } else if (arguments.length === 5) {
      bx = x; by = y; bz = zOrVx; vx = vxOrVy; vy = maybeVz; vz = 0;
    } else {
      bx = x; by = y; bz = 0.5; vx = zOrVx; vy = vxOrVy; vz = 0;
    }
    assertFiniteRange(bx, 'x', 0, 1);
    assertFiniteRange(by, 'y', 0, 1);
    assertFiniteRange(bz, 'z', 0, 1);
    if (!isFiniteNum(vx) || !isFiniteNum(vy) || !isFiniteNum(vz)) {
      throw new TypeError('Velocity components must be finite numbers.');
    }
    const i = clamp(Math.round(bx * nx), 1, nx);
    const j = clamp(Math.round(by * ny), 1, ny);
    const k = is3D ? clamp(Math.round(bz * nz), 1, nz) : 0;
    const idx = at(i, j, k);
    if (solid[idx]) return;
    u[idx] += vx;
    v[idx] += vy;
    if (is3D) w[idx] += vz;
  }

  function clearObstacles() {
    solid.fill(0);
  }

  function setWind(windVec) {
    cfg.wind = assertVec3(windVec, 'wind');
  }

  function step(dt = 1 / 30) {
    if (!isFiniteNum(dt) || dt <= 0 || dt > 0.25) {
      throw new RangeError(`Invalid volume step dt: ${String(dt)} (expected in (0, 0.25]).`);
    }
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const vmax = maxVelocityMagnitude();
    const cfl = vmax * dt / h;
    const needed = Math.ceil(cfl / cfg.cflFactor);
    const substeps = clamp(Number.isFinite(needed) ? needed : 1, 1, cfg.maxSubsteps);
    const subDt = dt / substeps;
    for (let s = 0; s < substeps; s++) {
      substep(subDt);
    }
    lastSubsteps = substeps;
    const t1 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    lastStepMs = t1 - t0;
    return {
      simTime,
      stepCount,
      substeps,
      cfl,
      stepMs: lastStepMs
    };
  }

  function reset() {
    density.fill(0); density0.fill(0);
    fuel.fill(0); fuel0.fill(0);
    temperature.fill(cfg.ambientTemp); temperature0.fill(cfg.ambientTemp);
    u.fill(0); u0.fill(0);
    v.fill(0); v0.fill(0);
    w.fill(0); w0.fill(0);
    pressure.fill(0); div.fill(0);
    curlX.fill(0); curlY.fill(0); curlZ.fill(0); curlMag.fill(0);
    rng = createSeededRng(cfg.seed);
    simTime = 0;
    stepCount = 0;
    lastSubsteps = 0;
    lastStepMs = 0;
    totalFuelBurned = 0;
    totalSmokeEmitted = 0;
    totalHeatReleased = 0;
  }

  function divergenceStats() {
    let sumAbs = 0;
    let sumSq = 0;
    let maxAbs = 0;
    let n = 0;
    const inv2h = 0.5 / h;
    for (let k = kMin; k <= kMax; k++) {
      for (let j = 2; j < ny; j++) {
        for (let i = 2; i < nx; i++) {
          const idx = at(i, j, k);
          if (solid[idx]) continue;
          const d = Math.abs(
            (u[idx + 1] - u[idx - 1]) +
            (v[idx + strideY] - v[idx - strideY]) +
            (is3D ? (w[idx + strideZ] - w[idx - strideZ]) : 0)
          ) * inv2h;
          sumAbs += d;
          sumSq += d * d;
          if (d > maxAbs) maxAbs = d;
          n += 1;
        }
      }
    }
    return {
      meanAbs: n ? sumAbs / n : 0,
      rms: n ? Math.sqrt(sumSq / n) : 0,
      maxAbs,
      samples: n
    };
  }

  function totalMass(field = 'density') {
    const arr = field === 'fuel' ? fuel : field === 'temperature' ? temperature : density;
    let sum = 0;
    for (let k = kMin; k <= kMax; k++) {
      for (let j = 1; j <= ny; j++) {
        for (let i = 1; i <= nx; i++) {
          const idx = at(i, j, k);
          if (solid[idx]) continue;
          sum += field === 'temperature' ? Math.max(0, arr[idx] - cfg.ambientTemp) : arr[idx];
        }
      }
    }
    return sum;
  }

  function centerOfMass(field = 'density') {
    const arr = field === 'fuel' ? fuel : field === 'temperature' ? temperature : density;
    let mx = 0, my = 0, mz = 0, total = 0;
    for (let k = kMin; k <= kMax; k++) {
      const zn = is3D ? (k - 0.5) / nz : 0.5;
      for (let j = 1; j <= ny; j++) {
        const yn = (j - 0.5) / ny;
        for (let i = 1; i <= nx; i++) {
          const idx = at(i, j, k);
          if (solid[idx]) continue;
          const val = field === 'temperature' ? Math.max(0, arr[idx] - cfg.ambientTemp) : arr[idx];
          if (val <= 0) continue;
          const xn = (i - 0.5) / nx;
          mx += val * xn;
          my += val * yn;
          mz += val * zn;
          total += val;
        }
      }
    }
    return total > 0 ? [mx / total, my / total, mz / total] : [0.5, 0, 0.5];
  }

  function boundaryLeakage() {
    let leak = 0;
    for (let k = 0; k < sz; k++) {
      for (let j = 0; j < sy; j++) {
        for (let i = 0; i < sx; i++) {
          const onOuter =
            i === 0 || i === nx + 1 ||
            j === 0 || j === ny + 1 ||
            (is3D && (k === 0 || k === nz + 1));
          if (onOuter) {
            leak += Math.abs(density[at(i, j, k)]);
          }
        }
      }
    }
    return leak;
  }

  function hasNonFinite() {
    for (let i = 0; i < count; i++) {
      if (
        !Number.isFinite(density[i]) ||
        !Number.isFinite(fuel[i]) ||
        !Number.isFinite(temperature[i]) ||
        !Number.isFinite(u[i]) ||
        !Number.isFinite(v[i]) ||
        (is3D && !Number.isFinite(w[i])) ||
        !Number.isFinite(pressure[i])
      ) return true;
    }
    return false;
  }

  function getStateView() {
    return {
      schema: VOLUME_SCHEMA,
      version: VOLUME_SCHEMA_VERSION,
      dims: [...cfg.dims],
      stride: [sx, sy, sz],
      is3D,
      simTime,
      stepCount,
      ambientTemp: cfg.ambientTemp,
      ignitionTemp: cfg.ignitionTemp,
      density,
      fuel,
      temperature,
      u,
      v,
      w,
      pressure,
      solid
    };
  }

  function snapshot() {
    return {
      schema: VOLUME_SCHEMA,
      version: VOLUME_SCHEMA_VERSION,
      config: structuredClone(cfg),
      simTime,
      stepCount,
      lastSubsteps,
      lastStepMs,
      totalFuelBurned,
      totalSmokeEmitted,
      totalHeatReleased,
      emitters: structuredClone(emitters),
      density: new Float32Array(density),
      fuel: new Float32Array(fuel),
      temperature: new Float32Array(temperature),
      u: new Float32Array(u),
      v: new Float32Array(v),
      w: new Float32Array(w),
      pressure: new Float32Array(pressure),
      solid: new Uint8Array(solid)
    };
  }

  function restore(snap) {
    if (!snap || typeof snap !== 'object' || snap.schema !== VOLUME_SCHEMA || snap.version !== VOLUME_SCHEMA_VERSION) {
      throw new TypeError('Invalid volume snapshot schema or version.');
    }
    if (!snap.density || snap.density.length !== count ||
        !snap.fuel || snap.fuel.length !== count ||
        !snap.temperature || snap.temperature.length !== count ||
        !snap.u || snap.u.length !== count ||
        !snap.v || snap.v.length !== count ||
        !snap.solid || snap.solid.length !== count) {
      throw new RangeError('Snapshot buffer dimensions do not match solver grid.');
    }
    density.set(snap.density);
    fuel.set(snap.fuel);
    temperature.set(snap.temperature);
    u.set(snap.u);
    v.set(snap.v);
    if (snap.w && snap.w.length === count) w.set(snap.w);
    if (snap.pressure && snap.pressure.length === count) pressure.set(snap.pressure);
    solid.set(snap.solid);
    simTime = Number(snap.simTime) || 0;
    stepCount = Number(snap.stepCount) || 0;
    lastSubsteps = Number(snap.lastSubsteps) || 0;
    lastStepMs = Number(snap.lastStepMs) || 0;
    totalFuelBurned = Number(snap.totalFuelBurned) || 0;
    totalSmokeEmitted = Number(snap.totalSmokeEmitted) || 0;
    totalHeatReleased = Number(snap.totalHeatReleased) || 0;
    if (Array.isArray(snap.emitters)) {
      emitters.length = 0;
      for (const em of snap.emitters) emitters.push(structuredClone(em));
    }
  }

  function metrics() {
    return {
      dims: [...cfg.dims],
      cellCount: nx * ny * nz,
      simTime,
      stepCount,
      lastSubsteps,
      lastStepMs,
      densityMass: totalMass('density'),
      fuelMass: totalMass('fuel'),
      heatEnergy: totalMass('temperature'),
      totalFuelBurned,
      totalSmokeEmitted,
      totalHeatReleased,
      centerOfMass: centerOfMass('density'),
      divergence: divergenceStats(),
      boundaryLeakage: boundaryLeakage(),
      nonFinite: hasNonFinite()
    };
  }

  return {
    config: cfg,
    dims: cfg.dims,
    is3D,
    cellCount: nx * ny * nz,
    step,
    reset,
    addEmitter,
    addSmokeEmitter,
    addFireEmitter,
    getEmitters: () => structuredClone(emitters),
    clearEmitters: () => { emitters.length = 0; },
    addBlob,
    addFuelBlob,
    addVelocity,
    addBoxObstacle,
    addSphereObstacle,
    setObstacleMask,
    clearObstacles,
    setWind,
    divergence: () => divergenceStats().meanAbs,
    divergenceStats,
    totalMass,
    centerOfMass,
    boundaryLeakage,
    hasNonFinite,
    getStateView,
    snapshot,
    restore,
    metrics,
    byteSize: () =>
      (density.byteLength + fuel.byteLength + temperature.byteLength +
       u.byteLength + v.byteLength + w.byteLength + pressure.byteLength + solid.byteLength)
  };
}

// ---------- Bounded Volume Cache & Scrubbing (G7.23) ----------

function estimateSnapshotBytes(snap) {
  let bytes = 0;
  for (const key of ['density', 'fuel', 'temperature', 'u', 'v', 'w', 'pressure', 'solid']) {
    if (snap[key] && typeof snap[key].byteLength === 'number') {
      bytes += snap[key].byteLength;
    }
  }
  return bytes;
}

export class VolumeCache {
  constructor(opts = {}) {
    const maxFrames = opts.maxFrames ?? 120;
    const maxBytes = opts.maxBytes ?? 64 * 1024 * 1024;
    if (!Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > 10000) {
      throw new RangeError('maxFrames must be an integer in [1, 10000].');
    }
    if (!isFiniteNum(maxBytes) || maxBytes < 1024) {
      throw new RangeError('maxBytes must be a finite number >= 1024.');
    }
    this.maxFrames = maxFrames;
    this.maxBytes = maxBytes;
    this._frames = new Map();
    this._totalBytes = 0;
    this._evictions = 0;
    this._hits = 0;
    this._misses = 0;
  }

  store(frameIndex, snap) {
    if (!Number.isInteger(frameIndex) || frameIndex < 0) {
      return failResult([makePhysicsIssue('VOL_CACHE_FRAME_INVALID', 'error', 'Frame index must be a non-negative integer.')]);
    }
    if (!snap || typeof snap !== 'object' || snap.schema !== VOLUME_SCHEMA || snap.version !== VOLUME_SCHEMA_VERSION) {
      return failResult([makePhysicsIssue('VOL_CACHE_BAD_SNAPSHOT', 'error', 'Snapshot does not match sculta.volume-state v1.')]);
    }
    const bytes = estimateSnapshotBytes(snap);
    if (bytes > this.maxBytes) {
      return failResult([makePhysicsIssue('VOL_CACHE_OVER_BUDGET', 'error', `Single frame (${bytes} B) exceeds cache maxBytes (${this.maxBytes} B).`)]);
    }
    if (this._frames.has(frameIndex)) {
      this._totalBytes -= this._frames.get(frameIndex).bytes;
      this._frames.delete(frameIndex);
    }
    while (this._frames.size >= this.maxFrames || this._totalBytes + bytes > this.maxBytes) {
      const oldestKey = this._frames.keys().next().value;
      if (oldestKey === undefined) break;
      const entry = this._frames.get(oldestKey);
      this._totalBytes -= entry.bytes;
      this._frames.delete(oldestKey);
      this._evictions += 1;
    }
    this._frames.set(frameIndex, { snapshot: snap, bytes });
    this._totalBytes += bytes;
    return okResult({ frameIndex, bytes, totalBytes: this._totalBytes });
  }

  get(frameIndex) {
    const entry = this._frames.get(frameIndex);
    if (!entry) {
      this._misses += 1;
      return null;
    }
    this._hits += 1;
    return entry.snapshot;
  }

  has(frameIndex) {
    return this._frames.has(frameIndex);
  }

  scrub(frameIndex) {
    if (!Number.isInteger(frameIndex) || frameIndex < 0) return null;
    const exact = this.get(frameIndex);
    if (exact) return { frameIndex, exact: true, snapshot: exact };
    let bestKey = -1;
    let bestDist = Infinity;
    for (const k of this._frames.keys()) {
      const d = Math.abs(k - frameIndex);
      if (d < bestDist) {
        bestDist = d;
        bestKey = k;
      }
    }
    if (bestKey < 0) return null;
    return { frameIndex: bestKey, exact: false, snapshot: this._frames.get(bestKey).snapshot };
  }

  frameIndices() {
    return Array.from(this._frames.keys()).sort((a, b) => a - b);
  }

  clear() {
    this._frames.clear();
    this._totalBytes = 0;
  }

  stats() {
    return {
      frameCount: this._frames.size,
      totalBytes: this._totalBytes,
      maxFrames: this.maxFrames,
      maxBytes: this.maxBytes,
      evictions: this._evictions,
      hits: this._hits,
      misses: this._misses
    };
  }
}

export function createOfflineBakeDescriptor(solver, opts = {}) {
  const fps = assertFiniteRange(opts.fps ?? 30, 'fps', 1, 240);
  const startFrame = opts.startFrame ?? 0;
  const endFrame = opts.endFrame ?? 60;
  if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) || startFrame < 0 || endFrame < startFrame) {
    throw new RangeError('Invalid frame range for offline bake descriptor.');
  }
  const targetDims = opts.dims ?? VOLUME_QUALITY_PROFILES['offline-bake'].dims;
  return {
    schema: 'sculta.volume-offline-bake',
    version: 1,
    targetFormat: opts.targetFormat ?? 'openvdb-reference',
    liveVolumetric: false,
    requiresOfflineHost: true,
    note: 'High-resolution sparse OpenVDB/Mantaflow bake descriptor. Mobile runtime previews at reduced grid resolution or exports baked flipbooks.',
    seed: solver.config.seed,
    dims: [...targetDims],
    fps,
    startFrame,
    endFrame,
    dt: 1 / fps,
    worldSize: [...solver.config.worldSize],
    origin: [...solver.config.origin],
    solver: {
      pressureSolver: solver.config.pressureSolver,
      boundaryMode: solver.config.boundaryMode,
      advectionScheme: solver.config.advectionScheme,
      buoyancy: solver.config.buoyancy,
      thermalBuoyancy: solver.config.thermalBuoyancy,
      vorticity: solver.config.vorticity,
      turbulence: solver.config.turbulence,
      dissipation: solver.config.dissipation,
      coolingRate: solver.config.coolingRate,
      ignitionTemp: solver.config.ignitionTemp,
      burnRate: solver.config.burnRate,
      heatRelease: solver.config.heatRelease,
      smokeYield: solver.config.smokeYield,
      wind: [...solver.config.wind]
    },
    emitters: solver.getEmitters()
  };
}

export function robloxFlipbookLayoutName(cols, rows) {
  if (cols === 2 && rows === 2) return 'Grid2x2';
  if (cols === 4 && rows === 4) return 'Grid4x4';
  if (cols === 8 && rows === 8) return 'Grid8x8';
  return 'Custom';
}

export function createVolumeFlipbookContract(opts = {}) {
  const cols = opts.cols ?? 4;
  const rows = opts.rows ?? 4;
  const frameCount = opts.frameCount ?? cols * rows;
  const cellWidth = opts.cellWidth ?? 64;
  const cellHeight = opts.cellHeight ?? 64;
  const fps = opts.fps ?? 30;
  const startTime = opts.startTime ?? 0;
  const endTime = opts.endTime ?? (frameCount > 1 ? (frameCount - 1) / fps : 0);

  return createBakeSampleContract({
    targetKind: 'flipbook',
    targetId: opts.targetId ?? 'volume_effect',
    space: opts.space ?? 'local',
    units: 'm',
    fps,
    startTime,
    endTime,
    topologyChanging: false,
    topologyHash: opts.topologyHash ?? `flipbook-${cols}x${rows}-${cellWidth}x${cellHeight}`,
    interpolation: 'linear',
    provenance: {
      solver: opts.solver ?? 'sculta-volume-solver',
      seed: opts.seed ?? 0,
      liveVolumetric: false,
      isBakedApproximation: true,
      note: 'Baked 2D sprite-sheet flipbook approximation; not a live 3D volumetric shader.'
    },
    maxError: opts.maxError ?? 0,
    flipbook: {
      cols,
      rows,
      frameCount,
      cellWidth,
      cellHeight,
      sheetWidth: cols * cellWidth,
      sheetHeight: rows * cellHeight,
      robloxParticleEmitter: {
        FlipbookLayout: robloxFlipbookLayoutName(cols, rows),
        FlipbookMode: opts.flipbookMode ?? 'OneShot',
        FlipbookFramerate: fps,
        FlipbookIncompatible: false
      },
      isBakedApproximation: true,
      liveVolumetric: false
    }
  });
}

export function bakeVolumeSequence(solver, opts = {}) {
  const startFrame = opts.startFrame ?? 0;
  const endFrame = opts.endFrame ?? 15;
  const fps = assertFiniteRange(opts.fps ?? 30, 'fps', 1, 240);
  if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) || startFrame < 0 || endFrame < startFrame) {
    throw new RangeError('startFrame and endFrame must be integers with 0 <= startFrame <= endFrame.');
  }
  const cache = opts.cache ?? new VolumeCache({ maxFrames: endFrame - startFrame + 1, maxBytes: opts.maxBytes ?? 64 * 1024 * 1024 });
  const signal = opts.signal ?? null;
  const shouldCancel = typeof opts.shouldCancel === 'function' ? opts.shouldCancel : null;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const dt = 1 / fps;
  const totalFrames = endFrame - startFrame + 1;
  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  let completedFrames = 0;
  let cancelled = false;

  for (let frame = startFrame; frame <= endFrame; frame++) {
    if ((signal && signal.aborted) || (shouldCancel && shouldCancel(frame))) {
      cancelled = true;
      break;
    }
    if (frame > startFrame || opts.stepFirstFrame) {
      solver.step(dt);
    }
    const stored = cache.store(frame, solver.snapshot());
    if (!stored.ok) {
      return {
        ok: false,
        cancelled: false,
        error: stored.issues[0]?.message ?? 'Cache store failed.',
        completedFrames,
        totalFrames,
        elapsedMs: (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0,
        cache,
        bakeDescriptor: createOfflineBakeDescriptor(solver, { fps, startFrame, endFrame })
      };
    }
    completedFrames += 1;
    if (onProgress) onProgress({ frame, completedFrames, totalFrames, fraction: completedFrames / totalFrames });
  }

  return {
    ok: !cancelled,
    cancelled,
    completedFrames,
    totalFrames,
    elapsedMs: (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0,
    cache,
    bakeDescriptor: createOfflineBakeDescriptor(solver, { fps, startFrame, endFrame })
  };
}
