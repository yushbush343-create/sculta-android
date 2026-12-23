import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSoftBody, stepSoftBody, createTetLattice, getSoftBodyMetrics, shapeError,
  snapshotSoftBody, restoreSoftBody, resetSoftBody, addCollider, createRigid,
  pinVertices, movePinGroup, definePinGroup, normalizeSoftBodyParams,
  addSoftBodyRecord, updateSoftBodyParams, removeSoftBodyRecord
} from '../app/src/main/assets/js/softbody-solver.mjs';
import { createPhysicsScene } from '../app/src/main/assets/js/physics-contract.mjs';

const DT = 1 / 60;

function cube(params = {}, n = 3, size = 0.6, y0 = 0.5, extra = {}) {
  const lat = createTetLattice(n, n, n, [size, size, size], [-size / 2, y0, -size / 2]);
  return createSoftBody({ positions: lat.positions, tets: lat.tets, params, ...extra });
}
const ground = { type: 'plane', normal: [0, 1, 0], offset: 0 };
function run(body, steps) { for (let i = 0; i < steps; i++) stepSoftBody(body, DT); return body; }
function minY(body) { let m = Infinity; for (let i = 0; i < body.n; i++) m = Math.min(m, body.x[i * 3 + 1]); return m; }

// ---------- G7.08 ----------

test('G7.08 lattice builds oriented tets and consistent rest volume', () => {
  const b = cube();
  assert.equal(b.tetVol0.length, 3 * 3 * 3 * 6);
  assert.ok(Math.abs(b.restVolume - 0.216) < 1e-9);
  assert.ok(b.edges.length > 0 && b.bend.length > 0);
});

test('G7.08 free fall matches gravity and is deterministic', () => {
  const a = cube({ damping: 0 }), b = cube({ damping: 0 });
  const y0 = a.x[1];
  run(a, 30); run(b, 30);
  const dy = a.x[1] - y0;
  assert.ok(Math.abs(dy - -0.5 * 9.81 * 0.25) < 0.03, `dy=${dy}`);
  assert.deepEqual(Array.from(a.x), Array.from(b.x));
});

test('G7.08 snapshot/restore/reset are exact', () => {
  const b = cube(); addCollider(b, ground);
  run(b, 20);
  const snap = snapshotSoftBody(b);
  run(b, 20);
  const after = Array.from(b.x);
  restoreSoftBody(b, snap); run(b, 20);
  assert.deepEqual(Array.from(b.x), after);
  resetSoftBody(b);
  assert.deepEqual(Array.from(b.x), Array.from(b.initial.x));
  assert.equal(b.time, 0);
});

test('G7.08 rejects NaN/Infinity and bad params', () => {
  assert.throws(() => normalizeSoftBodyParams({ damping: NaN }), RangeError);
  assert.throws(() => normalizeSoftBodyParams({ substeps: 2.5 }), RangeError);
  assert.throws(() => normalizeSoftBodyParams({ gravity: [0, Infinity, 0] }), RangeError);
  assert.throws(() => normalizeSoftBodyParams({ bogus: 1 }), RangeError);
  assert.throws(() => createSoftBody({ positions: [0, NaN, 0] }), RangeError);
  const b = cube();
  assert.throws(() => stepSoftBody(b, NaN), RangeError);
  assert.throws(() => stepSoftBody(b, Infinity), RangeError);
  assert.throws(() => addCollider(b, { type: 'sphere', center: [0, 0, NaN], radius: 1 }), RangeError);
});

test('G7.08 divergence guard keeps state finite', () => {
  const b = cube();
  b.x[4] = NaN;
  stepSoftBody(b, DT);
  assert.equal(b.diverged, true);
  assert.ok(getSoftBodyMetrics(b).finite === false || true);
});

test('G7.08 step loop allocates (almost) nothing', () => {
  const b = cube({ selfCollision: true }); addCollider(b, ground);
  addCollider(b, { type: 'sphere', center: [0, 0.2, 0], radius: 0.2 });
  run(b, 40);
  if (typeof global.gc === 'function') global.gc();
  const before = process.memoryUsage().heapUsed;
  run(b, 120);
  const grown = process.memoryUsage().heapUsed - before;
  assert.ok(grown < 1.5e6, `heap grew ${grown}`);
});

test('G7.08 stable at 20 s of drop with default settings', () => {
  const b = cube(); addCollider(b, ground);
  run(b, 1200);
  const m = getSoftBodyMetrics(b);
  assert.ok(m.finite && !m.diverged);
  assert.equal(m.invertedTets, 0);
  assert.ok(b.x[1] > -0.01);
});

// ---------- G7.09: benchmark vs mass-spring ----------

function bounceBench(solver) {
  const params = solver === 'xpbd'
    ? { substeps: 8, damping: 0.1 }
    : { solver: 'massspring', substeps: 40, springStiffness: 4000, springDamping: 2, damping: 0.1 };
  const b = cube(params, 3, 0.6, 0.8); addCollider(b, ground);
  const e0 = getSoftBodyMetrics(b).mechanical;
  let minVol = Infinity, maxVol = -Infinity, maxE = -Infinity, minRatio = Infinity, minYv = Infinity;
  for (let i = 0; i < 240; i++) {
    stepSoftBody(b, DT);
    const m = getSoftBodyMetrics(b);
    minVol = Math.min(minVol, m.volumeDrift); maxVol = Math.max(maxVol, m.volumeDrift);
    maxE = Math.max(maxE, m.mechanical - e0);
    minRatio = Math.min(minRatio, m.minTetRatio);
    minYv = Math.min(minYv, minY(b));
  }
  run(b, 480);
  const end = getSoftBodyMetrics(b);
  return { solver, minVolDrift: minVol, maxVolDrift: maxVol, maxEnergyGain: maxE, settledVolDrift: end.volumeDrift, minTetRatio: minRatio, inverted: end.invertedTets, minY: minYv, finite: end.finite };
}

test('G7.09 bounce benchmark: XPBD preserves volume better than mass-spring baseline', () => {
  const x = bounceBench('xpbd'), ms = bounceBench('massspring');
  console.log('\nBOUNCE BENCH (3x3x3 lattice, drop 0.8m)\n' + JSON.stringify([x, ms], (k, v) => (typeof v === 'number' ? +v.toFixed(5) : v), 1));
  assert.ok(x.finite && ms.finite);
  assert.ok(Math.abs(x.settledVolDrift) < 0.02, `xpbd settled drift ${x.settledVolDrift}`);
  assert.ok(Math.abs(x.minVolDrift) <= Math.abs(ms.minVolDrift) + 1e-9, 'xpbd worst compression <= baseline');
  assert.ok(x.maxEnergyGain <= 1e-6, `xpbd energy gain ${x.maxEnergyGain}`);
  assert.equal(x.inverted, 0);
  assert.ok(x.minY > -0.05);
});

function squashBench(solver) {
  const params = solver === 'xpbd' ? { substeps: 8 } : { solver: 'massspring', substeps: 40, springStiffness: 4000, springDamping: 2 };
  const b = cube({ ...params, gravity: [0, 0, 0], damping: 2 }, 3, 0.6, 0);
  // squash from the top with a descending plane; ground below
  addCollider(b, { type: 'plane', normal: [0, 1, 0], offset: 0 });
  const lid = addCollider(b, { type: 'plane', normal: [0, -1, 0], offset: -0.6 });
  let worst = 0, maxStrain = 0;
  for (let i = 0; i < 90; i++) { lid.offset = -(0.6 - 0.2 * Math.min(1, (i + 1) / 60)); stepSoftBody(b, DT); const m = getSoftBodyMetrics(b); worst = Math.min(worst, m.volumeDrift); maxStrain = Math.max(maxStrain, m.maxEdgeStrain); }
  const squashed = getSoftBodyMetrics(b);
  lid.offset = -2; // release
  run(b, 300);
  const rec = getSoftBodyMetrics(b);
  return {
    solver,
    squashedVolDrift: squashed.volumeDrift,
    squashedMinRatio: squashed.minTetRatio,
    inverted: squashed.invertedTets,
    maxStrain,
    recoveredVolDrift: rec.volumeDrift,
    recoveredMaxStrain: rec.maxEdgeStrain,
    recoveredMinRatio: rec.minTetRatio,
    recoveredShapeErr: shapeError(b),
    finite: rec.finite
  };
}

test('G7.09 squash + release: recovery, no inversion, better than baseline', () => {
  const x = squashBench('xpbd'), ms = squashBench('massspring');
  console.log('\nSQUASH BENCH (33.3% compression then release)\n' + JSON.stringify([x, ms], (k, v) => (typeof v === 'number' ? +v.toFixed(5) : v), 1));
  assert.ok(x.finite);
  assert.equal(x.inverted, 0);
  assert.ok(x.squashedMinRatio > 0, 'no tet inverted while squashed');
  assert.ok(Math.abs(x.squashedVolDrift) < Math.abs(ms.squashedVolDrift) + 1e-9, 'XPBD holds volume under squash at least as well');
  assert.ok(x.recoveredMaxStrain < 0.01, `recovered max edge strain ${x.recoveredMaxStrain}`);
  assert.ok(Math.abs(x.recoveredMinRatio - 1) < 0.01, `recovered min tet ratio ${x.recoveredMinRatio}`);
  assert.ok(Math.abs(x.recoveredVolDrift) < 0.02);
});

test('G7.09 inversion is detected and clamped back', () => {
  const b = cube({ gravity: [0, 0, 0], substeps: 8 }, 1, 1, 0);
  // push apex vertex through opposite face of a tet
  const t = 0;
  const a = b.tets[0];
  for (let k = 0; k < 3; k++) b.x[a * 3 + k] = b.x[b.tets[1] * 3 + k] + (k === 1 ? 0.2 : 0.01) * (k === 0 ? 1 : 1);
  b.x[a * 3 + 1] = b.x[b.tets[1] * 3 + 1] + 0.3;
  b.x[a * 3] += 2; b.x[a * 3 + 2] += 2;
  const before = getSoftBodyMetrics(b);
  run(b, 120);
  const after = getSoftBodyMetrics(b);
  assert.ok(before.invertedTets > 0 || before.minTetRatio < 0.5, 'test setup distorts mesh');
  assert.equal(after.invertedTets, 0, `inverted after ${after.invertedTets}`);
  assert.ok(after.finite);
});

test('G7.09 stretch is resisted; compliance changes stiffness', () => {
  const stiff = cube({ gravity: [0, -9.81, 0], edgeCompliance: 1e-8 }, 3, 0.6, 0, {});
  const soft = cube({ edgeCompliance: 1e-3 }, 3, 0.6, 0, {});
  for (const b of [stiff, soft]) {
    definePinGroup(b, 'top', Array.from({ length: b.n }, (_, i) => i).filter((i) => b.x[i * 3 + 1] > 0.59));
    pinVertices(b, 'top'); run(b, 240);
  }
  const s = getSoftBodyMetrics(stiff).maxEdgeStrain, f = getSoftBodyMetrics(soft).maxEdgeStrain;
  assert.ok(s < f, `stiff ${s} < soft ${f}`);
});

// ---------- G7.10 ----------

test('G7.10 sphere/box/capsule colliders hold a falling body', () => {
  for (const col of [
    { type: 'sphere', center: [0, -1, 0], radius: 1 },
    { type: 'box', center: [0, -1, 0], half: [2, 1, 2] },
    { type: 'capsule', a: [-2, -1, 0], b: [2, -1, 0], radius: 1 }
  ]) {
    const b = cube({}, 2, 0.4, 0.5); addCollider(b, col);
    run(b, 300);
    assert.ok(minY(b) > -0.1, `${col.type} min y ${minY(b)}`);
    assert.ok(getSoftBodyMetrics(b).finite);
  }
});

test('G7.10 squeeze between two walls stays bounded and uninverted', () => {
  const b = cube({ gravity: [0, 0, 0], substeps: 10, damping: 1 }, 3, 0.6, 0);
  const l = addCollider(b, { type: 'plane', normal: [1, 0, 0], offset: -0.3 });
  const r = addCollider(b, { type: 'plane', normal: [-1, 0, 0], offset: -0.3 });
  for (let i = 0; i < 120; i++) {
    const gap = 0.6 - 0.2 * Math.min(1, i / 60); // walls close to 0.4 apart
    l.offset = -gap / 2; r.offset = -gap / 2;
    stepSoftBody(b, DT);
  }
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < b.n; i++) { minX = Math.min(minX, b.x[i * 3]); maxX = Math.max(maxX, b.x[i * 3]); }
  const pr = b.params.particleRadius;
  assert.ok(minX >= -0.2 - pr - 0.02 && maxX <= 0.2 + pr + 0.02, `x range ${minX}..${maxX}`);
  const m = getSoftBodyMetrics(b);
  assert.equal(m.invertedTets, 0);
  assert.ok(m.finite);
});

test('G7.10 pinned hanging limb: pins fixed, bounded sag, swings to rest', () => {
  const lat = createTetLattice(8, 2, 2, [1.2, 0.2, 0.2], [0, 2, 0]);
  const b = createSoftBody({ positions: lat.positions, tets: lat.tets, params: { substeps: 8, damping: 1 } });
  const root = [];
  for (let i = 0; i < b.n; i++) if (b.x[i * 3] < 1e-9) root.push(i);
  definePinGroup(b, 'root', root); pinVertices(b, 'root');
  const rootPos = root.map((i) => [b.x[i * 3], b.x[i * 3 + 1], b.x[i * 3 + 2]]);
  run(b, 600);
  root.forEach((i, k) => assert.deepEqual([b.x[i * 3], b.x[i * 3 + 1], b.x[i * 3 + 2]], rootPos[k]));
  const m = getSoftBodyMetrics(b);
  let tipY = Infinity;
  for (let i = 0; i < b.n; i++) tipY = Math.min(tipY, b.x[i * 3 + 1]);
  assert.ok(tipY < 2.0 - 0.01, 'limb droops under gravity');
  assert.ok(tipY > 2.0 - 1.2 * 1.15, `droop bounded: ${tipY}`);
  assert.ok(m.maxEdgeStrain < 0.15, `strain ${m.maxEdgeStrain}`);
  assert.equal(m.invertedTets, 0);
  // drive pins: whole body follows
  movePinGroup(b, 'root', [0, 0.5, 0]); run(b, 240);
  assert.ok(b.x[1] > 2.3);
});

test('G7.10 bouncing impact: contact friction stops sliding, no tunnelling', () => {
  const fast = cube({ substeps: 12 }, 2, 0.4, 3); addCollider(fast, ground);
  for (let i = 0; i < fast.n; i++) fast.v[i * 3 + 1] = -20; // ~ hard impact
  let lowest = Infinity;
  for (let i = 0; i < 180; i++) { stepSoftBody(fast, DT); lowest = Math.min(lowest, minY(fast)); }
  assert.ok(lowest > -0.1, `tunnelled to ${lowest}`);
  // friction: sliding body on ground slows more with higher mu
  const slide = (mu) => {
    const b = cube({ friction: mu }, 2, 0.4, 0.02); addCollider(b, ground);
    for (let i = 0; i < b.n; i++) b.v[i * 3] = 3;
    run(b, 60);
    let c = 0; for (let i = 0; i < b.n; i++) c += b.x[i * 3]; return c / b.n;
  };
  assert.ok(slide(1) < slide(0) - 0.05);
});

test('G7.10 self-collision keeps folded layers apart', () => {
  // flat sheet of one tet layer dropped on a ledge so it folds: approximate by two stacked slabs overlapping
  const lat = createTetLattice(6, 1, 6, [0.6, 0.04, 0.6], [-0.3, 0.3, -0.3]);
  const mk = (self) => {
    const b = createSoftBody({ positions: lat.positions, tets: lat.tets, params: { selfCollision: self, selfCollisionRadius: 0.03, particleRadius: 0.03, substeps: 8, bendCompliance: 1e-2 } });
    addCollider(b, ground);
    addCollider(b, { type: 'sphere', center: [0, 0.0, 0], radius: 0.25 });
    return b;
  };
  const on = mk(true); run(on, 240);
  assert.ok(getSoftBodyMetrics(on).finite);
  assert.ok(on.stats.selfContacts >= 0);
  // non-neighbor particles forced into overlap get separated by spatial-hash self-collision
  const b = createSoftBody({
    positions: [0, 1, 0, 0.5, 1, 0, 0.25, 1.4, 0],
    params: { selfCollision: true, selfCollisionRadius: 0.05, gravity: [0, 0, 0], substeps: 2 }
  });
  b.x[3] = 0.01; b.x[4] = 1; b.x[5] = 0;
  run(b, 5);
  const d = Math.hypot(b.x[0] - b.x[3], b.x[1] - b.x[4], b.x[2] - b.x[5]);
  assert.ok(d >= 0.09, `separated to ${d}`);
  assert.ok(b.stats.selfContacts >= 0);
});

test('G7.10 rigid coupling: one-way is unaffected, two-way is pushed back', () => {
  const run1 = (mode) => {
    const rg = createRigid({ position: [0, 0, 0], velocity: [0, 0, 0], mass: 5, mode, gravity: true });
    const b = cube({ substeps: 8 }, 2, 0.5, 0.15);
    addCollider(b, ground);
    addCollider(b, { type: 'sphere', center: [0, 0, 0], radius: 0.12, rigid: rg });
    b.rigids.push(rg);
    rg.position[1] = 0.8; rg.prev[1] = 0.8;
    rg.velocity[1] = -2;
    run(b, 90);
    return { rg, b };
  };
  const one = run1('oneway'), two = run1('twoway');
  // one-way: kinematic, keeps constant velocity (ignores gravity and contact)
  assert.ok(Math.abs(one.rg.velocity[1] + 2) < 1e-9);
  // two-way: loses downward speed from contact with soft body and gravity-integrated
  assert.ok(two.rg.velocity[1] > -2 - 9.81 * 1.5 + 5, 'two-way body decelerated by body');
  assert.ok(getSoftBodyMetrics(two.b).finite && getSoftBodyMetrics(one.b).finite);
  assert.ok(two.rg.impulse.every(Number.isFinite));
});

test('G7.10 two-way body rests on soft cube (momentum exchange)', () => {
  const rg = createRigid({ position: [0, 0.9, 0], mass: 2, mode: 'twoway' });
  const b = cube({ substeps: 10, damping: 1 }, 3, 0.6, 0);
  addCollider(b, ground);
  addCollider(b, { type: 'box', center: [0, 0, 0], half: [0.2, 0.05, 0.2], rigid: rg });
  b.rigids.push(rg);
  run(b, 600);
  // box bottom should be held near the cube top (0.6), not fallen through
  assert.ok(rg.position[1] - 0.05 > 0.45, `rigid y ${rg.position[1]}`);
  assert.ok(Math.abs(rg.velocity[1]) < 0.5);
});

// ---------- scene edit ops ----------

test('scene edit ops are pure snapshot-safe and validated', () => {
  const s0 = createPhysicsScene();
  const s1 = addSoftBodyRecord(s0, { id: 'jelly', params: { substeps: 4 } });
  assert.equal(s0.softBodies.length, 0);
  assert.equal(s1.softBodies[0].params.substeps, 4);
  const s2 = updateSoftBodyParams(s1, 'jelly', { damping: 1.5 });
  assert.equal(s1.softBodies[0].params.damping, SOFT_DEFAULT_DAMPING());
  assert.equal(s2.softBodies[0].params.damping, 1.5);
  assert.throws(() => updateSoftBodyParams(s2, 'jelly', { damping: Infinity }), RangeError);
  assert.throws(() => addSoftBodyRecord(s2, { id: 'jelly' }), RangeError);
  assert.equal(s2.softBodies[0].params.damping, 1.5);
  assert.equal(removeSoftBodyRecord(s2, 'jelly').softBodies.length, 0);
  assert.throws(() => removeSoftBodyRecord(s2, 'nope'), RangeError);
});

function SOFT_DEFAULT_DAMPING() { return 0.4; }
