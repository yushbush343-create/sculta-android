import * as T from '../vendor/three/build/three.module.js';
import { lockedVertices, regions } from './regions.mjs';
import { surface, faces, edges } from './quality.mjs';

const LIMIT = 30000;
const pair = (a, b) => (a < b ? a + ':' + b : b + ':' + a);
// Seams such as a sphere's last column differ from its first by rounding, so match at a millionth of the size.
// shortcut: grid rounding can split a pair that straddles a cell, use neighbour search if real seams get missed.
export function positionIds(p) {
  const size = new T.Box3().setFromBufferAttribute(p).getSize(new T.Vector3()),
    step = Math.max(size.x, size.y, size.z) * 1e-6 || 1,
    seen = new Map();
  return Array.from({ length: p.count }, (_, i) => {
    const k = [p.getX(i), p.getY(i), p.getZ(i)].map((x) => Math.round(x / step) + 0).join();
    if (!seen.has(k)) seen.set(k, i);
    return seen.get(k);
  });
}
function linksOf(fs, at) {
  const links = new Map();
  fs.forEach((f, i) => {
    for (const [a, b] of edges(f)) {
      const k = pair(at[a], at[b]);
      if (!links.has(k)) links.set(k, []);
      links.get(k).push({ i, a, b });
    }
  });
  return links;
}
// Only edges with exactly two faces join a shell, so shells that merely touch stay apart.
function shellsOf(fs, links, at) {
  const next = fs.map(() => []),
    shell = new Int32Array(fs.length).fill(-1),
    flip = new Uint8Array(fs.length),
    list = [];
  for (const l of links.values())
    if (l.length === 2 && l[0].i !== l[1].i) {
      const same = at[l[0].a] === at[l[1].a];
      next[l[0].i].push([l[1].i, same]);
      next[l[1].i].push([l[0].i, same]);
    }
  for (let s = 0; s < fs.length; s++) {
    if (shell[s] >= 0) continue;
    const group = { faces: [s], closed: true, twisted: false };
    shell[s] = list.length;
    for (const i of group.faces)
      for (const [j, same] of next[i])
        if (shell[j] < 0) {
          shell[j] = list.length;
          flip[j] = flip[i] ^ same;
          group.faces.push(j);
        } else if (flip[j] !== (flip[i] ^ same)) group.twisted = true;
    list.push(group);
  }
  for (const l of links.values()) if (l.length !== 2) for (const { i } of l) list[shell[i]].closed = false;
  return { list, flip };
}
function census(fs, at) {
  const links = linksOf(fs, at);
  let open = 0,
    nonmanifold = 0,
    winding = 0;
  for (const l of links.values()) {
    if (l.length === 1) open++;
    if (l.length > 2) nonmanifold++;
    if (l.length === 2 && at[l[0].a] === at[l[1].a]) winding++;
  }
  return { triangles: fs.length, openEdges: open, nonmanifoldEdges: nonmanifold, windingEdges: winding };
}

// Rewrites the index and wrong normals only. Positions, UVs, weights and morphs keep every value.
export function repairGeometry(g) {
  const p = g.attributes.position;
  if (!p || p.count > LIMIT || (g.index || p).count > LIMIT * 3) throw Error('Repair supports 30k vertices and triangles');
  if (g.drawRange.start || g.drawRange.count !== Infinity) throw Error('Clear the partial draw range first');
  const at = positionIds(p),
    pts = Array.from({ length: p.count }, (_, i) => new T.Vector3().fromBufferAttribute(p, i)),
    locked = lockedVertices(g),
    held = (f) => locked && f.some((i) => locked[i]);
  const groups = g.groups.length ? g.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
  if (g.groups.some((x) => x.start % 3 || (x.count !== Infinity && x.count % 3))) throw Error('Material groups must hold whole triangles');
  const all = faces(g),
    mat = all.map((_, i) => groups.findIndex((x) => i * 3 >= x.start && i * 3 < x.start + x.count));
  if (mat.includes(-1)) throw Error('Every triangle needs a material group');
  const before = census(all, at),
    done = { collapsedRemoved: 0, duplicatesRemoved: 0, verticesWelded: 0, facesFlipped: 0, normalsFixed: 0 },
    kept = { locked: 0, thinTriangles: 0, backToBack: 0, cavities: 0, twistedShells: 0, layeredMaterials: 0 };
  const attrs = [...Object.values(g.attributes), ...Object.values(g.morphAttributes).flat()];
  const equal = (a, b) =>
    attrs.every((x) => Array.from({ length: x.itemSize }, (_, c) => x.getComponent(a, c) === x.getComponent(b, c)).every(Boolean));
  const seen = new Map();
  let ids = [];
  all.forEach((f, i) => {
    const q = f.map((j) => at[j]),
      collapsed = new Set(q).size < 3;
    if (collapsed) {
      if (held(f)) kept.locked++;
      else {
        done.collapsedRemoved++;
        return;
      }
    } else if (new T.Triangle(...f.map((j) => pts[j])).getArea() <= 1e-12) kept.thinTriangles++;
    const low = q.indexOf(Math.min(...q)),
      turn = [q[low], q[(low + 1) % 3], q[(low + 2) % 3]],
      back = [turn[0], turn[2], turn[1]].join();
    const key = turn.join();
    if (!collapsed && seen.has(key)) {
      const previous = seen.get(key);
      if (previous.material !== mat[i]) kept.layeredMaterials++;
      else if (held(f)) kept.locked++;
      else {
        if (f.some((v, j) => !equal(v, previous.face[(j - low + previous.low + 3) % 3])))
          throw Error('Coincident faces have different vertex data. Nothing changed');
        done.duplicatesRemoved++;
        return;
      }
    } else if (!collapsed && seen.has(back)) kept.backToBack++;
    if (!seen.has(key)) seen.set(key, { material: mat[i], face: f, low });
    ids.push(i);
  });
  // Saved face regions are numbered by triangle, so removing one would shift every later region.
  if (regions.has(g) && ids.length < all.length) throw Error('Clear the face regions first, then repair');
  const fs = ids.map((i) => all[i].slice());

  // Weld across a shared edge only, and only when every stored value matches (UV seams differ).
  const parent = Array.from({ length: p.count }, (_, i) => i),
    root = (i) => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
  let links = linksOf(fs, at);
  for (const l of links.values()) {
    if (l.length !== 2) continue;
    for (const x of [l[0].a, l[0].b]) {
      const y = at[x] === at[l[1].a] ? l[1].a : l[1].b,
        [a, b] = [root(x), root(y)];
      if (a === b || locked?.[x] || locked?.[y] || !equal(x, y)) continue;
      parent[Math.max(a, b)] = Math.min(a, b);
      done.verticesWelded++;
    }
  }
  for (const f of fs) for (let j = 0; j < 3; j++) f[j] = root(f[j]);

  links = linksOf(fs, at);
  const { list, flip } = shellsOf(fs, links, at),
    n = g.attributes.normal,
    normalOf = (f) => pts[f[1]].clone().sub(pts[f[0]]).cross(pts[f[2]].clone().sub(pts[f[0]]));
  const boxes = list.map((s) => new T.Box3().setFromPoints(s.faces.flatMap((i) => fs[i].map((j) => pts[j]))));
  // Parity from two directions; a disagreement counts as enclosed so the shell is left alone.
  const enclosed = (s) => {
    const from = pts[fs[list[s].faces[0]][0]],
      others = list.flatMap((o, i) => (i !== s && o.closed && boxes[i].containsBox(boxes[s]) ? [o] : []));
    return [new T.Vector3(0.31, 0.77, 0.56), new T.Vector3(-0.63, 0.21, 0.75)].some((d) => {
      const ray = new T.Ray(from, d.normalize()),
        hit = new T.Vector3();
      let odd = 0;
      for (const o of others)
        for (const i of o.faces) if (ray.intersectTriangle(...fs[i].map((j) => pts[j]), false, hit)) odd ^= 1;
      return odd;
    });
  };
  list.forEach((s, k) => {
    if (s.twisted) return void kept.twistedShells++;
    const mixed = s.faces.some((i) => flip[i] !== flip[s.faces[0]]);
    let score = 0;
    for (const i of s.faces) {
      const v = normalOf(fs[i]).multiplyScalar(flip[i] ? -1 : 1);
      if (s.closed) score += pts[fs[i][0]].dot(v);
      else if (n) for (const j of fs[i]) score += Math.sign(v.dot(new T.Vector3().fromBufferAttribute(n, j))) * v.length();
      else score += (flip[i] ? -1 : 1) * v.length();
    }
    if (s.closed && enclosed(k)) {
      // An inner wall may face inward on purpose. Repair mixed winding toward its majority only.
      score = s.faces.reduce((x, i) => x + (flip[i] ? -1 : 1) * normalOf(fs[i]).length(), 0);
      kept.cavities++;
    }
    if (!mixed && !s.closed) return;
    const turn = score < 0 ? 0 : 1,
      wrong = s.faces.filter((i) => flip[i] === turn);
    if (!wrong.length) return;
    if (wrong.some((i) => held(fs[i]))) return void (kept.locked += wrong.length);
    if (g.morphAttributes.normal) throw Error('Morph normals must be rebuilt before winding repair');
    for (const i of wrong) {
      [fs[i][1], fs[i][2]] = [fs[i][2], fs[i][1]];
      done.facesFlipped++;
    }
  });

  const normal = n?.clone() ?? null,
    tangent = g.attributes.tangent?.clone() ?? null;
  if (normal) {
    const sums = new Map();
    for (const f of fs) {
      const v = normalOf(f);
      for (const j of f) sums.set(j, (sums.get(j) || new T.Vector3()).add(v));
    }
    for (const [j, sum] of sums) {
      if (locked?.[j] || !sum.lengthSq()) continue;
      const old = new T.Vector3().fromBufferAttribute(normal, j),
        bad = !(Math.abs(old.length() - 1) < 0.01);
      if (!bad && old.dot(sum) >= 0) continue;
      const now = bad ? sum.normalize() : old.negate();
      normal.setXYZ(j, now.x, now.y, now.z);
      if (tangent && !bad) tangent.setW(j, -tangent.getW(j));
      done.normalsFixed++;
    }
  }
  const after = census(fs, at);
  if (after.openEdges > before.openEdges || after.nonmanifoldEdges > before.nonmanifoldEdges)
    throw Error('Repair would open or tangle the surface. Nothing changed');
  const index = new T.BufferAttribute(new (p.count > 65535 ? Uint32Array : Uint16Array)(fs.flat()), 1);
  const outGroups = [];
  if (g.groups.length)
    ids.forEach((i, k) => {
      const last = outGroups.at(-1);
      if (last?.from === mat[i]) last.count += 3;
      else outGroups.push({ from: mat[i], start: k * 3, count: 3, materialIndex: groups[mat[i]].materialIndex });
    });
  return {
    changed: Object.values(done).some(Boolean),
    index,
    normal,
    tangent,
    groups: outGroups.map(({ from, ...x }) => x),
    report: { before, after, shells: list.length, done, kept },
  };
}
export function repairedCopy(g, r) {
  const copy = g.clone();
  copy.setIndex(r.index);
  if (r.normal) copy.setAttribute('normal', r.normal);
  if (r.tangent) copy.setAttribute('tangent', r.tangent);
  copy.groups = r.groups;
  return copy;
}
// What automatic repair leaves for the artist.
export function remaining(mesh) {
  const s = surface(mesh);
  return Object.fromEntries(
    ['crossings', 'coplanar', 'nonmanifold', 'winding', 'inverted', 'degenerate'].map((k) => [k, s[k].length]).concat([['searchIncomplete', s.partial]]),
  );
}
