// Gap 8 volumes (G8.21-G8.24): smoke, fire and explosions on the gap 7 gas solver, clouds and fog from a baked noise field.
// Positions, sizes and wind are in metres; the solver works in box lengths, so this file converts between the two.
import { num, vec, ident, rng, normalizeEmitter, LIMITS } from './vfx-contract.mjs';
import { createVolumeSolver, VOLUME_SCHEMA, VOLUME_SCHEMA_VERSION } from './vfx-volume-solver.mjs';
import { renderSlice } from './vfx-volume-render-slice.mjs';
import { TierGovernor } from './budget-core.mjs';

export const VOLUME_KINDS = Object.freeze(['smoke', 'fire', 'explosion', 'cloud', 'fog']);
export const VOLUME_EVENTS = Object.freeze(['ignite', 'shock', 'burnout']);
export const DEBUG_FIELDS = Object.freeze(['composite', 'density', 'temperature', 'fuel', 'pressure', 'solid']);
// 'flat' is the low-cost fallback: a one-cell-deep grid shown through the same shader.
// 'high' is for desktops and tablets: see the timings in docs/gap8-notes/volume.md.
export const VOLUME_QUALITY = Object.freeze({
  high: Object.freeze({ resolution: 40, iterations: 14, substeps: 3, raySteps: 64, shadowSteps: 6, detail: 1 }),
  medium: Object.freeze({ resolution: 28, iterations: 10, substeps: 2, raySteps: 40, shadowSteps: 4, detail: 1 }),
  low: Object.freeze({ resolution: 20, iterations: 8, substeps: 2, raySteps: 24, shadowSteps: 2, detail: 1 }),
  flat: Object.freeze({ resolution: 32, iterations: 8, substeps: 2, raySteps: 12, shadowSteps: 0, detail: 0 })
});
const TICK = 1 / 30, MAX_CATCH_UP = 4, MAX_SEEK = 600, DENSITY_CAP = 50, EXPAND = .3, NOISE = 32;
const MAX_CELLS = 512 * 1024; // the solver's own limit
const FIELDS = ['density', 'fuel', 'temperature', 'u', 'v', 'w'];
const pick = (v, d, options, name) => {
  const x = v ?? d;
  if (!options.includes(x)) throw new RangeError(`Invalid ${name}.`);
  return x;
};
const list = (v, d, max, name) => {
  const x = v ?? d;
  if (!Array.isArray(x) || x.length > max) throw new RangeError(`${name} takes at most ${max} entries.`);
  return x;
};
const whole = (v, d, lo, hi, name) => {
  const x = num(v, d, lo, hi, name);
  if (!Number.isInteger(x)) throw new RangeError(`${name} must be a whole number.`);
  return x;
};
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
// Row-major matrix for Euler XYZ, as in vfx-sim.mjs and three.js. unturn() applies its inverse.
export const euler = ([x, y, z]) => {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
};
const turn = (m, v) => [0, 3, 6].map(r => m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]);
export const unturn = (m, v) => [0, 1, 2].map(c => m[c] * v[0] + m[c + 3] * v[1] + m[c + 6] * v[2]);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const KIND = {
  smoke: { size: [2, 3, 2], density: 3, fuel: 0, heat: .3, color: [.72, .74, .78], extinction: 10, emission: 0, speed: .5, dissipation: .35 },
  fire: { size: [1.5, 2.5, 1.5], density: .3, fuel: 5, heat: 1.1, color: [.12, .11, .1], extinction: 5, emission: 14, speed: .4, dissipation: .9 },
  explosion: { size: [6, 6, 6], density: .8, fuel: 3, heat: 1.2, color: [.2, .18, .17], extinction: 34, emission: 70, speed: 0, dissipation: .2 },
  cloud: { size: [12, 5, 12], density: 1, fuel: 0, heat: 0, color: [.95, .96, 1], extinction: 22, emission: 0, speed: 0, dissipation: 0 },
  fog: { size: [20, 3, 20], density: 1, fuel: 0, heat: 0, color: [.8, .84, .9], extinction: 1.1, emission: 0, speed: 0, dissipation: 0 }
};

export function normalizeVolume(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Invalid volume.');
  const v = input, kind = pick(v.kind, 'smoke', VOLUME_KINDS, 'volume kind'), d = KIND[kind];
  const size = vec(v.size, d.size, 'volume size', .05, 1000), longest = Math.max(...size), quality = pick(v.quality, 'low', Object.keys(VOLUME_QUALITY), 'volume quality');
  const wind = vec(v.wind, [0, 0, 0], 'wind', -100, 100), source = v.source ?? {}, shock = v.shock ?? {}, q = VOLUME_QUALITY[quality];
  const override = (key, lo, hi) => (v[key] == null ? null : whole(v[key], q[key], lo, hi, key));
  return {
    id: ident(v.id, 'volume'), kind, enabled: v.enabled !== false,
    position: vec(v.position, [0, size[1] / 2, 0], 'volume position'), size, quality,
    // Euler XYZ in radians about the box centre. The gas turns with the box, so lift points along its own up axis.
    rotation: vec(v.rotation, [0, 0, 0], 'volume rotation'),
    // null means "take it from the quality level"
    resolution: override('resolution', 8, 96), iterations: override('iterations', 1, 60),
    raySteps: override('raySteps', 8, 128), shadowSteps: override('shadowSteps', 0, 16),
    seed: whole(v.seed, 1, 0, 2 ** 31, 'seed'),
    delay: num(v.delay, 0, 0, 600, 'delay'), duration: num(v.duration, 600, .05, 600, 'duration'),
    wind, boundary: pick(v.boundary, wind[0] || wind[2] ? 'open' : 'open-top', ['closed', 'open-top', 'open'], 'boundary'),
    // source position is an offset from the box centre
    source: {
      position: vec(source.position, [0, kind === 'explosion' ? -size[1] * .15 : -size[1] * .38, 0], 'source position'),
      radius: num(source.radius, Math.min(...size) * (kind === 'explosion' ? .16 : .2), .001, 500, 'source radius'),
      speed: num(source.speed, d.speed, -100, 100, 'source speed')
    },
    // density and fuel are added per second at the source centre (per blast for explosions); heat is a target temperature
    density: num(v.density, d.density, 0, 50, 'density'), fuel: num(v.fuel, d.fuel, 0, 50, 'fuel'), heat: num(v.heat, d.heat, 0, 2, 'heat'),
    // lift is in box lengths per second squared, so an effect keeps its look when the box is scaled
    buoyancy: num(v.buoyancy, kind === 'explosion' ? .1 : .6, 0, 40, 'buoyancy'), heatLift: num(v.heatLift, kind === 'explosion' ? .7 : 2.4, 0, 40, 'heat lift'),
    vorticity: num(v.vorticity, 20, 0, 50, 'vorticity'), turbulence: num(v.turbulence, kind === 'smoke' ? 6 : 2, 0, 20, 'turbulence'),
    dissipation: num(v.dissipation, d.dissipation, 0, 10, 'dissipation'), cooling: num(v.cooling, kind === 'explosion' ? .7 : 1.1, 0, 20, 'cooling'),
    bursts: [...list(v.bursts, [0], LIMITS.bursts, 'bursts')].map(t => num(t, 0, 0, 600, 'burst time')).sort((a, b) => a - b),
    shock: { radius: num(shock.radius, longest, 0, 1000, 'shock radius'), duration: num(shock.duration, .4, .02, 10, 'shock duration'), push: num(shock.push, 8, 0, 1000, 'shock push') },
    links: list(v.links, [], LIMITS.links, 'volume links').map(l => ({ on: pick(l?.on, 'ignite', VOLUME_EVENTS, 'volume event'), emitter: ident(l?.emitter, 'linked emitter'), count: whole(l.count, 20, 1, 1000, 'event count') })),
    coverage: num(v.coverage, .75, 0, 1, 'coverage'), softness: num(v.softness, .25, .01, 1, 'softness'), patchiness: num(v.patchiness, .85, 0, 1, 'patchiness'),
    scale: num(v.scale, Math.min(longest / 3, Math.min(...size) * (kind === 'fog' ? 3 : .8)), .01, 1000, 'noise scale'), churn: num(v.churn, 0, -100, 100, 'churn'),
    falloff: num(v.falloff, kind === 'fog' ? 3 / size[1] : 0, 0, 100, 'height falloff'),
    // extinction and emission are per metre at density 1
    color: vec(v.color, d.color, 'volume colour', 0, 1), extinction: num(v.extinction, d.extinction / Math.min(...size), 0, 1000, 'extinction'),
    anisotropy: num(v.anisotropy, kind === 'cloud' || kind === 'fog' ? .55 : .3, -.9, .9, 'scattering direction'), emission: num(v.emission, d.emission / Math.min(...size), 0, 1000, 'emission'),
    fade: num(v.fade, kind === 'fog' ? .3 : .08, 0, .5, 'edge fade')
  };
}

const procedural = def => def.kind === 'cloud' || def.kind === 'fog';

// Effective settings: quality level plus overrides, with cubic cells fitted to the box.
export function volumeProfile(def) {
  const q = VOLUME_QUALITY[def.quality], profile = { ...q };
  for (const key of ['resolution', 'iterations', 'raySteps', 'shadowSteps']) if (def[key] != null) profile[key] = def[key];
  const cell = Math.max(...def.size) / profile.resolution;
  profile.dims = def.size.map(s => Math.max(4, Math.round(s / cell)));
  if (def.quality === 'flat') profile.dims[2] = 1;
  const cells = profile.dims.reduce((a, b) => a * b);
  if (cells > MAX_CELLS) throw new RangeError(`This volume needs ${cells} cells; the limit is ${MAX_CELLS}.`);
  profile.cell = cell;
  return profile;
}

export function estimateVolume(input) {
  const def = normalizeVolume(input), p = volumeProfile(def), [nx, ny, nz] = p.dims, cells = nx * ny * nz;
  const padded = (nx + 2) * (ny + 2) * (nz > 1 ? nz + 2 : 1);
  // Solver: 19 float fields and a byte mask, plus one scratch field here. Clouds and fog: density, a zero temperature field and the noise tile.
  const cpuBytes = procedural(def) ? padded * 8 + NOISE ** 3 * 4 : padded * (20 * 4 + 1) + (def.kind === 'explosion' ? NOISE ** 3 * 4 : 0);
  return { dims: p.dims, cells, cpuBytes, textureBytes: cells * 2, // two 8-bit channels, held once more by the renderer for upload
    totalBytes: cpuBytes + cells * 4, cost: cells * (procedural(def) ? 1 : p.iterations * p.substeps) };
}

// Tileable value noise, three octaves, stretched to 0..1.
export function noiseTile(seed) {
  const random = rng(seed), out = new Float32Array(NOISE ** 3);
  for (const [period, gain] of [[4, 1], [8, .5], [16, .25]]) {
    const lattice = Float32Array.from({ length: period ** 3 }, random), step = NOISE / period;
    // Per axis position: lattice cell, next cell (wrapping) and blend weight.
    const a = Array.from({ length: NOISE }, (_, n) => Math.floor(n / step)), b = a.map(n => (n + 1) % period), f = a.map((n, i) => smooth(0, 1, i / step - n));
    for (let i = 0, z = 0; z < NOISE; z++) for (let y = 0; y < NOISE; y++) {
      const row = (yy, zz) => (yy + zz * period) * period, r00 = row(a[y], a[z]), r10 = row(b[y], a[z]), r01 = row(a[y], b[z]), r11 = row(b[y], b[z]);
      for (let x = 0; x < NOISE; x++, i++) {
        const p = a[x], q = b[x], t = f[x], at = r => lattice[r + p] + (lattice[r + q] - lattice[r + p]) * t;
        const near = at(r00) + (at(r10) - at(r00)) * f[y], far = at(r01) + (at(r11) - at(r01)) * f[y];
        out[i] += (near + (far - near) * f[z]) * gain;
      }
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const n of out) { lo = Math.min(lo, n); hi = Math.max(hi, n); }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
  return out;
}
function sampleTile(tile, x, y, z) {
  const xf = Math.floor(x), yf = Math.floor(y), zf = Math.floor(z), fx = x - xf, fy = y - yf, fz = z - zf, m = NOISE - 1;
  const x0 = xf & m, x1 = xf + 1 & m, y0 = (yf & m) * NOISE, y1 = (yf + 1 & m) * NOISE, z0 = (zf & m) * NOISE * NOISE, z1 = (zf + 1 & m) * NOISE * NOISE;
  const mix = (a, b, t) => a + (b - a) * t;
  return mix(mix(mix(tile[x0 + y0 + z0], tile[x1 + y0 + z0], fx), mix(tile[x0 + y1 + z0], tile[x1 + y1 + z0], fx), fy),
    mix(mix(tile[x0 + y0 + z1], tile[x1 + y0 + z1], fx), mix(tile[x0 + y1 + z1], tile[x1 + y1 + z1], fx), fy), fz);
}

function createCloudField(def, dims) {
  const [nx, ny, nz] = dims, stride = [nx + 2, ny + 2, nz > 1 ? nz + 2 : 1], count = stride[0] * stride[1] * stride[2];
  const density = new Float32Array(count), temperature = new Float32Array(count), tile = noiseTile(def.seed), perMetre = NOISE / 4 / def.scale;
  const state = { schema: VOLUME_SCHEMA, version: VOLUME_SCHEMA_VERSION, dims: [...dims], stride, is3D: nz > 1, ambientTemp: 0, density, temperature };
  return {
    state,
    bake(offset) {
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = (i + .5) / nx, y = (j + .5) / ny, z = nz > 1 ? (k + .5) / nz : .5;
        const n = sampleTile(tile, (x * def.size[0] - offset[0]) * perMetre, (y * def.size[1] - offset[1]) * perMetre, (z * def.size[2] - offset[2]) * perMetre);
        let d;
        if (def.kind === 'fog') d = 1 - def.patchiness + def.patchiness * n;
        else {
          // Flat-bottomed ellipsoid; coverage shrinks towards its edge so noise carves the outline.
          const up = y > .3 ? (y - .3) / .7 : (.3 - y) / .3;
          const envelope = 1 - smooth(.5, 1, Math.hypot(x * 2 - 1, up, z * 2 - 1));
          d = envelope && clamp((n - 1 + def.coverage * envelope) / def.softness, 0, 1);
        }
        density[i + 1 + (j + 1) * stride[0] + (nz > 1 ? k + 1 : 0) * stride[0] * stride[1]] = d * def.density * Math.exp(-def.falloff * y * def.size[1]);
      }
    }
  };
}

// Between world space and the upright box the solver works in.
export function volumeSpace(def) {
  const matrix = euler(def.rotation), tilted = def.rotation.some(Boolean), c = def.position; // an upright box keeps positions exact
  const toWorld = p => (tilted ? turn(matrix, p.map((x, a) => x - c[a])).map((x, a) => x + c[a]) : [...p]);
  const toBox = p => (tilted ? unturn(matrix, p.map((x, a) => x - c[a])).map((x, a) => x + c[a]) : [...p]);
  return { matrix, toWorld, toBox, contains: p => toBox(p).every((x, a) => Math.abs(x - c[a]) <= def.size[a] / 2 + 1e-9), source: toWorld(c.map((x, a) => x + def.source.position[a])) };
}

// Pushes world-space particles that shock fronts passed between their previous and current radius. Returns how many were hit.
export function pushParticles(shocks, { radius, push: strength }, pool) {
  let hits = 0;
  for (const s of shocks) for (let i = 0; i < pool.count; i++) {
    const o = i * 3, x = pool.position[o] - s.position[0], y = pool.position[o + 1] - s.position[1], z = pool.position[o + 2] - s.position[2], d = Math.hypot(x, y, z);
    if (d < s.previous || d >= s.radius) continue;
    const push = strength * (1 - d / radius), n = d || 1;
    pool.velocity[o] += x / n * push; pool.velocity[o + 1] += (d ? y / n : 1) * push; pool.velocity[o + 2] += z / n * push;
    hits++;
  }
  return hits;
}

export function createVolume(input) {
  const def = normalizeVolume(input), length = Math.max(...def.size), low = def.position.map((p, a) => p - def.size[a] / 2);
  const { matrix, toWorld, toBox, contains } = volumeSpace(def), source = def.position.map((p, a) => p + def.source.position[a]);
  const random = rng(def.seed);
  let profile, solver = null, field = null, scratch = null;
  const tile = def.kind === 'explosion' ? noiseTile(def.seed) : null; // breaks the fireball into lumps
  let ticks = 0, spare = 0, dropped = 0, version = 0, nextBurst = 0, burning = null, tickMs = 0, disposed = false;
  let applied = new WeakSet();
  let blasts = [], shocks = [], events = [], drift = [0, 0, 0];

  function build() {
    profile = volumeProfile(def);
    if (procedural(def)) { solver = null; field = createCloudField(def, profile.dims); return; }
    solver = createVolumeSolver({
      dims: profile.dims, qualityProfile: 'custom', iterations: profile.iterations, maxSubsteps: profile.substeps, seed: def.seed,
      boundaryMode: def.boundary, wind: unturn(matrix, def.wind).map(w => w / length), windDrag: 2, buoyancy: def.buoyancy, thermalBuoyancy: def.heatLift,
      vorticity: def.vorticity, dissipation: def.dissipation, coolingRate: def.cooling, enableFire: def.kind !== 'smoke', burnRate: 5,
      heatRelease: 1.3, smokeYield: def.kind === 'explosion' ? 2.5 : .8
    });
    scratch = new Float32Array(solver.getStateView().density.length);
  }
  build();
  const state = () => (solver ? solver.getStateView() : field.state);

  // Calls fn(cell, falloff 0..1, offset in cells) for the cells of a ball given in metres.
  function inBall(centre, radius, fn) {
    const s = solver.getStateView(), [nx, ny, nz] = s.dims, [sx, sy] = s.stride, size = [nx, ny, nz].map((n, a) => def.size[a] / n);
    const c = centre.map((p, a) => (p - low[a]) / size[a] + .5), r = size.map(h => Math.max(1.5, radius / h));
    if (nz === 1) { c[2] = 0; r[2] = 1; }
    const lo = a => Math.max(nz === 1 && a === 2 ? 0 : 1, Math.ceil(c[a] - r[a])), hi = a => (nz === 1 && a === 2 ? 0 : Math.min(s.dims[a], Math.floor(c[a] + r[a])));
    for (let k = lo(2); k <= hi(2); k++) for (let j = lo(1); j <= hi(1); j++) for (let i = lo(0); i <= hi(0); i++) {
      const x = i - c[0], y = j - c[1], z = k - c[2], d = Math.hypot(x / r[0], y / r[1], z / r[2]), cell = i + j * sx + k * sx * sy;
      if (d < 1 && !s.solid[cell]) fn(cell, 1 - smooth(0, 1, d), x, y, z, s);
    }
  }
  function shake(s, cell, amount) {
    s.u[cell] += (random() - .5) * amount; s.v[cell] += (random() - .5) * amount;
    if (s.is3D) s.w[cell] += (random() - .5) * amount;
  }
  const lump = (cell, s) => {
    const [sx, sy] = s.stride, k = NOISE / 4 * profile.cell / (def.source.radius * 1.5);
    return sampleTile(tile, cell % sx * k, Math.floor(cell / sx) % sy * k, Math.floor(cell / (sx * sy)) * k);
  };
  function emit(dt) {
    const fire = def.kind === 'fire', speed = def.source.speed / length, follow = 1 - Math.exp(-10 * dt), t = ticks * TICK, phase = def.seed * 2.4;
    // A slow sway of the whole source survives the pressure solve; per-cell noise mostly cancels out.
    const sway = def.turbulence * dt * .5, su = Math.sin(t * 5.3 + phase) + Math.sin(t * 11.7 + phase * 3), sw = Math.sin(t * 6.1 + phase * 2) + Math.sin(t * 9.2 + phase);
    inBall(source, def.source.radius, (cell, w, x, y, z, s) => {
      s.density[cell] = Math.min(DENSITY_CAP, s.density[cell] + def.density * w * dt);
      if (fire) s.fuel[cell] = Math.min(DENSITY_CAP, s.fuel[cell] + def.fuel * w * dt);
      s.temperature[cell] = Math.max(s.temperature[cell], def.heat * w);
      s.v[cell] += (speed - s.v[cell]) * w * follow;
      s.u[cell] += su * sway * w; if (s.is3D) s.w[cell] += sw * sway * w;
      shake(s, cell, def.turbulence * w * dt);
    });
  }
  function blast(position) {
    inBall(position, def.source.radius, (cell, ball, x, y, z, s) => {
      const w = ball * (.5 + lump(cell, s));
      s.density[cell] = Math.min(DENSITY_CAP, s.density[cell] + def.density * w);
      s.fuel[cell] = Math.min(DENSITY_CAP, s.fuel[cell] + def.fuel * w);
      s.temperature[cell] = Math.max(s.temperature[cell], def.heat * ball);
      shake(s, cell, def.turbulence * w);
    });
    blasts.push({ position, age: 0 });
    if (def.shock.radius > 0) shocks.push({ position: toWorld(position), age: 0, previous: 0, radius: 0, strength: 1 });
    burning = position;
    raise('ignite', position);
    if (def.shock.radius > 0) raise('shock', position);
  }
  // The pressure solve removes any outward velocity, so the blast's growth is applied to the gas directly: a thinning radial advection.
  function expand(b, dt) {
    const rate = 8 * (1 - b.age / EXPAND), reach = def.source.radius * 4.5, s = solver.getStateView(), [sx, sy] = s.stride;
    for (const key of ['density', 'fuel', 'temperature']) {
      const a = s[key];
      scratch.set(a);
      inBall(b.position, reach, (cell, w, x, y, z) => {
        const pull = rate * w * dt * (.4 + 1.2 * lump(cell, s)), i = cell % sx, j = Math.floor(cell / sx) % sy, k = Math.floor(cell / (sx * sy));
        const fx = i - x * pull, fy = j - y * pull, fz = s.is3D ? k - z * pull : 0, x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
        const row = (yy, zz) => { const at = x0 + yy * sx + zz * sx * sy; return scratch[at] + ((scratch[at + 1] ?? 0) - scratch[at]) * (fx - x0); };
        const sheet = zz => { const p = row(y0, zz); return fy === y0 ? p : p + (row(y0 + 1, zz) - p) * (fy - y0); };
        const near = sheet(z0), value = fz === z0 ? near : near + (sheet(z0 + 1) - near) * (fz - z0);
        a[cell] = key === 'temperature' ? value : value / (1 + (s.is3D ? 3 : 2) * pull * .5);
      });
    }
  }
  function raise(type, position) {
    events.push({ type, position: toWorld(position), time: ticks * TICK, links: def.links.filter(l => l.on === type).map(({ emitter, count }) => ({ emitter, count })) });
    if (events.length > 256) events.shift(); // shortcut: oldest events are lost if the host never drains them
  }
  const flow = () => { const [x, y, z] = unturn(matrix, def.wind); return [x, y + def.churn, z]; };
  const hot = () => solver.getStateView().temperature.some(t => t >= solver.config.ignitionTemp);
  function tick() {
    const start = performance.now(), now = ticks * TICK - def.delay;
    if (solver) {
      if (def.kind === 'explosion') {
        while (nextBurst < def.bursts.length && now + 1e-9 >= def.bursts[nextBurst]) { nextBurst++; blast([...source]); }
      } else if (now + 1e-9 >= 0 && now < def.duration) emit(TICK);
      for (const b of blasts) { expand(b, TICK); b.age += TICK; }
      blasts = blasts.filter(b => b.age < EXPAND);
      solver.step(TICK);
      for (const s of shocks) {
        s.age += TICK;
        const t = Math.min(1, s.age / def.shock.duration);
        s.radius = def.shock.radius * t ** .4; // Sedov-Taylor growth of a point blast
        s.strength = (1 - t) ** 2;
      }
      if (burning && !hot()) { raise('burnout', burning); burning = null; }
    } else {
      drift = flow().map((w, a) => drift[a] + w * TICK);
    }
    ticks++;
    tickMs = performance.now() - start;
  }
  const alive = () => { if (disposed) throw new Error('This volume is disposed.'); };
  function reset() {
    alive();
    solver?.reset(); random.restore(def.seed);
    applied = new WeakSet();
    ticks = spare = nextBurst = 0; burning = null; blasts = []; shocks = []; events = []; drift = [0, 0, 0];
    field?.bake(drift);
    version++;
  }
  field?.bake(drift);

  return {
    def, source: toWorld(source),
    get grid() { return state(); },
    get profile() { return profile; },
    get solver() { return solver; },
    get time() { return ticks * TICK; },
    get version() { return version; }, // changes whenever the grid needs uploading again
    get drift() { return drift; },
    get shocks() { return shocks; },
    // Fixed tick: leftover time is kept for the next call, and a long stall is dropped instead of simulated.
    step(dt) {
      alive();
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid volume step.');
      if (!def.enabled) return;
      applied = new WeakSet();
      shocks = shocks.filter(s => s.age < def.shock.duration);
      for (const s of shocks) s.previous = s.radius;
      spare += dt;
      let n = Math.floor(spare / TICK + 1e-6);
      spare = Math.max(0, spare - n * TICK);
      if (n > MAX_CATCH_UP) { dropped += n - MAX_CATCH_UP; n = MAX_CATCH_UP; }
      for (let i = 0; i < n; i++) tick();
      if (!n) return;
      const moving = def.wind.some(Boolean) || def.churn;
      if (field && moving) field.bake(drift);
      if (solver || moving) version++;
    },
    // Replays from the start when going back. trigger() and setWind() calls are not part of the replay.
    seek(t) {
      alive();
      if (!Number.isFinite(t) || t < 0 || t > MAX_SEEK) throw new RangeError('Invalid volume time.');
      const target = Math.round(t / TICK);
      if (target < ticks) reset();
      if (field) { drift = flow().map((w, a) => drift[a] + w * TICK * (target - ticks)); ticks = target; field.bake(drift); }
      else while (ticks < target) tick();
      events = []; spare = 0; version++;
    },
    reset,
    // Sets off a blast at a world position, for example from a particle collision event. Returns false outside the box.
    trigger(position) {
      alive();
      const p = vec(position, [0, 0, 0], 'blast position');
      if (def.kind !== 'explosion' || !contains(p)) return false;
      blast(toBox(p)); version++;
      return true;
    },
    // For the shock fronts of the last step().
    applyShocks(pool) {
      if (applied.has(pool)) return 0;
      applied.add(pool);
      return pushParticles(shocks, def.shock, pool);
    },
    setWind(wind) { alive(); def.wind = vec(wind, [0, 0, 0], 'wind', -100, 100); solver?.setWind(unturn(matrix, def.wind).map(w => w / length)); },
    // Rebuilds the grid at another quality and carries the gas over, so adaptive quality does not restart the effect.
    setQuality(quality) {
      alive();
      pick(quality, 'medium', Object.keys(VOLUME_QUALITY), 'volume quality');
      if (quality === def.quality) return;
      const old = state();
      def.quality = quality;
      build();
      if (field) field.bake(drift);
      else {
        const s = solver.getStateView(), near = (i, n, m) => clamp(Math.floor((i - .5) / n * m) + 1, 1, m);
        const [nx, ny, nz] = s.dims, [ox, oy, oz] = old.dims;
        for (let k = nz > 1 ? 1 : 0; k <= (nz > 1 ? nz : 0); k++) for (let j = 1; j <= ny; j++) for (let i = 1; i <= nx; i++) {
          const to = i + j * s.stride[0] + k * s.stride[0] * s.stride[1];
          const from = near(i, nx, ox) + near(j, ny, oy) * old.stride[0] + (oz > 1 ? near(k || .5 + nz / 2, nz, oz) : 0) * old.stride[0] * old.stride[1];
          for (const key of FIELDS) s[key][to] = old[key][from];
        }
      }
      version++;
    },
    drainEvents() { const out = events; events = []; return out; },
    stats: () => ({ ...estimateVolume(def), tickMs, substeps: solver?.metrics().lastSubsteps ?? 0, droppedTicks: dropped, time: ticks * TICK }),
    dispose() { disposed = true; solver = null; scratch = null; blasts = []; shocks = []; events = []; }
  };
}

// Hands a volume's events to the particle simulation's trigger(emitterId, count, position) and returns them.
export function dispatchVolumeEvents(volume, sim) {
  const out = volume.drainEvents();
  // GPU readback pools are copies: a shock must be applied to the authoritative CPU state.
  if (volume.applyShocks && sim.emitters) {
    for (const emitter of sim.emitters) {
      if (!emitter.gpu && emitter.pool) volume.applyShocks(emitter.pool);
    }
    volume.clearShocks?.();
  }
  for (const e of out) for (const l of e.links) sim.trigger(l.emitter, l.count, e.position);
  return out;
}

export function debugSlice(volume, { field = 'composite', axis = 'z', index = .5, ...rest } = {}) {
  pick(field, 'composite', DEBUG_FIELDS, 'debug field'); pick(axis, 'z', ['x', 'y', 'z'], 'slice axis');
  return renderSlice(volume.grid, { ...rest, field, axis, index });
}

// The last tier has no grid: the host drops the volume and plays fallbackEmitter() instead.
export function createVolumeGovernor(options = {}) {
  const tiers = [...Object.entries(VOLUME_QUALITY).map(([name, q]) => ({ name, cost: name === 'flat' ? q.resolution ** 2 * q.iterations : q.resolution ** 3 * q.iterations })), { name: 'sprites', cost: 0 }];
  return new TierGovernor(tiers, { start: 'low', cost: t => t.cost, ...options });
}

// Particle stand-in for devices that cannot run or draw the volume.
export function fallbackEmitter(input) {
  const def = normalizeVolume(input), hot = def.kind === 'fire' || def.kind === 'explosion', burst = def.kind === 'explosion', still = procedural(def), r = Math.min(...def.size);
  return normalizeEmitter({
    id: `${def.id.slice(0, 40)}.sprites`, name: `${def.id} sprites`, seed: def.seed, max: 150, delay: def.delay, duration: burst ? Math.max(.5, (def.bursts.at(-1) ?? 0) + .1) : def.duration, loop: !burst,
    transform: { position: still ? def.position : def.position.map((p, a) => p + def.source.position[a]) },
    shape: still ? { type: 'box', extent: def.size.map(s => s * .35) } : { type: 'sphere', radius: def.source.radius },
    spawn: burst ? { rate: 0, bursts: def.bursts.map(time => ({ time, count: 40 })) } : { rate: still ? 8 : 24 },
    init: { lifetime: still ? [8, 12] : [1, 2], speed: still ? [0, 0] : burst ? [r * .3, r * .8] : [r * .1, r * .3], size: still ? [r * .5, r * .9] : [r * .2, r * .35], color: hot ? [1, 1, 1] : def.color, alpha: still ? .25 : .5 },
    forces: [{ type: 'wind', vector: def.wind }, ...(still ? [] : [{ type: 'gravity', vector: [0, r * .4, 0] }])],
    over: { size: [[0, .6], [1, 1.6]], alpha: [[0, 0], [.2, 1], [1, 0]], ...(hot && { color: [[0, 4, 2.4, .8], [.35, 1.6, .4, .08], [1, ...def.color]] }) },
    render: { blend: 'alpha', soft: r * .2 }
  });
}
