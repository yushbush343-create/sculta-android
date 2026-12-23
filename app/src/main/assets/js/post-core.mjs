// Cinematic post-processing on RGBA pixels: colour grading, bloom and depth-based blur. Pure CPU so
// the same code runs in the app's render path and in tests; used for rendered output, not the live view.
export const defaults = {
  bloom: 0, bloomThreshold: .75, bloomRadius: 6,
  contrast: 1, saturation: 1, temperature: 0, tint: 0, vignette: 0
};
const ranges = {
  bloom: [0, 2], bloomThreshold: [0, 1], bloomRadius: [1, 24],
  contrast: [.5, 2], saturation: [0, 2], temperature: [-1, 1], tint: [-1, 1], vignette: [0, 1]
};
export function settings(input = {}) {
  const o = {};
  for (const [k, v] of Object.entries(defaults)) {
    o[k] = Object.hasOwn(input, k) ? input[k] : v;
    const [lo, hi] = ranges[k];
    if (!Number.isFinite(o[k]) || o[k] < lo || o[k] > hi) throw Error(`Invalid ${k}.`);
  }
  return o;
}
export const isNeutral = o => Object.entries(defaults).every(([k, v]) => o[k] === v);

const srgbToLinear = c => c <= .04045 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4);
const linearToSrgb = c => c <= .0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - .055;
const LUT = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));

// Box blur run three times approximates a Gaussian; separable and O(n) per pass.
function blur(channel, w, h, radius) {
  const tmp = new Float32Array(channel.length), r = Math.max(1, Math.round(radius / Math.sqrt(3)));
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let sum = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) sum += channel[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / (2 * r + 1);
        sum += channel[row + Math.min(w - 1, x + r + 1)] - channel[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        channel[y * w + x] = sum / (2 * r + 1);
        sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
}

function shrink(src, w, h, sw, sh) {
  const out = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const i = 2 * y * w + 2 * x;
    out[y * sw + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) / 4;
  }
  return out;
}
function grow(src, sw, sh, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + .5) / 2 - .5)), y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + .5) / 2 - .5)), x0 = fx | 0, x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      out[y * w + x] = (src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx) * (1 - ty) + (src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx) * ty;
    }
  }
  return out;
}

// Grade in linear light, add bloom made from the bright parts, tone to sRGB. Alpha is untouched.
export function grade(rgba, w, h, options) {
  const o = settings(options);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || rgba.length !== w * h * 4) throw Error('Invalid image.');
  if (isNeutral(o)) return rgba;
  const n = w * h, lin = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) lin[c][i] = LUT[rgba[i * 4 + c]];
  if (o.bloom > 0) {
    const glow = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const lum = .2126 * lin[0][i] + .7152 * lin[1][i] + .0722 * lin[2][i];
      const keep = Math.max(0, lum - o.bloomThreshold) / Math.max(lum, 1e-6);
      for (let c = 0; c < 3; c++) glow[c][i] = lin[c][i] * keep;
    }
    // Large images blur at half size (bloom is smooth) to keep memory and time in check on phones.
    const small = n > 1.5e6, sw = small ? w >> 1 : w, sh = small ? h >> 1 : h;
    for (let c = 0; c < 3; c++) {
      let g = glow[c];
      if (small) g = shrink(g, w, h, sw, sh);
      blur(g, sw, sh, small ? o.bloomRadius / 2 : o.bloomRadius);
      glow[c] = small ? grow(g, sw, sh, w, h) : g;
    }
    for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) lin[c][i] += glow[c][i] * o.bloom * 2;
  }
  const warm = [1 + .25 * o.temperature, 1 + .05 * o.tint, 1 - .25 * o.temperature], mid = .18;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = i * 4;
    let r = lin[0][i] * warm[0], g = lin[1][i] * warm[1] * (1 - .08 * o.tint), b = lin[2][i] * warm[2] * (1 + .12 * o.tint);
    const lum = .2126 * r + .7152 * g + .0722 * b;
    r = lum + (r - lum) * o.saturation; g = lum + (g - lum) * o.saturation; b = lum + (b - lum) * o.saturation;
    r = mid * Math.pow(Math.max(r, 0) / mid, o.contrast); g = mid * Math.pow(Math.max(g, 0) / mid, o.contrast); b = mid * Math.pow(Math.max(b, 0) / mid, o.contrast);
    let v = 1;
    if (o.vignette > 0) { const dx = (x + .5) / w * 2 - 1, dy = (y + .5) / h * 2 - 1; v = 1 - o.vignette * Math.min(1, (dx * dx + dy * dy) / 2); }
    for (const [c, value] of [[0, r], [1, g], [2, b]]) rgba[p + c] = Math.round(255 * linearToSrgb(Math.min(1, Math.max(0, value * v))));
  }
  return rgba;
}

// Circle of confusion in pixels: zero at the focal distance, growing with distance from it up to maxBlur.
export function circleOfConfusion(depth, focus, aperture, maxBlur) {
  if (!(depth > 0) || !(focus > 0) || aperture < 0 || maxBlur < 0) throw Error('Invalid depth of field.');
  return Math.min(maxBlur, aperture * Math.abs(depth - focus) / depth);
}
// Variable-radius blur driven by a per-pixel depth map (metres). Sharp pixels never take colour from
// pixels that are much blurrier, so a sharp subject keeps a clean edge against a blurred background.
export function depthOfField(rgba, depth, w, h, { focus, aperture, maxBlur = 12 }) {
  if (rgba.length !== w * h * 4 || depth.length !== w * h) throw Error('Invalid image or depth map.');
  const coc = new Float32Array(w * h);
  for (let i = 0; i < coc.length; i++) coc[i] = depth[i] > 0 ? circleOfConfusion(depth[i], focus, aperture, maxBlur) : 0;
  const out = new Uint8ClampedArray(rgba);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, r = Math.round(coc[i]);
    if (r < 1) continue;
    let sr = 0, sg = 0, sb = 0, sw = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const nx = Math.min(w - 1, Math.max(0, x + dx)), ny = Math.min(h - 1, Math.max(0, y + dy)), j = ny * w + nx;
      if (coc[j] + 1 < Math.hypot(dx, dy) * .5) continue; // that neighbour is too sharp to spill this far
      const p = j * 4;
      sr += rgba[p]; sg += rgba[p + 1]; sb += rgba[p + 2]; sw++;
    }
    if (sw) { out[i * 4] = sr / sw; out[i * 4 + 1] = sg / sw; out[i * 4 + 2] = sb / sw; }
  }
  rgba.set(out);
  return rgba;
}
