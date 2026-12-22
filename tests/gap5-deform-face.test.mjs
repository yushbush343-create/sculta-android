import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFaceRigConfig,
  resolveFaceControls,
  evaluateFaceRigPose,
  bakeFaceRigClip,
  compareFaceLiveVsBaked,
  retargetFaceRigPose
} from '../app/src/main/assets/js/face-rig.mjs';
import { createRigExtension, validateRigExtension } from '../app/src/main/assets/js/rig-contract.mjs';
import { validateRigAnimationTracks } from '../app/src/main/assets/js/rigging-core.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

test('G5.11: creates valid faceRig config from fixture and persists in rig extension', () => {
  const fx = getGap5Fixtures().faceRig;
  const cfg = createFaceRigConfig(fx.rig, fx.extension.faceRig);
  assert.equal(cfg.ok, true);
  assert.equal(cfg.value.jawBone, 'jaw');
  assert.deepEqual(cfg.value.eyeBones, ['eye.L', 'eye.R']);
  const ext = createRigExtension({ faceRig: cfg.value });
  assert.equal(validateRigExtension(fx.rig, ext).ok, true);
});

test('G5.11: enforces control limits, blends multiple expressions, and supports FACS aliases', () => {
  const fx = getGap5Fixtures().faceRig;
  const cfg = createFaceRigConfig(fx.rig, fx.extension.faceRig).value;

  const ctrl = resolveFaceControls(cfg, {
    expressions: { smile: 0.8, surprise: 0.7 },
    controls: { JawDrop: 0.9, blinkL: 5.0 } // exceeds limit -> clamped to 1
  });
  assert.equal(ctrl.blinkL, 1);
  assert.equal(ctrl.jawOpen, 1); // 0.7*0.65 + 0.9 clamped to 1
  assert.equal(ctrl.smile, 0.8);
  assert.ok(ctrl.browRaiseL <= 1);

  const poseRes = evaluateFaceRigPose(fx.rig, cfg, { expressions: { blink: 1, smile: 0.6 }, controls: { gazeYaw: 0.5 } });
  assert.equal(poseRes.ok, true);
  assert.ok(poseRes.value.pose['lid_upper.L']);
  assert.ok(poseRes.value.pose['eye.L']);
  assert.ok(poseRes.value.pose['lip_corner.L']);
});

test('G5.11: baked facial tracks match live combined expressions within strict tolerances', () => {
  const fx = getGap5Fixtures().faceRig;
  const cfg = createFaceRigConfig(fx.rig, fx.extension.faceRig).value;
  const keyframes = [
    { time: 0, values: {} }, // Neutral at frame 0 (Roblox Dynamic Heads convention)
    { time: 0.5, values: { expressions: { blink: 1, smile: 0.5 }, controls: { gazeYaw: -0.4 } } },
    { time: 1.0, values: { expressions: { jawOpen: 0.8, frown: 0.6 }, controls: { gazePitch: 0.3 } } }
  ];
  const baked = bakeFaceRigClip(fx.rig, cfg, keyframes);
  assert.equal(baked.ok, true);
  assert.ok(validateRigAnimationTracks(fx.rig, baked.value.tracks).length >= 8);

  const cmp = compareFaceLiveVsBaked(fx.rig, cfg, keyframes, baked.value.tracks);
  assert.equal(cmp.ok, true);
  assert.ok(cmp.value.maxPosError < 1e-5, `maxPosError=${cmp.value.maxPosError}`);
  assert.ok(cmp.value.maxAngleDeg < 0.01, `maxAngleDeg=${cmp.value.maxAngleDeg}`);
});

test('G5.11: retargets abstract facial controls across configs and guards malformed input', () => {
  const fx = getGap5Fixtures().faceRig;
  const srcCfg = createFaceRigConfig(fx.rig, fx.extension.faceRig).value;
  const dstCfg = createFaceRigConfig(fx.rig, fx.extension.faceRig, { jawMaxRad: 0.4 }).value;
  const ret = retargetFaceRigPose(srcCfg, fx.rig, dstCfg, { expressions: { jawOpen: 1, blink: 1 } });
  assert.equal(ret.ok, true);
  assert.ok(ret.value.pose.jaw);

  assert.equal(createFaceRigConfig(null).ok, false);
  assert.equal(evaluateFaceRigPose(fx.rig, null, {}).ok, false);
  assert.equal(bakeFaceRigClip(fx.rig, srcCfg, []).ok, false);
});
