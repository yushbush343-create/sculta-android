// Sculta Gap 7 liquids (G7.14-G7.18): PBF/SPH preview solver, FLIP-lite 2D quality
// reference, obstacles, emitters/drains, cache/scrub/bake. Pure ES module, no DOM.
//
// Mutation model: simulation state lives in a `sim` object that stepLiquid() mutates.
// snapshotLiquid()/restoreLiquid()/cloneLiquidSim() give snapshot-safe copies. All inputs
// are validated and NaN/Infinity are rejected with RangeError.
//
// COUPLING MODES (explicit):
//   'one-way' : solids push liquid; liquid never pushes back. Returned `forces[i]` are zero.
//   'two-way' : solids push liquid AND each obstacle gets a force accumulator
//               { buoyancy, splash, force } for the host rigid-body solver to apply.
//               buoyancy = hydrostatic estimate (rho * submerged volume * -g, gravity-aligned
//               local fluid level); splash = impact impulse / dt (closing speed above the
//               resting threshold |g|*dt, so resting contact is NOT double counted).
//   The host owns obstacle integration; the liquid only reads position/velocity.
//   Obstacle boxes are axis-aligned; capsules are Y-aligned.

import { sampleField } from './sim-field.mjs';
import { createSeededRng, okResult, failResult, makePhysicsIssue, createBakeSampleContract } from './physics-contract.mjs';
import { extractLiquidSurface, classifyLiquidParticles } from './liquid-surface.mjs';

export const LIQUID_COUPLING_MODES = Object.freeze(['one-way', 'two-way']);
export const LIQUID_PROFILES = Object.freeze({
  low: Object.freeze({ spacingScale: 1.5, iterations: 3, substeps: 1, surfaceCellScale: 1.2, smoothIterations: 1, maxParticles: 4000, cacheFrames: 48 }),
  balanced: Object.freeze({ spacingScale: 1.0, iterations: 4, substeps: 2, surfaceCellScale: 1.0, smoothIterations: 2, maxParticles: 30000, cacheFrames: 96 }),
  high: Object.freeze({ spacingScale: 0.75, iterations: 5, substeps: 3, surfaceCellScale: 0.8, smoothIterations: 3, maxParticles: 100000, cacheFrames: 192 }),
  'offline-bake': Object.freeze({ spacingScale: 0.5, iterations: 8, substeps: 4, surfaceCellScale: 0.6, smoothIterations: 4, maxParticles: 400000, cacheFrames: 512 })
});

export function resolveLiquidProfile(name = 'balanced') {
  const p = LIQUID_PROFILES[name];
  if (!p) throw new RangeError(`Unknown liquid profile "${String(name)}". Use low, balanced, high or offline-bake.`);
  return { name, ...p };
}

// ---------- validation helpers ----------
function fin(v, label) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`${label} must be a finite number.`);
  return v;
}
function pos(v, label) {
  fin(v, label);
  if (v <= 0) throw new RangeError(`${label} must be > 0.`);
  return v;
}
function vec3(v, label, fallback) {
  if (v === undefined && fallback) return fallback.slice();
  if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    throw new RangeError(`${label} must be an array of 3 finite numbers.`);
  }
  return v.slice();
}
function clamp01(v, label) {
  fin(v, label);
  if (v < 0 || v > 1) throw new RangeError(`${label} must be within [0, 1].`);
  return v;
}
function hash2(a, b) {
  return (Math.imul((a >>> 0) ^ 0x9e3779b9, 2654435761) ^ Math.imul((b >>> 0) + 0x85ebca6b, 40503)) >>> 0;
}

export function validateLiquidConfig(cfg = {}) {
  try {
    return okResult(normalizeConfig(cfg));
  } catch (e) {
    return failResult([makePhysicsIssue('LIQUID_CONFIG_INVALID', 'error', e.message)]);
  }
}

function normalizeConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') throw new RangeError('Liquid config must be an object.');
  const profile = resolveLiquidProfile(cfg.profile ?? 'balanced');
  const dom = cfg.domain ?? { min: [0, 0, 0], max: [1, 1, 1] };
  const min = vec3(dom.min, 'domain.min');
  const max = vec3(dom.max, 'domain.max');
  for (let k = 0; k < 3; k++) if (max[k] <= min[k]) throw new RangeError('domain.max must exceed domain.min on every axis.');
  const baseSpacing = pos(cfg.particleSpacing ?? 0.05, 'particleSpacing');
  const spacing = baseSpacing * profile.spacingScale;
  for (let k = 0; k < 3; k++) if (max[k] - min[k] < 3 * spacing) throw new RangeError('domain is too small for the particle spacing.');
  const coupling = cfg.coupling ?? 'one-way';
  if (!LIQUID_COUPLING_MODES.includes(coupling)) throw new RangeError(`coupling must be one of ${LIQUID_COUPLING_MODES.join(', ')}.`);
  const maxParticles = Math.floor(pos(cfg.maxParticles ?? profile.maxParticles, 'maxParticles'));
  return {
    profile: profile.name,
    iterations: Math.floor(pos(cfg.iterations ?? profile.iterations, 'iterations')),
    substeps: Math.floor(pos(cfg.substeps ?? profile.substeps, 'substeps')),
    surfaceCellScale: profile.surfaceCellScale,
    smoothIterations: profile.smoothIterations,
    cacheFrames: profile.cacheFrames,
    domain: { min, max },
    baseSpacing,
    spacing,
    gravity: vec3(cfg.gravity, 'gravity', [0, -9.81, 0]),
    restDensity: pos(cfg.restDensity ?? 1000, 'restDensity'),
    viscosity: clamp01(cfg.viscosity ?? 0.05, 'viscosity'),
    cohesion: clamp01(cfg.cohesion ?? 0, 'cohesion'),
    splash: fin(cfg.splash ?? 0.3, 'splash') >= 0 ? cfg.splash ?? 0.3 : (() => { throw new RangeError('splash must be >= 0.'); })(),
    coupling,
    maxParticles,
    seed: Math.floor(fin(cfg.seed ?? 1, 'seed')) >>> 0
  };
}

// ---------- sim creation ----------
export function createLiquidSim(cfg = {}) {
  const config = normalizeConfig(cfg);
  const d = config.spacing;
  const H = 2 * d;
  // Calibrate particle mass so a rest lattice at spacing d has density == restDensity.
  const c6 = 315 / (64 * Math.PI * Math.pow(H, 9));
  let sumW = 0;
  for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) for (let c = -3; c <= 3; c++) {
    const r2 = d * d * (a * a + b * b + c * c);
    if (r2 < H * H) sumW += c6 * Math.pow(H * H - r2, 3);
  }
  const mass = config.restDensity / sumW;
  const sim = {
    config,
    H, mass,
    restVolume: mass / config.restDensity,
    time: 0,
    stepIndex: 0,
    n: 0,
    cap: 0,
    pos: new Float64Array(0), vel: new Float64Array(0), ids: new Int32Array(0),
    nextId: 0,
    spawned: 0, drained: 0, rejected: 0,
    emitters: [], drains: [], obstacles: [],
    ws: null
  };
  ensureCap(sim, 256);
  return sim;
}

function ensureCap(sim, need) {
  if (need <= sim.cap) return;
  let cap = Math.max(256, sim.cap);
  while (cap < need) cap *= 2;
  cap = Math.min(cap, Math.max(need, 256));
  const p = new Float64Array(cap * 3); p.set(sim.pos.subarray(0, sim.n * 3));
  const v = new Float64Array(cap * 3); v.set(sim.vel.subarray(0, sim.n * 3));
  const id = new Int32Array(cap); id.set(sim.ids.subarray(0, sim.n));
  sim.pos = p; sim.vel = v; sim.ids = id; sim.cap = cap;
}

function addParticle(sim, x, y, z, vx, vy, vz) {
  if (sim.n >= sim.config.maxParticles) { sim.rejected++; return false; }
  if (sim.n >= sim.cap) ensureCap(sim, sim.n + 1);
  const i = sim.n++;
  const dom = sim.config.domain, r = sim.config.spacing * 0.5;
  sim.pos[3 * i] = Math.min(dom.max[0] - r, Math.max(dom.min[0] + r, x));
  sim.pos[3 * i + 1] = Math.min(dom.max[1] - r, Math.max(dom.min[1] + r, y));
  sim.pos[3 * i + 2] = Math.min(dom.max[2] - r, Math.max(dom.min[2] + r, z));
  sim.vel[3 * i] = vx; sim.vel[3 * i + 1] = vy; sim.vel[3 * i + 2] = vz;
  sim.ids[i] = sim.nextId++;
  sim.spawned++;
  return true;
}

// Fill an axis-aligned box with a regular lattice (deterministic).
export function fillLiquidBox(sim, box, velocity = [0, 0, 0]) {
  const min = vec3(box.min, 'box.min'), max = vec3(box.max, 'box.max');
  const v = vec3(velocity, 'velocity');
  const d = sim.config.spacing;
  let added = 0;
  for (let z = min[2] + d / 2; z <= max[2]; z += d) for (let y = min[1] + d / 2; y <= max[1]; y += d) for (let x = min[0] + d / 2; x <= max[0]; x += d) {
    if (addParticle(sim, x, y, z, v[0], v[1], v[2])) added++;
  }
  return added;
}

export function addLiquidEmitter(sim, e) {
  const dir = vec3(e.direction, 'emitter.direction', [0, -1, 0]);
  const dl = Math.hypot(...dir);
  if (dl < 1e-9) throw new RangeError('emitter.direction must be non-zero.');
  const em = {
    id: String(e.id ?? `emitter-${sim.emitters.length}`),
    position: vec3(e.position, 'emitter.position'),
    direction: dir.map((x) => x / dl),
    speed: fin(e.speed ?? 1, 'emitter.speed'),
    rate: pos(e.rate ?? 100, 'emitter.rate'),
    radius: fin(e.radius ?? 0, 'emitter.radius'),
    startTime: fin(e.startTime ?? 0, 'emitter.startTime'),
    endTime: e.endTime === undefined ? Infinity : fin(e.endTime, 'emitter.endTime'),
    acc: 0
  };
  if (em.radius < 0) throw new RangeError('emitter.radius must be >= 0.');
  sim.emitters.push(em);
  return em.id;
}

export function addLiquidDrain(sim, dr) {
  const shape = dr.shape ?? 'sphere';
  if (shape !== 'sphere' && shape !== 'box') throw new RangeError('drain.shape must be sphere or box.');
  const d = { id: String(dr.id ?? `drain-${sim.drains.length}`), shape, position: vec3(dr.position, 'drain.position'), removed: 0 };
  if (shape === 'sphere') d.radius = pos(dr.radius ?? 0.1, 'drain.radius');
  else d.halfExtents = vec3(dr.halfExtents, 'drain.halfExtents');
  sim.drains.push(d);
  return d.id;
}

export function addLiquidObstacle(sim, o) {
  const shape = o.shape;
  if (!['sphere', 'box', 'capsule', 'field'].includes(shape)) throw new RangeError('obstacle.shape must be sphere, box, capsule or field.');
  if (shape === 'field' && (!o.field?.dist || sim.config.coupling === 'two-way')) throw new RangeError('A field obstacle needs a distance grid and one-way coupling.');
  const ob = {
    id: String(o.id ?? `obstacle-${sim.obstacles.length}`),
    shape,
    position: vec3(o.position, 'obstacle.position'),
    velocity: vec3(o.velocity, 'obstacle.velocity', [0, 0, 0]),
    mass: fin(o.mass ?? 1, 'obstacle.mass')
  };
  if (shape === 'box') ob.halfExtents = vec3(o.halfExtents, 'obstacle.halfExtents');
  else if (shape === 'field') ob.field = o.field;
  else ob.radius = pos(o.radius, 'obstacle.radius');
  if (shape === 'capsule') ob.halfHeight = fin(o.halfHeight ?? 0.1, 'obstacle.halfHeight');
  sim.obstacles.push(ob);
  return ob.id;
}

export function setLiquidObstacle(sim, id, patch) {
  const ob = sim.obstacles.find((x) => x.id === id);
  if (!ob) throw new RangeError(`Unknown obstacle "${id}".`);
  if (patch.position) ob.position = vec3(patch.position, 'obstacle.position');
  if (patch.velocity) ob.velocity = vec3(patch.velocity, 'obstacle.velocity');
  return ob;
}

// ---------- snapshots ----------
export function snapshotLiquid(sim) {
  return {
    config: structuredClone(sim.config),
    time: sim.time, stepIndex: sim.stepIndex, n: sim.n, nextId: sim.nextId,
    spawned: sim.spawned, drained: sim.drained, rejected: sim.rejected,
    pos: sim.pos.slice(0, sim.n * 3), vel: sim.vel.slice(0, sim.n * 3), ids: sim.ids.slice(0, sim.n),
    emitters: structuredClone(sim.emitters), drains: structuredClone(sim.drains), obstacles: structuredClone(sim.obstacles)
  };
}

export function restoreLiquid(snap) {
  const sim = createLiquidSim({
    ...snap.config,
    domain: snap.config.domain, particleSpacing: snap.config.baseSpacing, profile: snap.config.profile,
    iterations: snap.config.iterations, substeps: snap.config.substeps
  });
  ensureCap(sim, Math.max(snap.n, 256));
  sim.pos.set(snap.pos); sim.vel.set(snap.vel); sim.ids.set(snap.ids);
  sim.n = snap.n; sim.time = snap.time; sim.stepIndex = snap.stepIndex; sim.nextId = snap.nextId;
  sim.spawned = snap.spawned; sim.drained = snap.drained; sim.rejected = snap.rejected;
  sim.emitters = structuredClone(snap.emitters); sim.drains = structuredClone(snap.drains); sim.obstacles = structuredClone(snap.obstacles);
  return sim;
}

export function cloneLiquidSim(sim) {
  return restoreLiquid(snapshotLiquid(sim));
}

// ---------- neighbour grid ----------
function buildNeighbors(sim, P, n) {
  const H = sim.H, dom = sim.config.domain;
  const dim = [0, 1, 2].map((k) => Math.max(1, Math.ceil((dom.max[k] - dom.min[k]) / H)));
  const cells = dim[0] * dim[1] * dim[2];
  if (cells > 4_000_000) throw new RangeError('Liquid domain is too large for the particle spacing (neighbour grid cap).');
  const inv = 1 / H;
  const cellOf = new Int32Array(n);
  const start = new Int32Array(cells + 1);
  const cidx = (x, k) => Math.min(dim[k] - 1, Math.max(0, Math.floor((x - dom.min[k]) * inv)));
  for (let i = 0; i < n; i++) {
    const c = cidx(P[3 * i], 0) + dim[0] * (cidx(P[3 * i + 1], 1) + dim[1] * cidx(P[3 * i + 2], 2));
    cellOf[i] = c; start[c + 1]++;
  }
  for (let c = 0; c < cells; c++) start[c + 1] += start[c];
  const fill = start.slice(0, cells);
  const sorted = new Int32Array(n);
  for (let i = 0; i < n; i++) sorted[fill[cellOf[i]]++] = i;
  return { dim, start, sorted, cidx, H2: H * H };
}

function neighborLists(sim, P, n) {
  const g = buildNeighbors(sim, P, n);
  const offs = new Int32Array(n + 1);
  const list = [];
  const { dim, start, sorted, cidx, H2 } = g;
  for (let i = 0; i < n; i++) {
    offs[i] = list.length;
    const px = P[3 * i], py = P[3 * i + 1], pz = P[3 * i + 2];
    const cx = cidx(px, 0), cy = cidx(py, 1), cz = cidx(pz, 2);
    for (let z = Math.max(0, cz - 1); z <= Math.min(dim[2] - 1, cz + 1); z++)
      for (let y = Math.max(0, cy - 1); y <= Math.min(dim[1] - 1, cy + 1); y++)
        for (let x = Math.max(0, cx - 1); x <= Math.min(dim[0] - 1, cx + 1); x++) {
          const c = x + dim[0] * (y + dim[1] * z);
          for (let s = start[c]; s < start[c + 1]; s++) {
            const j = sorted[s];
            if (j === i) continue;
            const dx = P[3 * j] - px, dy = P[3 * j + 1] - py, dz = P[3 * j + 2] - pz;
            if (dx * dx + dy * dy + dz * dz < H2) list.push(j);
          }
        }
  }
  offs[n] = list.length;
  return { offs, list };
}

// ---------- obstacles ----------
const sdfOut = new Float64Array(4);
function obstacleSdf(o, c, px, py, pz) {
  const dx = px - c[0], dy = py - c[1], dz = pz - c[2];
  if (o.shape === 'field') return sampleField(o.field, dx, dy, dz, sdfOut);
  if (o.shape === 'sphere' || o.shape === 'capsule') {
    let ey = dy;
    if (o.shape === 'capsule') ey = dy - Math.max(-o.halfHeight, Math.min(o.halfHeight, dy));
    const l = Math.hypot(dx, ey, dz);
    sdfOut[0] = l - o.radius;
    if (l < 1e-12) { sdfOut[1] = 0; sdfOut[2] = 1; sdfOut[3] = 0; } else { sdfOut[1] = dx / l; sdfOut[2] = ey / l; sdfOut[3] = dz / l; }
    return sdfOut;
  }
  const h = o.halfExtents;
  const qx = Math.abs(dx) - h[0], qy = Math.abs(dy) - h[1], qz = Math.abs(dz) - h[2];
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  const out = Math.hypot(ox, oy, oz);
  if (out > 1e-12) {
    sdfOut[0] = out + Math.min(Math.max(qx, qy, qz), 0);
    sdfOut[1] = (ox / out) * Math.sign(dx || 1); sdfOut[2] = (oy / out) * Math.sign(dy || 1); sdfOut[3] = (oz / out) * Math.sign(dz || 1);
  } else {
    const m = Math.max(qx, qy, qz);
    sdfOut[0] = m; sdfOut[1] = 0; sdfOut[2] = 0; sdfOut[3] = 0;
    if (m === qx) sdfOut[1] = Math.sign(dx || 1); else if (m === qy) sdfOut[2] = Math.sign(dy || 1); else sdfOut[3] = Math.sign(dz || 1);
  }
  return sdfOut;
}

// ---------- core PBF substep ----------
function substep(sim, dt, forceAcc) {
  const cfg = sim.config;
  const n = sim.n;
  const H = sim.H, H2 = H * H, d = cfg.spacing, r = d * 0.5;
  const g = cfg.gravity;
  const P = new Float64Array(n * 3);
  const V = sim.vel, X = sim.pos;
  const dom = cfg.domain;
  const gMag = Math.hypot(g[0], g[1], g[2]);
  const maxDisp = H;
  const nObs = sim.obstacles.length;
  const poses = sim.obstacles.map((o) => [o.position[0] + o.velocity[0] * dt, o.position[1] + o.velocity[1] * dt, o.position[2] + o.velocity[2] * dt]);
  const contactObs = new Int32Array(n).fill(-1);
  const contactN = new Float64Array(n * 3);

  const collide = (i, first) => {
    let x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    for (let o = 0; o < nObs; o++) {
      const ob = sim.obstacles[o];
      const s = obstacleSdf(ob, poses[o], x, y, z);
      if (s[0] < r) {
        const push = r - s[0];
        if (first) {
          const rvx = V[3 * i] - ob.velocity[0], rvy = V[3 * i + 1] - ob.velocity[1], rvz = V[3 * i + 2] - ob.velocity[2];
          const closing = -(rvx * s[1] + rvy * s[2] + rvz * s[3]);
          const excess = closing - gMag * dt * 1.5;
          if (excess > 0) {
            const f = -sim.mass * excess / dt;
            forceAcc[o].splash[0] += f * s[1]; forceAcc[o].splash[1] += f * s[2]; forceAcc[o].splash[2] += f * s[3];
          }
        }
        x += s[1] * push; y += s[2] * push; z += s[3] * push;
        contactObs[i] = o; contactN[3 * i] = s[1]; contactN[3 * i + 1] = s[2]; contactN[3 * i + 2] = s[3];
      }
    }
    P[3 * i] = Math.min(dom.max[0] - r, Math.max(dom.min[0] + r, x));
    P[3 * i + 1] = Math.min(dom.max[1] - r, Math.max(dom.min[1] + r, y));
    P[3 * i + 2] = Math.min(dom.max[2] - r, Math.max(dom.min[2] + r, z));
  };

  for (let i = 0; i < n; i++) {
    V[3 * i] += g[0] * dt; V[3 * i + 1] += g[1] * dt; V[3 * i + 2] += g[2] * dt;
    let dx = V[3 * i] * dt, dy = V[3 * i + 1] * dt, dz = V[3 * i + 2] * dt;
    const dl = Math.hypot(dx, dy, dz);
    if (dl > maxDisp) { const k = maxDisp / dl; dx *= k; dy *= k; dz *= k; }
    P[3 * i] = X[3 * i] + dx; P[3 * i + 1] = X[3 * i + 1] + dy; P[3 * i + 2] = X[3 * i + 2] + dz;
  }
  for (let i = 0; i < n; i++) collide(i, true);

  const nb = neighborLists(sim, P, n);
  const c6 = 315 / (64 * Math.PI * Math.pow(H, 9));
  const gs = -45 / (Math.PI * Math.pow(H, 6));
  const rho0 = cfg.restDensity, m = sim.mass, Vr = sim.restVolume;
  const eps = 0.5 / (d * d);
  const lambda = new Float64Array(n), rho = new Float64Array(n);
  const dP = new Float64Array(n * 3);
  for (let it = 0; it < cfg.iterations; it++) {
    for (let i = 0; i < n; i++) {
      const px = P[3 * i], py = P[3 * i + 1], pz = P[3 * i + 2];
      let dens = m * c6 * H2 * H2 * H2;
      let gix = 0, giy = 0, giz = 0, sumG2 = 0;
      for (let s = nb.offs[i]; s < nb.offs[i + 1]; s++) {
        const j = nb.list[s];
        const rx = px - P[3 * j], ry = py - P[3 * j + 1], rz = pz - P[3 * j + 2];
        const r2 = rx * rx + ry * ry + rz * rz;
        const t = H2 - r2;
        dens += m * c6 * t * t * t;
        const rl = Math.sqrt(r2);
        if (rl > 1e-12) {
          const k = (Vr * gs * (H - rl) * (H - rl)) / rl;
          const gx = k * rx, gy = k * ry, gz = k * rz;
          gix += gx; giy += gy; giz += gz;
          sumG2 += gx * gx + gy * gy + gz * gz;
        }
      }
      sumG2 += gix * gix + giy * giy + giz * giz;
      rho[i] = dens;
      const C = dens / rho0 - 1;
      lambda[i] = C > 0 ? -C / (sumG2 + eps) : 0;
    }
    for (let i = 0; i < n; i++) {
      const px = P[3 * i], py = P[3 * i + 1], pz = P[3 * i + 2];
      let sx = 0, sy = 0, sz = 0;
      for (let s = nb.offs[i]; s < nb.offs[i + 1]; s++) {
        const j = nb.list[s];
        const rx = px - P[3 * j], ry = py - P[3 * j + 1], rz = pz - P[3 * j + 2];
        const rl = Math.sqrt(rx * rx + ry * ry + rz * rz);
        if (rl < 1e-12) continue;
        const k = ((lambda[i] + lambda[j]) * Vr * gs * (H - rl) * (H - rl)) / rl;
        sx += k * rx; sy += k * ry; sz += k * rz;
      }
      const sl = Math.hypot(sx, sy, sz);
      const k = sl > 0.5 * d ? (0.5 * d) / sl : 1;
      dP[3 * i] = sx * k; dP[3 * i + 1] = sy * k; dP[3 * i + 2] = sz * k;
    }
    for (let i = 0; i < n; i++) { P[3 * i] += dP[3 * i]; P[3 * i + 1] += dP[3 * i + 1]; P[3 * i + 2] += dP[3 * i + 2]; collide(i, false); }
  }

  // velocity update
  for (let i = 0; i < n; i++) {
    V[3 * i] = (P[3 * i] - X[3 * i]) / dt; V[3 * i + 1] = (P[3 * i + 1] - X[3 * i + 1]) / dt; V[3 * i + 2] = (P[3 * i + 2] - X[3 * i + 2]) / dt;
  }
  // XSPH viscosity + cohesion (surface tension approximation) + splash response
  const visc = cfg.viscosity, coh = cfg.cohesion;
  if (visc > 0 || coh > 0) {
    const V0 = V.slice(0, n * 3);
    let n0 = 0;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) for (let c = -3; c <= 3; c++) {
      const rl = d * Math.sqrt(a * a + b * b + c * c);
      if (rl > 0 && rl < H) n0 += (1 - rl / H) * (1 - rl / H);
    }
    for (let i = 0; i < n; i++) {
      let ax = 0, ay = 0, az = 0, wsum = 0, cx = 0, cy = 0, cz = 0;
      for (let s = nb.offs[i]; s < nb.offs[i + 1]; s++) {
        const j = nb.list[s];
        const rx = P[3 * j] - P[3 * i], ry = P[3 * j + 1] - P[3 * i + 1], rz = P[3 * j + 2] - P[3 * i + 2];
        const r2 = rx * rx + ry * ry + rz * rz;
        const t = H2 - r2;
        const w = (c6 * t * t * t) * (m / rho[j]);
        ax += (V0[3 * j] - V0[3 * i]) * w; ay += (V0[3 * j + 1] - V0[3 * i + 1]) * w; az += (V0[3 * j + 2] - V0[3 * i + 2]) * w;
        wsum += w;
        const rl = Math.sqrt(r2);
        if (coh > 0 && rl > 1e-12) {
          const q = 1 - rl / H, wc = q * q / rl;
          cx += rx * wc; cy += ry * wc; cz += rz * wc;
        }
      }
      if (visc > 0) { V[3 * i] += visc * ax; V[3 * i + 1] += visc * ay; V[3 * i + 2] += visc * az; }
      if (coh > 0) {
        const k = (coh * Math.max(gMag, 1) * dt) / n0;
        V[3 * i] += k * cx; V[3 * i + 1] += k * cy; V[3 * i + 2] += k * cz;
      }
    }
  }
  if (cfg.splash > 0) {
    for (let i = 0; i < n; i++) {
      const o = contactObs[i];
      if (o < 0) continue;
      const ob = sim.obstacles[o];
      const nx = contactN[3 * i], ny = contactN[3 * i + 1], nz = contactN[3 * i + 2];
      const rel = (ob.velocity[0] - V[3 * i]) * nx + (ob.velocity[1] - V[3 * i + 1]) * ny + (ob.velocity[2] - V[3 * i + 2]) * nz;
      if (rel > 0) { const k = cfg.splash * rel; V[3 * i] += k * nx; V[3 * i + 1] += k * ny; V[3 * i + 2] += k * nz; }
    }
  }
  X.set(P.subarray(0, n * 3));
  for (let o = 0; o < nObs; o++) sim.obstacles[o].position = poses[o];
  return rho;
}

// ---------- emitters / drains ----------
function runEmitters(sim, dt) {
  const t0 = sim.time;
  for (const e of sim.emitters) {
    if (t0 < e.startTime || t0 >= e.endTime) continue;
    e.acc += e.rate * dt;
    // basis perpendicular to direction
    const dir = e.direction;
    const ref = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let ux = dir[1] * ref[2] - dir[2] * ref[1], uy = dir[2] * ref[0] - dir[0] * ref[2], uz = dir[0] * ref[1] - dir[1] * ref[0];
    const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
    const wx = dir[1] * uz - dir[2] * uy, wy = dir[2] * ux - dir[0] * uz, wz = dir[0] * uy - dir[1] * ux;
    while (e.acc >= 1) {
      e.acc -= 1;
      const rng = createSeededRng(hash2(sim.config.seed, sim.spawned + sim.rejected * 7919));
      const rad = e.radius * Math.sqrt(rng()), th = 2 * Math.PI * rng();
      const a = rad * Math.cos(th), b = rad * Math.sin(th);
      // sub-step advection along emission direction avoids stacking on one point
      const adv = e.speed * dt * rng();
      addParticle(sim,
        e.position[0] + ux * a + wx * b + dir[0] * adv, e.position[1] + uy * a + wy * b + dir[1] * adv, e.position[2] + uz * a + wz * b + dir[2] * adv,
        dir[0] * e.speed, dir[1] * e.speed, dir[2] * e.speed);
    }
  }
}

function runDrains(sim) {
  if (!sim.drains.length) return;
  let w = 0;
  for (let i = 0; i < sim.n; i++) {
    const x = sim.pos[3 * i], y = sim.pos[3 * i + 1], z = sim.pos[3 * i + 2];
    let drained = false;
    for (const dr of sim.drains) {
      const dx = x - dr.position[0], dy = y - dr.position[1], dz = z - dr.position[2];
      const inside = dr.shape === 'sphere'
        ? dx * dx + dy * dy + dz * dz <= dr.radius * dr.radius
        : Math.abs(dx) <= dr.halfExtents[0] && Math.abs(dy) <= dr.halfExtents[1] && Math.abs(dz) <= dr.halfExtents[2];
      if (inside) { dr.removed++; drained = true; break; }
    }
    if (drained) { sim.drained++; continue; }
    if (w !== i) {
      sim.pos[3 * w] = x; sim.pos[3 * w + 1] = y; sim.pos[3 * w + 2] = z;
      sim.vel[3 * w] = sim.vel[3 * i]; sim.vel[3 * w + 1] = sim.vel[3 * i + 1]; sim.vel[3 * w + 2] = sim.vel[3 * i + 2];
      sim.ids[w] = sim.ids[i];
    }
    w++;
  }
  sim.n = w;
}

// Hydrostatic buoyancy estimate: gravity-aligned local fluid level around the obstacle.
function estimateBuoyancy(sim, o) {
  const cfg = sim.config, g = cfg.gravity;
  const gl = Math.hypot(g[0], g[1], g[2]);
  const out = { force: [0, 0, 0], submergedVolume: 0, center: [o.position[0], o.position[1], o.position[2]] };
  if (gl < 1e-9 || sim.n === 0) return out;
  const up = [-g[0] / gl, -g[1] / gl, -g[2] / gl];
  const ref = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u1 = [up[1] * ref[2] - up[2] * ref[1], up[2] * ref[0] - up[0] * ref[2], up[0] * ref[1] - up[1] * ref[0]];
  const l1 = Math.hypot(...u1); u1 = u1.map((x) => x / l1);
  const u2 = [up[1] * u1[2] - up[2] * u1[1], up[2] * u1[0] - up[0] * u1[2], up[0] * u1[1] - up[1] * u1[0]];
  const ext = o.shape === 'box' ? Math.hypot(...o.halfExtents) : o.radius + (o.shape === 'capsule' ? o.halfHeight : 0);
  const d = cfg.spacing;
  const reach = ext + 3 * d;
  const cols = new Map();
  let floorH = Infinity;
  const c = o.position;
  for (let i = 0; i < sim.n; i++) {
    const rx = sim.pos[3 * i] - c[0], ry = sim.pos[3 * i + 1] - c[1], rz = sim.pos[3 * i + 2] - c[2];
    const a = rx * u1[0] + ry * u1[1] + rz * u1[2], b = rx * u2[0] + ry * u2[1] + rz * u2[2];
    if (a * a + b * b > reach * reach) continue;
    const h = rx * up[0] + ry * up[1] + rz * up[2];
    if (Math.abs(h) > reach + 4 * d && h > 0) continue;
    const key = `${Math.floor(a / d)},${Math.floor(b / d)}`;
    const cur = cols.get(key);
    if (cur === undefined || h > cur) cols.set(key, h);
    if (h < floorH) floorH = h;
  }
  if (cols.size < 3) return out;
  const tops = [...cols.values()].sort((p, q) => p - q);
  const level = tops[Math.floor(tops.length / 2)] + r2d(d);
  floorH -= r2d(d);
  const step = d / 2, dv = step * step * step;
  const rr = Math.ceil(ext / step) + 1;
  let vol = 0, ch = 0, ca = 0, cb = 0;
  for (let ia = -rr; ia <= rr; ia++) for (let ib = -rr; ib <= rr; ib++) for (let ih = -rr; ih <= rr; ih++) {
    const a = ia * step, b = ib * step, h = ih * step;
    if (h > level || h < floorH) continue;
    const px = c[0] + u1[0] * a + u2[0] * b + up[0] * h, py = c[1] + u1[1] * a + u2[1] * b + up[1] * h, pz = c[2] + u1[2] * a + u2[2] * b + up[2] * h;
    if (obstacleSdf(o, c, px, py, pz)[0] > 0) continue;
    vol += dv; ch += h * dv; ca += a * dv; cb += b * dv;
  }
  if (vol > 0) {
    const mag = cfg.restDensity * vol * gl;
    out.force = [up[0] * mag, up[1] * mag, up[2] * mag];
    out.submergedVolume = vol;
    const hh = ch / vol, aa = ca / vol, bb = cb / vol;
    out.center = [c[0] + u1[0] * aa + u2[0] * bb + up[0] * hh, c[1] + u1[1] * aa + u2[1] * bb + up[1] * hh, c[2] + u1[2] * aa + u2[2] * bb + up[2] * hh];
  }
  return out;
}
function r2d(d) { return d * 0.5; }

// Advance by frameDt. Returns { time, cancelled, forces[] }.
export function stepLiquid(sim, frameDt, opts = {}) {
  pos(frameDt, 'frameDt');
  const sub = sim.config.substeps;
  const dt = frameDt / sub;
  const acc = sim.obstacles.map(() => ({ splash: [0, 0, 0] }));
  let done = 0;
  for (let s = 0; s < sub; s++) {
    if (opts.signal?.aborted || (typeof opts.shouldCancel === 'function' && opts.shouldCancel())) {
      return { time: sim.time, cancelled: true, substepsDone: done, forces: [] };
    }
    runEmitters(sim, dt);
    if (sim.n > 0) substep(sim, dt, acc);
    runDrains(sim);
    sim.time += dt; sim.stepIndex++;
    done++;
  }
  const forces = sim.obstacles.map((o, i) => {
    const coupled = sim.config.coupling === 'two-way';
    const bu = coupled ? estimateBuoyancy(sim, o) : { force: [0, 0, 0], submergedVolume: 0, center: o.position.slice() };
    const sp = coupled ? acc[i].splash.map((x) => x / sub) : [0, 0, 0];
    const total = [bu.force[0] + sp[0], bu.force[1] + sp[1], bu.force[2] + sp[2]];
    for (const v of total) if (!Number.isFinite(v)) throw new RangeError('Non-finite coupling force; simulation diverged.');
    return { id: o.id, coupling: sim.config.coupling, buoyancy: bu.force, splash: sp, force: total, submergedVolume: bu.submergedVolume, applicationPoint: bu.center };
  });
  return { time: sim.time, cancelled: false, substepsDone: done, forces };
}

// ---------- metrics ----------
export function liquidMetrics(sim, opts = {}) {
  const n = sim.n, d = sim.config.spacing;
  const dom = sim.config.domain;
  let ke = 0, maxSpeed = 0, cx = 0, cy = 0, cz = 0, front = -Infinity, top = -Infinity, bottom = Infinity, outside = 0;
  const bad = [];
  for (let i = 0; i < n; i++) {
    const x = sim.pos[3 * i], y = sim.pos[3 * i + 1], z = sim.pos[3 * i + 2];
    const sp2 = sim.vel[3 * i] ** 2 + sim.vel[3 * i + 1] ** 2 + sim.vel[3 * i + 2] ** 2;
    if (!Number.isFinite(x + y + z + sp2)) bad.push(i);
    ke += 0.5 * sim.mass * sp2; maxSpeed = Math.max(maxSpeed, Math.sqrt(sp2));
    cx += x; cy += y; cz += z;
    if (x > front) front = x; if (y > top) top = y; if (y < bottom) bottom = y;
    if (x < dom.min[0] || x > dom.max[0] || y < dom.min[1] || y > dom.max[1] || z < dom.min[2] || z > dom.max[2]) outside++;
  }
  let avgDensityRatio = null;
  if (opts.density && n > 0) {
    const nb = neighborLists(sim, sim.pos, n);
    const H = sim.H, H2 = H * H, c6 = 315 / (64 * Math.PI * Math.pow(H, 9));
    let sum = 0;
    for (let i = 0; i < n; i++) {
      let dens = sim.mass * c6 * H2 * H2 * H2;
      for (let s = nb.offs[i]; s < nb.offs[i + 1]; s++) {
        const j = nb.list[s];
        const r2 = (sim.pos[3 * j] - sim.pos[3 * i]) ** 2 + (sim.pos[3 * j + 1] - sim.pos[3 * i + 1]) ** 2 + (sim.pos[3 * j + 2] - sim.pos[3 * i + 2]) ** 2;
        dens += sim.mass * c6 * (H2 - r2) ** 3;
      }
      sum += dens / sim.config.restDensity;
    }
    avgDensityRatio = sum / n;
  }
  const massIn = sim.spawned * sim.mass, massAlive = n * sim.mass, massDrained = sim.drained * sim.mass;
  return {
    count: n, spawned: sim.spawned, drained: sim.drained, rejected: sim.rejected,
    massAlive, massDrained, massConservationError: Math.abs(massIn - massAlive - massDrained),
    kineticEnergy: ke, maxSpeed,
    centerOfMass: n ? [cx / n, cy / n, cz / n] : [0, 0, 0],
    frontX: n ? front : null, topY: n ? top : null, bottomY: n ? bottom : null,
    outsideDomain: outside, nonFinite: bad.length, avgDensityRatio,
    spacing: d
  };
}

// ---------- FLIP-lite 2D (quality-path reference, MAC grid) ----------
export function createFlipLite2D(opts = {}) {
  const W = pos(opts.width ?? 1.2, 'width'), Hh = pos(opts.height ?? 0.8, 'height');
  const h = pos(opts.cell ?? 0.04, 'cell');
  const nx = Math.round(W / h), ny = Math.round(Hh / h);
  const g = fin(opts.gravity ?? -9.81, 'gravity');
  const flipRatio = opts.flipRatio ?? 0.95;
  const f = {
    nx, ny, h, g, flipRatio, time: 0,
    u: new Float64Array((nx + 1) * ny), v: new Float64Array(nx * (ny + 1)),
    du: new Float64Array((nx + 1) * ny), dv: new Float64Array(nx * (ny + 1)),
    wu: new Float64Array((nx + 1) * ny), wv: new Float64Array(nx * (ny + 1)),
    px: [], py: [], pvx: [], pvy: [], spawned: 0
  };
  return f;
}

export function fillFlipLite2D(f, box, perCell = 2) {
  const s = f.h / perCell;
  let n = 0;
  for (let y = box.minY + s / 2; y < box.maxY; y += s) for (let x = box.minX + s / 2; x < box.maxX; x += s) {
    f.px.push(x); f.py.push(y); f.pvx.push(0); f.pvy.push(0); n++;
  }
  f.spawned += n;
  return n;
}

function flipTransfer(f, toGrid) {
  const { nx, ny, h } = f;
  const comps = [
    { a: f.u, da: f.du, wa: f.wu, w: nx + 1, hgt: ny, ox: 0, oy: 0.5, pv: f.pvx },
    { a: f.v, da: f.dv, wa: f.wv, w: nx, hgt: ny + 1, ox: 0.5, oy: 0, pv: f.pvy }
  ];
  const np = f.px.length;
  for (let c = 0; c < 2; c++) {
    const C = comps[c];
    if (toGrid) { C.a.fill(0); C.wa.fill(0); }
    for (let p = 0; p < np; p++) {
      const gx = f.px[p] / h - C.ox, gy = f.py[p] / h - C.oy;
      const x0 = Math.max(0, Math.min(C.w - 2, Math.floor(gx))), y0 = Math.max(0, Math.min(C.hgt - 2, Math.floor(gy)));
      const tx = Math.min(1, Math.max(0, gx - x0)), ty = Math.min(1, Math.max(0, gy - y0));
      const ws = [(1 - tx) * (1 - ty), tx * (1 - ty), tx * ty, (1 - tx) * ty];
      const ids = [x0 + C.w * y0, x0 + 1 + C.w * y0, x0 + 1 + C.w * (y0 + 1), x0 + C.w * (y0 + 1)];
      if (toGrid) {
        for (let k = 0; k < 4; k++) { C.a[ids[k]] += C.pv[p] * ws[k]; C.wa[ids[k]] += ws[k]; }
      } else {
        let nv = 0, ov = 0, sw = 0;
        for (let k = 0; k < 4; k++) { nv += ws[k] * C.a[ids[k]]; ov += ws[k] * C.da[ids[k]]; sw += ws[k]; }
        const pic = nv / sw, flip = C.pv[p] + (nv - ov) / sw;
        C.pv[p] = (1 - f.flipRatio) * pic + f.flipRatio * flip;
      }
    }
    if (toGrid) {
      for (let i = 0; i < C.a.length; i++) if (C.wa[i] > 0) C.a[i] /= C.wa[i];
    }
  }
}

export function stepFlipLite2D(f, dt, iterations = 60) {
  const { nx, ny, h } = f;
  flipTransfer(f, true);
  f.du.set(f.u); f.dv.set(f.v);
  const cnt = new Int32Array(nx * ny);
  for (let p = 0; p < f.px.length; p++) {
    const cx = Math.min(nx - 1, Math.max(0, Math.floor(f.px[p] / h))), cy = Math.min(ny - 1, Math.max(0, Math.floor(f.py[p] / h)));
    cnt[cx + nx * cy]++;
  }
  // gravity on faces adjacent to fluid
  for (let j = 1; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (cnt[i + nx * j] > 0 || cnt[i + nx * (j - 1)] > 0) f.v[i + nx * j] += f.g * dt;
  }
  // solid walls
  for (let j = 0; j < ny; j++) { f.u[nx * 0 + (nx + 1) * j] = 0; f.u[nx + (nx + 1) * j] = 0; }
  for (let i = 0; i < nx; i++) { f.v[i] = 0; f.v[i + nx * ny] = 0; }
  // pressure (Gauss-Seidel) on fluid cells
  let restCount = 0, fluidCells = 0;
  for (let c = 0; c < cnt.length; c++) if (cnt[c] > 0) { restCount += cnt[c]; fluidCells++; }
  const restPer = fluidCells ? restCount / fluidCells : 1;
  const over = 1.9;
  for (let it = 0; it < iterations; it++) {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (cnt[i + nx * j] === 0) continue;
      const sx0 = i > 0 ? 1 : 0, sx1 = i < nx - 1 ? 1 : 0, sy0 = j > 0 ? 1 : 0, sy1 = j < ny - 1 ? 1 : 0;
      const s = sx0 + sx1 + sy0 + sy1;
      if (s === 0) continue;
      let div = f.u[i + 1 + (nx + 1) * j] - f.u[i + (nx + 1) * j] + f.v[i + nx * (j + 1)] - f.v[i + nx * j];
      // density drift correction to limit compression
      const comp = cnt[i + nx * j] - restPer * 1.0;
      if (comp > 0) div -= 0.5 * comp / restPer;
      const pr = (-div / s) * over;
      f.u[i + (nx + 1) * j] -= sx0 * pr; f.u[i + 1 + (nx + 1) * j] += sx1 * pr;
      f.v[i + nx * j] -= sy0 * pr; f.v[i + nx * (j + 1)] += sy1 * pr;
    }
  }
  flipTransfer(f, false);
  const r = h * 0.5;
  for (let p = 0; p < f.px.length; p++) {
    f.px[p] += f.pvx[p] * dt; f.py[p] += f.pvy[p] * dt;
    if (f.px[p] < r) { f.px[p] = r; f.pvx[p] = 0; } else if (f.px[p] > f.nx * h - r) { f.px[p] = f.nx * h - r; f.pvx[p] = 0; }
    if (f.py[p] < r) { f.py[p] = r; f.pvy[p] = 0; } else if (f.py[p] > f.ny * h - r) { f.py[p] = f.ny * h - r; f.pvy[p] = 0; }
  }
  f.time += dt;
}

export function flipLiteMetrics(f) {
  let front = -Infinity, top = -Infinity, ke = 0, cy = 0;
  for (let p = 0; p < f.px.length; p++) {
    front = Math.max(front, f.px[p]); top = Math.max(top, f.py[p]); cy += f.py[p];
    ke += 0.5 * (f.pvx[p] ** 2 + f.pvy[p] ** 2);
  }
  const n = f.px.length;
  return { count: n, frontX: front, topY: top, meanY: n ? cy / n : 0, kineticEnergyPerParticle: n ? ke / n : 0 };
}

// ---------- G7.14 method comparison ----------
// Runs the same 2D problem (dam-break or container-settle) with the PBF slab and FLIP-lite.
export function compareLiquidMethods(opts = {}) {
  const scenario = opts.scenario ?? 'dam-break';
  if (scenario !== 'dam-break' && scenario !== 'container-settle') throw new RangeError('scenario must be dam-break or container-settle.');
  const W = 1.2, Hh = 0.8, a = 0.3, h0 = 0.6;
  const spacing = opts.spacing ?? 0.04;
  const duration = opts.duration ?? 1.2;
  const fps = 60;
  const column = scenario === 'dam-break' ? { minX: 0, maxX: a, minY: 0, maxY: h0 } : { minX: 0, maxX: W, minY: 0, maxY: 0.3 };
  // PBF slab: 3 particles deep (minimum valid domain thickness).
  const sim = createLiquidSim({
    domain: { min: [0, 0, 0], max: [W, Hh, spacing * 3] }, particleSpacing: spacing, profile: 'balanced',
    viscosity: 0.05, seed: 1
  });
  fillLiquidBox(sim, { min: [column.minX, column.minY, 0], max: [column.maxX, column.maxY, spacing * 3] });
  const flip = createFlipLite2D({ width: W, height: Hh, cell: 0.04 });
  fillFlipLite2D(flip, column, 2);
  const samples = [];
  const frames = Math.round(duration * fps);
  const every = Math.max(1, Math.round(frames / 6));
  const initialVolumePbf = sim.n;
  for (let fr = 1; fr <= frames; fr++) {
    stepLiquid(sim, 1 / fps);
    stepFlipLite2D(flip, 1 / fps);
    if (fr % every === 0 || fr === frames) {
      const pm = liquidMetrics(sim), fm = flipLiteMetrics(flip);
      samples.push({ t: fr / fps, pbf: { frontX: pm.frontX, topY: pm.topY, ke: pm.kineticEnergy / pm.count / sim.mass }, flip: { frontX: fm.frontX, topY: fm.topY, ke: fm.kineticEnergyPerParticle } });
    }
  }
  const pm = liquidMetrics(sim, { density: true }), fm = flipLiteMetrics(flip);
  return {
    scenario, duration, spacing,
    pbf: { particles: sim.n, initialParticles: initialVolumePbf, massConservationError: pm.massConservationError, frontX: pm.frontX, topY: pm.topY, avgDensityRatio: pm.avgDensityRatio },
    flip: { particles: fm.count, frontX: fm.frontX, topY: fm.topY, meanY: fm.meanY },
    ritterFrontBound: scenario === 'dam-break' ? a + 2 * Math.sqrt(9.81 * h0) * duration : null,
    samples
  };
}

// ---------- G7.18 cache, scrub, cancel, bake ----------
export function createLiquidCache(maxFrames = 96) {
  const cap = Math.floor(pos(maxFrames, 'maxFrames'));
  if (cap < 2) throw new RangeError('maxFrames must be >= 2.');
  return { maxFrames: cap, frames: new Map(), pinned: new Set([0]), tick: 0, hits: 0, misses: 0, evictions: 0 };
}

export function cachePut(cache, frame, snap) {
  cache.tick++;
  cache.frames.set(frame, { snap, used: cache.tick });
  while (cache.frames.size > cache.maxFrames) {
    let victim = -1, oldest = Infinity;
    for (const [k, v] of cache.frames) {
      if (cache.pinned.has(k) || k === frame) continue;
      if (v.used < oldest) { oldest = v.used; victim = k; }
    }
    if (victim < 0) break;
    cache.frames.delete(victim); cache.evictions++;
  }
}

function cacheNearestAtOrBefore(cache, frame) {
  let best = -1;
  for (const k of cache.frames.keys()) if (k <= frame && k > best) best = k;
  return best;
}

// A sequence wraps an initial sim and plays it deterministically at `fps`.
// driver(sim, time, frame) may set obstacle poses; it MUST be a pure function of time.
export function createLiquidSequence(sim, opts = {}) {
  const fps = pos(opts.fps ?? 30, 'fps');
  if (fps > 240) throw new RangeError('fps must be <= 240.');
  const cache = createLiquidCache(opts.cacheFrames ?? sim.config.cacheFrames);
  const seq = { fps, driver: opts.driver ?? null, cache, current: cloneLiquidSim(sim), frame: 0, maxFrame: Number.isFinite(opts.maxFrame) ? opts.maxFrame : 100000 };
  cachePut(cache, 0, snapshotLiquid(seq.current));
  return seq;
}

function stepSequenceFrame(seq, cancelOpts) {
  const before = snapshotLiquid(seq.current);
  const next = seq.frame + 1;
  if (seq.driver) seq.driver(seq.current, seq.current.time, next);
  const res = stepLiquid(seq.current, 1 / seq.fps, cancelOpts);
  if (res.cancelled) {
    seq.current = restoreLiquid(before); // roll back partial frame
    return false;
  }
  seq.frame = next;
  cachePut(seq.cache, next, snapshotLiquid(seq.current));
  return true;
}

// Move the sequence to `frame` (forward simulate, or restore nearest cached frame first).
export function scrubLiquidFrame(seq, frame, cancelOpts = {}) {
  if (!Number.isInteger(frame) || frame < 0 || frame > seq.maxFrame) throw new RangeError('frame must be an integer within [0, maxFrame].');
  const hit = seq.cache.frames.get(frame);
  if (hit) {
    seq.cache.hits++; hit.used = ++seq.cache.tick;
    seq.current = restoreLiquid(hit.snap); seq.frame = frame;
    return { ok: true, cancelled: false, frame, fromCache: true, sim: seq.current };
  }
  seq.cache.misses++;
  if (frame < seq.frame || cacheNearestAtOrBefore(seq.cache, frame) > seq.frame) {
    const k = cacheNearestAtOrBefore(seq.cache, frame);
    const e = seq.cache.frames.get(k);
    seq.current = restoreLiquid(e.snap); seq.frame = k;
  }
  while (seq.frame < frame) {
    if (!stepSequenceFrame(seq, cancelOpts)) return { ok: false, cancelled: true, frame: seq.frame, fromCache: false, sim: seq.current };
  }
  return { ok: true, cancelled: false, frame, fromCache: false, sim: seq.current };
}

export function liquidFrameMesh(seq, frame, meshOpts = {}) {
  const r = scrubLiquidFrame(seq, frame);
  return meshFromSim(r.sim, seq.current.config, meshOpts);
}

function meshFromSim(sim, config, meshOpts = {}) {
  const pos = sim.pos.subarray(0, sim.n * 3), vel = sim.vel.subarray(0, sim.n * 3);
  return extractLiquidSurface(pos, sim.n, {
    spacing: config.spacing, cellSize: config.spacing * config.surfaceCellScale,
    smoothIterations: config.smoothIterations, velocities: vel, ...meshOpts
  });
}

// Bake a mesh sequence. Topology changes per frame, so targetKind is 'mesh-sequence'
// (never 'skeleton'). Cancellable via AbortSignal or shouldCancel(); a cancelled bake returns
// the frames completed so far plus a valid contract, and the sequence state is rolled back
// to the last complete frame.
export function bakeLiquidMeshSequence(seq, opts = {}) {
  const start = Math.floor(opts.startFrame ?? 0), end = Math.floor(opts.endFrame ?? 0);
  if (!(end >= start) || start < 0) throw new RangeError('endFrame must be >= startFrame >= 0.');
  const cancelOpts = { signal: opts.signal, shouldCancel: opts.shouldCancel };
  const frames = [];
  let cancelled = false;
  const first = scrubLiquidFrame(seq, start, cancelOpts);
  if (first.cancelled) cancelled = true;
  let f = start;
  while (!cancelled && f <= end) {
    if (opts.signal?.aborted || (typeof opts.shouldCancel === 'function' && opts.shouldCancel())) { cancelled = true; break; }
    const r = scrubLiquidFrame(seq, f, cancelOpts);
    if (r.cancelled) { cancelled = true; break; }
    const mesh = meshFromSim(r.sim, r.sim.config, opts.meshOptions ?? {});
    frames.push({
      index: f, time: f / seq.fps, particleCount: r.sim.n, vertexCount: mesh.vertexCount, triangleCount: mesh.triangleCount,
      positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, materialSlots: mesh.materialSlots, groups: mesh.groups
    });
    if (typeof opts.onProgress === 'function') opts.onProgress({ frame: f, done: f - start + 1, total: end - start + 1 });
    f++;
  }
  const last = frames.length ? frames[frames.length - 1].index : start;
  const bake = createBakeSampleContract({
    targetKind: 'mesh-sequence',
    targetId: opts.targetId ?? 'liquid',
    space: 'world',
    fps: seq.fps,
    startTime: start / seq.fps,
    endTime: Math.max(start, last) / seq.fps,
    topologyChanging: true,
    topologyHash: 'per-frame',
    interpolation: 'step',
    provenance: { solver: 'sculta-pbf', seed: seq.current.config.seed, profile: seq.current.config.profile, coupling: seq.current.config.coupling },
    frames
  });
  return { ok: !cancelled, cancelled, completedFrames: frames.length, bake };
}

export function classifyLiquidSim(sim, opts = {}) {
  return classifyLiquidParticles(sim.pos, sim.n, sim.vel, { spacing: sim.config.spacing, ...opts });
}
