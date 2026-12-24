// Fake WebGL2 context: records every call so tests can inspect it, or replay it on a real driver (gap8-gpu-replay.py).
import { PROBE } from '../app/src/main/assets/js/vfx-gpu-sim.mjs';

export function fakeGl({ probe = PROBE.expected, compiles = true, links = true, parameters = {}, error = 0 } = {}) {
  const calls = [], handlers = {}, made = [];
  let next = 1, lost = false, currentProgram = null;
  const params = { MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS: 64, MAX_VERTEX_ATTRIBS: 16, MAX_VERTEX_UNIFORM_VECTORS: 256, RENDERER: 'Mali-G52', ...parameters };
  const names = new Map(), ids = new Map();
  // Fractions, so that no real argument can be mistaken for a constant.
  const constant = name => { if (!ids.has(name)) { const n = 1e6 + ids.size + .5; ids.set(name, n); names.set(n, name); } return ids.get(name); };
  const own = {
    calls, made, names,
    canvas: { addEventListener: (t, f) => { handlers[t] = f; }, removeEventListener: t => { delete handlers[t]; } },
    handlers, onRead: null,
    lose(event = true) { lost = true; if (event) handlers.webglcontextlost?.({}); },
    isContextLost: () => lost,
    getExtension: () => null,
    getParameter: p => (names.get(p) === 'CURRENT_PROGRAM' ? currentProgram : params[names.get(p)] ?? null),
    isEnabled: () => false,
    getError: () => error,
    getShaderParameter: () => compiles, getProgramParameter: () => links,
    getShaderInfoLog: () => 'bad shader', getProgramInfoLog: () => 'bad link',
    isProgram: p => p?.gone !== true,
    useProgram: p => { currentProgram = p; calls.push(['useProgram', p]); },
    getBufferSubData: (target, offset, out) => {
      calls.push(['getBufferSubData', target, offset, out.byteLength]);
      if (own.probing !== false && out.length === PROBE.expected.length) out.set(probe); else own.onRead?.(out);
    }
  };
  return new Proxy(own, { get(o, key) {
    if (key in o || typeof key !== 'string') return o[key];
    if (/^[A-Z0-9_]+$/.test(key)) return constant(key);
    return (...args) => {
      const copy = args.map(a => (ArrayBuffer.isView(a) ? a.slice() : a));
      if (/^create|^getUniformLocation/.test(key)) { const h = { $: next++ }; made.push([key, h]); calls.push([key, ...copy, h]); return h; }
      calls.push([key, ...copy]);
      return undefined;
    };
  }, set(o, key, value) { o[key] = value; return true; } });
}
// JSON for the replay tool: constants by name, typed arrays as base64.
export const serialize = gl => JSON.stringify(gl.calls.map(c => c.map(a => (typeof a === 'number' && gl.names.has(a) ? { c: gl.names.get(a) }
  : ArrayBuffer.isView(a) ? { b: Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64'), n: a.length } : a ?? null))));
