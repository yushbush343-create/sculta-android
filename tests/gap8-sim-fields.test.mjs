import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, FIXED_STEP } from '../app/src/main/assets/js/vfx-sim.mjs';
import { compileGraph } from '../app/src/main/assets/js/vfx-graph.mjs';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createTimelinePlayer } from '../app/src/main/assets/js/vfx-timeline.mjs';
import { FIELD_PATTERNS, createField } from '../app/src/main/assets/js/vfx-sim-fields.mjs';

const near = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);
const drop = (at, force) => ({ id: 'a', max: 1, spawn: { rate: 0, bursts: [{ time: 0, count: 1 }] }, transform: { position: at }, shape: { type: 'point' }, init: { lifetime: [90, 90], speed: [0, 0] }, forces: [force] });
const fly = (at, force, ticks = 1) => { const s = createSimulation({ emitters: [drop(at, force)] }); for (let i = 0; i < ticks; i++) s.step(FIXED_STEP); return s.emitters[0].pool; };

// G8.13: controllable vector fields
test('every field pattern is a valid, distinct, repeatable force with a peak of one', () => {
  const seen = new Set();
  for (const pattern of FIELD_PATTERNS) {
    const f = createField(pattern, { radius: 2, strength: 6, position: [0, 1, 0] });
    const [clean] = normalizeAsset({ emitters: [{ id: 'a', forces: [f] }] }).emitters[0].forces;
    assert.deepEqual({ ...clean, ...f }, clean);
    let peak = 0; for (let i = 0; i < f.data.length; i += 3) peak = Math.max(peak, Math.hypot(...f.data.slice(i, i + 3)));
    near(peak, 1, 1e-3);
    assert.deepEqual(createField(pattern, { radius: 2, strength: 6, position: [0, 1, 0] }), f);
    seen.add(f.data.join()); assert.ok(JSON.stringify(f).length < 32768);
  }
  assert.equal(seen.size, FIELD_PATTERNS.length);
  assert.notDeepEqual(createField('noise', { seed: 2 }).data, createField('noise').data);
  assert.throws(() => createField('nope'), /pattern/);
  for (const size of [1, 33, 2.5]) assert.throws(() => createField('swirl', { size }), RangeError);
});
test('patterns push the way their names say', () => {
  const v = (pattern, at) => [...fly(at, createField(pattern, { radius: 2 })).velocity];
  assert.ok(v('swirl', [1, 0, 0])[2] < 0); assert.ok(v('swirl', [-1, 0, 0])[2] > 0);
  const t = v('tornado', [1, 0, 0]); assert.ok(t[0] < 0 && t[1] > 0 && t[2] < 0);
  assert.ok(v('fountain', [0, 0, 0])[1] > 0); assert.ok(v('fountain', [1.6, 0, 0])[1] < 0);
});
test('a field can be animated by the timeline and swapped live', () => {
  const asset = normalizeAsset({ duration: 4, emitters: [drop([1, 0, 0], createField('swirl', { radius: 2, strength: 0 }))],
    timeline: { tracks: [{ id: 't', emitter: 'a', path: 'forces.0.strength', keys: [{ time: 0, value: 0 }, { time: 1, value: 0 }, { time: 2, value: 50 }] }] } });
  const p = createTimelinePlayer(asset, { createSimulation });
  p.seek(1); assert.deepEqual([...p.sim.emitters[0].pool.velocity], [0, 0, 0]);
  p.seek(1.5); assert.ok(p.sim.emitters[0].pool.velocity[2] < -.5);
});

// G8.02: typed parameters, changed while playing
const graph = { version: 1, nodes: [{ id: 'p', type: 'parameter', params: { name: 'lift', type: 'float', value: 1, min: 0, max: 5 } },
  { id: 'c', type: 'combine', params: {} }, { id: 'o', type: 'setVelocity', params: {} }], edges: [{ from: ['p', 'out'], to: ['c', 'y'] }, { from: ['c', 'out'], to: ['o', 'value'] }] };
const lifted = () => createSimulation({ parameters: [{ id: 'lift', value: 2 }], emitters: [{ id: 'a', graph }, { id: 'b', graph }, { id: 'c' }] }, { compile: compileGraph });
test('a parameter changes the running effect in every emitter that uses it, and survives seek and reset', () => {
  const s = lifted(), go = n => { for (let i = 0; i < n; i++) s.step(FIXED_STEP); return s.emitters.slice(0, 2).map(e => e.pool.velocity[1]); };
  assert.deepEqual(go(10), [2, 2]);
  assert.equal(s.setParameter('lift', 4), 2);
  assert.deepEqual(go(1), [4, 4]);
  s.seek(.1); assert.equal(s.emitters[0].pool.velocity[1], 4);
  s.reset(); assert.deepEqual(go(10), [4, 4]);
  assert.throws(() => s.setParameter('lift', 9), /lift/); assert.throws(() => s.setParameter('lift', 'x'), /lift/);
  assert.deepEqual(go(1), [4, 4]);
  assert.throws(() => s.setParameter('nope', 1), /Unknown/);
});
test('a refused parameter leaves no emitter changed', () => {
  const tight = structuredClone(graph); tight.nodes[0].params.max = 3;
  const s = createSimulation({ emitters: [{ id: 'a', graph }, { id: 'b', graph: tight }] }, { compile: compileGraph });
  assert.throws(() => s.setParameter('lift', 4), /lift/);
  for (let i = 0; i < 5; i++) s.step(FIXED_STEP);
  assert.deepEqual(s.emitters.map(e => e.pool.velocity[1]), [1, 1]);
});
test('a named event reaches graphs on the next tick', () => {
  const g = { version: 1, nodes: [{ id: 'r', type: 'receive', params: { name: 'go' } }, { id: 's', type: 'spawn', params: { count: 5 } }], edges: [{ from: ['r', 'fired'], to: ['s', 'when'] }] };
  const s = createSimulation({ emitters: [{ id: 'a', spawn: { rate: 0 }, init: { lifetime: [9, 9] }, graph: g }] }, { compile: compileGraph });
  for (let i = 0; i < 10; i++) s.step(FIXED_STEP);
  s.fire('other'); s.step(FIXED_STEP); assert.equal(s.stats().live, 0);
  s.fire('go'); s.step(FIXED_STEP); s.step(FIXED_STEP); assert.equal(s.stats().live, 5);
});
