// Shadow quality tiers, tight shadow-frustum fitting and a cheap indirect-light model, kept in plain
// numbers so budgets and texel density can be checked without a GPU.
import { TierGovernor } from './budget-core.mjs';

export const SHADOW_TIERS = [
  { name: 'ultra', map: 4096, radius: 1.5 },
  { name: 'high', map: 2048, radius: 2 },
  { name: 'medium', map: 1024, radius: 2.5 },
  { name: 'low', map: 512, radius: 3 },
  { name: 'off', map: 0, radius: 0 }
];
export const defaults = { shadowQuality: 'auto', indirect: 1, bounce: 0 };

export function settings(input = {}) {
  const o = {};
  for (const [k, v] of Object.entries(defaults)) o[k] = Object.hasOwn(input, k) ? input[k] : v;
  if (o.shadowQuality !== 'auto' && !SHADOW_TIERS.some(t => t.name === o.shadowQuality)) throw Error('Unknown shadow quality.');
  if (!Number.isFinite(o.indirect) || o.indirect < 0 || o.indirect > 2) throw Error('Indirect light is 0 to 2.');
  if (!Number.isFinite(o.bounce) || o.bounce < 0 || o.bounce > 1) throw Error('Bounce light is 0 to 1.');
  return o;
}

export function tier(name) {
  const t = SHADOW_TIERS.find(x => x.name === name);
  if (!t) throw Error('Unknown shadow quality.');
  return t;
}

// Fit the sun's orthographic shadow camera around the model's bounding sphere (radius r, light at 4 r).
// A sphere looks the same from every light direction, so the fit never needs to follow the sun. The
// previous fixed +-2 r box spent most of the map on empty space; +-1.05 r gives about 3.6x the texels.
export function fitShadow(r, name, { distance = 4 } = {}) {
  if (!(r > 0) || !Number.isFinite(r)) throw Error('Invalid scene radius.');
  const t = tier(name), half = r * 1.05;
  if (!t.map) return { enabled: false, map: 0, half, near: 0, far: 0, radius: 0, normalBias: 0, bias: 0, texel: Infinity };
  const texel = 2 * half / t.map;
  return {
    enabled: true, map: t.map, half, radius: t.radius,
    near: Math.max(.01 * r, distance * r - half), far: distance * r + half,
    texel, normalBias: texel * 1.5, bias: -.0003
  };
}
// How many shadow-map texels cover one metre on screen: the number that actually tracks quality.
export const texelsPerMetre = (r, name) => { const f = fitShadow(r, name); return f.enabled ? 1 / f.texel : 0; };
// Memory for the depth map at 4 bytes per texel.
export const shadowBytes = name => tier(name).map ** 2 * 4;

// Indirect light: the sky/ground hemisphere scaled by `indirect`, plus an optional faint bounce from
// below tinted by the floor, which stands in for one diffuse bounce.
export function indirect(o, { ground = false } = {}) {
  const s = settings(o);
  return { hemisphere: 2.1 * s.indirect, environment: s.indirect, bounce: ground ? 1.2 * s.bounce : .5 * s.bounce };
}

// Auto mode: a governor over the shadow tiers, starting at 'high'.
export class ShadowGovernor extends TierGovernor {
  constructor(options = {}) {
    super(SHADOW_TIERS.filter(t => t.name !== 'off'), { start: 'high', ...options, cost: t => t.map * t.map });
  }
}
