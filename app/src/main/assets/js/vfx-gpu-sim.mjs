// WebGL2 particle simulation (G8.09): spawn, forces, integration and expiry run in one transform feedback pass per emitter and
// tick. Emission bookkeeping stays on the CPU and mirrors vfx-sim.mjs. That module draws a fixed number of random values per
// particle and its generator can be entered at any draw, so particle N gets the same values here, in parallel.
import { LIMITS, createPool, vec } from './vfx-contract.mjs';
import { normalizeGraph, compileGraph, exposedParameters } from './vfx-graph.mjs';
import { checkValue } from './vfx-graph-nodes.mjs';

const DT = 1 / 60, WORLD_LIMIT = 1e6, MAX_SEEK = 1200, GOLDEN = 0x6D2B79F5;
const COMMAND_WORDS = 5; // id + 1, expiry tick, origin xyz
const ticks = s => Math.round(s * 60);

// One interleaved record per slot. life is 0 in a slot without a live particle; id is the particle id plus 1.
export const STATE_LAYOUT = Object.freeze({ stride: 64, position: 0, age: 12, velocity: 16, life: 28, previous: 32, size: 44, rotation: 48, spin: 52, id: 56, alpha: 60 });
const WORDS = STATE_LAYOUT.stride / 4;
const VARYINGS = ['vPosAge', 'vVelLife', 'vPrevSize', 'vRotSpin', 'vId', 'vAlpha'];
const SHAPE = { point: 0, sphere: 1, box: 2, cone: 3, surface: 4, mesh: 0 };
const DRAWS = [2, 3, 5, 4, 4]; // random draws per shape before speed, lifetime, size, rotation and spin
const FORCE = { gravity: 0, drag: 1, wind: 2, noise: 3, turbulence: 4, attract: 5, vortex: 6 };

export const VERTEX = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec4 aPosAge; layout(location=1) in vec4 aVelLife; layout(location=2) in vec4 aPrevSize;
layout(location=3) in vec2 aRotSpin; layout(location=4) in uint aId; layout(location=5) in uvec2 aCommand; layout(location=6) in vec3 aOrigin; layout(location=7) in float aAlpha;
out vec4 vPosAge; out vec4 vVelLife; out vec4 vPrevSize; out vec2 vRotSpin; flat out uint vId; out float vAlpha;
uniform bool uAdvance, uMoved; uniform uint uTick, uSeed, uDraws; uniform int uShape, uForceCount;
uniform mat3 uWorld, uBasis, uMove; uniform vec3 uMoveFrom, uMoveTo, uExtent, uDrift; uniform float uRadius, uCone;
uniform vec2 uLife, uSpeed, uSize, uRotation, uSpin;
uniform float uBirthAlpha, uOpacity; uniform int uCurveCount; uniform vec2 uOpacityCurve[16];
uniform vec4 uForceA[${LIMITS.forces}], uForceB[${LIMITS.forces}]; uniform vec2 uForceC[${LIMITS.forces}];
const float DT = 1.0 / 60.0;
uint draw;
float rand() {
  draw += ${GOLDEN}u;
  uint t = (draw ^ (draw >> 15)) * (draw | 1u);
  t ^= t + (t ^ (t >> 7)) * (t | 61u);
  return float(t ^ (t >> 14)) * 2.3283064365386963e-10;
}
float between(vec2 r) { return r.x + (r.y - r.x) * rand(); }
// Cosine and sine of a number of turns. Drivers may be 2^-11 off with their own, which turbulence amplifies.
vec2 circle(float turns) {
  float q = floor(turns * 4.0 + 0.5), x = (turns * 4.0 - q) * 1.5707963267948966, y = x * x; int k = int(q) & 3;
  vec2 v = vec2(1.0 - y * (0.5 - y * (1.0 / 24.0 - y * (1.0 / 720.0 - y / 40320.0))), x * (1.0 - y * (1.0 / 6.0 - y * (1.0 / 120.0 - y / 5040.0))));
  if ((k & 1) == 1) v = vec2(-v.y, v.x);
  return k > 1 ? -v : v;
}
vec3 spread() {
  float q = rand() * uCone, s = sqrt(max(0.0, q * (2.0 - q)));
  return uBasis * vec3(s * circle(rand()), 1.0 - q);
}
uint cell(ivec3 p) {
  uvec3 u = uvec3(p);
  uint h = u.x * 374761393u ^ u.y * 668265263u ^ u.z * 1274126177u ^ uSeed;
  h = (h ^ (h >> 15)) * 0x2C1B3C6Du; h = (h ^ (h >> 12)) * 0x297A2D39u;
  return h ^ (h >> 15);
}
vec3 noise(vec3 p, bool curl) {
  vec3 f = floor(p), t = p - f, u = t * t * t * (t * (t * 6.0 - 15.0) + 10.0), d = 30.0 * t * t * (t - 1.0) * (t - 1.0), sum = vec3(0.0);
  for (int k = 0; k < 8; k++) {
    ivec3 o = ivec3(k & 1, (k >> 1) & 1, k >> 2); uint h = cell(ivec3(f) + o);
    vec3 n = vec3(uvec3(h, h >> 10, h >> 20) & 1023u) / 511.5 - 1.0, side = vec3(o), w = mix(1.0 - u, u, side);
    sum += curl ? cross(mix(-d, d, side) * w.yxx * w.zzy, n) : n * (w.x * w.y * w.z);
  }
  return sum;
}
float opacityAt(float age) {
  float value = uOpacityCurve[0].y;
  for (int i=1;i<16;i++) {
    if (i>=uCurveCount) break;
    vec2 a=uOpacityCurve[i-1],b=uOpacityCurve[i];
    value=mix(a.y,b.y,clamp((age-a.x)/(b.x-a.x),0.,1.));
    if(age<=b.x) break;
  }
  return clamp(value*uOpacity,0.,1.);
}
void main() {
  float alpha=aAlpha;
  vec3 p = aPosAge.xyz, v = aVelLife.xyz, q = aPrevSize.xyz; float age = aPosAge.w, life = aVelLife.w, size = aPrevSize.w; vec2 rs = aRotSpin;
  if (uMoved) { p = uMove * (p - uMoveFrom) + uMoveTo; q = uMove * (q - uMoveFrom) + uMoveTo; v = uMove * v; }
  if (aCommand.x == 0u) life = 0.0;
  else if (aCommand.x != aId) {
    draw = uSeed + (aCommand.x - 1u) * uDraws * ${GOLDEN}u;
    vec3 d; p = vec3(0.0);
    if (uShape == 1) {
      float y = rand() * 2.0 - 1.0, s = sqrt(max(0.0, (1.0 - y) * (1.0 + y))); vec2 c = s * circle(rand());
      d = uWorld * vec3(c.x, y, c.y); p = d * (uRadius * pow(rand(), 1.0 / 3.0));
    } else {
      if (uShape == 2) { float x = rand(), y = rand(), z = rand(); p = uWorld * ((vec3(x, y, z) * 2.0 - 1.0) * uExtent); }
      else if (uShape == 3) { float r = uRadius * sqrt(rand()); p = uBasis * vec3(r * circle(rand()), 0.0); }
      else if (uShape == 4) { float x = rand(), z = rand(); p = uWorld * (vec3(x * 2.0 - 1.0, 0.0, z * 2.0 - 1.0) * uExtent); }
      d = spread();
    }
    p += aOrigin; q = p; v = d * between(uSpeed); age = 0.0; life = between(uLife); size = between(uSize);
    rs.x = between(uRotation); rs.y = between(uSpin); alpha=uBirthAlpha;
  }
  if (uAdvance && life > 0.0) {
    for (int i = 0; i < uForceCount; i++) {
      vec4 a = uForceA[i], b = uForceB[i]; vec2 c = uForceC[i]; int type = int(c.x);
      if (type == 0) v += a.xyz;
      else if (type == 1) v *= a.w;
      else if (type == 2) v += (a.xyz - v) * a.w;
      else if (type <= 4) v += noise(p * c.y + uDrift, type == 4) * a.w;
      else {
        vec3 r = type == 5 ? b.xyz - p : cross(a.xyz, p - b.xyz); float l = length(r);
        if (l < b.w && l >= 1e-6) v += r * (a.w * (1.0 - l / b.w) / l);
      }
    }
    age += DT; if(uCurveCount>0) alpha=opacityAt(min(1.,age/life)); q = p; p += v * DT; rs.x += rs.y * DT;
    if (uTick >= aCommand.y || !(abs(p.x) + abs(p.y) + abs(p.z) < ${WORLD_LIMIT.toFixed(1)})) life = 0.0;
  }
  vPosAge = vec4(p, age); vVelLife = vec4(v, life); vPrevSize = vec4(q, size); vRotSpin = rs; vId = aCommand.x == 0u ? aId : aCommand.x; vAlpha=alpha;
}`;
const FRAGMENT = '#version 300 es\nprecision highp float; out vec4 c; void main() { c = vec4(0.0); }';

export function buildProgram(gl, vertex, varyings) {
  const program = gl.createProgram(), shaders = [];
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const s = gl.createShader(type);
      shaders.push(s);
      gl.shaderSource(s, source); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Particle shader: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(program, s);
    }
    gl.transformFeedbackVaryings(program, varyings, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Particle program: ${gl.getProgramInfoLog(program)}`);
    return program;
  } catch (e) { gl.deleteProgram(program); throw e; } finally { for (const s of shaders) gl.deleteShader(s); }
}
// The context is shared with three.js, which caches its bindings: put back what a pass changes.
export function preserveState(gl, work) {
  const program = gl.getParameter(gl.CURRENT_PROGRAM), vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING), array = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  const feedback = gl.getParameter(gl.TRANSFORM_FEEDBACK_BINDING), discard = gl.isEnabled(gl.RASTERIZER_DISCARD);
  try { return work(); } finally {
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, array);
    // A disposed material's program lives only while current; it is gone once work() switched, and rebinding it is a GL error.
    gl.useProgram(program && gl.isProgram(program) ? program : null);
    if (discard) gl.enable(gl.RASTERIZER_DISCARD); else gl.disable(gl.RASTERIZER_DISCARD);
  }
}
export function runFeedback(gl, feedback, target, count) {
  // A render pass may have left the output buffer bound as ARRAY_BUFFER.
  // WebGL forbids simultaneous transform feedback and ordinary buffer bindings.
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, target);
  gl.enable(gl.RASTERIZER_DISCARD);
  gl.beginTransformFeedback(gl.POINTS);
  gl.drawArrays(gl.POINTS, 0, count);
  gl.endTransformFeedback();
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
}
export function readBuffer(gl, buffer, out) {
  gl.bindBuffer(gl.COPY_READ_BUFFER, buffer);
  gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, out);
  gl.bindBuffer(gl.COPY_READ_BUFFER, null);
}
// A tiny known job: drivers can compile a shader and still get integer hashing or feedback wrong.
export const PROBE = {
  vertex: `#version 300 es
precision highp float; precision highp int; flat out uint vOut;
void main() { uint a = uint(gl_VertexID) + ${GOLDEN}u, t = (a ^ (a >> 15)) * (a | 1u); vOut = t ^ (t >> 14); gl_Position = vec4(0.0); }`,
  varyings: ['vOut'],
  expected: Uint32Array.from({ length: 4 }, (_, i) => { const a = (i + GOLDEN) >>> 0, t = Math.imul(a ^ (a >>> 15), a | 1); return t ^ (t >>> 14); })
};

// Row-major 3x3 helpers; Euler XYZ matches vfx-sim.mjs and three.js.
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mul = (a, b) => IDENTITY.map((_, i) => { const r = i - i % 3, c = i % 3; return a[r] * b[c] + a[r + 1] * b[c + 3] + a[r + 2] * b[c + 6]; });
const turn = (m, v) => [0, 3, 6].map(r => m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]);
const transpose = m => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const euler = ([x, y, z]) => {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
};
const place = (position, rotation) => ({ position, rotation, m: euler(rotation), t: position });
const compose = (a, b) => ({ m: mul(a.m, b.m), t: turn(a.m, b.t).map((x, k) => x + a.t[k]) });
const moved = (p, position, rotation) => place(vec(position, p.position, 'position').slice(), vec(rotation, p.rotation, 'rotation').slice());
const same = (a, b) => a.position.every((x, k) => x === b.position[k]) && a.rotation.every((x, k) => x === b.rotation[k]);
const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const zero = v => v.every(x => !x);
const nameHash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const randomAt = a => { // one draw of the contract rng() from its internal state
  let t = Math.imul(a ^ (a >>> 15), a | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// Ages as a Float32Array pool accumulates them, so expiry falls on the same tick as on the CPU.
const AGES = new Float32Array(7300);
for (let i = 1; i < AGES.length; i++) AGES[i] = AGES[i - 1] + DT;
const lifeTicks = life => {
  const end = Math.fround(life) - 1e-4;
  let n = Math.max(1, Math.floor(end * 60) - 2);
  while (n < AGES.length - 1 && AGES[n] < end) n++;
  return n;
};

// Strict lowering of the preset's stateless age-opacity graph. Any other
// topology, value mode, trigger, or subgraph stays on the CPU.
export function primaryOpacityGraph(graph, parameters) {
  if (!graph) return null;
  try {
    const g = normalizeGraph(graph), nodes = g.nodes, edges = g.edges;
    if (Object.keys(g.subgraphs).length || nodes.length!==5 || edges.length!==4) return null;
    const get=type=>nodes.find(n=>n.type===type), p=get('particle'), c=get('curve'), v=get('parameter'), m=get('math'), a=get('setAlpha');
    if(!p||!c||!v||!m||!a||m.params.op!=='multiply'||a.params.stage!=='update'||a.params.mode!=='set'||a.params.when===false||v.params.type!=='float'||!Array.isArray(c.params.points))return null;
    const edge=(from,port,to,input)=>edges.some(e=>e.from[0]===from.id&&e.from[1]===port&&e.to[0]===to.id&&e.to[1]===input);
    if(!edge(p,'age01',c,'t')||!edge(c,'out',m,'a')||!edge(v,'out',m,'b')||!edge(m,'out',a,'value'))return null;
    if(c.params.points.length>16 || c.params.points.some((p,i)=>p[1]<0||p[1]>1||!Number.isFinite(p[0])||(i&&Math.fround(p[0])<=Math.fround(c.params.points[i-1][0])))) return null;
    const spec=exposedParameters(g)[0], declared=parameters.find(x=>x.id===spec.name);
    if(!declared || declared.type!=='float'||spec.min!==0||spec.max!==1||declared.min!==0||declared.max!==1)return null;
    const value=checkValue(spec,declared.value??declared.default,spec.name), plan=compileGraph(g,{[spec.name]:value});
    return {name:spec.name,spec,value,plan,points:c.params.points,uniform:new Float32Array(c.params.points.flat())};
  }catch{return null;}
}

// asset must be normalized and free of unsupported features (see vfx-gpu.mjs). Throws if GPU memory or the shader fails.
export function createGpuSimulation(asset, { gl, maxSubsteps = 8, budget = LIMITS.total }) {
  for (const [v, name] of [[budget, 'particle budget'], [maxSubsteps, 'substep limit']]) {
    if (!Number.isInteger(v) || v < 1) throw new RangeError(`Invalid ${name}.`);
  }
  let root = place([0, 0, 0], [0, 0, 0]), tick = 0, spare = 0, tainted = false, disposed = false, dry = false, passes = 0, readbacks = 0;
  const made = [], own = (kind, thing) => { made.push([kind, thing]); return thing; };
  const release = () => { for (const [kind, thing] of made.splice(0)) gl[`delete${kind}`](thing); };
  const uniforms = {};
  let program, feedback;

  const emitters = asset.emitters.map(def => {
    const seed = (Math.imul(asset.seed, 0x9E3779B1) ^ Math.imul(def.seed, 0x85EBCA6B) ^ nameHash(def.id)) >>> 0, max = def.max;
    const pool = createPool(max), command = new Uint32Array(max * COMMAND_WORDS), shape = SHAPE[def.shape.type];
    const e = { def, pool, seed, max, shape, opacity: primaryOpacityGraph(def.graph,asset.parameters), draws: DRAWS[shape] + 5, command, origin: new Float32Array(command.buffer), read: 0, count: null, last: null,
      state: [], vao: [], commands: null, expiry: new Map(), free: null, live: 0, high: 0, lo: Infinity, hi: 0, idle: true, stale: false, shown: 0, movedFrom: null, scratch: null,
      local: place(def.transform.position, def.transform.rotation), delay: ticks(def.delay), length: Math.max(1, ticks(def.duration)) };
    e.bursts = def.spawn.bursts.map(b => ({ tick: Math.min(e.length - 1, ticks(b.time)), count: b.count }));
    e.world = compose(root, e.local);
    const d = unit(def.shape.direction), u = unit(cross(d, Math.abs(d[1]) < .9 ? [0, 1, 0] : [1, 0, 0]));
    e.basis = transpose([...u, ...cross(d, u), ...d]);
    for (let i = 0; i < max; i++) pool.color.set([...def.init.color, def.init.alpha], i * 4);
    // Reading count brings the pool up to date, so consumers may keep the pool object but must read count first.
    Object.defineProperty(pool, 'count', { get() { refresh(e); return e.shown; } });
    return e;
  });
  const byId = new Map(emitters.map(e => [e.def.id, e]));
  // Expose only pure inspection and route mutations through the simulation,
  // so the GPU uniform, all matching plans, and fallback asset remain coherent.
  for(const e of emitters)if(e.opacity)e.graphView=Object.freeze({
    inspect:(...args)=>e.opacity.plan.inspect(...args),
    material:null,
    setParameter:(name,value)=>name===e.opacity.name ? Boolean(changeParameter(name,value)) : false
  });
  const effectTicks = Math.max(1, ticks(asset.duration));
  const period = emitters.reduce((n, e) => (e.def.loop ? n : Math.max(n, e.delay + e.length)), effectTicks);
  const longest = Math.max(1, ...emitters.map(e => lifeTicks(e.def.init.lifetime[1])));

  try {
    preserveState(gl, () => {
      program = own('Program', buildProgram(gl, VERTEX, VARYINGS));
      for (const name of VERTEX.matchAll(/uniform \w+ ([^;]+);/g)) for (const n of name[1].split(',')) {
        const key = n.trim().replace(/\[.*/, '');
        uniforms[key] = gl.getUniformLocation(program, key);
      }
      feedback = own('TransformFeedback', gl.createTransformFeedback());
      for (const e of emitters) {
        e.commands = own('Buffer', gl.createBuffer());
        gl.bindBuffer(gl.ARRAY_BUFFER, e.commands); gl.bufferData(gl.ARRAY_BUFFER, e.command.byteLength, gl.DYNAMIC_DRAW);
        for (let side = 0; side < 2; side++) {
          e.state[side] = own('Buffer', gl.createBuffer());
          e.vao[side] = own('VertexArray', gl.createVertexArray());
          gl.bindVertexArray(e.vao[side]);
          gl.bindBuffer(gl.ARRAY_BUFFER, e.state[side]); gl.bufferData(gl.ARRAY_BUFFER, e.max * STATE_LAYOUT.stride, gl.DYNAMIC_COPY);
          [[4, 0], [4, 16], [4, 32], [2, 48]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, STATE_LAYOUT.stride, at); });
          gl.enableVertexAttribArray(4); gl.vertexAttribIPointer(4, 1, gl.UNSIGNED_INT, STATE_LAYOUT.stride, STATE_LAYOUT.id);
          gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7,1,gl.FLOAT,false,STATE_LAYOUT.stride,STATE_LAYOUT.alpha);
          gl.bindBuffer(gl.ARRAY_BUFFER, e.commands);
          gl.enableVertexAttribArray(5); gl.vertexAttribIPointer(5, 2, gl.UNSIGNED_INT, COMMAND_WORDS * 4, 0);
          gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 3, gl.FLOAT, false, COMMAND_WORDS * 4, 8);
        }
      }
      const error = gl.getError();
      if (error) throw new Error(`GL error ${error} while allocating particle buffers.`);
    });
  } catch (error) { release(); throw error; }

  function forceUniforms(e) {
    const forces = e.def.forces, a = new Float32Array(LIMITS.forces * 4), b = new Float32Array(LIMITS.forces * 4), c = new Float32Array(LIMITS.forces * 2);
    const frame = e.def.space === 'local' ? e.world : root;
    forces.forEach((f, i) => {
      const { type, vector, strength } = f;
      if (type === 'gravity') a.set((zero(vector) ? [0, -9.81, 0] : vector).map(x => x * strength * DT), i * 4);
      else if (type === 'drag') a[i * 4 + 3] = Math.exp(-Math.max(0, strength) * DT);
      else if (type === 'wind') a.set([...vector, 1 - Math.exp(-Math.max(0, strength) * DT)], i * 4);
      else a.set([...(type === 'vortex' ? unit(turn(frame.m, zero(vector) ? [0, 1, 0] : vector)) : [0, 0, 0]), strength * DT], i * 4);
      b.set([...turn(frame.m, f.position).map((x, k) => x + frame.t[k]), f.radius], i * 4);
      c.set([FORCE[type], f.scale], i * 2);
    });
    gl.uniform4fv(uniforms.uForceA, a); gl.uniform4fv(uniforms.uForceB, b); gl.uniform2fv(uniforms.uForceC, c);
  }
  // Applies pending movement and spawns, then one tick when advancing.
  function pass(e, advance) {
    if (!e.high) { e.movedFrom = null; return; }
    const { def: { shape, init, forces }, world, movedFrom } = e, u = uniforms;
    preserveState(gl, () => {
      if (e.lo < e.hi) {
        gl.bindBuffer(gl.ARRAY_BUFFER, e.commands);
        gl.bufferSubData(gl.ARRAY_BUFFER, e.lo * COMMAND_WORDS * 4, e.command, e.lo * COMMAND_WORDS, (e.hi - e.lo) * COMMAND_WORDS);
      }
      gl.useProgram(program);
      gl.uniform1i(u.uAdvance, advance ? 1 : 0); gl.uniform1i(u.uMoved, movedFrom ? 1 : 0);
      gl.uniform1ui(u.uTick, tick); gl.uniform1ui(u.uSeed, e.seed); gl.uniform1ui(u.uDraws, e.draws);
      gl.uniform1i(u.uShape, e.shape); gl.uniform1i(u.uForceCount, forces.length);
      gl.uniformMatrix3fv(u.uWorld, true, world.m); gl.uniformMatrix3fv(u.uBasis, true, mul(world.m, e.basis));
      if (movedFrom) {
        gl.uniformMatrix3fv(u.uMove, true, mul(world.m, transpose(movedFrom.m)));
        gl.uniform3fv(u.uMoveFrom, movedFrom.t); gl.uniform3fv(u.uMoveTo, world.t);
      }
      gl.uniform3fv(u.uExtent, shape.extent); gl.uniform1f(u.uRadius, shape.radius); gl.uniform1f(u.uCone, 2 * Math.sin(shape.angle / 2) ** 2);
      gl.uniform3f(u.uDrift, tick * DT * .31, tick * DT * .43, tick * DT * .37);
      gl.uniform2fv(u.uLife, init.lifetime); gl.uniform2fv(u.uSpeed, init.speed); gl.uniform2fv(u.uSize, init.size);
      gl.uniform2fv(u.uRotation, init.rotation); gl.uniform2fv(u.uSpin, init.spin);
      gl.uniform1f(u.uBirthAlpha,init.alpha); gl.uniform1f(u.uOpacity,e.opacity?.value??1); gl.uniform1i(u.uCurveCount,e.opacity?.points.length??0);
      if(e.opacity)gl.uniform2fv(u.uOpacityCurve,e.opacity.uniform);
      if (forces.length) forceUniforms(e);
      gl.bindVertexArray(e.vao[e.read]);
      runFeedback(gl, feedback, e.state[1 - e.read], e.high);
    });
    e.read = 1 - e.read; e.lo = Infinity; e.hi = 0; e.movedFrom = null; e.stale = true; e.idle = !e.live; passes++;
  }
  const flush = e => { if (e.lo < e.hi || e.movedFrom) pass(e, false); };
  // shortcut: this read waits for the GPU; draw from emitters[i].gpu instead when the renderer can.
  function refresh(e) {
    if (disposed || gl.isContextLost()) { e.shown = 0; return; }
    flush(e);
    if (!e.stale) return;
    e.stale = false; e.shown = 0;
    if (!e.live) return;
    e.scratch ??= new Uint32Array(e.max * WORDS);
    const u = e.scratch.subarray(0, e.high * WORDS), f = new Float32Array(u.buffer, 0, u.length), p = e.pool;
    readBuffer(gl, e.state[e.read], u);
    readbacks++;
    let i = 0;
    for (let o = 0; o < u.length; o += WORDS) {
      if (!(f[o + 7] > 0)) continue;
      for (let k = 0; k < 3; k++) { p.position[i * 3 + k] = f[o + k]; p.velocity[i * 3 + k] = f[o + 4 + k]; p.previous[i * 3 + k] = f[o + 8 + k]; }
      p.age[i] = f[o + 3]; p.life[i] = f[o + 7]; p.size[i] = f[o + 11]; p.rotation[i] = f[o + 12]; p.spin[i] = f[o + 13]; p.id[i] = u[o + 14] - 1; p.color[i*4+3]=f[o+15];
      i++;
    }
    e.shown = i;
  }

  const live = () => emitters.reduce((n, e) => n + e.live, 0);
  function spawn(e, n, from, to) {
    const fit = Math.max(0, Math.min(n, e.max - e.live, budget - live())), [low, high] = e.def.init.lifetime;
    e.count.dropped += n - fit; e.count.spawned += fit;
    for (let s = 1; s <= fit; s++) {
      const slot = e.free.pop() ?? e.high++, id = e.count.id++, o = slot * COMMAND_WORDS;
      const life = low + (high - low) * randomAt((e.seed + Math.imul(id * e.draws + e.draws - 3, GOLDEN)) >>> 0), end = tick + lifeTicks(life) - 1;
      e.command[o] = id + 1; e.command[o + 1] = end;
      for (let k = 0; k < 3; k++) e.origin[o + 2 + k] = from[k] + (to[k] - from[k]) * s / fit;
      const ending = e.expiry.get(end);
      if (ending) ending.push(slot); else e.expiry.set(end, [slot]);
      e.lo = Math.min(e.lo, slot); e.hi = Math.max(e.hi, slot + 1);
    }
    e.live += fit;
    if (fit) e.idle = false;
    return fit;
  }
  function phase(e) {
    if (e.def.loop) return tick < e.delay || (!asset.loop && tick >= effectTicks) ? -1 : (tick - e.delay) % e.length;
    const t = (asset.loop ? tick % period : tick) - e.delay;
    return t < e.length ? Math.max(-1, t) : -1;
  }
  function emit(e) {
    const to = e.world.t, from = e.def.space === 'local' ? to : e.last, c = e.count, at = phase(e), { rate, perMetre } = e.def.spawn;
    if (at >= 0) {
      c.rate += rate * DT;
      c.distance += perMetre * Math.hypot(to[0] - e.last[0], to[1] - e.last[1], to[2] - e.last[2]);
      for (const key of ['rate', 'distance']) {
        const n = Math.floor(c[key] + 1e-6);
        if (n > 0) { c[key] -= n; spawn(e, n, from, to); }
      }
      for (const b of e.bursts) if (b.tick === at) spawn(e, b.count, to, to);
    }
    e.last = to;
  }
  function tickOnce() {
    const active = emitters.filter(e => e.def.enabled);
    const first = Math.imul(tick, 0x9E3779B1) >>> 16; // same order as vfx-sim.mjs, so a full shared budget is split alike
    active.forEach((_, k) => emit(active[(k + first) % active.length]));
    for (const e of active) {
      const ending = e.expiry.get(tick);
      if (ending) {
        e.expiry.delete(tick); e.live -= ending.length;
        for (const slot of ending) { e.command[slot * COMMAND_WORDS] = 0; e.free.push(slot); }
      }
      if (!dry && !e.idle) pass(e, true);
    }
    tick++;
  }
  function relocate(list) {
    if (tick) tainted = true;
    for (const e of list) {
      if (e.lo < e.hi) pass(e, false); // triggered particles belong to the old placement
      const old = e.world;
      e.world = compose(root, e.local);
      if (!tick) e.last = e.world.t;
      if (e.def.space === 'local' && e.live) e.movedFrom ??= old;
    }
  }
  function rewind() {
    tick = 0; tainted = false;
    for (const e of emitters) {
      // Fresh storage is zeroed by WebGL, which clears ids left from the last run.
      if (e.high) preserveState(gl, () => { for (const b of e.state) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, e.max * STATE_LAYOUT.stride, gl.DYNAMIC_COPY); } });
      e.opacity?.plan.reset(); e.command.fill(0); e.expiry.clear(); e.free = []; e.live = e.high = e.shown = e.hi = 0; e.lo = Infinity; e.idle = true; e.stale = false; e.movedFrom = null;
      e.count = { id: 0, rate: 0, distance: 0, spawned: 0, dropped: 0 }; e.last = e.world.t;
    }
  }
  const alive = () => { if (disposed) throw new Error('This simulation is disposed.'); };
  function changeParameter(name,value) {
    alive();
    const found=emitters.filter(e=>e.opacity?.name===name),declared=asset.parameters.find(p=>p.id===name);
    if(!found.length&&!declared)throw new RangeError('Unknown parameter.');
    if(value===undefined||value===null)throw new RangeError('Invalid parameter value.');
    const values=found.map(e=>checkValue(e.opacity.spec,value,name));
    if(declared)checkValue(declared,value,name);
    found.forEach((e,i)=>{e.opacity.plan.setParameter(name,values[i]);e.opacity.value=values[i];});
    if(declared)declared.value=value;
    tainted=true;return found.length;
  }
  rewind();

  return {
    emitters: emitters.map(e => ({ def: e.def, pool: e.pool,
      get origin() { return [...e.world.t]; }, get plan(){return e.graphView??null;},
      // For a renderer that draws straight from GPU memory: read again after every step, the buffers swap.
      get gpu() { flush(e); return { buffer: e.state[e.read], layout: STATE_LAYOUT, slots: e.high, live: e.live }; },
      setTransform(position, rotation) {
        const next = moved(e.local, position, rotation);
        if (same(next, e.local)) return;
        e.local = next; relocate([e]);
      } })),
    get time() { return tick * DT; },
    // Seconds after which the schedule repeats (looping effects) or nothing is left alive (one-shot effects).
    get horizon() { return (asset.loop ? period : period + longest) * DT; },
    placement: () => ({ root, locals: emitters.map(e => e.local) }),
    step(dt) {
      alive();
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid particle step.');
      spare += dt;
      let n = Math.floor(spare / DT + 1e-6);
      spare = Math.max(0, spare - n * DT);
      n = Math.min(n, maxSubsteps);
      for (let i = 0; i < n; i++) tickOnce();
      return n;
    },
    seek(t) {
      alive();
      if (!Number.isFinite(t) || t < 0 || t > MAX_SEEK) throw new RangeError('Invalid seek time.');
      const goal = ticks(t), visible = goal - longest - 1;
      if (tainted || goal < tick) rewind();
      if (tick < visible) { // nothing born before this is alive at the goal: only its bookkeeping runs
        for (const e of emitters) flush(e);
        dry = true;
        while (tick < visible) tickOnce();
        dry = false;
        for (const e of emitters) { e.lo = 0; e.hi = e.high; e.idle = !e.high; }
      }
      while (tick < goal) tickOnce();
      spare = 0;
    },
    reset() { alive(); rewind(); spare = 0; },
    setTransform(position, rotation) {
      alive();
      const next = moved(root, position, rotation);
      if (same(next, root)) return;
      root = next; relocate(emitters);
    },
    trigger(id, count = 1, position) {
      alive();
      const e = byId.get(id);
      if (!e) throw new RangeError('Unknown emitter.');
      if (!Number.isInteger(count) || count < 1 || count > LIMITS.perEmitter) throw new RangeError('Invalid trigger count.');
      const at = position == null ? e.world.t : vec(position, [0, 0, 0], 'trigger position');
      if (!e.def.enabled) return 0;
      if (e.movedFrom) pass(e, false); // or the movement would also carry the new particles
      tainted = true;
      return spawn(e, count, at, at);
    },
    setParameter: changeParameter,
    drainEvents: () => [], // birth and death positions stay on the GPU; effects that link events use the CPU
    stats() {
      const sum = key => emitters.reduce((n, e) => n + e.count[key], 0);
      return { live: live(), capacity: emitters.reduce((n, e) => n + e.max, 0), budget, spawned: sum('spawned'), dropped: sum('dropped'), eventsDropped: 0, passes, readbacks,
        gpuBytes: emitters.reduce((n, e) => n + e.max * (STATE_LAYOUT.stride * 2 + COMMAND_WORDS * 4), 0),
        emitters: emitters.map(e => ({ id: e.def.id, live: e.live, spawned: e.count.spawned, dropped: e.count.dropped })) };
    },
    dispose() { if (!disposed) { disposed = true; release(); } }
  };
}
