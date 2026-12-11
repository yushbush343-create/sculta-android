import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIAL_PRESETS, createMaterialSettings, updateMaterialSettings } from '../app/src/main/assets/js/material-core.mjs';

test('creates a neutral physically based material with safe defaults', () => {
  assert.deepEqual(createMaterialSettings(), {
    color: '#b7c6c2', metalness: 0, roughness: 0.65, opacity: 1,
    transparent: false, emissive: '#000000', emissiveIntensity: 0
  });
});

test('provides usable named material presets', () => {
  for (const name of ['plastic', 'metal', 'glass', 'rubber', 'ceramic']) {
    assert.ok(MATERIAL_PRESETS[name], `missing preset: ${name}`);
    assert.doesNotThrow(() => updateMaterialSettings(createMaterialSettings(), MATERIAL_PRESETS[name]));
  }
  assert.equal(MATERIAL_PRESETS.glass.opacity, 0.28);
  assert.equal(MATERIAL_PRESETS.metal.metalness, 0.9);
});

test('updates only supported material properties without mutating the source', () => {
  const original = createMaterialSettings();
  const updated = updateMaterialSettings(original, { color: '#ff8800', roughness: 0.2 });
  assert.equal(updated.color, '#ff8800');
  assert.equal(updated.roughness, 0.2);
  assert.equal(original.color, '#b7c6c2');
  assert.equal(original.roughness, 0.65);
  assert.equal(updated.metalness, 0);
});

test('rejects malformed colors and out-of-range physical values', () => {
  assert.throws(() => updateMaterialSettings(createMaterialSettings(), { color: 'red' }), /color/i);
  assert.throws(() => updateMaterialSettings(createMaterialSettings(), { roughness: 1.1 }), /roughness/i);
  assert.throws(() => updateMaterialSettings(createMaterialSettings(), { metalness: -0.1 }), /metalness/i);
  assert.throws(() => updateMaterialSettings(createMaterialSettings(), { opacity: 2 }), /opacity/i);
  assert.throws(() => updateMaterialSettings(createMaterialSettings(), { emissiveIntensity: -1 }), /emissiveIntensity/i);
});

test('rejects unknown material properties and invalid preset names', () => {
  assert.throws(() => updateMaterialSettings(createMaterialSettings(), { shader: 'custom' }), /unsupported/i);
  assert.throws(() => updateMaterialSettings(createMaterialSettings(), { preset: 'unknown' }), /unsupported/i);
});

test('returns opacity to opaque mode when opacity is restored to one', () => {
  const glass = updateMaterialSettings(createMaterialSettings(), { opacity: 0.3 });
  assert.equal(glass.transparent, true);
  const opaque = updateMaterialSettings(glass, { opacity: 1 });
  assert.equal(opaque.transparent, false);
});
