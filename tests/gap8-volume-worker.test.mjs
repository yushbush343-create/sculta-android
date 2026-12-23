import test from 'node:test';
import assert from 'node:assert/strict';
import { createVolume, dispatchVolumeEvents } from '../app/src/main/assets/js/vfx-volume.mjs';
import { packVolume } from '../app/src/main/assets/js/vfx-volume-render.mjs';
import { createVolumeHost } from '../app/src/main/assets/js/vfx-volume-worker.mjs';
import { createWorkerVolume } from '../app/src/main/assets/js/vfx-volume-client.mjs';

const TICK = 1 / 30;
// Runs the real worker code behind a queue that is emptied by hand, copying messages as a browser would.
function fakeWorker() {
  const inbox = [], w = { terminated: false, sent: 0, terminate() { this.terminated = true; },
    postMessage(m) { this.sent++; inbox.push(structuredClone(m)); },
    flush() { while (inbox.length) handle(inbox.shift()); } };
  const handle = createVolumeHost((m, transfer) => w.onmessage({ data: structuredClone(m, { transfer }) }));
  return w;
}
const make = def => { const w = fakeWorker(), v = createWorkerVolume({ id: 'v', quality: 'low', ...def }, { spawn: () => w }); w.flush(); return { w, v }; };

test('G8.22: worker volume shows the same gas as the main-thread one', () => {
  const def = { kind: 'explosion', bursts: [.1], rotation: [0, .4, 0], links: [{ on: 'ignite', emitter: 'sparks', count: 3 }] };
  const { w, v } = make(def), local = createVolume({ id: 'v', quality: 'low', ...def }), events = [];
  for (let i = 0; i < 20; i++) { v.step(TICK); w.flush(); local.step(TICK); events.push(...v.drainEvents()); }
  assert.deepEqual(v.packed.data, packVolume(local).data); assert.deepEqual(v.grid.dims, local.grid.dims);
  assert.equal(v.time, local.time);
  assert.deepEqual(events, local.drainEvents());
  assert.equal(packVolume(v).data, v.packed.data, 'the renderer uses the packed copy as it is');
});

test('G8.22: a slow worker gets one request at a time and no lost time', () => {
  const { w, v } = make({ kind: 'smoke' }), before = w.sent;
  for (let i = 0; i < 3; i++) v.step(TICK);
  assert.equal(w.sent, before + 1);
  w.flush(); v.step(TICK); w.flush();
  assert.ok(Math.abs(v.time - 4 * TICK) < 1e-9);
  for (let i = 0; i < 12; i++) v.step(TICK);
  assert.ok(Math.abs(v.behind - 12 * TICK) < 1e-6, 'tells the host how far the gas is behind');
  w.flush(); assert.ok(Math.abs(v.time - 16 * TICK) < 1e-9); assert.ok(v.behind < 1e-6);
  const w2 = fakeWorker(); assert.equal(createWorkerVolume({ id: 'v' }, { spawn: () => w2 }).behind, Infinity);
  const version = v.version; w.flush(); assert.equal(v.version, version);
});

test('G8.23: shock front reaches particles once through the worker', () => {
  const { w, v } = make({ kind: 'explosion', shock: { radius: 4, duration: .5, push: 10 } }), c = v.source;
  const pool = { count: 1, position: new Float32Array([c[0] + 2, c[1], c[2]]), velocity: new Float32Array(3) };
  let hits = 0;
  for (let i = 0; i < 40; i++) { v.step(TICK / 2); hits += v.applyShocks(pool); hits += v.applyShocks(pool); if (i % 7 === 0) w.flush(); }
  w.flush(); hits += v.applyShocks(pool);
  assert.equal(hits, 1); assert.ok(pool.velocity[0] > 0);
});

test('G8.22: seek, trigger, wind and quality reach the worker; bad input is refused at once', () => {
  const { w, v } = make({ kind: 'explosion', bursts: [] });
  assert.equal(v.trigger([99, 0, 0]), false); assert.equal(v.trigger(v.source), true);
  v.setQuality('flat'); v.setWind([1, 0, 0]); v.step(TICK); w.flush();
  assert.ok(v.packed.peak > 0); assert.equal(v.grid.dims[2], 1); assert.equal(v.profile.raySteps, 12);
  v.seek(1); w.flush(); assert.ok(Math.abs(v.time - 1) < TICK);
  assert.throws(() => v.step(NaN), RangeError); assert.throws(() => v.setQuality('ultra'), RangeError); assert.throws(() => v.seek(-1), RangeError);
  assert.throws(() => createWorkerVolume({ id: 'x', kind: 'lava' }), RangeError);
});

test('G8.22: without a working worker the volume carries on in this thread', () => {
  const refused = createWorkerVolume({ id: 'v', quality: 'low' }, { spawn: () => { throw new Error('blocked'); } });
  refused.step(TICK); assert.equal(refused.threaded, false); assert.ok(refused.packed.peak > 0);
  const { w, v } = make({ kind: 'smoke' });
  for (let i = 0; i < 10; i++) { v.step(TICK); w.flush(); }
  w.onerror({ preventDefault() {} });
  assert.equal(v.threaded, false); assert.equal(w.terminated, true); assert.ok(Math.abs(v.time - 10 * TICK) < 1e-9);
  v.step(TICK); assert.ok(v.time > 10 * TICK);
});

test('dispose ends the worker', () => {
  const { w, v } = make({}); v.dispose(); assert.equal(w.terminated, true); assert.throws(() => v.step(TICK), /disposed/);
});

test('G8.23: dispatcher sweeps every emitter pool once, not only the first pool', () => {
  const { w, v } = make({ kind: 'explosion', shock: { radius: 4, duration: .5, push: 10 } }), c = v.source;
  const makePool = () => ({ count: 1, position: new Float32Array([c[0] + 2, c[1], c[2]]), velocity: new Float32Array(3) });
  const a = makePool(), b = makePool(), sim = { emitters: [{ pool: a }, { pool: b }], trigger() {} };
  for (let i = 0; i < 25; i++) {
    v.step(TICK); w.flush(); dispatchVolumeEvents(v, sim); dispatchVolumeEvents(v, sim);
  }
  assert.ok(a.velocity[0] > 0);
  assert.equal(a.velocity[0], b.velocity[0]);
  assert.equal(a.velocity[0], 5, 'a shock reaches this particle just once');
});

test('G8.23: replies received between frames do not lose swept shock intervals', () => {
  const { w, v } = make({ kind: 'explosion', shock: { radius: 4, duration: .5, push: 10 } }), c = v.source;
  const pool = { count: 1, position: new Float32Array([c[0] + 1, c[1], c[2]]), velocity: new Float32Array(3) };
  for (let i = 0; i < 20; i++) { v.step(TICK); w.flush(); }
  assert.equal(v.shocks.length, 0, 'the front already expired');
  dispatchVolumeEvents(v, { emitters: [{ pool }], trigger() {} });
  assert.equal(pool.velocity[0], 7.5);
});

test('G8.25: unchanged empty quantized fields do not cross the worker boundary', () => {
  const { w, v } = make({ kind: 'explosion', bursts: [1] }), before = v.version;
  const zero = v.packed.data;
  for (let i = 0; i < 10; i++) { v.step(TICK); w.flush(); }
  assert.equal(v.version, before);
  assert.equal(v.packed.data, zero);
  assert.ok(Math.abs(v.time - 10*TICK) < 1e-8);
  v.trigger(v.source); v.step(TICK); w.flush();
  assert.ok(v.version > before);
  assert.ok(v.packed.peak > 0);
  const hot = v.version;
  v.setQuality('flat'); w.flush(); assert.ok(v.version > hot);
  v.reset(); w.flush(); assert.equal(v.packed.peak, 0);
  assert.equal(v.packed.data.length, v.grid.dims.reduce((a,b)=>a*b)*2);
});
