import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bakeRigidBodyTrack, bakeRagdollClip, enforceQuaternionContinuity, resampleUniform, reduceKeyframes,
  computeTopologyHash, createVertexCacheBake, createMorphTargetBake, createMeshSequenceBake,
  createFlipbookBake, checkTopologyLabel, verifyBakeCache, quatAngle
} from '../app/src/main/assets/js/physics-bake.mjs';
import { createBakeSampleContract } from '../app/src/main/assets/js/physics-contract.mjs';
import { sampleAnimationTrack } from '../app/src/main/assets/js/animation-core.mjs';
import {
  buildRobloxExportBundle, buildFlipbookMetadata, createCollisionProxy, buildFragmentPack, chooseFlipbookLayout
} from '../app/src/main/assets/js/physics-roblox.mjs';

function spin(n = 121, fps = 60) {
  // Spinning, falling body; rotation about Y passes through q sign flips when naively negated.
  const s = [];
  for (let i = 0; i < n; i++) {
    const t = i / fps, a = t * 6;
    s.push({ time: t, position: [t, 5 - 4.9 * t * t, 0], quaternion: [0, Math.sin(a / 2), 0, Math.cos(a / 2)] });
  }
  return s;
}

test('quaternion continuity removes sign flips', () => {
  const q = [[0, 0, 0, 1], [0, 0, 0, -1], [0, 0.1, 0, -0.99]];
  const c = enforceQuaternionContinuity(q);
  for (let i = 1; i < c.length; i++) assert.ok(c[i].reduce((s, v, k) => s + v * c[i - 1][k], 0) >= 0);
});

test('rigid bake: uniform timestamps, continuity, bounded error, Gap6 track', () => {
  const samples = spin().map((s, i) => (i % 2 ? { ...s, quaternion: s.quaternion.map((v) => -v) } : s));
  const r = bakeRigidBodyTrack({ targetId: 'crate', samples, fps: 30, solver: 'xpbd', seed: 7, tolerances: { position: 2e-2, rotation: 2e-2 } });
  const keys = r.track.keyframes;
  assert.ok(keys.length < 61 && keys.length >= 2);
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1].transform.quaternion, b = keys[i].transform.quaternion;
    assert.ok(a.reduce((s, v, k) => s + v * b[k], 0) >= 0);
  }
  assert.ok(r.metrics.position <= 2e-2 + 1e-12);
  assert.ok(r.metrics.rotation <= 2e-2 + 1e-9);
  assert.equal(r.contract.targetKind, 'object');
  assert.equal(r.contract.provenance.solver, 'xpbd');
  assert.equal(r.contract.maxError, r.metrics.position);
  // reconstruct true curve from sparse track
  const mid = sampleAnimationTrack(r.track, 0.77);
  assert.ok(Math.abs(mid.position[1] - (5 - 4.9 * 0.77 ** 2)) < 3e-2);
});

test('uniform resample timestamps are computed, not accumulated', () => {
  const f = resampleUniform(spin(), 30);
  f.forEach((x, i) => assert.equal(x.time, i / 30));
});

test('key reduction collapses linear motion and keeps endpoints', () => {
  const s = []; for (let i = 0; i <= 30; i++) s.push({ time: i / 30, position: [i, 0, 0] });
  const d = resampleUniform(s, 30);
  const r = reduceKeyframes(d, { position: 1e-6 });
  assert.equal(r.keys.length, 2);
  assert.ok(r.maxError.position < 1e-9);
});

test('rejects NaN/Infinity and bad fps', () => {
  assert.throws(() => bakeRigidBodyTrack({ targetId: 'a', samples: [{ time: 0, position: [NaN, 0, 0] }], fps: 30 }), /NaN/);
  assert.throws(() => bakeRigidBodyTrack({ targetId: 'a', samples: [{ time: Infinity }], fps: 30 }));
  assert.throws(() => bakeRigidBodyTrack({ targetId: 'a', samples: spin(), fps: 0 }));
  assert.throws(() => bakeRigidBodyTrack({ targetId: 'a', samples: spin(), fps: 30, tolerances: { position: -1 } }));
});

test('ragdoll bake: new clip, non-destructive, skeleton kind', () => {
  const existing = [{ id: 'idle', tracks: [] }];
  const r = bakeRagdollClip({ skeletonId: 'rig', clipId: 'ragdoll1', fps: 30, bones: { hips: spin(), head: spin() }, existingClips: existing, solver: 'xpbd', seed: 3 });
  assert.equal(r.clips.length, 2);
  assert.equal(existing.length, 1);
  assert.equal(r.clip.tracks.length, 2);
  assert.equal(r.contract.targetKind, 'skeleton');
  assert.throws(() => bakeRagdollClip({ clipId: 'idle', fps: 30, bones: { a: spin() }, existingClips: existing }), /already exists/);
});

test('topology-changing + skeleton is rejected', () => {
  assert.throws(() => createBakeSampleContract({ targetKind: 'skeleton', topologyChanging: true }), /skeleton/i);
  assert.equal(checkTopologyLabel({ targetKind: 'skeleton', topologyChanging: true }).length, 1);
  assert.equal(checkTopologyLabel({ targetKind: 'mesh-sequence', topologyChanging: true }).length, 0);
});

const quad = { vc: 4, idx: [0, 1, 2, 0, 2, 3] };
const framesOf = (n) => Array.from({ length: n }, (_, f) => [0, 0, 0, 1, 0, 0, 1, 1 + f * 0.1, 0, 0, 1, f * 0.05]);

test('topology hash is stable and sensitive', () => {
  const h = computeTopologyHash(4, quad.idx);
  assert.equal(h, computeTopologyHash(4, quad.idx));
  assert.notEqual(h, computeTopologyHash(4, [0, 1, 2, 0, 3, 2]));
  assert.throws(() => computeTopologyHash(3, quad.idx));
});

test('vertex cache: verify, corruption detection, topology mismatch', () => {
  const b = createVertexCacheBake({ targetId: 'cloth', vertexCount: 4, indices: quad.idx, frames: framesOf(5), fps: 30, simKind: 'cloth' });
  assert.equal(b.topologyChanging, false);
  assert.deepEqual(verifyBakeCache(b, { indices: quad.idx }), []);
  const bad = structuredClone(b); bad.frames[2].positions[3] += 0.5;
  assert.equal(verifyBakeCache(bad)[0].code, 'CACHE_CHECKSUM');
  const nan = structuredClone(b); nan.frames[1].positions[0] = null;
  assert.ok(verifyBakeCache(nan).length > 0);
  assert.equal(verifyBakeCache(b, { indices: [0, 2, 1, 0, 3, 2] })[0].code, 'CACHE_TOPOLOGY_MISMATCH');
  assert.throws(() => createVertexCacheBake({ targetId: 'c', vertexCount: 4, indices: quad.idx, frames: [[...framesOf(1)[0].slice(0, 11), NaN]] }), /NaN/);
  assert.throws(() => createVertexCacheBake({ targetId: 'c', vertexCount: 4, indices: quad.idx, frames: [[0, 0, 0]] }));
});

test('morph targets: capped and accurate', () => {
  const r = createMorphTargetBake({ targetId: 'limb', vertexCount: 4, indices: quad.idx, frames: framesOf(20), fps: 30, maxTargets: 2 });
  assert.ok(r.targets.length <= 2);
  assert.ok(r.maxError < 1e-6); // motion is rank-1, 1 target reproduces it
  assert.equal(r.bake.topologyChanging, false);
  assert.deepEqual(verifyBakeCache(r.bake), []);
  const capped = createMorphTargetBake({ targetId: 'l', vertexCount: 4, indices: quad.idx, frames: framesOf(20), maxTargets: 1000, tolerance: 0 });
  assert.ok(capped.targets.length <= 128);
});

test('mesh sequence: topologyChanging, hash verification, tamper detection', () => {
  const frames = [
    { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] },
    { positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], indices: [0, 1, 2, 0, 2, 3] }
  ];
  const b = createMeshSequenceBake({ targetId: 'frac', frames, fps: 24, simKind: 'fracture' });
  assert.equal(b.topologyChanging, true);
  assert.equal(b.targetKind, 'mesh-sequence');
  assert.deepEqual(verifyBakeCache(b), []);
  const t = structuredClone(b); t.frames[1].indices[1] = 2;
  assert.ok(verifyBakeCache(t).some((i) => i.code === 'CACHE_TOPOLOGY_HASH'));
  assert.throws(() => createMeshSequenceBake({ targetId: 'x', targetKind: 'skeleton', frames }), /skeleton/i);
});

test('flipbook descriptor and UVs', () => {
  const b = createFlipbookBake({ targetId: 'smoke', columns: 4, rows: 4, frameWidth: 128, frameHeight: 128, fps: 24 });
  assert.equal(b.flipbook.atlasWidth, 512);
  assert.equal(b.frames.length, 16);
  assert.deepEqual(b.frames[0].uv, [0, 0.75, 0.25, 1]);
  assert.equal(b.provenance.notLiveVolumetric, true);
  assert.deepEqual(verifyBakeCache(b), []);
  assert.throws(() => createFlipbookBake({ targetId: 's', columns: 2, rows: 2, frameWidth: 8, frameHeight: 8, frameCount: 5 }));
  assert.throws(() => createFlipbookBake({ targetId: 's', columns: 100, rows: 100, frameWidth: 128, frameHeight: 128 }));
});

test('roblox: flipbook metadata layout, fps clamp, atlas multiple', () => {
  assert.equal(chooseFlipbookLayout(8, 8).FlipbookLayout, 'Grid8x8');
  assert.equal(chooseFlipbookLayout(3, 5).FlipbookLayout, 'Custom');
  const b = createFlipbookBake({ targetId: 'fx', columns: 4, rows: 4, frameWidth: 128, frameHeight: 128, fps: 60 });
  const m = buildFlipbookMetadata(b);
  assert.equal(m.emitter.FlipbookLayout, 'Grid4x4');
  assert.equal(m.emitter.FlipbookFramerate.max, 30);
  assert.ok(m.issues.some((i) => i.code === 'ROBLOX_FLIPBOOK_FPS_CLAMPED'));
  const big = createFlipbookBake({ targetId: 'fx', columns: 8, rows: 8, frameWidth: 512, frameHeight: 512 });
  assert.ok(buildFlipbookMetadata(big).issues.some((i) => i.code === 'ROBLOX_FLIPBOOK_ATLAS_SIZE'));
  assert.throws(() => buildFlipbookMetadata(r0()));
  function r0() { return createBakeSampleContract({ targetKind: 'object', targetId: 'o' }); }
});

test('roblox: collision proxies simplified and flagged', () => {
  assert.equal(createCollisionProxy({ id: 'a', shape: 'box', halfExtents: [1, 2, 3] }).proxy.Size[2], 6);
  const cap = createCollisionProxy({ id: 'c', shape: 'capsule', radius: 1, height: 3 });
  assert.equal(cap.issues[0].code, 'ROBLOX_COLLIDER_CAPSULE');
  const tm = createCollisionProxy({ id: 't', shape: 'triangleMesh', triangleCount: 50000, bounds: { min: [0, 0, 0], max: [1, 1, 1] } });
  assert.equal(tm.proxy.CollisionFidelity, 'Box');
  assert.ok(tm.issues.some((i) => i.code === 'ROBLOX_MESH_TRIANGLE_LIMIT'));
  const comp = createCollisionProxy({ id: 'k', shape: 'compound', children: [{ shape: 'sphere', radius: 1 }, { shape: 'box', halfExtents: [1, 1, 1] }] });
  assert.equal(comp.proxy.children.length, 2);
  assert.throws(() => createCollisionProxy({ id: 'x', shape: 'sphere', radius: NaN }));
  assert.throws(() => createCollisionProxy({ id: 'x', shape: 'wat' }));
});

test('roblox: fragment pack limits', () => {
  const ok = buildFragmentPack([{ id: 'f1', triangleCount: 100, bounds: { min: [0, 0, 0], max: [1, 1, 1] } }]);
  assert.equal(ok.parts[0].Anchored, true);
  const big = buildFragmentPack([{ id: 'f1', triangleCount: 20001, bounds: { min: [0, 0, 0], max: [1, 1, 1] } }]);
  assert.ok(big.issues.some((i) => i.severity === 'error'));
  assert.throws(() => buildFragmentPack([{ id: 'a', triangleCount: 1, bounds: { min: [0, 0, 0], max: [1, 1, 1] } }, { id: 'a', triangleCount: 1, bounds: { min: [0, 0, 0], max: [1, 1, 1] } }]));
});

test('roblox bundle: unsupported simulations are explicit; never native import', () => {
  const rag = bakeRagdollClip({ skeletonId: 'rig', clipId: 'r', fps: 30, bones: { hips: spin() } });
  const vc = createVertexCacheBake({ targetId: 'cloth', vertexCount: 4, indices: quad.idx, frames: framesOf(3) });
  const { bundle, report } = buildRobloxExportBundle({
    clips: [rag.clip], bakes: [vc],
    simulations: [{ id: 'sea', kind: 'liquid' }, { id: 'smoke', kind: 'volume' }, { id: 'flag', kind: 'cloth' }]
  });
  assert.equal(report.nativeLiveSimulationImport, false);
  assert.equal(bundle.unsupported.length, 4);
  assert.ok(report.warningCount >= 4);
  assert.ok(report.ok);
  assert.ok(bundle.unsupported.every((u) => /no native import/i.test(u.reason)));
  assert.equal(bundle.animations.length, 1);
});

test('roblox bundle: multiple clips warn single track; long bone names fail', () => {
  const mk = (id, bone) => bakeRagdollClip({ skeletonId: 'rig', clipId: id, fps: 30, bones: { [bone]: spin() } }).clip;
  const { report } = buildRobloxExportBundle({ clips: [mk('a', 'b1'), mk('b', 'x'.repeat(101))] });
  assert.ok(report.issues.some((i) => i.code === 'ROBLOX_ANIM_SINGLE_TRACK'));
  assert.ok(report.issues.some((i) => i.code === 'ROBLOX_BONE_NAME'));
  assert.equal(report.ok, false);
});

test('quatAngle sign-insensitive', () => {
  assert.ok(quatAngle([0, 0, 0, 1], [0, 0, 0, -1]) < 1e-9);
});
