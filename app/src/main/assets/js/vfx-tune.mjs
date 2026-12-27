// Whole-effect changes in one step: tune, starting points and variations. Used by the editor's Quick page and by the MCP tools.
import { LIMITS, normalizeAsset, normalizeEmitter, rng } from './vfx-contract.mjs';
import { mergePreset } from './vfx-editor-state.mjs';
import { ALL_EFFECTS, getEffect } from './vfx-catalogue.mjs';

export const TUNE = Object.freeze({ size: 'Size', amount: 'Amount', speed: 'Speed', life: 'Lifetime', brightness: 'Brightness' });
export const TUNE_RANGE = Object.freeze([.1, 10]);
// Ready parts to build from: each is a whole effect from the library, added to the open one.
export const STARTERS = Object.freeze({ Fire: 'px-flame', Smoke: 'tp-smoke', Sparks: 'px-sparks', Explosion: 'tp-explosion', Magic: 'tp-magic-circle', Portal: 'portal', Bubbles: 'tp-rising-bubbles', Rain: 'px-rain', Snow: 'tp-snowfall', Leaves: 'tp-flying-leaves' });

const cap = (v, hi) => Math.min(hi, v), scaled = (range, k, hi) => range.map(v => cap(v * k, hi));
// Keeps how light or dark a colour is and how close to white; only its hue follows the tint.
function recolour(rgb, tint) {
  const top = Math.max(...rgb), full = top ? (top - Math.min(...rgb)) / top : 0, share = .35 + .65 * full;
  return rgb.map((v, k) => cap(top * (1 - share + share * tint[k]), 16));
}
const HEX = /^#[0-9a-f]{6}$/i, decode = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;

/** tuneEffect(asset, {size, amount, speed, life, brightness, color: '#rrggbb'}, emitterId?) -> asset. Numbers multiply what is there. */
export function tuneEffect(asset, change, only = null) {
  const by = {};
  for (const key of Object.keys(TUNE)) {
    const v = by[key] = change[key] ?? 1;
    if (!Number.isFinite(v) || v < TUNE_RANGE[0] || v > TUNE_RANGE[1]) throw new RangeError(`${TUNE[key]} must be between ${TUNE_RANGE.join(' and ')}.`);
  }
  if (change.color != null && !HEX.test(change.color)) throw new TypeError('Give the colour as #rrggbb.');
  if (only != null && !asset.emitters.some(e => e.id === only)) throw new RangeError(`No emitter called ${only}.`);
  let tint = change.color == null ? null : [1, 3, 5].map(i => decode(parseInt(change.color.slice(i, i + 2), 16) / 255));
  if (tint) { const top = Math.max(...tint); tint = top ? tint.map(v => v / top) : [0, 0, 0]; }
  const mine = e => only == null || e.id === only, used = new Set(asset.emitters.filter(mine).map(e => e.render.material));
  // Only a longer life or more particles needs more room; asking for less never drops any.
  const need = Math.max(1, by.amount * by.life);
  const emitters = asset.emitters.map(e => !mine(e) ? e : { ...e, max: cap(Math.ceil(e.max * need), LIMITS.perEmitter),
    spawn: { ...e.spawn, rate: cap(e.spawn.rate * by.amount, 20000), perMetre: cap(e.spawn.perMetre * by.amount, 1000), bursts: e.spawn.bursts.map(b => ({ ...b, count: Math.max(1, cap(Math.round(b.count * by.amount), LIMITS.perEmitter)) })) },
    init: { ...e.init, size: scaled(e.init.size, by.size, 100), speed: scaled(e.init.speed, by.speed, 1000), lifetime: scaled(e.init.lifetime, by.life, 120).map(v => Math.max(.02, v)),
      color: (tint ? recolour(e.init.color, tint) : e.init.color).map(v => cap(v * by.brightness, 16)) },
    over: tint ? { ...e.over, color: e.over.color.map(([t, ...rgb]) => [t, ...recolour(rgb, tint)]) } : e.over });
  // Animated settings hold their own numbers, so they follow too.
  const follow = { 'spawn.rate': [by.amount, 20000], 'init.size': [by.size, 100], 'init.speed': [by.speed, 1000], 'init.lifetime': [by.life, 120] };
  const tracks = asset.timeline.tracks?.map(t => {
    const [k, hi] = mine({ id: t.emitter }) && Object.entries(follow).find(([p]) => t.path === p || t.path.startsWith(p + '.'))?.[1] || [1];
    return k === 1 ? t : { ...t, keys: t.keys.map(key => ({ ...key, value: Array.isArray(key.value) ? scaled(key.value, k, hi) : cap(key.value * k, hi) })) };
  });
  const materials = !tint ? asset.materials : asset.materials.map(m => used.has(m.id) && Array.isArray(m.ramp) ? { ...m, ramp: m.ramp.map(([t, ...rgb]) => [t, ...recolour(rgb, tint)]) } : m);
  return normalizeAsset({ ...asset, emitters, materials, ...(tracks ? { timeline: { ...asset.timeline, tracks } } : {}) });
}

/** The same effect with every number nudged. The same seed gives the same variation. */
export function varyEffect(asset, seed = 1, strength = .4) {
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 31) throw new RangeError('The seed must be a whole number from 0.');
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) throw new RangeError('Strength must be between 0 and 1.');
  const rand = rng(seed), nudge = () => 2 ** ((rand() * 2 - 1) * strength);
  let out = asset;
  for (const e of asset.emitters) out = tuneEffect(out, { size: nudge(), amount: nudge(), speed: nudge(), life: nudge() }, e.id);
  return { ...out, emitters: out.emitters.map(e => ({ ...e, seed: Math.floor(rand() * 2 ** 31) })) };
}

/** Adds a library effect to the open one. */
export function addEffect(asset, id) {
  const effect = getEffect(id);
  return asset ? mergePreset(asset, effect) : { id: effect.emitters[0]?.id, asset: effect };
}

const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const merge = (base, patch) => { const out = { ...base }; for (const [k, v] of Object.entries(patch)) {
  if (!Object.hasOwn(base, k)) throw new RangeError(`Unknown emitter setting ${k}.`); // a misspelt setting would otherwise vanish quietly
  out[k] = plain(v) && plain(base[k]) ? merge(base[k], v) : v;
} return out; };
/** Changes only the settings named in the patch, for example {spawn: {rate: 40}}. */
export function patchEmitter(asset, id, patch) {
  if (!plain(patch)) throw new TypeError('Send the emitter settings as a JSON object.');
  if (patch.id != null && patch.id !== id) throw new RangeError('An emitter keeps its id.');
  if (!asset.emitters.some(e => e.id === id)) throw new RangeError(`No emitter called ${id}.`);
  return normalizeAsset({ ...asset, emitters: asset.emitters.map(e => e.id === id ? normalizeEmitter(merge(e, patch)) : e) });
}

export function searchEffects({ text = '', tag = '' } = {}) {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return ALL_EFFECTS.filter(e => (!tag || e.tags.includes(tag)) && words.every(w => `${e.id} ${e.name} ${e.tags.join(' ')}`.toLowerCase().includes(w)));
}
