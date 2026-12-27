// Gap 8 particle materials (phase G8.18). Texture row 0 is the top of the picture and textures upload with flipY,
// so uvRect [u, v, width, height] counts v from the bottom. Colours are linear; alpha is straight unless a texture says premultiplied.
import { BLEND_MODES, curve, gradient, ident, num, sampleCurve, sampleGradient, vec } from './vfx-contract.mjs';

export const TEXTURE_TYPES = Object.freeze(['glow', 'white', 'ring', 'spark', 'smoke', 'noise', 'cells',
  'star', 'heart', 'leaf', 'petal', 'snowflake', 'flame', 'plus', 'swirl', 'sheet']);
export const FLIPBOOK_MODES = Object.freeze(['life', 'loop', 'random']);
export const MATERIAL_LIMITS = Object.freeze({ grid: 64, frames: 256, side: 2048 });
const ANIMATED = ['smoke', 'ring', 'sheet'];
const LIFE_WIDTH = 65; // 64 steps, so keys at halves, quarters and eighths are exact

const obj = (v, name) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new TypeError(`Invalid ${name}.`);
  return v;
};
const pick = (v, d, list, name) => {
  const x = v ?? d;
  if (!list.includes(x)) throw new RangeError(`Invalid ${name}.`);
  return x;
};
const int = (v, d, lo, hi, name) => {
  const x = num(v, d, lo, hi, name);
  if (!Number.isInteger(x)) throw new RangeError(`${name} must be a whole number.`);
  return x;
};
const clamp01 = v => Math.min(1, Math.max(0, v));

function normalizeTexture(input) {
  const t = obj(input ?? {}, 'texture'), type = pick(t.type, 'glow', TEXTURE_TYPES, 'texture type');
  if (type === 'sheet') return { type, sheet: ident(t.sheet, 'sprite sheet'), premultiplied: t.premultiplied === true };
  return {
    type,
    size: pick(t.size, 128, [32, 64, 128, 256, 512], 'texture size'),
    seed: int(t.seed, 1, 0, 2 ** 31, 'texture seed'),
    scale: int(t.scale, 4, 1, 32, 'texture scale'),
    octaves: int(t.octaves, 4, 1, 6, 'texture octaves'),
    gain: num(t.gain, .5, 0, 1, 'texture gain')
  };
}

function normalizeFlipbook(input, texture) {
  if (input == null) return null;
  const f = obj(input, 'flipbook'), cols = int(f.cols, 4, 1, MATERIAL_LIMITS.grid, 'flipbook columns'), rows = int(f.rows, 4, 1, MATERIAL_LIMITS.grid, 'flipbook rows');
  if (!ANIMATED.includes(texture.type)) throw new RangeError(`The ${texture.type} texture has no flipbook.`);
  if (texture.size && texture.size * Math.max(cols, rows) > MATERIAL_LIMITS.side) throw new RangeError(`A flipbook sheet can be at most ${MATERIAL_LIMITS.side} pixels wide or high.`);
  return {
    cols, rows,
    frames: int(f.frames, Math.min(cols * rows, MATERIAL_LIMITS.frames), 1, Math.min(cols * rows, MATERIAL_LIMITS.frames), 'flipbook frame count'),
    mode: pick(f.mode, 'life', FLIPBOOK_MODES, 'flipbook mode'),
    fps: num(f.fps, 24, 0, 240, 'flipbook speed'),
    cycles: int(f.cycles, 1, 1, 32, 'flipbook cycles'),
    randomStart: f.randomStart === true,
    blend: f.blend !== false
  };
}

const NORMAL = new WeakSet();
export function normalizeMaterial(def) {
  const m = obj(def, 'material'), uv = obj(m.uv ?? {}, 'UV settings'), dissolve = obj(m.dissolve ?? {}, 'dissolve');
  const distortion = obj(m.distortion ?? {}, 'distortion'), over = obj(m.over ?? {}, 'over-life settings'), texture = normalizeTexture(m.texture);
  const out = {
    id: ident(m.id, 'material'),
    name: String(m.name ?? m.id).slice(0, 80),
    blend: pick(m.blend, 'alpha', BLEND_MODES, 'blend mode'),
    tint: vec(m.tint, [1, 1, 1], 'tint', 0, 16),
    alpha: num(m.alpha, 1, 0, 1, 'alpha'),
    texture,
    flipbook: normalizeFlipbook(m.flipbook, texture),
    uv: { scale: vec(uv.scale, [1, 1], 'UV scale', -64, 64), offset: vec(uv.offset, [0, 0], 'UV offset', -64, 64), scroll: vec(uv.scroll, [0, 0], 'UV scroll', -64, 64) },
    // ramp recolours the picture by its brightness; over.color tints it by age.
    ramp: m.ramp == null ? null : gradient(m.ramp, null, 'colour ramp'),
    dissolve: { edge: num(dissolve.edge, .08, .001, 1, 'dissolve edge'), scale: num(dissolve.scale, 4, .1, 64, 'dissolve scale'), color: vec(dissolve.color, [0, 0, 0], 'dissolve edge colour', 0, 16) },
    distortion: { mode: pick(distortion.mode, 'uv', ['uv', 'screen'], 'distortion mode'), strength: num(distortion.strength, 0, 0, 1, 'distortion strength'),
      scale: num(distortion.scale, 4, .1, 64, 'distortion scale'), speed: num(distortion.speed, .5, -20, 20, 'distortion speed') },
    over: {
      alpha: curve(over.alpha, [[0, 1], [1, 1]], 0, 1, 'material alpha curve'),
      color: gradient(over.color, [[0, 1, 1, 1], [1, 1, 1, 1]], 'material colour gradient'),
      dissolve: curve(over.dissolve, [[0, 0], [1, 0]], 0, 1, 'dissolve curve'),
      distortion: curve(over.distortion, [[0, 1], [1, 1]], 0, 1, 'distortion curve'),
      emissive: curve(over.emissive, [[0, 0], [1, 0]], 0, 20, 'glow curve')
    }
  };
  NORMAL.add(out);
  return out;
}

const cellRect = (f, i) => [(i % f.cols) / f.cols, (f.rows - 1 - Math.floor(i / f.cols)) / f.rows, 1 / f.cols, 1 / f.rows];
const fract = v => v - Math.floor(v);

// time is in seconds; rand is the particle's own fixed number 0..1. The shader below does the same per pixel.
export function evaluateMaterial(def, age01, time = 0, rand = 0, driver = null) {
  const m = NORMAL.has(def) ? def : normalizeMaterial(def), age = clamp01(age01), f = m.flipbook;
  let frame = 0, next = 0, frameMix = 0;
  if (f?.mode === 'random') frame = next = Math.min(f.frames - 1, Math.floor(clamp01(rand) * f.frames));
  else if (f) {
    const total = f.frames * f.cycles;
    const p = f.mode === 'life' ? Math.min(age * total, total - 1e-4) : fract(time * f.fps / f.frames + (f.randomStart ? rand : 0)) * f.frames;
    const k = Math.min(Math.floor(p), total - 1);
    frame = k % f.frames;
    next = (f.mode === 'life' ? Math.min(k + 1, total - 1) : k + 1) % f.frames;
    frameMix = f.blend ? p - k : 0;
  }
  const d = driverValues(driver);
  return {
    uvRect: f ? cellRect(f, frame) : [0, 0, 1, 1],
    uvNext: f ? cellRect(f, next) : [0, 0, 1, 1],
    frame, frameMix,
    uvScroll: m.uv.scroll.map((s, i) => fract(m.uv.offset[i] + s * time + d.offset[i])),
    tint: sampleGradient(m.over.color, age).map((c, i) => c * m.tint[i] * d.tint[i]),
    alpha: m.alpha * sampleCurve(m.over.alpha, age) * d.tint[3],
    dissolve: clamp01(sampleCurve(m.over.dissolve, age) + d.effects[0]),
    distortion: clamp01(m.distortion.strength * sampleCurve(m.over.distortion, age) * d.effects[1]),
    emissive: Math.min(20, sampleCurve(m.over.emissive, age) + d.effects[2])
  };
}

const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export function dissolveMask(amount, edge, noise) {
  const from = amount * (1 + edge) - edge;
  return amount >= 1 ? 0 : amount <= 0 ? 1 : smooth(from, from + edge, noise);
}

export function resolveDistortion(def, { sceneColor = false } = {}) {
  const { mode, strength } = def.distortion;
  if (!strength) return { mode: 'off', reason: 'Distortion strength is zero.' };
  if (mode === 'screen' && !sceneColor) return { mode: 'uv', reason: 'The renderer has no scene colour texture, so only the particle picture is bent.' };
  return { mode, reason: '' };
}

// Same integer lattice idea as the fbm in surface-graph.mjs, with a third axis that loops for flipbooks.
function lattice(x, y, z, period, seed) {
  const wrap = (v, n) => ((v % n) + n) % n;
  let h = Math.imul(wrap(x, period), 1597334677) ^ Math.imul(wrap(y, period), 3812015801) ^ Math.imul(wrap(z, 4), 1440662683) ^ Math.imul(seed, 2798796415);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;
function fbm(u, v, z, t) {
  let sum = 0, weight = 1, total = 0, period = t.scale;
  for (let o = 0; o < t.octaves; o++, weight *= t.gain, period *= 2) {
    const x = u * period, y = v * period, i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), a = fade(x - i), b = fade(y - j), c = fade(z - k);
    const layer = d => lerp(lerp(lattice(i, j, d, period, t.seed + o), lattice(i + 1, j, d, period, t.seed + o), a),
      lerp(lattice(i, j + 1, d, period, t.seed + o), lattice(i + 1, j + 1, d, period, t.seed + o), a), b);
    sum += weight * lerp(layer(k), layer(k + 1), c);
    total += weight;
  }
  return sum / total;
}
function cells(u, v, t) {
  const x = u * t.scale, y = v * t.scale, i = Math.floor(x), j = Math.floor(y);
  let best = 4;
  for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
    best = Math.min(best, Math.hypot(a + lattice(a, b, 0, t.scale, t.seed) - x, b + lattice(a, b, 0, t.scale, t.seed + 1) - y));
  }
  return clamp01(best);
}
// Returns [brightness, alpha]. u, v are 0..1 in the cell; phase is 0..1 through a flipbook, null for a still.
const at = (u, v) => [u * 2 - 1, 1 - v * 2];
const edge = d => smooth(-.03, .03, d);
// Folds an angle into one half of n equal wedges.
const wedge = (a, n) => Math.abs(((a / (Math.PI * 2) * n + 1000.5) % 1) - .5) * Math.PI * 2 / n;
const PAINT = {
  white: () => [1, 1],
  glow: (u, v, r) => [1, smooth(1, 0, r) ** 1.5],
  ring: (u, v, r, t, phase) => { const at = phase == null ? .7 : .1 + .7 * phase; return [1, smooth(.18, 0, Math.abs(r - at)) * (1 - (phase ?? 0) * .7)]; },
  spark: (u, v, r) => { const x = Math.abs(u * 2 - 1), y = Math.abs(v * 2 - 1); return [1, clamp01(.012 / (x * y + .012) * smooth(1, 0, r))]; },
  smoke: (u, v, r, t, phase) => {
    const n = fbm(u, v, (phase ?? 0) * 4, t), p = phase ?? 0;
    return [.55 + .45 * n, smooth(.12, .5, n * (1 - p * .55) + .35 * (1 - r) - .15) * smooth(.96, .35 + p * .2, r) * (1 - p * p)];
  },
  noise: (u, v, r, t) => { const n = fbm(u, v, 0, t); return [n, n]; },
  cells: (u, v, r, t) => { const n = cells(u, v, t); return [n, n]; },
  // Shapes. x runs right and y up, both -1..1; `edge` turns a signed distance into a clean outline.
  star: (u, v) => { const [x, y] = at(u, v), a = wedge(Math.atan2(x, y), 5), d = Math.hypot(x, y); return [1, edge(.36 - d * Math.cos(a - Math.PI / 5) * .42 - d * Math.sin(a) * .62)]; },
  heart: (u, v) => { const [x, y] = at(u, v), X = Math.abs(x) * 1.25, Y = y * 1.2 + .12; return [1, edge(-((X * X + Y * Y - .6) ** 3 - X * X * Y ** 3 * 1.6) * 2)]; },
  leaf: (u, v) => { const [x, y] = at(u, v), rib = Math.min(Math.abs(x), Math.abs(((y - Math.abs(x) * .8 + 2) * 3.2) % 1 - .5) * .3 + .02); return [.62 + .38 * smooth(0, .05, rib), edge(.55 * (1 - (y / .92) ** 2) * (1 - y * .25) - Math.abs(x))]; },
  petal: (u, v) => { const [x, y] = at(u, v); return [.75 + .25 * smooth(0, .12, Math.abs(x - y * .1)), edge(.3 * (1 - (y / .92) ** 2) ** .7 - Math.abs(x - y * y * .12))]; },
  snowflake: (u, v, r) => { const [x, y] = at(u, v), a = wedge(Math.atan2(x, y), 6), d = Math.hypot(x, y), X = d * Math.cos(a), Y = d * Math.sin(a);
    const twig = X > .3 && X - Y > .3 ? Math.min(...[.35, .6].map(k => Math.abs(X - k - Y * .6))) : 1; return [1, X > .92 ? 0 : Math.max(edge(.045 - Y), Y < .24 ? edge(.04 - twig) : 0)]; },
  flame: (u, v) => { const [x, y] = at(u, v), h = (y + .92) / 1.84, w = h <= 0 || h >= 1 ? 0 : .62 * Math.sin(Math.PI * h ** .55) * (1 - h * .35), bend = Math.sin(h * 4) * .1 * h; return [1, w ? smooth(0, .75, 1 - Math.abs(x - bend) / w) : 0]; },
  plus: (u, v) => { const [x, y] = at(u, v).map(Math.abs); return [1, edge(Math.min(.8 - Math.max(x, y), .26 - Math.min(x, y)))]; },
  swirl: (u, v, r) => { const [x, y] = at(u, v), arm = .5 + .5 * Math.cos(3 * Math.atan2(y, x) + r * 9); return [1, smooth(1, .55, r) * smooth(0, .25, r) * smooth(.35, .9, arm)]; }
};

// Pictures are made here, never downloaded. With a flipbook, each frame is one cell in reading order from the top left.
export function generateTexture(texture, flipbook = null) {
  const t = normalizeTexture(texture);
  if (t.type === 'sheet') throw new TypeError('A sprite sheet is imported, not generated.');
  const f = normalizeFlipbook(flipbook, t), n = t.size, width = n * (f?.cols ?? 1), height = n * (f?.rows ?? 1), data = new Uint8ClampedArray(width * height * 4);
  for (let frame = 0; frame < (f?.frames ?? 1); frame++) {
    const ox = frame % (f?.cols ?? 1) * n, oy = Math.floor(frame / (f?.cols ?? 1)) * n, phase = f ? frame / f.frames : null;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      // Radius reaches 1 on the outermost pixels, so shaped sprites end in clear borders.
      const r = Math.min(1, Math.hypot(x * 2 / (n - 1) - 1, y * 2 / (n - 1) - 1));
      const [value, alpha] = PAINT[t.type]((x + .5) / n, (y + .5) / n, r, t, phase), at = ((oy + y) * width + ox + x) * 4;
      data[at] = data[at + 1] = data[at + 2] = value * 255;
      data[at + 3] = alpha * 255;
    }
  }
  return { width, height, data, colorSpace: 'linear' };
}

// Row 0: tint and alpha. Row 1: dissolve, distortion, glow. Row 2: colour ramp by brightness.
// shortcut: 64 steps over a life, so a curve step shorter than 1/64 is softened; widen LIFE_WIDTH if that shows.
function lifeTable(m) {
  const data = new Float32Array(LIFE_WIDTH * 3 * 4);
  for (let x = 0; x < LIFE_WIDTH; x++) {
    const t = x / (LIFE_WIDTH - 1), e = evaluateMaterial(m, t);
    data.set([...e.tint, e.alpha], x * 4);
    data.set([e.dissolve, e.distortion, e.emissive, 0], (LIFE_WIDTH + x) * 4);
    data.set([...(m.ramp ? sampleGradient(m.ramp, t) : [t, t, t]), 1], (LIFE_WIDTH * 2 + x) * 4);
  }
  return { data, width: LIFE_WIDTH, height: 3 };
}

// The graph drives emitter-local multipliers/additions, leaving lifetime curves and source textures intact.
const bounded = (v, fallback, lo, hi) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
function driverValues(d) {
  return {
    tint: [0, 1, 2].map(i => bounded(d?.tint?.[i], 1, 0, 16)).concat(bounded(d?.alpha, 1, 0, 1)),
    effects: [bounded(d?.dissolve, 0, 0, 1), bounded(d?.distortion, 1, 0, 16), bounded(d?.emissive, 0, 0, 20), 0],
    offset: [0, 1].map(i => bounded(d?.uvOffset?.[i], 0, -1e6, 1e6))
  };
}
export function applyMaterialDriver(uniforms, driver) {
  const d = driverValues(driver);
  uniforms.vfxDriverTint.value = d.tint;
  uniforms.vfxDriverEffects.value = d.effects;
  uniforms.vfxDriverOffset.value = d.offset;
}

const wraps = m => m.uv.scroll.some(Boolean) || m.uv.offset.some(Boolean) || m.uv.scale.some(s => s !== 1);
// vfxMap and vfxLife hold plain data here; createMaterialTextures swaps in real textures. The renderer updates vfxTime.
export function materialUniforms(def) {
  const m = NORMAL.has(def) ? def : normalizeMaterial(def), f = m.flipbook, u = value => ({ value });
  return {
    vfxMap: u(null),
    vfxLife: u(lifeTable(m)),
    vfxTime: u(0),
    uSceneColorEnabled: u(false),
    vfxDriverTint: u([1, 1, 1, 1]),
    vfxDriverEffects: u([0, 1, 0, 0]),
    vfxDriverOffset: u([0, 0]),
    vfxGrid: u([f?.cols ?? 1, f?.rows ?? 1, f?.frames ?? 1, f?.cycles ?? 1]),
    vfxPlay: u([f ? FLIPBOOK_MODES.indexOf(f.mode) : 2, f?.fps ?? 0, f?.randomStart ? 1 : 0, f?.blend ? 1 : 0]),
    vfxUv: u([...m.uv.scale, ...m.uv.offset]),
    vfxScroll: u([...m.uv.scroll]),
    vfxDissolve: u([m.dissolve.edge, m.dissolve.scale]),
    vfxDissolveColor: u([...m.dissolve.color]),
    vfxDistort: u([m.distortion.scale, m.distortion.speed]),
    vfxFlags: u([wraps(m) ? 1 : 0, m.ramp ? 1 : 0, m.texture.premultiplied ? 1 : 0, m.blend === 'premultiplied' ? 1 : 0])
  };
}

// GLSL ES 3.00 fragment chunk. vec4 c = vfxMaterial(uv, age01, rand); uv is 0..1 over the particle with v up.
// Alpha and additive blending get straight colour. Premultiplied blending gets colour already times alpha.
export const VFX_MATERIAL_GLSL = `
uniform sampler2D vfxMap;
#ifdef VFX_SCREEN_DISTORTION
uniform bool uSceneColorEnabled;
#endif
uniform highp sampler2D vfxLife;
uniform highp float vfxTime;
uniform vec4 vfxDriverTint;
uniform vec4 vfxDriverEffects;
uniform highp vec2 vfxDriverOffset;
uniform vec4 vfxGrid;
uniform vec4 vfxPlay;
uniform vec4 vfxUv;
uniform vec2 vfxScroll;
uniform vec2 vfxDissolve;
uniform vec3 vfxDissolveColor;
uniform vec2 vfxDistort;
uniform vec4 vfxFlags;
vec4 vfxRow(float t, int row) {
  float x = clamp(t, 0., 1.) * float(${LIFE_WIDTH - 1});
  int i = int(floor(x));
  return mix(texelFetch(vfxLife, ivec2(i, row), 0), texelFetch(vfxLife, ivec2(min(i + 1, ${LIFE_WIDTH - 1}), row), 0), fract(x));
}
float vfxHash(highp vec2 p) {
  highp ivec2 i = ivec2(p);
  highp uvec2 c = uvec2(i);
  highp uint h = c.x * 1597334677u ^ c.y * 3812015801u;
  h = (h ^ (h >> 16)) * 2246822519u;
  h = (h ^ (h >> 13)) * 3266489917u;
  return float(h ^ (h >> 16)) / 4294967295.;
}
float vfxNoise(highp vec2 p) {
  highp vec2 k = floor(p);
  vec2 t = fract(p);
  t = t * t * (3. - 2. * t);
  return mix(mix(vfxHash(k), vfxHash(k + vec2(1, 0)), t.x), mix(vfxHash(k + vec2(0, 1)), vfxHash(k + 1.), t.x), t.y);
}
vec2 vfxBend(vec2 uv, float age, float rand) {
  float strength = clamp(vfxRow(age, 1).y * vfxDriverEffects.y, 0., 1.);
  if (strength <= 0.) return vec2(0);
  highp vec2 p = uv * vfxDistort.x + rand * 37. + vec2(0, mod(vfxTime * vfxDistort.y, 1024.));
  return (vec2(vfxNoise(p), vfxNoise(p + 19.7)) - .5) * strength;
}
vec4 vfxCell(float frame, vec2 uv, vec2 dx, vec2 dy) {
  vec2 cell = 1. / vfxGrid.xy, rim = .5 / vec2(textureSize(vfxMap, 0));
  vec2 inside = uv * cell;
  if (vfxGrid.x * vfxGrid.y > 1.) inside = clamp(inside, rim, cell - rim);
  vec2 corner = vec2(mod(frame, vfxGrid.x), vfxGrid.y - 1. - floor(frame / vfxGrid.x)) * cell;
  return textureGrad(vfxMap, corner + inside, dx * cell, dy * cell);
}
vec4 vfxMaterial(vec2 uv, float age, float rand) {
  age = clamp(age, 0., 1.);
  vec4 life = vfxRow(age, 0), extra = vfxRow(age, 1);
  life *= vfxDriverTint;
  extra.x = clamp(extra.x + vfxDriverEffects.x, 0., 1.);
  extra.z = min(20., extra.z + vfxDriverEffects.z);
  highp vec2 st = uv * vfxUv.xy + fract(vfxUv.zw + vfxScroll * vfxTime + vfxDriverOffset);
#ifdef VFX_SCREEN_DISTORTION
  if (!uSceneColorEnabled) st += vfxBend(uv, age, rand);
#else
  st += vfxBend(uv, age, rand);
#endif
#ifdef VFX_ACROSS
  st.x = .6; // a line through a round sprite: hot core, soft edges, no fade towards the ends of the strip
#endif
  vec2 dx = dFdx(st), dy = dFdy(st);
  st = (vfxFlags.x > .5 || any(notEqual(vfxDriverOffset, vec2(0.)))) ? fract(st) : clamp(st, 0., 1.);
  float frames = vfxGrid.z, k = 0., next = 0., between = 0.;
  if (vfxPlay.x > 1.5) k = next = min(floor(rand * frames), frames - 1.);
  else {
    float total = frames * vfxGrid.w;
    bool byLife = vfxPlay.x < .5;
    highp float p = byLife ? min(age * total, total - 1e-4) : fract(vfxTime * vfxPlay.y / frames + vfxPlay.z * rand) * frames;
    k = min(floor(p), total - 1.);
    next = mod(byLife ? min(k + 1., total - 1.) : k + 1., frames);
    between = vfxPlay.w * (p - k);
    k = mod(k, frames);
  }
  vec4 c = vfxCell(k, st, dx, dy);
  if (between > 0.) c = mix(c, vfxCell(next, st, dx, dy), between);
  bool wasMultiplied = vfxFlags.z > .5;
  if (vfxFlags.y > .5) {
    vec3 base = wasMultiplied ? c.rgb / max(c.a, 1e-4) : c.rgb;
    c.rgb = vfxRow(dot(base, vec3(.2126, .7152, .0722)), 2).rgb * (wasMultiplied ? c.a : 1.);
  }
  c.rgb *= life.rgb * (1. + extra.z);
  float keep = life.a;
  if (extra.x > 0.) {
    float n = vfxNoise(uv * vfxDissolve.y + rand * 91.) * .65 + vfxNoise(uv * vfxDissolve.y * 2.03 + rand * 53.) * .35;
    float from = extra.x * (1. + vfxDissolve.x) - vfxDissolve.x;
    keep *= extra.x >= 1. ? 0. : smoothstep(from, from + vfxDissolve.x, n);
    c.rgb += vfxDissolveColor * (1. - smoothstep(from + vfxDissolve.x, from + 2. * vfxDissolve.x, n)) * (wasMultiplied ? c.a : 1.);
  }
  bool wantMultiplied = vfxFlags.w > .5;
  if (wasMultiplied && !wantMultiplied) c.rgb /= max(c.a, 1e-4);
  if (!wasMultiplied && wantMultiplied) c.rgb *= c.a;
  if (wantMultiplied) c.rgb *= keep;
  c.a *= keep;
  return c;
}
`;

// sheets: id -> the sheet object from vfx-assets.mjs. The caller disposes the result with the material.
export function createMaterialTextures(THREE, def, sheets = {}) {
  const m = NORMAL.has(def) ? def : normalizeMaterial(def), f = m.flipbook, uniforms = materialUniforms(m);
  let picture;
  if (m.texture.type === 'sheet') {
    const s = Object.hasOwn(sheets, m.texture.sheet) ? sheets[m.texture.sheet] : null;
    if (!s) throw new Error(`Sprite sheet "${m.texture.sheet}" is missing.`);
    if (f && (s.cols !== f.cols || s.rows !== f.rows)) throw new RangeError(`Sprite sheet "${m.texture.sheet}" has a ${s.cols} by ${s.rows} grid, not ${f.cols} by ${f.rows}.`);
    picture = { width: s.width, height: s.height, data: s.rgba, colorSpace: s.colorSpace };
  } else picture = generateTexture(m.texture, f);
  const map = new THREE.DataTexture(picture.data, picture.width, picture.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.colorSpace = picture.colorSpace === 'srgb' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  map.flipY = true;
  map.wrapS = map.wrapT = wraps(m) && !f ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  map.magFilter = THREE.LinearFilter;
  // Mip levels would mix neighbouring flipbook cells.
  map.minFilter = f ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = !f;
  map.needsUpdate = true;
  const table = uniforms.vfxLife.value, life = new THREE.DataTexture(table.data, table.width, table.height, THREE.RGBAFormat, THREE.FloatType);
  life.minFilter = life.magFilter = THREE.NearestFilter;
  life.needsUpdate = true;
  uniforms.vfxMap.value = map;
  uniforms.vfxLife.value = life;
  // across: on a trail, ribbon or beam, define VFX_ACROSS to draw this round sprite as a line.
  return { uniforms, screenDistortion: m.distortion.mode === 'screen', across: ['glow', 'spark'].includes(m.texture.type) && !f && !wraps(m), dispose() { map.dispose(); life.dispose(); } };
}
