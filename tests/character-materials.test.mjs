import test from 'node:test';
import assert from 'node:assert/strict';
import { createMaterialSettings, updateMaterialSettings } from '../app/src/main/assets/js/material-core.mjs';
import { LIGHTING_SETUPS, SKIN_TONES, compareLighting, eyeMaterial, hexToRgb, luminance, shade, skinMaterial, teethMaterial } from '../app/src/main/assets/js/character-materials.mjs';

const plain = ({ extras, ...rest }) => rest;

test('skin, eye and teeth materials are accepted by the existing material settings', () => {
  const eye = eyeMaterial();
  for (const m of [skinMaterial(), teethMaterial(), eye.sclera, plain(eye.iris), plain(eye.cornea)]) {
    const { extras, ...standard } = m;
    assert.doesNotThrow(() => updateMaterialSettings(createMaterialSettings(), standard));
  }
});

test('every skin tone is valid and darker tones have lower luminance', () => {
  const lum = Object.keys(SKIN_TONES).map((t) => luminance(hexToRgb(skinMaterial({ tone: t }).color)));
  for (let i = 1; i < lum.length; i++) assert.ok(lum[i] < lum[i - 1], Object.keys(SKIN_TONES)[i]);
});

test('subsurface lifts the shadow edge with a warm tint', () => {
  const skin = skinMaterial({ subsurface: .9 }), dry = skinMaterial({ subsurface: 0 });
  const edge = [1, 0, .15];
  const lit = shade(skin, 'studio', edge), flat = shade(dry, 'studio', edge);
  assert.ok(luminance(lit) > luminance(flat));
  assert.ok(lit[0] / lit[2] > flat[0] / flat[2], 'red should dominate at the terminator');
});

test('oil lowers roughness and teeth are never pure white', () => {
  assert.ok(skinMaterial({ oil: 1 }).roughness < skinMaterial({ oil: 0 }).roughness);
  assert.notEqual(teethMaterial({ wear: 0 }).color, '#ffffff');
  assert.ok(teethMaterial({ wear: 1 }).roughness > teethMaterial({ wear: 0 }).roughness);
});

test('the cornea is a clear wet layer over the iris and sclera', () => {
  const eye = eyeMaterial({ wetness: 1 });
  assert.ok(eye.cornea.transparent && eye.cornea.opacity < .2);
  assert.ok(eye.cornea.roughness < eye.sclera.roughness);
});

test('lighting setups give visibly different results for the same skin', () => {
  const skin = skinMaterial();
  const results = Object.keys(LIGHTING_SETUPS).map((s) => shade(skin, s, [-.3, .3, .9]));
  const set = new Set(results.map((r) => r.map((c) => c.toFixed(3)).join()));
  assert.equal(set.size, Object.keys(LIGHTING_SETUPS).length);
  const tungsten = shade(skin, 'tungsten', [0, 0, 1]), overcast = shade(skin, 'overcast', [0, 0, 1]);
  assert.ok(tungsten[0] / tungsten[2] > overcast[0] / overcast[2], 'tungsten is warmer');
});

test('compare reports a row for every material and setup, and flags crushed darks', () => {
  const dark = skinMaterial({ tone: 'ebony' });
  const { rows, issues } = compareLighting({ ebony: dark, fair: skinMaterial({ tone: 'fair' }) }, ['studio', 'neon']);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => /^#[0-9a-f]{6}$/.test(r.hex)));
  assert.ok(Array.isArray(issues));
  const crushed = compareLighting({ ebony: { ...dark, color: '#000000', extras: { f0: 0 } } }, ['neon']).issues;
  assert.match(crushed[0], /crushed/);
});

test('rejects bad inputs', () => {
  assert.throws(() => skinMaterial({ tone: 'purple' }), /Unknown skin tone/);
  assert.throws(() => skinMaterial({ color: 'red' }), RangeError);
  assert.throws(() => skinMaterial({ subsurface: 2 }), RangeError);
  assert.throws(() => eyeMaterial({ iris: 'blue' }), RangeError);
  assert.throws(() => teethMaterial({ wear: -1 }), RangeError);
  assert.throws(() => shade(skinMaterial(), 'moonlight'), /Unknown lighting/);
});
