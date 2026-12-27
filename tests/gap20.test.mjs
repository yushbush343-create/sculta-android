import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {
  surface,
  weights,
  fit,
  stress,
  animation,
  compare,
  summary,
  guardStep,
  checkpoint,
  recover,
} from '../app/src/main/assets/js/quality.mjs';
function mesh() {
  const g = new T.BufferGeometry();
  g.setAttribute(
    'position',
    new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0.2, 0.2, -1, 0.2, 0.2, 1, 0.4, 0.2, 0], 3),
  );
  g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0], 2));
  return new T.Mesh(g);
}
test('crossing faces and mirrored overlaps located without UV mutation', () => {
  const m = mesh(),
    before = m.geometry.attributes.uv.array.slice(),
    r = surface(m);
  assert.deepEqual(r.crossings, [[0, 1]]);
  assert.deepEqual(r.overlaps, [[0, 1]]);
  assert.deepEqual(r.mirrored, [1]);
  assert.deepEqual(m.geometry.attributes.uv.array, before);
  m.geometry.setIndex([0, 1, 2, 0, 1, 3, 0, 1, 4, 1, 1, 2]);
  const bad = surface(m);
  assert.ok(bad.nonmanifold.includes('0:1'));
  assert.deepEqual(bad.degenerate, [3]);
});
test('crossed arms transfer respects locks, region and selection', () => {
  const data = {
    weights: [0.25, 0.25, 0, 0],
    indices: [0, 1, 2, 3],
    bones: ['Spine', 'RightArm', 'LeftArm', 'LeftHand'],
    region: 'left',
    locks: [0],
  };
  const r = weights(data);
  assert.deepEqual(r.after, [0.25, 0, 0.75, 0]);
  assert.equal(r.sum, 0.5);
  assert.deepEqual(r.wrong, [1]);
  assert.throws(() => weights({ ...data, locks: [1] }));
  assert.throws(() => weights({ ...data, region: 'other' }));
});
test('local fit moves through surface only for selected points', () => {
  const body = mesh();
  body.geometry.setIndex([0, 1, 2]);
  const coat = mesh();
  const r = fit(coat, body, [3], 0.05, 2);
  assert.ok(Math.abs(r.after[11] - 0.05) < 1e-6);
  assert.equal(r.after[14], 1);
  assert.equal(coat.geometry.attributes.position.getZ(3), -1);
  assert.ok(r.residual < 1e-6);
});
test('timeline detects antipodes without reporting a false rotation cut', () => {
  const root = mesh();
  root.name = 'Foot';
  const tracks = [
    new T.QuaternionKeyframeTrack('Foot.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, -1]),
    new T.VectorKeyframeTrack('Absent.position', [0, 1], [0, 0, 0, 1, 0, 0]),
  ];
  const r = animation(root, [new T.AnimationClip('test', 1, tracks)]);
  assert.ok(r.some((i) => i.issue === 'flip'));
  assert.ok(r.some((i) => i.issue === 'target'));
  assert.ok(!r.some((i) => i.issue === 'loop' && i.track.startsWith('Foot')));
});
test('reimport loses UV and transform, blockers override aggregate', () => {
  const a = mesh(),
    b = mesh();
  b.position.x = 1;
  b.geometry.deleteAttribute('uv');
  const c = compare(a, b);
  assert.equal(c.uv, 'omitted');
  assert.equal(c.transforms, 'changed');
  assert.equal(c.motion, 'unverified');
  assert.equal(
    summary([
      { name: 'a', errors: ['x'] },
      { name: 'b', errors: [] },
    ]).score,
    null,
  );
});
test('bad physics step restores snapshot', () => {
  let x = 0;
  const w = {
    snapshot: () => ({ bodies: [{ position: [x, 0, 0] }] }),
    restore: (s) => (x = s.bodies[0].position[0]),
    step: () => (x = NaN),
  };
  assert.throws(() => guardStep(w, 0.01));
  assert.equal(x, 0);
});
test('interrupted project write recovers intact previous revision', async () => {
  const db = new Map();
  await checkpoint(db, 'one');
  await checkpoint(db, 'two');
  db.set('current', '{');
  assert.equal(await recover(db), 'one');
  db.set('previous', '{}');
  await assert.rejects(recover(db));
});
test('pose probe preserves rest transform and reports stretching vertices and collisions', () => {
  const m = mesh(),
    p = m.geometry.attributes.position;
  const sk = new T.SkinnedMesh(m.geometry, m.material);
  const root = new T.Bone(),
    arm = new T.Bone();
  root.name = 'Centre';
  arm.name = 'LeftForeArm';
  root.add(arm);
  sk.add(root);
  m.geometry.setAttribute(
    'skinIndex',
    new T.Uint16BufferAttribute(
      Array.from({ length: p.count }, (_, i) => [i === 2 ? 1 : 0, 0, 0, 0]).flat(),
      4,
    ),
  );
  m.geometry.setAttribute(
    'skinWeight',
    new T.Float32BufferAttribute(Array.from({ length: p.count }, () => [1, 0, 0, 0]).flat(), 4),
  );
  sk.bind(new T.Skeleton([root, arm]));
  const before = arm.quaternion.toArray(),
    result = stress(sk);
  assert.equal(result.length, 6);
  assert.equal(result.filter((x) => x.untested).length, 5);
  assert.equal(result[2].vertices.length, 2);
  assert.deepEqual(arm.quaternion.toArray(), before);
  assert.ok(Number.isFinite(result[2].penetration));
});
test('UV mismatch on same channels cannot pass as preserved', () => {
  const a = mesh(),
    b = mesh();
  b.geometry.attributes.uv.setX(1, 0.4);
  assert.equal(compare(a, b).uv, 'changed');
});
test('tunneling rollback respects ignored collision groups and cache budget', () => {
  let x = -1;
  const w = {
    snapshot: () => ({
      bodies: [
        { position: [x, 0, 0], group: 1, mask: 1 },
        { mode: 'static', shape: 'box', position: [0, 0, 0], halfExtents: [0.1, 1, 1], group: 1, mask: 1 },
      ],
    }),
    restore: (s) => (x = s.bodies[0].position[0]),
    step: () => (x = 1),
  };
  assert.throws(() => guardStep(w, 0.1), /tunneling/);
  assert.equal(x, -1);
  assert.throws(() => guardStep(w, 0.1, { cacheBytes: 2048, limit: 1024 }));
  assert.equal(x, -1);
  const snap = w.snapshot;
  w.snapshot = () => {
    const s = snap();
    s.bodies[0].mask = 0;
    return s;
  };
  guardStep(w, 0.1);
  assert.equal(x, 1);
});
import { prepare, swapQuality } from '../app/src/main/assets/js/quality-edit.mjs';
test('wrong-side nearest donor is excluded and exact weights survive history', () => {
  const obj = mesh(),
    g = obj.geometry,
    root = new T.Group();
  root.add(obj);
  obj.skeleton = {
    bones: ['Spine', 'RightArm', 'LeftArm', 'LeftHand'].map((name) => ({ name, userData: {} })),
  };
  const j = [0, 1, 3, 2];
  g.setAttribute('skinIndex', new T.Uint16BufferAttribute(Array(6).fill(j).flat(), 4));
  const w = new T.Float32BufferAttribute(
    [[0.25, 0.75, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1], ...[3, 4, 5].map(() => [0, 1, 0, 0])].flat(),
    4,
  );
  g.setAttribute('skinWeight', w);
  const v = {
    selectedObject: obj,
    modelRoot: root,
    editHistory: [],
    trimEditHistory() {},
    describeEditState() {},
    onEditChange() {},
  };
  const plan = prepare(v, { type: 'weight', selection: '0', region: 'left', locks: '0' });
  assert.equal(plan.report.examples[0].regional, 2);
  assert.notEqual(plan.report.examples[0].nearest, 2);
  plan.apply();
  assert.deepEqual([...w.array.slice(0, 4)], [0.25, 0, 0, 0.75]);
  const redo = swapQuality(v, v.editHistory.pop());
  assert.deepEqual([...w.array.slice(0, 4)], [0.25, 0.75, 0, 0]);
  swapQuality(v, redo);
  assert.deepEqual([...w.array.slice(0, 4)], [0.25, 0, 0, 0.75]);
});
test('duplicate root channels and texture border risks are explicit', () => {
  const m = mesh();
  m.name = 'Root';
  m.material.map = new T.Texture({ width: 256, height: 256 });
  const t = new T.VectorKeyframeTrack('Root.position', [0, 1], [0, 0, 0, 1, 0, 0]);
  assert.ok(
    animation(m, [new T.AnimationClip('Walk', 1, [t, t.clone()])]).some(
      (r) => r.issue === 'duplicate root channel',
    ),
  );
  assert.equal(surface(m).borderRisk.length, 2);
});
test('factory flange split normal seam is contact, not a crossing', () => {
  const m = mesh(),
    a = [-0.01, -0.004, -1.22464679e-18],
    b = [-0.009807853, -0.004, -0.0019509032];
  m.geometry.attributes.position.array.set([
    -0.02550559,
    -0.004,
    -0.010333289,
    ...b,
    ...a,
    ...a,
    ...b,
    -0.009807853,
    0.004,
    -0.0019509032,
  ]);
  assert.deepEqual(surface(m).crossings, []);
});
import * as QA from '../app/src/main/assets/js/quality.mjs';
test('world foot drift under parent motion is detected without changing the authored pose', () => {
  const root = new T.Group(),
    foot = new T.Bone();
  root.name = 'Hips';
  foot.name = 'LeftFoot';
  root.add(foot);
  root.position.x = 4;
  const move = new T.VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, 0.3, 0, 0]);
  const walk = new T.AnimationClip('Walk', 1, [move]);
  const issue = animation(root, [walk]).find((x) => x.issue === 'world contact drift');
  assert.equal(issue?.track, 'LeftFoot');
  assert.ok(Math.abs(issue.distance - 0.3) < 1e-5);
  assert.equal(root.position.x, 4);
  const plant = new T.VectorKeyframeTrack('LeftFoot.position', [0, 1], [0, 0, 0, -0.3, 0, 0]);
  const stable = animation(root, [new T.AnimationClip('Planted', 1, [move, plant])]);
  assert.ok(!stable.some((x) => x.issue.includes('drift') || x.issue.includes('slide')));
});
test('asset comparison ignores order, detects vertex edits at constant count and reports partial coverage', () => {
  const root = new T.Group(),
    a = mesh(),
    b = mesh();
  a.name = 'A';
  b.name = 'B';
  root.add(a, b);
  const first = QA.inventory(root, true);
  root.children.reverse();
  assert.deepEqual(QA.assetChanges(first, QA.inventory(root, true)), []);
  a.geometry.attributes.position.setX(0, 0.5);
  const changes = QA.assetChanges(first, QA.inventory(root, true));
  assert.equal(changes.length, 1);
  assert.equal(changes[0].name, 'A');
  assert.ok(changes[0].fields.includes('geometryFingerprint'));
  assert.equal(
    summary([
      { name: 'surface', partial: true },
      { name: 'Studio', untested: true },
    ]).confidence,
    'limited',
  );
});
test('six coordinated probes drive both halves of the gait cycle and restore every joint', () => {
  const g = mesh().geometry,
    sk = new T.SkinnedMesh(g, new T.MeshBasicMaterial());
  const bones = [
    'LeftUpperLeg',
    'RightUpperLeg',
    'LeftLowerLeg',
    'RightLowerLeg',
    'LeftUpperArm',
    'LeftForeArm',
    'LeftHand',
    'Neck',
  ].map((name) => {
    const b = new T.Bone();
    b.name = name;
    sk.add(b);
    return b;
  });
  g.setAttribute(
    'skinIndex',
    new T.Uint16BufferAttribute(Array.from({ length: 6 }, (_, i) => [i, 0, 0, 0]).flat(), 4),
  );
  g.setAttribute(
    'skinWeight',
    new T.Float32BufferAttribute(Array.from({ length: 6 }, () => [1, 0, 0, 0]).flat(), 4),
  );
  sk.bind(new T.Skeleton(bones));
  const result = stress(sk);
  assert.ok(result.every((r) => r.vertices.length === 2 && Number.isFinite(r.penetration)));
  assert.ok(result[0].drivers.includes('LeftLowerLeg'));
  assert.deepEqual(
    result[5].samples.map((x) => x.frame),
    [0, 15, 30],
  );
  assert.notDeepEqual(result[5].samples[0].angles, result[5].samples[1].angles);
  assert.ok(bones.every((b) => b.quaternion.w === 1 && b.rotation.x === 0));
});

test('Sculta compact limb names filter wrong influences without guessing neutral suffixes', () => {
  const data = {
    weights: [0.25, 0.75, 0, 0], indices: [0, 1, 2, 3],
    bones: ['shoulder', 'elbowHalfR', 'forearmTwistL', 'index1L'], region: 'left', locks: [0],
  };
  assert.deepEqual(weights(data).after, [0.25, 0, 0.75, 0]);
  assert.throws(() => weights({ ...data, locks: [1] }), /locked/);
  assert.deepEqual(weights({ ...data, weights: [0, 0, 0, 0], bones: ['root', 'elbowR', 'handR', 'index1L'] }).after, [0, 0, 0, 1]);
});

test('fit reports skipped penetration and measures stored seam movement', () => {
  const body = mesh(), coat = mesh();
  body.geometry.setIndex([0, 1, 2]);
  const p = coat.geometry.attributes.position;
  p.setXYZ(0, 0.25, 0.25, -0.125);
  p.copyAt(1, p, 0);
  const r = fit(coat, body, [0, 1, 3], 0.025, 0.5);
  assert.equal(r.changes.length, 2);
  assert.equal(r.residual, 1.025);
  assert.equal(r.skippedDepth, 1);
  assert.equal(r.seams.movedGroups, 1);
  assert.ok(Math.abs(r.seams.maxMovement - 0.15) < 1e-6);
  assert.equal(r.seams.maxSeparation, 0);
});

test('UV inspection isolates channels and identifies two-texel chart gaps without editing mirrors', async () => {
  const { inspectUV } = await import('../app/src/main/assets/js/quality.mjs');
  const m = mesh(), g = m.geometry;
  g.setIndex([0, 1, 2, 3, 4, 5]);
  const uv = new T.Float32BufferAttribute([.2,.2,.4,.2,.2,.4,.41,.2,.41,.4,.61,.2], 2);
  g.setAttribute('uv2', uv);
  m.material.normalMap = new T.Texture({ width: 128, height: 128 });
  m.material.normalMap.channel = 2;
  const before = uv.array.slice();
  const r = inspectUV(m, 2);
  assert.deepEqual(r.mirrored, [1]);
  assert.deepEqual(r.bleed, [[0, 1]]);
  assert.deepEqual(r.overlaps, []);
  assert.deepEqual(uv.array, before);
  assert.throws(() => inspectUV(m, 1), /Missing UV1/);
  m.material.normalMap.image = null;
  assert.deepEqual(inspectUV(m, 2).missingMaps, ['0.normalMap']);
  const plane = new T.Mesh(new T.PlaneGeometry(), m.material);
  m.material.normalMap.channel = 0;
  m.material.normalMap.image = {width:128,height:128};
  assert.deepEqual(inspectUV(plane, 0).bleed, []);
});

test('rotated static boxes stop tunneling and invalid cache telemetry fails before stepping', () => {
  let x = -2;
  const w = {
    snapshot: () => ({ bodies: [
      { position: [x,0,0], group: 1, mask: 1 },
      { mode: 'static', shape: 'box', position: [0,0,0], halfExtents: [1,.05,1],
        rotation: [0,0,Math.SQRT1_2,Math.SQRT1_2], group: 1, mask: 1 },
    ] }),
    restore: s => x = s.bodies[0].position[0],
    step: () => x = 2,
  };
  assert.throws(() => guardStep(w, .1), /tunneling/);
  assert.equal(x, -2);
  assert.throws(() => guardStep(w, .1, {cacheBytes: -1}), /cache/);
  assert.throws(() => guardStep(w, .1, {limit: NaN}), /cache/);
  assert.equal(x, -2);
});

test('fidelity distinguishes baked static transforms, lost tracks and retimed clips', () => {
  const a = mesh(), b = mesh();
  a.position.x = 2;
  b.geometry.translate(2, 0, 0);
  const clip = (duration, names) => new T.AnimationClip('test', duration, names.map(name =>
    new T.NumberKeyframeTrack(name, [0, duration], [0, 1])));
  const src = [clip(1, ['a.x', 'b.x'])];
  assert.equal(compare(a, b).transforms, 'baked');
  b.geometry.attributes.position.setX(0, 3);
  assert.equal(compare(a, b).transforms, 'changed');
  assert.equal(compare(a, b, src, [clip(2, ['a.x', 'b.x'])]).motion, 'changed');
  assert.equal(compare(a, b, src, [clip(1, ['a.x'])]).motion, 'omitted');
  assert.equal(compare(a, b, src, [clip(1, ['b.x', 'a.x'])]).motion, 'preserved');
});

test('resident buffer accounting separates aliases, nested history and texture estimates', async () => {
  const { bufferCosts } = await import('../app/src/main/assets/js/quality.mjs');
  const root = new T.Group(), a = mesh();
  const pixels = new Uint8Array(64);
  a.material.map = new T.DataTexture(pixels, 4, 4);
  root.add(a, a.clone());
  const entry = { mesh: a, before: { data: new Float32Array(7) }, alias: a.geometry.attributes.position.array };
  entry.self = entry;
  const r = bufferCosts({ modelRoot: root, editHistory: [entry], studio: { env: a.material.map } });
  assert.equal(r.cpu.geometry, 120);
  assert.equal(r.cpu.maps, 64);
  assert.equal(r.cpu.history, 28);
  assert.equal(r.cpu.effects, 0);
  assert.equal(r.estimatedTextureBytes, 64);
  assert.equal(r.partial, false);
});

test('verified bytes with an incompatible project schema fall back to the last usable revision', async () => {
  const db = new Map();
  await checkpoint(db, 'supported');
  await checkpoint(db, 'newer-schema');
  const check = (value) => { if (value === 'newer-schema') throw Error('unsupported schema'); };
  assert.equal(await recover(db, check), 'supported');
  await checkpoint(db, 'third', check);
  db.set('current', 'broken');
  assert.equal(await recover(db, check), 'supported');
});

test('fit refuses a changed inner surface without an attribute version bump', () => {
  const coat = mesh(), body = mesh(), root = new T.Group();
  body.geometry.setIndex([0, 1, 2]);
  root.add(coat, body);
  const v = { selectedObject: coat, modelRoot: root, editHistory: [] };
  const plan = prepare(v, {type:'fit', selection:'3', body, gap:.01, depth:2});
  body.geometry.attributes.position.setZ(0, 0.5);
  assert.throws(() => plan.apply(), /Stale/);
  assert.equal(coat.geometry.attributes.position.getZ(3), -1);
  assert.equal(v.editHistory.length, 0);
});
test('constraint divergence and live contact cache overflow roll back the entire step', () => {
  let x = 0;
  const state = () => ({
    bodies: [{ id:'a', position:[0,0,0] }, { id:'b', position:[x,0,0] }],
    constraints: [{ id:'hinge', kind:'hinge', bodyA:'a', bodyB:'b', anchorA:[0,0,0], anchorB:[0,0,0] }],
    prevImpulses: x ? [['pair', [{point:[0,0,0], sums:[1,0,0]}]]] : [],
  });
  const w = { snapshot: state, step: () => x = 50, restore: s => x = s.bodies[1].position[0] };
  assert.throws(() => guardStep(w, .01), /hinge/);
  assert.equal(x, 0);
  w.step = () => x = .001;
  assert.throws(() => guardStep(w, .01, {limit:32}), /cache/);
  assert.equal(x, 0);
  guardStep(w, .01);
  assert.equal(x, .001);
});

test('CPU frame stages separate nested renderer submission from preview preparation', async () => {
  const { frameProbe } = await import('../app/src/main/assets/js/gap18-performance.mjs');
  let t = 0;
  const probe = frameProbe(() => t);
  probe.begin();
  t = 2; probe.mark('rigPlayback');
  t = 3; probe.mark('preview');
  t = 8; probe.mark('submission');
  t = 9; probe.mark('preview');
  probe.end();
  probe.begin();
  t = 19; probe.mark('rigPlayback');
  probe.begin(); // discarded incomplete frame
  t = 21; probe.mark('rigPlayback');
  probe.end();
  assert.deepEqual(probe.report(), {frames:2,meanMs:{rigPlayback:2,preview:1,submission:2.5}});
});
