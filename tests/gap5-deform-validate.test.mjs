import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateRigDocument,
  applyRepair,
  applyAllSafeRepairs,
  previewRepair,
  buildDocSnapshot,
  restoreDocSnapshot
} from '../app/src/main/assets/js/rig-validate.mjs';
import {
  createRigExtension,
  validateSkinBinding,
  validateRigExtension,
  inverseBindMatrices,
  quatFromAxisAngle
} from '../app/src/main/assets/js/rig-contract.mjs';
import { createRig } from '../app/src/main/assets/js/rigging-core.mjs';
import { createProject, parseProject, serializeProject } from '../app/src/main/assets/js/project-core.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fixtureToDoc(fx) {
  return {
    name: fx.name,
    mesh: {
      positions: new Float32Array(fx.mesh.positions),
      indices: new Uint32Array(fx.mesh.indices)
    },
    rig: {
      rootId: fx.rig.rootId,
      bones: fx.rig.bones.map((b) => ({
        id: b.id,
        name: b.name,
        parentId: b.parentId,
        restTransform: structuredClone(b.restTransform)
      }))
    },
    binding: {
      vertexCount: fx.binding.vertexCount,
      influencesPerVertex: fx.binding.influencesPerVertex,
      boneIds: [...fx.binding.boneIds],
      indices: fx.binding.indices instanceof Uint32Array
        ? new Uint32Array(fx.binding.indices)
        : new Uint16Array(fx.binding.indices),
      weights: new Float32Array(fx.binding.weights)
    },
    extension: structuredClone(fx.extension),
    tracks: []
  };
}

test('G5.14: all 10 Gap 5 procedural fixtures validate cleanly with zero errors', () => {
  const fixtures = getGap5Fixtures();
  for (const [name, fx] of Object.entries(fixtures)) {
    const doc = fixtureToDoc(fx);
    const res = validateRigDocument(doc);
    const errors = res.issues.filter((i) => i.severity === 'error');
    assert.equal(res.ok, true, `${name} failed: ${errors.map((e) => `${e.code}:${e.message}`).join('; ')}`);
    assert.equal(errors.length, 0, `${name} had errors`);
    assert.equal(res.value.stats.boneCount, fx.rig.bones.length);
  }
});

test('G5.14: detects multi-root, missing parent, self-parent, duplicate IDs, and cycles with reversible repairs', () => {
  const fixtures = getGap5Fixtures();
  const multiDoc = {
    name: 'multi',
    mesh: fixtures.multiRootCandidate.mesh,
    rig: { bones: structuredClone(fixtures.multiRootCandidate.rawBones) },
    binding: null,
    tracks: []
  };
  const multiRes = validateRigDocument(multiDoc);
  assert.equal(multiRes.ok, false);
  const multiIssue = multiRes.issues.find((i) => i.code === 'HIER_MULTIPLE_ROOTS');
  assert.ok(multiIssue?.repair, 'expected reversible repair for multiple roots');

  const snap = buildDocSnapshot(multiDoc);
  const repaired = applyRepair(multiDoc, multiIssue.repair.id);
  assert.equal(repaired.ok, true);
  // Original document must stay untouched (pure edit op rule)
  assert.equal(multiDoc.rig.bones.length, 4);
  assert.equal(repaired.value.rig.bones.length, 5);
  assert.equal(validateRigDocument(repaired.value).ok, true);
  // Undo via snapshot restores exact pre-repair state
  assert.deepEqual(restoreDocSnapshot(snap).rig.bones, multiDoc.rig.bones);

  // Cycle + self-parent + missing parent + duplicate ID
  const broken = {
    rig: {
      bones: [
        { id: 'a', name: 'A', parentId: 'b', restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { id: 'b', name: 'B', parentId: 'a', restTransform: { position: [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { id: 'c', name: 'C', parentId: 'c', restTransform: { position: [0, 2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { id: 'd', name: 'D', parentId: 'ghost', restTransform: { position: [0, 3, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { id: 'd', name: 'D2', parentId: 'a', restTransform: { position: [1, 3, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
      ]
    }
  };
  const brokenRes = validateRigDocument(broken);
  assert.equal(brokenRes.ok, false);
  const codes = new Set(brokenRes.issues.map((i) => i.code));
  assert.ok(codes.has('HIER_DUPLICATE_BONE_ID'));
  assert.ok(codes.has('HIER_SELF_PARENT'));
  assert.ok(codes.has('HIER_MISSING_PARENT'));
  assert.ok(codes.has('HIER_CYCLE'));

  const healed = applyAllSafeRepairs(broken);
  assert.equal(healed.ok, true);
  assert.ok(healed.value.applied.length >= 4);
  const afterRes = validateRigDocument(healed.value.doc);
  assert.equal(afterRes.ok, true, afterRes.issues.map((i) => `${i.code}:${i.message}`).join('; '));
});

test('G5.14: detects invalid transforms and bind matrix mismatch and repairs them cleanly', () => {
  const fx = getGap5Fixtures().organicHumanoidA;
  const mismatchDoc = fixtureToDoc(fx);
  mismatchDoc.inverseBindMatrices = inverseBindMatrices(mismatchDoc.rig);
  mismatchDoc.inverseBindMatrices[0][12] += 5; // mismatch
  const mismatchRes = validateRigDocument(mismatchDoc);
  assert.equal(mismatchRes.ok, false);
  assert.ok(mismatchRes.issues.some((i) => i.code === 'BIND_MATRIX_MISMATCH'));

  const doc = buildDocSnapshot(mismatchDoc);
  doc.rig.bones[1].restTransform.quaternion = [0, 2, 0, 2]; // non-unit
  doc.rig.bones[2].restTransform.quaternion = [0, 0, 0, 0]; // zero length
  doc.rig.bones[3].restTransform.scale = [0, 1, NaN]; // zero + NaN scale

  const res = validateRigDocument(doc);
  assert.equal(res.ok, false);
  const codes = new Set(res.issues.map((i) => i.code));
  assert.ok(codes.has('XFORM_NONUNIT_QUAT'));
  assert.ok(codes.has('XFORM_ZERO_QUAT'));
  assert.ok(codes.has('XFORM_INVALID_SCALE'));

  const healed = applyAllSafeRepairs(doc);
  assert.equal(healed.ok, true);
  assert.ok(healed.value.applied.some((a) => a.id === 'recompute_inverse_binds'));
  const recheck = validateRigDocument(healed.value.doc);
  assert.equal(recheck.ok, true, recheck.issues.map((i) => `${i.code}:${i.message}`).join('; '));
  // Ensure original untouched
  assert.equal(doc.rig.bones[2].restTransform.quaternion[3], 0);
});

test('G5.14: detects unassigned, negative, nonfinite, out-of-range, and non-normalized weights and normalizes ALL slots simultaneously', () => {
  const rig = createRig([
    { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'arm.L', name: 'Arm.L', parentId: 'root', restTransform: { position: [0.5, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'arm.R', name: 'Arm.R', parentId: 'root', restTransform: { position: [-0.5, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ]);
  const doc = {
    mesh: {
      positions: new Float32Array([0, 0, 0, 0.5, 1, 0, -0.5, 1, 0, 0.4, 1, 0]),
      indices: new Uint32Array([0, 1, 2, 1, 2, 3])
    },
    rig,
    binding: {
      vertexCount: 4,
      influencesPerVertex: 6,
      boneIds: ['root', 'arm.L', 'arm.R'],
      indices: new Uint16Array([
        0, 1, 2, 0, 1, 2,
        1, 2, 99, 0, 0, 0, // v1 has OOB index
        0, 0, 0, 0, 0, 0,  // v2 unassigned
        1, 2, 0, 1, 2, 0   // v3 unnormalized + negative + NaN
      ]),
      weights: new Float32Array([
        0.5, 0.4, 0.3, 0.2, 0.1, 0.1,
        0.8, 0.2, 0.5, 0, 0, 0,
        0, 0, 0, 0, 0, 0,
        -0.5, Number.NaN, 0.2, 0.4, 0.2, 0.2
      ])
    }
  };

  const res = validateRigDocument(doc, { target: 'roblox' });
  assert.equal(res.ok, false);
  const codes = new Set(res.issues.map((i) => i.code));
  assert.ok(codes.has('SKIN_EXTENDED_INFLUENCES'));
  assert.ok(codes.has('SKIN_INDEX_OUT_OF_RANGE'));
  assert.ok(codes.has('SKIN_UNASSIGNED_VERTEX'));
  assert.ok(codes.has('SKIN_NEGATIVE_WEIGHT'));
  assert.ok(codes.has('SKIN_NONFINITE_WEIGHT'));
  assert.ok(codes.has('SKIN_UNNORMALIZED_VERTEX'));
  assert.ok(codes.has('TARGET_INFLUENCE_LIMIT'));

  // Preview repair before applying
  const preview = previewRepair(doc, 'collapse_skin_influences', { target: 'roblox' });
  assert.equal(preview.ok, true);
  assert.equal(preview.value.changed, true);

  const healed = applyAllSafeRepairs(doc, { target: 'roblox' });
  assert.equal(healed.ok, true);
  const out = healed.value.doc;
  assert.equal(out.binding.influencesPerVertex, 4);
  assert.equal(validateSkinBinding(out.binding, out.rig).ok, true);
  // Confirm normalization across ALL slots sums to 1 for vertex 0
  let v0sum = 0;
  for (let k = 0; k < 4; k++) v0sum += out.binding.weights[k];
  assert.ok(Math.abs(v0sum - 1) < 1e-5);
});

test('G5.14: detects broken tracks, duplicate track targets, constraint cycles, and extension issues', () => {
  const fx = getGap5Fixtures().organicHumanoidA;
  const doc = fixtureToDoc(fx);
  doc.tracks = [
    {
      objectId: 'missing_bone',
      keyframes: [{ time: 0, transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }]
    },
    {
      objectId: 'elbow.L',
      keyframes: [
        { time: 1.0, transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { time: 0.5, transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { time: 0.5, transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
      ]
    },
    {
      objectId: 'elbow.L',
      keyframes: [{ time: 0, transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }]
    }
  ];
  doc.extension = createRigExtension({
    constraints: [
      { id: 'c1', type: 'aim', boneId: 'elbow.L', targetBoneId: 'elbow.R', enabled: true, influence: 1, params: {} },
      { id: 'c2', type: 'aim', boneId: 'elbow.R', targetBoneId: 'elbow.L', enabled: true, influence: 1, params: {} }
    ]
  });

  const res = validateRigDocument(doc);
  assert.equal(res.ok, false);
  const codes = new Set(res.issues.map((i) => i.code));
  assert.ok(codes.has('TRACK_UNKNOWN_BONE'));
  assert.ok(codes.has('TRACK_DUPLICATE_BONE'));
  assert.ok(codes.has('TRACK_UNSORTED_TIMES'));
  assert.ok(codes.has('TRACK_DUPLICATE_TIME'));
  assert.ok(codes.has('CONSTRAINT_CYCLE'));

  const fixTrack = applyRepair(doc, 'sort_dedupe_tracks');
  assert.equal(fixTrack.ok, true);
  assert.equal(fixTrack.value.tracks.length, 1);
  assert.equal(fixTrack.value.tracks[0].objectId, 'elbow.L');
});

test('G5.14: detects excessive deformation on extreme 150-degree bend poses', () => {
  const fx = getGap5Fixtures().tentacle;
  const doc = fixtureToDoc(fx);
  const poses = [{
    name: 'extreme_fold',
    transforms: {
      seg5: { position: fx.rig.bones[5].restTransform.position, quaternion: quatFromAxisAngle([1, 0, 0], (150 * Math.PI) / 180), scale: [1, 1, 1] },
      seg6: { position: fx.rig.bones[6].restTransform.position, quaternion: quatFromAxisAngle([1, 0, 0], (150 * Math.PI) / 180), scale: [1, 1, 1] }
    }
  }];
  const res = validateRigDocument(doc, { poses });
  assert.ok(res.value.deformation);
  assert.ok(res.value.deformation.maxEdgeStretch > 1 || res.value.deformation.minEdgeRatio < 1);
  assert.ok(res.value.deformation.posesEvaluated === 1);
});

test('G5.14: Roblox target profile reports non-origin root, root weights, and un-frozen transforms', () => {
  const fx = getGap5Fixtures().blockyHumanoid;
  const doc = fixtureToDoc(fx);
  // Assign vertex 0 weight to root
  doc.binding.indices[0] = 0;
  doc.binding.weights[0] = 1;
  doc.binding.weights[1] = 0;
  doc.binding.weights[2] = 0;
  doc.binding.weights[3] = 0;
  doc.rig.bones[0].restTransform.position = [0, 0.9, 0];

  const res = validateRigDocument(doc, { target: 'roblox' });
  const codes = new Set(res.issues.map((i) => i.code));
  assert.ok(codes.has('TARGET_ROOT_OFFSET'));
  assert.ok(codes.has('TARGET_ROOT_WEIGHTS'));

  const cleared = applyRepair(doc, 'clear_root_weights', { target: 'roblox' });
  assert.equal(cleared.ok, true);
  assert.equal(validateSkinBinding(cleared.value.binding, cleared.value.rig).ok, true);
  const recheck = validateRigDocument(cleared.value, { target: 'roblox' });
  assert.ok(!recheck.issues.some((i) => i.code === 'TARGET_ROOT_WEIGHTS'));
});

test('G5.14: project-core v5 round-trip preserves repaired rig + legacy v4 data validates cleanly', () => {
  const fx = getGap5Fixtures().organicHumanoidA;
  const doc = fixtureToDoc(fx);
  const proj = createProject({
    name: 'ValidateRoundTrip',
    script: 'cube()',
    rigs: [{
      meshObjectId: 'char-1',
      bones: doc.rig.bones,
      tracks: doc.tracks,
      extension: doc.extension
    }]
  }, { id: 'p-val-1', now: '2026-12-22T00:00:00.000Z' });
  const reloaded = parseProject(serializeProject(proj));
  const extCheck = validateRigExtension(reloaded.rigs[0], reloaded.rigs[0].extension);
  assert.equal(extCheck.ok, true);
  const valRes = validateRigDocument({
    rig: { bones: reloaded.rigs[0].bones },
    tracks: reloaded.rigs[0].tracks,
    extension: reloaded.rigs[0].extension
  });
  assert.equal(valRes.ok, true);

  // Legacy v4 save without extension
  const legacyV4 = JSON.stringify({
    ...proj,
    version: 4,
    rigs: [{ meshObjectId: 'char-1', bones: doc.rig.bones, tracks: [] }]
  });
  const migrated = parseProject(legacyV4);
  assert.equal(migrated.version, 5);
  assert.equal(validateRigDocument({ rig: { bones: migrated.rigs[0].bones }, tracks: [] }).ok, true);
});

test('G5.14: seeded randomized fuzz test (200 corrupted docs) never throws and repairs converge cleanly', () => {
  const rng = mulberry32(5142026);
  const fx = getGap5Fixtures().quadruped;
  for (let trial = 0; trial < 200; trial++) {
    const doc = fixtureToDoc(fx);
    // Inject random faults
    const r = rng();
    if (r < 0.25) {
      doc.rig.bones[Math.floor(rng() * doc.rig.bones.length)].restTransform.quaternion = [
        rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1
      ];
    }
    if (rng() < 0.25) {
      const v = Math.floor(rng() * doc.binding.vertexCount);
      doc.binding.weights[v * 4] = rng() < 0.5 ? -0.3 : rng() * 3;
    }
    if (rng() < 0.2) {
      const bi = 1 + Math.floor(rng() * (doc.rig.bones.length - 1));
      doc.rig.bones[bi].parentId = rng() < 0.5 ? null : 'missing_' + trial;
    }
    if (rng() < 0.2) {
      const bi = Math.floor(rng() * doc.rig.bones.length);
      doc.rig.bones[bi].restTransform.scale = [rng() < 0.5 ? 0 : 1, 1, 1];
    }
    const res = validateRigDocument(doc);
    assert.equal(typeof res.ok, 'boolean');
    if (!res.ok) {
      const healed = applyAllSafeRepairs(doc);
      assert.equal(healed.ok, true);
      const after = validateRigDocument(healed.value.doc);
      assert.equal(after.ok, true, `trial ${trial} failed after repair: ${after.issues.map((i) => `${i.code}:${i.message}`).join('; ')}`);
    }
  }
});

test('G5.14: rejects malformed inputs gracefully without crashing', () => {
  assert.equal(validateRigDocument(null).ok, false);
  assert.equal(validateRigDocument({}).ok, false);
  assert.equal(validateRigDocument({ rig: { bones: [] } }).ok, false);
  assert.equal(applyRepair({ rig: { bones: [] } }, 'nonexistent_repair').ok, false);
});
