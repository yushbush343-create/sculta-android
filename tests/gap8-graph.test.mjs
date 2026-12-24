import test from 'node:test';
import assert from 'node:assert/strict';
import { GRAPH_EXAMPLES } from '../app/src/main/assets/js/vfx-graph-examples.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { createPool, rng, normalizeEmitter } from '../app/src/main/assets/js/vfx-contract.mjs';
import { NODE_TYPES, nodePorts, validateGraph, compileGraph, normalizeGraph, serializeGraph, exposedParameters,
  exportModule, importModule, collapseToSubgraph } from '../app/src/main/assets/js/vfx-graph.mjs';

const n = (id, type, params = {}) => ({ id, type, params, x: 0, y: 0 });
const e = (from, to) => ({ from: from.split(':'), to: to.split(':') });
const g = (nodes, edges = [], subgraphs = {}) => ({ version: 1, nodes, edges, subgraphs });
const codes = graph => validateGraph(graph).map(d => d.code);
const near = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);
// Same order a simulation uses: slot, id and base attributes first, then the plan.
let nextId = 1;
function born(plan, pool) {
  const i = pool.spawn();
  pool.id[i] = nextId++;
  pool.age[i] = 0; pool.life[i] = 2; pool.size[i] = 1; pool.color.fill(1, i * 4, i * 4 + 4);
  plan.init(pool, i, rng(1));
  return i;
}
const run = (graph, params, options) => {
  const plan = compileGraph(graph, params, options), pool = createPool(8);
  return { plan, pool, i: born(plan, pool) };
};

test('G8.04 reports typed-port and structure errors with node ids', () => {
  assert.deepEqual(validateGraph(g([])), []);
  assert.deepEqual(codes(null), ['invalid-graph']);
  assert.deepEqual(codes({ ...g([]), version: 2 }), ['invalid-version']);
  assert.deepEqual(codes(g([n('a', 'constructor')])), ['unknown-type']);
  assert.deepEqual(codes(g([n('a', 'float'), n('a', 'float')])), ['duplicate-node']);
  assert.deepEqual(codes(g([n('a', 'float', { value: 'x' })])), ['invalid-param']);
  assert.deepEqual(codes(g([n('a', 'float', { value: NaN })])), ['invalid-param']);
  assert.deepEqual(codes(g([n('a', 'float', { valeu: 1 })])), ['unknown-param']);
  assert.deepEqual(codes(g([n('a', 'float')], [e('a:out', 'b:value')])), ['missing-node']);
  assert.deepEqual(codes(g([n('a', 'float'), n('s', 'setSize')], [e('a:toString', 's:value')])), ['missing-port']);
  const wrong = validateGraph(g([n('v', 'vector'), n('s', 'setSize')], [e('v:out', 's:value')]));
  assert.equal(wrong[0].code, 'type-mismatch');
  assert.equal(wrong[0].nodeId, 's');
  assert.match(wrong[0].message, /vec3.*float/);
  assert.deepEqual(codes(g([n('a', 'float'), n('b', 'float'), n('s', 'setSize')], [e('a:out', 's:value'), e('b:out', 's:value')])), ['input-taken']);
  assert.throws(() => compileGraph(g([n('a', 'nope')])), err => err.diagnostics[0].code === 'unknown-type');
});

test('G8.04 bounds untrusted input', () => {
  assert.deepEqual(codes(g(Array.from({ length: 257 }, (_, i) => n('n' + i, 'float')))), ['too-large']);
  assert.deepEqual(codes(g([], Array(513).fill(e('a:out', 'b:value')))), ['too-large']);
  const loop = g([]); loop.self = loop;
  assert.deepEqual(codes(loop), ['invalid-graph']);
  assert.deepEqual(codes(g([null, 5])), ['invalid-node', 'invalid-node']);
  assert.deepEqual(codes(g([n('a', 'float')], [null, {}])), ['invalid-edge', 'invalid-edge']);
  assert.ok(codes(g([n('__proto__', 'float')], [e('__proto__:out', 'constructor:value')])).includes('missing-node'));
  // 8 calls per level: expansion must stop at the node budget, not run 8^8 times.
  const subs = {};
  for (let d = 0; d < 7; d++) subs['s' + d] = { nodes: Array.from({ length: 8 }, (_, i) => n('c' + i, d === 6 ? 'float' : 'subgraph', d === 6 ? {} : { graph: 's' + (d + 1) })), edges: [] };
  const t = performance.now();
  assert.deepEqual(codes(g([n('c', 'subgraph', { graph: 's0' })], [], subs)), ['too-large']);
  assert.ok(performance.now() - t < 500);
});

test('G8.04 schedules by dependency and only allows cycles through a delay', () => {
  // Nodes listed in reverse order still evaluate correctly.
  const r = run(g([n('s', 'setSize', { stage: 'init' }), n('m', 'math', { op: 'multiply' }), n('b', 'float', { value: 4 }), n('a', 'float', { value: 3 })],
    [e('m:out', 's:value'), e('a:out', 'm:a'), e('b:out', 'm:b')]));
  assert.equal(r.pool.size[0], 12);
  const bad = g([n('a', 'math'), n('b', 'math'), n('tail', 'math')], [e('a:out', 'b:a'), e('b:out', 'a:a'), e('b:out', 'tail:a')]);
  assert.deepEqual(validateGraph(bad).map(d => [d.nodeId, d.code]), [['a', 'cycle'], ['b', 'cycle']]);

  const counter = g([n('d', 'delay', { initial: 10 }), n('m', 'math', { op: 'add', b: 1 }), n('s', 'setSize')],
    [e('d:out', 'm:a'), e('m:out', 'd:value'), e('m:out', 's:value')]);
  assert.deepEqual(validateGraph(counter), []);
  const { plan, pool } = run(counter);
  plan.update(pool, 0, 1 / 60, 0); assert.equal(pool.size[0], 11);
  plan.update(pool, 0, 1 / 60, 0); assert.equal(pool.size[0], 12);
  // Feedback follows the particle when kill() moves it, and a newborn starts fresh.
  const late = born(plan, pool);
  plan.update(pool, late, 1 / 60, 0); assert.equal(pool.size[late], 11);
  pool.kill(0);
  plan.update(pool, 0, 1 / 60, 0); assert.equal(pool.size[0], 12);
  const saved = plan.snapshot();
  plan.update(pool, 0, 1 / 60, 0); plan.restore(saved);
  plan.update(pool, 0, 1 / 60, 0); assert.equal(pool.size[0], 13);
  plan.reset(); plan.update(pool, 0, 1 / 60, 0); assert.equal(pool.size[0], 11);
});

test('G8.04 caches the program, not per-emitter state', () => {
  const graph = g([n('p', 'parameter', { name: 'k', value: 1 }), n('s', 'setSize')], [e('p:out', 's:value')]);
  const a = compileGraph(graph, { k: 2 }), moved = structuredClone(graph);
  moved.nodes[0].x = 99;
  const b = compileGraph(moved, { k: 5 });
  assert.equal(a.program, b.program);
  assert.notEqual(a, b);
  const pool = createPool(1); pool.spawn();
  a.update(pool, 0, .1, 0); assert.equal(pool.size[0], 2);
  b.update(pool, 0, .1, 0); assert.equal(pool.size[0], 5);
  graph.nodes[0].params.value = 7;
  assert.notEqual(compileGraph(graph).program, a.program);
});

test('G8.06 core nodes drive every particle attribute', () => {
  const { pool } = run(g([
    n('life', 'setLifetime', { value: 3 }), n('pos', 'setPosition', { stage: 'init', value: [1, 2, 3] }),
    n('vel', 'setVelocity', { stage: 'init', value: [0, 1, 0] }), n('col', 'setColor', { stage: 'init', value: [.2, .4, .6] }),
    n('al', 'setAlpha', { stage: 'init', value: .5 }), n('rot', 'setRotation', { stage: 'init', value: 1.5 }), n('spin', 'setSpin', { stage: 'init', value: 2 })
  ]));
  assert.equal(pool.life[0], 3);
  assert.deepEqual([...pool.position.slice(0, 3)], [1, 2, 3]);
  assert.deepEqual([...pool.previous.slice(0, 3)], [1, 2, 3]);
  assert.deepEqual([...pool.velocity.slice(0, 3)], [0, 1, 0]);
  [.2, .4, .6, .5].forEach((v, k) => near(pool.color[k], v));
  assert.deepEqual([pool.rotation[0], pool.spin[0]], [1.5, 2]);

  const u = run(g([n('acc', 'accelerate', { value: [0, -10, 0] }), n('p', 'particle'),
    n('c', 'curve', { points: [[0, 0], [1, 4]] }), n('s', 'setSize'),
    n('gr', 'gradient', { stops: [[0, 0, 0, 0], [1, 1, .5, 0]] }), n('col', 'setColor')],
  [e('p:age01', 'c:t'), e('c:out', 's:value'), e('p:age01', 'gr:t'), e('gr:out', 'col:value')]));
  u.pool.age[0] = 1;
  u.plan.update(u.pool, 0, .1, 1);
  near(u.pool.velocity[1], -1); near(u.pool.size[0], 2); near(u.pool.color[0], .5); near(u.pool.color[1], .25);
});

test('G8.06 random is bounded, stable per particle and seeded', () => {
  const graph = g([n('r', 'random', { min: 2, max: 3 }), n('i', 'setSize', { stage: 'init' }), n('u', 'setRotation'),
    n('f', 'random', { mode: 'step' }), n('sp', 'setSpin')], [e('r:out', 'i:value'), e('r:out', 'u:value'), e('f:out', 'sp:value')]);
  const { plan, pool } = run(graph, {}, { seed: 4 });
  for (let k = 1; k < 8; k++) born(plan, pool);
  for (let i = 0; i < 8; i++) {
    plan.update(pool, i, .1, 0);
    assert.ok(pool.size[i] >= 2 && pool.size[i] <= 3);
    assert.equal(pool.rotation[i], pool.size[i]);
  }
  assert.ok(new Set(pool.size).size > 6);
  const spin = pool.spin[0]; plan.update(pool, 0, .1, .1); assert.notEqual(pool.spin[0], spin);
  const other = createPool(1); other.spawn(); other.id[0] = pool.id[0];
  compileGraph(graph, {}, { seed: 5 }).init(other, 0, rng(1)); assert.notEqual(other.size[0], pool.size[0]);
  compileGraph(graph, {}, { seed: 4 }).init(other, 0, rng(1)); assert.equal(other.size[0], pool.size[0]);
});

test('G8.06 maths never writes non-finite or out-of-range values', () => {
  const ops = NODE_TYPES.math.params.op.options;
  for (const op of ops) for (const [a, b] of [[1, 0], [-1, .5], [1e4, 1e4], [0, 0]]) {
    const { pool } = run(g([n('m', 'math', { op, a, b }), n('s', 'setPosition', { stage: 'init' }), n('z', 'setSize', { stage: 'init' })], [e('m:out', 's:value'), e('m:out', 'z:value')]));
    assert.ok([...pool.position.slice(0, 3)].every(Number.isFinite), op);
    assert.ok(pool.size[0] >= 0 && pool.size[0] <= 100, op);
  }
  for (const func of NODE_TYPES.function.params.func.options) {
    const { pool } = run(g([n('m', 'function', { func, x: -4 }), n('s', 'setRotation', { stage: 'init' })], [e('m:out', 's:value')]));
    assert.ok(Number.isFinite(pool.rotation[0]), func);
  }
  const { pool } = run(g([n('v', 'vectorMath', { op: 'cross', a: [1, 0, 0], b: [0, 1, 0] }), n('x', 'split'), n('c', 'combine', { x: 5 }), n('mix', 'mix', { type: 'vec3', a: [0, 0, 0], t: .5 }), n('s', 'setPosition', { stage: 'init' })],
    [e('v:out', 'x:value'), e('x:z', 'c:y'), e('c:out', 'mix:b'), e('mix:out', 's:value')]));
  assert.deepEqual([...pool.position.slice(0, 3)], [2.5, .5, 0]);
});

test('G8.06 spawn node drives rate and bursts, and refuses per-particle inputs', () => {
  const graph = g([n('t', 'time'), n('m', 'math', { op: 'multiply', b: 10 }), n('r', 'receive', { name: 'boom' }), n('b', 'select', { a: 25, b: 0 }), n('s', 'spawn')],
    [e('t:time', 'm:a'), e('m:out', 's:rate'), e('r:fired', 'b:condition'), e('b:out', 's:count')]);
  const plan = compileGraph(graph);
  assert.deepEqual(plan.spawn(3, .1), { rate: 30, count: 0 });
  plan.trigger('boom', 3.05);
  assert.deepEqual([3, 3.1, 3.2].map(t => plan.spawn(t, .1).count), [0, 25, 0]);
  assert.equal(compileGraph(g([])).spawn, null);
  assert.deepEqual(codes(g([n('p', 'particle'), n('s', 'spawn')], [e('p:size', 's:rate')])), ['particle-in-spawn']);
});

test('G8.07 conditionals and events', () => {
  const { plan, pool } = run(g([n('p', 'particle'), n('c', 'compare', { op: 'greater', b: .5 }), n('ev', 'event', { name: 'pop', count: 3 }), n('s', 'setSize', { value: 9 }),
    n('sel', 'select', { type: 'color', a: [1, 0, 0], b: [0, 0, 1] }), n('col', 'setColor')],
  [e('p:age', 'c:a'), e('c:out', 'ev:when'), e('c:out', 's:when'), e('c:out', 'sel:condition'), e('sel:out', 'col:value')]));
  plan.update(pool, 0, .1, 0);
  assert.deepEqual([pool.size[0], ...pool.color.slice(0, 3), plan.events.length], [1, 0, 0, 1, 0]);
  pool.age[0] = 1;
  plan.update(pool, 0, .1, 0); plan.update(pool, 0, .1, 0);
  assert.deepEqual([pool.size[0], ...pool.color.slice(0, 3)], [9, 1, 0, 0]);
  assert.deepEqual(plan.events, [{ type: 'event', name: 'pop', index: 0, id: pool.id[0], position: [0, 0, 0], count: 3 }]);
  const each = run(g([n('ev', 'event', { name: 'x', once: false })]));
  for (let k = 0; k < 5000; k++) each.plan.update(each.pool, 0, .1, 0);
  assert.equal(each.plan.events.length, 4096);
  assert.equal(each.plan.droppedEvents, 904);
});

const doubler = { nodes: [n('in', 'input', { name: 'amount', value: 3 }), n('m', 'math', { op: 'multiply', b: 2 }), n('out', 'output', { name: 'result' })],
  edges: [e('in:out', 'm:a'), e('m:out', 'out:value')] };

test('G8.07 subgraphs expose ports, nest and reject recursion', () => {
  const quad = { nodes: [n('in', 'input', { name: 'v' }), n('a', 'subgraph', { graph: 'dbl' }), n('b', 'subgraph', { graph: 'dbl' }), n('out', 'output', { name: 'v' })],
    edges: [e('in:out', 'a:amount'), e('a:result', 'b:amount'), e('b:result', 'out:value')] };
  const graph = g([n('q', 'subgraph', { graph: 'quad', v: 5 }), n('d', 'subgraph', { graph: 'dbl' }), n('s', 'setSize', { stage: 'init' }), n('r', 'setRotation', { stage: 'init' })],
    [e('q:v', 's:value'), e('d:result', 'r:value')], { quad, dbl: doubler });
  assert.deepEqual(validateGraph(graph), []);
  const { pool } = run(graph);
  assert.deepEqual([pool.size[0], pool.rotation[0]], [20, 6]);
  assert.deepEqual(Object.keys(nodePorts(graph, graph.nodes[1]).inputs), ['amount']);
  assert.equal(nodePorts(graph, graph.nodes[1]).outputs.result.type, 'float');

  assert.deepEqual(codes(g([n('a', 'subgraph', { graph: 'x' })])), ['missing-subgraph']);
  const self = { nodes: [n('a', 'subgraph', { graph: 'self' })], edges: [] };
  assert.deepEqual(validateGraph(g([n('a', 'subgraph', { graph: 'self' })], [], { self })).map(d => [d.graph, d.nodeId, d.code]), [['self', 'a', 'recursion']]);
  assert.deepEqual(codes(g([], [], { self })), ['recursion']);
  assert.deepEqual(codes(g([], [], { a: { nodes: [n('m', 'math')], edges: [e('m:out', 'm:a')] } })), ['cycle']);
  assert.deepEqual(codes(g([n('i', 'input', { name: 'a' })])), ['misplaced-node']);
  // A cycle through a subgraph call is found, and points into the graph the author can open.
  assert.ok(codes(g([n('d', 'subgraph', { graph: 'dbl' })], [e('d:result', 'd:amount')], { dbl: doubler })).includes('cycle'));
});

test('G8.07 exposed parameters update live and reject bad values', () => {
  const graph = g([n('p', 'parameter', { name: 'power', value: 2, min: 0, max: 10 }), n('t', 'parameter', { name: 'tint', type: 'color', value: [1, 0, 0] }), n('s', 'setSize'), n('c', 'setColor')],
    [e('p:out', 's:value'), e('t:out', 'c:value')]);
  assert.deepEqual(exposedParameters(graph), [{ name: 'power', type: 'float', value: 2, min: 0, max: 10 }, { name: 'tint', type: 'color', value: [1, 0, 0] }]);
  const { plan, pool } = run(graph, { power: 4, unrelated: 1 });
  plan.update(pool, 0, .1, 0); assert.equal(pool.size[0], 4);
  plan.setParameter('power', 6); plan.setParameter('tint', [0, 1, 0]);
  plan.update(pool, 0, .1, 0); assert.deepEqual([pool.size[0], pool.color[1]], [6, 1]);
  assert.throws(() => plan.setParameter('power', 11), RangeError);
  assert.throws(() => plan.setParameter('tint', 'red'));
  assert.throws(() => compileGraph(graph, { power: NaN }), RangeError);
  assert.equal(plan.setParameter('nope', 1), false);
  assert.deepEqual(codes(g([n('a', 'parameter', { name: 'x' }), n('b', 'parameter', { name: 'x', type: 'vec3' })])), ['parameter-conflict']);
});

test('G8.07 debug values read every wire without changing the particle', () => {
  const { plan, pool } = run(g([n('d', 'subgraph', { graph: 'dbl' }), n('w', 'debug', { type: 'vec3' }), n('c', 'compare', { a: 1 }), n('s', 'setSize')],
    [e('d:result', 'w:value'), e('d:result', 's:value')], { dbl: doubler }));
  const values = plan.inspect(pool, 0, .1, 0);
  assert.equal(values['d/m'].out, 6);
  assert.deepEqual(values.w.out, [6, 6, 6]);
  assert.equal(typeof values.c.out, 'boolean');
  assert.equal(pool.size[0], 1);
});

test('G8.07 graphs and modules survive save and reopen', () => {
  const graph = g([{ ...n('d', 'subgraph', { graph: 'dbl' }), x: 12, y: -4 }, n('s', 'setSize', { stage: 'init' })], [e('d:result', 's:value')], { dbl: doubler });
  const text = serializeGraph(graph), again = normalizeGraph(text);
  assert.equal(serializeGraph(again), text);
  assert.equal(again.nodes[0].x, 12);
  assert.equal(compileGraph(again).program, compileGraph(graph).program);
  assert.deepEqual(normalizeEmitter({ id: 'e', graph: again }).graph, again);
  assert.throws(() => normalizeGraph('{'), err => err.diagnostics[0].code === 'invalid-graph');

  const nested = g([], [], { dbl: doubler, outer: { nodes: [n('c', 'subgraph', { graph: 'dbl' })], edges: [] }, unused: { nodes: [], edges: [] } });
  const module = JSON.parse(JSON.stringify(exportModule(nested, 'outer')));
  assert.deepEqual(Object.keys(module.subgraphs).sort(), ['dbl', 'outer']);
  const target = g([], [], { dbl: { nodes: [], edges: [] } });
  const added = importModule(target, module);
  assert.equal(added.id, 'outer');
  assert.deepEqual(added.graph.subgraphs.dbl.nodes, []);
  assert.equal(added.graph.subgraphs.outer.nodes[0].params.graph, 'dbl-2');
  assert.deepEqual(validateGraph(added.graph), []);
  assert.throws(() => importModule(target, { root: 'x', subgraphs: {} }));
  assert.throws(() => exportModule(nested, 'toString'));
});

test('G8.04 damaged graphs never crash the validator, and anything it passes compiles', () => {
  const base = JSON.stringify(g([n('q', 'subgraph', { graph: 'dbl', amount: 2 }), n('p', 'parameter', { name: 'k', max: 5 }), n('d', 'delay', { initial: 1 }), n('m', 'math'), n('c', 'curve', { points: [[0, 0], [1, 1]] }), n('s', 'setSize'), n('ev', 'event', { name: 'z' })],
    [e('q:result', 'm:a'), e('d:out', 'm:b'), e('m:out', 'd:value'), e('p:out', 'c:t'), e('m:out', 's:value')], { dbl: doubler }));
  const junk = [null, -1, 1e9, '', 'graph', '__proto__', [], {}, { toString: 1 }, true, 'vec3', 'dbl', 'out'], rand = rng(9), any = list => list[Math.floor(rand() * list.length)];
  let passed = 0;
  for (let k = 0; k < 4000; k++) {
    const graph = JSON.parse(base);
    let at = graph;
    for (;;) {
      const key = any(Object.keys(at));
      if (at[key] !== null && typeof at[key] === 'object' && Object.keys(at[key]).length && rand() < .85) { at = at[key]; continue; }
      if (rand() < .2) delete at[key]; else at[key] = any(junk);
      break;
    }
    if (validateGraph(graph).length) continue;
    passed++;
    const { plan, pool } = run(graph);
    plan.update(pool, 0, .1, 0); plan.inspect(pool, 0, .1, 0);
    assert.ok(Number.isFinite(pool.size[0]));
  }
  assert.ok(passed > 100 && passed < 3900);
});

test('G8.06 noise is smooth, bounded, seeded and moves with time', () => {
  const graph = mode => g([n('p', 'particle'), n('no', 'noise', { mode, scale: 2, speed: .5 }), n('v', 'setVelocity'), n('s', 'setSpin')],
    [e('p:position', 'no:position'), e('no:vector', 'v:value'), e('no:value', 's:value')]);
  for (const mode of ['value', 'curl']) {
    const { plan, pool } = run(graph(mode), {}, { seed: 3 });
    const at = (x, time = 0) => { pool.position.set([x, .3, -.7]); plan.update(pool, 0, .1, time); return [...pool.velocity.slice(0, 3)]; };
    const a = at(.4);
    near(pool.spin[0], a[0]);
    assert.deepEqual(at(.4), a);
    at(.4001).forEach((v, k) => near(v, a[k], .01));
    assert.notDeepEqual(at(.4, 1), a);
    assert.notDeepEqual(at(1.9), a);
    let top = 0;
    for (let k = 0; k < 500; k++) top = Math.max(top, ...at(k * .37 - 90).map(Math.abs));
    assert.ok(top > .3 && top <= (mode === 'value' ? 1 : 8), `${mode} ${top}`);
    // Speed slides the sample point: a later time reads the field further along.
    const later = at(.4, 4), t = 2;
    pool.position.set([.4 + t * .31 / 2, .3 + t * .43 / 2, -.7 + t * .37 / 2]); plan.update(pool, 0, .1, 0);
    later.forEach((v, k) => near(pool.velocity[k], v, 1e-4));
  }
  const sample = seed => { const { plan, pool } = run(graph('value'), {}, { seed }); pool.position.set([.4, .3, 2]); plan.update(pool, 0, .1, 0); return pool.spin[0]; };
  assert.notEqual(sample(1), sample(2));
  // It needs no particle, so it can also make the spawn rate flicker.
  assert.deepEqual(codes(g([n('no', 'noise', { speed: 4 }), n('sp', 'spawn')], [e('no:value', 'sp:rate')])), []);
  const { plan, pool } = run(graph('curl')); pool.position.set([1e6, -1e6, 1e6]); plan.update(pool, 0, .1, 1e5);
  assert.ok([...pool.velocity.slice(0, 3)].every(Number.isFinite));
});

const step = graph => { const { plan, pool } = run(graph); for (let k = 0; k < 3; k++) plan.update(pool, 0, .1, k); return pool; };
test('G8.07 collapse turns a selection into a subgraph that behaves the same', () => {
  // f feeds two inner nodes; m leaves twice; c takes a float into a vec3 port.
  const graph = g([{ ...n('f', 'float', { value: 3 }), x: 0 }, { ...n('m', 'math', { op: 'multiply', b: 2 }), x: 200, y: 40 }, { ...n('a', 'math', { op: 'add' }), x: 400 },
    n('s', 'setSize'), n('r', 'setRotation'), n('c', 'setPosition')],
  [e('f:out', 'm:a'), e('f:out', 'a:b'), e('m:out', 'a:a'), e('a:out', 's:value'), e('a:out', 'r:value'), e('m:out', 'c:value')]);
  const before = JSON.stringify(graph), out = collapseToSubgraph(graph, new Set(['m', 'a']), 'boost');
  assert.equal(JSON.stringify(graph), before);
  assert.deepEqual(validateGraph(out.graph), []);
  assert.equal(out.subgraph, 'boost');
  const call = out.graph.nodes.find(k => k.id === out.id), ports = nodePorts(out.graph, call);
  assert.deepEqual([call.type, call.params, call.x, call.y], ['subgraph', { graph: 'boost' }, 200, 0]);
  assert.deepEqual([Object.keys(ports.inputs).length, Object.keys(ports.outputs).length], [1, 2]);
  assert.deepEqual(out.graph.nodes.map(k => k.id).sort(), ['c', 'f', out.id, 'r', 's'].sort());
  const [x, y] = [step(graph), step(out.graph)];
  assert.deepEqual([x.size[0], x.rotation[0], ...x.position.slice(0, 3)], [9, 9, 6, 6, 6]);
  assert.deepEqual([y.size[0], y.rotation[0], ...y.position.slice(0, 3)], [9, 9, 6, 6, 6]);

  // The module is reusable: a second call with its own value, after a save and reopen.
  const again = normalizeGraph(serializeGraph(out.graph)), port = Object.keys(ports.inputs)[0];
  again.nodes.push(n('two', 'subgraph', { graph: 'boost', [port]: 10 }), n('al', 'setSpin'));
  again.edges.push(e(`two:${Object.keys(ports.outputs).find(k => again.edges.some(w => w.from[1] === k && w.to[0] === 's'))}`, 'al:value'));
  assert.deepEqual([step(again).size[0], step(again).spin[0]], [9, 30]);
  assert.equal(exportModule(again, 'boost').root, 'boost');
});

test('G8.07 collapse handles feedback, nesting, free names and bad selections', () => {
  // Leaving and re-entering the selection is no cycle once the call is expanded, and feedback may cross the border.
  const loop = g([n('d', 'delay', { initial: 10 }), n('m', 'math', { op: 'add', b: 1 }), n('k', 'function', { func: 'absolute' }), n('s', 'setSize')],
    [e('d:out', 'm:a'), e('m:out', 'k:x'), e('k:out', 'd:value'), e('k:out', 's:value')]);
  assert.equal(step(loop).size[0], 13);
  for (const ids of [['d'], ['m'], ['d', 'k'], ['m', 'k', 's'], ['d', 'm', 'k', 's']]) assert.equal(step(collapseToSubgraph(loop, ids).graph).size[0], 13, ids.join());
  // Typed values stay with their nodes; vec3, colour and bool ports keep their type.
  const typed = g([n('p', 'particle'), n('c', 'compare', { op: 'less', b: 1 }), n('sel', 'select', { type: 'color', a: [1, 0, 0], b: [0, 1, 0] }), n('col', 'setColor')],
    [e('p:age', 'c:a'), e('c:out', 'sel:condition'), e('sel:out', 'col:value')]);
  const t = collapseToSubgraph(typed, ['sel']), kinds = nodePorts(t.graph, t.graph.nodes.find(k => k.id === t.id));
  assert.deepEqual([Object.values(kinds.inputs).map(k => k.type), Object.values(kinds.outputs).map(k => k.type)], [['bool'], ['color']]);
  assert.deepEqual([...step(t.graph).color.slice(0, 3)], [1, 0, 0]);
  // Collapse a call again, and keep names free.
  const twice = collapseToSubgraph(t.graph, [t.id], t.subgraph);
  assert.notEqual(twice.subgraph, t.subgraph);
  assert.deepEqual([...step(twice.graph).color.slice(0, 3)], [1, 0, 0]);
  // A port called "graph" would clash with the call's own setting.
  const inner = { nodes: [n('i', 'input', { name: 'a' }), n('o', 'output', { name: 'graph' })], edges: [e('i:out', 'o:value')] };
  const odd = g([n('q', 'subgraph', { graph: 'x', a: 4 }), n('s', 'setSize')], [e('q:graph', 's:value')], { x: inner });
  assert.equal(step(collapseToSubgraph(odd, ['q']).graph).size[0], 4);
  assert.throws(() => collapseToSubgraph(loop, []), /Select/);
  assert.throws(() => collapseToSubgraph(loop, ['gone']), /Select/);
  assert.throws(() => collapseToSubgraph(loop, ['d'], 'no spaces!'));
  assert.throws(() => collapseToSubgraph(g([n('a', 'nope')]), ['a']), err => err.name === 'GraphError');
  const deep = Array.from({ length: 12 });
  assert.throws(() => deep.reduce((o, _, k) => collapseToSubgraph(o.graph, [o.id], 'l' + k), { graph: loop, id: 'm' }), err => err.diagnostics[0].code === 'too-deep');
});

test('G8.07 collapsing any random selection never changes the result', () => {
  const rand = rng(5), graph = g([n('p', 'particle'), n('no', 'float', { value: .7 }), n('v', 'vector', { value: [1, 2, 3] }), n('m', 'math', { op: 'add' }), n('f', 'function', { func: 'cosine' }),
    n('d', 'delay', { type: 'vec3' }), n('w', 'vectorMath', { op: 'add' }), n('sp', 'split'), n('pos', 'setPosition'), n('s', 'setSize'), n('c', 'compare', { b: .5 }), n('sel', 'select', { type: 'vec3' }), n('vel', 'setVelocity')],
  [e('p:age', 'm:a'), e('no:out', 'm:b'), e('m:out', 'f:x'), e('f:out', 'w:a'), e('d:out', 'w:b'), e('w:out', 'd:value'), e('w:out', 'pos:value'), e('w:out', 'sp:value'), e('sp:y', 's:value'),
    e('m:out', 'c:a'), e('c:out', 'sel:condition'), e('v:out', 'sel:a'), e('w:out', 'sel:b'), e('sel:out', 'vel:value')]);
  const seen = p => [p.size[0], ...p.position.slice(0, 3), ...p.velocity.slice(0, 3)], want = seen(step(graph));
  for (let k = 0; k < 300; k++) {
    let next = graph;
    for (let j = 0; j < 3; j++) {
      const ids = next.nodes.filter(() => rand() < .4).map(o => o.id);
      if (ids.length) next = collapseToSubgraph(next, ids).graph;
    }
    assert.deepEqual(seen(step(next)), want);
  }
});

test('G8.06 example graphs are valid, editable effects that really simulate', () => {
  assert.ok(GRAPH_EXAMPLES.length >= 2);
  const used = new Set();
  for (const asset of GRAPH_EXAMPLES) {
    const reopened = JSON.parse(JSON.stringify(asset));
    for (const em of reopened.emitters) {
      assert.deepEqual(validateGraph(em.graph), [], asset.id);
      for (const b of [em.graph, ...Object.values(em.graph.subgraphs)]) for (const o of b.nodes) used.add(o.type);
    }
    const play = input => { const sim = createSimulation(input, { compile: compileGraph }); for (let k = 0; k < 120; k++) sim.step(1 / 60); return sim; };
    const print = sim => sim.emitters.map(o => [o.pool.count, ...o.pool.position.slice(0, o.pool.count * 3)]);
    const a = play(asset), b = play(reopened);
    assert.ok(a.emitters.every(o => o.pool.count > 5), asset.id);
    assert.deepEqual(print(b), print(a));
    // Every exposed parameter changes what is simulated.
    assert.ok(asset.parameters.length, asset.id);
    for (const p of asset.parameters) {
      const spec = asset.emitters.flatMap(o => exposedParameters(o.graph)).find(o => o.name === p.id);
      assert.ok(spec, p.id);
      const edited = structuredClone(reopened);
      edited.parameters.find(o => o.id === p.id).value = spec.max;
      const all = sim => sim.emitters.map(o => ['position', 'size', 'color', 'velocity'].map(k => [...o.pool[k].slice(0, 60)]).concat([[o.pool.count]]));
      assert.notDeepEqual(all(play(edited)), all(a), `${asset.id} ${p.id}`);
    }
  }
  for (const type of ['spawn', 'setLifetime', 'setPosition', 'setVelocity', 'accelerate', 'setColor', 'setSize', 'setRotation', 'random', 'math', 'curve', 'gradient', 'noise', 'subgraph', 'parameter', 'compare'])
    assert.ok(used.has(type), `${type} is shown in an example`);
});
