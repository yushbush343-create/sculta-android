// Deterministic particle authoring: emitters, lifetime curves, presets, timed bursts, trails and
// animated material curves. Everything is seeded so a replay or export repeats exactly.
export const SHAPES = ['point', 'sphere', 'cone', 'box'];
export const LIMITS = { emitters: 16, perEmitter: 2000, total: 5000, curvePoints: 16, bursts: 32, trail: 16, trailPoints: 20000 };

const num = (v, name, lo, hi) => {
  if (!Number.isFinite(v) || v < lo || v > hi) throw Error(`Invalid ${name}.`);
  return v;
};
const pair = (v, name, lo, hi) => {
  if (!Array.isArray(v) || v.length !== 2) throw Error(`Invalid ${name}.`);
  const out = v.map((x, i) => num(x, name, lo, hi));
  if (out[0] > out[1]) throw Error(`Invalid ${name}.`);
  return out;
};
const vec3 = (v, name) => {
  if (!Array.isArray(v) || v.length !== 3) throw Error(`Invalid ${name}.`);
  return v.map(x => num(x, name, -1e4, 1e4));
};
const rgb = (v, name) => {
  if (!Array.isArray(v) || v.length !== 3) throw Error(`Invalid ${name}.`);
  return v.map(x => num(x, name, 0, 1));
};

// A lifetime curve is [[t,value],...] with t rising from 0 to 1.
export function curve(points, name = 'curve', lo = 0, hi = 100) {
  if (!Array.isArray(points) || points.length < 2 || points.length > LIMITS.curvePoints) throw Error(`Invalid ${name}.`);
  const out = points.map(p => {
    if (!Array.isArray(p) || p.length !== 2) throw Error(`Invalid ${name}.`);
    return [num(p[0], name, 0, 1), num(p[1], name, lo, hi)];
  });
  if (out[0][0] !== 0 || out.at(-1)[0] !== 1 || out.some((p, i) => i && p[0] <= out[i - 1][0])) {
    throw Error(`${name} must run from 0 to 1 with rising times.`);
  }
  return out;
}
export function sample(points, t) {
  if (t <= 0) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (t <= points[i][0]) {
      const [t0, v0] = points[i - 1], [t1, v1] = points[i];
      return v0 + (v1 - v0) * (t - t0) / (t1 - t0);
    }
  }
  return points.at(-1)[1];
}

export function emitter(input) {
  const o = {
    id: String(input.id ?? ''), target: input.target == null ? null : String(input.target),
    shape: input.shape ?? 'point', position: input.position ?? [0, 0, 0], direction: input.direction ?? [0, 1, 0],
    spread: input.spread ?? .3, extent: input.extent ?? [.5, .5, .5],
    rate: input.rate ?? 20, bursts: input.bursts ?? [], duration: input.duration ?? 2, loop: input.loop ?? true,
    lifetime: input.lifetime ?? [.8, 1.5], speed: input.speed ?? [1, 2], gravity: input.gravity ?? [0, -1, 0], drag: input.drag ?? 0,
    size: input.size ?? [[0, .1], [1, 0]], alpha: input.alpha ?? [[0, 1], [1, 0]],
    colorStart: input.colorStart ?? [1, .8, .3], colorEnd: input.colorEnd ?? [1, .1, 0],
    max: input.max ?? 200, seed: input.seed ?? 1, trail: input.trail ?? 0, trailFade: input.trailFade ?? .8,
    glow: input.glow ?? null
  };
  if (!/^[\w .-]{1,40}$/.test(o.id)) throw Error('Emitter names use letters, digits, spaces, dots and dashes.');
  if (!SHAPES.includes(o.shape)) throw Error('Invalid emitter shape.');
  o.position = vec3(o.position, 'emitter position');
  o.direction = vec3(o.direction, 'emitter direction');
  if (Math.hypot(...o.direction) < 1e-6) throw Error('Emitter direction cannot be zero.');
  o.extent = vec3(o.extent, 'emitter extent').map(x => Math.abs(x));
  o.spread = num(o.spread, 'spread', 0, Math.PI);
  o.rate = num(o.rate, 'rate', 0, 500);
  o.duration = num(o.duration, 'duration', .1, 60);
  if (typeof o.loop !== 'boolean') throw Error('Invalid loop flag.');
  o.lifetime = pair(o.lifetime, 'lifetime', .05, 30);
  o.speed = pair(o.speed, 'speed', 0, 100);
  o.gravity = vec3(o.gravity, 'gravity');
  o.drag = num(o.drag, 'drag', 0, 20);
  o.size = curve(o.size, 'size curve', 0, 20);
  o.alpha = curve(o.alpha, 'alpha curve', 0, 1);
  o.colorStart = rgb(o.colorStart, 'start colour');
  o.colorEnd = rgb(o.colorEnd, 'end colour');
  o.max = num(o.max, 'particle limit', 1, LIMITS.perEmitter);
  if (!Number.isInteger(o.max) || !Number.isInteger(o.seed) || o.seed < 0 || o.seed > 2 ** 31) throw Error('Invalid particle limit or seed.');
  if (!Array.isArray(o.bursts) || o.bursts.length > LIMITS.bursts) throw Error(`Use at most ${LIMITS.bursts} bursts.`);
  if (o.bursts.some(b => !Number.isInteger(b.count))) throw Error('Burst count must be an integer.');
  o.bursts = o.bursts.map(b => ({ time: num(b.time, 'burst time', 0, o.duration), count: num(b.count, 'burst count', 1, LIMITS.perEmitter) }))
    .sort((a, b) => a.time - b.time);
  if (!Number.isInteger(o.trail) || o.trail < 0 || o.trail > LIMITS.trail) throw Error(`Trails use 0 to ${LIMITS.trail} segments.`);
  o.trailFade = num(o.trailFade, 'trail fade', 0, 1);
  if (o.glow !== null) {
    // Animated material: emissive intensity follows a looping curve; period is in seconds.
    o.glow = { curve: curve(o.glow.curve, 'glow curve', 0, 20), period: num(o.glow.period, 'glow period', .1, 60) };
  }
  return o;
}

export function settings(input = {}) {
  const emitters = (input.emitters ?? []).map(emitter);
  if (emitters.length > LIMITS.emitters) throw Error(`Use at most ${LIMITS.emitters} emitters.`);
  if (new Set(emitters.map(e => e.id)).size !== emitters.length) throw Error('Emitter names must be unique.');
  if (emitters.reduce((n, e) => n + e.max, 0) > LIMITS.total) throw Error(`Particle limits add up to more than ${LIMITS.total}.`);
  if (emitters.reduce((n, e) => n + e.max * e.trail, 0) > LIMITS.trailPoints) throw Error(`Trail points exceed ${LIMITS.trailPoints}.`);
  return { emitters };
}

// Reusable presets are plain emitter objects; callers rename them when they add them to a scene.
export const PRESETS = {
  sparks: { shape: 'cone', rate: 60, spread: .6, speed: [3, 6], lifetime: [.3, .7], gravity: [0, -9, 0], size: [[0, .05], [1, 0]], max: 300, trail: 4,
    colorStart: [1, .9, .5], colorEnd: [1, .3, 0] },
  embers: { shape: 'box', extent: [.6, .1, .6], rate: 12, spread: .4, speed: [.3, .8], lifetime: [1.5, 3], gravity: [0, .4, 0], drag: 1,
    size: [[0, .03], [.5, .05], [1, 0]], max: 150, colorStart: [1, .6, .1], colorEnd: [.6, .05, 0], glow: { curve: [[0, .5], [.5, 3], [1, .5]], period: 1.2 } },
  burst: { shape: 'sphere', extent: [.1, .1, .1], rate: 0, bursts: [{ time: 0, count: 120 }], duration: 1.5, loop: false, speed: [2, 5], lifetime: [.6, 1.2],
    gravity: [0, -2, 0], size: [[0, .12], [1, 0]], max: 150, colorStart: [.6, .8, 1], colorEnd: [.8, .3, 1], trail: 6 },
  dust: { shape: 'box', extent: [2, .05, 2], rate: 8, spread: Math.PI, speed: [.05, .3], lifetime: [2, 4], gravity: [0, 0, 0], drag: 2,
    size: [[0, 0], [.3, .08], [1, 0]], alpha: [[0, 0], [.3, .4], [1, 0]], max: 100, colorStart: [.8, .75, .65], colorEnd: [.7, .65, .55] }
};
export function preset(name, id) {
  if (!Object.hasOwn(PRESETS, name)) throw Error('Unknown preset.');
  return emitter({ ...structuredClone(PRESETS[name]), id });
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSystem(e,{integrate=null}={}) {
  const cfg = emitter(e), rand = rng(cfg.seed);
  const n = cfg.max;
  const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3), age = new Float32Array(n), life = new Float32Array(n);
  const alive = new Uint8Array(n);
  const hist = cfg.trail ? new Float32Array(n * cfg.trail * 3) : null, histCount = new Uint8Array(n);
  const dir = (() => { const l = Math.hypot(...cfg.direction); return cfg.direction.map(x => x / l); })();
  let time = 0, carry = 0, nextBurst = 0, dropped = 0, cycle = 0;
  const basis = (() => { // two vectors perpendicular to dir, for cone spread
    const a = Math.abs(dir[1]) < .9 ? [0, 1, 0] : [1, 0, 0];
    const u = [dir[1] * a[2] - dir[2] * a[1], dir[2] * a[0] - dir[0] * a[2], dir[0] * a[1] - dir[1] * a[0]];
    const ul = Math.hypot(...u), un = u.map(x => x / ul);
    return [un, [dir[1] * un[2] - dir[2] * un[1], dir[2] * un[0] - dir[0] * un[2], dir[0] * un[1] - dir[1] * un[0]]];
  })();
  function spawn() {
    let i = alive.indexOf(0);
    if (i < 0) { dropped++; return; }
    alive[i] = 1; age[i] = 0; life[i] = cfg.lifetime[0] + rand() * (cfg.lifetime[1] - cfg.lifetime[0]);
    let p = [0, 0, 0], d = dir;
    if (cfg.shape === 'sphere') {
      const z = rand() * 2 - 1, a = rand() * Math.PI * 2, r = Math.sqrt(1 - z * z);
      d = [r * Math.cos(a), z, r * Math.sin(a)];
      p = d.map((x, k) => x * cfg.extent[k]);
    } else if (cfg.shape === 'box') {
      p = cfg.extent.map(x => (rand() * 2 - 1) * x);
    } else if (cfg.shape === 'cone') {
      const tilt = Math.acos(1 - rand() * (1 - Math.cos(cfg.spread))), a = rand() * Math.PI * 2;
      const s = Math.sin(tilt), c = Math.cos(tilt);
      d = dir.map((x, k) => x * c + s * (basis[0][k] * Math.cos(a) + basis[1][k] * Math.sin(a)));
    } else if (cfg.spread > 0) {
      const tilt = Math.acos(1 - rand() * (1 - Math.cos(cfg.spread))), a = rand() * Math.PI * 2;
      const s = Math.sin(tilt), c = Math.cos(tilt);
      d = dir.map((x, k) => x * c + s * (basis[0][k] * Math.cos(a) + basis[1][k] * Math.sin(a)));
    }
    const speed = cfg.speed[0] + rand() * (cfg.speed[1] - cfg.speed[0]);
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = cfg.position[k] + p[k]; vel[i * 3 + k] = d[k] * speed; }
    histCount[i] = 0;
  }
  return {
    config: cfg,
    get time() { return time; },
    get dropped() { return dropped; },
    get count() { return alive.reduce((a, b) => a + b, 0); },
    step(dt) {
      if (!(dt > 0 && dt <= .25)) throw Error('Invalid particle step.');
      const end = time + dt;
      carry += cfg.rate * (cfg.loop ? dt : Math.max(0, Math.min(dt, cfg.duration - time)));
      for (; carry >= 1; carry--) spawn();
      for (;;) {
        while (nextBurst < cfg.bursts.length && cycle * cfg.duration + cfg.bursts[nextBurst].time <= end) {
          for (let k = 0; k < cfg.bursts[nextBurst].count; k++) spawn();
          nextBurst++;
        }
        if (!cfg.loop || (cycle + 1) * cfg.duration >= end) break;
        cycle++;
        nextBurst = 0;
      }
      const damp = Math.exp(-cfg.drag * dt);
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        age[i] += dt;
        if (age[i] >= life[i]) { alive[i] = 0; continue; }
        if (hist) {
          const stride = cfg.trail * 3;
          hist.copyWithin(i * stride + 3, i * stride, i * stride + stride - 3);
          hist.set(pos.subarray(i * 3, i * 3 + 3), i * stride);
          histCount[i] = Math.min(cfg.trail, histCount[i] + 1);
        }
      }
      let result=null;
      if(integrate)try{
        // Integrators receive private arrays; fallback must see unmodified
        // authoritative state after a failed/partial asynchronous device read.
        const r=integrate({positions:pos.slice(),velocities:vel.slice(),alive:alive.slice(),gravity:cfg.gravity.slice(),dt,damp});
        if(r?.positions instanceof Float32Array&&r?.velocities instanceof Float32Array&&
           r.positions.length===pos.length&&r.velocities.length===vel.length&&r.positions.every(Number.isFinite)&&r.velocities.every(Number.isFinite)){
          // Validate all dormant slots and physically possible coordinate
          // displacement before committing. This catches corrupted GPU reads
          // and leaves the existing deterministic fallback untouched.
          let valid=true;
          for(let k=0;k<pos.length&&valid;k++){
            if(!alive[Math.floor(k/3)]){
              valid=Object.is(pos[k],r.positions[k])&&Object.is(vel[k],r.velocities[k]);continue;
            }
            const expectedV=(vel[k]+cfg.gravity[k%3]*dt)*damp;
            const maxMotion=(Math.abs(vel[k])+Math.abs(cfg.gravity[k%3])*dt)*damp*dt;
            const epsilon=1e-6*Math.max(1,Math.abs(pos[k]),Math.abs(expectedV));
            if(Math.abs(r.velocities[k]-expectedV)>epsilon||Math.abs(r.positions[k]-pos[k])>maxMotion+epsilon)valid=false;
          }
          if(valid)result=r;
        }
      }catch{}
      if(result){pos.set(result.positions);vel.set(result.velocities);}
      else for(let i=0;i<n;i++)if(alive[i])for(let k=0;k<3;k++){
        vel[i*3+k]=(vel[i*3+k]+cfg.gravity[k]*dt)*damp;
        pos[i*3+k]+=vel[i*3+k]*dt;
      }
      time += dt;
    },
    // One entry per live particle: world position, size, alpha and colour from the lifetime curves.
    particles() {
      const out = [];
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        const t = age[i] / life[i];
        out.push({
          position: [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], size: sample(cfg.size, t), alpha: sample(cfg.alpha, t),
          color: cfg.colorStart.map((c, k) => c + (cfg.colorEnd[k] - c) * t),
          trail: hist ? Array.from({ length: histCount[i] }, (_, s) => ({
            position: [...hist.subarray(i * cfg.trail * 3 + s * 3, i * cfg.trail * 3 + s * 3 + 3)],
            alpha: sample(cfg.alpha, t) * Math.pow(cfg.trailFade, s + 1)
          })) : []
        });
      }
      return out;
    },
    glow(at = time) { return cfg.glow ? sample(cfg.glow.curve, (at % cfg.glow.period) / cfg.glow.period) : null; }
  };
}

// Advance every emitter to `frame` at a fixed rate. Used by replay and export so frames repeat exactly.
export function runTo(config, frame, fps = 30) {
  if (!Number.isInteger(frame) || frame < 0 || frame > 18000 || ![24, 30, 60].includes(fps)) throw Error('Invalid particle frame.');
  const systems = settings(config).emitters.map(createSystem);
  for (let i = 0; i < frame; i++) for (const s of systems) s.step(1 / fps);
  return systems;
}
