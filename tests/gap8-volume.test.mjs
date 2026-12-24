import test from 'node:test';
import assert from 'node:assert/strict';
import { createPool, normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { renderVolumePreview } from '../app/src/main/assets/js/vfx-volume-render-slice.mjs';
import { VOLUME_KINDS, VOLUME_QUALITY, normalizeVolume, estimateVolume, createVolume, debugSlice, fallbackEmitter,
  createVolumeGovernor, dispatchVolumeEvents } from '../app/src/main/assets/js/vfx-volume.mjs';

const TICK = 1 / 30;
const run = (v, seconds) => { for (let i = 0; i < Math.round(seconds / TICK); i++) v.step(TICK); return v; };
const low = (kind, more = {}) => createVolume({ id: 'v', kind, quality: 'low', ...more });
const finite = v => ['density', 'fuel', 'temperature', 'u', 'v', 'w'].every(k => !v.grid[k] || v.grid[k].every(Number.isFinite));
const moment = (v, axis) => {
  const { dims: [nx, ny], stride: [sx, sy], density } = v.grid;
  let m = 0, total = 0;
  for (let i = 0; i < density.length; i++) {
    const c = [i % sx, Math.floor(i / sx) % sy, Math.floor(i / (sx * sy))];
    if (c[0] < 1 || c[0] > nx || c[1] < 1 || c[1] > ny) continue;
    m += density[i] * c[axis]; total += density[i];
  }
  return m / total;
};
const sum = a => a.reduce((x, y) => x + y, 0);

test('G8.21: definitions are bounded, idempotent and reject bad input', () => {
  for (const kind of VOLUME_KINDS) {
    const d = normalizeVolume({ id: 'a', kind });
    assert.deepEqual(normalizeVolume(d), d);
    assert.deepEqual(normalizeAsset({ id: 'fx', volumes: [d] }).volumes[0], d);
  }
  for (const bad of [{ kind: 'lava' }, { size: [0, 1, 1] }, { size: [1, NaN, 1] }, { resolution: 500 }, { resolution: 12.5 },
    { quality: 'ultra' }, { density: Infinity }, { wind: [1, 2] }, { bursts: [-1] }, { bursts: Array(40).fill(0) }, { links: [{ on: 'boom', emitter: 'x' }] }, { boundary: 'x' }]) {
    assert.throws(() => normalizeVolume({ id: 'a', ...bad }), Error, JSON.stringify(bad));
  }
  assert.throws(() => normalizeVolume({ kind: 'smoke' }), TypeError);
  assert.throws(() => createVolume({ id: 'a', size: [1, 1, 1], resolution: 96 }), /cells/);
});

test('G8.21: grid follows box shape and quality; memory estimate matches real allocation', () => {
  assert.deepEqual(low('smoke', { size: [1, 2, 1], resolution: 40 }).grid.dims, [20, 40, 20]);
  const cost = Object.keys(VOLUME_QUALITY).map(quality => estimateVolume({ id: 'a', quality }).cost);
  assert.deepEqual(cost, [...cost].sort((a, b) => b - a));
  assert.equal(estimateVolume({ id: 'a', quality: 'flat' }).dims[2], 1);
  for (const kind of ['smoke', 'cloud', 'explosion']) {
    const before = process.memoryUsage().arrayBuffers;
    const v = createVolume({ id: 'a', kind, quality: 'high' });
    const real = process.memoryUsage().arrayBuffers - before, guess = estimateVolume(v.def).cpuBytes;
    assert.ok(Math.abs(real - guess) / guess < .05, `${kind}: ${real} vs ${guess}`);
  }
});

test('G8.21: debug slices and CPU preview read every kind', () => {
  for (const kind of VOLUME_KINDS) {
    const v = run(low(kind), .5);
    assert.ok(debugSlice(v, { field: 'density', axis: 'z' }).metrics.nonEmptyPixels > 0, kind);
    assert.ok(renderVolumePreview(v.grid, { profile: 'low', width: 16, height: 16, forceRaymarch: true }).metrics.nonEmptyPixels > 0, kind);
  }
  assert.throws(() => debugSlice(low('smoke'), { field: 'nope' }), RangeError);
});

test('G8.22: smoke rises, follows wind and fades once the source stops', () => {
  const v = run(low('smoke', { duration: .5 }), .5), y = moment(v, 1), mass = sum(v.grid.density);
  run(v, 1);
  assert.ok(moment(v, 1) > y + 1, 'rises');
  run(v, 4);
  assert.ok(sum(v.grid.density) < mass * .6, 'fades');
  const still = run(low('smoke'), 1.5), blown = run(low('smoke', { wind: [2, 0, 0] }), 1.5);
  assert.ok(moment(blown, 0) > moment(still, 0) + 1, 'wind');
});

test('G8.22: pressure solve reduces divergence, vorticity adds swirl', () => {
  const div = iterations => run(low('smoke', { iterations }), 1).solver.divergence();
  assert.ok(div(30) < div(1), 'more iterations leave less divergence');
  const swirl = vorticity => {
    const { u, v, stride: [sx, sy] } = run(low('smoke', { vorticity, turbulence: 2 }), 1.5).grid;
    let total = 0;
    for (let i = sx; i < u.length - sx; i++) total += (v[i + 1] - v[i - 1] - u[i + sx] + u[i - sx]) ** 2;
    return total;
  };
  assert.ok(swirl(50) > swirl(0) * 1.1);
});

test('G8.22: source strength does not depend on resolution', () => {
  const peak = resolution => Math.max(...run(createVolume({ id: 'a', resolution, seed: 3 }), 1).grid.density);
  const a = peak(20), b = peak(36);
  assert.ok(a / b > .6 && a / b < 1.7, `${a} vs ${b}`);
});

test('G8.22: numerically stable under extreme settings and long runs', () => {
  const extremes = [
    { kind: 'smoke', wind: [100, -100, 100], vorticity: 50, buoyancy: 40, density: 50, source: { radius: .5, speed: 100 } },
    { kind: 'fire', fuel: 50, heat: 2, heatLift: 40, vorticity: 50, dissipation: 0, cooling: 0 },
    { kind: 'explosion', bursts: [0, .1, .2, .3], fuel: 50, vorticity: 50, boundary: 'closed' },
    { kind: 'smoke', quality: 'flat', vorticity: 50, density: 50 }
  ];
  for (const e of extremes) {
    const v = run(low(e.kind, { resolution: 16, ...e }), 10);
    assert.ok(finite(v), JSON.stringify(e));
    const top = Math.max(...v.grid.u.map(Math.abs), ...v.grid.v.map(Math.abs));
    assert.ok(top <= v.solver.config.maxSpeed * 3, `speed ${top}`);
    assert.ok(Math.min(...v.grid.density) >= 0);
  }
});

test('G8.22: fixed tick is frame-rate independent, bounded, seekable and resettable', () => {
  const a = low('explosion', { bursts: [.2] }), b = low('explosion', { bursts: [.2] }), c = low('explosion', { bursts: [.2] });
  for (let i = 0; i < 60; i++) a.step(1 / 60);
  for (let i = 0; i < 10; i++) b.step(.1);
  c.seek(1);
  assert.deepEqual(a.grid.density, b.grid.density);
  assert.deepEqual(a.grid.density, c.grid.density);
  c.seek(2); c.seek(1);
  assert.deepEqual(a.grid.density, c.grid.density);
  assert.equal(c.drainEvents().length, 0, 'scrubbing does not fire events');
  const before = a.time; a.step(10);
  assert.ok(a.time - before <= 4 * TICK + 1e-9); assert.ok(a.stats().droppedTicks > 200);
  for (const bad of [NaN, -1, Infinity]) assert.throws(() => a.step(bad), RangeError);
  assert.throws(() => a.seek(1e9), RangeError);
});

test('G8.22: low-cost fallback: flat grid, live quality change, sprite emitter, governor', () => {
  const v = run(low('smoke', { quality: 'medium' }), 1), y = moment(v, 1) / v.grid.dims[1], t = v.time;
  v.setQuality('low');
  assert.ok(Math.abs(moment(v, 1) / v.grid.dims[1] - y) < .08); assert.equal(v.time, t);
  v.setQuality('flat'); assert.equal(v.grid.dims[2], 1); assert.ok(sum(v.grid.density) > 0);
  run(v, .5); assert.ok(finite(v));
  assert.throws(() => v.setQuality('ultra'), RangeError);
  for (const kind of VOLUME_KINDS) {
    const asset = normalizeAsset({ emitters: [fallbackEmitter({ id: 'x'.repeat(48), kind })] });
    assert.ok(asset.emitters[0].max <= 200);
  }
  const g = createVolumeGovernor({ start: 'low', budgetMs: 1, window: 5 });
  for (let i = 0; i < 10; i++) g.record(9);
  assert.equal(g.current.name, 'sprites');
});

test('G8.23: fire burns fuel into heat and stays hot at the base', () => {
  const v = run(low('fire'), 1), m = v.solver.metrics();
  assert.ok(m.totalFuelBurned > 0 && m.totalHeatReleased > 0 && m.totalSmokeEmitted > 0);
  assert.ok(Math.max(...v.grid.temperature) > v.solver.config.ignitionTemp);
});

test('G8.23: explosion expands, sends events once and drives linked emitters', () => {
  const v = low('explosion', { bursts: [.1], links: [{ on: 'ignite', emitter: 'sparks', count: 40 }, { on: 'burnout', emitter: 'embers', count: 5 }] });
  const hot = () => v.grid.temperature.filter(t => t > .3).length;
  const events = [], calls = [], sim = { trigger: (...a) => calls.push(a) };
  run(v, .15); const first = hot();
  assert.ok(first > 0);
  run(v, .2); assert.ok(hot() > first * 1.5, `${first} -> ${hot()}`);
  events.push(...dispatchVolumeEvents(v, sim));
  for (let i = 0; i < 200; i++) { v.step(TICK); events.push(...dispatchVolumeEvents(v, sim)); }
  assert.deepEqual(events.map(e => e.type), ['ignite', 'shock', 'burnout']);
  assert.deepEqual(calls.map(c => c.slice(0, 2)), [['sparks', 40], ['embers', 5]]);
  assert.deepEqual(calls[0][2], v.source);
});

test('G8.23: particle events can set off a blast; outside the box is ignored', () => {
  const v = low('explosion', { bursts: [] }), at = [v.def.position[0] + .2, v.def.position[1], v.def.position[2]];
  run(v, .2); assert.equal(Math.max(...v.grid.temperature), 0);
  assert.equal(v.trigger([99, 0, 0]), false);
  assert.equal(v.trigger(at), true);
  run(v, .1); assert.ok(Math.max(...v.grid.temperature) > 0);
  assert.deepEqual(v.drainEvents()[0].position, at);
  assert.throws(() => v.trigger([NaN, 0, 0]), RangeError);
});

test('G8.23: shock front pushes each particle outward once, weaker further out', () => {
  const v = low('explosion', { bursts: [0], shock: { radius: 4, duration: .5, push: 10 } }), pool = createPool(4), c = v.source;
  for (const d of [.5, 2, 3.5, 9]) { const i = pool.spawn(); pool.position.set([c[0] + d, c[1], c[2]], i * 3); }
  let hits = 0;
  for (let i = 0; i < 40; i++) { v.step(1 / 60); hits += v.applyShocks(pool); }
  assert.equal(hits, 3);
  const [a, b, d, far] = [0, 1, 2, 3].map(i => pool.velocity[i * 3]);
  assert.ok(a > b && b > d && d > 0); assert.equal(far, 0); assert.equal(v.shocks.length, 0);
});

test('G8.24: clouds drift with wind, coverage changes amount, seed changes shape', () => {
  const make = more => { const v = low('cloud', more); v.seek(0); return v; };
  const base = make({}), same = make({});
  assert.deepEqual(base.grid.density, same.grid.density);
  assert.notDeepEqual(base.grid.density, make({ seed: 9 }).grid.density);
  assert.ok(sum(make({ coverage: .9 }).grid.density) > sum(make({ coverage: .4 }).grid.density) * 1.5);
  const windy = make({ wind: [3, 0, 0] }); windy.seek(5);
  assert.notDeepEqual(base.grid.density, windy.grid.density);
  same.seek(5); assert.deepEqual(base.grid.density, same.grid.density, 'no wind, no change');
  const { stride: [sx, sy], dims: [nx, , nz], density } = base.grid;
  for (const [i, k] of [[1, 1], [nx, nz]]) for (let j = 0; j < sy; j++) assert.equal(density[i + j * sx + k * sx * sy], 0, 'corners are empty');
});

test('G8.24: noise drifts downwind by the distance the wind covers', () => {
  // One cell per second of wind: after 1 s the field is the old one shifted one cell in +x.
  const def = { id: 'f', kind: 'fog', size: [32, 4, 32], resolution: 32, wind: [1, 0, 0], churn: 0 };
  const v = createVolume(def); v.seek(0); const a = Float32Array.from(v.grid.density); v.seek(1);
  const { stride: [sx, sy] } = v.grid, at = (i, j, k) => i + j * sx + k * sx * sy;
  for (let i = 2; i < 30; i += 5) assert.ok(Math.abs(v.grid.density[at(i + 1, 1, 7)] - a[at(i, 1, 7)]) < 1e-4);
});

test('G8.24: fog thins exponentially with height', () => {
  const v = createVolume({ id: 'f', kind: 'fog', size: [8, 4, 8], resolution: 32, patchiness: 0, falloff: .7, density: 1 });
  v.seek(0);
  const { stride: [sx, sy], density } = v.grid, at = j => density[5 + j * sx + 5 * sx * sy], cell = 4 / v.grid.dims[1];
  assert.ok(Math.abs(at(9) / at(3) - Math.exp(-.7 * 6 * cell)) < 1e-4);
});

test('G8.21: a turned box keeps its gas and moves its world positions with it', () => {
  const def = { kind: 'explosion', position: [1, 2, 3], source: { position: [1, 0, 0] }, wind: [0, 0, -2], bursts: [] }, turned = low('explosion', { ...def, rotation: [0, Math.PI / 2, 0] });
  // A quarter turn about Y takes +X to -Z, so wind along -Z blows along the box's own +X.
  turned.source.forEach((x, a) => assert.ok(Math.abs(x - [1, 2, 2][a]) < 1e-9));
  assert.ok(turned.trigger(turned.source));
  turned.drainEvents()[0].position.forEach((x, a) => assert.ok(Math.abs(x - turned.source[a]) < 1e-9));
  const plain = low('explosion', { ...def, wind: [2, 0, 0], boundary: 'open' }); plain.trigger(plain.source);
  run(turned, .5); run(plain, .5);
  assert.ok(Math.abs(moment(turned, 0) - moment(plain, 0)) < .01);
});

test('dispose stops the volume', () => {
  const v = low('smoke'); v.dispose();
  assert.throws(() => v.step(TICK), /disposed/);
});

test('timing on desktop Node (not a phone measurement)', t => {
  for (const kind of ['smoke', 'explosion', 'cloud']) for (const quality of Object.keys(VOLUME_QUALITY)) {
    const v = createVolume({ id: 't', kind, quality, wind: [1, 0, 0] }), ms = [];
    for (let i = 0; i < 40; i++) { const start = performance.now(); v.step(TICK); ms.push(performance.now() - start); }
    ms.sort((a, b) => a - b);
    const e = estimateVolume(v.def);
    t.diagnostic(`desktop Node ${kind} ${quality} ${e.dims.join('x')}: median ${ms[20].toFixed(2)} ms, p95 ${ms[37].toFixed(2)} ms per tick, ${(e.totalBytes / 1e6).toFixed(2)} MB`);
    assert.ok(Number.isFinite(ms[39]));
  }
});
