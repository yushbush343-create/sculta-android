// Converts open source particle effects into Sculta effects: js/vfx-open-effects.mjs.
//   node scripts/import-open-effects.mjs <examples-data.js> <folder of pixi example pages>
// Sources (both MIT, see licenses/):
//   NewKrok/three-particles                 examples/examples-data.js
//   pixijs-userland/particle-emitter        docs/examples/*.html
// The files are read as text and their configs parsed as JSON. Downloaded code is never run.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { createColliders } from '../app/src/main/assets/js/vfx-collide.mjs';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';

const TARGET = 1.1, MOST = 1500; // metres from the middle to the edge, and particles alive per effect
const rad = d => d * Math.PI / 180, mid = r => (r[0] + r[1]) / 2;
const r4 = v => typeof v === 'number' ? +v.toPrecision(4) + 0 : Array.isArray(v) ? v.map(r4) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r4(x)])) : v;
const span = (v, d) => v == null ? [d, d] : typeof v === 'number' ? [v, v] : [v.min ?? d, v.max ?? v.min ?? d].sort((a, b) => a - b);
const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
const turn = ([x, y, z], ax, ay) => { // Euler XYZ, rows as in three.js
  const a = rad(ax), b = rad(ay), y1 = y * Math.cos(a) - z * Math.sin(a), z1 = y * Math.sin(a) + z * Math.cos(a);
  return [x * Math.cos(b) + z1 * Math.sin(b), y1, -x * Math.sin(b) + z1 * Math.cos(b)];
};
const quad = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d];
// A band whose triangles face away from its axis, so particles leave a circle outwards.
const band = (r, axis) => Array.from({ length: 12 }, (_, i) => {
  const p = (k, h) => { const a = k / 12 * Math.PI * 2, x = Math.cos(a) * r, y = Math.sin(a) * r; return axis === 'y' ? [x, h, -y] : [x, y, h]; }, w = r * .04;
  return quad(p(i, -w), p(i + 1, -w), p(i + 1, w), p(i, w));
}).flat();
const shell = r => [1, -1].flatMap(x => [1, -1].flatMap(y => [1, -1].flatMap(z => {
  const n = v => { const l = Math.hypot(...v); return v.map(c => c / l * r); }, m = (a, b) => n(a.map((c, i) => c + b[i]));
  const a = n([x, 0, 0]), b = n([0, y, 0]), c = n([0, 0, z]), t = [[a, m(a, b), m(a, c)], [b, m(b, c), m(a, b)], [c, m(a, c), m(b, c)], [m(a, b), m(b, c), m(a, c)]];
  return t.flatMap(f => (x * y * z < 0 ? [...f].reverse() : f).flat());
})));

// ---- three-particles ----
function curve(points, at = [0, .08, .2, .35, .5, .7, .85, 1]) {
  const way = [];
  let from = 0;
  for (let i = 1; i < points.length; i++) if (points[i].percentage != null || i === points.length - 1) {
    const s = points.slice(from, i + 1), n = s.length - 1;
    for (let k = 0; k <= 20; k++) {
      const t = k / 20; let x = 0, y = 0, c = 1;
      for (let j = 0; j <= n; j++) { const w = c * t ** j * (1 - t) ** (n - j); x += w * s[j].x; y += w * s[j].y; c = c * (n - j) / (j + 1); }
      way.push([x, y]);
    }
    from = i;
  }
  return at.map(t => { const i = Math.max(1, way.findIndex(p => p[0] >= t)), [x0, y0] = way[i - 1], [x1, y1] = way[i]; return [t, x1 > x0 ? y0 + (y1 - y0) * Math.min(1, (t - x0) / (x1 - x0)) : y1]; });
}
const PICTURE = { STARBURST: 'spark', SOFT_SMOKE: 'smoke', CLOUD: 'smoke', SNOWFLAKE: 'snowflake', SNOWFLAKE_DETAILED: 'snowflake', BUBBLES: 'ring', CIRCLE: 'ring', VORTEX: 'swirl',
  FEATHER: 'petal', LEAF_TOON: 'leaf', STAR: 'star', PLUS_TOON: 'plus', FLAME: 'flame', SQUARE: 'white' };
const MESH = { BOX: 'cube', CYLINDER: 'sphere' };
const COLOR = { petal: [.93, .9, .84], leaf: [.62, .2, .03], plus: [.12, .9, .3] }; // their pictures carry the colour; ours are white
const POINT_SIZE = .18; // their sprites are size * 100 px at one metre, which in their preview is about this many metres

function threeEmitter(c, id, picture, mesh) {
  const life = span(c.startLifetime, 1), pace = span(c.startSpeed, 1), inward = mid(pace) < 0, speed = (inward ? pace.map(v => -v) : pace).map(v => Math.max(0, v)).sort((a, b) => a - b), size = span(c.startSize, 1), spin = c.rotationOverLifetime?.isActive ? span(c.rotationOverLifetime, 0).map(rad) : [0, 0];
  const trail = c.renderer?.rendererType === 'TRAIL' && c.renderer.trail, ax = c.transform?.rotation?.x ?? 0, ay = c.transform?.rotation?.y ?? 0, out = turn([0, 0, 1], ax, ay);
  const s = c.shape ?? {}, kind = s.shape ?? 'SPHERE', flat = Math.abs(out[1]) > .9 ? 'y' : 'z', unit = trail ? trail.width * .3 : mesh ? 1 : POINT_SIZE, forces = [];
  let shape = { type: 'point', angle: Math.PI };
  if (kind === 'SPHERE') { const r = s.sphere?.radius ?? .5; shape = (s.sphere?.radiusThickness ?? 1) < .2 || inward ? { type: 'surface', angle: 0, points: shell(r), radius: r } : { type: 'sphere', radius: r }; }
  if (kind === 'CONE') shape = { type: 'cone', radius: s.cone?.radius ?? .5, angle: rad(s.cone?.angle ?? 25), direction: out };
  if (kind === 'CIRCLE') shape = { type: 'surface', angle: 0, points: band(s.circle?.radius ?? 1, flat), radius: s.circle?.radius ?? 1 };
  if (kind === 'BOX') shape = { type: 'box', extent: ['x', 'y', 'z'].map(k => (s.box?.scale?.[k] ?? 1) / 2), angle: .4, direction: Math.abs(out[1]) > .5 ? out : [0, 1, 0] };
  if (kind === 'RECTANGLE') { const e = turn([(s.rectangle?.scale?.x ?? 1) / 2, (s.rectangle?.scale?.y ?? 1) / 2, .01], ax, ay).map(Math.abs); shape = { type: 'box', extent: e, angle: 0, direction: out }; }
  // A negative speed heads for the middle: turn the surface or the direction around.
  if (inward && shape.points) shape.points = Array.from({ length: shape.points.length / 9 }, (_, i) => [6, 3, 0].flatMap(k => shape.points.slice(i * 9 + k, i * 9 + k + 3))).flat();
  else if (inward && shape.direction) shape.direction = shape.direction.map(v => -v);
  if (c.gravity) forces.push({ type: 'gravity', vector: [0, -c.gravity, 0] });
  const orbit = c.velocityOverLifetime?.isActive && c.velocityOverLifetime.orbital;
  for (const [k, axis] of orbit ? [['x', [1, 0, 0]], ['y', [0, 1, 0]], ['z', [0, 0, 1]]] : []) {
    const w = orbit[k] == null ? 0 : mid(span(orbit[k], 0)), reach = Math.max(shape.radius ?? 0, ...(shape.extent ?? [0]), mid(speed) * mid(life) * .5, .3);
    if (Math.abs(w) > .05) forces.push({ type: 'vortex', vector: axis, strength: w * reach * 2, radius: reach * 4 }, { type: 'attract', strength: w * w * reach, radius: reach * 4 });
  }
  // Theirs turns particles at a fixed rate; ours pushes them, so drag sets the speed they settle at.
  if (forces.some(f => f.type === 'vortex')) forces.push({ type: 'drag', strength: 2 });
  if (c.noise?.isActive) forces.push({ type: 'turbulence', strength: (c.noise.strength ?? 1) * (c.noise.positionAmount ?? 1) * (trail ? 14 : 3), scale: Math.max(.3, (c.noise.frequency ?? .5) * 2) });
  for (const f of c.forceFields ?? []) if (f.type === 'POINT') forces.push({ type: 'attract', position: [f.position?.x ?? 0, f.position?.y ?? 0, f.position?.z ?? 0], strength: f.strength, radius: Math.min(50, f.range ?? 10) });
  if (c.forceFields?.some(f => f.type === 'DIRECTIONAL')) for (const f of c.forceFields.filter(x => x.type === 'DIRECTIONAL')) forces.push({ type: 'gravity', vector: ['x', 'y', 'z'].map(k => (f.direction?.[k] ?? 0) * f.strength) });
  const add = picture === 'flame' || /Additive/.test(c.renderer?.blending ?? '') || (!c.renderer?.blending && !['petal', 'leaf', 'smoke'].includes(picture)), tint = c.colorOverLifetime?.isActive && ['r', 'g', 'b'].map(k => curve(c.colorOverLifetime[k].bezierPoints));
  const duration = Math.min(10, Math.max(c.emission?.bursts?.length ? .3 : 2, c.duration ?? 5));
  const base = {
    id, duration, shape, forces, space: 'world', transform: { position: ['x', 'y', 'z'].map(k => c.transform?.position?.[k] ?? 0) },
    spawn: { rate: typeof c.emission?.rateOverTime === 'number' ? c.emission.rateOverTime : c.emission?.rateOverTime ? mid(span(c.emission.rateOverTime, 10)) : c.emission ? 0 : 10,
      bursts: (c.emission?.bursts ?? []).flatMap(b => Array.from({ length: Math.min(8, b.cycles ?? 1) }, (_, i) => ({ time: (b.time ?? 0) + i * (b.interval ?? 0), count: Math.round(mid(span(b.count, 10))) }))).filter(b => b.time < duration) },
    init: { lifetime: life, speed, size: size.map(v => v * unit), rotation: span(c.startRotation, 0).map(rad), spin, alpha: mid(span(c.startOpacity, 1)) },
    over: { size: c.sizeOverLifetime?.isActive ? curve(c.sizeOverLifetime.lifetimeCurve.bezierPoints) : [[0, 1], [1, 1]], alpha: c.opacityOverLifetime?.isActive ? curve(c.opacityOverLifetime.lifetimeCurve.bezierPoints) : [[0, 1], [1, 1]],
      ...(tint ? { color: tint[0].map(([t], i) => [t, ...tint.map(ch => linear(Math.max(0, Math.min(1, ch[i][1]))))]) } : {}) },
    render: { mode: trail ? 'trail' : mesh ? 'mesh' : 'billboard', ...(trail ? { trailLength: Math.min(64, trail.length) } : {}), ...(mesh ? { mesh: MESH[mesh] ?? 'tetra', lit: true } : {}),
      blend: mesh ? 'alpha' : add ? 'additive' : 'alpha', emissive: mesh || !add ? 0 : 1.4, material: 'main', ...(picture === 'smoke' ? { soft: .3 } : {}) }
  };
  if (c.collisionPlanes?.length) base.collision = { enabled: true, response: 'kill' };
  // Two start colours become two emitters with half the particles each.
  const rgb = k => ['r', 'g', 'b'].map(ch => linear(c.startColor?.[k]?.[ch] ?? c.startColor?.min?.[ch] ?? 1)), paint = COLOR[picture], tinted = v => paint && (picture === 'petal' || Math.min(...v) > .5) ? paint : v, a = tinted(rgb('min')), b = tinted(rgb('max'));
  if (Math.max(...a.map((v, i) => Math.abs(v - b[i]))) < .2 || (base.spawn.bursts[0]?.count ?? 9) < 4) return [{ ...base, init: { ...base.init, color: a.map((v, i) => (v + b[i]) / 2) } }];
  const half = { ...base.spawn, rate: base.spawn.rate / 2, bursts: base.spawn.bursts.map(x => ({ ...x, count: Math.ceil(x.count / 2) })) };
  return [a, b].map((color, i) => ({ ...base, id: i ? id + '-2' : id, spawn: half, init: { ...base.init, color } }));
}
function readThree(file) {
  const out = []; let e;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*(id|title|textureId|meshType|config): (.+?),?\s*$/.exec(line);
    if (m?.[1] === 'id') out.push(e = {});
    if (m && e) e[m[1]] = JSON.parse(m[2]);
  }
  return out.map(({ id, title, textureId, meshType, config: c }) => {
    const picture = PICTURE[textureId] ?? 'glow', emitters = threeEmitter(c, 'main', picture, textureId === 'ROCKS' ? 'ROCK' : meshType);
    for (const [i, sub] of (c.subEmitters ?? []).entries()) {
      const kids = threeEmitter(sub.config, `burst-${i + 1}`, 'glow').slice(0, 1), kid = kids[0], count = Math.max(1, Math.min(20, kid.spawn.bursts[0]?.count ?? 5));
      const born = emitters.reduce((n, m) => n + m.spawn.rate + m.spawn.bursts.reduce((s, b) => s + b.count, 0) / m.duration, 0);
      kid.spawn = { rate: 0, bursts: [] }; kid.transform = { position: [0, 0, 0] }; kid.linked = born * count;
      for (const m of emitters) m.links = [{ on: sub.trigger === 'BIRTH' ? 'birth' : 'death', emitter: kid.id, count }];
      emitters.push(kid);
    }
    const colliders = (c.collisionPlanes ?? []).map((p, i) => ({ id: `surface-${i + 1}`, type: 'plane', position: ['x', 'y', 'z'].map(k => p.position?.[k] ?? 0), normal: ['x', 'y', 'z'].map(k => p.normal?.[k] ?? 0) }));
    const name = title.replace(/^GPU /, '');
    return { id: 'tp-' + id.replace(/^gpu-/, ''), name: { 'rising-bubbles': 'Neon bubbles' }[id] ?? name[0] + name.slice(1).toLowerCase(), ...(colliders.length ? { colliders } : {}), from: 'three-particles', duration: emitters[0].duration, emitters, materials: [{ id: 'main', type: 'soft', texture: { type: picture } }] };
  });
}

// ---- Pixi particle emitter: flat, in pixels, y down ----
const PIXELS = 100;
const PIXI = {
  bubbleSpray: ['Bubble spray', 'ring', 50], bubbleStream: ['Bubble stream', 'ring', 50], bubblesVertical: ['Bubble wall', 'ring', 50], cartoonSmoke: ['Cartoon smoke puff', 'smoke', 130],
  cartoonSmokeBlast: ['Cartoon smoke blast', 'smoke', 130], explosion: ['Orange burst', 'glow', 60], explosion3: ['Fireball pop', 'glow', 110], explosionRing: ['Ring explosion', 'glow', 45],
  flame: ['Arcade flame', 'flame', 70], flameAndSmoke: ['Flame with smoke', 'smoke', 90], flamePolygonal: ['Burning arch', 'flame', 60], flamePolygonalAdv: ['Burning letters', 'flame', 45], fountain: ['Spark fountain', 'spark', 30],
  gas: ['Swamp gas', 'smoke', 130], rain: ['Slanted rain', 'glow', 20], spaceshipDestruction: ['Ship breakup', 'cube', 26], sparks: ['Grinder sparks', 'spark', 30]
};
const hex = s => { const v = String(s).replace('#', '').slice(-6); return [0, 2, 4].map(i => linear(parseInt(v.slice(i, i + 2), 16) / 255)); };
const keys = list => (list.length === 1 ? [list[0], { ...list[0], time: 1 }] : list).slice(0, 12);
function readPixi(dir) {
  return readdirSync(dir).filter(f => PIXI[f.replace('.html', '')]).map(f => {
    const text = readFileSync(join(dir, f), 'utf8'), start = text.lastIndexOf('{', text.indexOf('"lifetime"'));
    let depth = 0, end = start;
    for (let q = false; end < text.length; end++) { const ch = text[end]; if (ch === '"') q = !q; if (q) continue; if (ch === '{') depth++; if (ch === '}' && !--depth) break; }
    const c = JSON.parse(text.slice(start, end + 1)), key = f.replace('.html', ''), [name, picture, pixels] = PIXI[key];
    const get = t => c.behaviors.find(b => b.type === t)?.config, life = [c.lifetime.min, c.lifetime.max].sort((a, b) => a - b), once = c.emitterLifetime > 0;
    const move = get('moveSpeed')?.speed.list, fixed = get('moveSpeedStatic'), push = get('moveAcceleration'), spin = get('rotation'), aim = spin ?? get('rotationStatic'), where = get('spawnShape'), burst = get('spawnBurst');
    const speed = (move ? [move[0].value * (get('moveSpeed').minMult ?? 1), move[0].value] : fixed ? [fixed.min, fixed.max] : [push?.minStart ?? 0, push?.maxStart ?? 0]).map(v => Math.abs(v) / PIXELS);
    const from = aim?.minStart ?? aim?.min ?? 270, to = aim?.maxStart ?? aim?.max ?? 270, facing = rad((from + to) / 2), direction = [Math.cos(facing), -Math.sin(facing), 0], angle = rad(Math.min(180, (to - from) / 2));
    let shape = to - from > 300 ? { type: 'sphere', radius: .02 } : { type: 'cone', radius: .02, angle, direction };
    if (where?.type === 'torus' && where.data.radius) shape = where.data.affectRotation ? { type: 'surface', angle: 0, points: band(where.data.radius / PIXELS, 'z') } : { ...shape, radius: where.data.radius / PIXELS };
    if (where?.type === 'rect') shape = { type: 'box', extent: [where.data.w / 200, Math.max(.01, where.data.h / 200), where.data.w / 400], angle, direction };
    if (where?.type === 'polygonalChain') { const chains = Array.isArray(where.data[0]) ? where.data : [where.data];
      shape = { type: 'mesh', angle, direction, points: chains.flatMap(ch => ch.slice(1).flatMap((b, i) => { const a = ch[i], p = (q, z) => [q.x / PIXELS, -q.y / PIXELS, z]; return quad(p(a, -.05), p(b, -.05), p(b, .05), p(a, .05)); })) }; }
    if (burst) shape = { type: 'sphere', radius: .02 };
    const forces = [];
    if (push?.accel) forces.push({ type: 'gravity', vector: [push.accel.x / PIXELS, -push.accel.y / PIXELS, 0] });
    if (move?.length > 1 && move.at(-1).value < move[0].value) forces.push({ type: 'drag', strength: Math.min(8, Math.log(move[0].value / Math.max(10, move.at(-1).value)) / mid(life)) });
    const alpha = get('alpha')?.alpha.list ?? [{ time: 0, value: get('alphaStatic')?.alpha ?? 1 }], scale = get('scale')?.scale.list ?? [{ time: 0, value: get('scaleStatic')?.max ?? 1 }], color = get('color')?.color.list;
    const big = Math.max(...scale.map(k => k.value)), mesh = picture === 'cube' && picture, glow = !mesh && !['smoke', 'ring', 'snowflake'].includes(picture), duration = once ? Math.max(1, c.emitterLifetime + life[1] + .4) : 4;
    const small = scale.find(k => k.value === big) && (get('scale')?.minMult ?? 1);
    return { id: 'px-' + key.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), name, from: 'pixi', duration,
      emitters: [{ id: 'main', duration: once ? Math.max(.05, c.emitterLifetime) : duration, loop: !once, shape, forces,
        spawn: { rate: (c.particlesPerWave ?? 1) / c.frequency }, init: { lifetime: life, speed, size: [big * small, big].map(v => v * pixels / PIXELS), rotation: picture === 'flame' ? [0, 0] : [0, 6.28], spin: [rad(spin?.minSpeed ?? 0), rad(spin?.maxSpeed ?? 0)].map(v => picture === 'flame' ? 0 : v), alpha: 1, ...(mesh ? { color: [.45, .5, .6] } : {}) },
        over: { size: keys(scale).map(k => [k.time, k.value / big]), alpha: keys(alpha).map(k => [k.time, k.value]), ...(color ? { color: keys(color).map(k => [k.time, ...hex(k.value)]) } : {}) },
        render: { mode: mesh ? 'mesh' : 'billboard', ...(mesh ? { mesh, lit: true } : {}), blend: glow ? 'additive' : 'alpha', emissive: glow ? 1.2 : 0, material: 'main', ...(key === 'rain' ? { stretch: 3 } : {}), ...(key === 'fountain' || key === 'sparks' ? { stretch: 1 } : {}) } }],
      materials: [{ id: 'main', type: 'soft', texture: { type: mesh ? 'white' : picture } }] };
  });
}

// ---- shared: fewer particles, a size that fits the view, standing on the floor ----
function limit(fx) {
  const alive = e => e.linked ? e.linked * mid(e.init.lifetime) : e.spawn.rate * mid(e.init.lifetime) + (e.spawn.bursts ?? []).reduce((n, b) => n + b.count, 0);
  const share = Math.min(1, MOST / fx.emitters.reduce((n, e) => n + alive(e), 0)), grow = Math.min(2.5, share ** (-1 / 3));
  for (const e of fx.emitters) {
    e.spawn.rate *= share; e.spawn.bursts = e.spawn.bursts?.map(b => ({ ...b, count: Math.max(1, Math.round(b.count * share)) }));
    e.init.size = e.init.size.map(v => Math.min(90, v * grow));
    const L = e.init.lifetime[1], again = e.loop === false ? Math.ceil(L / fx.duration) : Math.ceil(L / e.duration), stream = e.spawn.rate * Math.min(L, e.loop === false ? e.duration * again : L);
    e.max = Math.ceil((e.linked ? e.linked * L * 2.5 : stream * 1.15 + (e.spawn.bursts ?? []).reduce((n, b) => n + b.count, 0) * (again + 1))) + 8;
    delete e.linked;
  }
  return fx;
}
function measure(fx) {
  const sim = createSimulation(normalizeAsset({ version: 1, ...fx }), { collide: createColliders(fx.colliders ?? []).collide }), seen = [[], [], []];
  for (let i = 1; i <= 240; i++) { sim.step(1 / 60); if (i % 20 === 0) for (const { pool } of sim.emitters) for (let p = 0; p < pool.count * 3; p++) seen[p % 3].push(pool.position[p]); }
  sim.dispose();
  return seen.map(s => { s.sort((a, b) => a - b); return [s[Math.floor(s.length * .06)], s[Math.floor(s.length * .94)]]; });
}
// How much of the view the particles cover: far too much washes out to white, far too little cannot be seen.
function expose(fx) {
  const peak = e => e.spawn.rate * Math.min(mid(e.init.lifetime), e.loop === false ? e.duration : 1e9) + (e.spawn.bursts ?? []).reduce((n, b) => n + b.count, 0);
  const avg = pts => { let a = 0; for (let i = 1; i < pts.length; i++) a += (pts[i][0] - pts[i - 1][0]) * (pts[i][1] + pts[i - 1][1]) / 2; return a; };
  for (const e of fx.emitters.filter(peak)) {
    const long = e.render.mode === 'trail' ? 25 : 1 + (e.render.stretch ?? 0) * 3, size = mid(e.init.size) * avg(e.over.size), cover = peak(e) * size * size * long * (e.init.alpha ?? 1) * avg(e.over.alpha) / (Math.PI * TARGET * TARGET);
    const most = e.render.blend === 'additive' ? .9 : 1.8, least = .07, k = cover > most ? Math.sqrt(most / cover) : cover < least ? Math.sqrt(least / cover) : 1;
    if (fx.materials[0].texture.type === 'swirl') continue; // a few huge overlapping pictures are the point here
    e.init.size = times(e.init.size, Math.max(.12, Math.min(8, k)));
    const widest = e.render.mode === 'mesh' ? .22 : ['leaf', 'petal', 'plus', 'ring', 'star', 'snowflake'].includes(fx.materials[0].texture.type) ? .4 : 2, top = e.init.size[1] * Math.max(...e.over.size.map(p => p[1]));
    if (top > widest) e.init.size = times(e.init.size, widest / top);
  }
  return fx;
}
const times = (v, k) => v.map(x => x * k);
function fit(fx) {
  const box = measure(fx), k = TARGET / Math.max(.05, Math.hypot(...box.map(([a, b]) => b - a)) / 2);
  for (const e of fx.emitters) {
    e.init.size = times(e.init.size, k); e.init.speed = times(e.init.speed, k);
    if (e.transform) e.transform.position = times(e.transform.position, k);
    for (const key of ['extent', 'points']) if (e.shape[key]) e.shape[key] = times(e.shape[key], k);
    if (e.shape.radius) e.shape.radius *= k;
    for (const f of e.forces) {
      if (f.type === 'gravity') f.vector = times(f.vector, k);
      else if (f.type !== 'drag') f.strength *= k;
      if (f.position) f.position = times(f.position, k);
      if (f.radius) f.radius *= k;
      if (f.scale) f.scale = Math.min(20, f.scale / k);
    }
    if (e.render.soft) e.render.soft = .15;
  }
  for (const c of fx.colliders ?? []) c.position = times(c.position, k);
  const after = measure(fx), up = .15 - after[1][0], across = -mid(after[0]), deep = -mid(after[2]);
  for (const e of fx.emitters) if (e.spawn.rate || e.spawn.bursts?.length) e.transform = { position: (e.transform?.position ?? [0, 0, 0]).map((v, i) => v + [across, up, deep][i]) };
  for (const c of fx.colliders ?? []) c.position = c.position.map((v, i) => v + [across, up, deep][i]);
  return expose(fx);
}
const KIND = [[/fire|flame|flare|burn|spark/i, 'fire'], [/explo|burst|pop|blast|nova|breakup|implos|confetti/i, 'explosion'], [/smoke|fog|gas|wisps|cloud/i, 'smoke'], [/bubble|fountain|rain|snow|leaves|feather|petal|tornado|storm/i, 'nature'],
  [/magic|arcane|portal|rune|shield|heal|teleport|myst|missile|field|aurora/i, 'magic'], [/trail|ribbon|serpent|ink|whip|comet/i, 'trail'], [/coin|gem|cube|collect/i, 'game'], [/galaxy|nova|comet|solar/i, 'space']];
// Left out: the ones already built in, and those that need a picture, shape or shading we do not have.
const SKIP = new Set(['tp-confetti-burst', 'tp-mystic-portal', 'tp-firefly-swarm', 'tp-poison-sphere', 'tp-explosion-smoke', 'tp-fireflies', 'tp-fireworks', 'tp-tornado',
  'tp-adaptive-ink-strokes', 'tp-abstract-cubes', 'tp-magic-runes', 'tp-falling-leaves', 'tp-soft-ground-fog', 'tp-aurora-trail']);
const effects = [...readThree(process.argv[2]), ...readPixi(process.argv[3])].filter(e => !SKIP.has(e.id)).map(e => limit(JSON.parse(JSON.stringify(e)))).map(fit).map(({ from, ...e }) => {
  const kinds = KIND.filter(([re]) => re.test(e.name)).map(([, k]) => k);
  return r4({ ...e, tags: [...(kinds.length ? kinds : ['magic']), 'open source', from] });
});
for (const e of effects) normalizeAsset({ version: 1, ...e });
writeFileSync(new URL('../app/src/main/assets/js/vfx-open-effects.mjs', import.meta.url), `// Generated by scripts/import-open-effects.mjs; edit that file, not this one.
// Converted from three-particles (c) Istvan Krisztian Somoracz and Pixi Particle Emitter (c) CloudKid, both MIT: see licenses/.
import { normalizeAsset } from './vfx-contract.mjs';

export const OPEN_EFFECTS = Object.freeze([
${effects.map(e => '  ' + JSON.stringify(e)).join(',\n')}
].map(e => normalizeAsset({ version: 1, ...e })));
`);
console.log(effects.length, 'effects,', effects.reduce((n, e) => Math.max(n, normalizeAsset({ version: 1, ...e }).emitters.reduce((s, m) => s + m.max, 0)), 0), 'particles at most');
