import * as T from '../vendor/three/build/three.module.js';
import { faces, edges, stress } from './quality.mjs';
import { positionIds } from './quality-repair.mjs';

const pair = (a, b) => (a < b ? a + ':' + b : b + ':' + a);
function limits(g) {
  const p = g?.attributes.position;
  if (!p || p.count > 30000 || (g.index || p).count > 90000) throw Error('Topology analysis supports 30k vertices and triangles');
  return p;
}
// Triangulated files lose their quads. Pair the squarest neighbours back together.
function quadsOf(fs, pts) {
  const links = new Map();
  fs.forEach((f, i) => {
    for (const [a, b] of edges(f)) {
      const k = pair(a, b);
      if (!links.has(k)) links.set(k, []);
      links.get(k).push(i);
    }
  });
  const options = [];
  for (const [k, l] of links) {
    if (l.length !== 2) continue;
    const [a, b] = k.split(':').map(Number),
      c = fs[l[0]].find((v) => v !== a && v !== b),
      d = fs[l[1]].find((v) => v !== a && v !== b);
    if (c === d) continue;
    const q = [a, c, b, d];
    let worst = 0;
    q.forEach((v, i) => {
      const x = pts[q[(i + 1) % 4]].clone().sub(pts[v]),
        y = pts[q[(i + 3) % 4]].clone().sub(pts[v]);
      worst = Math.max(worst, Math.abs(x.angleTo(y) - Math.PI / 2));
    });
    // shortcut: a quad may lean 50 degrees from square, raise if heavily sheared quads are missed.
    if (worst < 0.87) options.push([worst, l, q]);
  }
  options.sort((x, y) => x[0] - y[0]);
  const used = new Set(),
    quads = [];
  for (const [, l, q] of options)
    if (!l.some((i) => used.has(i))) {
      l.forEach((i) => used.add(i));
      quads.push(q);
    }
  return { quads, links, triangles: fs.flatMap((f, i) => (used.has(i) ? [] : [f])) };
}
function loopsOf(cells) {
  const sides = new Map(),
    near = new Map();
  cells.forEach((c, i) =>
    c.forEach((a, j) => {
      const b = c[(j + 1) % c.length],
        k = pair(a, b);
      if (!sides.has(k)) sides.set(k, []);
      sides.get(k).push(i);
      for (const [x, y] of [
        [a, b],
        [b, a],
      ])
        (near.get(x) || near.set(x, new Set()).get(x)).add(y);
    }),
  );
  const forward = (a, v) => {
    const around = near.get(v);
    if (around.size !== 4) return -1;
    const mine = sides.get(pair(a, v));
    if (mine.length !== 2) return -1;
    const far = [...around].filter((b) => b !== a && !sides.get(pair(v, b)).some((i) => mine.includes(i)));
    return far.length === 1 ? far[0] : -1;
  };
  const visited = new Set(),
    loops = [];
  for (const k of sides.keys()) {
    if (visited.has(k)) continue;
    visited.add(k);
    const loop = k.split(':').map(Number);
    for (;;) {
      const next = forward(loop.at(-2), loop.at(-1));
      if (next < 0) break;
      const e = pair(loop.at(-1), next);
      if (next === loop[0] && forward(loop.at(-1), next) === loop[1]) {
        visited.add(e);
        loops.push(loop);
        break;
      }
      if (visited.has(e)) break;
      visited.add(e);
      loop.push(next);
    }
  }
  return { sides, near, loops };
}
export function topology(mesh) {
  const g = mesh?.geometry,
    p = limits(g),
    at = positionIds(p),
    pts = Array.from({ length: p.count }, (_, i) => new T.Vector3().fromBufferAttribute(p, i)),
    original = faces(g),
    fs = original
      .map((f) => f.map((i) => at[i]))
      .filter((f) => new Set(f).size === 3),
    { quads, triangles } = quadsOf(fs, pts),
    { sides, near, loops } = loopsOf([...quads, ...triangles]),
    open = new Set(),
    fan = new Map();
  for (const f of fs) for (const v of f) fan.set(v, (fan.get(v) || 0) + 1);
  for (const [k, l] of sides) if (l.length === 1) k.split(':').forEach((v) => open.add(+v));
  const quadShare = fs.length ? (quads.length * 2) / fs.length : 0,
    // A reduced mesh still pairs into some quads by chance, so only a mostly quad mesh is judged as one.
    regular = quadShare >= 0.85 ? 4 : 6,
    poles = [];
  for (const [v, l] of near) if (!open.has(v) && (regular === 4 ? l.size !== 4 : fan.get(v) < 5 || fan.get(v) > 7)) poles.push({ vertex: v, edges: regular === 4 ? l.size : fan.get(v) });
  const joints = [],
    s = mesh.isSkinnedMesh && mesh.skeleton;
  if (s) {
    const { skinIndex, skinWeight } = g.attributes,
      weight = (v, b) => {
        let n = 0;
        for (let c = 0; c < 4; c++) if (skinIndex.getComponent(v, c) === b) n += skinWeight.getComponent(v, c);
        return n;
      };
    mesh.updateWorldMatrix(true, false);
    s.bones.forEach((bone, b) => {
      const a = s.bones.indexOf(bone.parent);
      if (a < 0) return;
      const blend = new Set([...near.keys()].filter((v) => weight(v, a) > 0.05 && weight(v, b) > 0.05));
      if (!blend.size) return;
      const joint = new T.Vector3().setFromMatrixPosition(new T.Matrix4().copy(s.boneInverses[b]).invert()).applyMatrix4(mesh.bindMatrixInverse);
      const around = regular === 6 ? [] : loops.filter((l) => {
        if (l.filter((v) => blend.has(v)).length < l.length * 0.8) return false;
        const c = l.reduce((x, v) => x.add(pts[v]), new T.Vector3()).divideScalar(l.length);
        return c.distanceTo(joint) < l.reduce((x, v) => x + pts[v].distanceTo(c), 0) / l.length * 2;
      });
      // Trace equal parent/child influence through original corners, including split UV seams.
      const transition = [];
      if (regular === 6) {
        const delta = new Float32Array(p.count);
        for (let i = 0; i < p.count; i++) delta[i] = weight(i, b) - weight(i, a);
        for (const f of original) {
          if (!f.some((i) => delta[i] > 0) || !f.some((i) => delta[i] <= 0)) continue;
          const line = [];
          for (const [i, k] of edges(f)) {
            if ((delta[i] > 0) === (delta[k] > 0)) continue;
            const t = delta[i] / (delta[i] - delta[k]);
            // Ignore crossings dominated by unrelated bones.
            if (T.MathUtils.lerp(weight(i, b), weight(k, b), t) >= 0.25)
              line.push(mesh.getVertexPosition(i, new T.Vector3()).lerp(mesh.getVertexPosition(k, new T.Vector3()), t));
          }
          if (line.length === 2 && !line[0].equals(line[1])) transition.push(line);
        }
      }
      const hurt = poles.filter((x) => blend.has(x.vertex)).map((x) => x.vertex);
      joints.push({
        joint: bone.name,
        parent: bone.parent.name,
        blendVertices: blend.size,
        loops: around,
        transition,
        poles: hurt,
        untested: regular === 6,
        advice:
          regular === 6
            ? 'No quad flow to trace on this triangle mesh'
            : around.length < 3
              ? 'Fewer than 3 loops circle this joint, so a deep bend may pinch'
              : hurt.length
                ? 'Poles sit in the bend area'
                : 'Loops support the bend',
      });
    });
  }
  return { quadShare, basis: regular === 4 ? 'quads' : 'triangles', poles, openVertices: open.size, closedLoops: loops.length, joints };
}
const area = (f, p) => new T.Triangle(...f.map((i) => p[i])).getArea();
export function bend(mesh, pose) {
  limits(mesh?.geometry);
  const found = stress(mesh, { positions: true }).find((x) => (pose ? x.name === pose : !x.untested));
  if (!found || found.untested) throw Error(pose ? 'This rig has no bones for ' + pose : 'This rig has no bones to test');
  const { rest, posed } = found,
    fs = faces(mesh.geometry),
    seen = new Set(),
    lines = [],
    hot = new Map(),
    { skinIndex, skinWeight } = mesh.geometry.attributes;
  const dominant = (v) => {
    let best = 0;
    for (let c = 1; c < 4; c++) if (skinWeight.getComponent(v, c) > skinWeight.getComponent(v, best)) best = c;
    return mesh.skeleton.bones[skinIndex.getComponent(v, best)]?.name;
  };
  const blame = (v) => {
    const name = dominant(v);
    hot.set(name, (hot.get(name) || 0) + 1);
  };
  const r = { stretchedEdges: 0, compressedEdges: 0, collapsedFaces: 0, stretchedFaces: 0, collapseSamples: [] };
  for (const [face, f] of fs.entries()) {
    const was = area(f, rest);
    if (was > 1e-12) {
      const k = area(f, posed) / was;
      if (k < 0.2) {
        r.collapsedFaces++;
        r.collapseSamples.push({ face, vertices: f, areaRatio: k, dominantBones: f.map(dominant) });
        r.collapseSamples.sort((a, b) => a.areaRatio - b.areaRatio);
        if (r.collapseSamples.length > 16) r.collapseSamples.pop();
      }
      if (k > 2) r.stretchedFaces++;
    }
    for (const [a, b] of edges(f)) {
      const k = pair(a, b);
      if (seen.has(k)) continue;
      seen.add(k);
      const d = rest[a].distanceTo(rest[b]);
      if (!d) continue;
      const ratio = posed[a].distanceTo(posed[b]) / d,
        state = ratio > 1.5 ? 1 : ratio < 0.5 ? -1 : 0;
      if (state) blame(a);
      if (state > 0) r.stretchedEdges++;
      if (state < 0) r.compressedEdges++;
      lines.push([a, b, state]);
    }
  }
  return {
    pose: found.name,
    bones: found.drivers,
    edges: lines.length,
    ...r,
    largestStretch: found.stretch,
    smallestRatio: found.collapse,
    worstBones: [...hot].sort((a, b) => b[1] - a[1]).slice(0, 6),
    rest,
    posed,
    lines,
  };
}
export const brief = (t) => ({
  ...t,
  poles: { count: t.poles.length, examples: t.poles.slice(0, 12) },
  joints: t.joints.map((j) => ({ ...j, transition: j.transition.length, loops: j.loops.length, poles: j.poles.length })),
});
export const briefBend = ({ rest, posed, lines, ...x }) => x;
