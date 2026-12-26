// Breaks the visible model into solid pieces. Works on any closed part, not only convex ones.
import * as THREE from '../vendor/three/build/three.module.js';
import { createSeededRng } from './physics-contract.mjs';
import { number, readModel } from './physics-model.mjs';
import { joinPoints } from './sim-field.mjs';
import { placeInRoot } from './model-sim.mjs';

export const BREAK_LIMITS = Object.freeze({ pieces: 60, triangles: 30000 });
let loading;
const solids = () => loading ??= import('../vendor/modifiers/manifold.js').then(async ({ default: init }) => { const api = await init(); api.setup(); return api; }).catch((error) => { loading = null; throw error; });

/** Cut one closed mesh into cells around random points. Returns pieces with their own local origin. */
export function breakPart(api, part, count, rng) {
  const { positions, indices, normals, uvs, colors, colorSize = 3, groups } = part;
  const n = positions.length / 3, uvAt = 6, colorAt = 6 + (uvs ? 2 : 0), stride = colorAt + (colors ? colorSize : 0), props = new Float32Array(n * stride);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { props[i * stride + k] = positions[3 * i + k]; props[i * stride + 3 + k] = normals[3 * i + k]; }
    if (uvs) for (let k = 0; k < 2; k++) props[i * stride + uvAt + k] = uvs[2 * i + k];
    if (colors) for (let k = 0; k < colorSize; k++) props[i * stride + colorAt + k] = colors[colorSize * i + k];
  }
  const runs = groups?.length ? [...groups].sort((a, b) => a.start - b.start) : [{ start: 0, count: indices.length, materialIndex: 0 }];
  let end = 0;
  for (const r of runs) { if (r.start !== end) throw Error(`${part.name} has material groups that cannot be cut.`); end += r.count; }
  if (end !== indices.length) throw Error(`${part.name} has material groups that cannot be cut.`);
  const first = api.Manifold.reserveIDs(runs.length), owned = [], own = (x) => { owned.push(x); return x; };
  try {
    const at = joinPoints(positions), double = [...at.keys()].filter((i) => at[i] !== i);
    const input = new api.Mesh({ numProp: stride, vertProperties: props, triVerts: Uint32Array.from(indices), mergeFromVert: Uint32Array.from(double), mergeToVert: Uint32Array.from(double, (i) => at[i]), runIndex: Uint32Array.from([...runs.map((r) => r.start), end]), runOriginalID: Uint32Array.from(runs, (_, i) => first + i) });
    let whole;
    try { whole = own(new api.Manifold(input)); } catch { whole = null; }
    if (!whole || whole.status() !== 'NoError' || whole.isEmpty()) throw Error(`${part.name} is not a closed solid. Run Voxel remesh on it first.`);
    const { min, max } = whole.boundingBox(), size = max.map((x, k) => x - min[k]), seeds = [], hits = (p) => {
      // Inside test by crossings, so thin and bent parts still get points where there is material.
      let inside = 0;
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]].map((i) => 3 * i), ay = positions[a + 1] - p[1], az = positions[a + 2] - p[2], by = positions[b + 1] - p[1], bz = positions[b + 2] - p[2], cy = positions[c + 1] - p[1], cz = positions[c + 2] - p[2];
        const u = by * cz - bz * cy, v = cy * az - cz * ay, w = ay * bz - az * by;
        if ((u < 0 || v < 0 || w < 0) && (u > 0 || v > 0 || w > 0)) continue;
        const d = u + v + w;
        if (d && (u * positions[a] + v * positions[b] + w * positions[c]) / d > p[0]) inside += d > 0 ? 1 : -1;
      }
      return inside !== 0;
    };
    const tries = Math.min(count * 40, Math.max(count, Math.floor(2e7 / indices.length)));
    for (let i = 0; i < tries && seeds.length < count; i++) { const p = min.map((x, k) => x + rng() * size[k]); if (hits(p)) seeds.push(p); }
    while (seeds.length < count) seeds.push(min.map((x, k) => x + rng() * size[k]));
    const pieces = [];
    for (const seed of seeds) {
      const others = seeds.filter((s) => s !== seed).map((s) => { const d = s.map((x, k) => x - seed[k]), l = Math.hypot(...d); return { l, normal: d.map((x) => -x / l), mid: s.map((x, k) => (x + seed[k]) / 2) }; }).filter(({ l }) => l > 1e-9).sort((a, b) => a.l - b.l);
      let cell = whole;
      for (const { normal, mid } of others) {
        const { min: lo, max: hi } = cell.boundingBox(), offset = normal.reduce((s, x, k) => s + x * mid[k], 0);
        if (normal.reduce((s, x, k) => s + x * (x > 0 ? lo[k] : hi[k]), 0) >= offset) continue; // plane misses this cell
        const next = own(cell.trimByPlane(normal, offset));
        if (next.isEmpty()) { cell = null; break; }
        cell = next;
      }
      if (!cell) continue;
      for (const solid of cell.decompose()) { // a bent part can leave loose bits in one cell
        own(solid);
        if (solid.volume() > 1e-9 * size[0] * size[1] * size[2]) pieces.push(read(solid.getMesh()));
      }
    }
    return pieces;
  } finally { for (const x of owned) x.delete(); }

  function read(mesh) {
    const from = mesh.vertProperties, tris = mesh.triVerts, lists = new Map(), centre = [0, 0, 0], pos = [], nor = [], uv = [], col = [], outer = [];
    for (let r = 0; r < mesh.runOriginalID.length; r++) {
      const id = mesh.runOriginalID[r] - first, cut = id < 0 || id >= runs.length;
      for (let t = mesh.runIndex[r]; t < mesh.runIndex[r + 1]; t += 3) {
        const slot = cut ? 0 : runs[id].materialIndex ?? 0;
        if (!lists.has(slot)) lists.set(slot, []);
        lists.get(slot).push({ t, cut });
        if (!cut) outer.push(tris[t]);
      }
    }
    // New inside faces have no colour or texture of their own, so they borrow an average from the outside.
    const mean = Array.from({ length: stride }, (_, k) => outer.length ? outer.reduce((s, v) => s + from[v * stride + k], 0) / outer.length : k >= colorAt ? 1 : 0);
    const seen = new Map(), index = [], out = [], at = (v, k) => from[v * stride + k];
    const add = (v, normal, k = v) => {
      if (!normal && seen.has(k)) return seen.get(k);
      const id = pos.length / 3, src = normal ? (q) => mean[q] : (q) => at(v, q);
      let m = normal ?? [at(v, 3), at(v, 4), at(v, 5)];
      const l = Math.hypot(...m) || 1; m = m.map((x) => x / l);
      pos.push(at(v, 0), at(v, 1), at(v, 2)); nor.push(...m);
      if (uvs) uv.push(src(uvAt), src(uvAt + 1));
      if (colors) for (let q = 0; q < colorSize; q++) col.push(Math.max(0, Math.min(1, src(colorAt + q))));
      if (!normal) seen.set(k, id);
      return id;
    };
    for (const [materialIndex, list] of [...lists].sort((a, b) => a[0] - b[0])) {
      const start = index.length, flat = new Map();
      for (const { t, cut } of list) {
        const v = [tris[t], tris[t + 1], tris[t + 2]];
        if (!cut) { index.push(...v.map((x) => add(x))); continue; }
        const e = [1, 2].map((q) => [0, 1, 2].map((k) => at(v[q], k) - at(v[0], k))), m = [e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0]], l = Math.hypot(...m);
        if (!(l > 0)) continue;
        const unit = m.map((x) => x / l);
        index.push(...v.map((x) => { const key = `${x}:${unit.map((c) => Math.round(c * 200)).join()}`; if (!flat.has(key)) flat.set(key, add(x, unit)); return flat.get(key); }));
      }
      out.push({ start, count: index.length - start, materialIndex });
    }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) { const k = i % 3; lo[k] = Math.min(lo[k], pos[i]); hi[k] = Math.max(hi[k], pos[i]); }
    for (let k = 0; k < 3; k++) centre[k] = (lo[k] + hi[k]) / 2;
    return { centre, positions: Float32Array.from(pos, (x, i) => x - centre[i % 3]), normals: Float32Array.from(nor), uvs: uvs ? Float32Array.from(uv) : null, colors: colors ? Float32Array.from(col) : null, indices: Uint32Array.from(index), groups: out };
  }
}

/** Replace the model (or the selected part) with broken pieces, as one undo step. */
export async function breakModel(viewport, args = {}) {
  const what = args.what ?? 'whole', pieces = number(args.pieces, 2, 40, 'pieces', 12), seed = number(args.seed, 0, 4294967295, 'seed', 1);
  if (!['whole', 'selected'].includes(what)) throw new RangeError('what must be one of whole, selected.');
  if (!Number.isInteger(pieces) || !Number.isInteger(seed)) throw new RangeError('pieces and seed must be whole numbers.');
  const api = await solids();
  const model = readModel(viewport), parts = what === 'selected' ? model.parts.filter((p) => p.selected) : model.parts, root = viewport.modelRoot;
  if (!parts.length) throw Error('Select a part first.');
  if (viewport.animationTracks?.size) throw Error('Remove the keyframes first, or bake them into the model.');
  if (parts.reduce((s, p) => s + p.indices.length / 3, 0) > BREAK_LIMITS.triangles) throw Error(`Breaking takes up to ${BREAK_LIMITS.triangles} triangles. Reduce the model first.`);
  if (parts.length > BREAK_LIMITS.pieces) throw Error(`This model has ${parts.length} parts. Select one part to break.`);
  const bulk = parts.map((p) => { const s = new THREE.Box3().setFromArray(p.positions).getSize(new THREE.Vector3()); return Math.max(s.x * s.y * s.z, 1e-12); }), all = bulk.reduce((a, b) => a + b, 0), rng = createSeededRng(seed);
  const broken = parts.map((p, i) => {
    const g = p.mesh.geometry, turn = new THREE.Matrix3().getNormalMatrix(p.mesh.matrixWorld), v = new THREE.Vector3();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const read = (a, size) => a && Float32Array.from({ length: a.count * size }, (_, k) => a.getComponent(k / size | 0, k % size));
    const normals = read(g.getAttribute('normal'), 3), color = g.getAttribute('color');
    for (let k = 0; k < normals.length; k += 3) v.fromArray(normals, k).applyMatrix3(turn).normalize().toArray(normals, k);
    // Small bits stay whole next to a big part, so nothing turns to dust.
    return breakPart(api, { name: p.mesh.name || 'This part', positions: p.positions, indices: p.indices, normals, uvs: read(g.getAttribute('uv'), 2), colors: read(color, color?.itemSize), colorSize: color?.itemSize, groups: Array.isArray(p.mesh.material) ? g.groups : null }, Math.max(1, Math.round(pieces * bulk[i] / all)), rng);
  });
  const total = broken.reduce((s, b) => s + b.length, 0);
  if (total < 2) throw Error('Nothing broke. Ask for more pieces.');
  if (total > BREAK_LIMITS.pieces) throw Error(`That makes ${total} pieces; the limit is ${BREAK_LIMITS.pieces}. Ask for fewer.`);
  if (viewport.modelRoot !== root) throw Error('The scene changed. Try again.');
  const added = broken.flatMap((list, i) => list.map((piece, k) => {
    const g = new THREE.BufferGeometry(), { mesh: from } = parts[i], many = Array.isArray(from.material);
    g.setAttribute('position', new THREE.BufferAttribute(piece.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(piece.normals, 3));
    if (piece.uvs) g.setAttribute('uv', new THREE.BufferAttribute(piece.uvs, 2));
    if (piece.colors) g.setAttribute('color', new THREE.BufferAttribute(piece.colors, from.geometry.getAttribute('color').itemSize));
    g.setIndex(new THREE.BufferAttribute(piece.indices, 1));
    if (many) for (const { start, count, materialIndex } of piece.groups) g.addGroup(start, count, materialIndex);
    const mesh = new THREE.Mesh(g, many ? from.material.map((m) => m.clone()) : from.material.clone());
    mesh.name = `${from.name || 'Part'} piece ${k + 1}`;
    placeInRoot(root, mesh, new THREE.Vector3(...piece.centre));
    return mesh;
  }));
  viewport.swapMeshes(parts.map((p) => p.mesh), added);
  return { pieces: total, parts: parts.length };
}
