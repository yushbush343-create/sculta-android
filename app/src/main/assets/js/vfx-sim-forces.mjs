// Force fields for the CPU particle simulation (G8.13). Every force changes velocity only.
// Strengths are accelerations (m/s^2) except drag and wind, which are rates (1/s).
const hash = (x, y, z, seed) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ seed;
  h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D);
  h = Math.imul(h ^ (h >>> 12), 0x297A2D39);
  return h ^ (h >>> 15);
};
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
const slope = t => 30 * t * t * (t - 1) * (t - 1);

// Three independent channels of value noise, each -1..1. One hash feeds all three channels.
export function valueNoise(x, y, z, seed, out) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const u = fade(x - ix), v = fade(y - iy), w = fade(z - iz);
  let a = 0, b = 0, c = 0;
  for (let k = 0; k < 8; k++) {
    const h = hash(ix + (k & 1), iy + (k >> 1 & 1), iz + (k >> 2), seed);
    const m = (k & 1 ? u : 1 - u) * (k & 2 ? v : 1 - v) * (k & 4 ? w : 1 - w);
    a += m * ((h & 1023) / 511.5 - 1); b += m * ((h >>> 10 & 1023) / 511.5 - 1); c += m * ((h >>> 20 & 1023) / 511.5 - 1);
  }
  out[0] = a; out[1] = b; out[2] = c;
}
// Curl of that noise, from analytic derivatives, so the flow neither gathers nor thins particles.
export function curlNoise(x, y, z, seed, out) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const u = fade(x - ix), v = fade(y - iy), w = fade(z - iz), du = slope(x - ix), dv = slope(y - iy), dw = slope(z - iz);
  let ay = 0, az = 0, bx = 0, bz = 0, cx = 0, cy = 0;
  for (let k = 0; k < 8; k++) {
    const h = hash(ix + (k & 1), iy + (k >> 1 & 1), iz + (k >> 2), seed);
    const a = (h & 1023) / 511.5 - 1, b = (h >>> 10 & 1023) / 511.5 - 1, c = (h >>> 20 & 1023) / 511.5 - 1;
    const wx = k & 1 ? u : 1 - u, wy = k & 2 ? v : 1 - v, wz = k & 4 ? w : 1 - w;
    const gx = (k & 1 ? du : -du) * wy * wz, gy = (k & 2 ? dv : -dv) * wx * wz, gz = (k & 4 ? dw : -dw) * wx * wy;
    ay += a * gy; az += a * gz; bx += b * gx; bz += b * gz; cx += c * gx; cy += c * gy;
  }
  out[0] = cy - bz; out[1] = az - cx; out[2] = bx - ay;
}

const rotate = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const zero = v => !v[0] && !v[1] && !v[2];
const tmp = [0, 0, 0];

const APPLY = {
  gravity({ vector, strength }, { velocity: v, count }, dt) {
    const g = zero(vector) ? [0, -9.81, 0] : vector, x = g[0] * strength * dt, y = g[1] * strength * dt, z = g[2] * strength * dt;
    for (let i = 0; i < count * 3; i += 3) { v[i] += x; v[i + 1] += y; v[i + 2] += z; }
  },
  drag({ strength }, { velocity: v, count }, dt) {
    const k = Math.exp(-Math.max(0, strength) * dt);
    for (let i = 0; i < count * 3; i++) v[i] *= k;
  },
  wind({ vector, strength }, { velocity: v, count }, dt) {
    const k = 1 - Math.exp(-Math.max(0, strength) * dt), [x, y, z] = vector;
    for (let i = 0; i < count * 3; i += 3) { v[i] += (x - v[i]) * k; v[i + 1] += (y - v[i + 1]) * k; v[i + 2] += (z - v[i + 2]) * k; }
  },
  noise(f, pool, dt, frame, time, seed) { flow(valueNoise, f, pool, dt, time, seed); },
  turbulence(f, pool, dt, frame, time, seed) { flow(curlNoise, f, pool, dt, time, seed); },
  attract(f, { position: p, velocity: v, count }, dt, frame) {
    const [cx, cy, cz] = centre(f, frame);
    for (let i = 0; i < count * 3; i += 3) {
      const x = cx - p[i], y = cy - p[i + 1], z = cz - p[i + 2], d = Math.hypot(x, y, z);
      if (d >= f.radius || d < 1e-6) continue;
      const k = f.strength * (1 - d / f.radius) * dt / d;
      v[i] += x * k; v[i + 1] += y * k; v[i + 2] += z * k;
    }
  },
  vortex(f, { position: p, velocity: v, count }, dt, frame) {
    const [cx, cy, cz] = centre(f, frame), a = rotate(frame.m, zero(f.vector) ? [0, 1, 0] : f.vector), l = Math.hypot(...a);
    const ax = a[0] / l, ay = a[1] / l, az = a[2] / l;
    for (let i = 0; i < count * 3; i += 3) {
      const x = p[i] - cx, y = p[i + 1] - cy, z = p[i + 2] - cz;
      const tx = ay * z - az * y, ty = az * x - ax * z, tz = ax * y - ay * x, d = Math.hypot(tx, ty, tz); // d: distance from the axis
      if (d >= f.radius || d < 1e-6) continue;
      const k = f.strength * (1 - d / f.radius) * dt / d;
      v[i] += tx * k; v[i + 1] += ty * k; v[i + 2] += tz * k;
    }
  },
  // Grid of dims[0] x dims[1] x dims[2] vectors, x fastest, spanning +-radius around position.
  field(f, { position: p, velocity: v, count }, dt, frame) {
    if (!f.data.length || !f.radius) return;
    const [cx, cy, cz] = centre(f, frame), m = frame.m, [nx, ny, nz] = f.dims, r = f.radius;
    for (let i = 0; i < count * 3; i += 3) {
      const x = p[i] - cx, y = p[i + 1] - cy, z = p[i + 2] - cz;
      const lx = m[0] * x + m[3] * y + m[6] * z, ly = m[1] * x + m[4] * y + m[7] * z, lz = m[2] * x + m[5] * y + m[8] * z;
      if (Math.abs(lx) > r || Math.abs(ly) > r || Math.abs(lz) > r) continue;
      const gx = (lx / r + 1) / 2 * (nx - 1), gy = (ly / r + 1) / 2 * (ny - 1), gz = (lz / r + 1) / 2 * (nz - 1);
      const x0 = Math.floor(gx), y0 = Math.floor(gy), z0 = Math.floor(gz), u = gx - x0, w = gy - y0, q = gz - z0;
      tmp[0] = tmp[1] = tmp[2] = 0;
      for (let k = 0; k < 8; k++) {
        const s = (k & 1 ? u : 1 - u) * (k & 2 ? w : 1 - w) * (k & 4 ? q : 1 - q);
        if (!s) continue; // also keeps the last cell from reading past the grid
        const at = 3 * (x0 + (k & 1) + nx * (y0 + (k >> 1 & 1) + ny * (z0 + (k >> 2))));
        tmp[0] += s * f.data[at]; tmp[1] += s * f.data[at + 1]; tmp[2] += s * f.data[at + 2];
      }
      const k = f.strength * dt, a = rotate(m, tmp);
      v[i] += a[0] * k; v[i + 1] += a[1] * k; v[i + 2] += a[2] * k;
    }
  }
};
function flow(noise, { strength, scale }, { position: p, velocity: v, count }, dt, time, seed) {
  const k = strength * dt, sx = time * .31, sy = time * .43, sz = time * .37; // drift so the flow changes over time
  for (let i = 0; i < count * 3; i += 3) {
    noise(p[i] * scale + sx, p[i + 1] * scale + sy, p[i + 2] * scale + sz, seed, tmp);
    v[i] += tmp[0] * k; v[i + 1] += tmp[1] * k; v[i + 2] += tmp[2] * k;
  }
}
const centre = (f, frame) => rotate(frame.m, f.position).map((x, k) => x + frame.t[k]);

export function checkForces(forces) {
  for (const f of forces) {
    if (f.type !== 'field' || !f.data.length) continue;
    if (!f.dims.every(n => Number.isInteger(n) && n >= 1) || f.dims[0] * f.dims[1] * f.dims[2] * 3 !== f.data.length) {
      throw new RangeError('Vector field dims do not match its data.');
    }
  }
}
// frame {m, t}: placement of force positions, axes and fields. Gravity and wind always use world axes.
export function applyForces(forces, pool, dt, frame, time, seed) {
  for (const f of forces) APPLY[f.type](f, pool, dt, frame, time, seed);
}
