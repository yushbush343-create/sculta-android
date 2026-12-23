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
import { compileGraph } from '../app/src/main/assets/js/vfx-graph.mjs';
import { getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';
import { cases, effect } from './gap8-gpu-cases.mjs';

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
    life: [f[o + 7]], previous: [...f.slice(o + 8, o + 11)], size: [f[o + 11]], rotation: [f[o + 12]], spin: [f[o + 13]], alpha:[f[o+15]] });
  return out;
};
for (const [name, one] of Object.entries(cases)) test(`driver matches the CPU: ${name}`, { skip }, t => {
  const fx = effect(one), { act, tolerance } = one;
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
    worst[key] = Math.max(worst[key] ?? 0, Math.abs(v - (key==='alpha'?pool.color[i*4+3]:pool[key][i * values.length + k])));
  });
  t.diagnostic(`${result.renderer}; ${pool.count} particles; largest difference ${JSON.stringify(worst)}`);
  for (const [key, d] of Object.entries(worst)) assert.ok(d <= tolerance, `${key} differs by ${d}`);
});

test('GPU driver evaluates native graph alpha, parameter edits, save and seek', {skip},()=>{
  const asset=getPreset('campfire'), e=asset.emitters[0];e.collision.enabled=false;e.interaction.enabled=false;e.links=[];
  asset.emitters=[e];asset.volumes=[];asset.timeline={};const gl=fakeGl(),opts={compile:compileGraph};
  const source=JSON.parse(JSON.stringify(asset)), gpu=createBackend(source,{gl,createSimulation,preferred:'gpu',...opts}),cpu=createSimulation(source,opts);
  assert.equal(gpu.kind,'gpu',gpu.reason);
  const name=asset.parameters[0].id;
  const captures=[];
  const capture=()=>{gpu.emitters[0].pool.count;const p=cpu.emitters[0].pool;
    captures.push(new Map(Array.from({length:p.count},(_,i)=>[p.id[i],p.color[i*4+3]])));};
  for(let i=0;i<40;i++){gpu.step(1/60);cpu.step(1/60);}capture();
  for(const sim of [gpu,cpu])sim.setParameter(name,.27);
  for(let i=0;i<20;i++){gpu.step(1/60);cpu.step(1/60);}capture();
  for(const sim of [gpu,cpu])sim.seek(.5);capture();
  const result=onDriver(gl);
  assert.deepEqual(result.errors,[]);assert.equal(result.reads.length,4);
  for(let i=0;i<captures.length;i++){const got=particles(result.reads[i+1]),want=captures[i];assert.ok(want.size>5);assert.equal(got.size,want.size);
    for(const [id,v] of want)assert.ok(Math.abs(got.get(id).alpha[0]-v)<2e-5);}
  gpu.dispose();cpu.dispose();
});
