// Runs one gap 8 volume away from the page's thread. vfx-volume-client.mjs is the other half.
// A message holds the definition once, then lists of calls; every message gets one answer.
import { createVolume } from './vfx-volume.mjs';
import { packVolume } from './vfx-volume-render.mjs';

const CALLS = ['step', 'seek', 'reset', 'trigger', 'setWind', 'setQuality'];

export function createVolumeHost(post) {
  let volume = null, version = -1;
  return ({ def, calls = [] }) => {
    try {
      if (def) volume = createVolume(def);
      let resetShocks = false; const sweeps = []; // retain every step's crossing even when a shock expires before the reply
      for (const [name, ...args] of calls) if (CALLS.includes(name)) {
        volume[name](...args);
        if (name === 'reset' || name === 'seek') { resetShocks = true; sweeps.length = 0; }
        if (name === 'step') for (const s of volume.shocks) {
          if (s.radius > s.previous) sweeps.push({ ...s });
        }
      }
      const answer = { time: volume.time, profile: volume.profile, drift: volume.drift, shocks: volume.shocks.map(s => ({ ...s })), sweeps, resetShocks, events: volume.drainEvents(), stats: volume.stats() }, transfer = [];
      if (volume.version !== version) {
        version = volume.version;
        answer.packed = packVolume(volume); // a new buffer each time, because it is handed over
        transfer.push(answer.packed.data.buffer);
      }
      post(answer, transfer);
    } catch (error) { post({ error: String(error?.message ?? error) }, []); }
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  const handle = createVolumeHost((message, transfer) => postMessage(message, transfer));
  onmessage = event => handle(event.data);
}
