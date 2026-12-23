// Runs the real shaders on a real OpenGL ES 3 driver (software Mesa where that is what the machine has) and compares each
// particle with the CPU simulation. Skipped without Xvfb, libGL and python3, or before vfx-sim.mjs is merged (GAP8_SIM=path overrides).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBackend } from '../app/src/main/assets/js/vfx-gpu.mjs';
import { STATE_LAYOUT, PROBE } from '../app/src/main/assets/js/vfx-gpu-sim.mjs';
import { fakeGl, serialize } from './gap8-gpu-fake-gl.mjs';

const simPath = process.env.GAP8_SIM ?? fileURLToPath(new URL('../app/src/main/assets/js/vfx-sim.mjs', import.meta.url));
const has = c => spawnSync('which', [c]).status === 0;
const skip = !existsSync(simPath) ? 'vfx-sim.mjs is not here yet' : !has('Xvfb') || !has('python3') ? 'needs Xvfb and python3' : false;
const { createSimulation } = skip ? {} : await import(pathToFileURL(simPath));

function onDriver(gl) {
  const dir = mkdtempSync(join(tmpdir(), 'gap8-gpu-'));
  try {
    writeFileSync(join(dir, 'calls.json'), serialize(gl));
    const run = spawnSync('python3', [fileURLToPath(new URL('gap8-gpu-replay.py', import.meta.url)), join(dir, 'calls.json')], { maxBuffer: 1 << 28, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout);
    return { ...out, reads: out.reads.map(b => { const bytes = Uint8Array.from(Buffer.from(b, 'base64')); return new Uint32Array(bytes.buffer); }) };
  } finally { rmSync(dir, { recursive: true }); }
}
const words = STATE_LAYOUT.stride / 4;
const particles = state => {
  const f = new Float32Array(state.buffer), out = new Map();
  for (let o = 0; o < state.length; o += words) if (f[o + 7] > 0) out.set(state[o + 14] - 1, { position: [...f.slice(o, o + 3)], age: [f[o + 3]], velocity: [...f.slice(o + 4, o + 7)],
    life: [f[o + 7]], previous: [...f.slice(o + 8, o + 11)], size: [f[o + 11]], rotation: [f[o + 12]], spin: [f[o + 13]] });
  return out;
};
const init = { lifetime: [.4, 1.2], speed: [1, 3], size: [.1, .3], rotation: [-1, 1], spin: [-2, 2] };
const play = (e, act = s => { for (let i = 0; i < 90; i++) s.step(1 / 60); }, tolerance = 2e-4, asset = {}) => ({ e: { init, spawn: { rate: 300, bursts: [{ time: .2, count: 40 }] }, ...e }, act, tolerance, asset });
const spin = s => { for (let i = 0; i < 60; i++) { s.emitters[0].setTransform([Math.sin(i / 9), i / 60, 0], [i / 20, i / 15, .3]); if (i === 30) s.setTransform([1, 0, 0], [0, .5, 0]); s.step(1 / 60); } };
const shape = type => ({ type, radius: .7, extent: [.5, .3, .9], angle: .6, direction: [1, 2, .5] });
const place = { transform: { position: [.5, 1, -2], rotation: [.4, -.7, 1.1] } };
const cases = {
  ...Object.fromEntries(['point', 'sphere', 'box', 'cone', 'surface', 'mesh'].map(t => [`${t} shape`, play({ shape: shape(t), ...place })])),
  'gravity, drag and wind': play({ forces: [{ type: 'gravity' }, { type: 'drag', strength: .8 }, { type: 'wind', vector: [3, 0, 1], strength: .5 }] }),
  'attract and vortex': play({ shape: shape('sphere'), forces: [{ type: 'attract', position: [1, 1, 0], strength: 6 }, { type: 'vortex', vector: [0, 2, 1], strength: -4 }] }, undefined, 2e-3),
  noise: play({ shape: shape('box'), forces: [{ type: 'noise', strength: 5, scale: 2 }] }, undefined, 2e-3),
  turbulence: play({ shape: shape('box'), forces: [{ type: 'turbulence', strength: 3, scale: 1.5 }] }, undefined, 2e-3),
  'moving world emitter': play({ spawn: { rate: 60, perMetre: 40 } }, spin),
  'moving local emitter with local forces': play({ space: 'local', shape: shape('cone'), forces: [{ type: 'attract', position: [1, 0, 0] }, { type: 'vortex' }] }, spin, 2e-3),
  'triggers between moves': play({ space: 'local', spawn: { rate: 0 } }, s => {
    for (let i = 0; i < 20; i++) { s.trigger('a', 3, [i, 0, 0]); s.emitters[0].setTransform([0, i / 9, 0], [i / 5, 0, 0]); s.trigger('a', 2); s.step(1 / 60); } s.setTransform([0, 0, 3], [1, 0, 0]); }, 1e-3),
  'saturated limit with slot reuse': play({ max: 60 }),
  'forward and backward seek': play({ duration: .7, forces: [{ type: 'noise' }] }, s => { s.seek(30); s.seek(12.5); s.step(1 / 60); }, 2e-3),
  'reset replays the same effect': play({}, s => { s.seek(2); s.reset(); for (let i = 0; i < 40; i++) s.step(1 / 60); }),
  'one-shot in a looping effect': play({ loop: false, delay: .3, duration: .5 }, s => s.seek(3.1), 2e-4, { duration: 1.5 })
};
for (const [name, { e, act, tolerance, asset }] of Object.entries(cases)) test(`driver matches the CPU: ${name}`, { skip }, t => {
  const fx = { id: 'fx', seed: 7, ...asset, emitters: [{ id: 'a', seed: 3, max: 2000, ...e }] };
  const gl = fakeGl(), gpu = createBackend(fx, { gl, createSimulation, preferred: 'gpu' }), cpu = createSimulation(fx, {});
  assert.equal(gpu.kind, 'gpu', gpu.reason);
  act(gpu); act(cpu);
  gpu.emitters[0].pool.count;
  const result = onDriver(gl);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.reads[0], PROBE.expected, 'capability probe');
  const got = particles(result.reads.at(-1)), pool = cpu.emitters[0].pool;
  assert.ok(pool.count > 5);
  const { live, spawned, dropped } = gpu.stats(), want = cpu.stats();
  assert.deepEqual({ live, spawned, dropped }, { live: want.live, spawned: want.spawned, dropped: want.dropped });
  assert.deepEqual([...got.keys()].sort((a, b) => a - b), [...pool.id.subarray(0, pool.count)].sort((a, b) => a - b));
  const worst = {};
  for (let i = 0; i < pool.count; i++) for (const [key, values] of Object.entries(got.get(pool.id[i]))) values.forEach((v, k) => {
    worst[key] = Math.max(worst[key] ?? 0, Math.abs(v - pool[key][i * values.length + k]));
  });
  t.diagnostic(`${result.renderer}; ${pool.count} particles; largest difference ${JSON.stringify(worst)}`);
  for (const [key, d] of Object.entries(worst)) assert.ok(d <= tolerance, `${key} differs by ${d}`);
});
