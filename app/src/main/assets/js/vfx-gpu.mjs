// Chooses the GPU or CPU particle simulation, says why, and moves to the CPU when the GL context is lost (G8.08).
import { normalizeAsset } from './vfx-contract.mjs';
import { createGpuSimulation, buildProgram, preserveState, runFeedback, readBuffer, PROBE } from './vfx-gpu-sim.mjs';

// shortcut: a guess, not a measurement. Calibrate on a Mali-G52, where pool readback may cost more than a small CPU step.
export const AUTO_MIN_PARTICLES = 4096;
const CATCH_UP = 10; // seconds replayed at most, plus one loop, after a lost context
const NEEDED = { MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS: [15, 'transform feedback components'], MAX_VERTEX_ATTRIBS: [7, 'vertex attributes'], MAX_VERTEX_UNIFORM_VECTORS: [80, 'vertex uniforms'] };

export function detectCapabilities(gl) {
  const out = { supported: false, reason: '', webgl2: false, renderer: '', software: false };
  const no = reason => ({ ...out, reason });
  if (typeof gl?.beginTransformFeedback !== 'function') return no('WebGL2 is not available.');
  out.webgl2 = true;
  if (gl.isContextLost()) return no('The GL context is lost.');
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  out.renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  out.software = /swiftshader|llvmpipe|software|basic render/i.test(out.renderer);
  for (const [name, [least, label]] of Object.entries(NEEDED)) if (!(gl.getParameter(gl[name]) >= least)) return no(`Too few ${label}.`);
  try {
    const result = preserveState(gl, () => probe(gl));
    if (!result.every((x, i) => x === PROBE.expected[i])) return no('The GPU returned a wrong transform feedback result.');
  } catch (e) { return no(e.message); }
  return { ...out, supported: true, reason: 'Transform feedback works.' };
}
function probe(gl) {
  const program = buildProgram(gl, PROBE.vertex, PROBE.varyings), buffer = gl.createBuffer(), vao = gl.createVertexArray(), feedback = gl.createTransformFeedback();
  const out = new Uint32Array(PROBE.expected.length);
  try {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, out.byteLength, gl.STREAM_READ); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.useProgram(program); gl.bindVertexArray(vao);
    runFeedback(gl, feedback, buffer, out.length);
    readBuffer(gl, buffer, out);
    return out;
  } finally { gl.deleteProgram(program); gl.deleteBuffer(buffer); gl.deleteVertexArray(vao); gl.deleteTransformFeedback(feedback); }
}

// Names the first feature that needs the CPU, or returns null. asset must be normalized.
export function unsupportedFeature(asset) {
  for (const e of asset.emitters) {
    const why = e.graph ? 'a particle graph' : e.collision.enabled ? 'collision' : e.interaction.enabled ? 'particle interaction' : e.links.length ? 'linked emitters'
      : e.forces.some(f => f.type === 'field') ? 'a vector field' : ['surface', 'mesh'].includes(e.shape.type) && e.shape.points.length ? 'a shape made of triangles' : '';
    if (why) return `Emitter "${e.id}" uses ${why}, which runs on the CPU.`;
  }
  return null;
}

// Returns the simulation interface plus kind and reason. Remaining options go to createSimulation when the CPU runs.
export function createBackend(input, { gl, createSimulation, preferred = 'auto', ...options } = {}) {
  if (!['auto', 'gpu', 'cpu'].includes(preferred)) throw new RangeError('Invalid preferred backend.');
  const asset = normalizeAsset(input);
  let kind = 'cpu', active = null, offset = 0, lost = false;
  let reason = preferred === 'cpu' ? 'CPU was requested.' : unsupportedFeature(asset) ?? '';
  const size = asset.emitters.reduce((n, e) => n + (e.enabled ? e.max : 0), 0);
  if (!reason && preferred === 'auto' && size < AUTO_MIN_PARTICLES) reason = `Small effect (${size} particles at most): the CPU is enough.`;
  if (!reason) {
    const caps = detectCapabilities(gl);
    if (!caps.supported) reason = caps.reason;
    else if (preferred === 'auto' && caps.software) reason = `This device draws in software (${caps.renderer}).`;
    else try {
      active = createGpuSimulation(asset, { gl, maxSubsteps: options.maxSubsteps, budget: options.budget });
      kind = 'gpu'; reason = `Transform feedback on ${caps.renderer || 'this GPU'}.`;
    } catch (e) { reason = e.message; }
  }
  active ??= createSimulation(asset, options);

  const onLost = () => { lost = true; };
  if (kind === 'gpu') gl.canvas?.addEventListener?.('webglcontextlost', onLost);
  const unlisten = () => gl?.canvas?.removeEventListener?.('webglcontextlost', onLost);
  // Every access goes through here, so a loss is noticed even before its event arrives.
  function sim() {
    if (kind !== 'gpu' || !(lost || gl.isContextLost())) return active;
    const gpu = active, { root, locals } = gpu.placement(), time = gpu.time, loop = gpu.horizon;
    unlisten(); gpu.dispose();
    active = createSimulation(asset, options);
    active.setTransform?.(root.position, root.rotation);
    locals.forEach((l, k) => active.emitters[k].setTransform(l.position, l.rotation));
    const limit = asset.loop ? CATCH_UP : loop;
    active.seek(time <= limit ? time : asset.loop ? limit + (time - limit) % loop : limit);
    active.drainEvents();
    offset = time - active.time;
    kind = 'cpu'; reason = 'The GL context was lost; continuing on the CPU.';
    return active;
  }
  return {
    get kind() { sim(); return kind; },
    get reason() { sim(); return reason; },
    get time() { return sim().time + offset; },
    // Read pool from here every frame: it is another object after a fallback. gpu is null on the CPU.
    emitters: asset.emitters.map((_, k) => ({
      get def() { return sim().emitters[k].def; }, get pool() { return sim().emitters[k].pool; }, get gpu() { return sim().emitters[k].gpu ?? null; },
      setTransform: (...t) => sim().emitters[k].setTransform(...t)
    })),
    step: dt => sim().step(dt),
    seek(t) { sim().seek(t); offset = 0; },
    reset() { sim().reset(); offset = 0; },
    setTransform: (...t) => sim().setTransform(...t),
    trigger: (...t) => sim().trigger(...t),
    drainEvents: () => sim().drainEvents(),
    stats: () => ({ ...sim().stats(), kind, reason }),
    dispose() { unlisten(); active.dispose(); }
  };
}
