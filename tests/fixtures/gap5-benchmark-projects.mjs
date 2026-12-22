// Versioned editable v5 .scultaproject benchmark generators for Gap 5 (Master Prompt §9).
// Covers archetypes (1)–(6):
//   (1) Blocky humanoid with rigid joints & moving backpack accessory
//   (2) Two distinctive organic humanoids (standard + tall/broad asymmetric)
//   (3) Quadruped crawling monster, 8-leg spider, and 6-armed monster
//   (4) Winged & tailed creature with long chains & hinge/cone/aim/swingTwist constraints
//   (5) Facial rig (blinks, gaze, jaw opening, smile, blended expressions + baked bone tracks)
//   (6) Procedural motion clips: idle, walk, run, crawl, turn, hunt, attack, unnatural
//       (retargetable across rigs via retarget.mjs)
//
// §9 #7 (Gap 3 creature textured with Gap 4 materials) is deferred until three-gap integration.
// See DEFERRED_BENCHMARKS below and docs/gap5-notes/benchmarks.md.

import {
  createProject,
  serializeProject,
  parseProject
} from '../../app/src/main/assets/js/project-core.mjs';
import {
  createRig,
  validateRigAnimationTracks
} from '../../app/src/main/assets/js/rigging-core.mjs';
import {
  createRigExtension,
  inverseBindMatrices,
  quatIdentity,
  quatNormalize,
  quatMultiply,
  quatFromAxisAngle,
  quatFromEulerXYZ
} from '../../app/src/main/assets/js/rig-contract.mjs';
import { bindRigidSegments } from '../../app/src/main/assets/js/rigid-bind.mjs';
import { computeAutoWeights } from '../../app/src/main/assets/js/auto-weights.mjs';
import { bakeConstraintsToTracks } from '../../app/src/main/assets/js/constraints.mjs';
import { addHalfAngleFollower, bakeCorrectiveTracks } from '../../app/src/main/assets/js/deform-correctives.mjs';
import { createFaceRigConfig, bakeFaceRigClip } from '../../app/src/main/assets/js/face-rig.mjs';
import { buildRetargetMap, retargetClip } from '../../app/src/main/assets/js/retarget.mjs';
import { getGap5Fixtures } from './gap5-fixtures.mjs';

const BENCH_TIMESTAMP = '2026-12-22T00:00:00.000Z';

export const BENCHMARK_ANGLES_DEG = Object.freeze([60, 90, 120, 130, 150]);

export const MOTION_CLIP_NAMES = Object.freeze([
  'idle',
  'walk',
  'run',
  'crawl',
  'turn',
  'hunt',
  'attack',
  'unnatural'
]);

export const DEFERRED_BENCHMARKS = Object.freeze([
  Object.freeze({
    id: 'gap3-gap4-textured-creature',
    section: '§9 #7',
    status: 'blocked',
    reason: 'Gap 3 creature textured with Gap 4 shader-graph/layer materials requires three-gap integration (integration-gap3-5) after owner approval.'
  }),
  Object.freeze({
    id: 'blender-visual-render-video',
    section: '§9',
    status: 'blocked',
    reason: 'Blender binary not installed in remote Linux VM; visual turntable/video inspection deferred to Blender-capable host.'
  })
]);

function makeTr(rest, posDelta = [0, 0, 0], eulerDelta = [0, 0, 0], scaleMult = [1, 1, 1]) {
  const dq = quatFromEulerXYZ(eulerDelta[0], eulerDelta[1], eulerDelta[2]);
  return {
    position: [
      rest.position[0] + posDelta[0],
      rest.position[1] + posDelta[1],
      rest.position[2] + posDelta[2]
    ],
    quaternion: quatNormalize(quatMultiply(rest.quaternion, dq)),
    scale: [
      rest.scale[0] * scaleMult[0],
      rest.scale[1] * scaleMult[1],
      rest.scale[2] * scaleMult[2]
    ]
  };
}

function buildTrack(rig, boneId, times, poseFn) {
  const bone = rig.bones.find((b) => b.id === boneId);
  if (!bone) return null;
  const keyframes = times.map((time) => ({
    time: Number(time.toFixed(4)),
    transform: poseFn(time, bone.restTransform, bone)
  }));
  return { objectId: boneId, keyframes };
}

function finalizeProject({ id, name, meshObjectId, rig, tracks, extension, camera }) {
  const validTracks = validateRigAnimationTracks(rig, tracks ?? []);
  const script = `// Gap 5 benchmark project: ${name}\n// Format v5 with sculta.rig-ext v1 metadata.\nexport const benchmarkId = ${JSON.stringify(id)};\n`;
  const project = createProject(
    {
      name,
      script,
      sceneSnapshot: null,
      animationTracks: [],
      workspace: {
        mode: 'rig',
        position: camera?.position ?? [2.4, 1.8, 3.2],
        target: camera?.target ?? [0, 0.9, 0]
      },
      animationTime: 0,
      rigs: [
        {
          meshObjectId,
          bones: rig.bones.map((b) => ({
            id: b.id,
            name: b.name,
            parentId: b.parentId,
            restTransform: structuredClone(b.restTransform)
          })),
          tracks: validTracks,
          extension
        }
      ]
    },
    { id: `bench-${id}`, now: BENCH_TIMESTAMP }
  );
  // Assert v5 round-trip immediately during generation.
  const roundTripped = parseProject(serializeProject(project));
  return roundTripped;
}

// ---------- Continuous Watertight Articulated Limb Mesh (for §9 bend/twist tables) ----------

export function makeContinuousLimbBenchmark(name = 'standardLimb', opts = {}) {
  const rings = opts.rings ?? 16;
  const sides = opts.sides ?? 12;
  const length = opts.length ?? 1.0;
  const radius = opts.radius ?? 0.14;
  const taper = opts.taper ?? 1.0;
  const rampMin = opts.rampMin ?? 0.25;
  const rampMax = opts.rampMax ?? 0.75;

  const pos = [];
  const idx = [];
  const baseIndices = [];
  const baseWeights = [];

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const y = (t - 0.5) * length;
    const rad = radius * (1 + (t - 0.5) * (taper - 1));
    const wLower = Math.max(0, Math.min(1, (t - rampMin) / Math.max(1e-5, rampMax - rampMin)));
    const wUpper = 1 - wLower;
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      pos.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
      baseIndices.push(0, 1, 0, 0);
      baseWeights.push(wUpper, wLower, 0, 0);
    }
  }
  for (let r = 0; r < rings; r++) {
    const r0 = r * sides;
    const r1 = (r + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      idx.push(r0 + s, r0 + sn, r1 + sn, r0 + s, r1 + sn, r1 + s);
    }
  }
  const bCenter = pos.length / 3;
  pos.push(0, -length * 0.5, 0);
  baseIndices.push(0, 0, 0, 0);
  baseWeights.push(1, 0, 0, 0);
  const tCenter = pos.length / 3;
  pos.push(0, length * 0.5, 0);
  baseIndices.push(1, 0, 0, 0);
  baseWeights.push(1, 0, 0, 0);
  const topRing = rings * sides;
  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    idx.push(bCenter, sn, s);
    idx.push(tCenter, topRing + s, topRing + sn);
  }

  const baseRig = createRig([
    {
      id: 'upper',
      name: 'Upper',
      parentId: null,
      restTransform: { position: [0, -length * 0.5, 0], quaternion: quatIdentity(), scale: [1, 1, 1] }
    },
    {
      id: 'lower',
      name: 'Lower',
      parentId: 'upper',
      restTransform: { position: [0, length * 0.5, 0], quaternion: quatIdentity(), scale: [1, 1, 1] }
    }
  ]);

  const mesh = {
    positions: new Float32Array(pos),
    indices: new Uint32Array(idx)
  };
  const vertexCount = pos.length / 3;
  const binding = {
    vertexCount,
    influencesPerVertex: 4,
    boneIds: ['upper', 'lower'],
    indices: new Uint16Array(baseIndices),
    weights: new Float32Array(baseWeights)
  };
  const baseDoc = {
    name,
    rig: baseRig,
    mesh,
    binding,
    inverseBindMatrices: inverseBindMatrices(baseRig),
    extension: createRigExtension({
      boneMeta: {
        upper: { side: 'C', tags: ['limb', 'benchmark'], length: length * 0.5 },
        lower: { side: 'C', tags: ['limb', 'benchmark'], length: length * 0.5 }
      }
    })
  };

  // Build companion follower-rig doc where the joint band transfers smoothly through lower_half.
  const followerRes = addHalfAngleFollower(baseDoc, 'lower', {
    id: 'lower_half',
    name: 'Lower_Half',
    ratio: 0.5,
    bulgeScale: opts.bulgeScale ?? 0.08
  });
  if (!followerRes.ok) throw new Error(`Failed to add half-angle follower for ${name}`);

  const fIndices = new Uint16Array(vertexCount * 4);
  const fWeights = new Float32Array(vertexCount * 4);
  const followerBoneIdx = followerRes.value.rig.boneIndexById.get('lower_half');
  const upperIdx = followerRes.value.rig.boneIndexById.get('upper');
  const lowerIdx = followerRes.value.rig.boneIndexById.get('lower');
  for (let v = 0; v < vertexCount; v++) {
    let wu = 0;
    let wl = 0;
    for (let k = 0; k < 4; k++) {
      const w = binding.weights[v * 4 + k];
      if (!w) continue;
      const bi = binding.indices[v * 4 + k];
      if (bi === 0) wu += w;
      else if (bi === 1) wl += w;
    }
    // Triangular blend peaking at 0.5/0.5 joint center: wHalf = 2 * min(wu, wl)
    const wh = 2 * Math.min(wu, wl);
    const remU = Math.max(0, wu - wh * 0.5);
    const remL = Math.max(0, wl - wh * 0.5);
    const sum = remU + wh + remL || 1;
    fIndices[v * 4] = upperIdx;
    fIndices[v * 4 + 1] = followerBoneIdx;
    fIndices[v * 4 + 2] = lowerIdx;
    fIndices[v * 4 + 3] = upperIdx;
    fWeights[v * 4] = remU / sum;
    fWeights[v * 4 + 1] = wh / sum;
    fWeights[v * 4 + 2] = remL / sum;
    fWeights[v * 4 + 3] = 0;
  }
  const followerDoc = {
    ...followerRes.value,
    binding: {
      vertexCount,
      influencesPerVertex: 4,
      boneIds: followerRes.value.rig.bones.map((b) => b.id),
      indices: fIndices,
      weights: fWeights
    },
    inverseBindMatrices: inverseBindMatrices(followerRes.value.rig)
  };

  return { name, length, radius, baseDoc, followerDoc };
}

// ---------- §9 #1: Blocky Humanoid ----------

export function makeBlockyHumanoidBenchmark() {
  const fx = getGap5Fixtures().blockyHumanoid;
  const segSpecs = fx.segments.map((seg) => ({
    id: `seg_${seg.boneId}`,
    boneId: seg.boneId,
    startVertex: seg.startVertex,
    endVertex: seg.endVertex,
    collision: { type: 'box' },
    connector: seg.boneId === 'pack'
      ? { parentBoneId: 'torso', parentSegmentId: 'seg_torso', anchor: [0, 1.2, -0.15], mode: 'rigid-socket' }
      : seg.boneId === 'torso'
        ? undefined
        : {
            parentBoneId: fx.rig.bones.find((b) => b.id === seg.boneId)?.parentId ?? 'root',
            anchor: (() => {
              const b = fx.rig.bones.find((x) => x.id === seg.boneId);
              return b ? [b.restTransform.position[0], b.restTransform.position[1], b.restTransform.position[2]] : [0, 1, 0];
            })(),
            mode: 'hinge'
          }
  }));

  const rigidRes = bindRigidSegments(fx.rig, fx.mesh, segSpecs, { strict: true, extension: fx.extension });
  if (!rigidRes.ok) {
    throw new Error(`Blocky rigid bind failed: ${rigidRes.issues.map((i) => i.message).join('; ')}`);
  }

  const times = [0, 0.25, 0.5, 0.75, 1.0];
  const tracks = [
    buildTrack(fx.rig, 'torso', times, (t, rest) =>
      makeTr(rest, [0, Math.sin(t * Math.PI * 4) * 0.02, 0], [0, Math.sin(t * Math.PI * 2) * 0.14, 0])
    ),
    buildTrack(fx.rig, 'shoulder.L', times, (t, rest) =>
      makeTr(rest, [0, 0, 0], [Math.sin(t * Math.PI * 2) * 0.9, 0, 0])
    ),
    buildTrack(fx.rig, 'shoulder.R', times, (t, rest) =>
      makeTr(rest, [0, 0, 0], [-Math.sin(t * Math.PI * 2) * 0.9, 0, 0])
    ),
    buildTrack(fx.rig, 'hip.L', times, (t, rest) =>
      makeTr(rest, [0, 0, 0], [-Math.sin(t * Math.PI * 2) * 0.75, 0, 0])
    ),
    buildTrack(fx.rig, 'hip.R', times, (t, rest) =>
      makeTr(rest, [0, 0, 0], [Math.sin(t * Math.PI * 2) * 0.75, 0, 0])
    ),
    buildTrack(fx.rig, 'pack', times, (t, rest) =>
      makeTr(rest, [0, Math.abs(Math.sin(t * Math.PI * 2)) * 0.015, 0], [Math.sin(t * Math.PI * 4) * 0.05, 0, 0])
    )
  ].filter(Boolean);

  const project = finalizeProject({
    id: 'blocky-humanoid',
    name: 'Benchmark 01 — Blocky Humanoid (Rigid + Backpack)',
    meshObjectId: 'mesh-blocky-humanoid',
    rig: fx.rig,
    tracks,
    extension: rigidRes.value.extension,
    camera: { position: [2.2, 1.5, 2.8], target: [0, 0.95, 0] }
  });

  return {
    id: 'blocky-humanoid',
    section: '§9 #1',
    archetype: 'blockyHumanoid',
    rig: fx.rig,
    mesh: fx.mesh,
    binding: rigidRes.value.binding,
    inverseBindMatrices: inverseBindMatrices(fx.rig),
    extension: rigidRes.value.extension,
    segments: segSpecs,
    tracks,
    project
  };
}

// ---------- §9 #2: Two Distinctive Organic Humanoids ----------

export function makeOrganicHumanoidBenchmark(variant = 'standard') {
  const all = getGap5Fixtures();
  const isBroad = variant === 'tallBroadAsym';
  const fx = isBroad ? all.organicHumanoidB : all.organicHumanoidA;
  const id = isBroad ? 'organic-humanoid-broad-asym' : 'organic-humanoid-standard';
  const name = isBroad
    ? 'Benchmark 02B — Organic Humanoid (Tall/Broad Asymmetric)'
    : 'Benchmark 02A — Organic Humanoid (Standard)';

  const wRes = computeAutoWeights(fx.mesh, fx.rig, {
    method: 'geodesic',
    extension: fx.extension,
    influencesPerVertex: 4
  });
  if (!wRes.ok) {
    throw new Error(`Auto-weights failed for ${id}: ${wRes.issues.map((i) => i.message).join('; ')}`);
  }

  let doc = {
    rig: fx.rig,
    mesh: fx.mesh,
    binding: wRes.value.binding,
    extension: fx.extension
  };
  for (const jointId of ['elbow.L', 'elbow.R', 'knee.L', 'knee.R']) {
    const fRes = addHalfAngleFollower(doc, jointId, { ratio: 0.5, bulgeScale: 0.06 });
    if (fRes.ok) doc = fRes.value;
  }

  const baseTracks = makeProceduralMotionClips(doc.rig).walk.tracks;
  const bakedCorrective = bakeCorrectiveTracks(doc, baseTracks, { sampleRate: 20 });
  const tracks = bakedCorrective.ok ? bakedCorrective.value : baseTracks;

  const project = finalizeProject({
    id,
    name,
    meshObjectId: `mesh-${id}`,
    rig: doc.rig,
    tracks,
    extension: doc.extension,
    camera: { position: [2.4, 1.7, 3.2], target: [0, isBroad ? 1.15 : 0.95, 0] }
  });

  return {
    id,
    section: '§9 #2',
    archetype: isBroad ? 'organicHumanoidB' : 'organicHumanoidA',
    rig: doc.rig,
    mesh: doc.mesh,
    binding: doc.binding,
    inverseBindMatrices: inverseBindMatrices(doc.rig),
    extension: doc.extension,
    tracks,
    project,
    weightDurationMs: wRes.value.durationMs
  };
}

// ---------- §9 #3: Quadruped, 8-Leg Spider, 6-Armed Monster ----------

export function makeCreatureBenchmarks() {
  const all = getGap5Fixtures();
  const defs = [
    {
      id: 'quadruped-monster',
      name: 'Benchmark 03A — Quadruped Crawling Monster',
      fx: all.quadruped,
      clip: 'crawl',
      camera: { position: [2.4, 1.2, 2.4], target: [0, 0.55, 0] }
    },
    {
      id: 'spider-8-leg',
      name: 'Benchmark 03B — Eight-Leg Spider',
      fx: all.spider,
      clip: 'unnatural',
      camera: { position: [2.2, 1.5, 2.2], target: [0, 0.35, -0.15] }
    },
    {
      id: 'six-armed-monster',
      name: 'Benchmark 03C — Six-Armed Monster',
      fx: all.sixArmedMonster,
      clip: 'attack',
      camera: { position: [2.6, 1.6, 3.1], target: [0, 1.15, 0] }
    }
  ];

  return defs.map(({ id, name, fx, clip, camera }) => {
    const boneMeta = {};
    for (const b of fx.rig.bones) {
      const side = /\.L($|_)/i.test(b.id) || /^Left/i.test(b.id)
        ? 'L'
        : /\.R($|_)/i.test(b.id) || /^Right/i.test(b.id)
          ? 'R'
          : 'C';
      boneMeta[b.id] = { side, tags: ['creature'] };
    }
    const extension = createRigExtension({ ...fx.extension, boneMeta });
    const wRes = computeAutoWeights(fx.mesh, fx.rig, {
      method: 'geodesic',
      extension,
      influencesPerVertex: 4
    });
    if (!wRes.ok) {
      throw new Error(`Auto-weights failed for ${id}: ${wRes.issues.map((i) => i.message).join('; ')}`);
    }
    const tracks = makeProceduralMotionClips(fx.rig)[clip].tracks;
    const project = finalizeProject({
      id,
      name,
      meshObjectId: `mesh-${id}`,
      rig: fx.rig,
      tracks,
      extension,
      camera
    });
    return {
      id,
      section: '§9 #3',
      archetype: fx.name,
      rig: fx.rig,
      mesh: fx.mesh,
      binding: wRes.value.binding,
      inverseBindMatrices: inverseBindMatrices(fx.rig),
      extension,
      rawExtension: fx.extension,
      tracks,
      project,
      weightDurationMs: wRes.value.durationMs
    };
  });
}

// ---------- §9 #4: Winged & Tailed Creature with Constraints ----------

export function makeWingedTailedBenchmark() {
  const fx = getGap5Fixtures().wingedTailedCreature;
  const wRes = computeAutoWeights(fx.mesh, fx.rig, {
    method: 'geodesic',
    extension: fx.extension,
    influencesPerVertex: 4
  });
  if (!wRes.ok) {
    throw new Error(`Auto-weights failed for wingedTailed: ${wRes.issues.map((i) => i.message).join('; ')}`);
  }

  const constraints = [
    {
      id: 'c_wing2_hinge_L',
      type: 'hinge',
      boneId: 'wing2.L',
      enabled: true,
      influence: 1,
      params: { axis: [0, 0, 1], min: -0.9, max: 1.1 }
    },
    {
      id: 'c_wing2_hinge_R',
      type: 'hinge',
      boneId: 'wing2.R',
      enabled: true,
      influence: 1,
      params: { axis: [0, 0, 1], min: -1.1, max: 0.9 }
    },
    {
      id: 'c_wing1_sw_L',
      type: 'swingTwist',
      boneId: 'wing1.L',
      enabled: true,
      influence: 1,
      params: { axis: [1, 0, 0], maxSwing: 1.0, minTwist: -0.5, maxTwist: 0.5 }
    },
    {
      id: 'c_wing1_sw_R',
      type: 'swingTwist',
      boneId: 'wing1.R',
      enabled: true,
      influence: 1,
      params: { axis: [-1, 0, 0], maxSwing: 1.0, minTwist: -0.5, maxTwist: 0.5 }
    },
    {
      id: 'c_tail1_cone',
      type: 'cone',
      boneId: 'tail1',
      enabled: true,
      influence: 1,
      params: { boneAxis: [0, 0, -1], maxAngle: 0.7 }
    },
    {
      id: 'c_tail2_cone',
      type: 'cone',
      boneId: 'tail2',
      enabled: true,
      influence: 1,
      params: { boneAxis: [0, 0, -1], maxAngle: 0.75 }
    },
    {
      id: 'c_tail3_cone',
      type: 'cone',
      boneId: 'tail3',
      enabled: true,
      influence: 1,
      params: { boneAxis: [0, 0, -1], maxAngle: 0.8 }
    },
    {
      id: 'c_tail4_sw',
      type: 'swingTwist',
      boneId: 'tail4',
      enabled: true,
      influence: 1,
      params: { axis: [0, 0, -1], maxSwing: 0.75, minTwist: -0.45, maxTwist: 0.45 }
    },
    {
      id: 'c_tail5_sw',
      type: 'swingTwist',
      boneId: 'tail5',
      enabled: true,
      influence: 1,
      params: { axis: [0, 0, -1], maxSwing: 0.75, minTwist: -0.45, maxTwist: 0.45 }
    },
    {
      id: 'c_head_aim',
      type: 'aim',
      boneId: 'head',
      enabled: true,
      influence: 0.85,
      params: { aimAxis: [0, 0, 1], targetPosition: [0.3, 1.75, 2.5] }
    }
  ];

  const extension = createRigExtension({
    ...fx.extension,
    constraints
  });

  const times = [0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5];
  const rawTracks = [
    buildTrack(fx.rig, 'wing1.L', times, (t, rest) =>
      makeTr(rest, [0, 0, 0], [0, 0, Math.sin(t * Math.PI * 2) * 0.75])
    ),
    buildTrack(fx.rig, 'wing2.L', times, (t, rest) =>
      makeTr(rest, [0, 0, 0], [0, 0, Math.sin(t * Math.PI * 2 - 0.5) * 0.95])
    ),
    buildTrack(fx.rig, 'wing1.R', times, (t, rest) =>
      makeTr(rest, [0, 0, 0], [0, 0, -Math.sin(t * Math.PI * 2) * 0.75])
    ),
    buildTrack(fx.rig, 'wing2.R', times, (t, rest) =>
      makeTr(rest, [0, 0, 0], [0, 0, -Math.sin(t * Math.PI * 2 - 0.5) * 0.95])
    ),
    ...[1, 2, 3, 4, 5, 6].map((i) =>
      buildTrack(fx.rig, `tail${i}`, times, (t, rest) =>
        makeTr(rest, [0, 0, 0], [Math.cos(t * Math.PI * 2 + i * 0.4) * 0.16, Math.sin(t * Math.PI * 2 + i * 0.55) * 0.32, 0])
      )
    )
  ].filter(Boolean);

  const bakeT0 = performance.now();
  const baked = bakeConstraintsToTracks(fx.rig, rawTracks, constraints, { fps: 24 });
  const constraintBakeMs = performance.now() - bakeT0;
  if (!baked.ok) {
    throw new Error(`Constraint bake failed for winged-tailed: ${baked.issues.map((i) => i.message).join('; ')}`);
  }

  const project = finalizeProject({
    id: 'winged-tailed-creature',
    name: 'Benchmark 04 — Winged & Tailed Creature (Constraints)',
    meshObjectId: 'mesh-winged-tailed-creature',
    rig: fx.rig,
    tracks: baked.value.tracks,
    extension,
    camera: { position: [2.8, 1.9, 3.0], target: [0, 1.2, -0.5] }
  });

  return {
    id: 'winged-tailed-creature',
    section: '§9 #4',
    archetype: 'wingedTailedCreature',
    rig: fx.rig,
    mesh: fx.mesh,
    binding: wRes.value.binding,
    inverseBindMatrices: inverseBindMatrices(fx.rig),
    extension,
    rawTracks,
    tracks: baked.value.tracks,
    constraints,
    constraintBakeMs,
    constraintBakeMaxResidual: baked.value.maxResidual,
    constraintBakeFrames: baked.value.frameCount,
    weightDurationMs: wRes.value.durationMs,
    project
  };
}

// ---------- §9 #5: Facial Rig Benchmark ----------

export function makeFacialRigBenchmark() {
  const fx = getGap5Fixtures().faceRig;
  const cfgRes = createFaceRigConfig(fx.rig, fx.extension.faceRig);
  if (!cfgRes.ok) {
    throw new Error(`Face rig config failed: ${cfgRes.issues.map((i) => i.message).join('; ')}`);
  }

  const keyframes = [
    { time: 0.0, label: 'neutral', values: { expressions: { neutral: 1 } } },
    { time: 0.4, label: 'blink', values: { expressions: { blink: 1 } } },
    { time: 0.8, label: 'gaze', values: { controls: { gazeYaw: 0.85, gazePitch: -0.45 } } },
    { time: 1.2, label: 'jawOpen', values: { expressions: { jawOpen: 1 } } },
    { time: 1.6, label: 'smile', values: { expressions: { smile: 1 } } },
    {
      time: 2.0,
      label: 'blended',
      values: {
        expressions: { smile: 0.7, blink: 0.6 },
        controls: { jawOpen: 0.45, gazeYaw: -0.5, browRaiseL: 0.4 }
      }
    },
    { time: 2.4, label: 'neutralEnd', values: { expressions: { neutral: 1 } } }
  ];

  const bakeRes = bakeFaceRigClip(fx.rig, cfgRes.value, keyframes);
  if (!bakeRes.ok) {
    throw new Error(`Face rig bake failed: ${bakeRes.issues.map((i) => i.message).join('; ')}`);
  }

  const boneMeta = {};
  for (const b of fx.rig.bones) {
    const side = /\.L($|_)/i.test(b.id) || /^Left/i.test(b.id)
      ? 'L'
      : /\.R($|_)/i.test(b.id) || /^Right/i.test(b.id)
        ? 'R'
        : 'C';
    boneMeta[b.id] = { side, tags: ['face'] };
  }
  const extension = createRigExtension({
    boneMeta,
    faceRig: {
      ...fx.extension.faceRig,
      config: cfgRes.value,
      expressionSequence: keyframes.map((k) => ({ time: k.time, label: k.label }))
    }
  });
  const wRes = computeAutoWeights(fx.mesh, fx.rig, {
    method: 'geodesic',
    extension,
    influencesPerVertex: 4
  });
  if (!wRes.ok) {
    throw new Error(`Auto-weights failed for facial rig: ${wRes.issues.map((i) => i.message).join('; ')}`);
  }

  const project = finalizeProject({
    id: 'facial-rig-expressions',
    name: 'Benchmark 05 — Facial Rig (Blink, Gaze, Jaw, Smile, Blend)',
    meshObjectId: 'mesh-facial-rig',
    rig: fx.rig,
    tracks: bakeRes.value.tracks,
    extension,
    camera: { position: [0.35, 0.08, 0.55], target: [0, 0, 0.04] }
  });

  return {
    id: 'facial-rig-expressions',
    section: '§9 #5',
    archetype: 'faceRig',
    rig: fx.rig,
    mesh: fx.mesh,
    binding: wRes.value.binding,
    rawBinding: fx.binding,
    inverseBindMatrices: inverseBindMatrices(fx.rig),
    extension,
    faceConfig: cfgRes.value,
    keyframes,
    tracks: bakeRes.value.tracks,
    weightDurationMs: wRes.value.durationMs,
    project
  };
}

// ---------- §9 #6: Procedural Motion Clips (all 8 clip types) ----------

export function makeProceduralMotionClips(rig) {
  const boneIds = new Set(rig.bones.map((b) => b.id));
  const rootId = rig.bones.find((b) => !b.parentId)?.id ?? rig.bones[0].id;
  const pick = (...ids) => ids.find((id) => boneIds.has(id)) ?? null;

  const spineId = pick('spine', 'spine1', 'torso', 'abdomen');
  const chestId = pick('chest', 'torso');
  const headId = pick('head');
  const armL = pick('shoulder.L', 'arm1_sh.L', 'fl_hip', 'leg1.L_coxa', 'wing1.L');
  const armR = pick('shoulder.R', 'arm1_sh.R', 'fr_hip', 'leg1.R_coxa', 'wing1.R');
  const elbowL = pick('elbow.L', 'arm1_el.L', 'fl_knee', 'leg1.L_femur', 'wing2.L');
  const elbowR = pick('elbow.R', 'arm1_el.R', 'fr_knee', 'leg1.R_femur', 'wing2.R');
  const hipL = pick('hip.L', 'bl_hip', 'leg2.L_coxa');
  const hipR = pick('hip.R', 'br_hip', 'leg2.R_coxa');
  const kneeL = pick('knee.L', 'bl_knee', 'leg2.L_femur');
  const kneeR = pick('knee.R', 'br_knee', 'leg2.R_femur');

  const extraLimbs = rig.bones
    .filter((b) => /^(arm[23]_sh|leg[34]\..*_coxa|tail\d|seg\d)/.test(b.id))
    .map((b) => b.id);

  const mk = (duration, fps, builders) => {
    const count = Math.max(2, Math.round(duration * fps) + 1);
    const times = Array.from({ length: count }, (_, i) => (duration * i) / (count - 1));
    const tracks = [];
    for (const [bid, fn] of builders) {
      if (!bid) continue;
      const tr = buildTrack(rig, bid, times, fn);
      if (tr) tracks.push(tr);
    }
    return {
      duration,
      fps,
      tracks: validateRigAnimationTracks(rig, tracks)
    };
  };

  return {
    idle: mk(2.0, 12, [
      [rootId, (t, r) => makeTr(r, [0, Math.sin(t * Math.PI) * 0.015, 0], [0, 0, 0])],
      [spineId, (t, r) => makeTr(r, [0, 0, 0], [Math.sin(t * Math.PI) * 0.04, 0, 0])],
      [chestId, (t, r) => makeTr(r, [0, 0, 0], [Math.sin(t * Math.PI) * 0.05, Math.sin(t * Math.PI * 0.5) * 0.03, 0])],
      [headId, (t, r) => makeTr(r, [0, 0, 0], [Math.sin(t * Math.PI) * 0.03, Math.sin(t * Math.PI) * 0.08, 0])],
      [armL, (t, r) => makeTr(r, [0, 0, 0], [0, 0, Math.sin(t * Math.PI) * 0.05])],
      [armR, (t, r) => makeTr(r, [0, 0, 0], [0, 0, -Math.sin(t * Math.PI) * 0.05])]
    ]),
    walk: mk(1.0, 16, [
      [rootId, (t, r) => makeTr(r, [0, Math.abs(Math.sin(t * Math.PI * 2)) * 0.04, t * 1.1], [0, Math.sin(t * Math.PI * 2) * 0.1, 0])],
      [spineId, (t, r) => makeTr(r, [0, 0, 0], [0.05, -Math.sin(t * Math.PI * 2) * 0.08, 0])],
      [armL, (t, r) => makeTr(r, [0, 0, 0], [Math.sin(t * Math.PI * 2) * 0.45, 0, 0])],
      [armR, (t, r) => makeTr(r, [0, 0, 0], [-Math.sin(t * Math.PI * 2) * 0.45, 0, 0])],
      [hipL, (t, r) => makeTr(r, [0, 0, 0], [-Math.sin(t * Math.PI * 2) * 0.55, 0, 0])],
      [kneeL, (t, r) => makeTr(r, [0, 0, 0], [Math.max(0, Math.sin(t * Math.PI * 2)) * 0.65, 0, 0])],
      [hipR, (t, r) => makeTr(r, [0, 0, 0], [Math.sin(t * Math.PI * 2) * 0.55, 0, 0])],
      [kneeR, (t, r) => makeTr(r, [0, 0, 0], [Math.max(0, -Math.sin(t * Math.PI * 2)) * 0.65, 0, 0])]
    ]),
    run: mk(0.65, 20, [
      [rootId, (t, r) => {
        const p = (t / 0.65) * Math.PI * 2;
        return makeTr(r, [0, Math.abs(Math.sin(p)) * 0.11, t * 3.4], [0.18, Math.sin(p) * 0.16, 0]);
      }],
      [spineId, (t, r) => makeTr(r, [0, 0, 0], [0.14, -Math.sin((t / 0.65) * Math.PI * 2) * 0.15, 0])],
      [armL, (t, r) => makeTr(r, [0, 0, 0], [Math.sin((t / 0.65) * Math.PI * 2) * 0.95, 0, 0])],
      [elbowL, (t, r) => makeTr(r, [0, 0, 0], [0.7, 0, 0])],
      [armR, (t, r) => makeTr(r, [0, 0, 0], [-Math.sin((t / 0.65) * Math.PI * 2) * 0.95, 0, 0])],
      [elbowR, (t, r) => makeTr(r, [0, 0, 0], [0.7, 0, 0])],
      [hipL, (t, r) => makeTr(r, [0, 0, 0], [-Math.sin((t / 0.65) * Math.PI * 2) * 0.85, 0, 0])],
      [kneeL, (t, r) => makeTr(r, [0, 0, 0], [Math.max(0, Math.sin((t / 0.65) * Math.PI * 2)) * 1.15, 0, 0])],
      [hipR, (t, r) => makeTr(r, [0, 0, 0], [Math.sin((t / 0.65) * Math.PI * 2) * 0.85, 0, 0])],
      [kneeR, (t, r) => makeTr(r, [0, 0, 0], [Math.max(0, -Math.sin((t / 0.65) * Math.PI * 2)) * 1.15, 0, 0])]
    ]),
    crawl: mk(1.2, 15, [
      [rootId, (t, r) => {
        const p = (t / 1.2) * Math.PI * 2;
        return makeTr(r, [Math.sin(p) * 0.04, -0.18 + Math.sin(p * 2) * 0.03, t * 0.65], [0.42, Math.sin(p) * 0.14, 0]);
      }],
      [spineId, (t, r) => makeTr(r, [0, 0, 0], [0.22, Math.sin((t / 1.2) * Math.PI * 2) * 0.25, 0])],
      [headId, (t, r) => makeTr(r, [0, 0, 0], [-0.35, -Math.sin((t / 1.2) * Math.PI * 2) * 0.15, 0])],
      [armL, (t, r) => makeTr(r, [0, 0, 0], [Math.sin((t / 1.2) * Math.PI * 2) * 0.7, 0, 0.2])],
      [armR, (t, r) => makeTr(r, [0, 0, 0], [-Math.sin((t / 1.2) * Math.PI * 2) * 0.7, 0, -0.2])],
      [hipL, (t, r) => makeTr(r, [0, 0, 0], [-Math.sin((t / 1.2) * Math.PI * 2) * 0.6, 0, 0.25])],
      [kneeL, (t, r) => makeTr(r, [0, 0, 0], [0.8 + Math.sin((t / 1.2) * Math.PI * 2) * 0.25, 0, 0])],
      [hipR, (t, r) => makeTr(r, [0, 0, 0], [Math.sin((t / 1.2) * Math.PI * 2) * 0.6, 0, -0.25])],
      [kneeR, (t, r) => makeTr(r, [0, 0, 0], [0.8 - Math.sin((t / 1.2) * Math.PI * 2) * 0.25, 0, 0])]
    ]),
    turn: mk(1.0, 16, [
      [rootId, (t, r) => makeTr(r, [0, Math.sin(t * Math.PI * 4) * 0.02, 0], [0, t * Math.PI, 0])],
      [spineId, (t, r) => makeTr(r, [0, 0, 0], [0, Math.sin(t * Math.PI) * 0.2, 0])],
      [headId, (t, r) => makeTr(r, [0, 0, 0], [0, Math.sin(t * Math.PI) * 0.35, 0])],
      [hipL, (t, r) => makeTr(r, [0, 0, 0], [-Math.sin(t * Math.PI * 2) * 0.25, 0, 0])],
      [hipR, (t, r) => makeTr(r, [0, 0, 0], [Math.sin(t * Math.PI * 2) * 0.25, 0, 0])]
    ]),
    hunt: mk(1.5, 16, [
      [rootId, (t, r) => {
        const p = (t / 1.5) * Math.PI * 2;
        return makeTr(r, [0, -0.1 + Math.sin(p) * 0.025, t * 0.45], [0.24, Math.sin(p) * 0.08, 0]);
      }],
      [spineId, (t, r) => makeTr(r, [0, 0, 0], [0.2, Math.sin((t / 1.5) * Math.PI * 2) * 0.12, 0])],
      [headId, (t, r) => makeTr(r, [0, 0, 0], [-0.22, Math.sin((t / 1.5) * Math.PI * 4) * 0.38, 0])],
      [armL, (t, r) => makeTr(r, [0, 0, 0], [0.35 + Math.sin((t / 1.5) * Math.PI * 2) * 0.2, 0, 0.12])],
      [armR, (t, r) => makeTr(r, [0, 0, 0], [0.35 - Math.sin((t / 1.5) * Math.PI * 2) * 0.2, 0, -0.12])],
      [hipL, (t, r) => makeTr(r, [0, 0, 0], [-0.3 - Math.sin((t / 1.5) * Math.PI * 2) * 0.35, 0, 0])],
      [kneeL, (t, r) => makeTr(r, [0, 0, 0], [0.55, 0, 0])],
      [hipR, (t, r) => makeTr(r, [0, 0, 0], [-0.3 + Math.sin((t / 1.5) * Math.PI * 2) * 0.35, 0, 0])],
      [kneeR, (t, r) => makeTr(r, [0, 0, 0], [0.55, 0, 0])]
    ]),
    attack: mk(0.9, 20, [
      [rootId, (t, r) => {
        const u = t / 0.9;
        const lunge = u < 0.35 ? -u * 0.3 : u < 0.65 ? (u - 0.35) * 1.6 : 0.48 - (u - 0.65) * 1.2;
        return makeTr(r, [0, 0, lunge], [u < 0.35 ? -0.15 : 0.25, u < 0.35 ? -0.4 : 0.45, 0]);
      }],
      [spineId, (t, r) => {
        const u = t / 0.9;
        return makeTr(r, [0, 0, 0], [u < 0.35 ? -0.2 : 0.3, u < 0.35 ? -0.35 : 0.5, 0]);
      }],
      [armR, (t, r) => {
        const u = t / 0.9;
        const swing = u < 0.35 ? -1.4 * (u / 0.35) : u < 0.65 ? -1.4 + 2.9 * ((u - 0.35) / 0.3) : 1.5 - 1.5 * ((u - 0.65) / 0.35);
        return makeTr(r, [0, 0, 0], [swing, 0, -0.3]);
      }],
      [armL, (t, r) => {
        const u = t / 0.9;
        return makeTr(r, [0, 0, 0], [0.4 * Math.sin(u * Math.PI), 0, 0.25]);
      }],
      ...extraLimbs.slice(0, 4).map((bid, idx) => [
        bid,
        (t, r) => makeTr(r, [0, 0, 0], [Math.sin((t / 0.9) * Math.PI * 2 + idx) * 0.9, 0, 0.2])
      ])
    ]),
    unnatural: mk(1.2, 20, [
      [rootId, (t, r) => {
        const p = (t / 1.2) * Math.PI * 2;
        return makeTr(r, [Math.sin(p * 2) * 0.08, Math.sin(p * 3) * 0.05, Math.cos(p) * 0.06], [Math.sin(p) * 0.35, Math.sin(p * 2) * 0.55, Math.cos(p * 1.5) * 0.35]);
      }],
      [spineId, (t, r) => {
        const p = (t / 1.2) * Math.PI * 2;
        return makeTr(r, [0, 0, 0], [Math.sin(p * 2) * 0.5, Math.cos(p * 2) * 0.85, Math.sin(p * 3) * 0.4]);
      }],
      [headId, (t, r) => {
        const p = (t / 1.2) * Math.PI * 2;
        return makeTr(r, [0, 0, 0], [Math.sin(p * 3) * 0.4, Math.sin(p * 2) * 1.2, Math.cos(p * 3) * 0.5]);
      }],
      [armL, (t, r) => makeTr(r, [0, 0, 0], [Math.sin((t / 1.2) * Math.PI * 4) * 1.1, Math.cos((t / 1.2) * Math.PI * 2) * 0.5, 0.4])],
      [armR, (t, r) => makeTr(r, [0, 0, 0], [-Math.cos((t / 1.2) * Math.PI * 4) * 1.1, Math.sin((t / 1.2) * Math.PI * 2) * 0.5, -0.4])],
      [hipL, (t, r) => makeTr(r, [0, 0, 0], [Math.sin((t / 1.2) * Math.PI * 4 + 1) * 0.7, 0.3, 0.3])],
      [hipR, (t, r) => makeTr(r, [0, 0, 0], [Math.cos((t / 1.2) * Math.PI * 4 + 1) * 0.7, -0.3, -0.3])],
      ...extraLimbs.map((bid, idx) => [
        bid,
        (t, r) => {
          const p = (t / 1.2) * Math.PI * 2 + idx * 0.75;
          return makeTr(r, [0, 0, 0], [Math.sin(p * 2) * 0.85, Math.cos(p) * 0.5, Math.sin(p * 3) * 0.35]);
        }
      ])
    ])
  };
}

export function buildMotionBenchmarkProjects() {
  const all = getGap5Fixtures();
  const srcRig = all.organicHumanoidA.rig;
  const targetRig = all.organicHumanoidB.rig;
  const mapRes = buildRetargetMap(srcRig, targetRig, { id: 'retarget_A_to_B' });
  if (!mapRes.ok) throw new Error('Failed to build retarget map A -> B');

  const sourceClips = makeProceduralMotionClips(srcRig);
  const retargetedProjects = {};
  for (const clipName of MOTION_CLIP_NAMES) {
    const clip = sourceClips[clipName];
    const ret = retargetClip(srcRig, targetRig, clip.tracks, mapRes.value, {
      rootPolicy: 'scaled',
      sampleRate: 30
    });
    if (!ret.ok) throw new Error(`Retarget failed for clip "${clipName}"`);
    const extension = createRigExtension({
      retargetMaps: [mapRes.value],
      landmarks: all.organicHumanoidB.extension.landmarks
    });
    retargetedProjects[clipName] = {
      clipName,
      sourceTracks: clip.tracks,
      retargetedTracks: ret.value.tracks,
      map: mapRes.value,
      project: finalizeProject({
        id: `motion-retarget-${clipName}`,
        name: `Benchmark 06 — Retargeted Clip: ${clipName}`,
        meshObjectId: `mesh-motion-${clipName}`,
        rig: targetRig,
        tracks: ret.value.tracks,
        extension,
        camera: { position: [2.5, 1.7, 3.2], target: [0, 1.1, 0] }
      })
    };
  }
  return { sourceRig: srcRig, targetRig, map: mapRes.value, sourceClips, retargetedProjects };
}

export function getAllGap5Benchmarks() {
  const blocky = makeBlockyHumanoidBenchmark();
  const organicStandard = makeOrganicHumanoidBenchmark('standard');
  const organicBroadAsym = makeOrganicHumanoidBenchmark('tallBroadAsym');
  const creatures = makeCreatureBenchmarks();
  const wingedTailed = makeWingedTailedBenchmark();
  const face = makeFacialRigBenchmark();
  const motion = buildMotionBenchmarkProjects();
  return {
    blocky,
    organicStandard,
    organicBroadAsym,
    quadruped: creatures[0],
    spider: creatures[1],
    sixArmedMonster: creatures[2],
    wingedTailed,
    face,
    motion,
    limbs: {
      standardLimb: makeContinuousLimbBenchmark('standardLimb', { radius: 0.14, length: 1.0, bulgeScale: 0.08 }),
      broadLimb: makeContinuousLimbBenchmark('broadLimb', { radius: 0.21, length: 1.0, taper: 0.85, bulgeScale: 0.11 })
    },
    deferred: DEFERRED_BENCHMARKS
  };
}
