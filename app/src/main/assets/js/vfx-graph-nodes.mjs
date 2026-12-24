// Node registry for the effect graph. Graph documents are data: only `run` functions in this file ever execute.
// run(r, o, a, c, n): r registers, o output offset (3 numbers per output), a input offsets, c frame context, n compiled node.
import { sampleCurve, sampleGradient, num, vec, ident, curve, gradient, LIMITS } from './vfx-contract.mjs';
import { valueNoise, curlNoise } from './vfx-sim-forces.mjs';

const BIG = 1e6;
export const VALUE_TYPES = Object.freeze(['float', 'vec3', 'color', 'bool']);
const ZERO = { float: 0, vec3: [0, 0, 0], color: [1, 1, 1], bool: false };
const float = (value = 0, min = -BIG, max = BIG) => ({ type: 'float', value, min, max });
const vec3 = (value = ZERO.vec3) => ({ type: 'vec3', value });
const color = () => ({ type: 'color', value: ZERO.color });
const bool = (value = false) => ({ type: 'bool', value });
const pick = (...options) => ({ type: 'enum', value: options[0], options });
const name = value => ({ type: 'name', value });
const any = value => ({ type: 'any', value }); // takes the type chosen in params.type
const type = pick(...VALUE_TYPES), stage = pick('update', 'init');

export function resolveSpec(spec, params) {
  if (spec.type !== 'any') return spec;
  const t = VALUE_TYPES.includes(params?.type) ? params.type : 'float';
  const base = t === 'float' ? float() : { type: t, value: ZERO[t] };
  return t === 'float' && spec.value !== undefined ? { ...base, value: spec.value } : base;
}
export function checkValue(spec, value, label) {
  const v = value === undefined ? spec.value : value;
  if (v === null) throw new RangeError(`Invalid ${label}.`);
  switch (spec.type) {
    case 'float': return num(v, 0, spec.min ?? -BIG, spec.max ?? BIG, label);
    case 'vec3': return vec(v, ZERO.vec3, label, -BIG, BIG);
    case 'color': return vec(v, ZERO.color, label, 0, 16);
    case 'bool': if (typeof v !== 'boolean') throw new TypeError(`Invalid ${label}.`); return v;
    case 'enum': if (!spec.options.includes(v)) throw new RangeError(`Invalid ${label}.`); return v;
    case 'name': return ident(v, label);
    case 'curve': return curve(v, spec.value, -BIG, BIG, label);
    case 'gradient': return gradient(v, spec.value, label);
  }
  throw new TypeError(`Invalid ${label}.`);
}
export const isWide = t => t === 'vec3' || t === 'color';

// Hash random: the same particle, node and seed always give the same number, in any stage and after a seek.
function hash(id, salt, tick) {
  let h = Math.imul(id + 1, 0x9E3779B1) ^ Math.imul(salt, 0x85EBCA6B) ^ Math.imul(tick + 1, 0xC2B2AE35);
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const roll = (c, n, k) => hash(c.id, (n.salt ^ c.seed) + n.params.seed + k * 7919, n.params.mode === 'step' ? Math.round(c.time * 1000) : -1);
const lerp = (a, b, t) => a + (b - a) * t;
const copy = (r, o, a) => { for (let k = 0; k < 3; k++) r[o + k] = r[a[0] + k]; };
const constant = (r, o, a, c, n) => { for (let k = 0; k < 3; k++) r[o + k] = r[n.valueAt + k]; };

const MATH = {
  add: (a, b) => a + b, subtract: (a, b) => a - b, multiply: (a, b) => a * b, divide: (a, b) => (b === 0 ? 0 : a / b),
  power: (a, b) => a ** b, modulo: (a, b) => (b === 0 ? 0 : a - b * Math.floor(a / b)), min: Math.min, max: Math.max
};
const FUNC = {
  sine: Math.sin, cosine: Math.cos, absolute: Math.abs, negate: x => -x, floor: Math.floor, fraction: x => x - Math.floor(x),
  root: x => Math.sqrt(Math.max(0, x)), exponent: Math.exp, saturate: x => Math.min(1, Math.max(0, x)), oneMinus: x => 1 - x
};
const COMPARE = {
  greater: (a, b) => a > b, less: (a, b) => a < b, greaterEqual: (a, b) => a >= b, lessEqual: (a, b) => a <= b,
  equal: (a, b) => Math.abs(a - b) < 1e-6, notEqual: (a, b) => Math.abs(a - b) >= 1e-6
};
const LOGIC = { and: (a, b) => a && b, or: (a, b) => a || b, xor: (a, b) => a !== b, not: a => !a };
const VECTOR = Object.fromEntries(['add', 'subtract', 'multiply', 'divide', 'min', 'max'].map(k => [k, MATH[k]]));

const def = (title, category, inputs, outputs, params, run, flags) => ({ title, category, inputs, outputs, params, run, ...flags });
// Attribute writer: key, numbers per particle, first component, components written, limits.
const write = (title, key, stride, first, width, lo, hi, value, stages = stage, after) => def(title, 'Output', { value, when: bool(true) }, {},
  { stage: stages, mode: pick('set', 'add', 'multiply') }, (r, o, a, c, n) => {
    if (!r[a[1]]) return;
    const { pool, i } = c, data = pool[key], at = i * stride + first, mode = n.params.mode;
    for (let k = 0; k < width; k++) {
      const v = r[a[0] + k], x = mode === 'set' ? v : mode === 'add' ? data[at + k] + v : data[at + k] * v;
      if (Number.isFinite(x)) data[at + k] = Math.min(hi, Math.max(lo, x));
    }
    after?.(pool, i, c);
  }, { sink: true });

// Material sinks operate once per emitter render, never per particle. Unwritten channels retain the base material.
const material = (title, key, width, lo, hi, value) => def(title, 'Output', { value, when: bool(true) }, {}, {}, (r, o, a, c) => {
  if (!r[a[1]]) return;
  const values = Array.from({ length: width }, (_, k) => r[a[0] + k]);
  if (values.every(Number.isFinite)) c.material[key] = width === 1 ? Math.min(hi, Math.max(lo, values[0])) : values.map(v => Math.min(hi, Math.max(lo, v)));
}, { sink: true, material: true });
const NODES = {
  float: def('Number', 'Value', {}, { out: float() }, { value: float() }, constant),
  vector: def('Vector', 'Value', {}, { out: vec3() }, { value: vec3() }, constant),
  color: def('Colour', 'Value', {}, { out: color() }, { value: color() }, constant),
  parameter: def('Exposed parameter', 'Value', {}, { out: any() },
    { name: name('parameter'), type, value: any(), min: float(-BIG), max: float(BIG) }, constant),
  time: def('Emitter time', 'Value', {}, { time: float(), step: float() }, {}, (r, o, a, c) => { r[o] = c.time; r[o + 3] = c.dt; }),
  particle: def('Particle', 'Value', {}, { position: vec3(), velocity: vec3(), color: color(), alpha: float(), age: float(), age01: float(),
    life: float(), size: float(), rotation: float(), spin: float(), speed: float() }, {}, (r, o, a, { pool: p, i }) => {
    for (let k = 0; k < 3; k++) { r[o + k] = p.position[i * 3 + k]; r[o + 3 + k] = p.velocity[i * 3 + k]; r[o + 6 + k] = p.color[i * 4 + k]; }
    r[o + 9] = p.color[i * 4 + 3]; r[o + 12] = p.age[i]; r[o + 15] = p.life[i] > 0 ? Math.min(1, p.age[i] / p.life[i]) : 0;
    r[o + 18] = p.life[i]; r[o + 21] = p.size[i]; r[o + 24] = p.rotation[i]; r[o + 27] = p.spin[i];
    r[o + 30] = Math.hypot(r[o + 3], r[o + 4], r[o + 5]);
  }, { particle: true }),
  random: def('Random number', 'Random', { min: float(0), max: float(1) }, { out: float() }, { mode: pick('particle', 'step'), seed: float(0, 0, 65535) },
    (r, o, a, c, n) => { r[o] = lerp(r[a[0]], r[a[1]], roll(c, n, 0)); }, { particle: true }),
  randomVector: def('Random vector', 'Random', { min: vec3([-1, -1, -1]), max: vec3([1, 1, 1]) }, { out: vec3() }, { mode: pick('particle', 'step'), seed: float(0, 0, 65535) },
    (r, o, a, c, n) => { for (let k = 0; k < 3; k++) r[o + k] = lerp(r[a[0] + k], r[a[1] + k], roll(c, n, k)); }, { particle: true }),
  // Same field for every particle, so neighbours move together. `speed` slides the sample point through it over time.
  noise: def('Noise', 'Random', { position: vec3(), scale: float(1), speed: float(0) }, { vector: vec3(), value: float() }, { mode: pick('value', 'curl'), seed: float(0, 0, 65535) },
    (r, o, [p, s, w], c, n) => {
      const k = r[s], t = r[w] * c.time;
      (n.params.mode === 'curl' ? curlNoise : valueNoise)(r[p] * k + t * .31, r[p + 1] * k + t * .43, r[p + 2] * k + t * .37, (n.salt ^ c.seed) + n.params.seed, n.temp);
      for (let j = 0; j < 3; j++) r[o + j] = n.temp[j];
      r[o + 3] = n.temp[0];
    }),
  math: def('Math', 'Math', { a: float(), b: float() }, { out: float() }, { op: pick(...Object.keys(MATH)) },
    (r, o, a, c, n) => { r[o] = MATH[n.params.op](r[a[0]], r[a[1]]); }),
  function: def('Function', 'Math', { x: float() }, { out: float() }, { func: pick(...Object.keys(FUNC)) },
    (r, o, a, c, n) => { r[o] = FUNC[n.params.func](r[a[0]]); }),
  remap: def('Remap', 'Math', { value: float(), inMin: float(0), inMax: float(1), outMin: float(0), outMax: float(1) }, { out: float() }, { clamp: bool(true) },
    (r, o, a, c, n) => {
      const span = r[a[2]] - r[a[1]], t = span === 0 ? 0 : (r[a[0]] - r[a[1]]) / span;
      r[o] = lerp(r[a[3]], r[a[4]], n.params.clamp ? FUNC.saturate(t) : t);
    }),
  vectorMath: def('Vector math', 'Math', { a: vec3(), b: vec3() }, { out: vec3() }, { op: pick(...Object.keys(VECTOR), 'cross', 'normalize') },
    (r, o, [a, b], c, n) => {
      const { op } = n.params;
      if (op === 'cross') {
        for (let k = 0; k < 3; k++) { const y = (k + 1) % 3, z = (k + 2) % 3; r[o + k] = r[a + y] * r[b + z] - r[a + z] * r[b + y]; }
      } else if (op === 'normalize') {
        const l = Math.hypot(r[a], r[a + 1], r[a + 2]) || 1;
        for (let k = 0; k < 3; k++) r[o + k] = r[a + k] / l;
      } else for (let k = 0; k < 3; k++) r[o + k] = VECTOR[op](r[a + k], r[b + k]);
    }),
  measure: def('Dot and length', 'Math', { a: vec3(), b: vec3() }, { dot: float(), length: float(), distance: float() }, {}, (r, o, [a, b]) => {
    r[o] = r[a] * r[b] + r[a + 1] * r[b + 1] + r[a + 2] * r[b + 2];
    r[o + 3] = Math.hypot(r[a], r[a + 1], r[a + 2]);
    r[o + 6] = Math.hypot(r[a] - r[b], r[a + 1] - r[b + 1], r[a + 2] - r[b + 2]);
  }),
  combine: def('Combine', 'Math', { x: float(), y: float(), z: float() }, { out: vec3() }, {}, (r, o, a) => { for (let k = 0; k < 3; k++) r[o + k] = r[a[k]]; }),
  split: def('Split', 'Math', { value: vec3() }, { x: float(), y: float(), z: float() }, {}, (r, o, a) => { for (let k = 0; k < 3; k++) r[o + k * 3] = r[a[0] + k]; }),
  mix: def('Mix', 'Math', { a: any(), b: any(), t: float(.5) }, { out: any() }, { type: pick('float', 'vec3', 'color') },
    (r, o, a) => { for (let k = 0; k < 3; k++) r[o + k] = lerp(r[a[0] + k], r[a[1] + k], r[a[2]]); }),
  curve: def('Curve', 'Curve', { t: float() }, { out: float() }, { points: { type: 'curve', value: [[0, 0], [1, 1]] } },
    (r, o, a, c, n) => { r[o] = sampleCurve(n.params.points, r[a[0]] || 0); }),
  gradient: def('Gradient', 'Curve', { t: float() }, { out: color() }, { stops: { type: 'gradient', value: [[0, 1, 1, 1], [1, 0, 0, 0]] } },
    (r, o, a, c, n) => { sampleGradient(n.params.stops, r[a[0]] || 0, n.temp); r[o] = n.temp[0]; r[o + 1] = n.temp[1]; r[o + 2] = n.temp[2]; }),
  compare: def('Compare', 'Logic', { a: float(), b: float() }, { out: bool() }, { op: pick(...Object.keys(COMPARE)) },
    (r, o, a, c, n) => { r[o] = +COMPARE[n.params.op](r[a[0]], r[a[1]]); }),
  logic: def('Logic', 'Logic', { a: bool(), b: bool() }, { out: bool() }, { op: pick(...Object.keys(LOGIC)) },
    (r, o, a, c, n) => { r[o] = +LOGIC[n.params.op](!!r[a[0]], !!r[a[1]]); }),
  select: def('If / else', 'Logic', { condition: bool(), a: any(), b: any() }, { out: any() }, { type },
    (r, o, a) => { const s = r[a[0]] ? a[1] : a[2]; for (let k = 0; k < 3; k++) r[o + k] = r[s + k]; }),
  // The only legal feedback path: gives back what `value` was at the end of this particle's last step.
  delay: def('Delay (feedback)', 'Logic', { value: any() }, { out: any() }, { type, initial: any() },
    (r, o, a, c, n) => { for (let k = 0; k < 3; k++) r[o + k] = c.state[n.slot + k]; }, { slots: 3, particle: true, delayed: true }),
  receive: def('Receive event', 'Event', {}, { fired: bool(), since: float() }, { name: name('event') }, (r, o, a, c, n) => {
    const since = c.time - (c.triggers.get(n.params.name) ?? Infinity);
    r[o] = +(since > -1e-6 && since < c.dt - 1e-6);
    r[o + 3] = since > -1e-6 ? since : BIG;
  }),
  event: def('Send event', 'Event', { when: bool(true), count: float(1) }, {}, { name: name('event'), stage, once: bool(true) }, (r, o, a, c, n) => {
    if (!r[a[0]]) return;
    if (n.params.once) { if (c.state[n.slot]) return; c.state[n.slot] = 1; }
    c.emit({ type: 'event', name: n.params.name, index: c.i, id: c.id, position: [...c.pool.position.subarray(c.i * 3, c.i * 3 + 3)],
      count: Math.min(100, Math.max(1, Math.round(r[a[1]]) || 1)) });
  }, { sink: true, slots: 1 }),
  debug: def('Debug value', 'Utility', { value: any() }, { out: any() }, { type }, copy),
  subgraph: def('Subgraph', 'Utility', {}, {}, { graph: name() }, null),
  input: def('Subgraph input', 'Utility', {}, { out: any() }, { name: name('input'), type, value: any() }, copy),
  output: def('Subgraph output', 'Utility', { value: any() }, {}, { name: name('output'), type }, copy),
  spawn: def('Spawn', 'Output', { rate: float(0), count: float(0), when: bool(true) }, {}, {}, (r, o, a, c) => {
    if (!r[a[2]]) return;
    c.spawn.rate = Math.min(20000, c.spawn.rate + Math.max(0, r[a[0]] || 0));
    c.spawn.count = Math.min(LIMITS.perEmitter, c.spawn.count + Math.max(0, Math.round(r[a[1]]) || 0));
  }, { sink: true }),
  materialTint: material('Material tint', 'tint', 3, 0, 16, color()),
  materialAlpha: material('Material alpha', 'alpha', 1, 0, 1, float(1)),
  materialDissolve: material('Material dissolve', 'dissolve', 1, 0, 1, float(0)),
  materialUVOffset: material('Material UV offset (XY)', 'uvOffset', 2, -1e6, 1e6, vec3()),
  materialDistortion: material('Material distortion multiplier', 'distortion', 1, 0, 16, float(1)),
  materialEmissive: material('Material extra emission', 'emissive', 1, 0, 20, float(0)),
  setLifetime: write('Set lifetime', 'life', 1, 0, 1, .02, 120, float(1), pick('init')),
  setPosition: write('Set position', 'position', 3, 0, 3, -BIG, BIG, vec3(), stage, (p, i, c) => {
    // A newborn has no path behind it: without this, collisions would sweep from its old spot.
    if (c.stage === 'init') p.previous.set(p.position.subarray(i * 3, i * 3 + 3), i * 3);
  }),
  setVelocity: write('Set velocity', 'velocity', 3, 0, 3, -1e4, 1e4, vec3()),
  accelerate: def('Accelerate', 'Output', { value: vec3(), when: bool(true) }, {}, { stage: pick('update') }, (r, o, a, c) => {
    if (!r[a[1]]) return;
    for (let k = 0; k < 3; k++) {
      const v = c.pool.velocity[c.i * 3 + k] + r[a[0] + k] * c.dt;
      if (Number.isFinite(v)) c.pool.velocity[c.i * 3 + k] = Math.min(1e4, Math.max(-1e4, v));
    }
  }, { sink: true }),
  setColor: write('Set colour', 'color', 4, 0, 3, 0, 16, color()),
  setAlpha: write('Set alpha', 'color', 4, 3, 1, 0, 1, float(1)),
  setSize: write('Set size', 'size', 1, 0, 1, 0, 100, float(1)),
  setRotation: write('Set rotation', 'rotation', 1, 0, 1, -BIG, BIG, float()),
  setSpin: write('Set spin', 'spin', 1, 0, 1, -1e4, 1e4, float())
};
export const RUNTIME = NODES;
// What the editor reads: plain data, no functions.
export const NODE_TYPES = JSON.parse(JSON.stringify(NODES), (k, v) => (v && typeof v === 'object' ? Object.freeze(v) : v));
