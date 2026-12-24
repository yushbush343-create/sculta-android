// Effect graph compiler (Gap 8, G8.04/06/07). Graphs are untrusted data: they are bounded, checked, then turned
// into a list of calls to the fixed functions in vfx-graph-nodes.mjs. No code is ever generated from a graph.
import { LIMITS, ident } from './vfx-contract.mjs';
import { NODE_TYPES, RUNTIME, resolveSpec, checkValue, isWide } from './vfx-graph-nodes.mjs';

export { NODE_TYPES };
export const GRAPH_LIMITS = Object.freeze({ subgraphs: 32, depth: 8, expanded: 1024, text: 2 ** 20, diagnostics: 100, events: 4096, cache: 32 });
const has = (o, k) => Object.hasOwn(o, k);
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const setup = (node, key) => (has(node.params, key) ? node.params[key] : NODE_TYPES[node.type].params[key].value);

export class GraphError extends Error {
  constructor(diagnostics) {
    super(`Graph has ${diagnostics.length} problem(s): ${diagnostics[0].message}`);
    this.name = 'GraphError';
    this.diagnostics = diagnostics;
  }
}

// Ports of one node, with 'any' and subgraph ports worked out. {inputs:{name:spec}, outputs:{name:spec}}
export function nodePorts(graph, node) {
  if (node.type === 'subgraph') {
    const id = node.params?.graph, body = isObject(graph.subgraphs) && has(graph.subgraphs, id) ? graph.subgraphs[id] : { nodes: [] };
    const side = type => Object.fromEntries(body.nodes.filter(n => n?.type === type).map(n => {
      const params = n.params ?? {}, spec = resolveSpec({ type: 'any' }, params);
      return [params.name ?? type, { ...spec, value: params.value ?? spec.value }];
    }));
    return { inputs: side('input'), outputs: side('output') };
  }
  const type = NODE_TYPES[node.type];
  const side = ports => Object.fromEntries(Object.entries(ports).map(([k, spec]) => [k, resolveSpec(spec, node.params)]));
  return { inputs: side(type.inputs), outputs: side(type.outputs) };
}

const converts = (from, to) => from === to || (isWide(from) && isWide(to)) || (from === 'float' && isWide(to)) || (from === 'bool' && to === 'float');

// Returns a clean plain-JSON copy plus every problem found. `key` identifies the graph without its layout.
function inspect(input) {
  const errors = [], seen = new Set();
  const report = (graph, nodeId, code, message) => {
    const key = `${graph}/${nodeId}/${code}/${message}`;
    if (errors.length < GRAPH_LIMITS.diagnostics && !seen.has(key)) { seen.add(key); errors.push({ nodeId, code, message, graph }); }
  };
  const stop = (code, message) => { report('', null, code, message); return { errors }; };
  const oversized = b => b?.nodes?.length > LIMITS.nodes || b?.edges?.length > LIMITS.edges;
  const tooBig = `A graph takes at most ${LIMITS.nodes} nodes, ${LIMITS.edges} links and ${GRAPH_LIMITS.subgraphs} subgraphs.`;
  let raw;
  try {
    if (oversized(input)) return stop('too-large', tooBig);
    const text = typeof input === 'string' ? input : JSON.stringify(input);
    if (text?.length > GRAPH_LIMITS.text) return stop('too-large', 'The graph file is too large.');
    raw = JSON.parse(text);
  } catch { return stop('invalid-graph', 'The graph is not readable data.'); }
  if (!isObject(raw)) return stop('invalid-graph', 'The graph is not readable data.');
  if (raw.version !== 1) return stop('invalid-version', 'This graph version is not supported.');
  raw.subgraphs ??= {};
  if (!isObject(raw.subgraphs)) return stop('invalid-graph', 'Subgraphs must be a named list.');
  const bodies = [['', raw], ...Object.entries(raw.subgraphs)];
  if (bodies.length > GRAPH_LIMITS.subgraphs + 1 || bodies.some(([, b]) => oversized(b))) return stop('too-large', tooBig);
  for (const [id, b] of bodies) {
    if (!isObject(b) || !Array.isArray(b.nodes) || !Array.isArray(b.edges)) return stop('invalid-graph', `Graph ${id || 'root'} needs nodes and edges.`);
    if (id) try { ident(id, 'subgraph'); } catch (err) { return stop('invalid-graph', err.message); }
  }

  // Nodes first, so that edges can look at ports of any subgraph.
  const kinds = new Map();
  for (const [gid, body] of bodies) {
    const ids = new Set(), names = new Set();
    body.nodes = body.nodes.filter((node, at) => {
      const id = typeof node?.id === 'string' ? node.id.slice(0, 48) : null;
      try { ident(node?.id, 'node'); } catch { report(gid, id, 'invalid-node', `Node ${at + 1} has no usable id.`); return false; }
      if (ids.has(id)) { report(gid, id, 'duplicate-node', `Two nodes are called ${id}.`); return false; }
      if (typeof node.type !== 'string' || !has(NODE_TYPES, node.type)) { report(gid, id, 'unknown-type', `Unknown node type ${typeof node.type === 'string' ? node.type.slice(0, 48) : ''}.`); return false; }
      node.params ??= {}; node.x ??= 0; node.y ??= 0;
      if (!isObject(node.params) || !Number.isFinite(node.x) || !Number.isFinite(node.y)) { report(gid, id, 'invalid-node', 'Node settings or position are not valid.'); return false; }
      // Names become object keys below, so they must be strings before anything reads them.
      const loose = ['name', 'graph'].find(k => has(node.params, k) && typeof node.params[k] !== 'string');
      if (loose) { report(gid, id, 'invalid-param', `Invalid ${loose}.`); return false; }
      ids.add(id);
      const { type, params } = node;
      if (gid === '' && (type === 'input' || type === 'output')) report(gid, id, 'misplaced-node', 'Subgraph ports only work inside a subgraph.');
      if (type === 'input' || type === 'output') {
        const key = `${type}:${setup(node, 'name')}`;
        if (names.has(key)) report(gid, id, 'duplicate-name', `This subgraph already has an ${type} with that name.`);
        if (key === 'input:graph') report(gid, id, 'duplicate-name', 'The name "graph" is reserved.');
        names.add(key);
      }
      if (type === 'subgraph' && !has(raw.subgraphs, params.graph)) report(gid, id, 'missing-subgraph', 'The subgraph used here is missing.');
      if (type === 'parameter') {
        const name = setup(node, 'name'), spec = JSON.stringify(['type', 'value', 'min', 'max'].map(k => params[k]));
        if ((kinds.get(name) ?? spec) !== spec) report(gid, id, 'parameter-conflict', `Parameter ${name} is declared twice with different settings.`);
        kinds.set(name, spec);
      }
      return true;
    }).map(({ id, type, params, x, y }) => ({ id, type, params, x, y }));
  }
  for (const [gid, body] of bodies) {
    const byId = new Map(body.nodes.map(node => [node.id, { node, ports: nodePorts(raw, node), taken: new Set() }]));
    for (const { node, ports } of byId.values()) {
      const own = NODE_TYPES[node.type].params;
      for (const [key, value] of Object.entries(node.params)) {
        const spec = has(own, key) ? own[key] : has(ports.inputs, key) ? ports.inputs[key] : null;
        if (!spec) { report(gid, node.id, 'unknown-param', `${key.slice(0, 48)} is not a setting of this node.`); continue; }
        try { checkValue(resolveSpec(spec, node.params), value, key); } catch (err) { report(gid, node.id, 'invalid-param', err.message); }
      }
      if (node.type === 'parameter' && Number.isFinite(setup(node, 'min')) && resolveSpec({ type: 'any' }, node.params).type === 'float') {
        try { checkValue(parameterSpec(node), undefined, 'value'); } catch { report(gid, node.id, 'invalid-param', 'The value is outside its own range.'); }
      }
    }
    body.edges = body.edges.filter((edge, at) => {
      const ends = [edge?.from, edge?.to];
      if (!ends.every(p => Array.isArray(p) && p.length === 2 && p.every(s => typeof s === 'string'))) { report(gid, null, 'invalid-edge', `Link ${at + 1} is not valid.`); return false; }
      const [from, to] = ends.map(p => byId.get(p[0]));
      if (!from || !to) { report(gid, to ? ends[1][0] : from ? ends[0][0] : null, 'missing-node', 'A link points to a node that does not exist.'); return false; }
      const [[, out], [, into]] = ends;
      if (!has(from.ports.outputs, out)) { report(gid, from.node.id, 'missing-port', `There is no output called ${out.slice(0, 48)}.`); return false; }
      if (!has(to.ports.inputs, into)) { report(gid, to.node.id, 'missing-port', `There is no input called ${into.slice(0, 48)}.`); return false; }
      const a = from.ports.outputs[out].type, b = to.ports.inputs[into].type;
      if (!converts(a, b)) report(gid, to.node.id, 'type-mismatch', `Input ${into} cannot take ${a}; it needs ${b}.`);
      if (to.taken.has(into)) report(gid, to.node.id, 'input-taken', `Input ${into} already has a link.`);
      to.taken.add(into);
      return true;
    }).map(({ from, to }) => ({ from, to }));
  }
  const graph = { version: 1, nodes: raw.nodes, edges: raw.edges,
    subgraphs: Object.fromEntries(Object.entries(raw.subgraphs).map(([id, b]) => [id, { nodes: b.nodes, edges: b.edges }])) };
  if (errors.length) return { errors, graph };
  const flat = flatten(graph, report, '');
  // Subgraphs nothing calls yet get the same loop and recursion checks, so a saved module is sound.
  const reached = new Set([...flat.values()].map(n => n.gid));
  for (const id of Object.keys(graph.subgraphs)) if (!errors.length && !reached.has(id)) {
    const spare = flatten(graph, report, id);
    if (!errors.length) schedule(spare, report);
    for (const n of spare.values()) reached.add(n.gid);
  }
  const order = errors.length ? null : schedule(flat, report);
  return { errors, graph, flat, order };
}

// Inlines subgraph calls. Flat ids are paths ("call/node"); input and output nodes stay as pass-throughs.
function flatten(graph, report, start) {
  const flat = new Map();
  let budget = GRAPH_LIMITS.expanded;
  const expand = (gid, body, prefix, stack) => {
    const byId = new Map(body.nodes.map(node => [node.id, node]));
    // Where a port really lives once subgraph calls are gone.
    const inner = (node, type, port) => `${prefix}${node.id}/${graph.subgraphs[node.params.graph].nodes.find(n => n.type === type && setup(n, 'name') === port).id}`;
    for (const node of body.nodes) {
      if (--budget < 0) { report('', null, 'too-large', `Subgraphs expand to more than ${GRAPH_LIMITS.expanded} nodes.`); return false; }
      if (node.type !== 'subgraph') {
        flat.set(prefix + node.id, { path: prefix + node.id, gid, id: node.id, type: node.type, params: node.params, ports: nodePorts(graph, node), links: new Map() });
        continue;
      }
      const target = node.params.graph;
      if (stack.includes(target)) { report(gid, node.id, 'recursion', `Subgraph ${target} contains itself.`); continue; }
      if (stack.length > GRAPH_LIMITS.depth) { report(gid, node.id, 'too-deep', `Subgraphs nest at most ${GRAPH_LIMITS.depth} levels.`); continue; }
      if (!expand(target, graph.subgraphs[target], `${prefix}${node.id}/`, [...stack, target])) return false;
      // Values typed on the call override the defaults declared inside.
      for (const inside of graph.subgraphs[target].nodes) {
        if (inside.type !== 'input') continue;
        const entry = flat.get(`${prefix}${node.id}/${inside.id}`), name = setup(inside, 'name');
        if (entry && has(node.params, name)) entry.params = { ...entry.params, value: node.params[name] };
      }
    }
    for (const { from, to } of body.edges) {
      const [a, b] = [byId.get(from[0]), byId.get(to[0])];
      const source = a.type === 'subgraph' ? [inner(a, 'output', from[1]), 'out'] : [prefix + a.id, from[1]];
      const [path, port] = b.type === 'subgraph' ? [inner(b, 'input', to[1]), 'value'] : [prefix + b.id, to[1]];
      flat.get(path)?.links.set(port, source);
    }
    return true;
  };
  expand(start, start ? graph.subgraphs[start] : graph, '', [start]);
  // Pass-through ports that authors never see.
  for (const n of flat.values()) {
    if (n.type === 'input') n.ports.inputs = { value: n.ports.outputs.out };
    if (n.type === 'output') n.ports.outputs = { out: n.ports.inputs.value };
  }
  return flat;
}

// Topological order (Kahn). Links into a delay are not ordering links, so feedback is legal there and nowhere else.
function schedule(flat, report) {
  const needs = new Map(), users = new Map([...flat.keys()].map(id => [id, []]));
  for (const n of flat.values()) {
    const sources = RUNTIME[n.type].delayed ? [] : [...n.links.values()].map(([id]) => id);
    needs.set(n.path, sources.length);
    for (const id of sources) users.get(id).push(n.path);
  }
  const order = [...flat.keys()].filter(id => needs.get(id) === 0);
  for (let k = 0; k < order.length; k++) for (const id of users.get(order[k])) {
    needs.set(id, needs.get(id) - 1);
    if (needs.get(id) === 0) order.push(id);
  }
  if (order.length < flat.size) {
    // What is left is the cycles plus everything after them; peel off the nodes nothing in the rest depends on.
    const left = new Set([...flat.keys()].filter(id => needs.get(id) > 0));
    for (let changed = true; changed;) {
      changed = false;
      for (const id of left) if (!users.get(id).some(u => left.has(u))) { left.delete(id); changed = true; }
    }
    for (const id of left) report(flat.get(id).gid, flat.get(id).id, 'cycle', 'This node feeds itself. Put a Delay node in the loop.');
  }
  for (const n of flat.values()) if (n.type === 'spawn' || RUNTIME[n.type].material) {
    for (const id of upstream(flat, [n.path])) if (RUNTIME[flat.get(id).type].particle) {
      if (n.type === 'spawn') report(n.gid, n.id, 'particle-in-spawn', 'Spawn runs before particles exist, so it cannot use particle, random or delay nodes.');
      else report(n.gid, n.id, 'particle-in-material', 'Material outputs run per emitter, so they cannot use particle, random or delay nodes.');
    }
  }
  return order;
}
function upstream(flat, roots) {
  const found = new Set(roots);
  for (const id of found) for (const [source] of flat.get(id).links.values()) found.add(source);
  return found;
}

const parameterSpec = node => {
  const spec = resolveSpec({ type: 'any' }, node.params);
  return { ...spec, value: node.params.value ?? spec.value, ...(spec.type === 'float' ? { min: setup(node, 'min'), max: setup(node, 'max') } : {}) };
};
const store = (r, at, value) => {
  if (Array.isArray(value)) for (let k = 0; k < 3; k++) r[at + k] = value[k];
  else r[at] = r[at + 1] = r[at + 2] = Number(value);
};
const salt = text => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h; };
const splat = (r, o, a) => { r[o] = r[o + 1] = r[o + 2] = r[a[0]]; };

function build({ flat, order }) {
  const constants = [], parameters = new Map(), nodes = new Map(), names = new Set();
  let size = 0, slots = 0;
  const reserve = (count = 1) => (size += 3 * count) - 3 * count;
  const hold = value => { const at = reserve(); constants.push([at, value]); return at; };
  for (const id of order) nodes.set(id, { at: reserve(Object.keys(flat.get(id).ports.outputs).length) });
  for (const id of order) {
    const { type, params, ports, links } = flat.get(id), kind = RUNTIME[type], node = nodes.get(id);
    const full = Object.fromEntries(Object.entries(NODE_TYPES[type].params).filter(([, s]) => s.value !== undefined || s.type === 'any')
      .map(([k, s]) => [k, checkValue(resolveSpec(s, params), params[k], k)]));
    node.before = [];
    const inputs = Object.entries(ports.inputs).map(([port, spec]) => {
      const link = links.get(port);
      if (!link) return hold(checkValue(spec, params[port], port));
      const [source, out] = link, outputs = flat.get(source).ports.outputs;
      const at = nodes.get(source).at + 3 * Object.keys(outputs).indexOf(out);
      if (outputs[out].type !== 'float' || !isWide(spec.type)) return at;
      const wide = reserve();
      node.before.push({ run: splat, at: wide, inputs: [at] });
      return wide;
    });
    Object.assign(node, { run: kind.run, inputs, params: full, salt: salt(id), temp: [0, 0, 0], slot: slots });
    if (kind.slots) slots += kind.slots;
    if (type === 'parameter') {
      const known = parameters.get(full.name) ?? { spec: parameterSpec({ type, params }), at: reserve() };
      parameters.set(full.name, known);
      node.valueAt = known.at;
    } else if (has(full, 'value') && type !== 'input') node.valueAt = hold(full.value);
    if (type === 'receive') names.add(full.name);
  }
  const calls = ids => order.filter(id => ids.has(id)).flatMap(id => [...nodes.get(id).before, nodes.get(id)]);
  const isSink = id => RUNTIME[flat.get(id).type].sink, isDelay = id => RUNTIME[flat.get(id).type].delayed;
  const makeStage = wanted => {
    const roots = [...flat.keys()].filter(id => isSink(id) && (flat.get(id).type === 'spawn' ? 'spawn' : RUNTIME[flat.get(id).type].material ? 'material' : nodes.get(id).params.stage) === wanted);
    if (!roots.length) return null;
    const used = upstream(flat, roots), delays = order.filter(id => used.has(id) && isDelay(id));
    // Reads and maths first, then writes, then feedback: every read sees the particle as the step began.
    // A delay's own splat reads a value computed later in the order, so it runs with the feedback.
    return { pure: order.filter(id => used.has(id) && !isSink(id)).flatMap(id => [...(isDelay(id) ? [] : nodes.get(id).before), nodes.get(id)]),
      sinks: order.filter(id => used.has(id) && isSink(id)).flatMap(id => [...nodes.get(id).before, nodes.get(id)]),
      delays: delays.map(id => nodes.get(id)) };
  };
  const all = new Set(order.filter(id => !isSink(id)));
  return Object.freeze({
    size, slots, constants, parameters, names,
    init: makeStage('init'), update: makeStage('update'), spawn: makeStage('spawn'), material: makeStage('material'),
    everything: calls(all).filter(n => n.run !== null),
    initial: order.filter(isDelay).map(id => [nodes.get(id).slot, nodes.get(id).params.initial]),
    watch: [...all].map(id => [id, Object.entries(flat.get(id).ports.outputs).map(([port, spec], k) => [port, spec.type, nodes.get(id).at + 3 * k])])
  });
}

const cache = new Map();
function programFor(graph) {
  // Layout is not part of the program, so dragging a node never recompiles.
  const strip = b => [b.nodes.map(n => [n.id, n.type, n.params]), b.edges];
  const checked = inspect(graph);
  if (checked.errors.length) throw new GraphError(checked.errors);
  const key = JSON.stringify([strip(checked.graph), Object.entries(checked.graph.subgraphs).map(([id, b]) => [id, strip(b)])]);
  const program = cache.get(key) ?? build(checked);
  cache.delete(key);
  cache.set(key, program);
  if (cache.size > GRAPH_LIMITS.cache) cache.delete(cache.keys().next().value);
  return program;
}

export const validateGraph = graph => inspect(graph).errors;

export function normalizeGraph(input) {
  const { errors, graph } = inspect(input);
  if (errors.length) throw new GraphError(errors);
  return graph;
}
export const serializeGraph = graph => JSON.stringify(normalizeGraph(graph));

export function exposedParameters(graph) {
  const found = new Map(), clean = normalizeGraph(graph);
  for (const body of [clean, ...Object.values(clean.subgraphs)]) for (const node of body.nodes) {
    if (node.type === 'parameter') found.set(setup(node, 'name'), { name: setup(node, 'name'), ...parameterSpec(node) });
  }
  return [...found.values()];
}

// Each call gives its own plan: the program is shared and cached, registers, feedback and events are not.
// `seed` separates emitters that share a graph; pool.id[i] must be set before init().
export function compileGraph(graph, params = {}, { seed = 0 } = {}) {
  const program = programFor(graph), r = new Float64Array(program.size), events = [];
  const triggers = new Map();
  let memory = new Map(); // particle id -> feedback numbers
  for (const [at, value] of program.constants) store(r, at, value);

  const c = { pool: null, i: 0, id: 0, dt: 0, time: 0, seed: Math.imul(seed, 0x9E3779B1), stage: '', state: null, triggers, spawn: null,
    emit: event => { if (events.length < GRAPH_LIMITS.events) events.push(event); else plan.droppedEvents++; } };
  const execute = list => { for (let k = 0; k < list.length; k++) { const n = list[k]; n.run(r, n.at, n.inputs, c, n); } };
  const fresh = () => {
    const state = new Float64Array(program.slots);
    for (const [slot, value] of program.initial) store(state, slot, value);
    return state;
  };
  const enter = (pool, i, dt, time, stage) => {
    c.pool = pool; c.i = i; c.id = pool.id[i]; c.dt = dt; c.time = time; c.stage = stage;
    if (!program.slots) return;
    if (stage === 'init') {
      // Dead particles leave entries behind; drop them once they outnumber the pool.
      if (memory.size > pool.capacity * 2) {
        const live = new Set(pool.id.subarray(0, pool.count));
        for (const id of memory.keys()) if (!live.has(id)) memory.delete(id);
      }
      memory.delete(c.id);
    }
    c.state = memory.get(c.id);
    if (!c.state) { c.state = fresh(); if (stage !== 'inspect') memory.set(c.id, c.state); }
  };
  const runStage = stage => { execute(stage.pure); execute(stage.sinks); };

  const plan = {
    program, events, droppedEvents: 0,
    init(pool, i, rand, time = c.time) {
      if (!program.init && !program.slots) return;
      enter(pool, i, 0, time, 'init');
      if (program.init) runStage(program.init);
    },
    update(pool, i, dt, time) {
      if (!program.update) return;
      enter(pool, i, dt, time, 'update');
      runStage(program.update);
      for (const n of program.update.delays) for (const s of n.before) s.run(r, s.at, s.inputs);
      // All feedback values are read from registers, so chained delays each lag one step.
      for (const n of program.update.delays) for (let k = 0; k < 3; k++) {
        const v = r[n.inputs[0] + k];
        c.state[n.slot + k] = Number.isFinite(v) ? v : 0;
      }
    },
    // Extra particles this step: {rate per second, count now}. null when the graph has no spawn node.
    spawn: program.spawn && ((time, dt) => {
      Object.assign(c, { time, dt, stage: 'spawn', spawn: { rate: 0, count: 0 } });
      runStage(program.spawn);
      return c.spawn;
    }),
    // Read-only, deterministic emitter material values; does not advance particle feedback or send events.
    material: program.material && ((time, dt) => {
      const previous = { time: c.time, dt: c.dt, stage: c.stage, material: c.material };
      Object.assign(c, { time, dt, stage: 'material', material: {} });
      try { runStage(program.material); return c.material; }
      finally { Object.assign(c, previous); }
    }),
    trigger(name, time) { if (program.names.has(name)) triggers.set(name, time); },
    setParameter(name, value) {
      const known = program.parameters.get(name);
      if (!known) return false;
      store(r, known.at, checkValue(known.spec, value, name));
      return true;
    },
    // Every wire's value for one particle, by node path. Changes nothing.
    inspect(pool, i, dt, time) {
      enter(pool, i, dt, time, 'inspect');
      execute(program.everything);
      return Object.fromEntries(program.watch.map(([id, ports]) => [id, Object.fromEntries(ports.map(([port, type, at]) =>
        [port, isWide(type) ? [r[at], r[at + 1], r[at + 2]] : type === 'bool' ? r[at] !== 0 : r[at]]))]));
    },
    snapshot: () => structuredClone({ memory, triggers }),
    restore(saved) {
      memory = structuredClone(saved.memory);
      triggers.clear();
      for (const [k, v] of saved.triggers) triggers.set(k, v);
      events.length = 0;
    },
    reset() { memory = new Map(); triggers.clear(); events.length = 0; plan.droppedEvents = 0; }
  };
  for (const [name, { spec, at }] of program.parameters) store(r, at, checkValue(spec, has(params, name) ? params[name] : undefined, name));
  return plan;
}

const freeName = (base, taken) => {
  let next = base;
  for (let k = 2; taken.has(next); k++) next = `${base.slice(0, 44)}-${k}`;
  return next;
};
// Moves the chosen main-graph nodes into a new subgraph and puts one call in their place: {graph, id, subgraph}.
// `id` is the call node; `subgraph` is `name`, or `name-2` and so on when taken. Throws GraphError when the graph or
// the result is not valid. Random and noise nodes inside get new numbers, because those follow a node's path.
export function collapseToSubgraph(input, ids, name = 'group') {
  const graph = normalizeGraph(input), chosen = new Set(ids), inner = graph.nodes.filter(n => chosen.has(n.id));
  if (!inner.length) throw new RangeError('Select the nodes to collapse first.');
  const subgraph = freeName(ident(name, 'subgraph'), new Set(Object.keys(graph.subgraphs)));
  const id = freeName('call', new Set(graph.nodes.map(n => n.id))), taken = new Set(inner.map(n => n.id));
  const [left, top] = ['x', 'y'].map(k => Math.min(...inner.map(n => n[k]))), right = Math.max(...inner.map(n => n.x));
  const body = { nodes: inner, edges: [] }, edges = [], borders = { input: new Map(), output: new Map() };
  // One border port per outside source, or per inner output, however many links share it.
  const border = (type, [from, port], label) => {
    const known = borders[type], key = `${from}:${port}`;
    if (!known.has(key)) {
      const node = { id: freeName(type, taken), type, x: type === 'input' ? left - 260 : right + 260, y: top + known.size * 160, params: {
        name: freeName(label, new Set(['graph', ...[...known.values()].map(n => n.params.name)])),
        type: nodePorts(graph, graph.nodes.find(n => n.id === from)).outputs[port].type } };
      taken.add(node.id); known.set(key, node); body.nodes.push(node);
      if (type === 'output') body.edges.push({ from: [from, port], to: [node.id, 'value'] });
    }
    return known.get(key);
  };
  for (const { from, to } of graph.edges) {
    const starts = chosen.has(from[0]), ends = chosen.has(to[0]);
    if (starts && ends) body.edges.push({ from, to });
    else if (ends) {
      const node = border('input', from, to[1]);
      if (!edges.some(w => w.to[0] === id && w.to[1] === node.params.name)) edges.push({ from, to: [id, node.params.name] });
      body.edges.push({ from: [node.id, 'out'], to });
    } else if (starts) edges.push({ from: [id, border('output', from, from[1]).params.name], to });
    else edges.push({ from, to });
  }
  const nodes = [...graph.nodes.filter(n => !chosen.has(n.id)), { id, type: 'subgraph', params: { graph: subgraph }, x: left, y: top }];
  return { id, subgraph, graph: normalizeGraph({ version: 1, nodes, edges, subgraphs: { ...graph.subgraphs, [subgraph]: body } }) };
}

// A module is one subgraph with everything it calls, ready to save or paste into another graph.
export function exportModule(graph, id) {
  const { subgraphs } = normalizeGraph(graph);
  if (!has(subgraphs, id)) throw new RangeError('That subgraph does not exist.');
  const used = new Set([id]);
  for (const key of used) for (const n of subgraphs[key].nodes) if (n.type === 'subgraph') used.add(n.params.graph);
  return { version: 1, root: id, subgraphs: Object.fromEntries([...used].map(k => [k, subgraphs[k]])) };
}
export function importModule(graph, module) {
  const target = normalizeGraph(graph);
  const { subgraphs } = normalizeGraph({ version: module?.version ?? 1, nodes: [], edges: [], subgraphs: module?.subgraphs });
  if (!has(subgraphs, module.root)) throw new RangeError('The module has no main subgraph.');
  const names = new Map(), taken = new Set([...Object.keys(target.subgraphs), ...Object.keys(subgraphs)]);
  for (const id of Object.keys(subgraphs)) {
    const next = has(target.subgraphs, id) ? freeName(id, taken) : id;
    taken.add(next);
    names.set(id, next);
  }
  for (const body of Object.values(subgraphs)) for (const n of body.nodes) if (n.type === 'subgraph') n.params.graph = names.get(n.params.graph);
  const merged = Object.fromEntries([...Object.entries(target.subgraphs), ...Object.entries(subgraphs).map(([id, b]) => [names.get(id), b])]);
  return { id: names.get(module.root), graph: normalizeGraph({ ...target, subgraphs: merged }) };
}
