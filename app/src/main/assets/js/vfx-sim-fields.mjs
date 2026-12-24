// Ready-made vector fields (G8.13): builds the grid of a 'field' force, so nobody has to type one in.
// x, y, z run -1..1 across the field; r is the distance from its vertical axis.
import { curlNoise } from './vfx-sim-forces.mjs';

const PATTERNS = {
  swirl: (x, y, z) => [z, 0, -x],
  tornado: (x, y, z) => [z - .5 * x, .6, -x - .5 * z],
  fountain: (x, y, z) => [x * y, 1 - 2 * Math.hypot(x, z), z * y], // up the middle, out at the top, down the sides
  waves: x => [0, Math.sin(x * Math.PI * 2), 0],
  noise: (x, y, z, seed) => { const out = [0, 0, 0]; curlNoise(x * 1.7 + 9.3, y * 1.7 + 4.1, z * 1.7 + 6.7, seed, out); return out; }
};
export const FIELD_PATTERNS = Object.freeze(Object.keys(PATTERNS));

// The strongest vector has length 1, so `strength` is its acceleration in m/s^2. The push fades to nothing at `radius`.
export function createField(pattern, { size = 8, seed = 1, radius = 2, strength = 5, position = [0, 0, 0] } = {}) {
  if (!Object.hasOwn(PATTERNS, pattern)) throw new RangeError('Unknown field pattern.');
  if (!Number.isInteger(size) || size < 2 || size > 32) throw new RangeError('Invalid field size.');
  const data = [], at = i => i / (size - 1) * 2 - 1;
  let peak = 0;
  for (let k = 0; k < size; k++) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = at(i), y = at(j), z = at(k), fade = Math.max(0, 1 - x * x - y * y - z * z), v = PATTERNS[pattern](x, y, z, seed).map(n => n * fade);
    peak = Math.max(peak, Math.hypot(...v));
    data.push(...v);
  }
  return { type: 'field', position: [...position], strength, radius, dims: [size, size, size], data: data.map(n => Math.round(n / (peak || 1) * 1e4) / 1e4 + 0) };
}
