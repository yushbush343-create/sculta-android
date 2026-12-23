import test from 'node:test';
import assert from 'node:assert/strict';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';
import {
  quatFromAxisAngle,
  validateRigExtension,
  validateSkinBinding
} from '../app/src/main/assets/js/rig-contract.mjs';
import {
  createProject,
  parseProject,
  serializeProject
} from '../app/src/main/assets/js/project-core.mjs';
import { starter } from '../app/src/main/assets/js/r15.mjs';
import {
  addRigidConnectorOp,
  assignSegmentBoneOp,
  bindRigidSegments,
  bindRigidSegmentsOp,
  detectConnectedSegments,
  evaluateRigidPose,
  mergeRigidSegmentsOp,
  r15ToRigidDoc,
  setSegmentCollisionOp,
  setSegmentPivotOp,
  splitRigidSegmentOp,
  verifyRigidPoseIntegrity
} from '../app/src/main/assets/js/rigid-bind.mjs';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeDocFromBlocky() {
  const f = getGap5Fixtures().blockyHumanoid;
  const segments = f.segments.map((s) => ({
    id: s.boneId,
    boneId: s.boneId,
    startVertex: s.startVertex,
    endVertex: s.endVertex,
    collision: { type: 'box', enabled: true },
    connector: s.boneId === 'pack'
      ? { parentBoneId: 'torso', anchor: [0, 1.22, -0.15], mode: 'rigid-socket' }
      : undefined
  }));
  return { rig: f.rig, mesh: f.mesh, binding: f.binding, extension: f.extension, segments };
}

test('G5.01: detects connected segments in blockyHumanoid fixture', () => {
  const { mesh, segments } = getGap5Fixtures().blockyHumanoid;
  const found = detectConnectedSegments(mesh.positions, mesh.indices);
  assert.equal(found.length, segments.length);
  for (const seg of found) {
    assert.ok(seg.vertexIndices.length >= 8);
    assert.ok(seg.triangleCount >= 12);
    assert.equal(seg.zeroAreaTriangles, 0);
    assert.ok(seg.size.every((n) => n > 0));
    assert.ok(seg.surfaceArea > 0);
  }
});

test('G5.01: binds blocky humanoid with exact rigid 1.0 weights and valid contract extension', () => {
  const doc = makeDocFromBlocky();
  const res = bindRigidSegments(doc.rig, doc.mesh, doc.segments, { strict: true });
  assert.equal(res.ok, true, res.issues.map((i) => i.message).join('; '));
  const { binding, extension, segmentReport } = res.value;
  assert.equal(validateSkinBinding(binding, doc.rig).ok, true);
  assert.equal(validateRigExtension(doc.rig, extension).ok, true);

  for (let v = 0; v < binding.vertexCount; v++) {
    const base = v * binding.influencesPerVertex;
    assert.equal(binding.weights[base], 1);
    assert.equal(binding.weights[base + 1], 0);
    assert.equal(binding.weights[base + 2], 0);
    assert.equal(binding.weights[base + 3], 0);
  }
  assert.equal(segmentReport.unassignedCount, 0);
  assert.equal(segmentReport.segmentCount, doc.segments.length);
  assert.deepEqual(extension.boneMeta.pack.attachment.collision, { type: 'box', enabled: true });
  assert.equal(extension.boneMeta.pack.attachment.connector.parentBoneId, 'torso');
});

test('G5.01: posing 0-180 deg preserves rigidity, proportions, zero shearing, and zero connector gap', () => {
  const doc = makeDocFromBlocky();
  const bound = bindRigidSegments(doc.rig, doc.mesh, doc.segments, { strict: true });
  assert.equal(bound.ok, true);
  const { binding, extension } = bound.value;

  const angles = [0, 30, 60, 90, 120, 130, 150, 180];
  const report = verifyRigidPoseIntegrity(doc.rig, doc.mesh, binding, extension, {
    bones: ['head', 'shoulder.L', 'shoulder.R', 'hip.L', 'hip.R', 'pack'],
    anglesDeg: angles,
    axes: [[1, 0, 0], [0, 0, 1], [0, 1, 0]],
    segments: doc.segments
  });
  assert.equal(report.ok, true, report.issues.map((i) => i.message).join('; '));
  assert.equal(report.value.nonRigidVertices, 0);
  assert.ok(report.value.maxEdgeError < 1e-4, `edge err=${report.value.maxEdgeError}`);
  assert.ok(report.value.maxAreaError < 1e-4, `area err=${report.value.maxAreaError}`);
  assert.ok(report.value.maxConnectorGap < 1e-4, `connector gap=${report.value.maxConnectorGap}`);
  assert.ok(report.value.testedPoses >= angles.length * 6);
});

test('G5.01: pure editor ops are snapshot-safe and support exact undo/redo', () => {
  const baseDoc = makeDocFromBlocky();
  const snap0 = structuredClone(baseDoc);

  const d1 = bindRigidSegmentsOp(baseDoc, { segments: baseDoc.segments, strict: true });
  assert.equal(d1.ok, true);
  assert.deepEqual(baseDoc.binding, snap0.binding);
  assert.deepEqual(baseDoc.extension, snap0.extension);

  const snap1 = structuredClone(d1.value);
  const d2 = setSegmentPivotOp(d1.value, { segmentId: 'pack', pivot: [0, 1.25, -0.18] });
  assert.equal(d2.ok, true);
  assert.deepEqual(d1.value, snap1);
  assert.deepEqual(d2.value.extension.boneMeta.pack.attachment.pivot, [0, 1.25, -0.18]);

  const d3 = setSegmentCollisionOp(d2.value, { segmentId: 'head', collision: { type: 'sphere', radius: 0.2 } });
  assert.equal(d3.ok, true);
  assert.equal(d2.value.extension.boneMeta.head.attachment.collision.type, 'box');
  assert.equal(d3.value.extension.boneMeta.head.attachment.collision.type, 'sphere');

  const d4 = assignSegmentBoneOp(d3.value, { segmentId: 'pack', boneId: 'root' });
  assert.equal(d4.ok, true);
  const packSeg = d4.value.segments.find((s) => s.id === 'pack');
  assert.equal(packSeg.boneId, 'root');
  assert.equal(validateSkinBinding(d4.value.binding, d4.value.rig).ok, true);

  const d5 = addRigidConnectorOp(d4.value, {
    fromSegmentId: 'torso',
    toSegmentId: 'pack',
    anchor: [0, 1.2, -0.15],
    mode: 'ball'
  });
  assert.equal(d5.ok, true);
  assert.equal(d5.value.extension.boneMeta.root.attachment.connector.mode, 'ball');
  assert.equal(d5.value.extension.boneMeta.pack.rigidSegmentId, undefined);

  // Split torso into two sub-segments and merge back
  const torsoSeg = d5.value.segments.find((s) => s.id === 'torso');
  const firstHalf = [torsoSeg.startVertex, torsoSeg.startVertex + 1, torsoSeg.startVertex + 2, torsoSeg.startVertex + 3];
  const d6 = splitRigidSegmentOp(d5.value, {
    segmentId: 'torso',
    newSegmentId: 'torso_lower',
    newBoneId: 'root',
    vertexIndices: firstHalf
  });
  assert.equal(d6.ok, true);
  assert.equal(d6.value.segments.length, d5.value.segments.length + 1);
  assert.equal(validateSkinBinding(d6.value.binding, d6.value.rig).ok, true);

  const d7 = mergeRigidSegmentsOp(d6.value, { sourceSegmentId: 'torso_lower', targetSegmentId: 'torso' });
  assert.equal(d7.ok, true);
  assert.equal(d7.value.segments.length, d5.value.segments.length);
  assert.equal(validateSkinBinding(d7.value.binding, d7.value.rig).ok, true);

  // Verify original doc never mutated
  assert.deepEqual(baseDoc.segments, snap0.segments);
  assert.deepEqual(baseDoc.extension, snap0.extension);
});

test('G5.01: preserves rigid extension metadata through project-core v5 save/reopen and legacy v4 migration', () => {
  const doc = makeDocFromBlocky();
  const res = bindRigidSegmentsOp(doc, { segments: doc.segments, strict: true });
  assert.equal(res.ok, true);
  const { extension } = res.value;

  const project = createProject({
    name: 'Blocky Rigid Save Test',
    script: 'cube(1);',
    rigs: [{
      meshObjectId: 'blocky-mesh',
      bones: doc.rig.bones.map(({ id, name, parentId, restTransform }) => ({ id, name, parentId, restTransform })),
      tracks: [],
      extension
    }]
  });
  const reopened = parseProject(serializeProject(project));
  assert.equal(reopened.version, 5);
  const ext = reopened.rigs[0].extension;
  assert.equal(validateRigExtension(doc.rig, ext).ok, true);
  assert.deepEqual(ext.boneMeta.pack.attachment.collision, { type: 'box', enabled: true });
  assert.equal(ext.boneMeta.torso.rigidSegmentId, 'torso');

  // Legacy v4 save strips extension cleanly without failing
  const legacyV4 = { ...JSON.parse(serializeProject(project)), version: 4 };
  const migrated = parseProject(legacyV4);
  assert.equal(migrated.version, 5);
  assert.equal(migrated.rigs[0].extension, undefined);
});

test('G5.01: rejects malformed inputs, duplicate IDs, unknown bones, overlaps, zero-area and unassigned vertices', () => {
  const doc = makeDocFromBlocky();

  // NaN positions
  const badPositions = new Float32Array(doc.mesh.positions);
  badPositions[0] = NaN;
  const rNan = bindRigidSegments(doc.rig, { positions: badPositions, indices: doc.mesh.indices }, doc.segments);
  assert.equal(rNan.ok, false);
  assert.ok(rNan.issues.some((i) => i.code === 'RIGID_INVALID_MESH'));

  // Duplicate segment IDs
  const dupSegs = [doc.segments[0], { ...doc.segments[1], id: doc.segments[0].id }];
  const rDup = bindRigidSegments(doc.rig, doc.mesh, dupSegs);
  assert.equal(rDup.ok, false);
  assert.ok(rDup.issues.some((i) => i.code === 'RIGID_DUPLICATE_SEGMENT'));

  // Unknown boneId
  const badBone = [{ id: 'x', boneId: 'nonexistent', startVertex: 0, endVertex: 4 }];
  const rBone = bindRigidSegments(doc.rig, doc.mesh, badBone);
  assert.equal(rBone.ok, false);
  assert.ok(rBone.issues.some((i) => i.code === 'RIGID_UNKNOWN_BONE'));

  // Overlapping vertices
  const overlap = [
    { id: 'a', boneId: 'torso', startVertex: 0, endVertex: 6 },
    { id: 'b', boneId: 'head', startVertex: 4, endVertex: 10 }
  ];
  const rOverlap = bindRigidSegments(doc.rig, doc.mesh, overlap, { strict: true });
  assert.equal(rOverlap.ok, false);
  assert.ok(rOverlap.issues.some((i) => i.code === 'RIGID_VERTEX_OVERLAP'));

  // Unassigned vertices strict vs fallback
  const partial = [doc.segments[0]];
  const rStrict = bindRigidSegments(doc.rig, doc.mesh, partial, { strict: true });
  assert.equal(rStrict.ok, false);
  assert.ok(rStrict.issues.some((i) => i.code === 'RIGID_UNASSIGNED_VERTICES'));

  const rFallback = bindRigidSegments(doc.rig, doc.mesh, partial, { strict: false, fallbackBoneId: 'root' });
  assert.equal(rFallback.ok, true);
  assert.ok(rFallback.value.segmentReport.unassignedCount > 0);
  assert.ok(rFallback.issues.some((i) => i.severity === 'warning' && i.code === 'RIGID_UNASSIGNED_FALLBACK'));
  assert.equal(validateSkinBinding(rFallback.value.binding, doc.rig).ok, true);

  // Invalid collision intent
  const badCol = [{ ...doc.segments[0], collision: { type: 'banana' } }];
  const rCol = bindRigidSegments(doc.rig, doc.mesh, badCol, { strict: false });
  assert.equal(rCol.ok, false);
  assert.ok(rCol.issues.some((i) => i.code === 'RIGID_INVALID_COLLISION'));

  // Zero-area triangle detection
  const degPos = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]);
  const degIdx = new Uint32Array([0, 1, 2]);
  const segs = detectConnectedSegments(degPos, degIdx);
  assert.equal(segs.length, 1);
  assert.equal(segs[0].zeroAreaTriangles, 1);
});

test('G5.01: seeded randomized rigid multi-segment rigs preserve exact edge lengths under random poses', () => {
  const rng = makeRng(0x5A17BEEF);
  const base = makeDocFromBlocky();
  const res = bindRigidSegments(base.rig, base.mesh, base.segments, { strict: true });
  assert.equal(res.ok, true);
  const { binding } = res.value;
  const poseBones = ['torso', 'head', 'shoulder.L', 'arm.L', 'shoulder.R', 'arm.R', 'hip.L', 'leg.L', 'hip.R', 'leg.R', 'pack'];

  // Collect intra-segment edges
  const edges = [];
  for (const s of base.segments) {
    for (let v = s.startVertex; v < s.endVertex - 1; v++) {
      edges.push([v, v + 1]);
    }
  }
  const dist = (arr, a, b) => Math.hypot(
    arr[a * 3] - arr[b * 3],
    arr[a * 3 + 1] - arr[b * 3 + 1],
    arr[a * 3 + 2] - arr[b * 3 + 2]
  );

  for (let trial = 0; trial < 200; trial++) {
    const pose = {};
    for (const bid of poseBones) {
      const bone = base.rig.bones[base.rig.boneIndexById.get(bid)];
      const ax = rng() * 2 - 1, ay = rng() * 2 - 1, az = rng() * 2 - 1;
      const angle = (rng() * 2 - 1) * Math.PI;
      pose[bid] = {
        position: [...bone.restTransform.position],
        quaternion: quatFromAxisAngle([ax, ay, az], angle),
        scale: [1, 1, 1]
      };
    }
    const posed = evaluateRigidPose(base.rig, base.mesh, binding, pose);
    for (const [a, b] of edges) {
      const d0 = dist(base.mesh.positions, a, b);
      const d1 = dist(posed, a, b);
      assert.ok(Math.abs(d1 - d0) < 1e-4, `trial ${trial} edge ${a}-${b}: ${d0} -> ${d1}`);
    }
  }
});

test('G5.01: r15ToRigidDoc adapts Harbor and Summit starters with rigid 1.0 weights and zero shear', () => {
  for (const kind of ['Harbor', 'Summit']) {
    const { root } = starter(kind, 100);
    const adapted = r15ToRigidDoc(root);
    assert.equal(adapted.ok, true, adapted.issues.map((i) => i.message).join('; '));
    const { rig, mesh, binding, extension, segments } = adapted.value;
    assert.equal(segments.length, 15);
    assert.equal(validateSkinBinding(binding, rig).ok, true);
    assert.equal(validateRigExtension(rig, extension).ok, true);
    const check = verifyRigidPoseIntegrity(rig, mesh, binding, extension, {
      bones: ['Head', 'LeftUpperArm', 'LeftLowerArm', 'RightUpperLeg'],
      anglesDeg: [0, 45, 90, 120],
      axes: [[1, 0, 0], [0, 0, 1]],
      segments
    });
    assert.equal(check.ok, true, `${kind}: ${check.issues.map((i) => i.message).join('; ')}`);
    assert.equal(check.value.nonRigidVertices, 0);
    assert.ok(check.value.maxEdgeError < 1e-4);
  }
});
