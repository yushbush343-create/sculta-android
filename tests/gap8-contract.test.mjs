import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset, createPool, sampleCurve, sampleGradient, rng, LIMITS } from '../app/src/main/assets/js/vfx-contract.mjs';
import { VFX_PRESETS } from '../app/src/main/assets/js/vfx-presets.mjs';

test('an asset normalizes, round trips through JSON and migrates from version 0', () => {
  const a = normalizeAsset({ id: 'fire', emitters: [{ id: 'a' }] });
  assert.deepEqual(normalizeAsset(JSON.parse(JSON.stringify(a))), a);
  assert.equal(a.version, 1);
  assert.throws(() => normalizeAsset({ version: 9 }), /newer/);
});
test('invalid input is rejected', () => {
  assert.throws(() => normalizeAsset({ emitters: [{ id: 'a' }, { id: 'a' }] }), /unique/);
  assert.throws(() => normalizeAsset({ emitters: [{ id: 'a', max: LIMITS.perEmitter + 1 }] }));
  assert.throws(() => normalizeAsset({ emitters: [{ id: 'a', links: [{ on: 'death', emitter: 'x' }] }] }), /missing/);
  assert.throws(() => normalizeAsset({ emitters: [{ id: 'a', init: { speed: [2, 1] } }] }));
});
test('pool stays dense and bounded; curves and seeds are exact', () => {
  const p = createPool(2);
  assert.deepEqual([p.spawn(), p.spawn(), p.spawn()], [0, 1, -1]);
  p.id[1] = 7; p.kill(0);
  assert.equal(p.count, 1);
  assert.equal(p.id[0], 7);
  assert.equal(sampleCurve([[0, 0], [1, 2]], .5), 1);
  assert.deepEqual(sampleGradient([[0, 0, 0, 0], [1, 1, 1, 1]], .5), [.5, .5, .5]);
  const r = rng(3); r(); const s = r.state(), next = r(); r.restore(s); assert.equal(r(), next);
});
test('every preset survives repeated save and load unchanged, and input is never modified', () => {
  for (const preset of VFX_PRESETS) {
    const first = normalizeAsset(preset);
    let a = first;
    for (let i = 0; i < 3; i++) a = normalizeAsset(JSON.parse(JSON.stringify(a)));
    assert.deepEqual(a, first, preset.id);
  }
  const old = { name: 'Old', emitters: [{ id: 'a', spawn: { bursts: [{ time: 1, count: 2 }, { time: 0, count: 1 }] } }], parameters: [{ id: 'p', value: [1, 2, 3] }] };
  const before = structuredClone(old), next = normalizeAsset(old);
  assert.deepEqual(old, before);
  assert.deepEqual([next.version, next.name, next.emitters[0].spawn.bursts.map(b => b.time)], [1, 'Old', [0, 1]]);
  next.parameters[0].value[0] = 9; assert.deepEqual(old, before);
});
test('ids, limits and extreme values are checked in every section', () => {
  const ids = ['', 'a b', '<x>', 'x'.repeat(49), 7, null];
  for (const id of ids) {
    assert.throws(() => normalizeAsset({ emitters: [{ id }] }), /id/);
    for (const key of ['parameters', 'volumes', 'colliders', 'materials']) assert.throws(() => normalizeAsset({ [key]: [{ id }] }), /id/);
  }
  assert.throws(() => normalizeAsset({ parameters: [{ id: 'p' }, { id: 'p' }] }), /unique/);
  const many = (n, max = 1) => ({ emitters: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, max })) });
  assert.equal(normalizeAsset(many(LIMITS.emitters)).emitters.length, LIMITS.emitters);
  assert.throws(() => normalizeAsset(many(LIMITS.emitters + 1)), /at most/);
  assert.throws(() => normalizeAsset(many(3, 25000)), /add up/);
  for (const bad of [null, [], 'x', { schema: 'other' }, { version: -1 }, { duration: NaN }, { duration: Infinity }, { seed: 1.5 }]) assert.throws(() => normalizeAsset(bad));
  for (const e of [{ spawn: { rate: -1 } }, { init: { size: [0, NaN] } }, { shape: { direction: [0, 0, 0] } }, { shape: { type: 'torus' } }, { shape: { points: [1] } },
    { forces: [{ type: 'magic' }] }, { forces: [{ type: 'field', dims: [33, 1, 1] }] }, { over: { size: [[0, 1], [.5, 1]] } }, { max: 0 }]) assert.throws(() => normalizeAsset({ emitters: [{ id: 'a', ...e }] }), JSON.stringify(e));
  assert.deepEqual(normalizeAsset({}).emitters, []);
});
