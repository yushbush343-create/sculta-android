import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRACTURE_SCHEMA,
  FRACTURE_SCHEMA_VERSION,
  createBoxMesh,
  measureMeshTopology,
  fractureMesh,
  buildFractureGraph,
  createFractureSimulation,
  applyImpactImpulse,
  stepFractureSimulation,
  snapshotFractureState,
  restoreFractureState,
  createFractureBakeContract
} from '../app/src/main/assets/js/fracture-core.mjs';
import {
  BAKE_CONTRACT_SCHEMA,
  BAKE_CONTRACT_VERSION,
  validateBakeContract
} from '../app/src/main/assets/js/physics-contract.mjs';

test('G7.24: createBoxMesh produces closed watertight outward-wound geometry', () => {
  const box = createBoxMesh(2, 3, 1.5, 'stone', [0.5, 1.5, -0.25]);
  const topo = measureMeshTopology(box);
  assert.equal(topo.valid, true);
  assert.equal(topo.isWatertight, true);
  assert.equal(topo.openEdges, 0);
  assert.equal(topo.nonManifoldEdges, 0);
  assert.equal(topo.directedMismatch, 0);
  assert.ok(Math.abs(topo.signedVolume - 9.0) < 1e-9);
  assert.ok(Math.abs(topo.centroid[0] - 0.5) < 1e-9);
  assert.ok(Math.abs(topo.centroid[1] - 1.5) < 1e-9);
  assert.ok(Math.abs(topo.centroid[2] + 0.25) < 1e-9);
});

test('G7.24: Voronoi fracture produces watertight closed fragments with exact mass & volume conservation', () => {
  const wall = createBoxMesh(4, 2, 0.5, 'concrete_ext', [0, 1, 0]);
  const res = fractureMesh(wall, {
    seed: 2026,
    cellCount: 12,
    density: 2400,
    exteriorMaterialId: 'concrete_ext',
    interiorMaterialId: 'concrete_cut',
    uvScale: 0.5
  });
  assert.equal(res.ok, true);
  const f = res.value;
  assert.equal(f.method, 'voronoi-half-space');
  assert.equal(f.fragments.length, 12);
  assert.ok(Math.abs(f.sourceVolume - 4.0) < 1e-9);
  assert.ok(Math.abs(f.sourceMass - 9600.0) < 1e-6);
  assert.ok(f.volumeError < 1e-6, `volumeError too large: ${f.volumeError}`);
  assert.ok(f.massError < 1e-3, `massError too large: ${f.massError}`);
  assert.equal(f.stats.watertightCount, f.fragments.length);
  assert.ok(f.stats.interiorTriangleCount > 0);

  for (const frag of f.fragments) {
    assert.equal(frag.isWatertight, true, `fragment ${frag.id} not watertight`);
    assert.equal(frag.openEdges, 0);
    assert.equal(frag.nonManifoldEdges, 0);
    assert.ok(frag.volume > 0);
    assert.ok(frag.mass > 0);
    assert.equal(frag.interiorMaterialId, 'concrete_cut');
    assert.ok(frag.isInteriorFace.some(Boolean), `fragment ${frag.id} missing interior cap faces`);
    assert.ok(frag.faceMaterialIds.includes('concrete_cut'), `fragment ${frag.id} missing interiorMaterialId`);
    assert.ok(frag.materialGroups.length >= 1);

    // Every normal & UV must be finite, normals unit length.
    for (let i = 0; i < frag.normals.length; i += 3) {
      const len = Math.hypot(frag.normals[i], frag.normals[i + 1], frag.normals[i + 2]);
      assert.ok(Math.abs(len - 1) < 1e-6, `non-unit normal in ${frag.id}`);
    }
    for (let i = 0; i < frag.uvs.length; i++) {
      assert.ok(Number.isFinite(frag.uvs[i]), `non-finite UV in ${frag.id}`);
    }

    // Re-measure local topology to verify centroid recentering at [0,0,0].
    const localTopo = measureMeshTopology(frag);
    assert.equal(localTopo.isWatertight, true);
    assert.ok(Math.hypot(...localTopo.centroid) < 1e-6, `centroid not recentered for ${frag.id}`);
    assert.ok(Math.abs(localTopo.signedVolume - frag.volume) < 1e-9);
  }
});

test('G7.24: fracture is deterministic across identical seeds and distinct across different seeds', () => {
  const cube = createBoxMesh(2, 2, 2, 'brick');
  const a = fractureMesh(cube, { seed: 42, cellCount: 8 });
  const b = fractureMesh(cube, { seed: 42, cellCount: 8 });
  const c = fractureMesh(cube, { seed: 99, cellCount: 8 });

  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(c.ok, true);
  assert.deepEqual(a.value.fragments, b.value.fragments);
  assert.deepEqual(a.value.bonds, b.value.bonds);
  assert.notDeepEqual(a.value.sites, c.value.sites);
});

test('G7.24: fracture rejects degenerate, empty, NaN, Infinity, OOB, and inverted-winding meshes', () => {
  assert.equal(fractureMesh(null).ok, false);
  assert.equal(fractureMesh({ positions: [], indices: [] }).ok, false);
  assert.equal(fractureMesh({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }).ok, false);

  const box = createBoxMesh(1, 1, 1);
  const nanPos = [...box.positions];
  nanPos[0] = NaN;
  assert.equal(fractureMesh({ ...box, positions: nanPos }).ok, false);

  const infPos = [...box.positions];
  infPos[1] = Infinity;
  assert.equal(fractureMesh({ ...box, positions: infPos }).ok, false);

  const oobIdx = [...box.indices];
  oobIdx[0] = 9999;
  assert.equal(fractureMesh({ ...box, indices: oobIdx }).ok, false);

  // Invert winding -> negative signed volume must be rejected.
  const invertedIndices = [];
  for (let i = 0; i < box.indices.length; i += 3) {
    invertedIndices.push(box.indices[i], box.indices[i + 2], box.indices[i + 1]);
  }
  const invRes = fractureMesh({ ...box, indices: invertedIndices });
  assert.equal(invRes.ok, false);
  assert.ok(invRes.issues.some((it) => it.code === 'FRACTURE_DEGENERATE_MESH'));

  // Invalid numeric params
  assert.equal(fractureMesh(box, { seed: -1 }).ok, false);
  assert.equal(fractureMesh(box, { cellCount: 1 }).ok, false);
  assert.equal(fractureMesh(box, { density: NaN }).ok, false);
  assert.equal(fractureMesh(box, { mass: 0 }).ok, false);
  assert.equal(fractureMesh(box, { uvScale: -2 }).ok, false);
  assert.equal(fractureMesh(box, { maxFragments: 4, cellCount: 8 }).ok, false);
});

test('G7.25: fracture graph bonds are canonical, positive-area, and break on impact or progressive damage', () => {
  const slab = createBoxMesh(2, 2, 0.5, 'stone', [0, 1, 0]);
  const fRes = fractureMesh(slab, {
    seed: 7,
    cellCount: 6,
    cohesion: 40,
    density: 1000,
    anchorPredicate: (c) => c[1] < 0.7
  });
  assert.equal(fRes.ok, true);
  assert.ok(fRes.value.bonds.length >= 5);

  const bondKeys = new Set();
  for (const b of fRes.value.bonds) {
    assert.notEqual(b.a, b.b);
    assert.ok(b.area > 0);
    assert.ok(b.strength > 0);
    assert.equal(b.broken, false);
    const key = b.a < b.b ? `${b.a}|${b.b}` : `${b.b}|${b.a}`;
    assert.equal(bondKeys.has(key), false, `duplicate bond ${key}`);
    bondKeys.add(key);
  }

  const adj = buildFractureGraph(fRes.value.fragments, fRes.value.bonds);
  assert.equal(adj.size, fRes.value.fragments.length);

  const simRes = createFractureSimulation({
    fractureResult: fRes.value,
    groundY: 0,
    budgets: { maxFragments: 24, maxDepth: 2, minFragmentVolume: 1e-4 }
  });
  assert.equal(simRes.ok, true);
  const s0 = simRes.value;
  assert.equal(s0.schema, FRACTURE_SCHEMA);
  assert.equal(s0.version, FRACTURE_SCHEMA_VERSION);
  assert.equal(s0.stats.brokenBonds, 0);

  // Snapshot immutability check.
  const snap = snapshotFractureState(s0);

  // Small sub-threshold hit accumulates damage without breaking everything.
  const smallHit = applyImpactImpulse(s0, {
    point: [0, 1.5, 0],
    impulse: [0, 0, 10],
    radius: 2.0
  });
  assert.equal(smallHit.ok, true);
  assert.ok(smallHit.value.bonds.some((b) => b.damage > 0));
  assert.deepEqual(s0, snap, 'applyImpactImpulse must not mutate prior state');

  // Strong hit breaks bonds and turns detached islands dynamic.
  const bigHit = applyImpactImpulse(smallHit.value, {
    point: [0, 1.5, 0],
    impulse: [0, 200, 400],
    radius: 3.0
  });
  assert.equal(bigHit.ok, true);
  assert.ok(bigHit.value.stats.brokenBonds > 0);
  assert.ok(bigHit.value.fragments.some((f) => f.motion === 'dynamic'));
  assert.ok(bigHit.value.events.some((e) => e.type === 'bond-break'));

  const restored = restoreFractureState(snap);
  assert.deepEqual(restored, s0);
});

test('G7.25: progressive secondary fracture obeys strict maxFragments and maxDepth budgets', () => {
  const block = createBoxMesh(2, 2, 2, 'plaster', [0, 2, 0]);
  const fRes = fractureMesh(block, { seed: 101, cellCount: 4, density: 500, cohesion: 10 });
  assert.equal(fRes.ok, true);

  const simRes = createFractureSimulation({
    fractureResult: fRes.value,
    groundY: 0,
    budgets: { maxFragments: 7, maxDepth: 1, minFragmentVolume: 1e-4 }
  });
  assert.equal(simRes.ok, true);

  let state = simRes.value;
  const hit1 = applyImpactImpulse(state, {
    point: [0, 2, 0],
    impulse: [500, 500, 500],
    radius: 5.0,
    allowSecondaryFracture: true,
    secondaryThreshold: 50,
    secondaryCells: 4
  });
  assert.equal(hit1.ok, true);
  state = hit1.value;
  assert.ok(state.fragments.length > 4);
  assert.ok(state.fragments.length <= 7, `exceeded maxFragments budget: ${state.fragments.length}`);
  assert.ok(state.stats.secondarySplits >= 1);

  // Second huge impact must not exceed maxFragments or maxDepth.
  const hit2 = applyImpactImpulse(state, {
    point: [0, 2, 0],
    impulse: [800, 800, 800],
    radius: 5.0,
    allowSecondaryFracture: true,
    secondaryThreshold: 10,
    secondaryCells: 4
  });
  assert.equal(hit2.ok, true);
  state = hit2.value;
  assert.ok(state.fragments.length <= 7);
  assert.ok(state.fragments.every((f) => f.depth <= 1));
  assert.ok(state.stats.budgetRejections >= 1);

  // Mass remains conserved through secondary splitting.
  assert.ok(Math.abs(state.stats.totalMass - fRes.value.sourceMass) < 1e-3);
});

test('G7.25: debris stepping handles ground bounce, sleeping, determinism, and invalid input rejection', () => {
  const cube = createBoxMesh(1, 1, 1, 'rock', [0, 1.5, 0]);
  const fRes = fractureMesh(cube, { seed: 55, cellCount: 4, density: 100, cohesion: 1 });
  assert.equal(fRes.ok, true);

  const init = createFractureSimulation({
    fractureResult: fRes.value,
    groundY: 0,
    restitution: 0.2,
    friction: 0.8,
    sleepTimeThreshold: 0.3
  }).value;

  const runSim = () => {
    let s = applyImpactImpulse(init, {
      point: [0, 1.5, 0],
      impulse: [0, -10, 40],
      radius: 2.0
    }).value;
    for (let i = 0; i < 240; i++) {
      const next = stepFractureSimulation(s, 1 / 60);
      assert.equal(next.ok, true);
      s = next.value;
      for (const f of s.fragments) {
        assert.ok(Number.isFinite(f.position[1]));
        const qLen = Math.hypot(...f.rotation);
        assert.ok(Math.abs(qLen - 1) < 1e-6);
      }
    }
    return s;
  };

  const runA = runSim();
  const runB = runSim();
  assert.deepEqual(runA, runB, 'simulation must be deterministic');
  assert.ok(runA.time > 3.9);
  assert.ok(runA.stats.sleepingFragments >= 1, 'expected settled fragments to sleep');

  // Invalid inputs rejected cleanly.
  assert.equal(applyImpactImpulse(init, { point: [NaN, 0, 0], impulse: [0, 1, 0] }).ok, false);
  assert.equal(applyImpactImpulse(init, { point: [0, 0, 0], impulse: [0, 1, 0], radius: -1 }).ok, false);
  assert.equal(stepFractureSimulation(init, 0).ok, false);
  assert.equal(stepFractureSimulation(init, -0.01).ok, false);
  assert.equal(stepFractureSimulation(init, NaN).ok, false);
  assert.equal(stepFractureSimulation(init, 1.0).ok, false);
});

test('G7.25: createFractureBakeContract emits valid Gap 6 mesh-sequence descriptor', () => {
  const wall = createBoxMesh(2, 1, 0.5, 'wood', [0, 0.5, 0]);
  const fRes = fractureMesh(wall, { seed: 12, cellCount: 5 });
  const sim = createFractureSimulation({ fractureResult: fRes.value }).value;
  const bake = createFractureBakeContract(sim, { targetId: 'wall_destruct', fps: 30, endTime: 2.0 });

  assert.equal(bake.schema, BAKE_CONTRACT_SCHEMA);
  assert.equal(bake.version, BAKE_CONTRACT_VERSION);
  assert.equal(bake.targetKind, 'mesh-sequence');
  assert.equal(bake.topologyChanging, true);
  assert.equal(bake.provenance.solver, 'sculta-fracture-voronoi');
  assert.equal(bake.provenance.seed, 12);
  assert.equal(validateBakeContract(bake).ok, true);
});
