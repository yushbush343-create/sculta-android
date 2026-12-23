import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RIG_EXT_SCHEMA,
  RIG_EXT_VERSION,
  RIG_CONVENTIONS,
  CONSTRAINT_TYPES,
  composeMatrix,
  multiply,
  invert,
  transformPoint,
  worldRestMatrices,
  inverseBindMatrices,
  worldPoseMatrices,
  quatNormalize,
  quatMultiply,
  quatInverse,
  quatRotateVec,
  quatFromAxisAngle,
  quatFromEulerXYZ,
  quatSlerp,
  createRigExtension,
  validateRigExtension,
  assertRigExtension,
  validateSkinBinding,
  validateMcpToolDefs,
  assertPanelHost,
  makeIssue,
  okResult,
  failResult
} from '../app/src/main/assets/js/rig-contract.mjs';
import { createRig } from '../app/src/main/assets/js/rigging-core.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

function approx(a, b, eps = 1e-6) {
  assert.ok(Math.abs(a - b) <= eps, `Expected ${a} ≈ ${b} (eps=${eps})`);
}

test('rig contract exposes documented conventions and all constraint types', () => {
  assert.equal(RIG_CONVENTIONS.handedness, 'right-handed');
  assert.deepEqual(RIG_CONVENTIONS.upAxis, [0, 1, 0]);
  assert.equal(RIG_CONVENTIONS.quaternionOrder, 'xyzw');
  assert.equal(RIG_CONVENTIONS.matrixOrder, 'column-major');
  assert.deepEqual(CONSTRAINT_TYPES, [
    'hinge', 'swingTwist', 'cone', 'rotationLimit', 'translationLimit',
    'aim', 'copyTransform', 'parent', 'ik', 'stretchTo'
  ]);
});

test('quaternion and column-major matrix helpers invert cleanly', () => {
  const q = quatFromAxisAngle([0, 1, 0], Math.PI / 2);
  const v = quatRotateVec(q, [1, 0, 0]);
  approx(v[0], 0); approx(v[1], 0); approx(v[2], -1);
  const qInv = quatInverse(q);
  const back = quatRotateVec(quatMultiply(q, qInv), [1, 2, 3]);
  approx(back[0], 1); approx(back[1], 2); approx(back[2], 3);
  const mid = quatSlerp([0, 0, 0, 1], q, 0.5);
  approx(Math.hypot(...mid), 1);
  const euler = quatFromEulerXYZ(0.3, -0.4, 0.2);
  approx(Math.hypot(...quatNormalize(euler)), 1);

  const m = composeMatrix({ position: [2, -3, 5], quaternion: q, scale: [2, 3, 4] });
  const inv = invert(m);
  const prod = multiply(m, inv);
  for (let i = 0; i < 16; i++) approx(prod[i], i % 5 === 0 ? 1 : 0, 1e-5);
  const p = [1, 2, 3];
  const rt = transformPoint(inv, transformPoint(m, p));
  for (let k = 0; k < 3; k++) approx(rt[k], p[k], 1e-5);
});

test('worldRestMatrices and inverseBindMatrices are exact inverses', () => {
  const rig = createRig([
    { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 1, 0], quaternion: quatFromAxisAngle([0, 1, 0], 0.4), scale: [1, 1, 1] } },
    { id: 'child', name: 'Child', parentId: 'root', restTransform: { position: [0, 2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ]);
  const world = worldRestMatrices(rig);
  const ibm = inverseBindMatrices(rig);
  const pose = worldPoseMatrices(rig);
  for (let i = 0; i < rig.bones.length; i++) {
    const prod = multiply(pose[i], ibm[i]);
    for (let k = 0; k < 16; k++) approx(prod[k], k % 5 === 0 ? 1 : 0, 1e-5);
    for (let k = 0; k < 16; k++) approx(world[i][k], pose[i][k], 1e-6);
  }
});

test('validateRigExtension checks schema, bones, constraints, and repairs', () => {
  const rig = createRig([
    { id: 'root', name: 'Root', parentId: null },
    { id: 'arm', name: 'Arm', parentId: 'root' }
  ]);
  const ext = createRigExtension({
    boneMeta: { arm: { side: 'L', tags: ['limb'], length: 0.5 } },
    constraints: [{ id: 'c1', type: 'hinge', boneId: 'arm', targetBoneId: 'root', params: { min: 0, max: 1.5 }, enabled: true, influence: 0.8 }]
  });
  assert.equal(ext.schema, RIG_EXT_SCHEMA);
  assert.equal(ext.version, RIG_EXT_VERSION);
  const ok = validateRigExtension(rig, ext);
  assert.equal(ok.ok, true);
  assert.equal(assertRigExtension(rig, ext).constraints.length, 1);

  const bad = validateRigExtension(rig, {
    ...ext,
    constraints: [
      { id: 'bad1', type: 'bogus', boneId: 'missing', influence: 2 }
    ]
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.length >= 3);

  const issue = makeIssue('TEST', 'warning', 'msg', { boneId: 'arm', repair: { id: 'r1', label: 'Fix', apply: (d) => d } });
  assert.equal(okResult(1, [issue]).ok, true);
  assert.equal(failResult(issue).ok, false);
});

test('validateSkinBinding validates normalization across all slots including >4 influences', () => {
  const rig = createRig([{ id: 'root', parentId: null }, { id: 'b1', parentId: 'root' }]);
  const good = {
    vertexCount: 2,
    influencesPerVertex: 4,
    boneIds: ['root', 'b1'],
    indices: new Uint16Array([0, 1, 0, 0, 1, 0, 0, 0]),
    weights: new Float32Array([0.6, 0.4, 0, 0, 1, 0, 0, 0])
  };
  assert.equal(validateSkinBinding(good, rig).ok, true);

  const six = {
    vertexCount: 1,
    influencesPerVertex: 6,
    boneIds: ['root', 'b1'],
    indices: new Uint16Array([0, 1, 0, 1, 0, 1]),
    weights: new Float32Array([0.2, 0.2, 0.2, 0.2, 0.1, 0.1])
  };
  const sixRes = validateSkinBinding(six, rig);
  assert.equal(sixRes.ok, true);
  assert.ok(sixRes.issues.some((i) => i.code === 'SKIN_EXTENDED_INFLUENCES' && i.severity === 'warning'));

  const badSum = {
    ...good,
    weights: new Float32Array([0.6, 0.6, 0, 0, 1, 0, 0, 0])
  };
  assert.equal(validateSkinBinding(badSum, rig).ok, false);
});

test('MCP tool and panel host guards validate contract shapes', () => {
  const ok = validateMcpToolDefs([{
    name: 'sculta_rig_test',
    description: 'Test tool',
    inputSchema: { type: 'object', properties: {} },
    handler: () => ({ ok: true })
  }]);
  assert.equal(ok.ok, true);
  assert.equal(validateMcpToolDefs([{ name: 'bad', description: '', inputSchema: {}, handler: null }]).ok, false);
  assert.throws(() => assertPanelHost({}), /getRig/);
  assert.doesNotThrow(() => assertPanelHost({ root: null, viewport: null, getRig: () => null, setRig: () => {}, getMesh: () => null }));
});

test('all Gap 5 procedural fixtures are valid and cover required archetypes', () => {
  const fixtures = getGap5Fixtures();
  const expected = [
    'blockyHumanoid', 'organicHumanoidA', 'organicHumanoidB', 'quadruped',
    'spider', 'sixArmedMonster', 'wingedTailedCreature', 'tentacle',
    'faceRig', 'multiRootCandidate'
  ];
  assert.deepEqual(Object.keys(fixtures).sort(), expected.sort());
  for (const [name, fx] of Object.entries(fixtures)) {
    assert.ok(fx.mesh.positions instanceof Float32Array && fx.mesh.positions.length >= 24, `${name} positions`);
    assert.ok(fx.mesh.indices instanceof Uint32Array && fx.mesh.indices.length % 3 === 0, `${name} indices`);
    assert.ok(fx.rig.bones.length >= 2, `${name} bones`);
    const skinRes = validateSkinBinding(fx.binding, fx.rig);
    assert.equal(skinRes.ok, true, `${name} skin: ${skinRes.issues.map((i) => i.message).join('; ')}`);
    const extRes = validateRigExtension(fx.rig, fx.extension);
    assert.equal(extRes.ok, true, `${name} ext: ${extRes.issues.map((i) => i.message).join('; ')}`);
  }
  const roots = fixtures.multiRootCandidate.rawBones.filter((b) => b.parentId === null);
  assert.equal(roots.length, 2);
});
