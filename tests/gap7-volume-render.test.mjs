import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBakeContract } from '../app/src/main/assets/js/physics-contract.mjs';
import { createVolumeSolver } from '../app/src/main/assets/js/volume-solver.mjs';
import {
  phaseHG,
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
