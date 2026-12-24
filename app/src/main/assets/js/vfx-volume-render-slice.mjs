// Gap 7 CPU volume renderer & flipbook packer (G7.22, G7.23).
// Implements raymarching (3D) and slice preview (2D/3D) with Beer-Lambert absorption,
// Henyey-Greenstein directional scattering, shadow march, fire blackbody emission,
// adaptive quality profiles, timing/cost metrics, and Roblox ParticleEmitter flipbook packing.

import { QUALITY_PROFILES } from './physics-contract.mjs';
import {
  VOLUME_SCHEMA,
  VOLUME_QUALITY_PROFILES,
  blackbodyColor,
  createVolumeFlipbookContract,
  robloxFlipbookLayoutName
} from './vfx-volume-solver.mjs';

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
    const a00 = arr[i0 + j0 * sx];
    const a10 = arr[i0 + 1 + j0 * sx];
    const a01 = arr[i0 + (j0 + 1) * sx];
    const a11 = arr[i0 + 1 + (j0 + 1) * sx];
    return (a00 * (1 - fx) + a10 * fx) * (1 - fy) + (a01 * (1 - fx) + a11 * fx) * fy;
  }

  const z = clamp(wNorm * nz + 0.5, 1, nz);
  const k0 = Math.min(nz - 1, Math.max(1, Math.floor(z)));
  const fz = clamp(z - k0, 0, 1);
  const base0 = k0 * strideZ;
  const base1 = (k0 + 1) * strideZ;

  const c000 = arr[i0 + j0 * sx + base0];
  const c100 = arr[i0 + 1 + j0 * sx + base0];
  const c010 = arr[i0 + (j0 + 1) * sx + base0];
  const c110 = arr[i0 + 1 + (j0 + 1) * sx + base0];
  const c001 = arr[i0 + j0 * sx + base1];
  const c101 = arr[i0 + 1 + j0 * sx + base1];
  const c011 = arr[i0 + (j0 + 1) * sx + base1];
  const c111 = arr[i0 + 1 + (j0 + 1) * sx + base1];

  const c00 = c000 * (1 - fx) + c100 * fx;
  const c10 = c010 * (1 - fx) + c110 * fx;
  const c01 = c001 * (1 - fx) + c101 * fx;
  const c11 = c011 * (1 - fx) + c111 * fx;
  return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
}

function intersectUnitBox(ro, rd) {
  let tMin = -Infinity;
  let tMax = Infinity;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(rd[a]) < 1e-8) {
      if (ro[a] < 0 || ro[a] > 1) return null;
      continue;
    }
    const inv = 1 / rd[a];
    let t0 = (0 - ro[a]) * inv;
    let t1 = (1 - ro[a]) * inv;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    if (tMin > tMax) return null;
  }
  if (tMax < 0) return null;
  return [Math.max(0, tMin), tMax];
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
  const emissionStrength = isFiniteNum(opts.emissionStrength) ? Math.max(0, opts.emissionStrength) : 2.5;
  const ignitionTemp = isFiniteNum(opts.ignitionTemp) ? opts.ignitionTemp : (state.ignitionTemp ?? 0.45);
  const smokeColor = opts.smokeColor ?? [0.82, 0.85, 0.9];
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
  let sumLum = 0;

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
      const d = state.density[idx] ?? 0;
      const temp = (state.temperature[idx] ?? ambient) - ambient;
      const f = state.fuel ? (state.fuel[idx] ?? 0) : 0;
      const isSolid = state.solid ? state.solid[idx] : 0;
      let r = 0, g = 0, b = 0, a = 0;

      if (field === 'solid') {
        if (isSolid) { r = 0.5; g = 0.55; b = 0.65; a = 1; }
      } else if (field === 'density') {
        a = clamp(d, 0, 1);
        r = g = b = a;
      } else if (field === 'temperature') {
        const em = blackbodyColor(temp, { minTemp: 0.05, maxTemp: 1.5 });
        r = em[0]; g = em[1]; b = em[2];
        a = clamp(temp, 0, 1);
      } else if (field === 'fuel') {
        a = clamp(f, 0, 1);
        r = a * 0.9; g = a * 0.5; b = a * 0.1;
      } else if (field === 'pressure') {
        const p = state.pressure ? state.pressure[idx] : 0;
        const mag = clamp(Math.abs(p) * 10, 0, 1);
        r = p >= 0 ? mag : 0;
        b = p < 0 ? mag : 0;
        a = mag;
      } else {
        // composite smoke + fire emission
        if (isSolid) {
          r = 0.25; g = 0.28; b = 0.34; a = 1;
        } else {
          const smokeA = 1 - Math.exp(-d * 1.4);
          const em = blackbodyColor(temp, { minTemp: ignitionTemp * 0.4, maxTemp: 1.5 });
          r = smokeColor[0] * smokeA + em[0] * emissionStrength;
          g = smokeColor[1] * smokeA + em[1] * emissionStrength;
          b = smokeColor[2] * smokeA + em[2] * emissionStrength;
          a = clamp(Math.max(smokeA, clamp((temp - ignitionTemp * 0.3) * 1.2, 0, 1)), 0, 1);
        }
      }

      // Simple Reinhard tone map for HDR fire emission
      r = r / (1 + r * 0.5);
      g = g / (1 + g * 0.5);
      b = b / (1 + b * 0.5);

      const outIdx = (py * width + px) * 4;
      const aByte = Math.round(clamp(a, 0, 1) * 255);
      rgba[outIdx] = Math.round(clamp(r, 0, 1) * 255);
      rgba[outIdx + 1] = Math.round(clamp(g, 0, 1) * 255);
      rgba[outIdx + 2] = Math.round(clamp(b, 0, 1) * 255);
      rgba[outIdx + 3] = aByte;
      if (aByte > 0) nonEmptyPixels += 1;
      if (a > maxAlpha) maxAlpha = a;
      sumLum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
  }

  const elapsed = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
  return {
    width,
    height,
    rgba,
    mode: 'slice',
    axis,
    field,
    metrics: {
      renderMs: elapsed,
      samples: width * height,
      shadowSamples: 0,
      nonEmptyPixels,
      maxAlpha,
      meanLuminance: width * height ? sumLum / (width * height) : 0,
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
    // 2D volume uses fast lit slice renderer with optional light direction shading
    const sliced = renderSlice(state, { ...opts, width, height, axis: 'z', field: opts.field ?? 'composite' });
    sliced.profile = profile;
    sliced.mode = '2d-composite';
    sliced.metrics.estimatedGpuCostClass = estimateGpuCostClass(width, height, 1, 0);
    return sliced;
  }

  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const extinction = isFiniteNum(opts.extinction) ? Math.max(0, opts.extinction) : 3.2;
  const shadowExtinction = isFiniteNum(opts.shadowExtinction) ? Math.max(0, opts.shadowExtinction) : 2.8;
  const scattering = isFiniteNum(opts.scattering) ? Math.max(0, opts.scattering) : 1.0;
  const anisotropy = isFiniteNum(opts.anisotropy) ? clamp(opts.anisotropy, -0.9, 0.9) : 0.35;
  const emissionStrength = isFiniteNum(opts.emissionStrength) ? Math.max(0, opts.emissionStrength) : 3.0;
  const ignitionTemp = isFiniteNum(opts.ignitionTemp) ? opts.ignitionTemp : (state.ignitionTemp ?? 0.45);
  const ambientTemp = isFiniteNum(state.ambientTemp) ? state.ambientTemp : 0;

  const smokeColor = opts.smokeColor ?? [0.76, 0.79, 0.84];
  const lightColor = opts.lightColor ?? [1.0, 0.96, 0.88];
  const ambientColor = opts.ambientColor ?? [0.22, 0.26, 0.34];
  const lightDir = normalizeVec3(opts.lightDir ?? [0.6, 0.8, 0.45]);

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
  let totalSamples = 0;
  let totalShadowSamples = 0;
  let nonEmptyPixels = 0;
  let maxAlpha = 0;
  let sumLum = 0;

  for (let py = 0; py < height; py++) {
    const ndcY = 1 - ((py + 0.5) / height) * 2;
    for (let px = 0; px < width; px++) {
      const ndcX = ((px + 0.5) / width) * 2 - 1;
      const rd = normalizeVec3([
        forward[0] + right[0] * ndcX * halfTan * aspect + up[0] * ndcY * halfTan,
        forward[1] + right[1] * ndcX * halfTan * aspect + up[1] * ndcY * halfTan,
        forward[2] + right[2] * ndcX * halfTan * aspect + up[2] * ndcY * halfTan
      ]);

      const hit = intersectUnitBox(ro, rd);
      const outIdx = (py * width + px) * 4;
      if (!hit) {
        rgba[outIdx] = rgba[outIdx + 1] = rgba[outIdx + 2] = rgba[outIdx + 3] = 0;
        continue;
      }

      const [tNear, tFar] = hit;
      const span = tFar - tNear;
      if (span <= 1e-5) {
        rgba[outIdx] = rgba[outIdx + 1] = rgba[outIdx + 2] = rgba[outIdx + 3] = 0;
        continue;
      }
      const stepLen = span / raySteps;
      const phase = 1 + 4 * Math.PI * phaseHG(dot3(rd, lightDir), anisotropy) * 0.25;

      let transmittance = 1.0;
      let accR = 0, accG = 0, accB = 0;

      for (let s = 0; s < raySteps; s++) {
        if (transmittance < 0.01) break;
        const t = tNear + (s + 0.5) * stepLen;
        const pxw = ro[0] + rd[0] * t;
        const pyw = ro[1] + rd[1] * t;
        const pzw = ro[2] + rd[2] * t;

        const d = sampleField(state.density, state, pxw, pyw, pzw);
        const temp = sampleField(state.temperature, state, pxw, pyw, pzw) - ambientTemp;
        totalSamples += 1;

        if (d <= 1e-4 && temp <= ignitionTemp * 0.35) continue;

        // Shadow march along lightDir
        let shadowT = 1.0;
        if (d > 1e-3 && shadowSteps > 0) {
          const sHit = intersectUnitBox([pxw, pyw, pzw], lightDir);
          if (sHit && sHit[1] > 1e-4) {
            const sLen = sHit[1] / shadowSteps;
            let opticalDepth = 0;
            for (let sh = 0; sh < shadowSteps; sh++) {
              const st = (sh + 0.5) * sLen;
              const sd = sampleField(
                state.density, state,
                pxw + lightDir[0] * st,
                pyw + lightDir[1] * st,
                pzw + lightDir[2] * st
              );
              opticalDepth += sd * sLen;
              totalShadowSamples += 1;
            }
            shadowT = Math.exp(-shadowExtinction * opticalDepth);
          }
        }

        // Single-scattering approximation + ambient
        const inScatterR = smokeColor[0] * (ambientColor[0] + lightColor[0] * shadowT * phase) * scattering;
        const inScatterG = smokeColor[1] * (ambientColor[1] + lightColor[1] * shadowT * phase) * scattering;
        const inScatterB = smokeColor[2] * (ambientColor[2] + lightColor[2] * shadowT * phase) * scattering;

        const em = blackbodyColor(temp, { minTemp: ignitionTemp * 0.35, maxTemp: 1.5 });
        const emitR = em[0] * emissionStrength;
        const emitG = em[1] * emissionStrength;
        const emitB = em[2] * emissionStrength;

        const alphaStep = 1 - Math.exp(-extinction * d * stepLen);
        accR += transmittance * (inScatterR * alphaStep + emitR * stepLen);
        accG += transmittance * (inScatterG * alphaStep + emitG * stepLen);
        accB += transmittance * (inScatterB * alphaStep + emitB * stepLen);
        transmittance *= 1 - alphaStep;
      }

      const alpha = clamp(1 - transmittance, 0, 1);
      // Preserve emission alpha even for low-density hot flames
      const finalAlpha = clamp(Math.max(alpha, Math.max(accR, accG, accB) * 0.65), 0, 1);
      const r = accR / (1 + accR * 0.45);
      const g = accG / (1 + accG * 0.45);
      const b = accB / (1 + accB * 0.45);

      const aByte = Math.round(finalAlpha * 255);
      rgba[outIdx] = Math.round(clamp(r, 0, 1) * 255);
      rgba[outIdx + 1] = Math.round(clamp(g, 0, 1) * 255);
      rgba[outIdx + 2] = Math.round(clamp(b, 0, 1) * 255);
      rgba[outIdx + 3] = aByte;
      if (aByte > 0) nonEmptyPixels += 1;
      if (finalAlpha > maxAlpha) maxAlpha = finalAlpha;
      sumLum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
  }

  const elapsed = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
  return {
    width,
    height,
    rgba,
    profile,
    mode: '3d-raymarch',
    metrics: {
      renderMs: elapsed,
      samples: totalSamples,
      shadowSamples: totalShadowSamples,
      nonEmptyPixels,
      maxAlpha,
      meanLuminance: width * height ? sumLum / (width * height) : 0,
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
