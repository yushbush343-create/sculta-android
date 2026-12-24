import { normalizeSfx } from './vfx-sfx.mjs';
import { normalizeAudioDocument } from './vfx-audio-document.mjs';
import { normalizeAudioScene } from './vfx-audio-events.mjs';
// Gap 8 shared data model (phase G8.02). Every vfx-*.mjs module reads assets through this file.
// Units: metres, seconds, radians. Colours are linear 0..1. +Y is up.
export const VFX_SCHEMA = 'sculta.vfx';
export const VFX_VERSION = 1;
export const LIMITS = Object.freeze({ emitters: 32, perEmitter: 25000, total: 50000, curvePoints: 16, bursts: 32,
  forces: 16, parameters: 64, volumes: 4, colliders: 32, materials: 32, links: 8, nodes: 256, edges: 512 });
export const SHAPES = Object.freeze(['point', 'sphere', 'box', 'cone', 'surface', 'mesh']);
export const FORCES = Object.freeze(['gravity', 'drag', 'wind', 'turbulence', 'vortex', 'attract', 'noise', 'field']);
export const RENDER_MODES = Object.freeze(['billboard', 'mesh', 'trail', 'ribbon', 'beam']);
export const BLEND_MODES = Object.freeze(['alpha', 'additive', 'premultiplied']);

const obj = (v, name) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new TypeError(`Invalid ${name}.`);
  return v;
};
export const num = (v, d, lo, hi, name) => {
  const x = v ?? d;
  if (!Number.isFinite(x) || x < lo || x > hi) throw new RangeError(`Invalid ${name}.`);
  return x;
};
const int = (v, d, lo, hi, name) => {
  const x = num(v, d, lo, hi, name);
  if (!Number.isInteger(x)) throw new RangeError(`${name} must be a whole number.`);
  return x;
};
const pick = (v, list, name) => {
  const x = v ?? list[0];
  if (!list.includes(x)) throw new RangeError(`Invalid ${name}.`);
  return x;
};
const list = (v, max, name) => {
  const x = v ?? [];
  if (!Array.isArray(x) || x.length > max) throw new RangeError(`${name} takes at most ${max} entries.`);
  return x;
};
export const vec = (v, d, name, lo = -1e4, hi = 1e4) => {
  const x = v ?? d;
  if (!Array.isArray(x) || x.length !== d.length) throw new TypeError(`Invalid ${name}.`);
  return x.map((n, i) => num(n, d[i], lo, hi, name));
};
const range = (v, d, lo, hi, name) => {
  const x = vec(v, d, name, lo, hi);
  if (x[0] > x[1]) throw new RangeError(`Invalid ${name}.`);
  return x;
};
export const ident = (v, name) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_.-]{1,48}$/.test(v)) throw new TypeError(`Invalid ${name} id.`);
  return v;
};
const unique = (items, name) => {
  if (new Set(items.map(i => i.id)).size !== items.length) throw new RangeError(`${name} ids must be unique.`);
  return items;
};
// curve: [[t, v], ...] with t rising from 0 to 1.
export function curve(points, d, lo, hi, name = 'curve') {
  const p = points ?? d;
  if (!Array.isArray(p) || p.length < 2 || p.length > LIMITS.curvePoints) throw new RangeError(`Invalid ${name}.`);
  const out = p.map(k => vec(k, [0, 0], name, -1e4, 1e4));
  if (out[0][0] !== 0 || out.at(-1)[0] !== 1 || out.some((k, i) => (i && k[0] <= out[i - 1][0]) || k[1] < lo || k[1] > hi)) {
    throw new RangeError(`${name} must run from 0 to 1 with rising times.`);
  }
  return out;
}
export function sampleCurve(p, t) {
  if (t <= p[0][0]) return p[0][1];
  for (let i = 1; i < p.length; i++) {
    if (t <= p[i][0]) return p[i - 1][1] + (p[i][1] - p[i - 1][1]) * (t - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
  }
  return p.at(-1)[1];
}
// gradient: [[t, r, g, b], ...] with t rising from 0 to 1.
export function gradient(stops, d, name = 'gradient') {
  const p = stops ?? d;
  if (!Array.isArray(p) || p.length < 2 || p.length > LIMITS.curvePoints) throw new RangeError(`Invalid ${name}.`);
  const out = p.map(k => vec(k, [0, 1, 1, 1], name, 0, 16));
  if (out[0][0] !== 0 || out.at(-1)[0] !== 1 || out.some((k, i) => i && k[0] <= out[i - 1][0])) {
    throw new RangeError(`${name} must run from 0 to 1 with rising times.`);
  }
  return out;
}
export function sampleGradient(p, t, out = [0, 0, 0]) {
  let i = 1;
  while (i < p.length - 1 && t > p[i][0]) i++;
  const a = p[i - 1], b = p[i], u = Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
  for (let k = 0; k < 3; k++) out[k] = a[k + 1] + (b[k + 1] - a[k + 1]) * u;
  return out;
}
// Seeded generator (mulberry32). state() lets simulation snapshots resume exactly.
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.state = () => a;
  next.restore = s => { a = s >>> 0; };
  return next;
}

// An exposed parameter. Without a type, the value says which; float values keep to min..max.
function normalizeParameter(input) {
  const p = { ...structuredClone(obj(input, 'parameter')), id: ident(input.id, 'parameter') }, value = p.value ?? p.default, label = `parameter ${p.id}`;
  p.type = pick(p.type ?? (typeof value === 'boolean' ? 'bool' : Array.isArray(value) ? 'vec3' : 'float'), ['float', 'vec3', 'color', 'bool'], `${label} type`);
  if (p.type === 'float') {
    p.min = num(p.min, -1e6, -1e6, 1e6, label); p.max = num(p.max, 1e6, p.min, 1e6, label);
    p.value = num(value, Math.min(p.max, Math.max(p.min, 0)), p.min, p.max, label);
  } else if (p.type === 'bool') {
    if (value != null && typeof value !== 'boolean') throw new TypeError(`Invalid ${label}.`);
    p.value = value === true;
  } else p.value = p.type === 'color' ? vec(value, [1, 1, 1], label, 0, 16) : vec(value, [0, 0, 0], label, -1e6, 1e6);
  delete p.default;
  return p;
}
export function normalizeEmitter(input) {
  const e = obj(input, 'emitter');
  const shape = obj(e.shape ?? {}, 'shape'), spawn = obj(e.spawn ?? {}, 'spawn'), init = obj(e.init ?? {}, 'init');
  const over = obj(e.over ?? {}, 'over-life'), col = obj(e.collision ?? {}, 'collision'), act = obj(e.interaction ?? {}, 'interaction');
  const render = obj(e.render ?? {}, 'render'), transform = obj(e.transform ?? {}, 'transform');
  const duration = num(e.duration, 2, .05, 600, 'duration');
  const out = {
    id: ident(e.id, 'emitter'),
    name: String(e.name ?? e.id).slice(0, 80),
    enabled: e.enabled !== false,
    seed: int(e.seed, 1, 0, 2 ** 31, 'seed'),
    max: int(e.max, 500, 1, LIMITS.perEmitter, 'particle limit'),
    space: pick(e.space, ['world', 'local'], 'space'),
    transform: { position: vec(transform.position, [0, 0, 0], 'position'), rotation: vec(transform.rotation, [0, 0, 0], 'rotation') },
    delay: num(e.delay, 0, 0, 600, 'delay'),
    duration,
    loop: e.loop !== false,
    shape: {
      type: pick(shape.type, SHAPES, 'shape'),
      radius: num(shape.radius, .25, 0, 1000, 'radius'),
      extent: vec(shape.extent, [.5, .5, .5], 'extent', 0, 1000),
      angle: num(shape.angle, .3, 0, Math.PI, 'angle'),
      direction: vec(shape.direction, [0, 1, 0], 'direction'),
      // surface/mesh shapes: name of a scene mesh to emit from while it moves; points are used when it is absent
      follow: shape.follow ? String(shape.follow).slice(0, 80) : null,
      // surface/mesh shapes: flat triangle list x,y,z,... (bounded)
      points: list(shape.points, 30000, 'shape points').map(n => num(n, 0, -1e4, 1e4, 'shape point'))
    },
    spawn: {
      rate: num(spawn.rate, 20, 0, 20000, 'rate'),
      perMetre: num(spawn.perMetre, 0, 0, 1000, 'rate over distance'),
      bursts: list(spawn.bursts, LIMITS.bursts, 'bursts').map(b => ({
        time: num(b.time, 0, 0, duration, 'burst time'), count: int(b.count, 1, 1, LIMITS.perEmitter, 'burst count')
      })).sort((a, b) => a.time - b.time)
    },
    init: {
      lifetime: range(init.lifetime, [1, 1.5], .02, 120, 'lifetime'),
      speed: range(init.speed, [1, 2], 0, 1000, 'speed'),
      size: range(init.size, [.1, .1], 0, 100, 'size'),
      rotation: range(init.rotation, [0, 0], -100, 100, 'rotation'),
      spin: range(init.spin, [0, 0], -100, 100, 'spin'),
      color: vec(init.color, [1, 1, 1], 'colour', 0, 16),
      alpha: num(init.alpha, 1, 0, 1, 'alpha')
    },
    forces: list(e.forces, LIMITS.forces, 'forces').map(f => ({
      type: pick(obj(f, 'force').type, FORCES, 'force type'),
      vector: vec(f.vector, [0, 0, 0], 'force vector'),
      position: vec(f.position, [0, 0, 0], 'force position'),
      strength: num(f.strength, 1, -1000, 1000, 'strength'),
      radius: num(f.radius, 5, 0, 1e4, 'force radius'),
      scale: num(f.scale, 1, 0, 100, 'noise scale'),
      // 'field': trilinear vector grid
      dims: vec(f.dims, [0, 0, 0], 'field dims', 0, 32),
      data: list(f.data, 32 * 32 * 32 * 3, 'field data').map(n => num(n, 0, -1e4, 1e4, 'field value'))
    })),
    over: {
      size: curve(over.size, [[0, 1], [1, 1]], 0, 100, 'size curve'),
      alpha: curve(over.alpha, [[0, 1], [1, 0]], 0, 1, 'alpha curve'),
      color: gradient(over.color, [[0, 1, 1, 1], [1, 1, 1, 1]], 'colour gradient')
    },
    collision: {
      enabled: col.enabled === true,
      response: pick(col.response, ['bounce', 'stick', 'kill'], 'collision response'),
      restitution: num(col.restitution, .4, 0, 1, 'restitution'),
      friction: num(col.friction, .1, 0, 1, 'friction'),
      radius: num(col.radius, .02, 0, 10, 'particle radius')
    },
    interaction: {
      enabled: act.enabled === true,
      radius: num(act.radius, .2, .001, 10, 'interaction radius'),
      separation: num(act.separation, 0, 0, 100, 'separation'),
      attraction: num(act.attraction, 0, 0, 100, 'attraction'),
      neighbours: int(act.neighbours, 8, 1, 32, 'neighbour limit'),
      with: list(act.with, 4, 'interacting emitters').map(id => ident(id, 'interacting emitter'))
    },
    links: list(e.links, LIMITS.links, 'linked emitters').map(l => ({
      on: pick(obj(l, 'link').on, ['birth', 'death', 'collide'], 'event'),
      emitter: ident(l.emitter, 'linked emitter'),
      count: int(l.count, 1, 1, 100, 'event count')
    })),
    render: {
      mode: pick(render.mode, RENDER_MODES, 'render mode'),
      blend: pick(render.blend, BLEND_MODES, 'blend mode'),
      material: render.material == null ? null : ident(render.material, 'material'),
      soft: num(render.soft, 0, 0, 10, 'soft distance'),
      stretch: num(render.stretch, 0, 0, 10, 'stretch'),
      sort: render.sort === true,
      emissive: num(render.emissive, 0, 0, 20, 'emissive'),
      lit: render.lit === true,
      trailLength: int(render.trailLength, 8, 2, 64, 'trail length'),
      mesh: pick(render.mesh, ['quad', 'cube', 'tetra', 'sphere'], 'particle mesh')
    },
    // Authoring graph; vfx-graph.mjs validates and compiles it. Kept as plain JSON here.
    graph: e.graph == null ? null : structuredClone(obj(e.graph, 'graph'))
  };
  if (Math.hypot(...out.shape.direction) < 1e-6) throw new RangeError('Direction cannot be zero.');
  if (out.shape.points.length % 9) throw new RangeError('Surface shapes take whole triangles.');
  return out;
}

export function normalizeAsset(input) {
  const a = obj(input, 'effect');
  if (a.schema != null && a.schema !== VFX_SCHEMA) throw new TypeError('Not a Sculta effect.');
  const m = migrate(a);
  const emitters = unique(list(m.emitters, LIMITS.emitters, 'emitters').map(normalizeEmitter), 'Emitter');
  if (emitters.reduce((n, e) => n + e.max, 0) > LIMITS.total) throw new RangeError(`Particle limits add up to more than ${LIMITS.total}.`);
  for (const e of emitters) if (e.interaction.with.some(id => id === e.id || !emitters.some(t => t.id === id))) throw new RangeError('An interacting emitter is missing.');
  for (const e of emitters) for (const l of e.links) {
    if (l.emitter === e.id || !emitters.some(t => t.id === l.emitter)) throw new RangeError('A linked emitter is missing.');
  }
  // volumes, colliders, materials, parameters and timeline keep module-owned fields; bounds and ids are checked here.
  const section = (value, max, name) => unique(list(value, max, name).map(v => ({ ...structuredClone(obj(v, name)), id: ident(v.id, name) })), name);
  const duration = num(m.duration, 4, .05, 600, 'duration');
  return {
    schema: VFX_SCHEMA,
    version: VFX_VERSION,
    id: ident(m.id ?? 'effect', 'effect'),
    name: String(m.name ?? 'Effect').slice(0, 80),
    tags: list(m.tags, 16, 'tags').map(t => String(t).slice(0, 32)),
    seed: int(m.seed, 1, 0, 2 ** 31, 'seed'),
    duration,
    sfx: normalizeSfx(m.sfx, duration),
    ...(m.audio != null ? { audio: normalizeAudioDocument(m.audio) } : {}),
    ...(m.audioEvents != null ? { audioEvents: normalizeAudioScene(m.audioEvents) } : {}),
    loop: m.loop !== false,
    emitters,
    parameters: section(m.parameters, LIMITS.parameters, 'parameter').map(normalizeParameter),
    volumes: section(m.volumes, LIMITS.volumes, 'volume'),
    colliders: section(m.colliders, LIMITS.colliders, 'collider'),
    materials: section(m.materials, LIMITS.materials, 'material'),
    timeline: structuredClone(obj(m.timeline ?? {}, 'timeline'))
  };
}

// Version steps go here as the format changes. Version 0 had no version field.
export function migrate(a) {
  const version = a.version ?? 0;
  if (version > VFX_VERSION || version < 0) throw new RangeError('This effect was made by a newer Sculta.');
  return version === VFX_VERSION ? a : { ...a, version: VFX_VERSION };
}

// Dense particle pool: live particles are indices 0..count-1; kill() swaps the last one in.
export function createPool(capacity) {
  const f = n => new Float32Array(capacity * n);
  const p = { capacity, count: 0, position: f(3), velocity: f(3), previous: f(3), age: f(1), life: f(1), size: f(1),
    rotation: f(1), spin: f(1), color: f(4), id: new Uint32Array(capacity) };
  const strides = [['position', 3], ['velocity', 3], ['previous', 3], ['age', 1], ['life', 1], ['size', 1], ['rotation', 1], ['spin', 1], ['color', 4], ['id', 1]];
  p.spawn = () => (p.count < capacity ? p.count++ : -1);
  p.kill = i => {
    const last = --p.count;
    if (i !== last) for (const [key, n] of strides) p[key].copyWithin(i * n, last * n, last * n + n);
  };
  p.clear = () => { p.count = 0; };
  return p;
}
