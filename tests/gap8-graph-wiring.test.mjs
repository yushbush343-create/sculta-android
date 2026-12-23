// G8.07 in the running effect: events between emitters and live values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileGraph } from '../app/src/main/assets/js/vfx-graph.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { GRAPH_EXAMPLES } from '../app/src/main/assets/js/vfx-graph-examples.mjs';

const n = (id, type, params = {}) => ({ id, type, params, x: 0, y: 0 });
const e = (from, to) => ({ from: from.split(':'), to: to.split(':') });
const g = (nodes, edges = []) => ({ version: 1, nodes, edges, subgraphs: {} });
// Each clock particle says "tick" once, at .5 s old; the ring answers with 12 particles.
const clock = g([n('p', 'particle'), n('c', 'compare', { op: 'greaterEqual', b: .5 }), n('ev', 'event', { name: 'tick' })], [e('p:age', 'c:a'), e('c:out', 'ev:when')]);
const ring = g([n('r', 'receive', { name: 'tick' }), n('s', 'select', { a: 12 }), n('sp', 'spawn')], [e('r:fired', 's:condition'), e('s:out', 'sp:count')]);
const flash = g([n('r', 'receive', { name: 'tick' }), n('s', 'setSize', { value: 9 })], [e('r:fired', 's:when')]);
const still = { spawn: { rate: 0 }, init: { lifetime: [5, 5], speed: [0, 0], size: [1, 1] }, loop: false };
const parts = [{ id: 'clock', ...still, spawn: { rate: 0, bursts: [{ time: 0, count: 1 }] }, graph: clock }, { id: 'ring', ...still, graph: ring },
  { id: 'flash', ...still, spawn: { rate: 0, bursts: [{ time: 0, count: 1 }] }, graph: flash }];

test('G8.07 an event sent by one emitter is heard once by the others, in any order and after a seek', () => {
  for (const emitters of [parts, [...parts].reverse()]) {
    const sim = createSimulation({ version: 1, id: 'x', duration: 5, loop: false, emitters }, { compile: compileGraph }), of = id => sim.emitters.find(o => o.def.id === id).pool;
    const at = [];
    for (let k = 0; k < 90; k++) { sim.step(1 / 60); at.push(of('ring').count); }
    assert.equal(at[28], 0); assert.equal(at.at(-1), 12);
    assert.equal(of('flash').size[0], 9);
    sim.seek(.2); assert.equal(of('ring').count, 0);
    sim.seek(1.5); assert.equal(of('ring').count, 12);
  }
});

test('G8.07 the running plan can be read through the simulation', () => {
  const asset = GRAPH_EXAMPLES.find(o => o.id === 'node-wisps'), sim = createSimulation(asset, { compile: compileGraph });
  for (let k = 0; k < 30; k++) sim.step(1 / 60);
  const { plan, pool } = sim.emitters[0], seen = plan.inspect(pool, 0, 1 / 60, sim.time);
  assert.equal(seen.swirl.out, 3);
  assert.equal(seen['broad/field'].vector.length, 3);
});
