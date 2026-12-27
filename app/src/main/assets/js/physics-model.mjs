// Turns the visible model into rigid bodies ("Drop my model") and puts simulated poses back on it.
import * as THREE from '../vendor/three/build/three.module.js';
import { createPhysicsScene } from './physics-contract.mjs';
import { NARROW_LIMITS, contactsBetween, extremePoints, hullPolytope, place, polytopeMass } from './physics-narrow.mjs';

export const MODEL_DROP_LIMITS = Object.freeze({ bodies: 64, hullPoints: 24, vertices: 400000 });
export const DROP_MODES = Object.freeze(['whole', 'selected', 'parts']);

const isShape = (o) => o.isMesh && !o.userData.componentOverlay;
export const number = (v, lo, hi, name, fallback) => {
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new RangeError(`${name} must be from ${lo} to ${hi}.`);
  return v;
};

/** Top-level visible meshes; meshes nested below one move with it. */
function units(viewport) {
  const found = [];
  (function walk(o) {
    if (!o.visible) return;
    if (isShape(o) && o.geometry?.getAttribute('position')?.count) found.push(o);
    else for (const c of o.children) walk(c);
  })(viewport.modelRoot);
  return found;
}

function worldPoints(roots) {
  const out = [], p = new THREE.Vector3();
  for (const root of roots) root.traverseVisible((o) => {
    if (!isShape(o)) return;
    if (o.isSkinnedMesh || o.isInstancedMesh) throw Error('Physics needs plain meshes. Bake or remove the rig first.');
    const at = o.geometry.getAttribute('position');
    if (out.length + at.count > MODEL_DROP_LIMITS.vertices) throw Error('This model has too many points for physics. Reduce it first.');
    for (let i = 0; i < at.count; i++) out.push(p.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld).toArray());
  });
  return out;
}

const near = (a, b, t = 0.03) => Math.abs(a - b) <= t * Math.max(Math.abs(a), Math.abs(b), 1e-9);

/** Simplest shape that matches the points: box, sphere, cylinder, else a convex hull. */
export function fitShape(points, rotation = new THREE.Quaternion()) {
  const inverse = rotation.clone().invert(), v = new THREE.Vector3();
  const local = extremePoints(points.map((p) => v.fromArray(p).applyQuaternion(inverse).toArray()), 62);
  const min = [0, 1, 2].map((k) => Math.min(...local.map((p) => p[k]))), max = [0, 1, 2].map((k) => Math.max(...local.map((p) => p[k])));
  const size = max.map((x, k) => x - min[k]), longest = Math.max(...size);
  if (!(longest > 1e-6)) throw Error('A part has no size.');
  const thin = Math.max(longest * 0.005, 1e-4), centre = min.map((x, k) => (x + max[k]) / 2);
  const out = (shape, at, q = rotation, volume) => ({ ...shape, volume, position: v.fromArray(at).applyQuaternion(rotation).toArray(), rotation: q.toArray() });
  const half = size.map((x) => Math.max(x / 2, thin)), from = local.map((p) => p.map((x, k) => x - centre[k]));
  const box = () => out({ shape: 'box', halfExtents: half }, centre, rotation, 8 * half[0] * half[1] * half[2]);
  if (size.some((x) => x < thin)) return box();
  if (near(size[0], size[1]) && near(size[1], size[2]) && from.every((p) => near(Math.hypot(...p), longest / 2, 0.04)) && local.length > 14) {
    return out({ shape: 'sphere', radius: longest / 2 }, centre, rotation, Math.PI * longest ** 3 / 6);
  }
  for (let k = 0; k < 3 && local.length > 12; k++) {
    const a = (k + 1) % 3, b = (k + 2) % 3, r = size[a] / 2;
    if (near(size[a], size[b]) && from.every((p) => near(Math.hypot(p[a], p[b]), r, 0.04) && near(Math.abs(p[k]), size[k] / 2))) {
      const align = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().setComponent(k, 1));
      return out({ shape: 'cylinder', radius: r, halfHeight: size[k] / 2 }, centre, rotation.clone().multiply(align), Math.PI * r * r * size[k]);
    }
  }
  const hull = hullPolytope(extremePoints(local, MODEL_DROP_LIMITS.hullPoints));
  if (!hull) return box();
  const { volume, centroid } = polytopeMass(hull);
  if (volume > 0.97 * size[0] * size[1] * size[2]) return box();
  return out({ shape: 'convexHull', points: hull.verts.map((p) => p.map((x, k) => x - centroid[k])) }, centroid, rotation, volume);
}

const pose = (b) => new THREE.Matrix4().compose(new THREE.Vector3(...b.position), new THREE.Quaternion(...b.rotation), new THREE.Vector3(1, 1, 1));

function bodyOf(id, name, roots, options) {
  const single = roots.length === 1 ? roots[0].getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  const { volume, ...fit } = fitShape(worldPoints(roots), single);
  const body = { id, name, mode: 'dynamic', ...fit, mass: Math.max(0.01, Math.min(1e5, volume * 500)),
    friction: options.friction, restitution: options.bounce, linearDamping: 0.02, angularDamping: 0.3 };
  const inverse = pose(body).invert();
  body.visuals = roots.map((o) => ({ uuid: o.uuid, name: o.name, local: inverse.clone().multiply(o.matrixWorld).toArray(), parentInverse: o.parent.matrixWorld.clone().invert().toArray() }));
  return body;
}

/** Physics scene for the current model. The rest pose is untouched; only the bodies start lifted and tilted. */
export function modelPhysicsScene(viewport, args = {}) {
  if (!viewport?.modelRoot) throw Error('Build or open a model first.');
  if (viewport.animationPlaying) throw Error('Stop the animation first.');
  if (viewport.riggedMeshes?.size) throw Error('Physics needs a model without a rig.');
  const mode = args.mode ?? 'whole';
  if (!DROP_MODES.includes(mode)) throw new RangeError(`mode must be one of ${DROP_MODES.join(', ')}.`);
  viewport.modelRoot.updateMatrixWorld(true);
  const all = units(viewport);
  if (!all.length) throw Error('There is no visible model to drop.');
  let falling = all;
  if (mode === 'selected') {
    let pick = viewport.selectedObject;
    while (pick && !all.includes(pick)) pick = pick.parent;
    if (!pick) throw Error('Select a part first.');
    falling = [pick];
  }
  if (mode === 'parts' && all.length > MODEL_DROP_LIMITS.bodies) throw Error(`This model has ${all.length} parts. Physics takes ${MODEL_DROP_LIMITS.bodies}; drop the whole model or one part.`);
  const options = { friction: number(args.friction, 0, 2, 'friction', 0.6), bounce: number(args.bounce, 0, 1, 'bounce', 0.1) };
  const bounds = new THREE.Box3().setFromPoints(worldPoints(all).map((p) => new THREE.Vector3(...p))), size = bounds.getSize(new THREE.Vector3());
  const names = new Set();
  const unique = (name) => { const base = (name || 'part').slice(0, 100); let id = base; for (let i = 2; names.has(id) || id === 'floor'; i++) id = `${base} ${i}`; names.add(id); return id; };
  const groups = mode === 'whole' ? [all] : falling.map((o) => [o]);
  const bodies = groups.map((roots) => { const id = unique(mode === 'whole' && all.length > 1 ? 'Model' : roots[0].name); return bodyOf(id, id, roots, options); });
  // Parts that already sit inside each other would burst apart, so those pairs ignore each other.
  const placed = bodies.map((b) => place(b));
  bodies.forEach((a, i) => {
    const limit = Math.min(...placed[i].max.map((x, k) => x - placed[i].min[k])) * 0.02;
    const ignore = bodies.filter((b, j) => j > i && contactsBetween(placed[i], placed[j]).some((c) => c.depth > limit)).map((b) => b.id);
    if (ignore.length) a.ignore = ignore;
  });
  const reach = Math.max(size.x, size.y, size.z);
  const lift = number(args.lift, 0, 1000, 'lift', reach * 0.25), tilt = number(args.tilt, -90, 90, 'tilt', 0) * Math.PI / 180;
  const middle = bounds.getCenter(new THREE.Vector3()), lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0.6, 0, 0.8), tilt), v = new THREE.Vector3();
  const about = mode === 'selected' ? new THREE.Vector3(...bodies[0].position) : middle;
  for (const b of bodies) {
    b.position = v.set(...b.position).sub(about).applyQuaternion(lean).add(about).toArray();
    b.rotation = lean.clone().multiply(new THREE.Quaternion(...b.rotation)).toArray();
  }
  const floor = number(args.floor, -1e5, 1e5, 'floor', bounds.min.y);
  // Lift so the lowest tilted corner starts that far above the floor (or, for one part, above where it sits).
  const low = Math.min(...bodies.map((b) => place({ ...b }).min[1]));
  const rest = mode === 'selected' ? low : floor;
  for (const b of bodies) b.position[1] += rest + lift - low;
  const burst = number(args.burst, 0, 1, 'burst', 0) * Math.sqrt(9.81 * reach);
  if (burst) for (const b of bodies) { // away from a point low in the model, so pieces fly out and up
    v.set(b.position[0] - middle.x, b.position[1] - rest - lift + reach * 0.15, b.position[2] - middle.z).normalize().multiplyScalar(burst);
    b.linearVelocity = v.toArray();
    b.angularVelocity = [v.z, 0, -v.x].map((x) => 3 * x / reach);
  }
  const width = Math.max(reach * 20, 10);
  const still = mode === 'selected' ? all.filter((o) => o !== falling[0]).map((o) => { const id = unique(o.name); return { id, name: id, mode: 'static', shape: 'triangleMesh', mass: 1, position: [0, 0, 0], rotation: [0, 0, 0, 1], friction: options.friction, restitution: options.bounce, surfaceOf: { uuid: o.uuid, name: o.name } }; }) : [];
  return createPhysicsScene({ bodies: [
    { id: 'floor', name: 'floor', mode: 'static', shape: 'box', size: [width * 2, width, width * 2], position: [middle.x, floor - width / 2, middle.z], mass: 1, friction: options.friction, restitution: options.bounce },
    ...still, ...bodies] });
}

/** World-space triangles of every visible part, for simulations. */
export function readModel(viewport, { posed = false } = {}) {
  if (!viewport?.modelRoot) throw Error('Build or open a model first.');
  if (viewport.animationPlaying) throw Error('Stop the animation first.');
  if (viewport.sculptStroke) throw Error('Finish the stroke first.');
  // posed: a rigged model counts as a still shape in its current pose.
  if (!posed && viewport.riggedMeshes?.size) throw Error('Physics needs a model without a rig.');
  viewport.modelRoot.updateMatrixWorld(true);
  const parts = [], bounds = new THREE.Box3(), p = new THREE.Vector3();
  let picked = viewport.selectedObject, points = 0;
  const under = (o) => { for (; o; o = o.parent) if (o === picked) return true; return false; };
  viewport.modelRoot.traverseVisible((mesh) => {
    const at = isShape(mesh) && mesh.geometry?.getAttribute('position');
    if (!at?.count) return;
    if (mesh.isInstancedMesh || !posed && (mesh.isSkinnedMesh || mesh.morphTargetInfluences?.length)) throw Error('Physics needs plain meshes. Bake or remove the rig first.');
    if ((points += at.count) > MODEL_DROP_LIMITS.vertices) throw Error('This model has too many points for physics. Reduce it first.');
    const positions = new Float32Array(at.count * 3), index = mesh.geometry.index, indices = Uint32Array.from({ length: index?.count ?? at.count }, (_, i) => index ? index.getX(i) : i);
    for (let i = 0; i < at.count; i++) { mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(positions, 3 * i); bounds.expandByPoint(p); }
    if (mesh.matrixWorld.determinant() < 0) for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
    parts.push({ mesh, positions, indices, selected: Boolean(picked) && under(mesh) });
  });
  if (!parts.length) throw Error('There is no visible model.');
  return { parts, bounds };
}

const findObject = (viewport, { uuid }) => viewport?.modelRoot?.getObjectByProperty?.('uuid', uuid) ?? null;

/** World-space triangles of a still part, read from the live model instead of being copied into the scene document. */
export function modelSurface(viewport, body) {
  const root = findObject(viewport, body.surfaceOf ?? {});
  if (!root) return null;
  root.updateWorldMatrix(true, true);
  const positions = [], indices = [], p = new THREE.Vector3();
  root.traverseVisible((o) => {
    if (!isShape(o)) return;
    const at = o.geometry.getAttribute('position'), index = o.geometry.index, base = positions.length / 3, flip = o.matrixWorld.determinant() < 0;
    for (let i = 0; i < at.count; i++) positions.push(...p.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld).toArray());
    const count = index ? index.count : at.count, id = (i) => base + (index ? index.getX(i) : i);
    for (let i = 0; i + 2 < count; i += 3) indices.push(id(i), id(flip ? i + 2 : i + 1), id(flip ? i + 1 : i + 2));
  });
  if (!indices.length || indices.length > 3 * NARROW_LIMITS.meshTriangles) return null;
  return { positions, indices };
}

/** Local transform of one visual for a body pose. */
export function visualTransform(visual, body) {
  const m = new THREE.Matrix4().fromArray(visual.parentInverse).multiply(pose(body)).multiply(new THREE.Matrix4().fromArray(visual.local));
  const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
  m.decompose(position, quaternion, scale);
  return { position, quaternion, scale };
}

const save = (o) => ({ position: o.position.clone(), quaternion: o.quaternion.clone(), scale: o.scale.clone() });
const load = (o, t) => { o.position.copy(t.position); o.quaternion.copy(t.quaternion); o.scale.copy(t.scale); o.updateMatrixWorld(true); };
const equal = (o, t) => o.position.distanceTo(t.position) < 1e-6 && Math.abs(o.quaternion.dot(t.quaternion)) > 1 - 1e-9 && o.scale.distanceTo(t.scale) < 1e-6;

/** Shows body poses on the model and remembers where every part really belongs. */
export function createModelPoser(getViewport) {
  const parts = new Map(); // object -> {home, shown}
  let parked = false;
  const restore = (o, { home, shown }) => { if (equal(o, shown)) load(o, home); parts.delete(o); }; // a part moved by hand stays put
  return {
    get active() { return parts.size > 0; },
    show(bodies) {
      if (parked) return;
      const viewport = getViewport(), used = new Set();
      let moved = false;
      for (const body of bodies ?? []) for (const visual of body.visuals ?? []) {
        const o = findObject(viewport, visual);
        if (!o) continue;
        used.add(o); moved = true;
        const kept = parts.get(o), next = visualTransform(visual, body);
        parts.set(o, { home: kept?.home ?? save(o), shown: next });
        load(o, next);
      }
      for (const [o, entry] of [...parts]) if (!used.has(o)) { restore(o, entry); moved = true; }
      if (moved) { viewport?.selectionBox?.update?.(); viewport?.requestRender?.(); }
    },
    /** Hold every part at home while a save reads the model; returns the function that resumes. */
    park() {
      if (!parts.size || parked) return () => {};
      const shown = [...parts].filter(([o, entry]) => equal(o, entry.shown));
      for (const [o, { home }] of shown) load(o, home);
      parked = true;
      return () => { parked = false; for (const [o, entry] of shown) if (equal(o, entry.home)) load(o, entry.shown); getViewport()?.requestRender?.(); };
    },
    putBack() { for (const [o, entry] of [...parts]) restore(o, entry); getViewport()?.selectionBox?.update?.(); getViewport()?.requestRender?.(); },
    /** Make the shown poses real edits, one undo step a part. */
    keep() {
      const viewport = getViewport(), done = [...parts];
      let steps = 0;
      for (const [o, { home, shown }] of done) {
        if (!equal(o, shown)) continue;
        load(o, home);
        viewport.commitPose(o, () => load(o, shown));
        steps++;
      }
      parts.clear();
      viewport.selectionBox?.update?.();
      viewport.requestRender?.();
      return steps;
    }
  };
}
