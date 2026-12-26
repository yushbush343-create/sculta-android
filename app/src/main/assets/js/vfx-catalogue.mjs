// Every effect the app offers: our own, then the converted open source ones.
import { VFX_PRESETS } from './vfx-presets.mjs';
import { OPEN_EFFECTS } from './vfx-open-effects.mjs';

export const ALL_EFFECTS = Object.freeze([...VFX_PRESETS, ...OPEN_EFFECTS]);
export function getEffect(id) {
  const found = ALL_EFFECTS.find(e => e.id === id);
  if (!found) throw new RangeError(`No built-in effect called ${id}.`);
  return structuredClone(found);
}
