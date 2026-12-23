// A volume whose gas is solved in a worker, with the interface of createVolume() that the runtime and the renderer use.
// step() never waits: the picture is one answer behind, and slows down instead of holding up the page when the solver cannot keep up.
// If the worker cannot start or breaks, the same code carries on in this thread. debugSlice() needs a createVolume() volume.
import { VOLUME_QUALITY, estimateVolume, normalizeVolume, pushParticles, volumeProfile, volumeSpace } from './vfx-volume.mjs';
import { vec } from './vfx-contract.mjs';
import { createVolumeHost } from './vfx-volume-worker.mjs';

const spawnWorker = () => new Worker(new URL('./vfx-volume-worker.mjs', import.meta.url), { type: 'module' });

const MAX_WAIT = 1; // seconds kept for a solver that is behind; the host should hold the effect long before, see behind

export function createWorkerVolume(input, { spawn = spawnWorker } = {}) {
  const def = normalizeVolume(input), { source, contains } = volumeSpace(def), profile = volumeProfile(def);
  let state = { time: 0, profile, drift: [0, 0, 0], shocks: [], packed: { data: new Uint8Array(profile.dims.reduce((a, b) => a * b) * 2), peak: 0 } };
  let worker = null, send = null, busy = false, calls = [], sent = [], elapsed = 0, asked = 0, version = 0, events = [], applied = new WeakMap(), sweeps = [], serial = 0, disposed = false, failure = null;

  function receive(answer) {
    if (disposed) return;
    if (answer.error) {
      if (worker) takeOver();
      else failure = new Error(answer.error); // thrown by the next call, where the host can show it
      return;
    }
    busy = false; sent = [];
    if (answer.packed) version++;
    state = { ...state, ...answer };
    events.push(...answer.events);
    if (events.length > 256) events = events.slice(-256);
    if (answer.resetShocks) sweeps = [];
    for (const shock of answer.sweeps ?? []) sweeps.push({ serial: ++serial, shock });
    // Bound stale history in a caller that never dispatches shocks.
    if (sweeps.length > 4096) sweeps = sweeps.slice(-4096);
    flush();
  }
  // Turns waiting time into steps short enough that the volume drops none of it.
  function pass() {
    for (; elapsed > 1e-9; elapsed -= .1) calls.push(['step', Math.min(.1, elapsed)]);
    elapsed = 0;
  }
  function flush() {
    pass();
    if (busy || !calls.length) return;
    busy = true; sent = calls; calls = [];
    send({ calls: sent });
  }
  // Same definition and the same time, replayed here, then the calls that were not answered.
  function takeOver() {
    worker?.terminate(); worker = null;
    send = createVolumeHost(receive);
    calls = [...(state.time ? [['seek', state.time]] : []), ...sent, ...calls]; sent = [];
    busy = true;
    send({ def });
  }
  const alive = () => { if (disposed) throw new Error('This volume is disposed.'); if (failure) throw failure; };
  const call = (...entry) => {
    pass(); // keep the order of time and calls
    calls.push(entry); flush();
  };

  try {
    worker = spawn();
    worker.onmessage = event => receive(event.data);
    worker.onerror = event => { event.preventDefault?.(); if (!disposed && worker) takeOver(); };
    send = message => worker.postMessage(message);
    busy = true;
    send({ def });
  } catch { takeOver(); }

  return {
    def, source,
    get threaded() { return !!worker; },
    get grid() { return { dims: state.profile.dims }; },
    get packed() { return state.packed; },
    get profile() { return state.profile; },
    get time() { return state.time; },
    get version() { return version; },
    get drift() { return state.drift; },
    get shocks() { return state.shocks; },
    step(dt) {
      alive();
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid volume step.');
      if (!def.enabled) return;
      const more = Math.min(dt, MAX_WAIT - elapsed);
      elapsed += more; asked += more;
      if (!busy) flush();
    },
    seek(t) {
      alive();
      if (!Number.isFinite(t) || t < 0 || t > 600) throw new RangeError('Invalid volume time.');
      elapsed = 0; asked = t; calls = calls.filter(([name]) => name === 'setWind' || name === 'setQuality'); // only the newest scrub position matters
      call('seek', t);
    },
    reset() { alive(); elapsed = asked = 0; call('reset'); },
    trigger(position) {
      alive();
      const p = vec(position, [0, 0, 0], 'blast position');
      if (def.kind !== 'explosion' || !contains(p)) return false;
      call('trigger', p);
      return true;
    },
    // Seconds the picture trails the time asked for. While it is large (Infinity until the worker has started) the host
    // should not advance the effect, so that particles and gas stay together.
    get behind() { return failure ? 0 : state.stats ? Math.max(0, asked - state.time) : Infinity; },
    // Every swept front is applied once per particle pool, including replies between frames.
    applyShocks(pool) {
      const last = applied.get(pool) ?? 0;
      if (last === serial) return 0;
      applied.set(pool, serial);
      return pushParticles(sweeps.filter(s => s.serial > last).map(s => s.shock), def.shock, pool);
    },
    clearShocks() { sweeps = []; },
    setWind(wind) { alive(); def.wind = vec(wind, [0, 0, 0], 'wind', -100, 100); call('setWind', def.wind); },
    setQuality(quality) {
      alive();
      if (!Object.hasOwn(VOLUME_QUALITY, quality)) throw new RangeError('Invalid volume quality.');
      if (quality !== def.quality) { def.quality = quality; call('setQuality', quality); }
    },
    drainEvents() { const out = events; events = []; return out; },
    stats: () => ({ ...(state.stats ?? estimateVolume(def)), threaded: !!worker }),
    dispose() { disposed = true; worker?.terminate(); worker = null; calls = []; events = []; }
  };
}
