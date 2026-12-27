import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { surface } from '../app/src/main/assets/js/quality.mjs';
import { prepareRepair, swapQuality } from '../app/src/main/assets/js/quality-edit.mjs';
import { repairGeometry, repairedCopy } from '../app/src/main/assets/js/quality-repair.mjs';
import { topology, bend } from '../app/src/main/assets/js/quality-topology.mjs';
import { regions } from '../app/src/main/assets/js/regions.mjs';
import { mergeGeometries } from '../app/src/main/assets/vendor/three/examples/jsm/utils/BufferGeometryUtils.js';

const flipFaces = (g, pick) => {
  for (let i = 0; i < g.index.count; i += 3)
    if (pick(i / 3)) {
      const a = g.index.getX(i + 1);
      g.index.setX(i + 1, g.index.getX(i + 2));
      g.index.setX(i + 2, a);
    }
  return g;
};
const volume = (g) => {
  let n = 0;
  const p = g.attributes.position,
    v = [0, 1, 2].map(() => new T.Vector3());
  for (let i = 0; i < g.index.count; i += 3) {
    v.forEach((x, j) => x.fromBufferAttribute(p, g.index.getX(i + j)));
    n += v[0].dot(v[1].clone().cross(v[2])) / 6;
  }
  return n;
};
const box = (x = 0, s = 1) => new T.BoxGeometry(s, s, s).translate(x, 0, 0);

test('clean meshes, openings, UV seams and touching shells stay untouched', () => {
  const plane = new T.PlaneGeometry(1, 1, 3, 3),
    tube = new T.CylinderGeometry(1, 1, 2, 12, 2, true),
    touching = mergeGeometries([box(0), box(1)]);
  for (const g of [box(), plane, tube, touching, new T.SphereGeometry(1, 12, 8)]) {
    const r = repairGeometry(g),
      left = { ...r.report.done, collapsedRemoved: 0 };
    assert.ok(!Object.values(left).some(Boolean), JSON.stringify(r.report));
    assert.equal(r.report.before.openEdges, r.report.after.openEdges);
  }
  assert.ok(repairGeometry(tube).report.after.openEdges === 24);
});
test('mixed winding, duplicates, collapsed faces and bad normals repair without moving data', () => {
  const g = flipFaces(box(), (i) => i === 2 || i === 5);
  g.setIndex([...g.index.array, ...g.index.array.slice(0, 3), 4, 4, 5]);
  g.clearGroups();
  g.attributes.normal.setXYZ(0, 0, 0, 0);
  const before = Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => [k, a.array.slice()])),
    index = g.index.array.slice(),
    r = repairGeometry(g),
    fixed = repairedCopy(g, r);
  assert.deepEqual([r.report.done.duplicatesRemoved, r.report.done.collapsedRemoved, r.report.done.facesFlipped], [1, 1, 2]);
  assert.ok(Math.abs(volume(fixed) - 1) < 1e-6);
  const s = surface(new T.Mesh(fixed));
  for (const k of ['winding', 'inverted', 'degenerate', 'nonmanifold', 'crossings', 'coplanar']) assert.equal(s[k].length, 0, k);
  for (const k in before) assert.deepEqual(g.attributes[k].array, before[k]);
  assert.deepEqual(g.index.array, index);
  assert.deepEqual(fixed.attributes.uv.array, before.uv);
  assert.equal(repairGeometry(fixed).changed, false);
});
test('inside-out shell turns outward while an inner cavity wall is kept', () => {
  const all = () => true,
    inside = repairedCopy(...((g) => [g, repairGeometry(g)])(flipFaces(box(), all)));
  assert.ok(volume(inside) > 0.99);
  const hollow = mergeGeometries([box(0, 2), flipFaces(box(), all)]),
    r = repairGeometry(hollow);
  assert.equal(r.report.done.facesFlipped, 0);
  assert.equal(r.report.kept.cavities, 1);
});
test('only identical cracked vertices weld and material groups survive', () => {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0.5, 1], 2));
  g.setIndex([0, 1, 2, 3, 4, 5]);
  g.addGroup(0, 3, 4);
  g.addGroup(3, 3, 7);
  const r = repairGeometry(g);
  assert.equal(r.report.done.verticesWelded, 1);
  assert.deepEqual([...r.index.array], [0, 1, 2, 1, 4, 5]);
  assert.deepEqual(r.groups.map((x) => [x.start, x.count, x.materialIndex]), [[0, 3, 4], [3, 3, 7]]);
});
test('coplanar overlap is found, neighbours and parallel sheets are not', () => {
  const g = mergeGeometries([new T.PlaneGeometry(1, 1), new T.PlaneGeometry(1, 1).translate(0.3, 0.2, 0)]);
  assert.ok(surface(new T.Mesh(g)).coplanar.length > 0);
  for (const clean of [new T.PlaneGeometry(2, 2, 6, 6).rotateX(0.7).rotateY(0.4), mergeGeometries([new T.PlaneGeometry(1, 1), new T.PlaneGeometry(1, 1).translate(0, 0, 0.01)])])
    assert.equal(surface(new T.Mesh(clean)).coplanar.length, 0);
});
test('repair is one edit with undo and redo, and a changed mesh makes the preview stale', () => {
  const mesh = new T.Mesh(flipFaces(box(), (i) => i === 2)),
    modelRoot = new T.Group().add(mesh),
    v = { selectedObject: mesh, modelRoot, componentMode: 'object', editHistory: [], trimEditHistory() {}, onEditChange() {}, describeEditState() {} },
    index = [...mesh.geometry.index.array];
  const plan = prepareRepair(v);
  assert.deepEqual([...mesh.geometry.index.array], index);
  plan.apply();
  const fixed = [...mesh.geometry.index.array];
  assert.notDeepEqual(fixed, index);
  assert.equal(v.editHistory.length, 1);
  const redo = swapQuality(v, v.editHistory.pop());
  assert.deepEqual([...mesh.geometry.index.array], index);
  swapQuality(v, redo);
  assert.deepEqual([...mesh.geometry.index.array], fixed);
  swapQuality(v, swapQuality(v, redo));
  const g = mesh.geometry;
  g.setIndex(index);
  const late = prepareRepair(v);
  const x = g.attributes.position.getX(0);
  g.attributes.position.setX(0, x + 1);
  assert.throws(() => late.apply(), /Stale/);
  g.attributes.position.setX(0, x);
  g.attributes.position.needsUpdate = true;
  assert.throws(() => late.apply(), /Stale/);
});

function arm(rings) {
  const g = new T.CylinderGeometry(0.2, 0.2, 2, 12, rings, true),
    p = g.attributes.position,
    index = [],
    weight = [];
  for (let i = 0; i < p.count; i++) {
    const w = T.MathUtils.clamp(0.5 - p.getY(i) / 0.8, 0, 1);
    index.push(0, 1, 0, 0);
    weight.push(1 - w, w, 0, 0);
  }
  g.setAttribute('skinIndex', new T.Uint16BufferAttribute(index, 4));
  g.setAttribute('skinWeight', new T.Float32BufferAttribute(weight, 4));
  const m = new T.SkinnedMesh(g),
    a = new T.Bone(),
    b = new T.Bone();
  a.name = 'UpperArm';
  b.name = 'LowerArm';
  a.position.y = 1;
  b.position.y = -1;
  a.add(b);
  m.add(a);
  m.updateMatrixWorld(true);
  m.bind(new T.Skeleton([a, b]));
  return m;
}
test('joint loops are counted and a bent arm reports its elbow without moving the rig', () => {
  const m = arm(20),
    t = topology(m),
    joint = t.joints.find((j) => j.joint === 'LowerArm');
  assert.equal(t.basis, 'quads');
  assert.equal(t.poles.length, 0);
  assert.equal(joint.loops.length, 7);
  assert.ok(joint.loops.every((l) => l.length === 12));
  assert.match(topology(arm(4)).joints[0].advice, /Fewer than 3/);
  const rest = m.skeleton.bones[1].quaternion.toArray(),
    b = bend(m, 'Elbow bend');
  assert.equal(b.collapseSamples.length, Math.min(16, b.collapsedFaces));
  assert.ok(b.stretchedEdges > 0 && b.compressedEdges > 0, JSON.stringify([b.stretchedEdges, b.compressedEdges]));
  assert.deepEqual(m.skeleton.bones[1].quaternion.toArray(), rest);
  assert.throws(() => bend(m, 'Neck turn'), /no bones/);
});
test('poles are found on a quad mesh', () => {
  const t = topology(new T.Mesh(new T.BoxGeometry(1, 1, 1, 4, 4, 4)));
  assert.equal(t.poles.length, 8);
  assert.ok(t.poles.every((x) => x.edges === 3));
});
test('rigs named the way Sculta names them bend at the right joint, whatever the bone roll', () => {
  const m = arm(20),
    [a, b] = m.skeleton.bones,
    tip = new T.Vector3(0, -1, 0);
  a.name = 'shoulderL';
  b.name = 'elbowL';
  // The same arm with its bones rolled a quarter turn must bend to the same place.
  const bent = () => {
    const r = bend(m, 'Elbow bend');
    let low = 0;
    r.rest.forEach((p, i) => p.y < r.rest[low].y && (low = i));
    return r.posed[low].z - r.rest[low].z;
  };
  const straight = bent();
  assert.ok(straight > 0.5, String(straight));
  a.quaternion.setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);
  m.updateMatrixWorld(true);
  m.skeleton.calculateInverses();
  assert.ok(Math.abs(bent() - straight) < 1e-5);
});
test('protected regions are never flipped and never renumbered', () => {
  const g = flipFaces(box(), (i) => i === 2),
    guard = (hidden) => regions.set(g, { ids: new Uint32Array(12).map((_, i) => i), selected: 0, only: false, hidden: new Set(hidden) });
  guard([2]);
  const r = repairGeometry(g);
  assert.equal(r.report.done.facesFlipped, 0);
  assert.ok(r.report.kept.locked > 0);
  g.setIndex([...g.index.array, ...g.index.array.slice(0, 3)]);
  g.clearGroups();
  guard([]);
  assert.throws(() => repairGeometry(g), /face regions/);
});

test('coincident faces retain distinct UV and morph data across rotated corners', () => {
  const g = mergeGeometries([box().toNonIndexed(), box().toNonIndexed()]);
  g.setIndex([...Array.from({ length: 36 }, (_, i) => i), 37, 38, 36]);
  assert.equal(repairGeometry(g).report.done.duplicatesRemoved, 1);
  g.attributes.uv.setX(36, 0.25);
  assert.throws(() => repairGeometry(g), /different vertex data/);
  g.attributes.uv.copyAt(36, g.attributes.uv, 0);
  g.morphAttributes.position = [g.attributes.position.clone()];
  g.morphAttributes.position[0].setZ(37, 1);
  assert.throws(() => repairGeometry(g), /different vertex data/);
});

test('triangle joint influence crossing follows the elbow without claiming quad loops', () => {
  const m = arm(19), g = m.geometry;
  m.skeleton.bones[0].position.x = 2;
  m.updateMatrixWorld(true);
  g.setIndex(Array.from(g.index.array).filter((_, i) => Math.floor(i / 6) % 19 === 9 || i % 6 < 3));
  const t = topology(m);
  assert.equal(t.basis, 'triangles');
  const j = t.joints[0];
  assert.equal(j.loops.length, 0);
  assert.equal(j.transition.length, 24);
  for (const [a, b] of j.transition) {
    assert.ok(Math.abs(a.y) < 1e-6 && Math.abs(b.y) < 1e-6);
    assert.ok(a.distanceTo(b) > 0);
    assert.ok(a.x > 1.7 && b.x > 1.7);
  }
});

test('MCP applies only the exact reviewed mesh and refuses a new selection', async () => {
  const { tools } = await import('../app/src/main/assets/js/ai-inspect.mjs');
  const root = new T.Group(), mesh = new T.Mesh(flipFaces(box(), i => i === 0));
  const other = new T.Mesh(mesh.geometry.clone());
  root.add(mesh, other);
  const v = { componentMode: 'object', modelRoot: root, selectedObject: mesh, editHistory: [], trimEditHistory() {}, onEditChange() {}, describeEditState() {} };
  const run = name => tools.find(t => t.name === 'ai_inspect_repair_' + name).run({view:()=>v}, {}, () => {});
  assert.ok((await run('plan')).changed);
  v.selectedObject = other;
  await assert.rejects(run('apply'), /Stale/);
  assert.equal(v.editHistory.length, 0);
});
