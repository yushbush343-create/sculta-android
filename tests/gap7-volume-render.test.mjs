import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBakeContract } from '../app/src/main/assets/js/physics-contract.mjs';
import { createVolumeSolver } from '../app/src/main/assets/js/volume-solver.mjs';
import {
  phaseHG,
  dualLobePhaseHG,
  beerPowder,
  acesFilmicToneMap,
  computeVolumeQualityMetrics,
  renderSlice,
  renderVolumePreview,
  packFlipbookSheet
} from '../app/src/main/assets/js/volume-render.mjs';

test('G7.22: phaseHG prefers forward scattering for positive anisotropy g', () => {
  const fwd = phaseHG(1.0, 0.5);
  const back = phaseHG(-1.0, 0.5);
  assert.ok(fwd > back, `expected forward scatter (${fwd}) > back scatter (${back})`);
  assert.ok(Math.abs(phaseHG(0, 0) - 1 / (4 * Math.PI)) < 1e-6);
});

test('G7.22: 3D raymarch preview renders smoke + fire emission with shadow and metrics', () => {
  const s = createVolumeSolver({ dims: [16, 20, 16], buoyancy: 2.5, ignitionTemp: 0.4, burnRate: 3.5, heatRelease: 2.0, smokeYield: 1.0 });
  s.addBlob(0.5, 0.5, 0.5, 0.22, 10.0);
  s.addFuelBlob(0.5, 0.3, 0.5, 0.16, 2.0, 1.5);
  for (let i = 0; i < 6; i++) s.step(1 / 30);

  const lit = renderVolumePreview(s, { profile: 'low', width: 48, height: 48, raySteps: 16, shadowSteps: 4, lightDir: [0.8, 0.6, 0.4] });
  assert.equal(lit.mode, '3d-raymarch');
  assert.equal(lit.rgba.length, 48 * 48 * 4);
  assert.ok(lit.metrics.nonEmptyPixels > 40, `expected visible volume pixels, got ${lit.metrics.nonEmptyPixels}`);
  assert.ok(lit.metrics.samples > 0);
  assert.ok(lit.metrics.shadowSamples > 0);
  assert.ok(Number.isFinite(lit.metrics.renderMs) && lit.metrics.renderMs >= 0);
  assert.equal(lit.metrics.estimatedGpuCostClass, 'mobile-low');

  const noShadow = renderVolumePreview(s, { profile: 'low', width: 48, height: 48, raySteps: 18, shadowSteps: 0, lightDir: [0.8, 0.6, 0.4] });
  assert.equal(noShadow.metrics.shadowSamples, 0);
  assert.ok(noShadow.metrics.meanLuminance >= lit.metrics.meanLuminance, 'shadow march should darken or equal unshadowed luminance');
});

test('G7.22: 2D slice preview renders composite and diagnostic fields', () => {
  const s = createVolumeSolver({ dims: [16, 16, 1] });
  s.addBoxObstacle([0.2, 0.6, 0], [0.4, 0.8, 1]);
  s.addBlob(0.5, 0.3, 0.15, 6.0);
  s.addFuelBlob(0.5, 0.25, 0.5, 0.12, 1.5, 1.2);
  s.step(1 / 30);

  for (const field of ['composite', 'density', 'temperature', 'fuel', 'pressure', 'solid']) {
    const img = renderSlice(s, { axis: 'z', field, width: 32, height: 32 });
    assert.equal(img.rgba.length, 32 * 32 * 4);
    assert.ok(img.metrics.nonEmptyPixels > 0, `expected non-empty pixels for field=${field}`);
  }
});

test('G7.22: adaptive quality profiles validate and scale cost classification', () => {
  const s = createVolumeSolver({ dims: [10, 12, 10] });
  s.addBlob(0.5, 0.5, 0.5, 0.2, 5.0);
  const low = renderVolumePreview(s, { profile: 'low', width: 32, height: 32 });
  const bal = renderVolumePreview(s, { profile: 'balanced', width: 64, height: 64 });
  assert.equal(low.profile, 'low');
  assert.equal(bal.profile, 'balanced');
  assert.ok(bal.metrics.samples > low.metrics.samples);
  assert.throws(() => renderVolumePreview(s, { profile: 'ultra-mega' }), RangeError);
});

test('G7.23: packFlipbookSheet builds Grid2x2/Grid4x4/Custom sheets with Roblox contract', () => {
  const makeFrame = (r, g, b, a) => {
    const rgba = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < 64; i++) {
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = a;
    }
    return { width: 8, height: 8, rgba };
  };

  const sheet4 = packFlipbookSheet([
    makeFrame(255, 0, 0, 255),
    makeFrame(0, 255, 0, 255),
    makeFrame(0, 0, 255, 255),
    makeFrame(255, 255, 0, 255)
  ], { targetId: 'smoke_poof', fps: 24 });

  assert.equal(sheet4.width, 16);
  assert.equal(sheet4.height, 16);
  assert.equal(sheet4.layout.robloxParticleEmitter.FlipbookLayout, 'Grid2x2');
  assert.equal(sheet4.layout.isBakedApproximation, true);
  assert.equal(sheet4.layout.liveVolumetric, false);
  assert.equal(validateBakeContract(sheet4.bakeContract).ok, true);

  // Check top-left tile (frame 0 = red) and bottom-right tile (frame 3 = yellow)
  assert.deepEqual(Array.from(sheet4.rgba.subarray(0, 4)), [255, 0, 0, 255]);
  const brOffset = ((8 * 16) + 8) * 4;
  assert.deepEqual(Array.from(sheet4.rgba.subarray(brOffset, brOffset + 4)), [255, 255, 0, 255]);

  // Explicit custom grid
  const custom = packFlipbookSheet([makeFrame(10, 20, 30, 255), makeFrame(40, 50, 60, 255)], { cols: 2, rows: 1 });
  assert.equal(custom.layout.robloxParticleEmitter.FlipbookLayout, 'Custom');

  // Error cases
  assert.throws(() => packFlipbookSheet([]), RangeError);
  assert.throws(() => packFlipbookSheet([makeFrame(0, 0, 0, 255), { width: 4, height: 4, rgba: new Uint8ClampedArray(64) }]), RangeError);
});

test('Bug 4a: dual-lobe HG, Beer-Powder extinction, and ACES-lite filmic tone mapping behave physically', () => {
  // Dual-lobe HG gives both forward silver-lining peak and stronger back-scatter fill than single forward lobe
  const dlFwd = dualLobePhaseHG(1.0, 0.68, -0.25, 0.72);
  const dlSide = dualLobePhaseHG(0.0, 0.68, -0.25, 0.72);
  const dlBack = dualLobePhaseHG(-1.0, 0.68, -0.25, 0.72);
  const singleFwdBack = phaseHG(-1.0, 0.68);
  assert.ok(dlFwd > dlSide * 3, `expected strong forward silver-lining (${dlFwd} vs side ${dlSide})`);
  assert.ok(dlBack > singleFwdBack * 2, `expected back-scatter lobe lift (${dlBack} vs single ${singleFwdBack})`);

  // Beer-Powder: (1 - exp(-2*tau)) * exp(-tau) peaks near tau = ln(3)/2 ≈ 0.549 and decays in deep cores
  assert.equal(beerPowder(0), 0);
  const bpPeak = beerPowder(Math.log(3) / 2);
  assert.ok(Math.abs(bpPeak - (2 / (3 * Math.sqrt(3)))) < 1e-6);
  assert.ok(bpPeak > beerPowder(2.5) * 3, 'Beer-Powder should attenuate deep optical cores');

  // ACES-lite filmic tone mapping: 0 -> 0, exact Narkowicz curve, smooth monotonic HDR rolloff
  assert.equal(acesFilmicToneMap(0), 0);
  const t05 = acesFilmicToneMap(0.5);
  const t15 = acesFilmicToneMap(1.5);
  const t40 = acesFilmicToneMap(4.0);
  const expected05 = (0.5 * (2.51 * 0.5 + 0.03)) / (0.5 * (2.43 * 0.5 + 0.59) + 0.14);
  assert.ok(Math.abs(t05 - expected05) < 1e-6, `expected ACES-lite(0.5) ≈ ${expected05}, got ${t05}`);
  assert.ok(t15 > t05 && t15 < 0.92);
  assert.ok(t40 > t15 && t40 <= 1.0);
});

test('Bug 4a: 3D and 2D smoke/fire previews deliver strong qualityMetrics (bright fire core, dense smoke, high contrast)', () => {
  // 1. 3D Fire + Smoke plume with default emitter
  const sFire = createVolumeSolver({ dims: [16, 24, 16], seed: 1337 });
  sFire.addFireEmitter({ position: [0.5, 0.16, 0.5], radius: 0.14 });
  for (let i = 0; i < 24; i++) sFire.step(1 / 30);
  assert.equal(sFire.boundaryLeakage(), 0);
  assert.equal(sFire.hasNonFinite(), false);

  const rFire = renderVolumePreview(sFire, { profile: 'low', width: 64, height: 64, raySteps: 24, shadowSteps: 6 });
  const qf = rFire.qualityMetrics;
  assert.ok(qf && typeof qf === 'object', 'renderVolumePreview must return qualityMetrics');
  for (const key of ['peakLuminance', 'meanLuminance', 'firePixelCount', 'smokeCoverage', 'contrastRatio', 'dynamicRange']) {
    assert.ok(Number.isFinite(qf[key]), `qualityMetrics.${key} must be finite`);
  }
  assert.ok(qf.peakLuminance > 0.72, `expected bright incandescent fire peakLuminance > 0.72, got ${qf.peakLuminance}`);
  assert.ok(qf.firePixelCount >= 60, `expected rich firePixelCount >= 60, got ${qf.firePixelCount}`);
  assert.ok(qf.smokeCoverage > 0.03, `expected visible smokeCoverage > 0.03, got ${qf.smokeCoverage}`);
  assert.ok(qf.contrastRatio > 3.5, `expected strong volumetric contrastRatio > 3.5, got ${qf.contrastRatio}`);
  assert.ok(qf.dynamicRange > 0.55, `expected wide dynamicRange > 0.55, got ${qf.dynamicRange}`);

  // Direct helper parity check
  assert.deepEqual(computeVolumeQualityMetrics(rFire.rgba, rFire.width, rFire.height), qf);

  // 2. 3D Smoke-only plume with default emitter: shadowed cores + bright lit rims, zero false fire pixels
  const sSmoke = createVolumeSolver({ dims: [16, 24, 16], seed: 1337 });
  sSmoke.addSmokeEmitter({ position: [0.5, 0.16, 0.5], radius: 0.14 });
  for (let i = 0; i < 24; i++) sSmoke.step(1 / 30);
  assert.equal(sSmoke.boundaryLeakage(), 0);
  assert.equal(sSmoke.hasNonFinite(), false);

  const rSmoke = renderVolumePreview(sSmoke, { profile: 'low', width: 64, height: 64, raySteps: 24, shadowSteps: 6 });
  const qs = rSmoke.qualityMetrics;
  assert.equal(qs.firePixelCount, 0, 'pure smoke must not trigger false fire pixels');
  assert.ok(qs.peakLuminance > 0.55, `expected bright lit smoke rim peakLuminance > 0.55, got ${qs.peakLuminance}`);
  assert.ok(qs.smokeCoverage > 0.02, `expected dense smokeCoverage > 0.02, got ${qs.smokeCoverage}`);
  assert.ok(qs.contrastRatio > 3.0, `expected strong smoke shadow/rim contrastRatio > 3.0, got ${qs.contrastRatio}`);
  assert.ok(qs.dynamicRange > 0.45, `expected smoke dynamicRange > 0.45, got ${qs.dynamicRange}`);

  // 3. 2D Fire + Smoke composite preview
  const s2d = createVolumeSolver({ dims: [24, 32, 1], seed: 1337 });
  s2d.addFireEmitter({ position: [0.5, 0.16, 0.5], radius: 0.14 });
  for (let i = 0; i < 24; i++) s2d.step(1 / 30);
  assert.equal(s2d.boundaryLeakage(), 0);
  assert.equal(s2d.hasNonFinite(), false);

  const r2d = renderVolumePreview(s2d, { profile: 'low', width: 64, height: 64 });
  const q2 = r2d.qualityMetrics;
  assert.ok(q2.peakLuminance > 0.85, `expected bright 2D fire peakLuminance > 0.85, got ${q2.peakLuminance}`);
  assert.ok(q2.firePixelCount >= 200, `expected rich 2D firePixelCount >= 200, got ${q2.firePixelCount}`);
  assert.ok(q2.smokeCoverage > 0.12, `expected rich 2D smokeCoverage > 0.12, got ${q2.smokeCoverage}`);
  assert.ok(q2.contrastRatio > 4.0, `expected strong 2D contrastRatio > 4.0, got ${q2.contrastRatio}`);
});
