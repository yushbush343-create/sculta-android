import * as T from '../vendor/three/build/three.module.js';
const point = (p, i) => new T.Vector3().fromBufferAttribute(p, i);
const faces = (g) =>
  Array.from({ length: Math.floor((g.index || g.attributes.position).count / 3) }, (_, i) =>
    [0, 1, 2].map((j) => (g.index ? g.index.getX(i * 3 + j) : i * 3 + j)),
  );
const edges = (f) => f.map((v, i) => [v, f[(i + 1) % 3]]);
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
function overlap(a, b) {
  for (const [u, v] of [...edges(a), ...edges(b)]) {
    const x = a.map((p) => cross(u, v, p)),
      y = b.map((p) => cross(u, v, p));
    if (Math.max(...x) <= Math.min(...y) + 1e-12 || Math.max(...y) <= Math.min(...x) + 1e-12) return false;
  }
  return true;
}
function intersects(a, b) {
  for (const [x, y] of [
    [a, b],
    [b, a],
  ])
    for (const [u, v] of edges(x)) {
      const d = v.clone().sub(u),
        p = new T.Ray(u, d.clone().normalize()).intersectTriangle(...y, false, new T.Vector3());
      if (
        p &&
        p.distanceToSquared(u) > 1e-16 &&
        p.distanceToSquared(v) > 1e-16 &&
        p.distanceToSquared(u) < d.lengthSq()
      )
        return true;
    }
  return false;
}
export function surface(mesh) {
  const g = mesh.geometry,
    { position: p, uv, tangent, normal } = g.attributes;
  if (p.count > 100000 || (g.index || p).count > 300000)
    throw Error('Inspect one part at a time (100k vertices and triangles).');
  if ((g.index && !g.index.array.every((i) => i < p.count)) || (uv && uv.count !== p.count))
    throw Error('Invalid indices or UV count');
  if (!p.array.every(Number.isFinite) || (uv && !uv.array.every(Number.isFinite)))
    throw Error('Invalid vertex or UV coordinates');
  const sizes = [mesh.material]
    .flat()
    .filter((m) => m?.map?.generateMipmaps && !m.map.channel && m.map.image?.width && m.map.image?.height)
    .map((m) => Math.min(m.map.image.width, m.map.image.height));
  const border = 2 / Math.min(...sizes);
  const fs = faces(g),
    adj = new Map(),
    links = new Map(),
    seen = new Map(),
    r = {
      duplicates: [],
      borderRisk: [],
      inverted: [],
      slivers: [],
      degenerate: [],
      nonmanifold: [],
      winding: [],
      poles: [],
      collapsed: [],
      stretched: [],
      mirrored: [],
      flatUV: [],
      badTangents: [],
      crossings: [],
      overlaps: [],
      density: null,
      hasUV: !!uv,
      pairsChecked: 0,
      partial: false,
    };
  let min = Infinity,
    max = 0;
  const points = Array.from({ length: p.count }, (_, i) => {
    const v = point(p, i),
      k = v.toArray().join(',');
    if (seen.has(k)) r.duplicates.push([seen.get(k), i]);
    else seen.set(k, i);
    if (
      tangent &&
      (Math.abs(point(tangent, i).length() - 1) > 0.01 ||
        Math.abs(tangent.getW(i)) !== 1 ||
        (normal && Math.abs(point(normal, i).dot(point(tangent, i))) > 0.01))
    )
      r.badTangents.push(i);
    return v;
  });
  const tris = fs.map((f, i) => {
    const xyz = f.map((j) => points[j]),
      tex = uv && f.map((j) => new T.Vector2().fromBufferAttribute(uv, j));
    const area = new T.Triangle(...xyz).getArea();
    if (area <= 1e-12) r.degenerate.push(i);
    else {
      const sides = edges(xyz).map(([a, b]) => a.distanceToSquared(b));
      if (Math.max(...sides) > 20 * area) r.slivers.push(i);
      if (
        normal &&
        new T.Triangle(...xyz)
          .getNormal(new T.Vector3())
          .dot(f.reduce((n, j) => n.add(point(normal, j)), new T.Vector3())) < 0
      )
        r.inverted.push(i);
    }
    for (const [a, b] of edges(f)) {
      const key = a < b ? a + ':' + b : b + ':' + a;
      if (!links.has(key)) links.set(key, []);
      links.get(key).push([i, a]);
      if (!adj.has(a)) adj.set(a, new Set());
      adj.get(a).add(b);
      if (!adj.has(b)) adj.set(b, new Set());
      adj.get(b).add(a);
      if (points[a].equals(points[b])) r.collapsed.push(key);
    }
    if (tex) {
      if (border && tex.some((t) => Math.min(t.x, t.y, 1 - t.x, 1 - t.y) < border)) r.borderRisk.push(i);
      const s = cross(...tex) / 2;
      if (s < 0) r.mirrored.push(i);
      if (Math.abs(s) < 1e-12) r.flatUV.push(i);
      if (area > 0) {
        const density = Math.sqrt(Math.abs(s) / area);
        min = Math.min(min, density);
        max = Math.max(max, density);
        const ratios = edges(f).map(
          ([a, b], k) => tex[k].distanceTo(tex[(k + 1) % 3]) / points[a].distanceTo(points[b]),
        );
        if (Math.max(...ratios) > 4 * Math.min(...ratios)) r.stretched.push(i);
      }
    }
    return { xyz, tex, f, i };
  });
  r.density = min === Infinity ? null : [min, max];
  for (const [k, e] of links) {
    if (e.length > 2) r.nonmanifold.push(k);
    if (e.length === 2 && e[0][1] === e[1][1]) r.winding.push(e.map((x) => x[0]));
  }
  for (const [i, l] of adj) if (l.size > 6) r.poles.push(i);
  // Sweep separately in 3D and UV space. Incomplete searches never count as clean.
  for (const key of uv ? ['xyz', 'tex'] : ['xyz']) {
    const boxes = tris
      .map((t) => ({ t, b: new (key === 'xyz' ? T.Box3 : T.Box2)().setFromPoints(t[key]) }))
      .sort((a, b) => a.b.min.x - b.b.min.x);
    outer: for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length && boxes[j].b.min.x <= boxes[i].b.max.x; j++) {
        if (++r.pairsChecked > 250000) {
          r.partial = true;
          break outer;
        }
        if (!boxes[i].b.intersectsBox(boxes[j].b)) continue;
        const a = boxes[i].t,
          b = boxes[j].t;
        if (
          key === 'tex'
            ? overlap(a.tex, b.tex)
            : !a.f.some((v) => b.f.includes(v)) &&
              a.xyz.filter((p) => b.xyz.some((q) => q.equals(p))).length < 2 &&
              intersects(a.xyz, b.xyz)
        ) {
          const list = key === 'tex' ? r.overlaps : r.crossings;
          list.push([a.i, b.i]);
          if (list.length >= 1000) {
            r.partial = true;
            break outer;
          }
        }
      }
  }
  return r;
}
export const side = (name) =>
  /left|[._-]l$/i.test(name) ? 'left' : /right|[._-]r$/i.test(name) ? 'right' : '';
export function weights({ weights: w, indices, bones, region, locks = [] }) {
  if (
    !['left', 'right', 'any'].includes(region) ||
    w.length !== 4 ||
    w.some((x) => !Number.isFinite(x) || x < 0) ||
    indices.some((i) => !bones[i])
  )
    throw Error('Invalid region or skin data');
  const wrong = [],
    after = w.slice(),
    free = [];
  let fixed = 0;
  indices.forEach((bone, i) => {
    const s = side(bones[bone]),
      bad = region !== 'any' && s && s !== region;
    if (bad && w[i]) wrong.push(i);
    if (locks.includes(bone)) {
      if (bad && w[i]) throw Error('Conflicting locked influence');
      fixed += w[i];
    } else if (bad) after[i] = 0;
    else free.push(i);
  });
  const total = free.reduce((a, i) => a + w[i], 0);
  const target = free.find((i) => side(bones[indices[i]]) === region);
  if (fixed > 1 || (!total && fixed < 1 && target === undefined)) throw Error('No safe regional influence');
  for (const i of free) after[i] = (1 - fixed) * (total ? w[i] / total : Number(i === target));
  return { after, wrong, sum: w.reduce((a, b) => a + b, 0) };
}
export function fit(coat, body, selection, gap, maxDepth) {
  if (
    !Number.isFinite(gap) ||
    !Number.isFinite(maxDepth) ||
    gap < 0 ||
    maxDepth <= 0 ||
    coat === body ||
    !selection.length
  )
    throw Error('Choose a different inner surface, clearance and vertices');
  const p = coat.geometry.attributes.position,
    g = body.geometry;
  if ((g.index || g.attributes.position).count * selection.length > 3000000)
    throw Error('Narrow the fitting region');
  coat.updateWorldMatrix(true, false);
  body.updateWorldMatrix(true, false);
  const inverse = coat.matrixWorld.clone().invert(),
    tri = faces(g).map(
      (f) => new T.Triangle(...f.map((i) => point(g.attributes.position, i).applyMatrix4(body.matrixWorld))),
    );
  const after = p.array.slice(),
    changes = [];
  let residual = 0;
  function closest(q) {
    let best = Infinity,
      result;
    for (const t of tri) {
      const h = t.closestPointToPoint(q, new T.Vector3()),
        d = q.distanceToSquared(h);
      if (d < best) {
        best = d;
        const n = t.getNormal(new T.Vector3());
        result = { n, distance: Math.sqrt(d), depth: gap - q.clone().sub(h).dot(n) };
      }
    }
    return result;
  }
  for (const i of selection) {
    const q = point(p, i).applyMatrix4(coat.matrixWorld),
      { n, depth, distance } = closest(q);
    if (depth <= 0 || distance > maxDepth || !n.lengthSq()) continue;
    const next = q.clone().addScaledVector(n, depth);
    residual = Math.max(residual, closest(next).depth);
    changes.push({ vertex: i, depth });
    next.applyMatrix4(inverse).toArray(after, i * 3);
  }
  return { after, changes, residual };
}
// Segment length beyond the intersected triangle, in posed mesh coordinates.
// This is a local crossing measure, not a whole-body signed distance field.
function penetrationProbe(fs, points) {
  const triangles = fs
    .map((f, id) => {
      const xyz = f.map((i) => points[i]);
      return { f, id, xyz, box: new T.Box3().setFromPoints(xyz) };
    })
    .sort((a, b) => a.box.min.x - b.box.min.x);
  let pairs = 0,
    penetration = 0,
    contact = null;
  for (let i = 0; i < triangles.length; i++) {
    const a = triangles[i];
    for (let j = i + 1; j < triangles.length && triangles[j].box.min.x <= a.box.max.x; j++) {
      if (++pairs > 150000) return { penetration: contact ? penetration : null, contact, partial: true };
      const b = triangles[j];
      if (!a.box.intersectsBox(b.box) || a.f.some((v) => b.f.includes(v))) continue;
      for (const [edge, face] of [
        [a, b],
        [b, a],
      ])
        for (const [u, v] of edges(edge.f)) {
          const ray = new T.Ray(points[u], points[v].clone().sub(points[u]).normalize());
          const hit = ray.intersectTriangle(...face.xyz, false, new T.Vector3());
          if (!hit || hit.distanceTo(points[u]) >= points[u].distanceTo(points[v])) continue;
          const depth = Math.min(hit.distanceTo(points[u]), hit.distanceTo(points[v]));
          if (depth > Math.max(1e-7, penetration)) {
            penetration = depth;
            contact = { vertices: [u, v], face: face.id };
          }
        }
    }
  }
  return { penetration, contact, partial: false };
}
export function stress(mesh) {
  if (!mesh?.isSkinnedMesh) throw Error('Select a skinned mesh');
  const { geometry: g, skeleton: s } = mesh,
    p = g.attributes.position;
  if (p.count > 30000 || (g.index || p).count > 90000)
    throw Error('Stress test supports 30k vertices and triangles');
  const fs = faces(g),
    bones = s.bones,
    initial = bones.map((b) => b.quaternion.clone());
  const sample = () => Array.from({ length: p.count }, (_, i) => mesh.getVertexPosition(i, new T.Vector3()));
  const update = () => {
    for (const b of bones) b.updateWorldMatrix(true, false);
  };
  update();
  const rest = sample(),
    result = [];
  for (const [name, pattern, axis, angle] of [
    ['Squat', /thigh|upperleg/i, 'x', -1.1],
    ['Shoulder lift', /upperarm|shoulder/i, 'z', 1.3],
    ['Elbow bend', /lowerarm|forearm/i, 'x', 1.4],
    ['Wrist twist', /hand|wrist/i, 'y', 1],
    ['Neck turn', /neck/i, 'y', 0.9],
    ['Walk', /thigh|upperleg/i, 'x', 0.6],
  ]) {
    const frame = result.length,
      targets = bones.filter((b) => pattern.test(b.name));
    if (!targets.length) {
      result.push({ name, frame, untested: true });
      continue;
    }
    try {
      for (const b of targets)
        b.rotation[axis] += angle * (side(b.name) === 'right' && [1, 5].includes(frame) ? -1 : 1);
      update();
      const posed = sample();
      let stretch = 0,
        vertices = [],
        collapse = 1,
        collapsedEdge = [];
      for (const f of fs)
        for (const [i, j] of edges(f)) {
          const d = rest[i].distanceTo(rest[j]);
          if (!d) continue;
          const k = posed[i].distanceTo(posed[j]) / d;
          if (k > stretch) {
            stretch = k;
            vertices = [i, j];
          }
          if (k < collapse) {
            collapse = k;
            collapsedEdge = [i, j];
          }
        }
      result.push({
        name,
        frame,
        stretch,
        vertices,
        collapse,
        collapsedEdge,
        ...penetrationProbe(fs, posed),
      });
    } finally {
      bones.forEach((b, i) => b.quaternion.copy(initial[i]));
      update();
    }
  }
  return result;
}
export { guardStep } from './quality-physics.mjs';
export function animation(root, clips) {
  const out = [];
  for (const clip of clips) {
    const roots = new Set();
    for (const t of clip.tracks) {
      const add = (issue, i = 0) =>
        out.push({ clip: clip.name, track: t.name, issue, key: i, time: t.times[i] });
      let node;
      try {
        node = T.PropertyBinding.findNode(root, T.PropertyBinding.parseTrackName(t.name).nodeName);
      } catch {}
      if (!node) add('target');
      if (/^(root|hips|armature)\.position$/i.test(t.name)) {
        if (roots.has(t.name)) add('duplicate root channel');
        roots.add(t.name);
        if (roots.size > 1) add('multiple root translations');
      }
      const n = t.getValueSize(),
        quat = t.name.endsWith('.quaternion'),
        a = t.values;
      const distance = (i, j) => {
        let d = 0,
          s = 0;
        for (let k = 0; k < n; k++) {
          d += (a[i * n + k] - a[j * n + k]) ** 2;
          s += (a[i * n + k] + a[j * n + k]) ** 2;
        }
        return Math.sqrt(quat ? Math.min(d, s) : d);
      };
      for (let i = 1; i < t.times.length; i++) {
        if (quat && a.subarray(4 * i, 4 * i + 4).reduce((sum, x, k) => sum + x * a[4 * i - 4 + k], 0) < 0)
          add('flip', i);
        if (distance(i - 1, i) < 1e-6 && t.times[i] - t.times[i - 1] > 0.25) add('hold', i);
        if (
          /foot.*\.position/i.test(t.name) &&
          Math.abs(a[i * n + 1] - a[i * n - 2]) < 0.001 &&
          distance(i - 1, i) > 0.01
        )
          add('possible slide', i);
      }
      if (distance(0, t.times.length - 1) > 0.001) add('loop', t.times.length - 1);
    }
  }
  return out;
}
const mapKeys = ['map', 'normalMap', 'emissiveMap', 'metalnessMap', 'roughnessMap', 'aoMap', 'alphaMap'];
export function inventory(root) {
  const rows = [];
  root.updateWorldMatrix(true, true);
  root.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry,
      materials = [m.material].flat();
    const maps = materials.flatMap((mat) =>
      mapKeys
        .filter((k) => mat?.[k])
        .map((k) => {
          const t = mat[k];
          return {
            k,
            width: t.image?.width,
            height: t.image?.height,
            channel: t.channel,
            missing: !t.image?.width,
            mips: t.generateMipmaps,
          };
        }),
    );
    rows.push({
      name: m.name,
      vertices: g.attributes.position.count,
      triangles: (g.index || g.attributes.position).count / 3,
      geometryBytes: [
        g.index,
        ...Object.values(g.attributes),
        ...Object.values(g.morphAttributes).flat(),
      ].reduce((n, a) => n + (a?.array.byteLength || 0), 0),
      mapBytes: maps.reduce(
        (n, t) => n + Math.ceil((t.width || 0) * (t.height || 0) * 4 * (t.mips ? 4 / 3 : 1)),
        0,
      ),
      maps,
      rigBytes: m.skeleton?.boneMatrices?.byteLength || 0,
      joints: m.skeleton?.bones.map((b) => b.name) || [],
      transforms: m.matrixWorld.toArray(),
      morphs: Object.keys(m.morphTargetDictionary || {}),
      uv: Object.keys(g.attributes)
        .filter((k) => /^uv\d*$/.test(k))
        .sort(),
    });
  });
  return rows;
}
function matchUV(left, right) {
  const collect = (root) => {
    const gs = [];
    root.traverse((o) => {
      if (o.isMesh) gs.push(o.geometry);
    });
    return gs;
  };
  const a = collect(left),
    b = collect(right);
  let found = false;
  for (const [i, g] of a.entries())
    for (const k of Object.keys(g.attributes).filter((x) => /^uv\d*$/.test(x))) {
      found = true;
      const h = b[i],
        x = g.attributes[k],
        y = h?.attributes[k];
      if (!y) return 'omitted';
      const count = (g.index || x).count;
      if (count !== (h.index || y).count) return 'changed';
      for (let j = 0; j < count; j++) {
        const p = g.index?.getX(j) ?? j,
          q = h.index?.getX(j) ?? j;
        if (!(Math.abs(x.getX(p) - y.getX(q)) <= 1e-5 && Math.abs(x.getY(p) - y.getY(q)) <= 1e-5))
          return 'changed';
      }
    }
  return found ? 'preserved' : 'unverified';
}
export function compare(a, b, sourceClips = [], targetClips = []) {
  const left = inventory(a),
    right = inventory(b),
    out = { meshes: [left.length, right.length] };
  for (const key of ['transforms', 'joints', 'morphs', 'uv', 'maps']) {
    const l = left.map((m) => m[key]),
      r = right.map((m) => m[key]);
    const round = (_, v) => (typeof v === 'number' ? Math.round(v * 1e5) : v);
    out[key] = !l.flat().length
      ? 'unverified'
      : r.flat().length < l.flat().length
        ? 'omitted'
        : JSON.stringify(l, round) === JSON.stringify(r, round)
          ? 'preserved'
          : 'changed';
  }
  out.uv = matchUV(a, b);
  const sample = (clips) =>
    clips.map((c) =>
      c.tracks.map((t) => {
        const it = t.createInterpolant();
        return [
          t.name,
          ...[0, 0.25, 0.5, 0.75, 1].flatMap((f) =>
            Array.from(it.evaluate(f * c.duration), (x) => Math.round(x * 1e4)),
          ),
        ];
      }),
    );
  out.motion = !sourceClips.length
    ? 'unverified'
    : !targetClips.length
      ? 'omitted'
      : JSON.stringify(sample(sourceClips)) === JSON.stringify(sample(targetClips))
        ? 'preserved'
        : 'changed';
  return out;
}
export function summary(rows) {
  const tested = rows.filter((r) => !r.untested),
    blocked = rows.some((r) => r.errors?.length);
  return {
    score:
      blocked || !tested.length
        ? null
        : Math.round((tested.filter((r) => !r.warnings?.length).length * 100) / tested.length),
    blocked,
    tested: tested.length,
    untested: rows.filter((r) => r.untested).map((r) => r.name),
  };
}
async function digest(data) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
}
async function verified(raw) {
  try {
    const { data, hash } = JSON.parse(raw);
    if (typeof data === 'string' && (await digest(data)) === hash) return data;
  } catch {}
}
export async function checkpoint(db, data) {
  const encoded = JSON.stringify({ data, hash: await digest(data) }),
    old = db.get('current');
  if ((await verified(old)) !== undefined) db.set('previous', old);
  db.set('current', encoded);
}
export async function recover(db) {
  for (const k of ['current', 'previous']) {
    const data = await verified(db.get(k));
    if (data !== undefined) return data;
  }
  throw Error('No intact local checkpoint');
}
