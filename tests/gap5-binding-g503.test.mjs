import test from 'node:test';
import assert from 'node:assert/strict';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';
import {
  validateRigExtension,
  validateSkinBinding,
  worldRestMatrices
} from '../app/src/main/assets/js/rig-contract.mjs';
import {
  createProject,
  parseProject,
  serializeProject
} from '../app/src/main/assets/js/project-core.mjs';
import {
  CREATURE_TEMPLATES,
  autoRigCreature,
  inferCreatureBranches,
  overrideCreatureBranchOp,
  rebuildCreatureRigOp,
  verifyCreatureRig
} from '../app/src/main/assets/js/creature-autorig.mjs';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const CREATURE_CASES = [
  ['quadruped', 'quadruped'],
  ['spider', 'spider'],
  ['sixArmedMonster', 'sixArmedMonster'],
  ['wingedTailedCreature', 'wingedTailed'],
  ['tentacle', 'tentacle']
];

test('G5.03: autoRigCreature handles all nonhuman fixtures with valid rig, binding, extension, and zero defects', () => {
  const fixtures = getGap5Fixtures();
  for (const [fixtureName, template] of CREATURE_CASES) {
    const f = fixtures[fixtureName];
    const res = autoRigCreature(f.mesh, { template });
    assert.equal(res.ok, true, `${fixtureName}: ${res.issues.map((i) => i.message).join('; ')}`);
    const { rig, binding, extension, verification, branches } = res.value;
    assert.ok(branches.length >= 1, `${fixtureName} should infer branches`);
    assert.equal(validateSkinBinding(binding, rig).ok, true, `${fixtureName} skin invalid`);
    assert.equal(validateRigExtension(rig, extension).ok, true, `${fixtureName} ext invalid`);
    assert.equal(verification.disconnectedBones, 0, `${fixtureName} disconnected bones`);
    assert.equal(verification.limbSwaps, 0, `${fixtureName} limb swaps`);
    assert.equal(verification.wrongSideVertices, 0, `${fixtureName} wrong-side weights`);
    assert.equal(verification.ok, true, `${fixtureName}: ${verification.issues.map((i) => i.message).join('; ')}`);
  }
});

test('G5.03: inferCreatureBranches detects side, axis, length, and contact points', () => {
  const fixtures = getGap5Fixtures();
  const spiderBranches = inferCreatureBranches(fixtures.spider.mesh);
  assert.ok(spiderBranches.length >= 8, `expected >= 8 spider branches, got ${spiderBranches.length}`);
  for (const b of spiderBranches) {
    assert.equal(b.axis.length, 3);
    assert.ok(Math.abs(Math.hypot(...b.axis) - 1) < 1e-4);
    assert.ok(b.contactPoint.every(Number.isFinite));
    assert.ok(['L', 'R', 'C'].includes(b.side));
    assert.ok(b.confidence >= 0 && b.confidence <= 1);
  }
  const leftCount = spiderBranches.filter((b) => b.side === 'L').length;
  const rightCount = spiderBranches.filter((b) => b.side === 'R').length;
  assert.ok(leftCount >= 4 && rightCount >= 4, `L=${leftCount}, R=${rightCount}`);
});

test('G5.03: humanoidMonster template fits organicHumanoid with optional jaw and tail', () => {
  const f = getGap5Fixtures().organicHumanoidA;
  const res = autoRigCreature(f.mesh, { template: 'humanoidMonster', includeJaw: true, tailSegments: 3 });
  assert.equal(res.ok, true, res.issues.map((i) => i.message).join('; '));
  const ids = new Set(res.value.rig.bones.map((b) => b.id));
  assert.ok(ids.has('jaw'));
  assert.ok(ids.has('tail1') && ids.has('tail2') && ids.has('tail3'));
  assert.equal(res.value.verification.wrongSideVertices, 0);
  assert.equal(res.value.verification.limbSwaps, 0);
});

test('G5.03: auto-detection classifies quadruped, spider, sixArmed, wingedTailed, tentacle or falls back safely', () => {
  const fixtures = getGap5Fixtures();
  const autoQuad = autoRigCreature(fixtures.quadruped.mesh, { template: 'auto' });
  assert.equal(autoQuad.ok, true);
  assert.ok(CREATURE_TEMPLATES.includes(autoQuad.value.template));

  const autoTent = autoRigCreature(fixtures.tentacle.mesh, { template: 'auto' });
  assert.equal(autoTent.ok, true);
  assert.equal(autoTent.value.template, 'tentacle');

  // Degenerate flat pancake falls back gracefully with warning rather than crashing
  const flat = {
    positions: new Float32Array([0, 0, 0, 0.2, 0.01, 0, 0, 0.01, 0.2, -0.2, 0.01, -0.2]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3])
  };
  const fallbackRes = autoRigCreature(flat, { template: 'auto' });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.value.usedManualFallback, true);
  assert.ok(fallbackRes.issues.some((i) => i.code === 'CREATURE_FALLBACK_USED'));
});

test('G5.03: manual branch override & rebuild ops are pure and snapshot-safe', () => {
  const f = getGap5Fixtures().sixArmedMonster;
  const init = autoRigCreature(f.mesh, { template: 'sixArmedMonster' });
  assert.equal(init.ok, true);
  const doc0 = { mesh: f.mesh, ...init.value };
  const snap0 = structuredClone(doc0);

  const firstBranch = doc0.branches[0];
  const d1 = overrideCreatureBranchOp(doc0, { branchId: firstBranch.id, typeHint: 'wing', side: firstBranch.side });
  assert.equal(d1.ok, true);
  assert.deepEqual(doc0.branches, snap0.branches);
  assert.equal(d1.value.branches[0].typeHint, 'wing');
  assert.equal(d1.value.branches[0].manualOverride, true);

  const d2 = rebuildCreatureRigOp(d1.value, { template: 'wingedTailed', tailSegments: 4 });
  assert.equal(d2.ok, true);
  assert.equal(d2.value.template, 'wingedTailed');
  assert.equal(d1.value.template, 'sixArmedMonster');
});

test('G5.03: verifyCreatureRig detects injected limb swaps and wrong-side weights', () => {
  const f = getGap5Fixtures().sixArmedMonster;
  const res = autoRigCreature(f.mesh, { template: 'sixArmedMonster' });
  assert.equal(res.ok, true);
  const { rig, binding, extension } = res.value;

  // Inject a wrong-side weight: assign a +X vertex 100% to arm1_sh.R
  const badWeights = new Float32Array(binding.weights);
  const badIndices = new Uint16Array(binding.indices);
  const rightArmIdx = rig.boneIndexById.get('arm1_sh.R');
  let posVertex = -1;
  for (let v = 0; v < binding.vertexCount; v++) {
    if (f.mesh.positions[v * 3] > 0.5) { posVertex = v; break; }
  }
  assert.ok(posVertex >= 0);
  badIndices[posVertex * 4] = rightArmIdx;
  badWeights[posVertex * 4] = 1;
  badWeights[posVertex * 4 + 1] = 0;
  badWeights[posVertex * 4 + 2] = 0;
  badWeights[posVertex * 4 + 3] = 0;
  const badBinding = { ...binding, indices: badIndices, weights: badWeights };
  const check = verifyCreatureRig(rig, badBinding, extension, f.mesh);
  assert.equal(check.ok, false);
  assert.ok(check.wrongSideVertices >= 1);

  // Inject a limb swap: negate X on shoulder.L in bone rest transform
  const swappedBones = rig.bones.map((b) =>
    b.id === 'arm1_sh.L'
      ? { ...b, restTransform: { ...b.restTransform, position: [-Math.abs(b.restTransform.position[0]), b.restTransform.position[1], b.restTransform.position[2]] } }
      : b
  );
  const swappedRig = { ...rig, bones: swappedBones };
  const swapCheck = verifyCreatureRig(swappedRig, binding, extension, f.mesh);
  assert.equal(swapCheck.ok, false);
  assert.ok(swapCheck.limbSwaps >= 1);
});

test('G5.03: persists creature rig extension through project-core v5 round-trip', () => {
  const f = getGap5Fixtures().wingedTailedCreature;
  const res = autoRigCreature(f.mesh, { template: 'wingedTailed', tailSegments: 6 });
  assert.equal(res.ok, true);
  const { rig, extension } = res.value;
  const project = createProject({
    name: 'Creature Save Test',
    script: 'sphere(1);',
    rigs: [{
      meshObjectId: 'creature-mesh',
      bones: rig.bones.map(({ id, name, parentId, restTransform }) => ({ id, name, parentId, restTransform })),
      tracks: [],
      extension
    }]
  });
  const reopened = parseProject(serializeProject(project));
  assert.equal(reopened.version, 5);
  assert.equal(validateRigExtension(rig, reopened.rigs[0].extension).ok, true);
  const worldMats = worldRestMatrices(rig);
  assert.equal(worldMats.length, rig.bones.length);
});

test('G5.03: seeded randomized creature scale/offset transforms produce valid rigs with zero wrong-side leakage', () => {
  const rng = makeRng(0xC8EA708E);
  const fixtures = getGap5Fixtures();
  for (let i = 0; i < 40; i++) {
    const [fixName, tpl] = CREATURE_CASES[i % CREATURE_CASES.length];
    const src = fixtures[fixName].mesh;
    const scale = 0.4 + rng() * 3.2;
    const ox = (rng() - 0.5) * 4;
    const oy = (rng() - 0.5) * 2;
    const oz = (rng() - 0.5) * 4;
    const pos = new Float32Array(src.positions.length);
    for (let v = 0; v < src.positions.length; v += 3) {
      pos[v] = src.positions[v] * scale + ox;
      pos[v + 1] = src.positions[v + 1] * scale + oy;
      pos[v + 2] = src.positions[v + 2] * scale + oz;
    }
    const res = autoRigCreature({ positions: pos, indices: src.indices }, { template: tpl });
    assert.equal(res.ok, true, `trial ${i} (${tpl}): ${res.issues.map((x) => x.message).join('; ')}`);
    assert.equal(res.value.verification.wrongSideVertices, 0, `trial ${i} wrong-side`);
    assert.equal(res.value.verification.limbSwaps, 0, `trial ${i} limb swap`);
  }
});

test('G5.03: rejects malformed inputs cleanly', () => {
  assert.equal(autoRigCreature(null).ok, false);
  assert.equal(autoRigCreature({ positions: new Float32Array([0, 0]) }).ok, false);
  assert.equal(autoRigCreature({ positions: new Float32Array([0, 0, 0, NaN, 1, 0, 1, 0, 0]) }).ok, false);
  assert.equal(autoRigCreature(getGap5Fixtures().spider.mesh, { template: 'dragon_unknown' }).ok, false);
});
