import test from 'node:test';
import assert from 'node:assert/strict';
import { createPool, normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { detectCapabilities, unsupportedFeature, createBackend, simulationFactory, AUTO_MIN_PARTICLES } from '../app/src/main/assets/js/vfx-gpu.mjs';
import { STATE_LAYOUT, PROBE } from '../app/src/main/assets/js/vfx-gpu-sim.mjs';
import { fakeGl } from './gap8-gpu-fake-gl.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { createTimelinePlayer } from '../app/src/main/assets/js/vfx-timeline.mjs';
import { pair } from './gap8-gpu-cases.mjs';

const effect = (e = {}, a = {}) => ({ id: 'fx', ...a, emitters: [{ id: 'a', max: 5000, ...e }] });
const cpuFactory = () => {
  const log = [];
  const createSimulation = (asset, options) => {
    let time = 0;
    log.push(['create', options]);
    return { get time() { return time; }, step(dt) { time += dt; return 1; }, seek(t) { log.push(['seek', t]); time = t; }, reset() { time = 0; },
      emitters: asset.emitters.map(def => ({ def, pool: createPool(4), setTransform: (...t) => log.push(['transform', ...t]) })),
      setTransform: (...t) => log.push(['root', ...t]), drainEvents: () => [{ type: 'birth' }], trigger: (...t) => { log.push(['trigger', ...t]); return 7; },
      stats: () => ({ live: 1 }), dispose() { log.push(['dispose']); } };
  };
  return { log, createSimulation };
};
const make = (asset, gl, options = {}) => { const c = cpuFactory(); return { ...c, sim: createBackend(asset, { gl, createSimulation: c.createSimulation, preferred: 'gpu', ...options }) }; };
const count = (gl, name) => gl.calls.filter(c => c[0] === name).length;

test('capabilities report why the GPU cannot be used', () => {
  assert.equal(detectCapabilities(fakeGl()).supported, true);
  assert.match(detectCapabilities(null).reason, /WebGL2/);
  assert.match(detectCapabilities({ getParameter() {} }).reason, /WebGL2/);
  const lost = fakeGl(); lost.lose();
  assert.match(detectCapabilities(lost).reason, /lost/);
  assert.match(detectCapabilities(fakeGl({ parameters: { MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS: 8 } })).reason, /components/);
  assert.match(detectCapabilities(fakeGl({ compiles: false })).reason, /bad shader/);
  assert.match(detectCapabilities(fakeGl({ links: false })).reason, /bad link/);
  assert.match(detectCapabilities(fakeGl({ probe: PROBE.expected.map(x => x ^ 1) })).reason, /wrong/);
  assert.equal(detectCapabilities(fakeGl({ parameters: { RENDERER: 'Google SwiftShader' } })).software, true);
});
test('the probe puts back the GL state it changed and deletes its objects', () => {
  const gl = fakeGl(), before = {};
  gl.useProgram(before);
  detectCapabilities(gl);
  assert.equal(gl.getParameter(gl.CURRENT_PROGRAM), before);
  for (const kind of ['Program', 'Buffer', 'VertexArray', 'TransformFeedback', 'Shader']) assert.equal(count(gl, 'create' + kind), count(gl, 'delete' + kind), kind);
});
test('a program its owner deleted while it was current is not bound again', () => {
  const gl = fakeGl();
  gl.useProgram({ gone: true });
  detectCapabilities(gl);
  assert.equal(gl.getParameter(gl.CURRENT_PROGRAM), null);
});
test('features outside the GPU path are named', () => {
  const tri = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  const cases = [[{ collision: { enabled: true } }, /collision/], [{ interaction: { enabled: true } }, /interaction/], [{ graph: { version: 1 } }, /graph/],
    [{ forces: [{ type: 'field' }] }, /field/], [{ shape: { type: 'mesh', points: tri } }, /triangles/]];
  for (const [e, message] of cases) {
    assert.match(unsupportedFeature(normalizeAsset(effect(e))), message);
    const { sim } = make(effect(e), fakeGl());
    assert.equal(sim.kind, 'cpu'); assert.match(sim.reason, message);
  }
  const linked = normalizeAsset({ emitters: [{ id: 'a', links: [{ on: 'death', emitter: 'b' }] }, { id: 'b' }] });
  assert.match(unsupportedFeature(linked), /linked/);
  for (const type of ['gravity', 'drag', 'wind', 'turbulence', 'vortex', 'attract', 'noise']) assert.equal(unsupportedFeature(normalizeAsset(effect({ forces: [{ type }] }))), null);
});
test('selection states its reason', () => {
  const pick = (asset, options, gl = fakeGl()) => { const { sim } = make(asset, gl, options); return [sim.kind, sim.reason]; };
  assert.deepEqual(pick(effect(), { preferred: 'cpu' }), ['cpu', 'CPU was requested.']);
  assert.equal(pick(effect(), { preferred: undefined, measure: () => ({ cpu: 2, gpu: 1 }) })[0], 'gpu');
  assert.match(pick(effect({ max: AUTO_MIN_PARTICLES - 1 }), { preferred: 'auto' }).join(), /cpu.*small/i);
  assert.equal(pick(effect({ max: 10 }), { preferred: 'gpu' })[0], 'gpu');
  assert.match(pick(effect(), { preferred: 'auto' }, fakeGl({ parameters: { RENDERER: 'llvmpipe' } })).join(), /cpu.*software/i);
  assert.match(pick(effect(), {}, null).join(), /cpu.*WebGL2/);
  assert.match(pick(effect(), {}, fakeGl({ error: 1285 })).join(), /cpu.*GL error 1285/);
  assert.throws(() => pick(effect(), { preferred: 'webgpu' }), /preferred/);
});
test('one transform feedback pass runs per fixed step, bounded by maxSubsteps', () => {
  const gl = fakeGl(), { sim } = make(effect({ spawn: { rate: 600 } }), gl, { maxSubsteps: 4 });
  const base = count(gl, 'drawArrays');
  assert.equal(sim.step(1 / 60), 1);
  assert.equal(count(gl, 'drawArrays') - base, 1);
  assert.equal(sim.step(5), 4);
  assert.equal(count(gl, 'drawArrays') - base, 5);
  assert.equal(sim.stats().live, 50);
  assert.equal(gl.calls.findLast(c => c[0] === 'drawArrays')[3], 50, 'only used slots are drawn');
  assert.throws(() => sim.step(NaN), RangeError);
});
test('spawning respects the emitter and shared limits, and slots are reused after expiry', () => {
  const gl = fakeGl(), { sim } = make(effect({ max: 100, init: { lifetime: [.1, .1] }, spawn: { rate: 0, bursts: [{ time: 0, count: 80 }] }, duration: .2 }), gl);
  sim.step(1 / 60);
  assert.equal(sim.trigger('a', 50), 20);
  assert.equal(sim.stats().dropped, 30);
  sim.seek(10);
  assert.ok(gl.calls.findLast(c => c[0] === 'drawArrays')[3] <= 100);
  const capped = make(effect(), fakeGl(), { budget: 10 }).sim;
  assert.equal(capped.trigger('a', 50), 10);
  assert.throws(() => capped.trigger('zz', 1), RangeError);
  assert.throws(() => capped.trigger('a', 0), RangeError);
});
test('an idle emitter costs no passes and the pool is read back only on demand', () => {
  const gl = fakeGl(), { sim } = make(effect({ loop: false, duration: .05, init: { lifetime: [.05, .05] }, spawn: { rate: 0, bursts: [{ time: 0, count: 3 }] } }, { loop: false }), gl);
  for (let i = 0; i < 30; i++) sim.step(1 / 60);
  assert.equal(sim.stats().live, 0);
  const draws = count(gl, 'drawArrays'), reads = count(gl, 'getBufferSubData');
  sim.step(1 / 60);
  assert.equal(count(gl, 'drawArrays'), draws);
  assert.equal(reads, 1, 'only the probe read anything');
});
test('the pool is unpacked densely from GPU state', () => {
  const gl = fakeGl(), { sim } = make(effect({ spawn: { rate: 180 }, init: { color: [2, 1, .5], alpha: .25 } }), gl);
  sim.step(1 / 60);
  const words = STATE_LAYOUT.stride / 4;
  gl.onRead = out => {
    const f = new Float32Array(out.buffer), u = new Uint32Array(out.buffer);
    for (const [slot, life] of [[0, 1], [1, 0], [2, 1]]) { const o = slot * words; f[o] = slot + 10; f[o + 7] = life; u[o + 14] = slot + 1; f[o+15]=.25; }
  };
  const { pool } = sim.emitters[0];
  assert.equal(pool.count, 2, 'slot 1 has expired');
  assert.deepEqual([...pool.position.subarray(0, 6)], [10, 0, 0, 12, 0, 0]);
  assert.deepEqual([...pool.id.subarray(0, 2)], [0, 2]);
  assert.deepEqual([...pool.color.subarray(4, 8)], [2, 1, .5, .25]);
  const reads = count(gl, 'getBufferSubData');
  assert.equal(pool.count, 2);
  assert.equal(count(gl, 'getBufferSubData'), reads, 'unchanged state is not read twice');
  assert.throws(() => pool.spawn(), TypeError);
});
test('a long seek only simulates the last lifetime on the GPU', () => {
  const gl = fakeGl(), { sim } = make(effect({ init: { lifetime: [.5, 1] } }), gl);
  const base = count(gl, 'drawArrays');
  sim.seek(100);
  assert.equal(Math.round(sim.time), 100);
  assert.ok(count(gl, 'drawArrays') - base < 70);
  assert.throws(() => sim.seek(-1), RangeError);
});
for (const event of [true, false]) test(`context loss ${event ? 'by event' : 'found while stepping'} continues on the CPU`, () => {
  const gl = fakeGl(), { sim, log } = make(effect(), gl, { collide: 'c' });
  sim.setTransform([1, 0, 0], [0, 0, 0]);
  sim.emitters[0].setTransform([0, 2, 0], [0, 0, 0]);
  const view = sim.emitters[0], stale = view.pool;
  for (let i = 0; i < 30; i++) sim.step(1 / 60);
  gl.lose(event);
  assert.equal(stale.count, 0);
  sim.step(1 / 60);
  assert.equal(sim.kind, 'cpu'); assert.match(sim.reason, /context was lost/i);
  assert.ok(Math.abs(sim.time - 31 / 60) < 1e-9);
  assert.deepEqual(log.map(l => l[0]), ['create', 'root', 'transform', 'seek']);
  assert.equal(log[0][1].collide, 'c', 'simulation options reach the CPU');
  assert.equal(sim.emitters[0], view); assert.notEqual(view.pool, stale); assert.equal(view.gpu, null);
  assert.deepEqual(sim.drainEvents(), [{ type: 'birth' }]);
  assert.equal(sim.trigger('a', 1), 7);
  sim.dispose(); assert.deepEqual(log.at(-1), ['dispose']);
  assert.deepEqual(gl.handlers, {});
});
test('context loss late in a loop catches up in bounded time without a jump in the clock', () => {
  const gl = fakeGl(), { sim, log } = make(effect({ init: { lifetime: [1, 1] } }, { duration: 4 }), gl);
  sim.seek(1000); gl.lose();
  assert.equal(sim.kind, 'cpu');
  assert.ok(Math.abs(sim.time - 1000) < 1e-6);
  const at = log.find(l => l[0] === 'seek')[1];
  assert.ok(at < 20 && Math.abs((1000 - at) / 4 - Math.round((1000 - at) / 4)) < 1e-6, `seek ${at}`);
  sim.seek(2); assert.equal(sim.time, 2);
});
test('dispose frees every GPU object', () => {
  const gl = fakeGl(), { sim } = make(effect(), gl);
  sim.step(1 / 60); sim.dispose();
  for (const kind of ['Program', 'Buffer', 'VertexArray', 'TransformFeedback', 'Shader']) assert.equal(count(gl, 'create' + kind), count(gl, 'delete' + kind), kind);
  assert.throws(() => sim.step(1 / 60), /disposed/);
  sim.dispose();
});
test('auto keeps the CPU when reading the pools back is not faster, and tries only once per kind of effect', () => {
  const gl = fakeGl();
  let trials = 0;
  const pick = (e, ms) => make(effect(e), gl, { preferred: 'auto', measure: () => { trials++; return ms; } }).sim;
  const slow = pick({}, { cpu: 1, gpu: 3 });
  assert.equal(slow.kind, 'cpu'); assert.match(slow.reason, /CPU 1.0 ms, GPU with read back 3.0 ms/);
  assert.equal(pick({ init: { speed: [9, 9] } }, { cpu: 3, gpu: 1 }).kind, 'cpu');
  assert.equal(trials, 1);
  const fast = pick({ forces: [{ type: 'turbulence' }] }, { cpu: 3, gpu: 1 });
  assert.equal(fast.kind, 'gpu'); assert.equal(trials, 2);
  const { sim } = make(effect(), fakeGl(), { preferred: 'auto' });
  assert.match(sim.reason, /CPU [\d.]+ ms, GPU with read back [\d.]+ ms/, 'the built-in trial runs');
});
test('a shared budget is split between emitters as on the CPU', () => {
  const gpu = createBackend(pair, { gl: fakeGl(), createSimulation, preferred: 'gpu', budget: 300 }), cpu = createSimulation(pair, { budget: 300 });
  for (let i = 0; i < 200; i++) { gpu.step(1 / 60); cpu.step(1 / 60); assert.deepEqual(gpu.stats().emitters, cpu.stats().emitters, `tick ${i}`); }
  assert.equal(gpu.kind, 'gpu');
});
test('the timeline player drives the backend: moves, triggers and origins', () => {
  const asset = normalizeAsset(effect({ spawn: { rate: 0 } }, { timeline: { tracks: [{ id: 't', emitter: 'a', path: 'transform.position', keys: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [2, 0, 0] }] }],
    triggers: [{ id: 'x', emitter: 'a', count: 5, time: .1 }] } }));
  const player = createTimelinePlayer(asset, { createSimulation: simulationFactory({ gl: fakeGl(), createSimulation, preferred: 'gpu' }) });
  for (let i = 0; i < 31; i++) player.step(1 / 60);
  assert.equal(player.sim.kind, 'gpu'); assert.equal(player.sim.stats().live, 5);
  assert.ok(Math.abs(player.sim.emitters[0].origin[0] - 1) < 1e-9);
  asset.timeline.tracks = [{ id: 't', emitter: 'a', path: 'init.alpha', keys: [{ time: 0, value: 0 }] }];
  assert.match(createTimelinePlayer(asset, { createSimulation: simulationFactory({ gl: fakeGl(), createSimulation, preferred: 'gpu' }) }).sim.reason, /colour/);
});

test('CPU fallback in the live backend preserves graph hooks, surface following and events', () => {
  const graph = { version: 1, nodes: [{id:'n',type:'number',params:{value:2}}], edges: [] };
  const asset = {emitters:[{id:'a',shape:{type:'mesh',follow:'Hand'},graph}]};
  const sim = createBackend(asset, {gl:fakeGl(),createSimulation,preferred:'auto', compile: () => ({inspect(){return 1}, trigger(){}, setParameter(){return true}})});
  assert.equal(sim.kind, 'cpu');
  assert.equal(typeof sim.emitters[0].setSurface, 'function');
  assert.equal(sim.emitters[0].plan.inspect(), 1);
  sim.emitters[0].setSurface([0,0,0,1,0,0,0,1,0]);
  assert.equal(typeof sim.fire, 'function');
  assert.equal(typeof sim.setParameter, 'function');
  sim.fire('cue');
  sim.setParameter('test',1);
  sim.dispose();
});
test('explosion shock particle coupling deliberately selects the CPU', () => {
 const asset = normalizeAsset(effect({}, {volumes:[{id:'gas',kind:'explosion',shock:{push:5}}]}));
 assert.match(unsupportedFeature(asset), /shock/);
 const { sim } = make(asset, fakeGl());
 assert.equal(sim.kind, 'cpu');
 sim.dispose();
});

test('primary opacity graph lowers only the exact stateless validated pattern', async()=>{
  const {getPreset}=await import('../app/src/main/assets/js/vfx-presets.mjs');
  const asset=getPreset('campfire'), main=asset.emitters[0], {primaryOpacityGraph}=await import('../app/src/main/assets/js/vfx-gpu-sim.mjs');
  assert.ok(primaryOpacityGraph(main.graph,asset.parameters));
  for(const mutate of [g=>g.nodes.find(n=>n.type==='setAlpha').params.mode='multiply',g=>g.nodes.find(n=>n.type==='setAlpha').params.when=false,g=>g.edges[0].from[1]='age',g=>g.nodes.push({id:'extra',type:'particle'}),g=>g.nodes.find(n=>n.type==='math').params.op='add']){
    const graph=structuredClone(main.graph);mutate(graph);assert.equal(primaryOpacityGraph(graph,asset.parameters),null);
  }
  const standalone=normalizeAsset({emitters:[{...main,collision:{enabled:false},links:[],interaction:{enabled:false},forces:[]}],parameters:asset.parameters});
  const gl=fakeGl(),sim=createBackend(standalone,{gl,createSimulation,preferred:'gpu'});
  assert.equal(sim.kind,'gpu');assert.equal(sim.setParameter(asset.parameters[0].id,.25),1);
  assert.throws(()=>sim.setParameter(asset.parameters[0].id,2),RangeError);sim.step(1/60);
  assert.equal(sim.emitters[0].plan.material,null);assert.ok(gl.calls.some(c=>c[0]==='uniform1f'&&c[2]===.25));sim.dispose();
});

test('GPU graph rejects collapsed Float32 key times and keeps CPU exact graph', async()=>{
  const {getPreset}=await import('../app/src/main/assets/js/vfx-presets.mjs'), asset=getPreset('campfire');
  asset.emitters[0].graph.nodes.find(n=>n.type==='curve').params.points=[[0,0],[.5,1],[.50000000001,.2],[1,0]];
  assert.match(unsupportedFeature(asset),/graph/);
  const s=createBackend(asset,{gl:fakeGl(),createSimulation,preferred:'gpu'});assert.equal(s.kind,'cpu');s.dispose();
});
test('native graph plan, simulation edits, reset and context loss share one current value',async()=>{
  const {getPreset}=await import('../app/src/main/assets/js/vfx-presets.mjs'),asset=getPreset('campfire');
  asset.emitters=[asset.emitters[0]];asset.volumes=[];asset.emitters[0].collision.enabled=false;asset.emitters[0].links=[];
  const original=asset.parameters[0].value,gl=fakeGl(),gpu=createBackend(asset,{gl,createSimulation,preferred:'gpu'}),name=asset.parameters[0].id;
  assert.equal(gpu.kind,'gpu');const plan=gpu.emitters[0].plan;
  assert.equal(plan.setParameter(name,.4),true);assert.equal(plan.setParameter('missing',0),false);
  assert.throws(()=>plan.setParameter(name,undefined),RangeError);
  gpu.step(1/60);assert.ok(gl.calls.some(c=>c[0]==='uniform1f'&&c[2]===.4));
  gpu.reset();gpu.step(.1);assert.equal(gpu.setParameter(name,.2),1);gpu.step(.1);
  assert.ok(gl.calls.some(c=>c[0]==='uniform1f'&&c[2]===.2));
  gl.lose();assert.equal(gpu.kind,'cpu');assert.notEqual(gpu.emitters[0].plan,plan);
  const p=gpu.emitters[0].pool;assert.ok(p.count>0);
  // On current CPU graph each live alpha is the curve value times 0.2.
  for(let i=0;i<p.count;i++)assert.ok(p.color[i*4+3]>0&&p.color[i*4+3]<=.20000001);
  gpu.reset();gpu.step(.2);const q=gpu.emitters[0].pool;
  for(let i=0;i<q.count;i++)assert.ok(q.color[i*4+3]>0&&q.color[i*4+3]<=.20000001);
  assert.equal(asset.parameters[0].value,original); // input is not mutated (campfire base opacity)
  gpu.dispose();assert.throws(()=>plan.setParameter(name,.8),/disposed/);
});
