import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset, normalizeEmitter, LIMITS } from '../app/src/main/assets/js/vfx-contract.mjs';
import * as S from '../app/src/main/assets/js/vfx-editor-state.mjs';
import * as L from '../app/src/main/assets/js/vfx-editor-layout.mjs';
import { NODE_TYPES, nodePorts, validateGraph, compileGraph } from '../app/src/main/assets/js/vfx-graph.mjs';
import { normalizeVolume, VOLUME_KINDS } from '../app/src/main/assets/js/vfx-volume.mjs';
import { normalizeMaterial, TEXTURE_TYPES } from '../app/src/main/assets/js/vfx-materials.mjs';
import { normalizeTimeline } from '../app/src/main/assets/js/vfx-timeline.mjs';
import { VFX_PRESETS, getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';
import { importSpriteSheet, sheetRecord, restoreSheet } from '../app/src/main/assets/js/vfx-assets.mjs';
const { emitterLayout, effectLayout, nodeLayout, layoutKey } = L;

const TYPES = {
  num: { label: 'Number', category: 'Input', outputs: [{ name: 'out', type: 'float' }], params: { value: { type: 'float', default: 2, min: 0, max: 5 } } },
  add: { label: 'Add', category: 'Math', inputs: [{ name: 'a', type: 'float' }, { name: 'b', type: 'float' }], outputs: [{ name: 'out', type: 'float' }] },
  tint: { label: 'Tint', category: 'Output', inputs: [{ name: 'color', type: 'vec3' }], params: { mode: { options: ['mix', 'set'] }, rgb: { type: 'color', default: [1, 0, 0] }, on: { type: 'bool', default: true } } },
  bare: {}
};
const asset = (over = {}) => normalizeAsset({ id: 'fx', emitters: [{ id: 'a' }, { id: 'b', links: [{ on: 'death', emitter: 'a' }] }], ...over });

test('store commits normalized effects, undoes, redoes and rejects bad values without changing state', () => {
  const s = S.createStore(asset());
  assert.equal(s.commit(S.setIn(s.asset, ['emitters', 0, 'spawn', 'rate'], 55), 'Rate'), true);
  assert.equal(s.commit(structuredClone(s.asset), 'Nothing'), false);
  assert.throws(() => s.commit(S.setIn(s.asset, ['emitters', 0, 'spawn', 'rate'], -1), 'Bad'), RangeError);
  assert.equal(s.asset.emitters[0].spawn.rate, 55);
  assert.equal(s.undo(), 'Rate');
  assert.equal(s.asset.emitters[0].spawn.rate, 20);
  assert.equal(s.redo(), 'Rate');
  assert.equal(s.asset.emitters[0].spawn.rate, 55);
  s.undo();
  s.commit(S.setIn(s.asset, ['name'], 'New'), 'Name');
  assert.equal(s.redo(), null);
  for (let i = 0; i < 100; i++) s.commit(S.setIn(s.asset, ['name'], 'n' + i), 'Name');
  let n = 0; while (s.undo()) n++;
  assert.equal(n, 60);
});

test('setIn shares untouched branches and leaves the source alone', () => {
  const a = asset(), b = S.setIn(a, ['emitters', 0, 'init', 'color', 1], .5);
  assert.equal(a.emitters[0].init.color[1], 1);
  assert.equal(b.emitters[0].init.color[1], .5);
  assert.equal(b.emitters[1], a.emitters[1]);
});

test('emitters can be added, copied and removed with links kept valid', () => {
  const a = asset();
  const added = S.addEmitter(a); normalizeAsset(added.asset);
  assert.equal(added.asset.emitters.length, 3);
  const copy = S.duplicateEmitter(a, 'b'); normalizeAsset(copy.asset);
  assert.notEqual(copy.id, 'b');
  const gone = normalizeAsset(S.removeEmitter(a, 'a'));
  assert.deepEqual(gone.emitters.map(e => [e.id, e.links.length]), [['b', 0]]);
  let full = a; while (full.emitters.length < LIMITS.emitters) full = S.addEmitter(full).asset;
  assert.throws(() => S.addEmitter(full), /32/);
});

test('adding a preset renames clashes and rewires links and materials', () => {
  const p = asset({ materials: [{ id: 'm', kind: 'x' }], parameters: [{ id: 'p' }] });
  p.emitters[1].render.material = 'm';
  const base = asset({ materials: [{ id: 'm', kind: 'y' }], parameters: [{ id: 'p' }] });
  const out = normalizeAsset(S.mergePreset(base, p).asset);
  assert.equal(out.emitters.length, 4);
  assert.equal(new Set(out.emitters.map(e => e.id)).size, 4);
  assert.equal(out.emitters[3].links[0].emitter, out.emitters[2].id);
  assert.equal(out.emitters[3].render.material, out.materials[1].id);
  assert.equal(out.parameters.length, 1);
  assert.equal(base.emitters.length, 2);
});

test('ranges stay ordered when either end is edited', () => {
  assert.deepEqual(S.setRange([1, 2], 0, 5), [5, 5]);
  assert.deepEqual(S.setRange([1, 2], 1, .5), [.5, .5]);
});

test('curve and gradient points keep the contract rules', () => {
  let c = [[0, 1], [1, 0]];
  c = S.addPoint(c).points; assert.deepEqual(c[1], [.5, .5]);
  c = S.movePoint(c, 1, 3, 9, 0, 1); assert.ok(c[1][0] < 1 && c[1][1] === 1);
  c = S.movePoint(c, 0, .7, .2, 0, 1); assert.deepEqual(c[0], [0, .2]);
  normalizeEmitter({ id: 'x', over: { alpha: c } });
  assert.equal(S.removePoint(c, 0), c);
  assert.equal(S.removePoint(c, 1).length, 2);
  while (c.length < LIMITS.curvePoints) c = S.addPoint(c).points;
  normalizeEmitter({ id: 'x', over: { alpha: c } });
  assert.throws(() => S.addPoint(c), /16/);
  const g = S.addPoint([[0, 1, 0, 0], [1, 0, 0, 1]]).points;
  assert.deepEqual(g[1], [.5, .5, 0, .5]);
});

test('linear colour round-trips through a colour input, including bright values', () => {
  assert.deepEqual(S.toHex([1, 1, 1]), { hex: '#ffffff', intensity: 1 });
  const { hex, intensity } = S.toHex([4, 2, 0]);
  assert.equal(intensity, 4);
  S.fromHex(hex, intensity).forEach((v, i) => assert.ok(Math.abs(v - [4, 2, 0][i]) < .04));
});

test('graph nodes can be created, moved, wired, copied and deleted', () => {
  let g = null, r;
  r = S.addNode(g, 'num', 10, 20, TYPES); g = r.graph; const n = r.id;
  assert.equal(g.nodes[0].params.value, 2);
  r = S.addNode(g, 'add', 200, 20, TYPES); g = r.graph; const a = r.id;
  r = S.addNode(g, 'add', 400, 20, TYPES); g = r.graph; const b = r.id;
  assert.throws(() => S.addNode(g, 'nope', 0, 0, TYPES));
  assert.throws(() => S.addNode(g, 'toString', 0, 0, TYPES));
  g = S.connect(g, [n, 'out'], [a, 'a'], TYPES);
  g = S.connect(g, [a, 'out'], [b, 'a'], TYPES);
  g = S.connect(g, [n, 'out'], [b, 'a'], TYPES);
  assert.equal(g.edges.length, 2, 'an input holds one wire');
  g = S.connect(g, [a, 'out'], [b, 'b'], TYPES);
  assert.throws(() => S.connect(g, [b, 'out'], [a, 'b'], TYPES), /loop/);
  assert.throws(() => S.connect(g, [a, 'out'], [a, 'b'], TYPES), /itself/);
  assert.deepEqual(S.moveNodes(g, new Set([n]), 5, -5).nodes[0].x, 15);
  const copied = S.duplicateNodes(g, new Set([a, b]));
  assert.equal(copied.graph.nodes.length, 5);
  assert.equal(copied.graph.edges.length, 4, 'inner wires only');
  g = S.removeNodes(g, new Set([a]));
  assert.deepEqual(g.edges, [{ from: [n, 'out'], to: [b, 'a'] }]);
  assert.deepEqual(S.disconnect(g, [b, 'a']).edges, []);
  assert.equal(S.removeNodes(g, new Set([n, b])), null, 'an empty graph is no graph');
});

test('a type mismatch is refused unless the injected validator accepts it', () => {
  let g = S.addNode(null, 'num', 0, 0, TYPES).graph;
  g = S.addNode(g, 'tint', 0, 0, TYPES).graph;
  const [n, t] = g.nodes.map(x => x.id);
  assert.throws(() => S.connect(g, [n, 'out'], [t, 'color'], TYPES), /float.*vec3/);
  assert.equal(S.connect(g, [n, 'out'], [t, 'color'], TYPES, () => []).edges.length, 1);
  assert.throws(() => S.connect(g, [n, 'out'], [t, 'color'], TYPES, x => x.edges.length ? [{ nodeId: t, code: 'type', message: 'no' }] : [{ nodeId: t, code: 'missing' }]), /float/);
});

test('issues are read from a validator that returns odd data or throws', () => {
  const g = S.addNode(null, 'bare', 0, 0, TYPES).graph;
  assert.deepEqual(S.issuesFor(g, null), []);
  assert.deepEqual(S.issuesFor(null, () => { throw Error('x'); }), []);
  assert.equal(S.issuesFor(g, () => { throw Error('boom'); })[0].message, 'boom');
  assert.equal(S.issuesFor(g, () => [{ nodeId: 'n1', code: 'cycle' }])[0].message, 'cycle');
  assert.deepEqual(S.issuesFor(g, () => undefined), []);
});

test('search covers label, category and type name', () => {
  assert.deepEqual(S.searchTypes(TYPES, 'math').map(t => t.type), ['add']);
  assert.deepEqual(S.searchTypes(TYPES, 'bar').map(t => t.label), ['bare']);
  assert.equal(S.searchTypes(TYPES, '').length, 4);
  assert.deepEqual(S.searchTypes(undefined, ''), []);
});

test('pan and pinch keep the point under the fingers fixed', () => {
  const v = { x: 30, y: -10, zoom: 1 };
  const z = S.zoomAt(v, 2, 100, 50);
  assert.equal((100 - v.x) / v.zoom, (100 - z.x) / z.zoom);
  assert.equal(S.zoomAt(v, 99, 0, 0).zoom, 2.5);
  const p = S.pinch(v, [[0, 0], [100, 0]], [[10, 10], [210, 10]]);
  assert.equal(p.zoom, 2);
  assert.equal((50 - v.x) / v.zoom, (110 - p.x) / p.zoom);
  const f = S.fitView([{ type: 'num', x: 0, y: 0 }, { type: 'num', x: 1000, y: 500 }], n => S.describeType(TYPES, n.type), 390, 400);
  assert.ok(f.zoom < .4 && f.zoom >= .2);
  assert.deepEqual(S.nodesInBox([{ id: 'q', type: 'num', x: 0, y: 0 }, { id: 'r', type: 'num', x: 900, y: 0 }], n => S.describeType(TYPES, n.type), [50, 50], [-5, -5]), ['q']);
});

test('inspector covers every authorable emitter field in the contract', () => {
  const a = asset({ emitters: [{ id: 'a', render: { mode: 'trail' }, forces: [{ type: 'gravity' }], spawn: { bursts: [{ time: 0, count: 1 }] }, collision: { enabled: true }, interaction: { enabled: true } }, { id: 'b' }] });
  const seen = new Set();
  const collect = x => emitterLayout(x, 'a').forEach(s => s.fields.forEach(f => f.path && seen.add(f.path.slice(2).filter(k => typeof k !== 'number').join('.'))));
  for (const type of ['point', 'sphere', 'box', 'cone', 'mesh']) for (const mode of ['billboard', 'mesh', 'trail']) {
    collect(S.setIn(S.setIn(a, ['emitters', 0, 'shape', 'type'], type), ['emitters', 0, 'render', 'mode'], mode));
  }
  for (const type of ['drag', 'vortex', 'noise', 'attract']) collect(S.setIn(a, ['emitters', 0, 'forces', 0, 'type'], type));
  collect(S.setIn(a, ['emitters', 0, 'links'], [{ on: 'birth', emitter: 'b', count: 1 }]));
  const want = [], walk = (v, p) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const k in v) walk(v[k], [...p, k]);
    else want.push(p.join('.'));
  };
  walk(normalizeEmitter({ id: 'a' }), []);
  const skip = ['id', 'graph', 'shape.points'];
  assert.deepEqual(want.filter(k => !skip.includes(k) && !seen.has(k)), []);
  for (const k of ['forces.type', 'forces.vector', 'forces.position', 'forces.strength', 'forces.radius', 'forces.scale', 'spawn.bursts.time', 'spawn.bursts.count', 'links.on', 'links.emitter', 'links.count']) assert.ok(seen.has(k), k);
});

test('every default an add button writes is accepted by the contract', () => {
  const a = asset();
  for (const s of emitterLayout(a, 'a')) for (const f of s.fields) if (f.kind === 'add') normalizeAsset(S.setIn(a, f.path, [...S.getIn(a, f.path), f.make]));
  assert.ok(effectLayout(a)[0].fields.length > 3);
});

test('layout key changes with structure, not with values', () => {
  const a = asset(), key = x => layoutKey(emitterLayout(x, 'a'));
  assert.equal(key(a), key(S.setIn(a, ['emitters', 0, 'spawn', 'rate'], 3)));
  assert.notEqual(key(a), key(S.setIn(a, ['emitters', 0, 'shape', 'type'], 'box')));
});

test('node parameters pick a control from sparse type data', () => {
  let g = S.addNode(null, 'tint', 0, 0, TYPES).graph;
  let a = S.setIn(asset(), ['emitters', 0, 'graph'], g);
  const kinds = Object.fromEntries(nodeLayout(a, 'a', g.nodes[0].id, TYPES)[0].fields.map(f => [f.label, f.kind]));
  assert.deepEqual(kinds, { Mode: 'select', Rgb: 'color', On: 'check' });
  g = S.addNode(null, 'bare', 0, 0, TYPES).graph;
  a = S.setIn(a, ['emitters', 0, 'graph'], g);
  assert.deepEqual(nodeLayout(a, 'a', g.nodes[0].id, TYPES)[0].fields, []);
});

test('the graph module spelling works: titles, port maps, value defaults, typed any, delayed loops', () => {
  const REAL = {
    set: { title: 'Set', category: 'Output', inputs: { value: { type: 'float', value: 1, min: -1e6, max: 1e6 }, when: { type: 'bool', value: true } }, outputs: { out: { type: 'float' } },
      params: { type: { type: 'enum', value: 'float', options: ['float', 'vec3'] }, value2: { type: 'any' }, seed: { type: 'float', value: 0, min: 0, max: 65535 } } },
    delay: { title: 'Delay', delayed: true, inputs: { value: { type: 'float', value: 0 } }, outputs: { out: { type: 'float' } } } };
  let g = S.addNode(null, 'set', 0, 0, REAL).graph;
  assert.deepEqual(g.nodes[0].params, { type: 'float', seed: 0 });
  const layout = graph => nodeLayout(S.setIn(asset(), ['emitters', 0, 'graph'], graph), 'a', 'n1', REAL).map(s => s.fields.map(f => f.kind));
  assert.deepEqual(layout(g), [['select', 'number', 'number'], ['number', 'check']]);
  g = S.setIn(S.setIn(g, ['nodes', 0, 'params', 'value2'], 3), ['nodes', 0, 'params', 'type'], 'vec3');
  assert.deepEqual(layout(g)[0], ['select', 'vector', 'number']);
  g = S.addNode(g, 'delay', 0, 0, REAL).graph;
  g = S.connect(g, ['n1', 'out'], ['n2', 'value'], REAL);
  g = S.connect(g, ['n2', 'out'], ['n1', 'value'], REAL);
  assert.equal(g.edges.length, 2);
  assert.deepEqual(layout(g)[1], ['check'], 'a wired input has no box');
});

test('every material, volume and collider setting has a control, and every default is accepted', () => {
  const paths = (make, layout, normalize, skip) => {
    const seen = new Set(), want = [], walk = (v, p) => { if (v && typeof v === 'object' && !Array.isArray(v)) for (const k in v) walk(v[k], [...p, k]); else want.push(p.join('.')); };
    for (const item of make) {
      layout(item).forEach(s => s.fields.forEach(f => f.path && seen.add(f.path.slice(2).filter(k => typeof k !== 'number').join('.'))));
      walk(normalize(item), []);
    }
    assert.deepEqual([...new Set(want)].filter(k => !skip.includes(k) && !seen.has(k)), []);
  };
  const one = (key, layout) => item => { const sections = layout(asset({ [key]: [item] }), item.id); assert.notEqual(sections[0].key, 'broken'); return sections; };
  paths(VOLUME_KINDS.map(kind => ({ id: 'v', kind })), one('volumes', L.volumeLayout), normalizeVolume, ['id', 'enabled', 'resolution', 'iterations', 'raySteps', 'shadowSteps', 'links']);
  const book = { cols: 4, rows: 4 };
  paths([...TEXTURE_TYPES.filter(t => t !== 'sheet').map(type => ({ id: 'm', texture: { type }, ramp: [[0, 0, 0, 0], [1, 1, 1, 1]] })), ...['life', 'loop'].map(mode => ({ id: 'm', texture: { type: 'smoke' }, flipbook: { ...book, mode } }))],
    one('materials', L.materialLayout), normalizeMaterial, ['id', 'texture.type', 'flipbook']);
  assert.equal(L.colliderLayout(asset({ colliders: [{ id: 'c', type: 'box' }] }), 'c')[0].fields.filter(f => f.path?.[0] === 'colliders').length, 5);
  assert.equal(L.colliderLayout(asset({ colliders: [{ id: 'c', type: 'cone' }] }), 'c')[0].key, 'broken');
});

test('the store refuses a section its own module would refuse, but not because of an older problem', () => {
  const s = S.createStore(asset({ colliders: [{ id: 'old', type: 'cone' }], volumes: [{ id: 'v', kind: 'explosion' }] }));
  assert.equal(s.commit(S.setIn(s.asset, ['name'], 'Fine'), 'Name'), true);
  assert.throws(() => s.commit(S.setIn(s.asset, ['volumes', 0, 'size'], [0, 1, 1]), 'Bad'), /v: Invalid volume size/);
  s.commit(S.putIn(s.asset, ['volumes', 0, 'bursts', 0], .5), 'Blast');
  assert.deepEqual(s.asset.volumes[0].bursts, [.5], 'a list left out by a preset is filled in before one entry changes');
  assert.equal(s.asset.volumes[0].size, undefined);
});

test('changing a kind drops settings the new one refuses', () => {
  const a = asset({ colliders: [{ id: 'c', type: 'sphere', radius: 2, position: [1, 2, 3], enabled: false }], volumes: [{ id: 'v', kind: 'fire', fuel: 9, position: [0, 5, 0] }] });
  assert.deepEqual(S.setColliderType(a.colliders[0], 'plane'), { id: 'c', type: 'plane', enabled: false, position: [1, 2, 3] });
  assert.deepEqual(S.setVolumeKind(a.volumes[0], 'fog'), { id: 'v', kind: 'fog', position: [0, 5, 0] });
});

test('tracks: add, aim, key and move, and they follow deleted forces, emitters and materials', () => {
  let a = asset({ duration: 2, emitters: [{ id: 'a', forces: [{ type: 'gravity' }, { type: 'drag' }] }, { id: 'b' }], volumes: [{ id: 'v', links: [{ emitter: 'b' }] }],
    materials: [{ id: 'm' }] });
  const settings = L.animatableSettings(a, 'a');
  assert.ok(settings.some(x => x.path === 'forces.1.strength' && x.label === 'Force 2: Strength'));
  a = S.addTrack(a, a.emitters[0], settings).asset; a = S.addTrack(a, a.emitters[0], settings).asset;
  assert.notEqual(a.timeline.tracks[0].path, a.timeline.tracks[1].path);
  a = S.aimTrack(a, 1, 'a', 'forces.1.strength');
  let track = S.addKey(a.timeline.tracks[1], 2);
  assert.deepEqual([track.index, track.track.keys.map(k => k.time)], [1, [0, 1, 2]]);
  const moved = S.moveKey(track.track.keys, 1, 9, 2);
  assert.ok(moved[1].time < 2 && moved[1].time > 1.9);
  a = S.setIn(a, ['timeline', 'tracks', 1], { ...track.track, keys: moved });
  for (const t of a.timeline.tracks) assert.equal(L.trackLayout(a, t.id)[0].key, 'track');
  const less = S.removeForce(a, 'a', 0);
  assert.equal(less.timeline.tracks[1].path, 'forces.0.strength'); normalizeTimeline(less.timeline, normalizeAsset(less));
  assert.equal(S.removeForce(a, 'a', 1).timeline.tracks.length, 1);
  assert.deepEqual(S.removeEmitter(a, 'a').timeline.tracks, []);
  assert.deepEqual(S.removeEmitter(a, 'b').volumes[0].links, []);
  a = S.setIn(a, ['emitters', 0, 'render', 'material'], 'm');
  assert.equal(S.removeItem(a, ['materials'], 'm').emitters[0].render.material, null);
});

const P = (name, params) => ({ id: 'p', type: 'parameter', params: { name, type: 'float', value: 2, min: 0, max: 5, ...params }, x: 0, y: 0 });
const G = (nodes, subgraphs = {}, edges = []) => ({ version: 1, nodes, edges, subgraphs });
test('parameters come from nodes in every graph and stay in step with them', () => {
  let a = asset({ emitters: [{ id: 'a', graph: G([], { s: G([P('heat')]) }) }, { id: 'b', graph: G([P('heat')]) }] });
  assert.deepEqual(S.parameterList(a).map(p => [p.id, p.value, [...p.emitters]]), [['heat', 2, ['a', 'b']]]);
  a = S.setParameter(a, 'heat', { value: 4 });
  assert.equal(a.parameters[0].value, 4); assert.equal(a.emitters[1].graph.nodes[0].params.value, 2, 'the node keeps its own value');
  a = S.setParameter(a, 'heat', { id: 'warmth' });
  assert.equal(a.emitters[0].graph.subgraphs.s.nodes[0].params.name, 'warmth');
  a = S.setParameter(a, 'warmth', { type: 'color' });
  assert.deepEqual([a.parameters[0].value, a.emitters[1].graph.nodes[0].params.type], [[1, 1, 1], 'color']);
  assert.throws(() => S.setParameter(a, 'warmth', { id: 'two words' }), /name/);
  assert.equal('emitters' in a.parameters[0], false);
  // A value the node no longer accepts would stop the effect.
  const bad = S.tidy(S.setIn(a, ['parameters', 0, 'value'], 3));
  assert.deepEqual(bad.parameters[0].value, [1, 1, 1]);
  compileGraph(bad.emitters[1].graph, { warmth: bad.parameters[0].value });
});

test('subgraphs: sockets, editing inside, renaming and removal', () => {
  const io = [{ id: 'i', type: 'input', params: { name: 'size', type: 'float' }, x: 0, y: 0 }, { id: 'o', type: 'output', params: { name: 'result', type: 'vec3' }, x: 300, y: 0 }];
  const g = G([{ id: 'c', type: 'subgraph', params: { graph: 'puff' }, x: 0, y: 0 }, { id: 'n', type: 'float', params: {}, x: 0, y: 0 }, { id: 'v', type: 'setVelocity', params: {}, x: 0, y: 0 }], { puff: G(io) });
  const t = S.describeNode(NODE_TYPES, g, g.nodes[0], nodePorts);
  assert.deepEqual([t.label, t.inputs.map(p => [p.name, p.type]), t.outputs.map(p => [p.name, p.type])], ['puff', [['size', 'float']], [['result', 'vec3']]]);
  let next = S.connect(g, ['n', 'out'], ['c', 'size'], NODE_TYPES, validateGraph, nodePorts);
  next = S.connect(next, ['c', 'result'], ['v', 'value'], NODE_TYPES, validateGraph, nodePorts);
  assert.throws(() => S.connect(next, ['c', 'result'], ['c', 'size'], NODE_TYPES, validateGraph, nodePorts));
  const inside = S.addNode(S.viewOf(next, 'puff'), 'noise' in NODE_TYPES ? 'noise' : 'time', 0, 0, NODE_TYPES).graph;
  next = S.putView(next, 'puff', inside);
  assert.equal(next.subgraphs.puff.nodes.length, 3); assert.equal(next.nodes.length, 3);
  next = S.renameSubgraph(next, 'puff', 'cloud');
  assert.equal(next.nodes[0].params.graph, 'cloud'); assert.deepEqual(validateGraph(next), []);
  assert.throws(() => S.removeSubgraph(next, 'cloud'), /use/);
  assert.deepEqual(S.removeSubgraph(S.removeNodes(next, new Set(['c'])), 'cloud').subgraphs, {});
  const a = asset({ emitters: [{ id: 'a', graph: next }] });
  const f = nodeLayout(a, 'a', 'i', NODE_TYPES, { view: S.viewOf(next, 'cloud'), at: ['subgraphs', 'cloud'], nodePorts })[0].fields[0];
  assert.equal(S.getIn(a, f.path), 'size');
});

test('every bundled preset is laid out and survives an edit of each section', () => {
  for (const { id } of VFX_PRESETS) {
    const s = S.createStore(getPreset(id)), a = s.asset;
    assert.deepEqual(S.sectionProblems(a), [], id);
    for (const [key, layout] of [['materials', L.materialLayout], ['volumes', L.volumeLayout], ['colliders', L.colliderLayout]]) for (const item of a[key]) {
      for (const section of layout(a, item.id)) for (const f of section.fields) if (f.path && f.fallback != null && !['item', 'add'].includes(f.kind)) {
        assert.deepEqual(S.sectionProblems(S.tidy(f.apply ? f.apply(a, S.getIn(a, f.path) ?? f.fallback) : S.putIn(a, f.path, S.getIn(a, f.path) ?? f.fallback))), [], `${id} ${f.label}`);
      }
    }
  }
});

test('a saved sheet record gives the same sheet back, and a damaged one is reported', async () => {
  const chunk = (type, body) => { const n = Buffer.alloc(4); n.writeUInt32BE(body.length); return Buffer.concat([n, Buffer.from(type), body, Buffer.alloc(4)]); };
  const bytes = new Uint8Array(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', Buffer.from('00000004000000020806000000', 'hex')), chunk('IDAT', Buffer.alloc(70000, 7)), chunk('IEND', Buffer.alloc(0))]));
  const tools = { decode: async (_, { width, height }) => ({ width, height, rgba: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => i * 7) }) };
  const { sheet } = await importSpriteSheet(bytes, { id: 's', name: 'S', cols: 2, rows: 1, order: 'column', blend: 'premultiplied', alpha: 'premultiplied', fps: 12, licence: 'mine' }, tools);
  const record = JSON.parse(JSON.stringify(sheetRecord(bytes, sheet)));
  assert.deepEqual((await restoreSheet(record, tools)).sheet, sheet);
  for (const bad of [null, {}, { ...record, data: 'https://example.com/a.png' }, { ...record, data: record.data.slice(0, 60) }, { data: record.data }]) assert.equal((await restoreSheet(bad, tools)).ok, false);
});
