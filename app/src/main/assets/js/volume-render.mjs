// Gap 7 CPU volume renderer & flipbook packer (G7.22, G7.23).
// Implements raymarching (3D) and lit slice preview (2D/3D) with Beer-Powder extinction,
// dual-lobe Henyey-Greenstein directional scattering, directional self-shadowing,
// HDR fire blackbody emission with ACES-lite filmic tone mapping, quantitative qualityMetrics,
// adaptive quality profiles, timing/cost metrics, and Roblox ParticleEmitter flipbook packing.

import { QUALITY_PROFILES } from './physics-contract.mjs';
import {
  VOLUME_SCHEMA,
  VOLUME_QUALITY_PROFILES,
  blackbodyColor,
  createVolumeFlipbookContract,
  robloxFlipbookLayoutName
} from './volume-solver.mjs';

const QUALITY_SET = new Set(QUALITY_PROFILES);

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function normalizeVec3(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-8) return [0, 1, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

/**
 * Henyey-Greenstein phase function for anisotropic volume scattering.
 */
export function phaseHG(cosTheta, g = 0.35) {
  const gg = clamp(g, -0.95, 0.95);
  const g2 = gg * gg;
  const denom = Math.max(1e-4, 1 + g2 - 2 * gg * cosTheta);
  return (1 - g2) / (4 * Math.PI * Math.pow(denom, 1.5));
}

/**
 * Dual-lobe Henyey-Greenstein phase function combining forward silver-lining
 * scattering (gForward > 0) with soft back-scattering fill (gBack < 0).
 */
export function dualLobePhaseHG(cosTheta, gForward = 0.68, gBack = -0.25, blend = 0.72) {
  const w = clamp(blend, 0, 1);
  return w * phaseHG(cosTheta, gForward) + (1 - w) * phaseHG(cosTheta, gBack);
}

/**
 * Beer-Powder volumetric attenuation curve: (1 - exp(-2 * tau)) * exp(-tau).
 * Produces dark shadowed cores with luminous multiple-scattered billowing rims.
 */
export function beerPowder(opticalDepth) {
  const tau = opticalDepth > 0 ? opticalDepth : 0;
  return (1 - Math.exp(-2 * tau)) * Math.exp(-tau);
}

/**
 * Soft ACES-lite filmic tone mapping (Narkowicz fit) for high-dynamic-range
 * fire emission and high-contrast volumetric smoke shading.
 */
export function acesFilmicToneMap(x) {
  const v = x > 0 ? x : 0;
  return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0, 1);
}

/**
 * Computes quantitative visual quality metrics from an RGBA preview buffer.
 */
export function computeVolumeQualityMetrics(rgba, width, height) {
  const totalPixels = Math.max(0, width * height);
  if (totalPixels === 0 || !rgba || rgba.length < totalPixels * 4) {
    return {
      peakLuminance: 0,
      meanLuminance: 0,
      firePixelCount: 0,
      smokeCoverage: 0,
      contrastRatio: 1,
      dynamicRange: 0
    };
  }

  let peakLuminance = 0;
  let sumLum = 0;
  let firePixelCount = 0;
  let visibleCount = 0;
  const visibleLums = [];

  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    const r = rgba[o] / 255;
    const g = rgba[o + 1] / 255;
    const b = rgba[o + 2] / 255;
    const a = rgba[o + 3] / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum > peakLuminance) peakLuminance = lum;
    sumLum += lum;

    if (a > 0.05) {
      visibleCount += 1;
      visibleLums.push(lum);
      if (r > 0.35 && (r - b) > 0.12) {
        firePixelCount += 1;
      }
    }
  }

  let contrastRatio = 1;
  let dynamicRange = 0;
  if (visibleLums.length > 0) {
    visibleLums.sort((a, b) => a - b);
    const n = visibleLums.length;
    const p10 = visibleLums[Math.floor(n * 0.1)];
    const p95 = visibleLums[Math.min(n - 1, Math.floor(n * 0.95))];
    const p99 = visibleLums[Math.min(n - 1, Math.floor(n * 0.99))];
    contrastRatio = (p95 + 0.05) / (p10 + 0.05);
    dynamicRange = Math.max(0, p99 - p10);
  }

  return {
    peakLuminance,
    meanLuminance: sumLum / totalPixels,
    firePixelCount,
    smokeCoverage: visibleCount / totalPixels,
    contrastRatio,
    dynamicRange
  };
}

function resolveState(volumeOrState) {
  if (!volumeOrState || typeof volumeOrState !== 'object') {
    throw new TypeError('Volume state or solver instance is required.');
  }
  const state = typeof volumeOrState.getStateView === 'function' ? volumeOrState.getStateView() : volumeOrState;
  if (state.schema !== VOLUME_SCHEMA || !Array.isArray(state.dims) || state.dims.length !== 3) {
    throw new TypeError('Invalid volume state passed to renderer.');
  }
  if (!state.density || !state.temperature) {
    throw new TypeError('Volume state requires density and temperature arrays.');
  }
  return state;
}

function sampleField(arr, state, uNorm, vNorm, wNorm) {
  const [nx, ny, nz] = state.dims;
  const [sx, sy] = state.stride ?? [nx + 2, ny + 2, nz > 1 ? nz + 2 : 1];
  const strideZ = sx * sy;
  const is3D = nz > 1;

  if (uNorm < 0 || uNorm > 1 || vNorm < 0 || vNorm > 1 || (is3D && (wNorm < 0 || wNorm > 1))) {
    return 0;
  }

  const x = clamp(uNorm * nx + 0.5, 1, nx);
  const y = clamp(vNorm * ny + 0.5, 1, ny);
  const i0 = Math.min(nx - 1, Math.max(1, Math.floor(x)));
  const j0 = Math.min(ny - 1, Math.max(1, Math.floor(y)));
  const fx = clamp(x - i0, 0, 1);
  const fy = clamp(y - j0, 0, 1);

  if (!is3D) {
    const p00 = i0 + j0 * sx;
    const p01 = p00 + sx;
    const a00 = arr[p00];
    const a10 = arr[p00 + 1];
    const a01 = arr[p01];
    const a11 = arr[p01 + 1];
    return (a00 * (1 - fx) + a10 * fx) * (1 - fy) + (a01 * (1 - fx) + a11 * fx) * fy;
  }

  const z = clamp(wNorm * nz + 0.5, 1, nz);
  const k0 = Math.min(nz - 1, Math.max(1, Math.floor(z)));
  const fz = clamp(z - k0, 0, 1);
  const p000 = i0 + j0 * sx + k0 * strideZ;
  const p010 = p000 + sx;
  const p001 = p000 + strideZ;
  const p011 = p010 + strideZ;

  const c00 = arr[p000] * (1 - fx) + arr[p000 + 1] * fx;
  const c10 = arr[p010] * (1 - fx) + arr[p010 + 1] * fx;
  const c01 = arr[p001] * (1 - fx) + arr[p001 + 1] * fx;
  const c11 = arr[p011] * (1 - fx) + arr[p011 + 1] * fx;
  return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
}

function intersectUnitBox(ro, rd, out) {
  let tMin = -Infinity;
  let tMax = Infinity;
  for (let a = 0; a < 3; a++) {
    const d = rd[a];
    const o = ro[a];
    if (Math.abs(d) < 1e-8) {
      if (o < 0 || o > 1) return false;
      continue;
    }
    const inv = 1 / d;
    let t0 = -o * inv;
    let t1 = (1 - o) * inv;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    if (tMin > tMax) return false;
  }
  if (tMax < 0) return false;
  out[0] = tMin > 0 ? tMin : 0;
  out[1] = tMax;
  return true;
}

function intersectUnitBoxFar(px, py, pz, dx, dy, dz) {
  let tMin = -Infinity;
  let tMax = Infinity;

  if (Math.abs(dx) < 1e-8) {
    if (px < 0 || px > 1) return -1;
  } else {
    const inv = 1 / dx;
    let t0 = -px * inv;
    let t1 = (1 - px) * inv;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    if (tMin > tMax) return -1;
  }

  if (Math.abs(dy) < 1e-8) {
    if (py < 0 || py > 1) return -1;
  } else {
    const inv = 1 / dy;
    let t0 = -py * inv;
    let t1 = (1 - py) * inv;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    if (tMin > tMax) return -1;
  }

  if (Math.abs(dz) < 1e-8) {
    if (pz < 0 || pz > 1) return -1;
  } else {
    const inv = 1 / dz;
    let t0 = -pz * inv;
    let t1 = (1 - pz) * inv;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    if (tMin > tMax) return -1;
  }

  return tMax > 1e-4 ? tMax : -1;
}

function estimateGpuCostClass(width, height, raySteps, shadowSteps) {
  const work = width * height * raySteps * (1 + 0.35 * shadowSteps);
  if (work <= 120_000) return 'mobile-low';
  if (work <= 600_000) return 'mobile-balanced';
  if (work <= 2_500_000) return 'mobile-high-risk';
  return 'offline-recommended';
}

export function renderSlice(volumeOrState, opts = {}) {
  const state = resolveState(volumeOrState);
  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const [nx, ny, nz] = state.dims;
  const [sx, sy] = state.stride ?? [nx + 2, ny + 2, nz > 1 ? nz + 2 : 1];
  const strideZ = sx * sy;
  const axis = opts.axis ?? 'z';
  const indexNorm = clamp(isFiniteNum(opts.index) ? opts.index : 0.5, 0, 1);
  const field = opts.field ?? 'composite';
  const emissionStrength = isFiniteNum(opts.emissionStrength) ? Math.max(0, opts.emissionStrength) : 2.8;
  const ignitionTemp = isFiniteNum(opts.ignitionTemp) ? opts.ignitionTemp : (state.ignitionTemp ?? 0.42);
  const smokeColor = opts.smokeColor ?? [0.86, 0.89, 0.94];
  const lightColor = opts.lightColor ?? [1.42, 1.34, 1.20];
  const ambientColor = opts.ambientColor ?? [0.07, 0.09, 0.14];
  const lightDir = normalizeVec3(opts.lightDir ?? [0.65, 0.72, 0.25]);
  const shadowSteps = isFiniteNum(opts.shadowSteps) ? Math.max(0, Math.min(16, Math.floor(opts.shadowSteps))) : 5;
  const shadowExtinction = isFiniteNum(opts.shadowExtinction) ? Math.max(0, opts.shadowExtinction) : 4.6;
  const powderMix = isFiniteNum(opts.powderMix) ? clamp(opts.powderMix, 0, 1) : 0.45;
  const ambient = isFiniteNum(state.ambientTemp) ? state.ambientTemp : 0;

  let width = nx, height = ny;
  if (axis === 'x') { width = nz; height = ny; }
  else if (axis === 'y') { width = nx; height = nz; }
  if (opts.width !== undefined) width = Math.max(1, Math.floor(opts.width));
  if (opts.height !== undefined) height = Math.max(1, Math.floor(opts.height));

  const rgba = new Uint8ClampedArray(width * height * 4);
  const kFixed = nz > 1 ? Math.min(nz, Math.max(1, Math.round(indexNorm * (nz - 1)) + 1)) : 0;
  const iFixed = Math.min(nx, Math.max(1, Math.round(indexNorm * (nx - 1)) + 1));
  const jFixed = Math.min(ny, Math.max(1, Math.round(indexNorm * (ny - 1)) + 1));

  let nonEmptyPixels = 0;
  let maxAlpha = 0;
  let shadowSamples = 0;

  // 2D light direction in slice UV space
  const lLen2 = Math.hypot(lightDir[0], lightDir[1]) || 1;
  const ldx = lightDir[0] / lLen2;
  const ldy = lightDir[1] / lLen2;

  for (let py = 0; py < height; py++) {
    const vNorm = 1 - (py + 0.5) / height;
    for (let px = 0; px < width; px++) {
      const uNorm = (px + 0.5) / width;
      let i, j, k;
      if (axis === 'x') {
        i = iFixed;
        j = Math.min(ny, Math.max(1, Math.floor(vNorm * ny) + 1));
        k = nz > 1 ? Math.min(nz, Math.max(1, Math.floor(uNorm * nz) + 1)) : 0;
      } else if (axis === 'y') {
        i = Math.min(nx, Math.max(1, Math.floor(uNorm * nx) + 1));
        j = jFixed;
        k = nz > 1 ? Math.min(nz, Math.max(1, Math.floor(vNorm * nz) + 1)) : 0;
      } else {
        i = Math.min(nx, Math.max(1, Math.floor(uNorm * nx) + 1));
        j = Math.min(ny, Math.max(1, Math.floor(vNorm * ny) + 1));
        k = kFixed;
      }

      const idx = i + j * sx + k * strideZ;
      const isSolid = state.solid ? state.solid[idx] : 0;
      let r = 0, g = 0, b = 0, a = 0;

      if (field === 'solid') {
        if (isSolid) { r = 0.5; g = 0.55; b = 0.65; a = 1; }
      } else if (field === 'density') {
        const d = state.density[idx] ?? 0;
        a = clamp(d, 0, 1);
        r = g = b = a;
      } else if (field === 'temperature') {
        const temp = (state.temperature[idx] ?? ambient) - ambient;
        const em = blackbodyColor(temp, { minTemp: 0.05, maxTemp: 1.5, hdr: true });
        r = acesFilmicToneMap(em[0]);
        g = acesFilmicToneMap(em[1]);
        b = acesFilmicToneMap(em[2]);
        a = clamp(temp, 0, 1);
      } else if (field === 'fuel') {
        const f = state.fuel ? (state.fuel[idx] ?? 0) : 0;
        a = clamp(f, 0, 1);
        r = a * 0.9; g = a * 0.5; b = a * 0.1;
      } else if (field === 'pressure') {
        const p = state.pressure ? state.pressure[idx] : 0;
        const mag = clamp(Math.abs(p) * 10, 0, 1);
        r = p >= 0 ? mag : 0;
        b = p < 0 ? mag : 0;
        a = mag;
      } else {
        // Composite smoke + fire with directional self-shadowing, Beer-Powder rim & ACES-lite
        if (isSolid) {
          r = 0.25; g = 0.28; b = 0.34; a = 1;
        } else {
          const d = axis === 'z' && nz === 1
            ? sampleField(state.density, state, uNorm, vNorm, 0.5)
            : (state.density[idx] ?? 0);
          const temp = (axis === 'z' && nz === 1
            ? sampleField(state.temperature, state, uNorm, vNorm, 0.5)
            : (state.temperature[idx] ?? ambient)) - ambient;

          const smokeA = 1 - Math.exp(-d * 1.9);
          let shadowT = 1.0;
          let ambientOcc = 1.0;
          if (d > 1e-3 && shadowSteps > 0 && axis === 'z') {
            let opticalDepth = 0;
            const stepDist = 0.45 / shadowSteps;
            for (let sh = 1; sh <= shadowSteps; sh++) {
              const su = uNorm + ldx * sh * stepDist;
              const sv = vNorm + ldy * sh * stepDist;
              if (su < 0 || su > 1 || sv < 0 || sv > 1) break;
              const sd = sampleField(state.density, state, su, sv, nz > 1 ? indexNorm : 0.5);
              opticalDepth += sd * stepDist;
              shadowSamples += 1;
            }
            const tau = shadowExtinction * opticalDepth;
            const beer = Math.exp(-tau);
            const bp = beerPowder(tau);
            shadowT = clamp(beer * (1 - powderMix) + 2.0 * powderMix * bp, 0, 1);
            ambientOcc = 0.22 + 0.78 * Math.exp(-0.75 * tau);
          }

          const minEmit = ignitionTemp * 0.48;
          // Darken carbon soot inside active flame zones so fire stays richly saturated crimson/orange/gold
          const flameSuppress = 1 - 0.85 * clamp((temp - minEmit) / 0.75, 0, 1);
          const coreDarken = (1 - 0.34 * clamp(d * 0.45, 0, 1)) * flameSuppress;
          const litR = smokeColor[0] * coreDarken * (ambientColor[0] * ambientOcc + lightColor[0] * shadowT * 1.35);
          const litG = smokeColor[1] * coreDarken * (ambientColor[1] * ambientOcc + lightColor[1] * shadowT * 1.35);
          const litB = smokeColor[2] * coreDarken * (ambientColor[2] * ambientOcc + lightColor[2] * shadowT * 1.35);

          const em = blackbodyColor(temp, { minTemp: minEmit, maxTemp: 2.0, hdr: true });
          const hdrR = litR * smokeA + em[0] * emissionStrength;
          const hdrG = litG * smokeA + em[1] * emissionStrength;
          const hdrB = litB * smokeA + em[2] * emissionStrength;

          r = acesFilmicToneMap(hdrR);
          g = acesFilmicToneMap(hdrG);
          b = acesFilmicToneMap(hdrB);
          const emitAlpha = clamp(Math.max(em[0], em[1], em[2]) * 0.85, 0, 1);
          a = clamp(Math.max(smokeA, emitAlpha), 0, 1);
        }
      }

      const outIdx = (py * width + px) * 4;
      const aByte = Math.round(clamp(a, 0, 1) * 255);
      rgba[outIdx] = Math.round(clamp(r, 0, 1) * 255);
      rgba[outIdx + 1] = Math.round(clamp(g, 0, 1) * 255);
      rgba[outIdx + 2] = Math.round(clamp(b, 0, 1) * 255);
      rgba[outIdx + 3] = aByte;
      if (aByte > 0) nonEmptyPixels += 1;
      if (a > maxAlpha) maxAlpha = a;
    }
  }

  const elapsed = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
  const qualityMetrics = computeVolumeQualityMetrics(rgba, width, height);
  return {
    width,
    height,
    rgba,
    mode: 'slice',
    axis,
    field,
    qualityMetrics,
    metrics: {
      renderMs: elapsed,
      samples: width * height,
      shadowSamples,
      nonEmptyPixels,
      maxAlpha,
      meanLuminance: qualityMetrics.meanLuminance,
      estimatedGpuCostClass: 'mobile-low'
    }
  };
}

export function renderVolumePreview(volumeOrState, opts = {}) {
  const state = resolveState(volumeOrState);
  const profile = opts.profile ?? 'balanced';
  if (!QUALITY_SET.has(profile)) {
    throw new RangeError(`Unsupported render profile "${String(profile)}".`);
  }
  const pDefaults = VOLUME_QUALITY_PROFILES[profile];
  const width = Math.max(4, Math.min(512, Math.floor(opts.width ?? pDefaults.previewWidth)));
  const height = Math.max(4, Math.min(512, Math.floor(opts.height ?? pDefaults.previewHeight)));
  const raySteps = Math.max(4, Math.min(256, Math.floor(opts.raySteps ?? pDefaults.raySteps)));
  const shadowSteps = Math.max(0, Math.min(64, Math.floor(opts.shadowSteps ?? pDefaults.shadowSteps)));

  if (state.dims[2] === 1 && opts.forceRaymarch !== true) {
    // 2D volume uses fast lit slice renderer with directional Beer-Powder shading
    const sliced = renderSlice(state, { ...opts, width, height, axis: 'z', field: opts.field ?? 'composite' });
    sliced.profile = profile;
    sliced.mode = '2d-composite';
    sliced.metrics.estimatedGpuCostClass = estimateGpuCostClass(width, height, 1, 0);
    return sliced;
  }

  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const extinction = isFiniteNum(opts.extinction) ? Math.max(0, opts.extinction) : 4.4;
  const shadowExtinction = isFiniteNum(opts.shadowExtinction) ? Math.max(0, opts.shadowExtinction) : 5.6;
  const scattering = isFiniteNum(opts.scattering) ? Math.max(0, opts.scattering) : 1.55;
  const anisotropy = isFiniteNum(opts.anisotropy) ? clamp(opts.anisotropy, -0.9, 0.9) : 0.68;
  const backAnisotropy = isFiniteNum(opts.backAnisotropy) ? clamp(opts.backAnisotropy, -0.9, 0.9) : -0.25;
  const phaseBlend = isFiniteNum(opts.phaseBlend) ? clamp(opts.phaseBlend, 0, 1) : 0.72;
  const powderMix = isFiniteNum(opts.powderMix) ? clamp(opts.powderMix, 0, 1) : 0.45;
  const emissionStrength = isFiniteNum(opts.emissionStrength) ? Math.max(0, opts.emissionStrength) : 8.5;
  const ignitionTemp = isFiniteNum(opts.ignitionTemp) ? opts.ignitionTemp : (state.ignitionTemp ?? 0.42);
  const ambientTemp = isFiniteNum(state.ambientTemp) ? state.ambientTemp : 0;

  const smokeColor = opts.smokeColor ?? [0.86, 0.89, 0.94];
  const lightColor = opts.lightColor ?? [1.42, 1.34, 1.20];
  const ambientColor = opts.ambientColor ?? [0.07, 0.09, 0.14];
  const lightDir = normalizeVec3(opts.lightDir ?? [0.6, 0.8, 0.45]);
  const lx = lightDir[0], ly = lightDir[1], lz = lightDir[2];

  // Camera setup orbiting normalized domain center [0.5, 0.5, 0.5]
  const target = opts.target ?? [0.5, 0.5, 0.5];
  const yaw = isFiniteNum(opts.yaw) ? opts.yaw : 0.35;
  const pitch = clamp(isFiniteNum(opts.pitch) ? opts.pitch : 0.18, -1.35, 1.35);
  const distance = isFiniteNum(opts.distance) ? Math.max(0.8, opts.distance) : 2.15;
  const fovRad = (isFiniteNum(opts.fovDeg) ? clamp(opts.fovDeg, 15, 110) : 45) * (Math.PI / 180);
  const halfTan = Math.tan(fovRad * 0.5);
  const aspect = width / height;

  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const ro = [
    target[0] + distance * cp * sy,
    target[1] + distance * sp,
    target[2] + distance * cp * cy
  ];
  const forward = normalizeVec3([target[0] - ro[0], target[1] - ro[1], target[2] - ro[2]]);
  const right = normalizeVec3(cross3(forward, [0, 1, 0]));
  const up = cross3(right, forward);

  const rgba = new Uint8ClampedArray(width * height * 4);
  const hitScratch = [0, 0];
  const rdScratch = [0, 0, 0];
  let totalSamples = 0;
  let totalShadowSamples = 0;
  let nonEmptyPixels = 0;
  let maxAlpha = 0;

  const minEmitTemp = ignitionTemp * 0.48;
  const bbOpts = { minTemp: minEmitTemp, maxTemp: 2.0, hdr: true };

  for (let py = 0; py < height; py++) {
    const ndcY = 1 - ((py + 0.5) / height) * 2;
    const uy = ndcY * halfTan;
    for (let px = 0; px < width; px++) {
      const ndcX = ((px + 0.5) / width) * 2 - 1;
      const ux = ndcX * halfTan * aspect;

      const rdxRaw = forward[0] + right[0] * ux + up[0] * uy;
      const rdyRaw = forward[1] + right[1] * ux + up[1] * uy;
      const rdzRaw = forward[2] + right[2] * ux + up[2] * uy;
      const rdInvLen = 1 / (Math.hypot(rdxRaw, rdyRaw, rdzRaw) || 1);
      const rdx = rdxRaw * rdInvLen;
      const rdy = rdyRaw * rdInvLen;
      const rdz = rdzRaw * rdInvLen;
      rdScratch[0] = rdx; rdScratch[1] = rdy; rdScratch[2] = rdz;

      const outIdx = (py * width + px) * 4;
      if (!intersectUnitBox(ro, rdScratch, hitScratch)) {
        rgba[outIdx] = rgba[outIdx + 1] = rgba[outIdx + 2] = rgba[outIdx + 3] = 0;
        continue;
      }

      const tNear = hitScratch[0];
      const tFar = hitScratch[1];
      const span = tFar - tNear;
      if (span <= 1e-5) {
        rgba[outIdx] = rgba[outIdx + 1] = rgba[outIdx + 2] = rgba[outIdx + 3] = 0;
        continue;
      }
      const stepLen = span / raySteps;
      const cosTheta = rdx * lx + rdy * ly + rdz * lz;
      // Dual-lobe HG normalized around 1.0 with strong forward silver-lining and soft back fill
      const phase = 0.55 + 4 * Math.PI * dualLobePhaseHG(cosTheta, anisotropy, backAnisotropy, phaseBlend) * 0.85;

      let transmittance = 1.0;
      let accR = 0, accG = 0, accB = 0;

      for (let s = 0; s < raySteps; s++) {
        if (transmittance < 0.01) break;
        const t = tNear + (s + 0.5) * stepLen;
        const pxw = ro[0] + rdx * t;
        const pyw = ro[1] + rdy * t;
        const pzw = ro[2] + rdz * t;

        const d = sampleField(state.density, state, pxw, pyw, pzw);
        const temp = sampleField(state.temperature, state, pxw, pyw, pzw) - ambientTemp;
        totalSamples += 1;

        if (d <= 1e-4 && temp <= minEmitTemp) continue;

        // Directional shadow march with Beer-Powder extinction & ambient occlusion
        let shadowT = 1.0;
        let ambientOcc = 1.0;
        if (d > 1e-3 && shadowSteps > 0) {
          const sFar = intersectUnitBoxFar(pxw, pyw, pzw, lx, ly, lz);
          if (sFar > 1e-4) {
            const sLen = sFar / shadowSteps;
            let opticalDepth = 0;
            for (let sh = 0; sh < shadowSteps; sh++) {
              const st = (sh + 0.5) * sLen;
              const sd = sampleField(
                state.density, state,
                pxw + lx * st,
                pyw + ly * st,
                pzw + lz * st
              );
              opticalDepth += sd * sLen;
              totalShadowSamples += 1;
              if (shadowExtinction * opticalDepth > 6.0) break;
            }
            const tau = shadowExtinction * opticalDepth;
            const beer = Math.exp(-tau);
            const bp = beerPowder(tau);
            shadowT = clamp(beer * (1 - powderMix) + 2.0 * powderMix * bp, 0, 1);
            ambientOcc = 0.22 + 0.78 * Math.exp(-0.75 * tau);
          }
        }

        // Dense soot cores absorb more light; active flame zones suppress bright grey scatter so fire stays vibrant
        const flameSuppress = 1 - 0.85 * clamp((temp - minEmitTemp) / 0.75, 0, 1);
        const coreDarken = (1 - 0.34 * clamp(d * 0.4, 0, 1)) * flameSuppress;
        const directScale = shadowT * phase;
        const inScatterR = smokeColor[0] * coreDarken * (ambientColor[0] * ambientOcc + lightColor[0] * directScale) * scattering;
        const inScatterG = smokeColor[1] * coreDarken * (ambientColor[1] * ambientOcc + lightColor[1] * directScale) * scattering;
        const inScatterB = smokeColor[2] * coreDarken * (ambientColor[2] * ambientOcc + lightColor[2] * directScale) * scattering;

        let emitR = 0, emitG = 0, emitB = 0;
        if (temp > minEmitTemp) {
          const em = blackbodyColor(temp, bbOpts);
          emitR = em[0] * emissionStrength;
          emitG = em[1] * emissionStrength;
          emitB = em[2] * emissionStrength;
        }

        const alphaStep = 1 - Math.exp(-extinction * d * stepLen);
        accR += transmittance * (inScatterR * alphaStep + emitR * stepLen);
        accG += transmittance * (inScatterG * alphaStep + emitG * stepLen);
        accB += transmittance * (inScatterB * alphaStep + emitB * stepLen);
        transmittance *= 1 - alphaStep;
      }

      const alpha = clamp(1 - transmittance, 0, 1);
      // Soft ACES-lite filmic tone mapping preserves bright incandescent fire cores without flattening
      const r = acesFilmicToneMap(accR);
      const g = acesFilmicToneMap(accG);
      const b = acesFilmicToneMap(accB);
      // Preserve emission alpha even for low-density hot flames
      const finalAlpha = clamp(Math.max(alpha, Math.max(r, g, b) * 0.92), 0, 1);

      const aByte = Math.round(finalAlpha * 255);
      rgba[outIdx] = Math.round(r * 255);
      rgba[outIdx + 1] = Math.round(g * 255);
      rgba[outIdx + 2] = Math.round(b * 255);
      rgba[outIdx + 3] = aByte;
      if (aByte > 0) nonEmptyPixels += 1;
      if (finalAlpha > maxAlpha) maxAlpha = finalAlpha;
    }
  }

  const elapsed = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
  const qualityMetrics = computeVolumeQualityMetrics(rgba, width, height);
  return {
    width,
    height,
    rgba,
    profile,
    mode: '3d-raymarch',
    qualityMetrics,
    metrics: {
      renderMs: elapsed,
      samples: totalSamples,
      shadowSamples: totalShadowSamples,
      nonEmptyPixels,
      maxAlpha,
      meanLuminance: qualityMetrics.meanLuminance,
      estimatedGpuCostClass: estimateGpuCostClass(width, height, raySteps, shadowSteps)
    }
  };
}

/**
 * Packs rendered RGBA frames into a single flipbook sprite sheet and optionally emits
 * a validated sculta.physics-bake flipbook contract with Roblox ParticleEmitter metadata.
 */
export function packFlipbookSheet(frames, opts = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new RangeError('frames must be a non-empty array of { width, height, rgba } objects.');
  }
  const cellWidth = frames[0].width;
  const cellHeight = frames[0].height;
  if (!Number.isInteger(cellWidth) || !Number.isInteger(cellHeight) || cellWidth <= 0 || cellHeight <= 0) {
    throw new RangeError('Frame dimensions must be positive integers.');
  }
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f || f.width !== cellWidth || f.height !== cellHeight || !(f.rgba instanceof Uint8ClampedArray) || f.rgba.length !== cellWidth * cellHeight * 4) {
      throw new RangeError(`Frame ${i} has mismatched dimensions or invalid RGBA buffer.`);
    }
  }

  const count = frames.length;
  let cols = opts.cols;
  let rows = opts.rows;
  if (cols === undefined || rows === undefined) {
    if (count <= 4) { cols = 2; rows = 2; }
    else if (count <= 16) { cols = 4; rows = 4; }
    else if (count <= 64) { cols = 8; rows = 8; }
    else {
      cols = Math.ceil(Math.sqrt(count));
      rows = Math.ceil(count / cols);
    }
  }
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols * rows < count) {
    throw new RangeError(`Flipbook grid ${cols}x${rows} cannot fit ${count} frames.`);
  }

  const sheetWidth = cols * cellWidth;
  const sheetHeight = rows * cellHeight;
  const rgba = new Uint8ClampedArray(sheetWidth * sheetHeight * 4);

  for (let idx = 0; idx < count; idx++) {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const dstX = col * cellWidth;
    const dstY = row * cellHeight;
    const src = frames[idx].rgba;
    for (let y = 0; y < cellHeight; y++) {
      const srcOffset = y * cellWidth * 4;
      const dstOffset = ((dstY + y) * sheetWidth + dstX) * 4;
      rgba.set(src.subarray(srcOffset, srcOffset + cellWidth * 4), dstOffset);
    }
  }

  const robloxLayout = robloxFlipbookLayoutName(cols, rows);
  const fps = opts.fps ?? 30;
  const result = {
    width: sheetWidth,
    height: sheetHeight,
    rgba,
    layout: {
      cols,
      rows,
      frameCount: count,
      capacity: cols * rows,
      cellWidth,
      cellHeight,
      sheetWidth,
      sheetHeight,
      robloxParticleEmitter: {
        FlipbookLayout: robloxLayout,
        FlipbookMode: opts.flipbookMode ?? 'OneShot',
        FlipbookFramerate: fps,
        FlipbookIncompatible: false
      },
      isBakedApproximation: true,
      liveVolumetric: false
    }
  };

  if (opts.createContract !== false) {
    result.bakeContract = createVolumeFlipbookContract({
      targetId: opts.targetId ?? 'volume_flipbook',
      cols,
      rows,
      frameCount: count,
      cellWidth,
      cellHeight,
      fps,
      seed: opts.seed ?? 0,
      flipbookMode: opts.flipbookMode ?? 'OneShot'
    });
  }

  return result;
}
