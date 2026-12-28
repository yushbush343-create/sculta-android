// Runs jelly, cloth and liquid on the visible model. The model is only hidden while a preview shows; Keep makes it real.
import * as THREE from '../vendor/three/build/three.module.js';
import { buildField, sampleField } from './sim-field.mjs';
import { createSoftBody, createTetLattice, addCollider, stepSoftBody } from './softbody-solver.mjs';
import { createClothGrid, stepCloth, CLOTH_PRESETS } from './cloth-solver.mjs';
import { addLiquidDrain, addLiquidEmitter, addLiquidObstacle, createLiquidSim, stepLiquid } from './liquid-solver.mjs';
import { extractLiquidSurface } from './liquid-surface.mjs';
import { number, readModel } from './physics-model.mjs';
import { createTear, TEAR_FABRICS } from './tear-sim.mjs';
import { bindTearTouch } from './tear-touch.mjs';
import { restPose, skinToBody, wearer } from './skin-follow.mjs';
import { showKeys } from './flipbook-core.mjs';
import { createTake, openTakeStore, readTake } from './sim-take.mjs';

export const SIM_KINDS = Object.freeze(['soft', 'cloth', 'liquid', 'tear']);
/** The last seconds stay in memory and become the animation unless another part of the take is chosen. sim-take.mjs keeps the last minute on disk. */
export const FILM = Object.freeze({ seconds: 8, fps: 12, rates: Object.freeze([12, 24, 30, 60]), bytes: 16 * 1024 * 1024, memory: 64 * 1024 * 1024 });
const shotBytes = (f) => f.surfaces.reduce((s, x) => s + x.positions.byteLength, 0);
export const TEAR_TOOLS = Object.freeze(['pull', 'cut', 'hole']);
export const LIQUIDS = Object.freeze({
  water: { color: 0x4aa8e8, opacity: 0.72, roughness: 0.05, viscosity: 0.04 },
  honey: { color: 0xe39a1c, opacity: 0.88, roughness: 0.12, viscosity: 0.6 },
  slime: { color: 0x58c93a, opacity: 0.85, roughness: 0.2, viscosity: 0.35 },
  chocolate: { color: 0x4a2412, opacity: 1, roughness: 0.25, viscosity: 0.45 },
  lava: { color: 0x3a0d04, opacity: 1, roughness: 0.7, viscosity: 0.5, emissive: 0xff4a08 }
});
export const FABRICS = Object.freeze({ silk: 0xb03060, cotton: 0xe8e2d4, denim: 0x35507a, leather: 0x6b4226, canvas: 0xb9a887 });
const AMOUNTS = Object.freeze({ small: 700, medium: 1500, large: 3000 }), DT = 1 / 60, SPACING = 0.04;
const pick = (value, table, name, fallback) => {
  const key = value ?? fallback, keys = Array.isArray(table) ? table : Object.keys(table);
  if (!keys.includes(key)) throw new RangeError(`${name} must be one of ${keys.join(', ')}.`);
  return key;
};

// Simulations run in a tidy space: model about 1 wide, floor at y 0. So any model size behaves the same.
function tidySpace(bounds, floor) {
  const size = bounds.getSize(new THREE.Vector3()), reach = Math.max(size.x, size.y, size.z), c = bounds.getCenter(new THREE.Vector3());
  if (!(reach > 1e-6)) throw Error('The model has no size.');
  const base = [c.x, floor, c.z];
  return { reach, base, into: (from) => Float32Array.from(from, (x, i) => (x - base[i % 3]) / reach), out: (from, to = new Float32Array(from.length)) => { for (let i = 0; i < from.length; i++) to[i] = from[i] * reach + base[i % 3]; return to; } };
}

function softSim(model, args) {
  const softness = number(args.softness, 0, 1, 'softness', 0.5), lift = number(args.lift, 0, 3, 'lift', 0.4);
  const target = pick(args.what, ['whole', 'selected'], 'what', 'whole');
  const moving = target === 'selected' ? model.parts.filter((p) => p.selected) : model.parts, still = model.parts.filter((p) => !moving.includes(p));
  if (!moving.length) throw Error('Select a part first.');
  const field = buildField(moving, { cells: 40 }), size = field.max.map((x, k) => Math.max(x - field.min[k], 1e-3)), cell = Math.max(...size) / 11;
  const counts = size.map((x) => Math.max(1, Math.ceil(x / cell - 0.01))), grid = createTetLattice(...counts, size, field.min), hit = new Float64Array(4);
  const cellOf = (x, k) => Math.max(0, Math.min(counts[k] - 1, Math.floor((x - field.min[k]) / size[k] * counts[k])));
  const id = (i, j, k) => i + counts[0] * (j + counts[1] * k), live = new Uint8Array(counts[0] * counts[1] * counts[2]);
  for (const { positions: p } of moving) for (let i = 0; i < p.length; i += 3) live[id(cellOf(p[i], 0), cellOf(p[i + 1], 1), cellOf(p[i + 2], 2))] = 1;
  const step = size.map((x, k) => x / counts[k]), near = Math.hypot(...step) / 2;
  for (let k = 0; k < counts[2]; k++) for (let j = 0; j < counts[1]; j++) for (let i = 0; i < counts[0]; i++) {
    // Any cell the surface crosses or that sits inside carries jelly, else big flat faces would have holes.
    if (sampleField(field, ...[i, j, k].map((n, a) => field.min[a] + (n + 0.5) * step[a]), hit)[0] < near * 0.6) live[id(i, j, k)] = 1;
  }
  const used = new Map(), positions = [], tets = [], node = (n) => { if (!used.has(n)) { used.set(n, used.size); positions.push(grid.positions[3 * n], grid.positions[3 * n + 1], grid.positions[3 * n + 2]); } return used.get(n); };
  live.forEach((on, c) => { if (on) for (let t = c * 24; t < c * 24 + 24; t++) tets.push(node(grid.tets[t])); });
  const body = createSoftBody({ positions, tets, params: { substeps: 6, iterations: 1, density: 1000, damping: 0.4, edgeCompliance: 10 ** (-6.5 + 4.5 * softness), volumeCompliance: 1e-9, friction: 0.6, particleRadius: 0.002 } });
  body.skin = Float64Array.from({ length: body.n }, (_, i) => Math.max(0, sampleField(field, positions[3 * i], positions[3 * i + 1], positions[3 * i + 2], hit)[0]));
  for (let i = 1; i < body.x.length; i += 3) body.x[i] += lift;
  body.initial?.x?.set?.(body.x);
  addCollider(body, { type: 'plane', normal: [0, 1, 0], offset: 0 });
  if (still.length) addCollider(body, { type: 'field', field: buildField(still) });
  const bound = moving.map((part) => {
    const n = part.positions.length / 3, at = new Uint32Array(n * 8), weight = new Float32Array(n * 8);
    for (let i = 0; i < n; i++) {
      const c = [0, 1, 2].map((k) => cellOf(part.positions[3 * i + k], k)), f = c.map((x, k) => (part.positions[3 * i + k] - field.min[k]) / step[k] - x);
      for (let q = 0; q < 8; q++) { const o = [q & 1, q >> 1 & 1, q >> 2]; at[8 * i + q] = node(grid.index(c[0] + o[0], c[1] + o[1], c[2] + o[2])); weight[8 * i + q] = o.reduce((w, bit, k) => w * (bit ? f[k] : 1 - f[k]), 1); }
    }
    return { part, at, weight, positions: new Float32Array(n * 3) };
  });
  return {
    step: () => {
      stepSoftBody(body, DT);
      // Calm the wobble but not the fall, or firm jelly bounces off by itself.
      const mean = [0, 0, 0], calm = Math.exp(-(6 - 3 * softness) * DT);
      for (let i = 0; i < body.v.length; i++) mean[i % 3] += body.v[i] * 3 / body.v.length;
      for (let i = 0; i < body.v.length; i++) body.v[i] = mean[i % 3] + (body.v[i] - mean[i % 3]) * calm;
      if (body.diverged) throw Error('The jelly got unstable. Try it firmer.'); },
    surfaces() {
      for (const { at, weight, positions: p } of bound) for (let i = 0; i < p.length / 3; i++) for (let k = 0; k < 3; k++) { let s = 0; for (let q = 8 * i; q < 8 * i + 8; q++) s += weight[q] * body.x[3 * at[q] + k]; p[3 * i + k] = s; }
      return bound.map(({ part, positions: p }) => ({ part, positions: p }));
    },
    info: () => ({ points: body.n, contacts: body.stats.contacts })
  };
}

function clothSim(model, args) {
  const fabric = pick(args.fabric, FABRICS, 'fabric', 'cotton'), size = number(args.size, 0.3, 3, 'size', 1.6), wind = number(args.wind, 0, 20, 'wind', 0);
  const field = buildField(model.parts), segments = 32, high = field.max[1] + 0.04;
  // A slight turn and ripple stop a perfectly even sheet from balancing on a flat top.
  const flat = createClothGrid({ width: size, height: size, segmentsX: segments, segmentsY: segments, orientation: 'xz', pinMode: 'none', material: fabric });
  let x = 0, z = 0;
  const p = flat.positions, n = p.length / 3;
  for (let i = 0; i < n; i++) { x += p[3 * i] / n; z += p[3 * i + 2] / n; }
  const cos = Math.cos(0.3), sin = Math.sin(0.3);
  for (let i = 0; i < n; i++) { const a = p[3 * i] - x, b = p[3 * i + 2] - z; p[3 * i] = a * cos - b * sin; p[3 * i + 1] = high + 0.002 * Math.sin(9 * a + 5 * b); p[3 * i + 2] = a * sin + b * cos; }
  flat.prevPositions.set(p);
  const thickness = 0.015, colliders = [{ type: 'field', field, floor: 0, friction: 0.5 }];
  flat.thickness = thickness;
  flat.wind = null;
  const blow = wind ? { direction: [1, 0.15, 0.3], speed: wind, gustStrength: wind * 0.3, gustFrequency: 0.6, turbulence: wind * 0.1 } : null;
  return {
    step: () => { stepCloth(flat, DT, colliders, { substeps: 4, iterations: 3, wind: blow, gravity: [0, -9.81, 0] }); },
    surfaces: () => [{ name: `${fabric} cloth`, positions: flat.positions, indices: flat.indices, uvs: flat.uvs, material: { color: FABRICS[fabric], roughness: fabric === 'silk' ? 0.35 : 0.9, side: THREE.DoubleSide } }],
    info: () => ({ points: n, fabric })
  };
}

function liquidSim(model, args) {
  const liquid = pick(args.liquid, LIQUIDS, 'liquid', 'water'), amount = AMOUNTS[pick(args.amount, AMOUNTS, 'amount', 'medium')], look = LIQUIDS[liquid];
  const aim = pick(args.aim, ['middle', 'selected'], 'aim', 'middle'), field = buildField(model.parts, { cells: 84 });
  let x = 0, z = 0, top = field.max[1];
  if (aim === 'selected') {
    const box = new THREE.Box3();
    for (const p of model.parts) if (p.selected) box.union(new THREE.Box3().setFromArray(p.positions));
    if (box.isEmpty()) throw Error('Select a part first.');
    x = (box.min.x + box.max.x) / 2; z = (box.min.z + box.max.z) / 2;
  }
  const high = top + 0.25, radius = 0.09, speed = 1.5, rate = 0.8 * Math.PI * radius * radius * speed / SPACING ** 3;
  const sim = createLiquidSim({ profile: 'balanced', substeps: 2, iterations: 3, particleSpacing: SPACING, viscosity: look.viscosity, cohesion: 0.1, maxParticles: amount, domain: { min: [-0.9, 0, -0.9], max: [0.9, high + 0.2, 0.9] } });
  addLiquidEmitter(sim, { position: [x, high, z], direction: [0, -1, 0], speed, radius, rate, endTime: amount / rate });
  // Drops that reach the edge run off instead of piling up on an unseen wall.
  for (const [k, side] of [[0, -1], [0, 1], [2, -1], [2, 1]]) { const position = [0, 0, 0], halfExtents = [5, 50, 5]; position[k] = side * 0.9; halfExtents[k] = 0.03; addLiquidDrain(sim, { shape: 'box', position, halfExtents }); }
  addLiquidObstacle(sim, { shape: 'field', field, position: [0, 0, 0] });
  return {
    step: () => { stepLiquid(sim, DT); },
    surfaces() {
      if (sim.n < 8) return [];
      const s = extractLiquidSurface(sim.pos, sim.n, { spacing: SPACING, cellSize: SPACING * 0.8, smoothIterations: 2 });
      if (!s.triangleCount) return [];
      return [{ name: liquid, positions: s.positions, indices: s.indices, normals: s.normals, material: { color: look.color, roughness: look.roughness, transparent: look.opacity < 1, opacity: look.opacity, ...(look.emissive ? { emissive: look.emissive, emissiveIntensity: 1.6 } : {}) } }];
    },
    info: () => ({ drops: sim.n, liquid, pouring: sim.time < amount / rate })
  };
}
function tearSim(model, args) {
  const color = args.color ?? null;
  if (color !== null && !/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('color must look like #2a211f.');
  const fabric = createTear(model.parts, { fabric: pick(args.fabric, TEAR_FABRICS, 'fabric', 'tights'), shape: pick(args.shape, ['wrap', 'curtain'], 'shape', 'wrap'), what: pick(args.what, ['whole', 'selected'], 'what', 'whole'), size: number(args.size, 0.3, 3, 'size', 1.2) }), { look } = fabric;
  const dress = (s) => [{ ...s, name: `${fabric.fabric} fabric`, material: { color: color ?? look.color, roughness: look.roughness, transparent: look.opacity < 1, opacity: look.opacity, side: THREE.DoubleSide } }];
  return { fabric, worn: args.shape !== 'curtain', step: () => fabric.step(DT), surfaces: () => dress(fabric.surface()), final: () => dress(fabric.final()), info: fabric.info };
}
const MAKE = { soft: softSim, cloth: clothSim, liquid: liquidSim, tear: tearSim };

/** Plays back a saved take: it has frames but no solver. */
const replay = (frame) => ({ step: () => { throw Error('A recovered take cannot run on. Keep it, or put it back and start again.'); }, surfaces: () => frame.surfaces, info: () => ({ recovered: true }) });
const samePoints = (a, b) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-4);

export function createModelSim(getViewport, { openStore = openTakeStore, onKept = () => {} } = {}) {
  let run = null, tool = 'pull', store = null, look = 0;
  const disk = () => (store ??= openStore().then((s) => (diskStore = s)).catch((error) => { store = null; throw error; }));
  let diskStore = null; // start() is not async, so the store is opened ahead of time
  const check = () => {
    if (!run) throw Error('No simulation is running.');
    if (getViewport()?.modelRoot !== run.root) { stop(); throw Error('The scene changed, so the simulation ended.'); }
  };
  function halt() { if (run?.frame) cancelAnimationFrame(run.frame); if (run) { run.frame = 0; run.playing = false; run.take?.flush(); } }
  function stop() {
    if (!run) return;
    halt();
    run.unbind?.();
    run.unpose?.();
    for (const [o, mask] of run.hidden) o.layers.mask = mask;
    for (const { mesh, own } of run.shown.values()) { mesh.removeFromParent(); mesh.geometry.dispose(); if (own) mesh.material.dispose(); }
    const { viewport } = run;
    run = null;
    if (viewport.modelSim === api) viewport.modelSim = null;
    viewport.requestRender?.();
  }
  function show() {
    const { viewport, space, shown } = run, surfaces = run.seen?.surfaces ?? run.sim.surfaces(), jumped = run.jumped;
    run.jumped = false;
    for (const [i, { mesh }] of shown) mesh.visible = i < surfaces.length;
    surfaces.forEach((s, i) => {
      let entry = shown.get(i);
      if (!entry) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), s.part ? s.part.mesh.material : new THREE.MeshStandardMaterial(s.material));
        mesh.name = 'Simulation preview'; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
        const g = mesh.geometry;
        if (s.part) {
          const from = s.part.mesh.geometry;
          for (const [name, a] of Object.entries(from.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'tangent') g.setAttribute(name, a.clone());
          for (const { start, count, materialIndex } of from.groups) g.addGroup(start, count, materialIndex);
          g.setIndex(new THREE.BufferAttribute(s.part.indices, 1));
        } else if (s.uvs) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(s.uvs), 2));
        viewport.scene.add(mesh);
        shown.set(i, entry = { mesh, own: !s.part });
      }
      const g = entry.mesh.geometry, at = g.getAttribute('position');
      if (at?.array.length === s.positions.length && !s.normals) { space.out(s.positions, at.array); at.needsUpdate = true; if (s.indices && (jumped || s.revision !== entry.revision)) g.setIndex(new THREE.BufferAttribute(s.indices.slice(), 1)); }
      else {
        g.dispose(); // liquid changes its triangle count every frame
        g.setAttribute('position', new THREE.BufferAttribute(space.out(s.positions), 3));
        if (s.normals) g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(s.normals), 3));
        if (!s.part) g.setIndex(new THREE.BufferAttribute(Uint32Array.from(s.indices), 1));
      }
      entry.revision = s.revision;
      if (!s.normals) g.computeVertexNormals();
    });
    viewport.requestRender?.();
  }
  const worldBounds = () => { const f = run.sim.final()[0].positions; if (!f.length) return null; const b = new THREE.Box3().setFromArray(run.space.out(f)); return { min: b.min.toArray(), max: b.max.toArray() }; };
  const status = () => ({ kind: run.kind, seconds: Math.round(run.time * 100) / 100, playing: run.playing, ...run.sim.info(), ...(run.sim.fabric && { bounds: worldBounds() }), take: takeInfo() });
  const takeInfo = () => { const from = run.recovered?.chunks[0].from ?? run.take?.from ?? run.film[0]?.time ?? 0, to = run.film.at(-1)?.time ?? 0; return { from, to, ...(run.seen && { at: run.seen.time }), onDisk: Boolean(run.recovered || run.take && !run.take.error), ...(run.take?.error && { note: run.take.error }) }; };
  const film = () => {
    // Counted in solver steps, so no rate can drift. 24 falls between two steps, and each picture carries its true time.
    const picture = Math.floor(run.steps * run.fps * DT + 1e-6);
    if (run.film.length && picture === run.picture) return;
    run.picture = picture;
    const shot = { time: run.time, surfaces: (run.sim.final?.() ?? run.sim.surfaces()).map((s) => ({ ...s, positions: s.positions.slice() })) };
    run.film.push(shot);
    run.take?.push(run.kind === 'soft' ? { time: shot.time, surfaces: shot.surfaces.map((s) => ({ part: run.parts.findIndex((p) => p.mesh === s.part.mesh), positions: s.positions })) } : shot);
    run.held = (run.held ?? 0) + shotBytes(shot);
    while (run.film.length > FILM.seconds * run.fps || run.held > FILM.memory && run.film.length > 2) run.held -= shotBytes(run.film.shift());
  };
  const live = () => { look++; if (run.seen && !run.recovered) { run.seen = null; run.jumped = true; } };
  const advance = () => { live(); run.sim.step(); run.time = ++run.steps * DT; film(); };
  /** Each remembered moment becomes a part that shows for its own time, the same way the flipbook plays. */
  function keepFilm(film = run.film) {
    const { viewport, space, kind, parts } = run, root = viewport.modelRoot;
    if (viewport.riggedMeshes?.size) throw Error('This model moves with its own bones. Use Keep, so the fabric follows it.');
    if (kind === 'soft' && changed()) throw Error('The model changed during the simulation. Put it back and start again.');
    if (kind === 'soft' && parts.some(({ mesh }) => viewport.animationTracks?.has(viewport.animationObjectId(mesh)) || mesh.children.some((c) => c.isMesh && !c.userData.componentOverlay))) throw Error('A part that moves or holds other parts cannot be animated this way. Use Keep.');
    let shots = film.filter((f) => f.surfaces.length);
    if (shots.length < 2) throw Error('Let it run for a moment first.');
    // Only one picture is drawn at a time, so memory and file size are the limit: 24 bytes a point for place and normal, and what does not change is shared.
    const fixed = new Set(), size = (f) => f.surfaces.reduce((s, x) => { const i = (x.part ?? x).indices, first = !fixed.has(i); fixed.add(i); return s + 2 * x.positions.length * 4 + (first ? 4 * i.length : 0); }, 0), total = shots.reduce((s, f) => s + size(f), 0), skip = Math.ceil(total / FILM.bytes);
    if (skip > 4) throw Error('This is too detailed to animate. Reduce the model, or keep a shorter part.');
    const end = shots.at(-1).time + 1 / run.fps, start = shots[0].time;
    shots = shots.filter((_, i) => i % skip === 0);
    root.updateWorldMatrix(true, false);
    const inverse = root.matrixWorld.clone().invert(), box = new THREE.Box3(), made = [], removed = [], looks = new Map(), rate = run.fps / skip;
    // Pictures with the same triangles or texture places use one copy of them.
    const copies = new Map(), once = (key, make) => { if (!copies.has(key)) copies.set(key, make()); return copies.get(key); }, sameIndex = new Map(), indexOf = (k, list) => { const old = sameIndex.get(k); if (old && (old.list === list || old.list.length === list.length && old.list.every((x, i) => x === list[i]))) return old.index; const index = new THREE.BufferAttribute(Uint32Array.from(list), 1); sameIndex.set(k, { list, index }); return index; };
    shots.forEach((shot, i) => shot.surfaces.forEach((s, k) => {
      const g = new THREE.BufferGeometry(), from = s.part?.mesh;
      if (from) { for (const [name, a] of Object.entries(from.geometry.attributes)) if (!['position', 'normal', 'tangent'].includes(name)) g.setAttribute(name, once(a, () => a.clone())); for (const { start: a, count, materialIndex } of from.geometry.groups) g.addGroup(a, count, materialIndex); if (i === 0) removed.push(from); }
      else if (s.uvs) g.setAttribute('uv', once(s.uvs, () => new THREE.BufferAttribute(new Float32Array(s.uvs), 2)));
      g.setAttribute('position', new THREE.BufferAttribute(space.out(s.positions), 3)); g.setIndex(indexOf(k, (s.part ?? s).indices));
      g.applyMatrix4(inverse); g.computeVertexNormals(); g.computeBoundingBox(); box.union(g.boundingBox);
      if (!looks.has(k)) looks.set(k, from ? from.material : new THREE.MeshStandardMaterial(s.material));
      const look = looks.get(k), mesh = new THREE.Mesh(g, Array.isArray(look) ? look.map((m) => m.clone()) : look.clone());
      mesh.name = `${from?.name || s.name || kind}_${i + 1}_${mesh.uuid.slice(0, 8)}`;
      made.push({ mesh, from: i ? shot.time - start : 0, to: i + 1 < shots.length ? shots[i + 1].time - start : end - start });
    }));
    const c = box.getCenter(new THREE.Vector3()), tracks = [], position = c.toArray(), seconds = end - start;
    for (const { mesh, from, to } of made) {
      mesh.geometry.translate(-c.x, -c.y, -c.z); mesh.position.copy(c); mesh.scale.setScalar(from ? 1e-5 : 1);
      tracks.push({ objectId: viewport.animationObjectId(mesh, true), keyframes: showKeys([[from, to]], seconds, 1, position), step: true });
    }
    discard();
    viewport.stopAnimation(); viewport.swapMeshes(removed, made.map((m) => m.mesh), tracks); viewport.seekAnimation(0); onKept();
    return { kept: true, animated: true, undoSteps: 1, frames: shots.length, fps: rate, seconds: Math.round(seconds * 100) / 100 };
  }
  /** Frames of the take between two times: from disk, then the newest ones that are still only in memory. */
  async function frames(from, to) {
    const mine = run, tail = run.film[0]?.time ?? 0, inside = (f) => f.time >= from - 1e-6 && f.time <= to + 1e-6;
    let bytes = 0;
    const load = from < tail - 1e-6 && (run.take || run.recovered);
    const old = !load ? [] : await (run.take ? run.take.read(from - 1e-6, Math.min(to, tail) + 1e-6, count) : readTake(await disk(), run.recovered, from - 1e-6, to + 1e-6, count));
    function count(f) { bytes += 2 * shotBytes(f); if (bytes > 5 * FILM.bytes) throw Error('This is too detailed to animate. Reduce the model, or keep a shorter part.'); }
    if (run !== mine) throw Error('The simulation ended.');
    const last = old.at(-1)?.time ?? -1;
    return [...old.map((f) => ({ time: f.time, surfaces: f.surfaces.map((s) => (typeof s.part === 'number' ? { ...s, part: mine.model[s.part] } : s)) })), ...run.film.filter((f) => inside(f) && f.time > last + 1e-6)];
  }
  /** Ends the run and its copy on disk. Only stop() leaves the copy, so a take can be recovered after an error or a closed app. */
  function discard() { const { take, recovered } = run; stop(); if (take) take.remove(); else if (recovered) disk().then((s) => s.clear()).catch(() => {}); }
  const changed = () => run.parts.some(({ mesh, at, version, matrix }) => mesh.geometry.getAttribute('position') !== at || at.version !== version || !mesh.matrixWorld.equals(matrix));
  const api = {
    get active() { return Boolean(run); },
    get playing() { return Boolean(run?.playing); },
    start(kind, args = {}) {
      pick(kind, SIM_KINDS, 'kind');
      const fps = args.fps ?? FILM.fps;
      if (!FILM.rates.includes(fps)) throw new RangeError(`fps must be one of ${FILM.rates.join(', ')}.`);
      stop();
      const viewport = getViewport();
      readModel(viewport, { posed: kind !== 'soft' }); // refuse before any bone moves
      const body = kind === 'tear' && args.shape !== 'curtain' ? wearer(viewport.modelRoot) : null, unpose = body ? restPose(body) : null;
      try {
        const model = readModel(viewport, { posed: kind !== 'soft' }), space = tidySpace(model.bounds, model.bounds.min.y);
        if (kind === 'soft') for (const p of model.parts) if (viewport.modifierStacks?.get(p.mesh.uuid)?.length) throw Error('Apply or remove the modifiers first.');
        for (const p of model.parts) p.positions = space.into(p.positions);
        run = { unpose, kind, viewport, root: viewport.modelRoot, space, sim: MAKE[kind](model, args), time: 0, steps: 0, fps, film: [], model: model.parts, take: null, seen: null, playing: false, frame: 0, shown: new Map(), hidden: [], parts: model.parts.map(({ mesh }) => ({ mesh, at: mesh.geometry.getAttribute('position'), version: mesh.geometry.getAttribute('position').version, matrix: mesh.matrixWorld.clone() })) };
      } catch (error) { unpose?.(); throw error; }
      viewport.modelSim = api;
      // A rigged model cannot keep a take, so there is nothing to save for it.
      if (diskStore && !viewport.riggedMeshes?.size) run.take = createTake(diskStore, { version: 1, kind, fps, reach: run.space.reach, base: run.space.base, parts: run.model.map((p) => p.positions) });
      film();
      show();
      const { sim, space } = run;
      if (sim.fabric) run.unbind = bindTearTouch({ viewport, fabric: sim.fabric, mesh: () => run?.shown.get(0)?.mesh, into: space.into, tool: () => tool, onChange: () => { if (run && !run.playing) show(); } });
      // Layers hide the original from the camera only, so saves and exports still hold the real model.
      if (kind === 'soft') for (const { part } of sim.surfaces()) { run.hidden.push([part.mesh, part.mesh.layers.mask]); part.mesh.layers.mask = 0; }
      return status();
    },
    step(seconds = 1) {
      check(); halt();
      const steps = Math.max(1, Math.round(number(seconds, 0, 5, 'seconds', 1) / DT));
      for (let i = 0; i < steps; i++) advance();
      show();
      return status();
    },
    play(onError = () => {}) {
      check();
      if (run.recovered) throw Error('A recovered take cannot run on. Drag Take to look through it.');
      if (run.playing) return status();
      run.playing = true;
      const mine = run;
      // The solver keeps to the clock, also on a fast screen. A phone that cannot keep up runs in slow motion, but records the same.
      let last, owed = 0;
      const tick = (now) => {
        if (run !== mine || !mine.playing) return;
        owed = last === undefined ? DT : Math.min(owed + Math.max(0, now - last) / 1000, 2 * DT); last = now;
        try { check(); if (owed > DT - 1e-4) { for (; owed > DT - 1e-4; owed -= DT) advance(); show(); } mine.frame = requestAnimationFrame(tick); } catch (error) { stop(); onError(error); }
      };
      mine.frame = requestAnimationFrame(tick);
      return status();
    },
    set tool(value) { tool = pick(value, TEAR_TOOLS, 'tool'); },
    get tool() { return tool; },
    /** Pull, cut or punch the fabric at a world point. */
    rip({ tool: how = 'pull', at, move, radius, seconds = 1, hold = false } = {}) {
      check(); halt();
      const { sim: { fabric }, space } = run, vector = (v, name) => { if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) throw new TypeError(`${name} must be three numbers.`); return v; };
      if (!fabric) throw Error('Start the tear simulation first.');
      pick(how, TEAR_TOOLS, 'tool'); live();
      const found = fabric.nearest([...space.into(vector(at, 'at'))]);
      if (!found) throw Error('No fabric is left.');
      const from = found.point, by = move === undefined ? null : vector(move, 'move').map((x) => x / space.reach), size = number(radius, 0.005, 0.3, 'radius', { pull: 0.03, cut: 0.012, hole: 0.06 }[how]);
      if (how !== 'hole' && !by) throw Error('move is needed to pull or cut.');
      const to = by && from.map((x, k) => x + by[k]);
      if (how === 'pull') { if (!fabric.grab('mcp', from, size)) throw Error('Nothing to hold there. Use a bigger radius.'); fabric.drag('mcp', to); }
      else if (how === 'hole') fabric.cut(from, size);
      else { const steps = Math.min(400, Math.ceil(Math.hypot(...by) / size)); for (let i = 0; i <= steps; i++) { const p = fabric.nearest(from.map((x, k) => x + by[k] * i / Math.max(1, steps))); if (p && p.distance < 0.1) fabric.cut(p.point, size); } }
      const frames = Math.round(number(seconds, 0, 5, 'seconds', 1) / DT);
      for (let i = 0; i < frames; i++) advance();
      if (!hold) fabric.release('mcp');
      show();
      return status();
    },
    pause() { check(); halt(); return status(); },
    stop,
    /** Show an earlier moment of the take. Running on goes back to the newest one. */
    async scrub(time) {
      check(); halt();
      const { from, to } = takeInfo(), at = number(time, from, to, 'time', to), mine = run, token = ++look;
      const near = (await frames(at - 0.5 / run.fps - DT, at + 0.5 / run.fps + DT)).sort((a, b) => Math.abs(a.time - at) - Math.abs(b.time - at))[0];
      if (run !== mine) throw Error('The simulation ended.');
      if (token === look && near) { run.seen = near; run.jumped = true; show(); }
      return status();
    },
    /** Bring back the take of a simulation that was cut off, on the same model it was made with. */
    async recover() {
      if (run) throw Error('Finish the running simulation first.');
      const saved = await disk().then((s) => s.read()), viewport = getViewport();
      if (!saved || saved.version !== 1 || !SIM_KINDS.includes(saved.kind)) throw Error('There is no take to recover.');
      const model = readModel(viewport), space = tidySpace(model.bounds, model.bounds.min.y);
      for (const p of model.parts) p.positions = space.into(p.positions);
      if (Math.abs(space.reach - saved.reach) > 1e-4 * saved.reach || !space.base.every((x, i) => Math.abs(x - saved.base[i]) < 1e-3 * saved.reach) || saved.parts.length !== model.parts.length || !saved.parts.every((p, i) => samePoints(p, model.parts[i].positions))) throw Error('This take was made with another model. Open that project first.');
      const last = saved.chunks.at(-1), end = (await readTake(await disk(), saved, last.to, last.to))[0];
      if (run) throw Error('Finish the running simulation first.');
      const bind = (f) => ({ time: f.time, surfaces: f.surfaces.map((s) => (typeof s.part === 'number' ? { ...s, part: model.parts[s.part] } : s)) }), frame = bind(end);
      run = { recovered: saved, kind: saved.kind, viewport, root: viewport.modelRoot, space, sim: replay(frame), time: end.time, fps: FILM.rates.includes(saved.fps) ? saved.fps : FILM.fps, film: [frame], model: model.parts, take: null, seen: null, playing: false, frame: 0, shown: new Map(), hidden: [], parts: model.parts.map(({ mesh }) => ({ mesh, at: mesh.geometry.getAttribute('position'), version: mesh.geometry.getAttribute('position').version, matrix: mesh.matrixWorld.clone() })) };
      viewport.modelSim = api;
      show();
      if (saved.kind === 'soft') for (const { part } of frame.surfaces) { run.hidden.push([part.mesh, part.mesh.layers.mask]); part.mesh.layers.mask = 0; }
      return status();
    },
    /** keep makes the moment on screen real: soft bends the real parts, cloth and liquid become new parts that follow a rigged body. animate keeps the last seconds, or the take between from and to, as an animation; reading older frames makes that a promise. Returns how many undo steps that made. */
    end(keep, { animate = false, from, to } = {}) {
      check(); halt();
      if (!keep) { discard(); return { kept: false, undoSteps: 0 }; }
      if (animate && (from !== undefined || to !== undefined || run.recovered)) {
        // A start that has since dropped off the take means its oldest moment.
        const take = takeInfo(), inTake = (t) => Math.min(take.to, Math.max(take.from, t)), a = inTake(number(from, 0, 1e6, 'from', take.from)), b = inTake(number(to, 0, 1e6, 'to', take.to));
        if (!(b > a)) throw Error('The end must be after the start.');
        return frames(a, b).then((list) => { check(); return keepFilm(list); });
      }
      if (animate) return keepFilm();
      const { viewport, space, sim, kind } = run, surfaces = run.seen?.surfaces ?? sim.final?.() ?? sim.surfaces(), inverse = new THREE.Matrix4(), v = new THREE.Vector3();
      let follows = false;
      if (!surfaces[0]?.indices?.length && !surfaces[0]?.part) throw Error('There is nothing to keep yet.');
      if (kind === 'soft' && changed()) throw Error('The model changed during the simulation. Put it back and start again.');
      const world = surfaces.map((s) => space.out(s.positions));
      if (kind === 'soft') {
        surfaces.forEach(({ part: { mesh } }, i) => {
          inverse.copy(mesh.matrixWorld).invert();
          const p = world[i];
          for (let k = 0; k < p.length; k += 3) v.fromArray(p, k).applyMatrix4(inverse).toArray(p, k);
          viewport.commitGeometry(mesh, p);
        });
      } else surfaces.forEach((s, i) => {
        const material = new THREE.MeshStandardMaterial(s.material), name = s.name[0].toUpperCase() + s.name.slice(1), body = kind === 'cloth' || sim.worn ? wearer(viewport.modelRoot) : null;
        if (body) { const mesh = skinToBody(body, world[i], s.indices, material, s.uvs); mesh.name = name; viewport.insertLibraryMesh(mesh); follows = true; return; }
        const g = new THREE.BufferGeometry(), box = new THREE.Box3().setFromArray(world[i]), c = box.getCenter(new THREE.Vector3());
        g.setAttribute('position', new THREE.BufferAttribute(world[i], 3));
        g.setIndex(new THREE.BufferAttribute(Uint32Array.from(s.indices), 1));
        if (s.uvs) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(s.uvs), 2));
        g.translate(-c.x, -c.y, -c.z);
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, material);
        mesh.name = name;
        placeInRoot(viewport.modelRoot, mesh, c);
        viewport.insertLibraryMesh(mesh);
      });
      discard(); onKept();
      return { kept: true, undoSteps: surfaces.length, ...(follows && { follows }) };
    }
  };
  disk().catch(() => {}); // without storage the last seconds in memory still work
  return api;
}

export function placeInRoot(root, mesh, at) {
  root.updateWorldMatrix(true, false);
  root.matrixWorld.clone().invert().multiply(new THREE.Matrix4().makeTranslation(at.x, at.y, at.z)).decompose(mesh.position, mesh.quaternion, mesh.scale);
}
