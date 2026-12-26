import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { simOptions } from '../app/src/main/assets/js/vfx-runtime.mjs';
import { OPEN_EFFECTS } from '../app/src/main/assets/js/vfx-open-effects.mjs';
import { ALL_EFFECTS, getEffect } from '../app/src/main/assets/js/vfx-catalogue.mjs';
import { STARTERS, addEffect, patchEmitter, searchEffects, tuneEffect, varyEffect } from '../app/src/main/assets/js/vfx-tune.mjs';
import { createVfxStore } from '../app/src/main/assets/js/vfx-store.mjs';

test('open source effects have their own names, a source tag, and draw something inside their limits', () => {
  assert.equal(OPEN_EFFECTS.length, 56);
  for (const key of ['id', 'name']) assert.equal(new Set(ALL_EFFECTS.map(e => e[key].toLowerCase())).size, ALL_EFFECTS.length, key);
  for (const e of OPEN_EFFECTS) {
    assert.ok(e.tags.includes('open source') && e.tags.some(t => ['three-particles', 'pixi'].includes(t)), e.id);
    const sim = createSimulation(e, simOptions(e)); let most = 0;
    for (let i = 0; i < 120; i++) { sim.step(1 / 60); most = Math.max(most, sim.emitters.reduce((n, m) => n + m.pool.count, 0)); }
    assert.ok(most > 0 && most <= 2000, `${e.id} ${most}`);
    for (const m of sim.emitters) assert.ok(m.pool.position.subarray(0, m.pool.count * 3).every(v => Math.abs(v) < 60), e.id);
    sim.dispose();
  }
});
test('tuning multiplies the look, follows animated rates, and leaves other emitters and the input alone', () => {
  const before = getEffect('electric-arcs'), copy = structuredClone(before), after = tuneEffect(before, { size: 2, amount: .5 });
  assert.deepEqual(before, copy);
  before.emitters.forEach((e, i) => assert.ok(Math.abs(after.emitters[i].init.size[1] - e.init.size[1] * 2) < 1e-9));
  const peak = a => Math.max(...a.timeline.tracks.filter(t => t.path === 'spawn.rate').flatMap(t => t.keys.map(k => k.value)));
  assert.equal(peak(after), peak(before) / 2);
  const one = tuneEffect(before, { speed: 3 }, before.emitters[1].id);
  assert.deepEqual(one.emitters[0], before.emitters[0]); assert.notDeepEqual(one.emitters[1], before.emitters[1]);
  const blue = tuneEffect(getEffect('px-flame'), { color: '#2040ff' }).emitters[0];
  assert.ok(blue.over.color.every(([, r, , b]) => b >= r));
  assert.throws(() => tuneEffect(before, { size: 0 }), /between/); assert.throws(() => tuneEffect(before, { color: 'red' }), /#rrggbb/); assert.throws(() => tuneEffect(before, {}, 'nope'), /No emitter/);
});
test('variations repeat by seed; every starting point can be added to an effect', () => {
  const a = getEffect('px-sparks');
  assert.deepEqual(varyEffect(a, 7), varyEffect(a, 7)); assert.notDeepEqual(varyEffect(a, 7), varyEffect(a, 8));
  for (const id of Object.values(STARTERS)) assert.ok(addEffect(a, id).asset.emitters.length > 1, id);
});
test('patching names only real settings', () => {
  const a = getEffect('px-sparks'), b = patchEmitter(a, 'main', { spawn: { rate: 12 } });
  assert.equal(b.emitters[0].spawn.rate, 12); assert.deepEqual(b.emitters[0].init, a.emitters[0].init);
  assert.throws(() => patchEmitter(a, 'main', { spawn: { speed: 1 } }), /Unknown/); assert.throws(() => patchEmitter(a, 'main', { id: 'x' }), /keeps its id/); assert.throws(() => patchEmitter(a, 'main', { spawn: { rate: -1 } }));
});
test('the new effect tools work through the store and a refused edit changes nothing', () => {
  const s = createVfxStore();
  assert.throws(() => s.run('sculta_vfx_tune', { size: 2 }), /Add an effect/);
  assert.ok(s.run('sculta_vfx_search', { text: 'smoke' }).effects.length > 3); assert.equal(searchEffects().length, ALL_EFFECTS.length);
  s.run('sculta_vfx_mix', { id: 'px-flame' }); s.run('sculta_vfx_mix', { id: 'tp-smoke' });
  assert.equal(s.asset.emitters.length, 2 + (getEffect('tp-smoke').emitters.length - 1));
  s.run('sculta_vfx_tune', { size: 1.5, previewOnly: false }); s.run('sculta_vfx_vary', {});
  s.run('sculta_vfx_emitter_update', { id: 'main', settings: '{"loop":false}' }); assert.equal(s.asset.emitters[0].loop, false);
  const { id } = s.run('sculta_vfx_emitter_duplicate', { id: 'main' }); s.run('sculta_vfx_emitter_remove', { id }); assert.ok(!s.asset.emitters.some(e => e.id === id));
  assert.ok(s.run('sculta_vfx_emitters').emitters[0].shape.points === undefined);
  const held = s.asset;
  for (const [n, a] of [['emitter_remove', { id: 'x' }], ['emitter_duplicate', { id: 'x' }], ['emitter_update', { id: 'main', settings: '{"max":0}' }], ['mix', { id: 'x' }]]) assert.throws(() => s.run('sculta_vfx_' + n, a));
  assert.strictEqual(s.asset, held);
});
