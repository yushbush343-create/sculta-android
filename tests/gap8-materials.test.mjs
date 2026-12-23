import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { TEXTURE_TYPES, VFX_MATERIAL_GLSL, createMaterialTextures, dissolveMask, evaluateMaterial, generateTexture,
  materialUniforms, normalizeMaterial, resolveDistortion } from '../app/src/main/assets/js/vfx-materials.mjs';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is not near ${b}`);
const book = { id: 'fire', texture: { type: 'smoke', size: 32 }, flipbook: { cols: 4, rows: 2, frames: 6 } };

test('defaults are neutral, survive a second pass and pass through the asset model', () => {
  const m = normalizeMaterial({ id: 'plain' });
  assert.deepEqual(normalizeMaterial(structuredClone(m)), m);
  const e = evaluateMaterial(m, .5, 3);
  assert.deepEqual([e.uvRect, e.tint, e.alpha, e.dissolve, e.emissive, e.distortion], [[0, 0, 1, 1], [1, 1, 1], 1, 0, 0, 0]);
  const rich = normalizeMaterial({ ...book, ramp: [[0, 0, 0, 0], [1, 4, 2, 1]], dissolve: { edge: .2 }, over: { dissolve: [[0, 0], [1, 1]] } });
  assert.deepEqual(normalizeMaterial(normalizeAsset({ materials: [rich] }).materials[0]), rich);
});

test('bad materials are refused', () => {
  const bad = [null, {}, { id: 'a b' }, { id: 'x', texture: { type: 'nope' } }, { id: 'x', texture: { size: 100 } },
    { id: 'x', texture: { type: 'sheet' } }, { id: 'x', blend: 'multiply' }, { id: 'x', alpha: NaN },
    { ...book, flipbook: { cols: 2, rows: 2, frames: 5 } }, { ...book, flipbook: { cols: 0, rows: 2 } },
    { ...book, flipbook: { cols: 2.5, rows: 2 } }, { ...book, texture: { type: 'glow' } },
    { ...book, texture: { type: 'smoke', size: 512 }, flipbook: { cols: 16, rows: 16 } },
    { id: 'x', over: { dissolve: [[0, 0], [1, 2]] } }, { id: 'x', uv: { scroll: [0, Infinity] } }, { id: 'x', ramp: [[0, 1, 1, 1]] }];
  for (const def of bad) assert.throws(() => normalizeMaterial(def), Error, JSON.stringify(def));
});

test('a lifetime flipbook starts top-left, reads across, and holds its last frame', () => {
  const at = t => evaluateMaterial(normalizeMaterial(book), t, 0);
  assert.deepEqual(at(0).uvRect, [0, .5, .25, .5]);
  assert.equal(at(1 / 6 + 1e-6).frame, 1);
  assert.deepEqual(at(4.5 / 6).uvRect, [0, 0, .25, .5]);
  near(at(4.5 / 6).frameMix, .5, 1e-5);
  const end = at(1);
  assert.deepEqual([end.frame, end.uvNext], [5, end.uvRect]);
  const twice = normalizeMaterial({ ...book, flipbook: { ...book.flipbook, cycles: 2 } });
  assert.equal(evaluateMaterial(twice, .5 + 1e-6, 0).frame, 0);
});

test('looping and random flipbooks stay in range for any time', () => {
  const loop = normalizeMaterial({ ...book, flipbook: { ...book.flipbook, mode: 'loop', fps: 10, randomStart: true } });
  for (const [time, rand] of [[-3.21, 0], [0, .999999], [1e5, .3], [.65, 1]]) {
    const e = evaluateMaterial(loop, 0, time, rand);
    assert.ok(Number.isInteger(e.frame) && e.frame >= 0 && e.frame < 6 && e.frameMix >= 0 && e.frameMix < 1);
  }
  assert.equal(evaluateMaterial(normalizeMaterial({ ...book, flipbook: { ...book.flipbook, mode: 'loop', fps: 10 } }), 0, .65).frame, 0);
  const random = normalizeMaterial({ ...book, flipbook: { ...book.flipbook, mode: 'random' } });
  assert.equal(evaluateMaterial(random, .1, 0, .5).frame, evaluateMaterial(random, .9, 7, .5).frame);
  assert.equal(evaluateMaterial(random, 0, 0, 1).frame, 5);
});

test('scroll, tint, alpha, dissolve, glow and distortion follow time and age', () => {
  const m = normalizeMaterial({ id: 'm', tint: [2, 1, 1], alpha: .5, uv: { scroll: [.5, -.25] }, distortion: { strength: .2 },
    over: { alpha: [[0, 1], [1, 0]], color: [[0, 1, 1, 1], [1, 0, 0, 1]], dissolve: [[0, 0], [1, 1]], emissive: [[0, 4], [1, 0]], distortion: [[0, 0], [1, 1]] } });
  const e = evaluateMaterial(m, .5, 3);
  assert.deepEqual([e.uvScroll, e.tint, e.alpha, e.dissolve, e.emissive, e.distortion], [[.5, .25], [1, .5, 1], .25, .5, 2, .1]);
  assert.deepEqual(evaluateMaterial(m, 9, 3), evaluateMaterial(m, 1, 3));
});

test('dissolve is whole at 0, gone at 1 and only ever removes more', () => {
  for (const n of [0, .3, 1]) {
    assert.equal(dissolveMask(0, .1, n), 1);
    assert.equal(dissolveMask(1, .1, n), 0);
    let last = 1;
    for (let a = 0; a <= 1; a += .05) { const v = dissolveMask(a, .1, n); assert.ok(v <= last); last = v; }
  }
});

test('procedural textures are repeatable, distinct, seeded and bounded', () => {
  const seen = new Set();
  for (const type of TEXTURE_TYPES.filter(t => t !== 'sheet')) {
    const a = generateTexture({ type, size: 32 });
    assert.deepEqual([a.width, a.height, a.data.length, a.colorSpace], [32, 32, 4096, 'linear']);
    assert.deepEqual(generateTexture({ type, size: 32 }).data, a.data);
    seen.add(Buffer.from(a.data).toString('base64'));
    if (['glow', 'ring', 'spark', 'smoke'].includes(type)) for (let i = 0; i < 32; i++) {
      for (const p of [i, 31 * 32 + i, i * 32, i * 32 + 31]) assert.equal(a.data[p * 4 + 3], 0, `${type} touches its border`);
    }
  }
  assert.equal(seen.size, TEXTURE_TYPES.length - 1);
  assert.notDeepEqual(generateTexture({ type: 'noise', size: 32, seed: 2 }).data, generateTexture({ type: 'noise', size: 32 }).data);
});

test('noise and cells tile without a seam', () => {
  for (const type of ['noise', 'cells']) {
    const { data } = generateTexture({ type, size: 64, scale: 4, octaves: 2 });
    let seam = 0, inside = 0;
    for (let y = 0; y < 64; y++) {
      seam += Math.abs(data[y * 256] - data[y * 256 + 252]);
      inside += Math.abs(data[y * 256 + 124] - data[y * 256 + 128]);
    }
    assert.ok(seam < inside * 2 + 64 * 4, `${type}: seam ${seam}, inside ${inside}`);
  }
});

test('procedural flipbooks draw a different picture in each frame and leave spare cells empty', () => {
  const t = generateTexture(book.texture, book.flipbook);
  assert.deepEqual([t.width, t.height], [128, 64]);
  const cell = f => { const out = []; for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) out.push(t.data[(((f / 4 | 0) * 32 + y) * 128 + (f % 4) * 32 + x) * 4 + 3]); return out; };
  assert.equal(new Set([0, 1, 2, 3, 4, 5].map(f => cell(f).join())).size, 6);
  assert.ok(cell(0).some(Boolean) && cell(6).every(v => v === 0) && cell(7).every(v => v === 0));
});

test('shader uniforms match the shader text exactly', () => {
  const declared = [...VFX_MATERIAL_GLSL.matchAll(/^uniform (?:highp )?\w+ (\w+);/gm)].map(m => m[1]).sort();
  const given = Object.keys(materialUniforms(normalizeMaterial(book))).sort();
  assert.deepEqual(given, declared);
  for (const name of given) assert.ok(VFX_MATERIAL_GLSL.split(name).length > 2, `${name} is unused`);
});

test('the lifetime table carries the same numbers as evaluateMaterial', () => {
  const m = normalizeMaterial({ id: 'm', tint: [2, 1, .5], alpha: .8, distortion: { strength: .1 },
    over: { alpha: [[0, 0], [1, 1]], dissolve: [[0, 0], [1, 1]], emissive: [[0, 3], [1, 0]] } });
  const { data, width, height } = materialUniforms(m).vfxLife.value;
  assert.deepEqual([data.length, height], [width * 3 * 4, 3]);
  for (const x of [0, 20, width - 1]) {
    const e = evaluateMaterial(m, x / (width - 1), 0);
    [...e.tint, e.alpha].forEach((v, k) => near(data[x * 4 + k], v));
    [e.dissolve, e.distortion, e.emissive].forEach((v, k) => near(data[(width + x) * 4 + k], v));
  }
});

test('screen distortion says why when it is not available', () => {
  const m = mode => normalizeMaterial({ id: 'm', distortion: { mode, strength: .2 } });
  assert.equal(resolveDistortion(normalizeMaterial({ id: 'm' }), {}).mode, 'off');
  assert.equal(resolveDistortion(m('uv'), {}).mode, 'uv');
  assert.equal(resolveDistortion(m('screen'), { sceneColor: true }).mode, 'screen');
  const fallback = resolveDistortion(m('screen'), {});
  assert.equal(fallback.mode, 'uv');
  assert.match(fallback.reason, /scene colour/i);
});

test('three.js textures get the right colour space and are released', () => {
  let freed = 0;
  class DataTexture { constructor(data, width, height, format, type) { this.image = { data, width, height }; Object.assign(this, { format, type }); } dispose() { freed++; } }
  const THREE = { DataTexture, RGBAFormat: 1, UnsignedByteType: 2, FloatType: 3, SRGBColorSpace: 'srgb', NoColorSpace: '', RepeatWrapping: 4,
    ClampToEdgeWrapping: 5, LinearFilter: 6, LinearMipmapLinearFilter: 7, NearestFilter: 8 };
  const made = createMaterialTextures(THREE, normalizeMaterial(book));
  assert.deepEqual([made.uniforms.vfxMap.value.colorSpace, made.uniforms.vfxMap.value.flipY, made.uniforms.vfxLife.value.minFilter], ['', true, 8]);
  made.dispose();
  assert.equal(freed, 2);
  const sheetMaterial = normalizeMaterial({ id: 's', texture: { type: 'sheet', sheet: 'art' }, flipbook: { cols: 2, rows: 1 } });
  assert.throws(() => createMaterialTextures(THREE, sheetMaterial), /art/);
  const sheets = { art: { width: 2, height: 1, cols: 2, rows: 1, colorSpace: 'srgb', rgba: new Uint8ClampedArray(8) } };
  assert.equal(createMaterialTextures(THREE, sheetMaterial, sheets).uniforms.vfxMap.value.colorSpace, 'srgb');
});

test('round sprites ask strips for their cross-section; tiling, moving and animated pictures run along the strip', () => {
  class T { dispose() {} } const THREE = { DataTexture: T }, across = more => createMaterialTextures(THREE, { id: 'm', ...more }).across;
  assert.deepEqual([across({}), across({ texture: { type: 'spark' } }), across({ texture: { type: 'smoke' } }), across({ uv: { scroll: [1, 0] } }), across(book)], [true, true, false, false, false]);
});
