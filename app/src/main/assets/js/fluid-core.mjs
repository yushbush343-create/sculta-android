// Stable-fluids smoke on a square grid (Stam 1999) with adjustable resolution and a frame-time
// governor that steps down to cheaper tiers, ending in a gridless sprite fallback.
import { TierGovernor } from './budget-core.mjs';

export const TIERS = [
  { name: 'high', size: 96, iterations: 20 },
  { name: 'medium', size: 64, iterations: 12 },
  { name: 'low', size: 32, iterations: 8 },
  { name: 'sprites', size: 0, iterations: 0 } // no grid: the caller draws a particle smoke preset instead
];

export function settings(input = {}) {
  const o = {
    size: input.size ?? 64, iterations: input.iterations ?? 12, diffusion: input.diffusion ?? 0, viscosity: input.viscosity ?? 0,
    buoyancy: input.buoyancy ?? 1.5, dissipation: input.dissipation ?? .15, vorticity: input.vorticity ?? 0
  };
  if (!Number.isInteger(o.size) || o.size < 8 || o.size > 128) throw Error('Smoke resolution is 8 to 128 cells.');
  if (!Number.isInteger(o.iterations) || o.iterations < 1 || o.iterations > 40) throw Error('Solver iterations are 1 to 40.');
  for (const [k, hi] of [['diffusion', 1], ['viscosity', 1], ['buoyancy', 20], ['dissipation', 5], ['vorticity', 50]]) {
    if (!Number.isFinite(o[k]) || o[k] < 0 || o[k] > hi) throw Error(`Invalid ${k}.`);
  }
  return o;
}

export function createSmoke(input) {
  const cfg = settings(input), N = cfg.size, S = N + 2, count = S * S;
  const at = (x, y) => x + y * S;
  let d = new Float32Array(count), d0 = new Float32Array(count);
  let u = new Float32Array(count), u0 = new Float32Array(count);
  let v = new Float32Array(count), v0 = new Float32Array(count);
  const curl = new Float32Array(count);

  function bounds(b, x) {
    for (let i = 1; i <= N; i++) {
      x[at(0, i)] = b === 1 ? -x[at(1, i)] : x[at(1, i)];
      x[at(N + 1, i)] = b === 1 ? -x[at(N, i)] : x[at(N, i)];
      x[at(i, 0)] = b === 2 ? -x[at(i, 1)] : x[at(i, 1)];
      x[at(i, N + 1)] = b === 2 ? -x[at(i, N)] : x[at(i, N)];
    }
    x[at(0, 0)] = .5 * (x[at(1, 0)] + x[at(0, 1)]);
    x[at(0, N + 1)] = .5 * (x[at(1, N + 1)] + x[at(0, N)]);
    x[at(N + 1, 0)] = .5 * (x[at(N, 0)] + x[at(N + 1, 1)]);
    x[at(N + 1, N + 1)] = .5 * (x[at(N, N + 1)] + x[at(N + 1, N)]);
  }
  function solve(b, x, x0, a, c) {
    for (let k = 0; k < cfg.iterations; k++) {
      for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) {
        x[at(i, j)] = (x0[at(i, j)] + a * (x[at(i - 1, j)] + x[at(i + 1, j)] + x[at(i, j - 1)] + x[at(i, j + 1)])) / c;
      }
      bounds(b, x);
    }
  }
  function diffuse(b, x, x0, rate, dt) {
    const a = dt * rate * N * N;
    if (a === 0) { x.set(x0); return; }
    solve(b, x, x0, a, 1 + 4 * a);
  }
  function advect(b, out, src, uu, vv, dt) {
    const dt0 = dt * N;
    for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) {
      let x = i - dt0 * uu[at(i, j)], y = j - dt0 * vv[at(i, j)];
      x = Math.min(N + .5, Math.max(.5, x)); y = Math.min(N + .5, Math.max(.5, y));
      const i0 = x | 0, j0 = y | 0, s1 = x - i0, s0 = 1 - s1, t1 = y - j0, t0 = 1 - t1;
      out[at(i, j)] = s0 * (t0 * src[at(i0, j0)] + t1 * src[at(i0, j0 + 1)]) + s1 * (t0 * src[at(i0 + 1, j0)] + t1 * src[at(i0 + 1, j0 + 1)]);
    }
    bounds(b, out);
  }
  function project(uu, vv, p, div) {
    const h = 1 / N;
    for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) {
      div[at(i, j)] = -.5 * h * (uu[at(i + 1, j)] - uu[at(i - 1, j)] + vv[at(i, j + 1)] - vv[at(i, j - 1)]);
      p[at(i, j)] = 0;
    }
    bounds(0, div); bounds(0, p);
    solve(0, p, div, 1, 4);
    for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) {
      uu[at(i, j)] -= .5 * (p[at(i + 1, j)] - p[at(i - 1, j)]) / h;
      vv[at(i, j)] -= .5 * (p[at(i, j + 1)] - p[at(i, j - 1)]) / h;
    }
    bounds(1, uu); bounds(2, vv);
  }

  return {
    config: cfg,
    size: N,
    // Cells are 1..N; x and y are in 0..1 so a scene can map them to world units.
    addDensity(x, y, amount) {
      const i = Math.min(N, Math.max(1, Math.round(x * N))), j = Math.min(N, Math.max(1, Math.round(y * N)));
      if (!Number.isFinite(amount) || amount < 0) throw Error('Invalid smoke amount.');
      d[at(i, j)] += amount;
    },
    // A smooth round source. A single-cell spike loses mass to semi-Lagrangian advection, a blob does not.
    addBlob(x, y, radius, amount) {
      if (!Number.isFinite(amount) || amount < 0 || !(radius > 0 && radius <= .5)) throw Error('Invalid smoke source.');
      const cx = x * N, cy = y * N, r = Math.max(1.5, radius * N), cells = [];
      let weight = 0;
      for (let j = Math.max(1, Math.floor(cy - r)); j <= Math.min(N, Math.ceil(cy + r)); j++) {
        for (let i = Math.max(1, Math.floor(cx - r)); i <= Math.min(N, Math.ceil(cx + r)); i++) {
          const w = Math.max(0, 1 - Math.hypot(i - cx, j - cy) / r);
          if (w > 0) { cells.push([i, j, w]); weight += w; }
        }
      }
      for (const [i, j, w] of cells) d[at(i, j)] += amount * w / weight;
    },
    addVelocity(x, y, vx, vy) {
      const i = Math.min(N, Math.max(1, Math.round(x * N))), j = Math.min(N, Math.max(1, Math.round(y * N)));
      u[at(i, j)] += vx; v[at(i, j)] += vy;
    },
    step(dt = 1 / 30) {
      if (!(dt > 0 && dt <= .1)) throw Error('Invalid smoke step.');
      for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) {
        v[at(i, j)] += cfg.buoyancy * d[at(i, j)] * dt; // y grows upward; smoke rises
      }
      if (cfg.vorticity > 0) {
        for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) {
          curl[at(i, j)] = .5 * (v[at(i + 1, j)] - v[at(i - 1, j)] - u[at(i, j + 1)] + u[at(i, j - 1)]);
        }
        for (let j = 2; j < N; j++) for (let i = 2; i < N; i++) {
          let dx = Math.abs(curl[at(i + 1, j)]) - Math.abs(curl[at(i - 1, j)]), dy = Math.abs(curl[at(i, j + 1)]) - Math.abs(curl[at(i, j - 1)]);
          const len = Math.hypot(dx, dy) + 1e-5;
          dx /= len; dy /= len;
          u[at(i, j)] += cfg.vorticity * dt * dy * curl[at(i, j)];
          v[at(i, j)] -= cfg.vorticity * dt * dx * curl[at(i, j)];
        }
      }
      diffuse(1, u0, u, cfg.viscosity, dt); diffuse(2, v0, v, cfg.viscosity, dt);
      project(u0, v0, u, v);
      advect(1, u, u0, u0, v0, dt); advect(2, v, v0, u0, v0, dt);
      project(u, v, u0, v0);
      diffuse(0, d0, d, cfg.diffusion, dt);
      advect(0, d, d0, u, v, dt);
      const fade = Math.exp(-cfg.dissipation * dt);
      for (let i = 0; i < count; i++) d[i] *= fade;
    },
    total() { let t = 0; for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) t += d[at(i, j)]; return t; },
    // Mean vertical position of the density (0 bottom, 1 top), to check that smoke rises.
    height() {
      let m = 0, t = 0;
      for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) { m += d[at(i, j)] * (j - .5) / N; t += d[at(i, j)]; }
      return t ? m / t : 0;
    },
    divergence() {
      let s = 0;
      for (let j = 2; j < N; j++) for (let i = 2; i < N; i++) s += Math.abs(u[at(i + 1, j)] - u[at(i - 1, j)] + v[at(i, j + 1)] - v[at(i, j - 1)]) * .5;
      return s / (N * N);
    },
    // Density as 8-bit values for a texture upload; row 0 is the top.
    pixels() {
      const out = new Uint8ClampedArray(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) out[j * N + i] = Math.min(255, d[at(i + 1, N - j)] * 255);
      return out;
    }
  };
}

// Cost grows about with cells x iterations. From the gridless tier there is nothing to scale from, so the
// next tier up is probed after the usual wait.
export class Governor extends TierGovernor {
  constructor({ start = 'medium', ...options } = {}) {
    super(TIERS, { ...options, start, cost: t => t.size ? t.size * t.size * t.iterations : 0 });
  }
}

export function fallbackPreset() { return 'dust'; }
