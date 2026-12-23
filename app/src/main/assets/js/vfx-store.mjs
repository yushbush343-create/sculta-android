// The project's effect and the MCP commands on it. No DOM or THREE, so it runs under node --test.
import { normalizeAsset as normalizeEffect } from './vfx-contract.mjs';
import { normalizeTimeline } from './vfx-timeline.mjs';
import { VFX_PRESETS, getPreset } from './vfx-presets.mjs';
import { exportRoblox } from './vfx-roblox.mjs';

// The contract leaves the timeline to its own module; check it before it is stored.
const normalizeAsset = input => { const a = normalizeEffect(input); return { ...a, timeline: normalizeTimeline(a.timeline, a) }; };

export function createVfxStore() {
  let asset = null, listener = () => {};
  const change = (next, source) => { asset = next; listener(source); };
  const store = {
    get asset() { return asset; },
    onChange(fn) { listener = fn; },
    set(input, source = 'mcp') { change(normalizeAsset(input), source); },
    load(input) { change(input == null ? null : normalizeAsset(input), 'load'); },
    run(name, args = {}) {
      switch (name) {
        case 'sculta_vfx_presets': return { presets: VFX_PRESETS.map(p => ({ id: p.id, name: p.name, tags: p.tags })) };
        case 'sculta_vfx_get': return { effect: asset };
        case 'sculta_vfx_add_preset': store.set(getPreset(args.id)); return { success: true, id: asset.id };
        case 'sculta_vfx_set': {
          if (typeof args.effect !== 'string' || args.effect.length > 262144) throw new RangeError('Send the effect as JSON text up to 256 KB.');
          store.set(JSON.parse(args.effect));
          return { success: true, id: asset.id };
        }
        case 'sculta_vfx_roblox': {
          if (!asset) throw new Error('There is no effect in this project.');
          return exportRoblox(asset);
        }
        default: throw new Error(`Unknown VFX tool: ${name}`);
      }
    }
  };
  return store;
}
