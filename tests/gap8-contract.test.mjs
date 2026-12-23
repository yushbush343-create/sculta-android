import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset, createPool, sampleCurve, sampleGradient, rng, LIMITS } from '../app/src/main/assets/js/vfx-contract.mjs';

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
