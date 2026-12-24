// Deterministic CPU particle simulation (G8.03, G8.11, G8.12); the reference for the GPU backend.
// Pools always hold world-space positions, for local emitters too: moving a local emitter carries its particles.
// pool.size and pool.color hold birth values; def.over curves are applied by the consumer at age / life.
import { LIMITS, createPool, normalizeAsset, rng, vec } from './vfx-contract.mjs';
import { applyForces, checkForces } from './vfx-sim-forces.mjs';

export const FIXED_STEP = 1 / 60;
const EVENT_CAP = 4096, MAX_SEEK = 1200, WORLD_LIMIT = 1e6;
const SNAPSHOTS = 16, SNAPSHOT_PARTICLES = 200000;
const COLUMNS = Object.entries({ position: 3, velocity: 3, previous: 3, age: 1, life: 1, size: 1, rotation: 1, spin: 1, color: 4, id: 1 });
const ticks = s => Math.round(s * 60);

const mul = (a, b) => {
  const o = [];
  for (let r = 0; r < 9; r += 3) for (let c = 0; c < 3; c++) o.push(a[r] * b[c] + a[r + 1] * b[c + 3] + a[r + 2] * b[c + 6]);
  return o;
};
const turn = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
// Row-major matrix for Euler XYZ, the three.js default order.
const euler = ([x, y, z]) => {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
};
const place = (position, rotation) => ({ position, rotation, m: euler(rotation), t: position });
const compose = (a, b) => ({ m: mul(a.m, b.m), t: turn(a.m, ...b.t).map((x, k) => x + a.t[k]) });
const moved = (p, position, rotation) => place(vec(position, p.position, 'position').slice(), vec(rotation, p.rotation, 'rotation').slice());
const same = (a, b) => a.position.every((x, k) => x === b.position[k]) && a.rotation.every((x, k) => x === b.rotation[k]);

const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const side = d => unit(cross(d, Math.abs(d[1]) < .9 ? [0, 1, 0] : [1, 0, 0]));
// Direction inside a cone of half-angle `angle` around d, even over the solid angle.
function spread(d, angle, rand) {
  const c = 1 - rand() * (1 - Math.cos(angle)), s = Math.sqrt(Math.max(0, 1 - c * c)), a = rand() * Math.PI * 2;
  const u = side(d), v = cross(d, u), x = s * Math.cos(a), y = s * Math.sin(a);
  return d.map((n, k) => n * c + u[k] * x + v[k] * y);
}
// Packs a triangle list as corner, two edges, unit normal and running area (13 numbers each). `into` is reused when it fits.
// from {m, t}: the list is in world space, so take that placement back out.
const TRI = 13, MAX_SURFACE = 30000;
function packTriangles(points, into, from) {
  const data = into?.length >= points.length / 9 * TRI ? into : new Float64Array(points.length / 9 * TRI), p = Array(9);
  let area = 0, count = 0;
  for (let i = 0; i < points.length; i += 9) {
    for (let k = 0; k < 9; k++) p[k] = points[i + k];
    if (from) for (let c = 0; c < 9; c += 3) {
      const { m, t } = from, x = p[c] - t[0], y = p[c + 1] - t[1], z = p[c + 2] - t[2];
      for (let k = 0; k < 3; k++) p[c + k] = m[k] * x + m[k + 3] * y + m[k + 6] * z;
    }
    const ex = p[3] - p[0], ey = p[4] - p[1], ez = p[5] - p[2], fx = p[6] - p[0], fy = p[7] - p[1], fz = p[8] - p[2];
    const x = ey * fz - ez * fy, y = ez * fx - ex * fz, z = ex * fy - ey * fx, l = Math.hypot(x, y, z), at = count * TRI;
    if (!(l > 1e-12)) continue;
    data[at] = p[0]; data[at + 1] = p[1]; data[at + 2] = p[2];
    data[at + 3] = ex; data[at + 4] = ey; data[at + 5] = ez; data[at + 6] = fx; data[at + 7] = fy; data[at + 8] = fz;
    data[at + 9] = x / l; data[at + 10] = y / l; data[at + 11] = z / l; data[at + 12] = area += l;
    count++;
  }
  return { data, count, area };
}
// Returns sample(rand) -> [localPosition, localDirection]. surface: packed triangles that replace shape.points.
function shapeSampler(shape, surface) {
  const { type, radius, extent, angle, points } = shape, dir = unit(shape.direction);
  if (type === 'sphere') return rand => {
    const y = rand() * 2 - 1, a = rand() * Math.PI * 2, s = Math.sqrt(1 - y * y), d = [s * Math.cos(a), y, s * Math.sin(a)], r = radius * Math.cbrt(rand());
    return [d.map(x => x * r), d];
  };
  if (type === 'box') return rand => [extent.map(x => (rand() * 2 - 1) * x), spread(dir, angle, rand)];
  if (type === 'cone') {
    const u = side(dir), v = cross(dir, u);
    return rand => {
      const r = radius * Math.sqrt(rand()), a = rand() * Math.PI * 2, x = r * Math.cos(a), y = r * Math.sin(a);
      return [u.map((n, k) => n * x + v[k] * y), spread(dir, angle, rand)];
    };
  }
  if (type === 'surface' && !points.length && !surface) return rand => [[(rand() * 2 - 1) * extent[0], 0, (rand() * 2 - 1) * extent[2]], spread(dir, angle, rand)];
  if (type === 'surface' || type === 'mesh') {
    const { data: t, count, area } = surface ?? packTriangles(points);
    if (count) return rand => {
      const at = rand() * area;
      let lo = 0, hi = count - 1;
      while (lo < hi) { const mid = lo + hi >> 1; if (t[mid * TRI + 12] > at) hi = mid; else lo = mid + 1; }
      const o = lo * TRI;
      let u = rand(), v = rand();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      // 'surface' launches along the triangle normal, 'mesh' along shape.direction.
      return [[0, 1, 2].map(k => t[o + k] + t[o + 3 + k] * u + t[o + 6 + k] * v), spread(type === 'surface' ? [t[o + 9], t[o + 10], t[o + 11]] : dir, angle, rand)];
    };
  }
  return rand => [[0, 0, 0], spread(dir, angle, rand)];
}
const nameHash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

export function createSimulation(input, { collide, interact, compile, maxSubsteps = 8, budget = LIMITS.total } = {}) {
  const asset = normalizeAsset(input);
  for (const [v, name] of [[budget, 'particle budget'], [maxSubsteps, 'substep limit']]) {
    if (!Number.isInteger(v) || v < 1) throw new RangeError(`Invalid ${name}.`);
  }
  const params = Object.fromEntries(asset.parameters.map(p => [p.id, p.value ?? p.default]));
  let root = place([0, 0, 0], [0, 0, 0]), tick = 0, spare = 0, tainted = false, disposed = false;
  let events = [], eventsDropped = 0, pending = [], snapshots = [], interval = 60;

  const emitters = asset.emitters.map(def => {
    checkForces(def.forces);
    const pool = createPool(def.max), rawKill = pool.kill, seed = (Math.imul(asset.seed, 0x9E3779B1) ^ Math.imul(def.seed, 0x85EBCA6B) ^ nameHash(def.id)) >>> 0;
    const e = { def, pool, rawKill, seed, rand: rng(seed), sample: shapeSampler(def.shape), plan: compile && def.graph ? compile(def.graph, params, { seed }) : null,
      local: place(def.transform.position, def.transform.rotation), count: null, last: null,
      delay: ticks(def.delay), length: Math.max(1, ticks(def.duration)) };
    e.bursts = def.spawn.bursts.map(b => ({ tick: Math.min(e.length - 1, ticks(b.time)), count: b.count }));
    e.world = compose(root, e.local);
    // Colliders kill through the pool too, so the death event is raised here.
    pool.kill = i => { note(e, 'death', pool.position.subarray(i * 3, i * 3 + 3)); rawKill(i); };
    e.collided = ev => note(e, ev.type, ev.position);
    return e;
  });
  const byId = new Map(emitters.map(e => [e.def.id, e]));
  const views = emitters.map(e => ({ def: e.def, pool: e.pool, get origin() { return [...e.world.t]; }, get plan() { return e.plan; }, setTransform(position, rotation) {
    const next = moved(e.local, position, rotation);
    if (same(next, e.local)) return;
    e.local = next; relocate([e]);
  },
  // Replaces the triangles of a surface or mesh emitter, for example each frame from a skinned mesh. Living particles stay
  // where they are. Emitter space, or world space with {world: true}; the numbers are copied. null: the authored triangles.
  setSurface(points, { world = false } = {}) {
    alive();
    const { shape } = e.def;
    if (!['surface', 'mesh'].includes(shape.type)) throw new TypeError('Only surface and mesh emitters take a surface.');
    if (points !== null) {
      if (!(Array.isArray(points) || ArrayBuffer.isView(points)) || !(points.length <= MAX_SURFACE) || points.length % 9) throw new RangeError(`A surface takes whole triangles, at most ${MAX_SURFACE} numbers.`);
      for (let i = 0; i < points.length; i++) if (!Number.isFinite(points[i])) throw new RangeError('Invalid surface point.');
      e.surface = packTriangles(points, e.surface?.data, world ? e.world : null);
    } else e.surface = null;
    e.sample = shapeSampler(shape, e.surface);
    changed();
  } }));
  const effectTicks = Math.max(1, ticks(asset.duration));
  // One-shot emitters replay each period; it is long enough for every one of them to finish.
  const period = emitters.reduce((n, e) => (e.def.loop ? n : Math.max(n, e.delay + e.length)), effectTicks);

  function note(e, type, p) {
    const position = [p[0], p[1], p[2]];
    for (const l of e.def.links) if (l.on === type) {
      if (pending.length < EVENT_CAP) pending.push({ to: byId.get(l.emitter), count: l.count, position }); else eventsDropped++;
    }
    push({ type, emitter: e.def.id, position, time: tick * FIXED_STEP });
  }
  function push(event) { if (events.length < EVENT_CAP) events.push(event); else eventsDropped++; }
  // The past was played with other settings: a seek has to replay it.
  function changed() { snapshots = []; interval = 60; if (tick) tainted = true; }
  function relocate(list) {
    changed();
    for (const e of list) {
      const a = e.world, b = e.world = compose(root, e.local);
      if (!tick) e.last = b.t;
      if (e.def.space !== 'local' || !e.pool.count) continue;
      // Start a collision sweep at the positions before the first relocation in this tick.
      // Subsequent relocations retain that origin; new births set their own origin in spawn().
      const sweepCarry = collide && e.def.collision.enabled;
      if (sweepCarry && !e.carried) {
        e.pool.previous.set(e.pool.position.subarray(0, e.pool.count * 3));
        e.carried = true;
      }
      const r = mul(b.m, [a.m[0], a.m[3], a.m[6], a.m[1], a.m[4], a.m[7], a.m[2], a.m[5], a.m[8]]);
      for (const [column, shift] of (sweepCarry ? [[e.pool.position, 1], [e.pool.velocity, 0]] : [[e.pool.position, 1], [e.pool.previous, 1], [e.pool.velocity, 0]])) for (let i = 0; i < e.pool.count * 3; i += 3) {
        const q = turn(r, column[i] - a.t[0] * shift, column[i + 1] - a.t[1] * shift, column[i + 2] - a.t[2] * shift);
        for (let k = 0; k < 3; k++) column[i + k] = q[k] + b.t[k] * shift;
      }
    }
  }

  const live = () => emitters.reduce((n, e) => n + e.pool.count, 0);
  const between = (r, rand) => r[0] + (r[1] - r[0]) * rand();
  // Spawns up to n particles spread along from -> to; returns how many fitted.
  function spawn(e, n, from, to) {
    const { def: { init }, pool, rand, world: { m } } = e, fit = Math.max(0, Math.min(n, pool.capacity - pool.count, budget - live()));
    e.count.dropped += n - fit; e.count.spawned += fit;
    for (let s = 1; s <= fit; s++) {
      const i = pool.spawn(), [p, d] = e.sample(rand), o = turn(m, ...p), v = turn(m, ...d), speed = between(init.speed, rand);
      for (let k = 0; k < 3; k++) {
        pool.position[i * 3 + k] = pool.previous[i * 3 + k] = o[k] + from[k] + (to[k] - from[k]) * s / fit;
        pool.velocity[i * 3 + k] = v[k] * speed;
        pool.color[i * 4 + k] = init.color[k];
      }
      pool.color[i * 4 + 3] = init.alpha;
      pool.age[i] = 0; pool.life[i] = between(init.lifetime, rand); pool.size[i] = between(init.size, rand);
      pool.rotation[i] = between(init.rotation, rand); pool.spin[i] = between(init.spin, rand); pool.id[i] = e.count.id++;
      e.plan?.init?.(pool, i, rand);
      // A particle born after a carry starts at its own (possibly graph-adjusted) position.
      if (e.carried) pool.previous.set(pool.position.subarray(i * 3, i * 3 + 3), i * 3);
      note(e, 'birth', pool.position.subarray(i * 3, i * 3 + 3));
    }
    return fit;
  }
  // Ticks into the current emission cycle, or -1 while the emitter is silent.
  function phase(e) {
    if (e.def.loop) return tick < e.delay || (!asset.loop && tick >= effectTicks) ? -1 : (tick - e.delay) % e.length;
    const t = (asset.loop ? tick % period : tick) - e.delay;
    return t < e.length ? Math.max(-1, t) : -1;
  }
  function emit(e) {
    const to = e.world.t, from = e.def.space === 'local' ? to : e.last, c = e.count, at = phase(e), { rate, perMetre } = e.def.spawn;
    if (at >= 0) {
      c.rate += rate * FIXED_STEP;
      c.distance += perMetre * Math.hypot(to[0] - e.last[0], to[1] - e.last[1], to[2] - e.last[2]);
      const extra = e.plan?.spawn?.(tick * FIXED_STEP, FIXED_STEP);
      if (extra) c.rate += Math.max(0, extra.rate * FIXED_STEP + extra.count) || 0;
      for (const key of ['rate', 'distance']) {
        const n = Math.floor(c[key] + 1e-6);
        if (n > 0) { c[key] -= n; spawn(e, n, from, to); }
      }
      for (const b of e.bursts) if (b.tick === at) spawn(e, b.count, to, to);
    }
    e.last = to;
  }
  function advance(e, time) {
    const { def, pool, plan } = e, dt = FIXED_STEP;
    applyForces(def.forces, pool, dt, def.space === 'local' ? e.world : root, time, e.seed);
    const { position: p, previous: q, velocity: v, age, life, rotation, spin } = pool;
    for (let i = pool.count - 1; i >= 0; i--) { // downwards: kill() swaps in an already updated particle
      age[i] += dt;
      if (age[i] >= life[i] - 1e-4) { pool.kill(i); continue; }
      if (plan?.update) {
        const n = pool.count;
        plan.update(pool, i, dt, time);
        if (pool.count < n) continue;
      }
      const a = i * 3;
      if (!e.carried) { q[a] = p[a]; q[a + 1] = p[a + 1]; q[a + 2] = p[a + 2]; }
      p[a] += v[a] * dt; p[a + 1] += v[a + 1] * dt; p[a + 2] += v[a + 2] * dt;
      rotation[i] += spin[i] * dt;
      if (!(Math.abs(p[a]) + Math.abs(p[a + 1]) + Math.abs(p[a + 2]) < WORLD_LIMIT)) e.rawKill(i); // runaway or NaN
    }
    if (collide && def.collision.enabled) collide(pool, def, dt, e.collided, time);
    e.carried = false;
    if (plan?.events?.length) {
      for (const ev of plan.events) {
        push({ ...ev, emitter: def.id, time });
        // Heard by every emitter's Receive nodes on the next tick, whatever order emitters run in.
        if (pending.length < EVENT_CAP) pending.push({ heard: ev.name }); else eventsDropped++;
      }
      plan.events.length = 0;
    }
  }
  function tickOnce() {
    const time = tick * FIXED_STEP, active = emitters.filter(e => e.def.enabled), linked = pending;
    pending = [];
    // Nobody has to drain: old events make room for this tick's.
    if (events.length > EVENT_CAP / 2) events.splice(0, events.length - EVENT_CAP / 2);
    for (const l of linked) {
      if (l.heard) { for (const e of emitters) e.plan?.trigger?.(l.heard, time); } else if (l.to.def.enabled) spawn(l.to, l.count, l.position, l.position);
    }
    // The first emitter varies by tick so a full shared budget is not always taken by the same one.
    const first = Math.imul(tick, 0x9E3779B1) >>> 16;
    active.forEach((_, k) => emit(active[(k + first) % active.length]));
    // Every emitter interacts before any of them moves, so neighbours in other emitters are read at one instant.
    if (interact) for (const e of active) if (e.def.interaction.enabled) interact(e.pool, e.def, FIXED_STEP, e.def.interaction.with.map(id => byId.get(id).pool));
    for (const e of active) advance(e, time);
    tick++;
    if (!tainted && tick % interval === 0 && !(snapshots.at(-1)?.tick >= tick)) save();
  }

  // Snapshots make backward scrubbing cheap; they thin out as the effect gets longer or heavier.
  function save() {
    snapshots.push({ tick, eventsDropped, size: live(), pending: pending.slice(), emitters: emitters.map(e => ({ rand: e.rand.state(), plan: e.plan?.snapshot?.(), count: { ...e.count }, n: e.pool.count,
      columns: COLUMNS.map(([key, w]) => e.pool[key].slice(0, e.pool.count * w)) })) });
    while (snapshots.length > 1 && (snapshots.length > SNAPSHOTS || snapshots.reduce((n, s) => n + s.size, 0) > SNAPSHOT_PARTICLES)) {
      interval *= 2;
      snapshots = snapshots.filter(s => s.tick % interval === 0);
    }
  }
  function load(s) {
    tick = s.tick; eventsDropped = s.eventsDropped; pending = s.pending.slice();
    emitters.forEach((e, k) => {
      const from = s.emitters[k];
      e.rand.restore(from.rand); e.plan?.restore?.(from.plan); e.count = { ...from.count }; e.carried = false; e.pool.count = from.n; e.last = e.world.t;
      COLUMNS.forEach(([key], c) => e.pool[key].set(from.columns[c]));
    });
  }
  function rewind() {
    tick = 0; tainted = false; pending = []; eventsDropped = 0;
    for (const e of emitters) { e.pool.clear(); e.carried = false; e.plan?.reset?.(); e.rand.restore(e.seed); e.count = { id: 0, rate: 0, distance: 0, spawned: 0, dropped: 0 }; e.last = e.world.t; }
  }
  const alive = () => { if (disposed) throw new Error('This simulation is disposed.'); };
  rewind();

  return {
    emitters: views,
    get time() { return tick * FIXED_STEP; },
    // Advances whole 1/60 s ticks; returns how many ran. Time beyond maxSubsteps is discarded.
    step(dt) {
      alive();
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid particle step.');
      spare += dt;
      let n = Math.floor(spare / FIXED_STEP + 1e-6);
      spare = Math.max(0, spare - n * FIXED_STEP);
      n = Math.min(n, maxSubsteps);
      for (let i = 0; i < n; i++) tickOnce();
      return n;
    },
    // Rebuilds the authored effect at time t with the current transforms, surfaces and parameters; past triggers and movement are not replayed.
    seek(t) {
      alive();
      if (!Number.isFinite(t) || t < 0 || t > MAX_SEEK) throw new RangeError('Invalid seek time.');
      const goal = ticks(t);
      if (tainted) rewind();
      const near = snapshots.findLast(s => s.tick <= goal);
      if (near && (goal < tick || near.tick > tick)) load(near); else if (goal < tick) rewind();
      while (tick < goal) tickOnce();
      spare = 0; events = [];
    },
    reset() { alive(); rewind(); spare = 0; events = []; },
    // Moves the whole effect; each emitter keeps its own placement inside it.
    setTransform(position, rotation) {
      alive();
      const next = moved(root, position, rotation);
      if (same(next, root)) return;
      root = next; relocate(emitters);
    },
    // Spawns now, at a world position when given; returns how many fitted.
    trigger(id, count = 1, position) {
      alive();
      const e = byId.get(id);
      if (!e) throw new RangeError('Unknown emitter.');
      if (!Number.isInteger(count) || count < 1 || count > LIMITS.perEmitter) throw new RangeError('Invalid trigger count.');
      const at = position == null ? e.world.t : vec(position, [0, 0, 0], 'trigger position');
      if (!e.def.enabled) return 0;
      tainted = true;
      return spawn(e, count, at, at);
    },
    // Changes an exposed graph parameter while playing; returns how many emitters use it. A refused value changes nothing.
    setParameter(id, value) {
      alive();
      const plans = emitters.map(e => e.plan).filter(p => p?.setParameter), old = params[id];
      let used = 0;
      try { for (const p of plans) if (p.setParameter(id, value)) used++; }
      catch (error) { for (const p of plans) p.setParameter(id, old); throw error; }
      if (!used && !Object.hasOwn(params, id)) throw new RangeError('Unknown parameter.');
      params[id] = value;
      changed();
      return used;
    },
    // Sends a named event to every graph's Receive event nodes, on the next tick.
    fire(name) {
      alive();
      for (const e of emitters) e.plan?.trigger?.(name, tick * FIXED_STEP);
      tainted = true;
    },
    drainEvents() { const out = events; events = []; return out; },
    stats() {
      const sum = key => emitters.reduce((n, e) => n + e.count[key], 0);
      return { live: live(), capacity: emitters.reduce((n, e) => n + e.pool.capacity, 0), budget, spawned: sum('spawned'), dropped: sum('dropped'), eventsDropped,
        emitters: emitters.map(e => ({ id: e.def.id, live: e.pool.count, spawned: e.count.spawned, dropped: e.count.dropped })) };
    },
    dispose() {
      disposed = true;
      views.length = emitters.length = 0; byId.clear();
      events = []; pending = []; snapshots = [];
    }
  };
}
