import { geometryResources } from './gap18-performance.mjs';
import * as T from '../vendor/three/build/three.module.js';
import { bindFollowers, driveFollowers } from './followers.mjs';
const point = (p, i) => new T.Vector3().fromBufferAttribute(p, i);
export const faces = (g) =>
  Array.from({ length: Math.floor((g.index || g.attributes.position).count / 3) }, (_, i) =>
    [0, 1, 2].map((j) => (g.index ? g.index.getX(i * 3 + j) : i * 3 + j)),
  );
export const edges = (f) => f.map((v, i) => [v, f[(i + 1) % 3]]);
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
function overlap(a, b) {
  for (const [u, v] of [...edges(a), ...edges(b)]) {
    const x = a.map((p) => cross(u, v, p)),
      y = b.map((p) => cross(u, v, p));
    if (Math.max(...x) <= Math.min(...y) + 1e-12 || Math.max(...y) <= Math.min(...x) + 1e-12) return false;
  }
  return true;
}
// Faces on one plane that cover each other. The edge test above cannot see these.
function stacked(a, b) {
  const n = b[1].clone().sub(b[0]).cross(b[2].clone().sub(b[0])),
    m = a[1].clone().sub(a[0]).cross(a[2].clone().sub(a[0])),
    size = Math.sqrt(Math.max(n.length(), m.length()));
  if (n.length() < 1e-12 || m.length() < 1e-12) return false;
  n.normalize();
  if (Math.abs(n.dot(m.normalize())) < 1 - 1e-6 || a.some((p) => Math.abs(p.clone().sub(b[0]).dot(n)) > size * 1e-5))
    return false;
  const drop = ['x', 'y', 'z'].reduce((x, y) => (Math.abs(n[y]) > Math.abs(n[x]) ? y : x)),
    [u, v] = ['x', 'y', 'z'].filter((k) => k !== drop),
    [s, t] = [a, b].map((f) => f.map((p) => ({ x: p[u], y: p[v] })));
  for (const [c, d] of [...edges(s), ...edges(t)]) {
    const e = size * 1e-5 * Math.hypot(d.x - c.x, d.y - c.y),
      x = s.map((p) => cross(c, d, p)),
      y = t.map((p) => cross(c, d, p));
    if (Math.max(...x) <= Math.min(...y) + e || Math.max(...y) <= Math.min(...x) + e) return false;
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
    coplanar: [],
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
        if (key === 'xyz' && r.coplanar.length < 1000 && stacked(a.xyz, b.xyz)) {
          r.coplanar.push([a.i, b.i]);
          if (r.coplanar.length === 1000) r.partial = true;
        }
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
// Match compact Sculta labels explicitly. A trailing r alone can mean "shoulder".
const compactLimb = /^(?:eye|clavicle(?:Lift)?|(?:shoulder|hip)(?:Half|Roll)?|(?:elbow|hand|knee|foot)(?:Half)?|forearmTwist|toes|(?:thumb|index|middle|ring|pinky)[123])([LR])$/i;
export function side(name) {
  const suffix = compactLimb.exec(name)?.[1].toUpperCase();
  if (suffix) return suffix === 'L' ? 'left' : 'right';
  return /left|[._-]l$/i.test(name) ? 'left' : /right|[._-]r$/i.test(name) ? 'right' : '';
}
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
  const seams = { movedGroups: 0, maxMovement: 0, maxSeparation: 0 };
  const samples = new Map();
  let residual = 0, skippedDepth = 0;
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
    if (depth <= 0) continue;
    if (distance > maxDepth || !n.lengthSq()) {
      skippedDepth++;
      residual = Math.max(residual, depth);
      continue;
    }
    q.clone().addScaledVector(n, depth).applyMatrix4(inverse).toArray(after, i * 3);
    // Measure what the packed position buffer retains after rounding.
    const stored = new T.Vector3().fromArray(after, i * 3).applyMatrix4(coat.matrixWorld);
    residual = Math.max(residual, closest(stored).depth);
    changes.push({ vertex: i, depth });
    const key = p.array.subarray(i * 3, i * 3 + 3).join(',');
    const first = samples.get(key);
    if (!first) samples.set(key, { stored, count: 1 });
    else {
      if (++first.count === 2) seams.movedGroups++;
      seams.maxMovement = Math.max(seams.maxMovement, q.distanceTo(stored));
      seams.maxSeparation = Math.max(seams.maxSeparation, first.stored.distanceTo(stored));
    }
  }
  return { after, changes, residual, skippedDepth, seams };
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
export function stress(mesh, { positions } = {}) {
  if (!mesh?.isSkinnedMesh) throw Error('Select a skinned mesh');
  const { geometry: g, skeleton: s } = mesh,
    p = g.attributes.position;
  if (p.count > 30000 || (g.index || p).count > 90000)
    throw Error('Stress test supports 30k vertices and triangles');
  const fs = faces(g),
    bones = s.bones,
    initial = bones.map((b) => b.quaternion.clone()),
    home = bones.map((b) => b.position.clone());
  const sample = () => Array.from({ length: p.count }, (_, i) => mesh.getVertexPosition(i, new T.Vector3()));
  const followers = bindFollowers(mesh);
  const update = () => {
    driveFollowers(followers);
    for (const b of bones) b.updateWorldMatrix(true, false);
  };
  update();
  const rest = sample(),
    result = [];
  // Angles are local radians. Generated sample frames use a 30 Hz clock.
  // Sculta names a bone after the joint at its top, so its thigh is hipL and its forearm is elbowL.
  const upperLeg = /thigh|upperleg|^hip[LR]$/i,
    lowerLeg = /calf|lowerleg|shin|^knee[LR]$/i,
    upperArm = /upperarm|shoulder(?!half|roll)/i;
  // Rigs store bones with any roll, so bend around body directions and not raw local axes.
  const frames = new Map(bones.map((b) => [b, b.getWorldQuaternion(new T.Quaternion()).invert()])),
    body = mesh.getWorldQuaternion(new T.Quaternion()),
    along = (b) => {
      const next = b.children.find((c) => c.isBone) || b,
        from = next === b ? b.parent : b;
      return next.getWorldPosition(new T.Vector3()).sub(from.getWorldPosition(new T.Vector3())).normalize();
    };
  const lines = new Map(bones.map((b) => [b, b.parent ? along(b) : new T.Vector3()]));
  const hinge = (b, axis) => {
    const d = new T.Vector3(+(axis === 'x'), +(axis === 'y'), +(axis === 'z')).applyQuaternion(body),
      line = lines.get(b);
    if (line.lengthSq()) {
      if (axis === 'elbow') d.copy(line).cross(new T.Vector3(0, 0, 1).applyQuaternion(body));
      if (axis === 'twist') d.copy(line);
    }
    if (d.lengthSq() < 1e-6) d.set(1, 0, 0).applyQuaternion(body);
    return d.normalize().applyQuaternion(frames.get(b));
  };
  const signed = (b) => (side(b.name) === 'right' ? -1 : 1);
  for (const [name, pattern, axis, angle, extra] of [
    [
      'Squat',
      upperLeg,
      'x',
      -1.1,
      [
        [lowerLeg, 'x', 1.65],
        [/^(?!.*half).*(ankle|foot)/i, 'x', -0.55],
      ],
    ],
    ['Shoulder lift', upperArm, 'z', 1.3, [[/clavicle(?!lift)/i, 'z', 0.25]]],
    ['Elbow bend', /^(?!.*twist).*(lowerarm|forearm)|^elbow[LR]$/i, 'elbow', 1.4, []],
    ['Wrist twist', /^(?!.*half).*(hand|wrist)/i, 'twist', 1, []],
    ['Neck turn', /neck/i, 'y', 0.9, []],
    [
      'Walk',
      upperLeg,
      'x',
      0.6,
      [
        [upperArm, 'x', -0.45],
        [lowerLeg, 'x', 0.65],
      ],
    ],
  ]) {
    const walk = name === 'Walk',
      targets = bones.filter((b) => pattern.test(b.name));
    if (!targets.length) {
      result.push({ name, untested: true });
      continue;
    }
    const drivers = [[pattern, axis, angle], ...extra].flatMap(([re, axis, amount]) =>
      bones.filter((b) => re.test(b.name)).map((b) => ({ b, axis, amount })),
    );
    const samples = [];
    try {
      for (const [frame, phase] of walk
        ? [
            [0, 1],
            [15, -1],
            [30, 1],
          ]
        : [
            [8, 0.5],
            [15, 1],
          ]) {
        bones.forEach((b, i) => b.quaternion.copy(initial[i]));
        const angles = drivers.map(({ b, amount, axis }) => {
          const factor = walk
            ? lowerLeg.test(b.name)
              ? Math.max(0, signed(b) * phase)
              : signed(b) * phase
            : phase * (axis === 'z' ? signed(b) : 1);
          const applied = amount * factor;
          b.quaternion.multiply(new T.Quaternion().setFromAxisAngle(hinge(b, axis), applied));
          return applied;
        });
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
        samples.push({
          frame,
          angles,
          stretch,
          vertices,
          collapse,
          collapsedEdge,
          ...penetrationProbe(fs, posed),
          ...(positions && { rest, posed }),
        });
      }
      const worst = samples.reduce((a, b) =>
        Math.max(b.stretch, 1 / Math.max(1e-8, b.collapse)) >
        Math.max(a.stretch, 1 / Math.max(1e-8, a.collapse))
          ? b
          : a,
      );
      result.push({ name, drivers: drivers.map((d) => d.b.name), fps: 30, ...worst, samples });
    } finally {
      bones.forEach((b, i) => {
        b.quaternion.copy(initial[i]);
        b.position.copy(home[i]);
        b.updateWorldMatrix(true, false);
      });
    }
  }
  return result;
}
export { guardStep } from './quality-physics.mjs';
// Sample only ancestor chains. All transforms are scratch objects, so the audit
// cannot seek or pause an active AnimationMixer or touch authored bone values.
function contactDrift(root, clip, out, budget) {
  const feet = [],
    tracks = new Map();
  root.traverse((node) => {
    if (/foot|ankle/i.test(node.name)) feet.push(node);
  });
  if (!feet.length || !(clip.duration > 0)) return;
  for (const t of clip.tracks) {
    let path;
    try {
      path = T.PropertyBinding.parseTrackName(t.name);
    } catch {
      continue;
    }
    if (!['position', 'quaternion', 'scale'].includes(path.propertyName) || path.objectName) continue;
    const node = T.PropertyBinding.findNode(root, path.nodeName);
    if (!node || t.getValueSize() !== (path.propertyName === 'quaternion' ? 4 : 3)) continue;
    if (!tracks.has(node)) tracks.set(node, {});
    tracks.get(node)[path.propertyName] = t.createInterpolant();
  }
  const frames = Math.ceil(clip.duration * 30);
  for (const foot of feet) {
    const chain = [];
    for (let n = foot; n; n = n.parent) {
      const transform = new T.Object3D();
      transform.position.copy(n.position);
      transform.quaternion.copy(n.quaternion);
      transform.scale.copy(n.scale);
      chain.unshift({ transform, channels: tracks.get(n) });
      if (n === root) break;
    }
    if (!chain.some((x) => x.channels)) continue;
    if (frames > 1800 || (budget.left -= (frames + 1) * chain.length) < 0) {
      out.push({ clip: clip.name, issue: 'contact sample limit', untested: true });
      return;
    }
    const samples = [],
      world = new T.Matrix4();
    let ground = Infinity;
    for (let i = 0; i <= frames; i++) {
      world.copy(root.parent?.matrixWorld || new T.Matrix4());
      for (const { transform, channels } of chain) {
        if (channels)
          for (const [key, it] of Object.entries(channels))
            transform[key].fromArray(it.evaluate(Math.min(i / 30, clip.duration)));
        transform.updateMatrix();
        world.multiply(transform.matrix);
      }
      const p = new T.Vector3().setFromMatrixPosition(world);
      samples.push(p);
      ground = Math.min(ground, p.y);
    }
    let start = null,
      distance = 0;
    for (let i = 0; i <= samples.length; i++) {
      const p = samples[i];
      if (p && p.y <= ground + 0.005) {
        if (start === null) start = i;
        else distance += Math.hypot(p.x - samples[i - 1].x, p.z - samples[i - 1].z);
      } else if (start !== null) {
        if (i - start >= 3 && distance > 0.01)
          out.push({
            clip: clip.name,
            track: foot.name,
            issue: 'world contact drift',
            from: start,
            to: i - 1,
            fps: 30,
            ground,
            distance,
          });
        start = null;
        distance = 0;
      }
    }
  }
}
export function animation(root, clips) {
  const budget = { left: 150000 };
  const out = [];
  for (const clip of clips) {
    contactDrift(root, clip, out, budget);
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
      }
      if (distance(0, t.times.length - 1) > 0.001) add('loop', t.times.length - 1);
    }
  }
  return out;
}
const mapKeys = ['map', 'normalMap', 'emissiveMap', 'metalnessMap', 'roughnessMap', 'aoMap', 'alphaMap'];
// FNV-1a is only a quick dirty indicator. Project recovery uses SHA-256.
// Stop at 16 MiB per scan instead of silently sampling the ends of buffers.
function fingerprint(g, budget) {
  let h = 2166136261;
  const buffers = [g.index, ...Object.values(g.attributes), ...Object.values(g.morphAttributes).flat()];
  for (const attr of buffers) {
    if (!attr) continue;
    const a = attr.array;
    if (!a || a.byteLength > budget.left) return null;
    budget.left -= a.byteLength;
    const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
  }
  return (h >>> 0).toString(16);
}
export function assetChanges(before, after) {
  const pending = new Map(before.map((row) => [row.id, row])),
    changes = [];
  for (const row of after) {
    const prior = pending.get(row.id);
    if (!prior) {
      changes.push({ added: row.name, id: row.id });
      continue;
    }
    pending.delete(row.id);
    const fields = Object.keys(row).filter((k) => JSON.stringify(row[k]) !== JSON.stringify(prior[k]));
    if (fields.length) changes.push({ name: row.name, id: row.id, fields });
  }
  for (const row of pending.values()) changes.push({ removed: row.name, id: row.id });
  return changes;
}
export function inventory(root, trackChanges = false) {
  const budget = { left: 16 * 1024 * 1024 };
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
      id: m.uuid,
      geometryFingerprint: trackChanges ? fingerprint(g, budget) : undefined,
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
  if (out.transforms === 'changed' && left.length === right.length && !sourceClips.length && !targetClips.length) {
    const collect = (root) => {
      const meshes = [];
      root.traverse((o) => { if (o.isMesh) meshes.push(o); });
      return meshes;
    };
    const targets = collect(b);
    const baked = collect(a).every((m, i) => {
      const n = targets[i];
      if (m.matrixWorld.equals(n.matrixWorld)) return true;
      if ([m,n].some((o) => o.isSkinnedMesh || o.isInstancedMesh || o.morphTargetInfluences?.length)) return false;
      const g = m.geometry, h = n.geometry, x = g.attributes.position, y = h.attributes.position;
      const count = (g.index || x).count;
      if (!count || count !== (h.index || y).count) return false;
      const u = new T.Vector3(), v = new T.Vector3();
      for (let j = 0; j < count; j++) {
        u.fromBufferAttribute(x, g.index?.getX(j) ?? j).applyMatrix4(m.matrixWorld);
        v.fromBufferAttribute(y, h.index?.getX(j) ?? j).applyMatrix4(n.matrixWorld);
        if (!(u.distanceToSquared(v) <= 1e-10)) return false;
      }
      return true;
    });
    if (baked) out.transforms = 'baked';
  }
  const sample = (clips) => clips.map((c) => [
    c.name, Math.round(c.duration * 1e5),
    ...c.tracks.slice().sort((a,b) => a.name.localeCompare(b.name)).map((t) => {
      const it = t.createInterpolant();
      return [t.name, ...[0, 0.25, 0.5, 0.75, 1].flatMap((f) =>
        Array.from(it.evaluate(f * c.duration), (x) => Math.round(x * 1e4)))];
    }),
  ]);
  out.motion = !sourceClips.some(c => c.tracks.length)
    ? 'unverified'
    : sourceClips.some((c, i) => c.tracks.length > (targetClips[i]?.tracks.length ?? 0))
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
    confidence: !tested.length
      ? 'untested'
      : rows.some((r) => r.partial || r.untested)
        ? 'limited'
        : 'tested scope',
    coverage: rows.map((r) => ({
      category: r.name,
      confidence: r.untested ? 'untested' : r.partial ? 'limited' : 'tested scope',
    })),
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
async function verified(raw, validate) {
  try {
    const { data, hash } = JSON.parse(raw);
    if (typeof data === 'string' && (await digest(data)) === hash) {
      await validate?.(data);
      return data;
    }
  } catch {}
}
export async function checkpoint(db, data, validate) {
  await validate?.(data);
  const encoded = JSON.stringify({ data, hash: await digest(data) }),
    old = db.get('current');
  if ((await verified(old, validate)) !== undefined) db.set('previous', old);
  db.set('current', encoded);
}
export async function recover(db, validate) {
  for (const k of ['current', 'previous']) {
    const data = await verified(db.get(k), validate);
    if (data !== undefined) return data;
  }
  throw Error('No intact local checkpoint');
}

// Read one channel without swapping attributes on the live geometry.
export function inspectUV(mesh, channel) {
  const g = mesh.geometry, p = g.attributes.position;
  const uv = g.attributes[channel === 0 ? 'uv' : 'uv' + channel];
  if (!uv) throw Error('Missing UV' + channel);
  if (uv.itemSize !== 2 || uv.count !== p.count || p.count > 30000 || (g.index || p).count > 90000)
    throw Error('Check UV dimensions or select a smaller part (30k vertices and triangles)');
  const missingMaps = [], sizes = [];
  [mesh.material].flat().forEach((m, i) => {
    for (const [key, t] of Object.entries(m || {})) {
      if (!t?.isTexture || t.channel !== channel || key === 'envMap') continue;
      if (!t.image?.width || !t.image?.height) missingMaps.push(i + '.' + key);
      else if (t.generateMipmaps) sizes.push(Math.min(t.image.width, t.image.height));
    }
  });
  const padding = 2 / Math.min(...sizes);
  const proxy = Object.create(g);
  proxy.attributes = { ...g.attributes, uv };
  const { mirrored, flatUV, stretched, badTangents, density } = surface({ geometry: proxy });
  const fs = faces(g), parent = fs.map((_, i) => i), links = new Map();
  const root = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const coords = Array.from({ length: p.count }, (_, i) => new T.Vector2().fromBufferAttribute(uv, i));
  // A chart must share a whole edge in both mesh space and texture space.
  const keys = coords.map((t, i) => point(p, i).toArray().concat(t.toArray()).join(','));
  const borderRisk = [], faceDensity = [];
  const rows = fs.map((f, i) => {
    for (const [a, b] of edges(f)) {
      const k = [keys[a], keys[b]].sort().join('|');
      if (links.has(k)) parent[root(i)] = root(links.get(k));
      else links.set(k, i);
    }
    const t = f.map((v) => coords[v]), box = new T.Box2().setFromPoints(t);
    if (padding && t.some(({x,y}) => Math.min(x,y,1-x,1-y) < padding)) borderRisk.push(i);
    const area = new T.Triangle(...f.map((v) => point(p, v))).getArea();
    if (area > 0) faceDensity.push([i, Math.sqrt(Math.abs(cross(...t)) / (2 * area))]);
    return { i, t, box };
  }).sort((a, b) => a.box.min.x - b.box.min.x);
  const median = faceDensity.sort((a,b) => a[1]-b[1])[Math.floor(faceDensity.length / 2)]?.[1];
  const densityOutliers = faceDensity.filter(([,d]) => d < median / 2 || d > median * 2).map(([i]) => i);
  const near = (a,b) => edges(a).some(([u,v]) => {
    const d = v.clone().sub(u);
    return b.some((x) => {
      const t = T.MathUtils.clamp(x.clone().sub(u).dot(d) / (d.lengthSq() || 1), 0, 1);
      return u.clone().addScaledVector(d,t).distanceToSquared(x) < padding ** 2;
    });
  });
  const overlaps = [], bleed = [];
  let partial = false, pairs = 0;
  outer: for (const [i,a] of rows.entries()) {
    for (let j = i + 1; j < rows.length && rows[j].box.min.x <= a.box.max.x + padding; j++) {
      if (++pairs > 250000 || overlaps.length + bleed.length >= 2000) { partial = true; break outer; }
      const b = rows[j];
      if (a.box.max.y + padding < b.box.min.y || b.box.max.y + padding < a.box.min.y) continue;
      if (overlap(a.t,b.t)) overlaps.push([a.i,b.i]);
      else if (padding && root(a.i) !== root(b.i) && (near(a.t,b.t) || near(b.t,a.t))) bleed.push([a.i,b.i]);
    }
  }
  return { channel, missingMaps, padding, mirrored, flatUV, stretched, density, densityOutliers,
    badTangents, borderRisk, bleed, overlaps, partial };
}

// Charge each backing store once, including sliced views retained by undo.
export function bufferCosts(v) {
  const cpu = { geometry: 0, maps: 0, rigs: 0, effects: 0, history: 0 };
  const seen = new Set(), scanMs = {};
  let start = performance.now(), partial = false;
  const end = (key) => {
    const now = performance.now();
    scanMs[key] = now - start;
    start = now;
  };
  function add(key, value) {
    if (!value) return;
    if (value.isTexture) {
      add(key, value.image?.data);
      for (const mip of value.mipmaps || []) add(key, mip.data);
      return;
    }
    const buffer = ArrayBuffer.isView(value) ? value.buffer : value;
    if (!(buffer instanceof ArrayBuffer) || seen.has(buffer)) return;
    seen.add(buffer);
    cpu[key] += buffer.byteLength;
  }
  const resources = geometryResources(v.modelRoot, add);
  end('geometryAndMaps');
  v.modelRoot.traverse(o => add('rigs', o.skeleton?.boneMatrices));
  end('rigs');
  add('effects', v.studio?.env);
  add('effects', v.studio?.contact?.material?.map);
  for (const light of v.studio?.lights || []) add('effects', light.shadow?.map?.texture);
  end('effects');
  let budget = 50000;
  function visit(x, depth) {
    if (!x || typeof x !== 'object' || seen.has(x)) return;
    if (ArrayBuffer.isView(x) || x instanceof ArrayBuffer) return add('history', x);
    if (x.isObject3D || x.isMaterial || x.isTexture) return;
    if (depth > 8) { partial = true; return; }
    seen.add(x);
    for (const k in x) {
      if (--budget < 0) { partial = true; break; }
      if (Object.hasOwn(x,k)) visit(x[k], depth + 1);
    }
  }
  visit([v.editHistory, v.editRedoHistory, v.sculptUndoHistory, v.sculptRedoHistory], 0);
  end('history');
  return { cpu, scanMs, partial, estimatedTextureBytes: resources.textureBytes };
}
