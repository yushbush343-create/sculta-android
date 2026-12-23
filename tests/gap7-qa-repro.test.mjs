// Gap 7 QA Repro & Verification Suite.
// Covers all 4 major QA bugs against cecd271 and validates the fixed contracts once merged:
//   Bug 1: Live play/step physics movement (120 steps moves crate_1 from 1.5 m -> ~0.25 m; reset restores 1.5 m)
//   Bug 2: Project save/open wiring for physicsScene in app.mjs + project-core v5 JSON/packed round-trip
//   Bug 3: sculta_phys_bake returning real non-empty animation tracks with >= 2 keyframes and displacement
//   Bug 4a: Volumetric smoke/fire visual quality (high peakLuminance, contrastRatio, fire/smoke visibility, zero leakage)
//   Bug 4b: Articulated ragdoll collapse, bone-length preservation, floor contact, joint folding, and lateral impulse

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createPhysicsScene,
  validateBakeContract
} from '../app/src/main/assets/js/physics-contract.mjs';
import {
  createProject,
  serializeProject,
  parseProject,
  packProject,
  unpackProject
} from '../app/src/main/assets/js/project-core.mjs';
import { runGap7McpTool } from '../app/src/main/assets/js/gap7-physics-host.mjs';
import { PHYSICS_MCP_TOOLS } from '../app/src/main/assets/js/physics-panel.mjs';
import { createVolumeSolver } from '../app/src/main/assets/js/volume-solver.mjs';
import { renderVolumePreview } from '../app/src/main/assets/js/volume-render.mjs';
import {
  generateRagdollFromRig,
  createRagdollController
} from '../app/src/main/assets/js/ragdoll-core.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TOOL_MAP = new Map(PHYSICS_MCP_TOOLS.map((t) => [t.name, t]));

function findBody(list, id) {
  return Array.isArray(list) ? list.find((b) => b && b.id === id) : null;
}

function extractBodiesFromStepResult(stepRes) {
  const v = stepRes?.value;
  return (
    v?.result?.bodies ??
    v?.result?.scene?.bodies ??
    v?.bodies ??
    v?.scene?.bodies ??
    null
  );
}

function quatAngleRad(a, b) {
  const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(dot);
}

// ---------- Bug 1: Live simulation play/step movement ----------

test('QA Bug 1: sculta_phys_step (120 steps) moves crate_1 from 1.5 m to ~0.25 m and reset restores 1.5 m', () => {
  // Ensure clean starter state before stepping
  const initReset = runGap7McpTool('sculta_phys_reset', {});
  assert.equal(initReset.ok, true);

  const beforeExport = runGap7McpTool('sculta_phys_export', { target: 'sculta' });
  assert.equal(beforeExport.ok, true);
  const crateBefore = findBody(beforeExport.value?.scene?.bodies, 'crate_1');
  assert.ok(crateBefore, 'Starter scene must contain crate_1');
  assert.ok(Math.abs(crateBefore.position[1] - 1.5) < 1e-4, `Expected crate_1 initial y=1.5, got ${crateBefore.position[1]}`);

  const stepRes = runGap7McpTool('sculta_phys_step', { steps: 120 });
  assert.equal(stepRes.ok, true, `sculta_phys_step failed: ${JSON.stringify(stepRes.issues)}`);

  const bodiesAfter =
    extractBodiesFromStepResult(stepRes) ??
    runGap7McpTool('sculta_phys_export', { target: 'sculta' }).value?.scene?.bodies;
  const crateAfter = findBody(bodiesAfter, 'crate_1');
  assert.ok(crateAfter, 'Expected crate_1 in post-step bodies');
  const yAfter = crateAfter.position[1];
  const dy = yAfter - crateBefore.position[1];

  assert.ok(Number.isFinite(yAfter), `crate_1 y must be finite, got ${yAfter}`);
  assert.ok(Math.abs(dy) > 1.0, `120 steps must move crate_1 by > 1.0 m (yBefore=${crateBefore.position[1]}, yAfter=${yAfter}, dy=${dy})`);
  assert.ok(yAfter >= 0.10 && yAfter <= 0.45, `crate_1 should rest near ground (y ~ 0.25 m), got y=${yAfter}`);

  // Reset must restore crate_1 back to 1.5 m
  const resetRes = runGap7McpTool('sculta_phys_reset', {});
  assert.equal(resetRes.ok, true);
  const resetBodies =
    resetRes.value?.scene?.bodies ??
    runGap7McpTool('sculta_phys_export', { target: 'sculta' }).value?.scene?.bodies;
  const crateReset = findBody(resetBodies, 'crate_1');
  assert.ok(crateReset, 'Expected crate_1 after reset');
  assert.ok(Math.abs(crateReset.position[1] - 1.5) < 1e-4, `Reset must restore crate_1 to y=1.5 m, got ${crateReset.position[1]}`);
});

test('QA Bug 1 (headless panel MCP): sculta_phys_step advances bodies even without ctx.step', () => {
  let scene = createPhysicsScene({
    seed: 1337,
    qualityProfile: 'balanced',
    bodies: [
      { id: 'ground', mode: 'static', shape: 'box', size: [10, 0.5, 10], position: [0, -0.25, 0], mass: 1 },
      { id: 'crate_1', mode: 'dynamic', shape: 'box', size: [0.5, 0.5, 0.5], position: [0, 1.5, 0], mass: 2 }
    ]
  });
  let setCalls = 0;
  const ctx = {
    getScene: () => scene,
    setScene: (next) => { scene = next; setCalls += 1; }
  };

  const stepTool = TOOL_MAP.get('sculta_phys_step');
  const res = stepTool.handler(ctx, { steps: 120 });
  assert.equal(res.ok, true);
  assert.ok(setCalls >= 1, 'Headless sculta_phys_step must commit updated bodies via ctx.setScene');
  const crate = findBody(scene.bodies, 'crate_1');
  assert.ok(crate, 'crate_1 missing after headless step');
  assert.ok(Math.abs(crate.position[1] - 1.5) > 1.0, `Expected |dy| > 1.0 m in headless step, got y=${crate.position[1]}`);
  assert.ok(crate.position[1] >= 0.10 && crate.position[1] <= 0.45, `Expected y near 0.25 m, got ${crate.position[1]}`);
});

// ---------- Bug 2: Project save/open physicsScene wiring ----------

test('QA Bug 2: app.mjs wires physicsScene save/open and project-core v5 JSON + packed round-trips', () => {
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'app/src/main/assets/js/app.mjs'), 'utf8');

  assert.ok(
    /(?:const|let|var)\s+\w+\s*=\s*bindGap7PhysicsPanel\s*\(/.test(appSrc),
    'app.mjs must capture the return value of bindGap7PhysicsPanel(...)'
  );
  assert.ok(
    /physicsScene\s*:/.test(appSrc),
    'app.mjs must write physicsScene into createProject(...) during save/checkpoint'
  );
  assert.ok(
    /project\.physicsScene/.test(appSrc),
    'app.mjs must read project.physicsScene during openProject / recovery'
  );

  // Full v5 JSON and packed .scultaproject round-trip with rich physicsScene
  const physicsScene = createPhysicsScene({
    seed: 7777,
    fixedDt: 1 / 60,
    maxSubsteps: 4,
    gravity: [0, -4.9, 0],
    qualityProfile: 'low',
    bodies: [
      { id: 'ground', mode: 'static', shape: 'box', size: [10, 0.5, 10], position: [0, -0.25, 0], mass: 1 },
      { id: 'crate_1', mode: 'dynamic', shape: 'box', size: [0.5, 0.5, 0.5], position: [0.12, 0.25, -0.05], mass: 2.5 }
    ],
    colliders: [
      { id: 'col_crate', bodyId: 'crate_1', shape: 'box', size: [0.5, 0.5, 0.5], isSensor: false, ccd: true }
    ],
    constraints: [
      { id: 'cst_1', kind: 'distance', bodyA: 'ground', bodyB: 'crate_1' }
    ]
  });

  const project = createProject(
    { name: 'QA Physics Roundtrip', script: 'box(1, 1, 1)', physicsScene },
    { id: 'qa-proj-v5', now: '2026-12-23T00:00:00.000Z' }
  );
  assert.equal(project.version, 5);
  assert.deepEqual(project.physicsScene, physicsScene);

  // JSON round-trip
  const parsed = parseProject(serializeProject(project));
  assert.deepEqual(parsed.physicsScene, physicsScene);

  // Packed .scultaproject round-trip
  const dummyGlb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
  const packed = packProject(project, dummyGlb);
  const unpacked = unpackProject(packed);
  assert.deepEqual(unpacked.project.physicsScene, physicsScene);
  assert.deepEqual(Array.from(unpacked.bytes), Array.from(dummyGlb));

  // Legacy v4 project loads cleanly without physicsScene
  const legacyV4 = JSON.stringify({
    format: 'sculta-project',
    version: 4,
    id: 'legacy-v4-qa',
    name: 'Legacy V4',
    script: 'sphere(1)',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    sceneSnapshot: null,
    animationTracks: [],
    animationTime: 0
  });
  const migrated = parseProject(legacyV4);
  assert.equal(migrated.version, 5);
  assert.equal(migrated.physicsScene, undefined);
});

// ---------- Bug 3: sculta_phys_bake produces real animation tracks ----------

test('QA Bug 3: sculta_phys_bake returns real non-empty animation tracks with keyframes >= 2 and displacement', () => {
  runGap7McpTool('sculta_phys_reset', {});
  const res = runGap7McpTool('sculta_phys_bake', {
    targetId: 'crate_1',
    targetKind: 'object',
    fps: 30,
    durationSec: 2
  });
  assert.equal(res.ok, true, `sculta_phys_bake failed: ${JSON.stringify(res.issues)}`);

  const tracks = res.value?.tracks;
  assert.ok(Array.isArray(tracks) && tracks.length >= 1, `Expected non-empty value.tracks array, got keys=${JSON.stringify(Object.keys(res.value ?? {}))}`);

  const contract = res.value?.contract ?? res.value?.bake;
  assert.ok(contract, 'Expected bake contract in sculta_phys_bake result');
  const contractCheck = validateBakeContract(contract);
  assert.equal(contractCheck.ok, true, `Bake contract invalid: ${JSON.stringify(contractCheck.issues)}`);

  const track = tracks.find((t) => t?.objectId === 'crate_1') ?? tracks[0];
  assert.ok(track && Array.isArray(track.keyframes), 'Baked track must contain keyframes array');
  assert.ok(track.keyframes.length >= 2, `Expected >= 2 keyframes, got ${track.keyframes.length}`);

  // Verify strictly increasing timestamps, finite TRS, and quaternion hemisphere continuity
  for (let i = 0; i < track.keyframes.length; i++) {
    const kf = track.keyframes[i];
    assert.ok(Number.isFinite(kf.time), `Keyframe ${i} time must be finite`);
    if (i > 0) {
      assert.ok(kf.time > track.keyframes[i - 1].time, `Keyframe timestamps must strictly increase at index ${i}`);
      const qPrev = track.keyframes[i - 1].transform.quaternion;
      const qCurr = kf.transform.quaternion;
      const dot = qPrev[0] * qCurr[0] + qPrev[1] * qCurr[1] + qPrev[2] * qCurr[2] + qPrev[3] * qCurr[3];
      assert.ok(dot >= -1e-5, `Quaternion discontinuity detected at keyframe ${i} (dot=${dot})`);
    }
    assert.ok(kf.transform.position.every(Number.isFinite), `Keyframe ${i} position must be finite`);
  }

  // Verify real downward displacement matching simulation rollout
  const ys = track.keyframes.map((kf) => kf.transform.position[1]);
  const yStart = ys[0];
  const yEnd = ys[ys.length - 1];
  const ySpan = Math.max(...ys) - Math.min(...ys);
  assert.ok(ySpan > 0.5, `Baked track must show non-zero gravity displacement (> 0.5 m), got span=${ySpan} (start=${yStart}, end=${yEnd})`);
  assert.ok(yEnd < yStart - 0.5, `Baked crate_1 should fall downward (start=${yStart}, end=${yEnd})`);
});

// ---------- Bug 4a: Volumetric smoke & fire visual strength ----------

test('QA Bug 4a: smoke and fire plumes render with high peakLuminance, strong contrastRatio, and zero boundary leakage', () => {
  // Fire + smoke plume
  const fire = createVolumeSolver({ dims: [16, 20, 16] });
  fire.addFireEmitter({ position: [0.5, 0.2, 0.5], radius: 0.14 });
  for (let i = 0; i < 18; i++) fire.step(1 / 30);

  assert.equal(fire.boundaryLeakage(), 0, 'Fire solver must have zero boundary leakage');
  assert.equal(fire.hasNonFinite(), false, 'Fire solver must have zero NaN/Infinity values');

  const firePrev = renderVolumePreview(fire, { profile: 'balanced', width: 64, height: 64 });
  assert.ok(firePrev.qualityMetrics, 'renderVolumePreview must return qualityMetrics');
  const fq = firePrev.qualityMetrics;
  assert.ok(Number.isFinite(fq.peakLuminance) && fq.peakLuminance >= 0.45, `Fire peakLuminance too weak: ${fq.peakLuminance}`);
  assert.ok(Number.isFinite(fq.contrastRatio) && fq.contrastRatio >= 3.0, `Fire contrastRatio too weak: ${fq.contrastRatio}`);
  assert.ok(Number.isFinite(fq.firePixelCount) && fq.firePixelCount >= 8, `Fire firePixelCount too low: ${fq.firePixelCount}`);
  assert.ok(Number.isFinite(fq.smokeCoverage) && fq.smokeCoverage >= 0.02, `Fire smokeCoverage too low: ${fq.smokeCoverage}`);

  // Smoke-only plume
  const smoke = createVolumeSolver({ dims: [16, 20, 16] });
  smoke.addSmokeEmitter({ position: [0.5, 0.2, 0.5], radius: 0.14 });
  for (let i = 0; i < 18; i++) smoke.step(1 / 30);

  assert.equal(smoke.boundaryLeakage(), 0, 'Smoke solver must have zero boundary leakage');
  assert.equal(smoke.hasNonFinite(), false, 'Smoke solver must have zero NaN/Infinity values');

  const smokePrev = renderVolumePreview(smoke, { profile: 'balanced', width: 64, height: 64 });
  assert.ok(smokePrev.qualityMetrics, 'renderVolumePreview must return qualityMetrics for smoke');
  const sq = smokePrev.qualityMetrics;
  assert.ok(Number.isFinite(sq.peakLuminance) && sq.peakLuminance >= 0.20, `Smoke peakLuminance too weak: ${sq.peakLuminance}`);
  assert.ok(Number.isFinite(sq.contrastRatio) && sq.contrastRatio >= 2.0, `Smoke contrastRatio too weak: ${sq.contrastRatio}`);
  assert.ok(Number.isFinite(sq.smokeCoverage) && sq.smokeCoverage >= 0.02, `Smoke coverage too sparse: ${sq.smokeCoverage}`);
});

// ---------- Bug 4b: Articulated ragdoll realism ----------

test('QA Bug 4b (collapse): ragdoll drops onto floorY=0 with bone lengths preserved, joint folding, and settling', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { seed: 4242, totalMass: 70 });
  const ctrl = createRagdollController(ragdoll, { floorY: 0 });
  ctrl.triggerRagdoll(null, { blend: false });

  const initialPose = ctrl.getCurrentWorldPose();
  let maxLengthError = 0;
  let minSurfaceY = Infinity;

  for (let i = 0; i < 180; i++) {
    ctrl.step(1 / 60);
    const wp = ctrl.getCurrentWorldPose();
    for (const j of ragdoll.joints) {
      const p = wp[j.parentBoneId].position;
      const c = wp[j.childBoneId].position;
      const dist = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
      const err = Math.abs(dist - j.restLength);
      if (err > maxLengthError) maxLengthError = err;
    }
    for (const b of ragdoll.bodies) {
      const pos = wp[b.boneId].position;
      assert.ok(pos.every(Number.isFinite), `Non-finite position on bone ${b.boneId} at step ${i}`);
      const offset = b.collider.shape === 'box'
        ? Math.min(...b.collider.size) * 0.5
        : b.collider.radius;
      const surfY = pos[1] - offset;
      if (surfY < minSurfaceY) minSurfaceY = surfY;
    }
  }

  const finalPose = ctrl.getCurrentWorldPose();
  let maxJointRotationRad = 0;
  for (const id of ragdoll.boneIds) {
    const ang = quatAngleRad(initialPose[id].quaternion, finalPose[id].quaternion);
    if (ang > maxJointRotationRad) maxJointRotationRad = ang;
  }

  const finalVels = ctrl.getVelocities();
  let maxSpeed = 0;
  for (const id of ragdoll.boneIds) {
    const lv = finalVels[id]?.linear ?? [0, 0, 0];
    const sp = Math.hypot(lv[0], lv[1], lv[2]);
    if (sp > maxSpeed) maxSpeed = sp;
  }

  assert.ok(
    finalPose.hips.position[1] < initialPose.hips.position[1] - 0.35,
    `Hips should collapse downward (before=${initialPose.hips.position[1]}, after=${finalPose.hips.position[1]})`
  );
  assert.ok(
    finalPose.head.position[1] < initialPose.head.position[1] - 0.5,
    `Head should collapse downward (before=${initialPose.head.position[1]}, after=${finalPose.head.position[1]})`
  );
  assert.ok(
    minSurfaceY >= -0.02,
    `Zero floor tunneling violated: minSurfaceY=${minSurfaceY.toFixed(4)} m < -0.02 m`
  );
  assert.ok(
    maxLengthError < 1e-3,
    `Bone segment length violated: maxLengthError=${maxLengthError.toFixed(6)} m >= 1e-3 m`
  );
  assert.ok(
    maxJointRotationRad > 0.25,
    `Ragdoll should fold/rotate naturally under gravity collapse, got maxJointRotationRad=${maxJointRotationRad.toFixed(4)}`
  );
  assert.ok(
    maxSpeed < 1.0,
    `Ragdoll should settle cleanly after 3 s, got maxSpeed=${maxSpeed.toFixed(4)} m/s`
  );
});

test('QA Bug 4b (impulse): lateral applyImpulse produces asymmetric stagger propagating to connected bones', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  const ragdoll = generateRagdollFromRig(organicHumanoidA.rig, { seed: 4242, totalMass: 70 });

  const baseCtrl = createRagdollController(ragdoll, { floorY: 0 });
  const hitCtrl = createRagdollController(ragdoll, { floorY: 0 });
  assert.equal(typeof hitCtrl.applyImpulse, 'function', 'createRagdollController must expose applyImpulse(boneId, impulse, worldPoint?)');

  baseCtrl.triggerRagdoll(null, { blend: false });
  hitCtrl.triggerRagdoll(null, { blend: false });

  // Apply strong asymmetric lateral hit to chest (offset slightly to induce torso twist/stagger)
  const chestPos = hitCtrl.getCurrentWorldPose().chest.position;
  hitCtrl.applyImpulse('chest', [80, 0, 15], [chestPos[0], chestPos[1] + 0.08, chestPos[2] + 0.05]);

  for (let i = 0; i < 30; i++) {
    baseCtrl.step(1 / 60);
    hitCtrl.step(1 / 60);
  }

  const basePose = baseCtrl.getCurrentWorldPose();
  const hitPose = hitCtrl.getCurrentWorldPose();

  const chestDx = Math.abs(hitPose.chest.position[0] - basePose.chest.position[0]);
  const headDx = Math.abs(hitPose.head.position[0] - basePose.head.position[0]);
  const armDx = Math.abs(hitPose['shoulder.L'].position[0] - basePose['shoulder.L'].position[0]);
  const chestRotDiff = quatAngleRad(basePose.chest.quaternion, hitPose.chest.quaternion);

  assert.ok(chestDx > 0.10, `Expected lateral chest stagger > 0.10 m, got ${chestDx.toFixed(4)} m`);
  assert.ok(headDx > 0.05 || armDx > 0.05, `Impulse must propagate to connected bones (headDx=${headDx.toFixed(4)}, armDx=${armDx.toFixed(4)})`);
  assert.ok(chestRotDiff > 0.05, `Asymmetric hit should induce angular stagger on chest (rotDiff=${chestRotDiff.toFixed(4)} rad)`);
});
