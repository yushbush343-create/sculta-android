// Gap 8 (G8.05): effect editor state. Pure functions, no DOM. Edits return new objects and share untouched branches.
import { LIMITS, normalizeAsset, normalizeEmitter, sampleCurve, sampleGradient } from './vfx-contract.mjs';

export { normalizeAsset };
export const CARD_W = 184, ROW = 44;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const getIn = (o, path) => path.reduce((v, k) => v?.[k], o);
export function setIn(o, path, value) {
  if (!path.length) return value;
  const [k, ...rest] = path, out = Array.isArray(o) ? o.slice() : { ...o };
  out[k] = setIn(o?.[k], rest, value);
  return out;
}
export function freeId(prefix, used) {
  const taken = new Set(used);
  let n = 1;
  while (taken.has(prefix + n)) n++;
  return prefix + n;
}

// shortcut: whole-effect snapshots, switch to patches if effects with large vector fields use too much memory
export function createStore(initial, limit = 60) {
  let asset = normalizeAsset(initial), undo = [], redo = [];
  const step = (from, to) => {
    const entry = from.pop();
    if (!entry) return null;
    to.push({ asset, label: entry.label });
    asset = entry.asset;
    return entry.label;
  };
  return {
    get asset() { return asset; },
    get canUndo() { return undo.length > 0; },
    get canRedo() { return redo.length > 0; },
    commit(next, label) {
      const clean = normalizeAsset(next);
      if (same(clean, asset)) return false;
      undo.push({ asset, label });
      if (undo.length > limit) undo.shift();
      redo = [];
      asset = clean;
      return true;
    },
    undo: () => step(undo, redo),
    redo: () => step(redo, undo),
    // Takes back a commit the host refused.
    rollback() { asset = undo.pop().asset; },
    // The effect changed outside this editor: undoing across that would overwrite it.
    reset(next) { asset = normalizeAsset(next); undo = []; redo = []; }
  };
}

const room = (n, max, what) => { if (n >= max) throw new RangeError(`An effect can hold ${max} ${what}.`); };

export function addEmitter(asset) {
  room(asset.emitters.length, LIMITS.emitters, 'emitters');
  const id = freeId('emitter', asset.emitters.map(e => e.id));
  const emitter = normalizeEmitter({ id, name: 'Emitter ' + id.slice(7) });
  return { id, asset: { ...asset, emitters: [...asset.emitters, emitter] } };
}
export function duplicateEmitter(asset, id) {
  room(asset.emitters.length, LIMITS.emitters, 'emitters');
  const source = asset.emitters.find(e => e.id === id), next = freeId('emitter', asset.emitters.map(e => e.id));
  const copy = { ...source, id: next, name: `${source.name} copy`.slice(0, 80) };
  return { id: next, asset: { ...asset, emitters: [...asset.emitters, copy] } };
}
export function removeEmitter(asset, id) {
  return { ...asset, emitters: asset.emitters.filter(e => e.id !== id)
    .map(e => ({ ...e, links: e.links.filter(l => l.emitter !== id) })) };
}
// Adds a preset's emitters to the open effect. Its timeline is left out: the open effect keeps its own.
export function mergePreset(asset, preset) {
  const p = normalizeAsset(preset), out = { ...asset }, maps = {};
  for (const [key, prefix] of [['emitters', 'emitter'], ['materials', 'material'], ['volumes', 'volume'], ['colliders', 'collider']]) {
    const used = new Set(asset[key].map(i => i.id)), map = maps[key] = new Map();
    for (const item of p[key]) {
      const id = used.has(item.id) ? freeId(prefix, [...used, ...p[key].map(i => i.id)]) : item.id;
      used.add(id); map.set(item.id, id);
    }
    out[key] = [...asset[key], ...p[key].map(i => ({ ...i, id: map.get(i.id) }))];
  }
  // Graphs refer to parameters by id, so a shared id keeps the open effect's parameter.
  out.parameters = [...asset.parameters, ...p.parameters.filter(i => !asset.parameters.some(q => q.id === i.id))];
  out.emitters = out.emitters.map((e, i) => i < asset.emitters.length ? e : {
    ...e, links: e.links.map(l => ({ ...l, emitter: maps.emitters.get(l.emitter) })),
    render: { ...e.render, material: maps.materials.get(e.render.material) ?? e.render.material }
  });
  return { id: out.emitters[asset.emitters.length]?.id, asset: out };
}

export function setRange(range, i, v) {
  return i ? [Math.min(range[0], v), v] : [v, Math.max(range[1], v)];
}

// Curves are [[t, v], ...] and gradients [[t, r, g, b], ...]; both share these.
export function addPoint(points) {
  if (points.length >= LIMITS.curvePoints) throw new RangeError(`A curve can hold ${LIMITS.curvePoints} points.`);
  let at = 1;
  for (let i = 2; i < points.length; i++) if (points[i][0] - points[i - 1][0] > points[at][0] - points[at - 1][0]) at = i;
  const t = (points[at][0] + points[at - 1][0]) / 2;
  const value = points[0].length === 2 ? [sampleCurve(points, t)] : sampleGradient(points, t);
  return { index: at, points: [...points.slice(0, at), [t, ...value], ...points.slice(at)] };
}
export function movePoint(points, i, t, v, lo, hi) {
  const last = points.length - 1, gap = .001;
  let x = i === 0 ? 0 : 1;
  if (i > 0 && i < last) {
    const a = points[i - 1][0], b = points[i + 1][0];
    x = b - a > 2 * gap ? clamp(t, a + gap, b - gap) : points[i][0];
  }
  return setIn(points, [i], points[i].length === 2 ? [x, clamp(v, lo, hi)] : [x, ...points[i].slice(1)]);
}
export const removePoint = (points, i) => i > 0 && i < points.length - 1 ? points.filter((_, k) => k !== i) : points;

// Colours are linear and may exceed 1; a colour input is sRGB, so brightness above 1 is kept apart.
const encode = v => v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055;
const decode = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
export function toHex(rgb) {
  const intensity = Math.max(1, ...rgb);
  return { intensity, hex: '#' + rgb.map(v => Math.round(encode(v / intensity) * 255).toString(16).padStart(2, '0')).join('') };
}
export const fromHex = (hex, intensity = 1) => [1, 3, 5].map(i => decode(parseInt(hex.slice(i, i + 2), 16) / 255) * intensity);

// ---- graph ----
const typeOf = (types, name) => types && Object.hasOwn(types, name) ? types[name] ?? {} : null;
export function describeType(types, name) {
  const t = typeOf(types, name) ?? {};
  // Lists ([{name, type}]) and maps ({name: {type}}) are both accepted, as are 'default' and 'value' for a starting value.
  const spec = p => ({ ...p, default: p?.default ?? p?.value });
  const ports = side => (Array.isArray(side) ? side.map(p => typeof p === 'string' ? { name: p } : p)
    : Object.entries(side ?? {}).map(([name, p]) => ({ ...p, name }))).filter(p => p?.name).map(spec);
  return { type: name, known: typeOf(types, name) !== null, label: String(t.label ?? t.title ?? name), category: String(t.category ?? 'Other'),
    delayed: !!t.delayed, inputs: ports(t.inputs), outputs: ports(t.outputs),
    params: Object.fromEntries(Object.entries(t.params ?? {}).map(([k, p]) => [k, spec(p)])) };
}
export function searchTypes(types, query) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return Object.keys(types ?? {}).map(k => describeType(types, k))
    .filter(t => words.every(w => `${t.label} ${t.category} ${t.type}`.toLowerCase().includes(w)))
    .sort((a, b) => a.category.localeCompare(b.category) || a.label.localeCompare(b.label));
}
const ZERO = { bool: false, boolean: false, vec2: [0, 0], vec3: [0, 0, 0], color: [1, 1, 1], colour: [1, 1, 1], string: '', name: '',
  float: 0, number: 0, scalar: 0, int: 0, integer: 0 };
// undefined means the type states no starting value: the node is then created without that setting.
export function paramDefault(p) {
  if (p?.default !== undefined) return structuredClone(p.default);
  if (Array.isArray(p?.options)) return p.options[0];
  const zero = Object.hasOwn(ZERO, p?.type) ? ZERO[p.type] : undefined;
  return typeof zero === 'number' ? Math.max(zero, p.min ?? zero) : structuredClone(zero);
}
export function addNode(graph, type, x, y, types) {
  if (!typeOf(types, type)) throw new RangeError('Unknown node type.');
  const g = graph ?? { version: 1, nodes: [], edges: [], subgraphs: {} };
  room(g.nodes.length, LIMITS.nodes, 'nodes in one graph');
  const id = freeId('n', g.nodes.map(n => n.id));
  const params = Object.fromEntries(Object.entries(describeType(types, type).params).map(([k, p]) => [k, paramDefault(p)]).filter(([, v]) => v !== undefined));
  return { id, graph: { ...g, nodes: [...g.nodes, { id, type, params, x: Math.round(x), y: Math.round(y) }] } };
}
export const moveNodes = (g, ids, dx, dy) => ({ ...g,
  nodes: g.nodes.map(n => ids.has(n.id) ? { ...n, x: Math.round((n.x ?? 0) + dx), y: Math.round((n.y ?? 0) + dy) } : n) });
export function removeNodes(g, ids) {
  const nodes = g.nodes.filter(n => !ids.has(n.id));
  // Without nodes the emitter goes back to its plain settings.
  return nodes.length ? { ...g, nodes, edges: g.edges.filter(e => !ids.has(e.from[0]) && !ids.has(e.to[0])) } : null;
}
export function duplicateNodes(g, ids) {
  const map = new Map(), nodes = [...g.nodes];
  for (const n of g.nodes) if (ids.has(n.id)) {
    room(nodes.length, LIMITS.nodes, 'nodes in one graph');
    const id = freeId('n', nodes.map(m => m.id));
    map.set(n.id, id);
    nodes.push({ ...structuredClone(n), id, x: (n.x ?? 0) + 32, y: (n.y ?? 0) + 32 });
  }
  const inner = g.edges.filter(e => map.has(e.from[0]) && map.has(e.to[0]))
    .map(e => ({ from: [map.get(e.from[0]), e.from[1]], to: [map.get(e.to[0]), e.to[1]] }));
  if (g.edges.length + inner.length > LIMITS.edges) throw new RangeError(`A graph can hold ${LIMITS.edges} wires.`);
  return { ids: new Set(map.values()), graph: { ...g, nodes, edges: [...g.edges, ...inner] } };
}
export const disconnect = (g, to) => ({ ...g, edges: g.edges.filter(e => e.to[0] !== to[0] || e.to[1] !== to[1]) });

// A loop is fine when one of its nodes delays its output by a step.
function loops(g, start, target, types) {
  const delayed = id => describeType(types, g.nodes.find(n => n.id === id)?.type).delayed;
  const seen = new Set(), stack = [start];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id) || delayed(id)) continue;
    if (id === target) return true;
    seen.add(id);
    for (const e of g.edges) if (e.from[0] === id) stack.push(e.to[0]);
  }
  return false;
}
export function connect(g, from, to, types, validate) {
  if (from[0] === to[0]) throw new RangeError('A node cannot feed itself.');
  const port = ([id, name], side) => describeType(types, g.nodes.find(n => n.id === id)?.type)[side].find(p => p.name === name);
  const out = port(from, 'outputs'), into = port(to, 'inputs');
  if (!out || !into) throw new RangeError('That socket no longer exists.');
  if (loops(g, to[0], from[0], types)) throw new RangeError('That wire would make a loop.');
  const base = disconnect(g, to);
  if (base.edges.length >= LIMITS.edges) throw new RangeError(`A graph can hold ${LIMITS.edges} wires.`);
  const next = { ...base, edges: [...base.edges, { from: [...from], to: [...to] }] };
  if (out.type && into.type && out.type !== into.type && out.type !== 'any' && into.type !== 'any') {
    // The graph module decides which conversions exist: allow one that adds no new problem.
    const key = i => `${i.nodeId}|${i.code}`, before = new Set(issuesFor(base, validate).map(key));
    if (!validate || issuesFor(next, validate).some(i => !before.has(key(i)))) {
      throw new TypeError(`${out.type} does not fit ${into.type}.`);
    }
  }
  return next;
}
export function issuesFor(graph, validate) {
  if (!graph || !validate) return [];
  let found;
  try { found = validate(graph); } catch (error) { found = [{ nodeId: null, code: 'graph', message: error.message }]; }
  return (Array.isArray(found) ? found : []).map(i => ({ nodeId: i?.nodeId ?? null, code: String(i?.code ?? 'graph'),
    message: String(i?.message ?? i?.code ?? 'This node has a problem.') }));
}

// ---- board geometry: screen = world * zoom + (x, y) ----
export const cardHeight = t => ROW + Math.max(t.inputs.length, t.outputs.length) * ROW;
export function zoomAt(view, factor, px, py) {
  const zoom = clamp(view.zoom * factor, .2, 2.5), k = zoom / view.zoom;
  return { zoom, x: px - (px - view.x) * k, y: py - (py - view.y) * k };
}
export function pinch(view, [a, b], [c, d]) {
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], m = mid(a, b), n = mid(c, d);
  const span = Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
  const v = zoomAt(view, Math.hypot(c[0] - d[0], c[1] - d[1]) / span, m[0], m[1]);
  return { zoom: v.zoom, x: v.x + n[0] - m[0], y: v.y + n[1] - m[1] };
}
const boxOf = (n, types) => {
  const x = n.x ?? 0, y = n.y ?? 0;
  return [x, y, x + CARD_W, y + cardHeight(describeType(types, n.type))];
};
export function fitView(nodes, types, width, height) {
  if (!nodes.length) return { x: 0, y: 0, zoom: 1 };
  const boxes = nodes.map(n => boxOf(n, types)), pad = 24;
  const [x0, y0] = [0, 1].map(k => Math.min(...boxes.map(b => b[k]))), [x1, y1] = [2, 3].map(k => Math.max(...boxes.map(b => b[k])));
  const zoom = clamp(Math.min((width - 2 * pad) / (x1 - x0), (height - 2 * pad) / (y1 - y0)), .2, 1);
  return { zoom, x: (width - (x0 + x1) * zoom) / 2, y: (height - (y0 + y1) * zoom) / 2 };
}
export function nodesInBox(nodes, types, a, b) {
  const lo = [Math.min(a[0], b[0]), Math.min(a[1], b[1])], hi = [Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  return nodes.filter(n => { const [x0, y0, x1, y1] = boxOf(n, types); return x0 <= hi[0] && x1 >= lo[0] && y0 <= hi[1] && y1 >= lo[1]; }).map(n => n.id);
}
