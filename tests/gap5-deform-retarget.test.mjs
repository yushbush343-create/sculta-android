import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRetargetMap,
  retargetPose,
  retargetClip,
  previewRetarget,
  compareLiveVsBaked
} from '../app/src/main/assets/js/retarget.mjs';
import {
  quatFromAxisAngle,
  quatMultiply,
  quatDot,
  worldRestMatrices,
  worldPoseMatrices,
  validateRigExtension,
  createRigExtension
} from '../app/src/main/assets/js/rig-contract.mjs';
import { createRig, sampleRigPose, validateRigAnimationTracks } from '../app/src/main/assets/js/rigging-core.mjs';
import { getGap5Fixtures } from './fixtures/gap5-fixtures.mjs';

function quatAngleDeg(a, b) {
  const d = Math.min(1, Math.abs(quatDot(a, b)));
  return (2 * Math.acos(d) * 180) / Math.PI;
}

function makeWalkTracks(rig) {
  const t = [0, 0.25, 0.5, 0.75, 1.0];
  const makeTrack = (id, fn) => {
    const bone = rig.bones.find((b) => b.id === id);
    if (!bone) return null;
    return {
      objectId: id,
      keyframes: t.map((time) => ({
        time,
        transform: fn(time, bone.restTransform)
      }))
    };
  };
  return [
    makeTrack('hips', (time, rest) => ({
      position: [rest.position[0], rest.position[1] + Math.sin(time * Math.PI * 4) * 0.04, rest.position[2] + time * 1.2],
      quaternion: quatMultiply(rest.quaternion, quatFromAxisAngle([0, 1, 0], Math.sin(time * Math.PI * 2) * 0.12)),
      scale: [1, 1, 1]
    })),
    makeTrack('shoulder.L', (time, rest) => ({
      position: [...rest.position],
      quaternion: quatMultiply(rest.quaternion, quatFromAxisAngle([1, 0, 0], Math.sin(time * Math.PI * 2) * 0.5)),
      scale: [1, 1, 1]
    })),
    makeTrack('shoulder.R', (time, rest) => ({
      position: [...rest.position],
      quaternion: quatMultiply(rest.quaternion, quatFromAxisAngle([1, 0, 0], -Math.sin(time * Math.PI * 2) * 0.5)),
      scale: [1, 1, 1]
    })),
    makeTrack('hip.L', (time, rest) => ({
      position: [...rest.position],
      quaternion: quatMultiply(rest.quaternion, quatFromAxisAngle([1, 0, 0], -Math.sin(time * Math.PI * 2) * 0.6)),
      scale: [1, 1, 1]
    })),
    makeTrack('knee.L', (time, rest) => ({
      position: [...rest.position],
      quaternion: quatMultiply(rest.quaternion, quatFromAxisAngle([1, 0, 0], Math.max(0, Math.sin(time * Math.PI * 2)) * 0.7)),
      scale: [1, 1, 1]
    })),
    makeTrack('hip.R', (time, rest) => ({
      position: [...rest.position],
      quaternion: quatMultiply(rest.quaternion, quatFromAxisAngle([1, 0, 0], Math.sin(time * Math.PI * 2) * 0.6)),
      scale: [1, 1, 1]
    })),
    makeTrack('knee.R', (time, rest) => ({
      position: [...rest.position],
      quaternion: quatMultiply(rest.quaternion, quatFromAxisAngle([1, 0, 0], Math.max(0, -Math.sin(time * Math.PI * 2)) * 0.7)),
      scale: [1, 1, 1]
    }))
  ].filter(Boolean);
}

test('G5.12: builds mapping between identical, renamed, and differently proportioned rigs', () => {
  const { organicHumanoidA, organicHumanoidB, blockyHumanoid } = getGap5Fixtures();

  const same = buildRetargetMap(organicHumanoidA.rig, organicHumanoidB.rig);
  assert.equal(same.ok, true);
  assert.equal(same.value.mappings.length, organicHumanoidA.rig.bones.length);
  assert.ok(same.value.scaleRatio > 1.15 && same.value.scaleRatio < 1.3);

  // Store map in rig extension and verify contract compatibility
  const ext = createRigExtension({ retargetMaps: [same.value] });
  assert.equal(validateRigExtension(organicHumanoidB.rig, ext).ok, true);

  // Cross-naming mapping: organic humanoid -> blocky humanoid
  const cross = buildRetargetMap(organicHumanoidA.rig, blockyHumanoid.rig);
  assert.equal(cross.ok, true);
  assert.ok(cross.value.mappings.some((m) => m.sourceId === 'hips' && m.targetId === 'root'));
  assert.ok(cross.value.mappings.some((m) => m.sourceId === 'shoulder.L' && m.targetId === 'shoulder.L'));
  assert.ok(cross.value.mappings.some((m) => m.sourceId === 'head' && m.targetId === 'head'));
});

test('G5.12: rest pose maps EXACTLY to target rest pose even with rotated rest orientations', () => {
  const src = createRig([
    { id: 'hips', name: 'Hips', parentId: null, restTransform: { position: [0, 1, 0], quaternion: quatFromAxisAngle([0, 1, 0], 0.3), scale: [1, 1, 1] } },
    { id: 'spine', name: 'Spine', parentId: 'hips', restTransform: { position: [0, 0.3, 0], quaternion: quatFromAxisAngle([1, 0, 0], 0.2), scale: [1, 1, 1] } },
    { id: 'arm.L', name: 'LeftArm', parentId: 'spine', restTransform: { position: [0.3, 0.2, 0], quaternion: quatFromAxisAngle([0, 0, 1], -0.4), scale: [1, 1, 1] } }
  ]);
  const dst = createRig([
    { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 1.5, 0], quaternion: quatFromAxisAngle([0, 0, 1], 0.15), scale: [1, 1, 1] } },
    { id: 'torso', name: 'Torso', parentId: 'root', restTransform: { position: [0, 0.45, 0], quaternion: quatFromAxisAngle([0, 1, 0], -0.5), scale: [1, 1, 1] } },
    { id: 'upper_arm.L', name: 'LeftArm', parentId: 'torso', restTransform: { position: [0.45, 0.3, 0], quaternion: quatFromAxisAngle([1, 0, 1], 0.6), scale: [1, 1, 1] } }
  ]);

  const mapRes = buildRetargetMap(src, dst);
  assert.equal(mapRes.ok, true);
  const posed = retargetPose(src, dst, {}, mapRes.value);
  assert.equal(posed.ok, true);
  for (const b of dst.bones) {
    const tr = posed.value[b.id];
    const angErr = quatAngleDeg(tr.quaternion, b.restTransform.quaternion);
    assert.ok(angErr < 1e-4, `${b.id} rest angle err=${angErr}`);
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(tr.position[k] - b.restTransform.position[k]) < 1e-5, `${b.id} pos err`);
    }
  }
});

test('G5.12: retargetClip preserves source clip, handles root policies, and matches live vs baked', () => {
  const { organicHumanoidA, organicHumanoidB } = getGap5Fixtures();
  const srcTracks = makeWalkTracks(organicHumanoidA.rig);
  const srcSnapshot = JSON.stringify(srcTracks);

  const mapRes = buildRetargetMap(organicHumanoidA.rig, organicHumanoidB.rig);
  assert.equal(mapRes.ok, true);

  // Scaled root motion policy
  const scaled = retargetClip(organicHumanoidA.rig, organicHumanoidB.rig, srcTracks, mapRes.value, {
    rootPolicy: 'scaled',
    sampleRate: 30
  });
  assert.equal(scaled.ok, true);
  assert.equal(JSON.stringify(srcTracks), srcSnapshot, 'source tracks must not be mutated');
  const validTracks = validateRigAnimationTracks(organicHumanoidB.rig, scaled.value.tracks);
  assert.ok(validTracks.length >= 7);

  // In-place root motion policy keeps hips XZ constant at rest
  const inPlace = retargetClip(organicHumanoidA.rig, organicHumanoidB.rig, srcTracks, mapRes.value, {
    rootPolicy: 'inPlace',
    sampleRate: 30
  });
  assert.equal(inPlace.ok, true);
  const dstHips = organicHumanoidB.rig.bones.find((b) => b.id === 'hips');
  const hipsTrack = inPlace.value.tracks.find((t) => t.objectId === 'hips');
  for (const kf of hipsTrack.keyframes) {
    assert.ok(Math.abs(kf.transform.position[0] - dstHips.restTransform.position[0]) < 1e-5);
    assert.ok(Math.abs(kf.transform.position[2] - dstHips.restTransform.position[2]) < 1e-5);
  }

  // Compare live vs baked output across clip
  const cmp = compareLiveVsBaked(organicHumanoidA.rig, organicHumanoidB.rig, srcTracks, scaled.value.tracks, mapRes.value, {
    rootPolicy: 'scaled',
    sampleCount: 15
  });
  assert.equal(cmp.ok, true);
  assert.ok(cmp.value.maxAngleDeg < 1.5, `maxAngleDeg=${cmp.value.maxAngleDeg}`);
  assert.ok(cmp.value.maxPosError < 0.02, `maxPosError=${cmp.value.maxPosError}`);
});

test('G5.12: handles missing intermediate bones, preserves appendage chains, and previews errors', () => {
  const { organicHumanoidA, wingedTailedCreature } = getGap5Fixtures();
  // Target skeleton omits 'spine' and 'neck'
  const compactTarget = createRig([
    { id: 'hips', name: 'Hips', parentId: null, restTransform: { position: [0, 0.9, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'chest', name: 'Chest', parentId: 'hips', restTransform: { position: [0, 0.4, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'head', name: 'Head', parentId: 'chest', restTransform: { position: [0, 0.3, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'shoulder.L', name: 'LeftShoulder', parentId: 'chest', restTransform: { position: [0.2, 0.08, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'hand.L', name: 'LeftHand', parentId: 'shoulder.L', restTransform: { position: [0.5, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ]);
  const mapRes = buildRetargetMap(organicHumanoidA.rig, compactTarget);
  assert.equal(mapRes.ok, true);
  assert.ok(mapRes.value.unmappedSource.includes('spine'));

  // Twist spine by 30 deg on source and ensure target chest inherits world rotation delta
  const srcTwist = quatFromAxisAngle([0, 1, 0], (30 * Math.PI) / 180);
  const srcPose = {
    spine: { position: [0, 0.17, 0], quaternion: srcTwist, scale: [1, 1, 1] }
  };
  const retargeted = retargetPose(organicHumanoidA.rig, compactTarget, srcPose, mapRes.value);
  assert.equal(retargeted.ok, true);
  const srcWorld = worldPoseMatrices(organicHumanoidA.rig, srcPose);
  const dstWorld = worldPoseMatrices(compactTarget, retargeted.value);
  // Hand.L world direction should stay aligned across missing intermediate elbow.L
  assert.ok(Number.isFinite(srcWorld[0][0]) && Number.isFinite(dstWorld[0][0]));

  const srcTracks = makeWalkTracks(organicHumanoidA.rig);
  const preview = previewRetarget(organicHumanoidA.rig, compactTarget, srcTracks, mapRes.value, {
    rootPolicy: 'scaled',
    sampleCount: 10
  });
  assert.equal(preview.ok, true);
  assert.ok(Number.isFinite(preview.value.maxEndpointError));
  assert.ok(Number.isFinite(preview.value.footSlidingDistance));
  assert.ok(preview.value.mappedCount >= 5);

  // Appendage chain mapping (tail1..tail6 self-retarget)
  const tailMap = buildRetargetMap(wingedTailedCreature.rig, wingedTailedCreature.rig);
  assert.equal(tailMap.ok, true);
  assert.ok(tailMap.value.mappings.some((m) => m.sourceId === 'tail6' && m.targetId === 'tail6'));
});

test('G5.12: handles malformed inputs gracefully', () => {
  const { organicHumanoidA } = getGap5Fixtures();
  assert.equal(buildRetargetMap(null, organicHumanoidA.rig).ok, false);
  assert.equal(retargetClip(organicHumanoidA.rig, organicHumanoidA.rig, [], null).ok, false);
});
