// Gap 7 (G7.34): Reproducible production benchmark fixtures for all 20 named §9 scenes.
// Each fixture includes a valid sculta.physics-scene v1 document, deterministic seed,
// canonical input hash, reference method, numerical tolerances, and mobile reference budgets.

import {
  createPhysicsScene,
  validatePhysicsScene
} from '../../app/src/main/assets/js/physics-contract.mjs';

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

// Pure-JS deterministic 64-bit FNV-1a hex digest (works identically in Node and browser).
export function computeFixtureHash(input) {
  const str = typeof input === 'string' ? input : stableStringify(input);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function makeCrateStack() {
  const bodies = [{ id: 'ground', name: 'Ground', mode: 'static', mass: 0, position: [0, -0.5, 0], rotation: [0, 0, 0, 1] }];
  const colliders = [{ id: 'col-ground', bodyId: 'ground', shape: 'box', size: [20, 1, 20] }];
  for (let i = 0; i < 6; i++) {
    bodies.push({ id: `crate-${i}`, name: `Crate ${i}`, mode: 'dynamic', mass: 5, position: [0, 0.5 + i * 1.02, 0], rotation: [0, 0, 0, 1], friction: 0.6, restitution: 0.05 });
    colliders.push({ id: `col-crate-${i}`, bodyId: `crate-${i}`, shape: 'box', size: [1, 1, 1] });
  }
  return { bodies, colliders };
}

function makeDoorAndChain() {
  const bodies = [
    { id: 'frame', name: 'DoorFrame', mode: 'static', mass: 0, position: [0, 1, 0], rotation: [0, 0, 0, 1] },
    { id: 'door', name: 'Door', mode: 'dynamic', mass: 20, position: [0.6, 1, 0], rotation: [0, 0, 0, 1] },
    { id: 'link-0', name: 'ChainLink0', mode: 'dynamic', mass: 1, position: [2, 2.5, 0], rotation: [0, 0, 0, 1] },
    { id: 'link-1', name: 'ChainLink1', mode: 'dynamic', mass: 1, position: [2, 2.0, 0], rotation: [0, 0, 0, 1] },
    { id: 'link-2', name: 'ChainLink2', mode: 'dynamic', mass: 1, position: [2, 1.5, 0], rotation: [0, 0, 0, 1] },
    { id: 'link-3', name: 'ChainLink3', mode: 'dynamic', mass: 1, position: [2, 1.0, 0], rotation: [0, 0, 0, 1] }
  ];
  const colliders = bodies.map((b) => ({ id: `col-${b.id}`, bodyId: b.id, shape: b.id === 'door' ? 'box' : 'capsule', size: [0.2, 0.5, 0.2] }));
  const constraints = [
    { id: 'hinge-door', kind: 'hinge', bodyA: 'frame', bodyB: 'door', limits: [-1.57, 1.57] },
    { id: 'ball-anchor', kind: 'ball', bodyA: 'frame', bodyB: 'link-0' },
    { id: 'ball-1', kind: 'ball', bodyA: 'link-0', bodyB: 'link-1' },
    { id: 'ball-2', kind: 'ball', bodyA: 'link-1', bodyB: 'link-2' },
    { id: 'ball-3', kind: 'ball', bodyA: 'link-2', bodyB: 'link-3' }
  ];
  return { bodies, colliders, constraints };
}

function makeFixture(spec) {
  const scene = createPhysicsScene({
    seed: spec.seed,
    qualityProfile: spec.expectedProfile,
    ...spec.sceneOverrides
  });
  const base = {
    id: spec.id,
    name: spec.name,
    category: spec.category,
    seed: spec.seed,
    expectedProfile: spec.expectedProfile,
    referenceMethod: spec.referenceMethod,
    tolerances: Object.freeze({ ...spec.tolerances }),
    referenceBudgets: Object.freeze({ ...spec.referenceBudgets }),
    scene
  };
  return Object.freeze({
    ...base,
    assetHash: computeFixtureHash({ id: base.id, seed: base.seed, scene: base.scene })
  });
}

export const GAP7_BENCHMARK_FIXTURES = Object.freeze([
  makeFixture({
    id: 'stacked-crates',
    name: 'Stacked Crates',
    category: 'rigid',
    seed: 1001,
    expectedProfile: 'balanced',
    referenceMethod: 'Jolt sequential impulse (8 iterations)',
    tolerances: { maxPenetrationM: 0.02, maxDriftM: 0.05, maxEnergyDriftPct: 5 },
    referenceBudgets: { targetStepMs: 2.0, targetFrameMs: 16.67, maxMemoryMb: 64 },
    sceneOverrides: makeCrateStack()
  }),
  makeFixture({
    id: 'swinging-door-chain',
    name: 'Swinging Door & Chain',
    category: 'constraints',
    seed: 1002,
    expectedProfile: 'balanced',
    referenceMethod: 'Jolt hinge + ball chain constraints',
    tolerances: { maxConstraintResidualM: 0.01, maxLimitErrorRad: 0.02 },
    referenceBudgets: { targetStepMs: 2.5, targetFrameMs: 16.67, maxMemoryMb: 64 },
    sceneOverrides: makeDoorAndChain()
  }),
  makeFixture({
    id: 'compound-collider-course',
    name: 'Compound Collider Obstacle Course',
    category: 'rigid',
    seed: 1003,
    expectedProfile: 'balanced',
    referenceMethod: 'Jolt compound + convexHull + static triangleMesh',
    tolerances: { maxPenetrationM: 0.02, ccdTunnelingCount: 0 },
    referenceBudgets: { targetStepMs: 3.5, targetFrameMs: 16.67, maxMemoryMb: 80 },
    sceneOverrides: {
      bodies: [
        { id: 'ramp', name: 'RampMesh', mode: 'static', mass: 0, position: [0, 0, 0], rotation: [0, 0, 0, 1] },
        { id: 'hammer', name: 'CompoundHammer', mode: 'dynamic', mass: 6, position: [0, 4, -2], rotation: [0, 0, 0, 1] },
        { id: 'bullet', name: 'FastSphere', mode: 'dynamic', mass: 0.5, position: [0, 2, -6], rotation: [0, 0, 0, 1] }
      ],
      colliders: [
        { id: 'col-ramp', bodyId: 'ramp', shape: 'triangleMesh' },
        { id: 'col-hammer', bodyId: 'hammer', shape: 'compound' },
        { id: 'col-bullet', bodyId: 'bullet', shape: 'sphere', radius: 0.25, ccd: true }
      ]
    }
  }),
  makeFixture({
    id: 'deformable-creature-limb',
    name: 'Deformable Creature Limb',
    category: 'softbody',
    seed: 1004,
    expectedProfile: 'balanced',
    referenceMethod: 'XPBD tetrahedral volume + edge distance',
    tolerances: { maxVolumeLossPct: 4, maxInversionCount: 0, maxStretchPct: 8 },
    referenceBudgets: { targetStepMs: 6.0, targetFrameMs: 33.33, maxMemoryMb: 96 },
    sceneOverrides: {
      bodies: [{ id: 'shoulder', name: 'ShoulderAnchor', mode: 'kinematic', mass: 0, position: [0, 2, 0], rotation: [0, 0, 0, 1] }],
      softBodies: [{ id: 'limb-soft', vertexCount: 240, pinned: true, volumePreserve: true, stiffness: 0.85 }]
    }
  }),
  makeFixture({
    id: 'bouncing-soft-object',
    name: 'Bouncing Soft Object',
    category: 'softbody',
    seed: 1005,
    expectedProfile: 'balanced',
    referenceMethod: 'XPBD vs mass-spring baseline',
    tolerances: { maxVolumeLossPct: 3, maxInversionCount: 0, recoveryErrorPct: 5 },
    referenceBudgets: { targetStepMs: 5.0, targetFrameMs: 33.33, maxMemoryMb: 80 },
    sceneOverrides: {
      bodies: [{ id: 'floor', name: 'Floor', mode: 'static', mass: 0, position: [0, 0, 0], rotation: [0, 0, 0, 1] }],
      colliders: [{ id: 'col-floor', bodyId: 'floor', shape: 'box', size: [10, 0.5, 10] }],
      softBodies: [{ id: 'jelly-ball', vertexCount: 162, stiffness: 0.7, damping: 0.05 }]
    }
  }),
  makeFixture({
    id: 'cloth-flag',
    name: 'Cloth Flag',
    category: 'cloth',
    seed: 1006,
    expectedProfile: 'balanced',
    referenceMethod: 'XPBD distance + bend with wind',
    tolerances: { maxStretchPct: 5, selfCollisionPenetrationM: 0.01 },
    referenceBudgets: { targetStepMs: 4.5, targetFrameMs: 33.33, maxMemoryMb: 80 },
    sceneOverrides: {
      bodies: [{ id: 'pole', name: 'FlagPole', mode: 'static', mass: 0, position: [0, 2, 0], rotation: [0, 0, 0, 1] }],
      cloths: [{ id: 'flag', vertexCount: 400, preset: 'cotton', wind: [4, 0, 0.5], pinnedEdge: 'left' }]
    }
  }),
  makeFixture({
    id: 'garment-moving-humanoid',
    name: 'Garment on Moving Humanoid',
    category: 'cloth',
    seed: 1007,
    expectedProfile: 'balanced',
    referenceMethod: 'XPBD cloth vs Gap 3 wardrobe collider',
    tolerances: { maxPenetrationM: 0.015, maxStretchPct: 6, uvPreserved: true },
    referenceBudgets: { targetStepMs: 8.0, targetFrameMs: 33.33, maxMemoryMb: 128 },
    sceneOverrides: {
      bodies: [{ id: 'humanoid-root', name: 'Humanoid', mode: 'kinematic', mass: 0, position: [0, 0, 0], rotation: [0, 0, 0, 1] }],
      cloths: [{ id: 'cloak', vertexCount: 900, preset: 'wool', selfCollision: true, targetCharacterId: 'humanoid-root' }]
    }
  }),
  makeFixture({
    id: 'dam-break',
    name: 'Dam Break',
    category: 'liquid',
    seed: 1008,
    expectedProfile: 'balanced',
    referenceMethod: 'PBF/SPH incompressible reference',
    tolerances: { maxMassLossPct: 2, maxDensityErrorPct: 5 },
    referenceBudgets: { targetStepMs: 12.0, targetFrameMs: 33.33, maxMemoryMb: 256 },
    sceneOverrides: {
      liquids: [{ id: 'dam-water', maxParticles: 3200, viscosity: 0.01, surfaceTension: 0.07, domain: [4, 3, 2] }]
    }
  }),
  makeFixture({
    id: 'viscous-pour',
    name: 'Viscous Pour',
    category: 'liquid',
    seed: 1009,
    expectedProfile: 'balanced',
    referenceMethod: 'SPH XSPH viscosity reference',
    tolerances: { maxMassLossPct: 2, stabilityBlowups: 0 },
    referenceBudgets: { targetStepMs: 11.0, targetFrameMs: 33.33, maxMemoryMb: 224 },
    sceneOverrides: {
      liquids: [{ id: 'honey-pour', maxParticles: 2400, viscosity: 2.5, surfaceTension: 0.12, domain: [2, 3, 2] }]
    }
  }),
  makeFixture({
    id: 'moving-liquid-obstacle',
    name: 'Moving Liquid Obstacle',
    category: 'liquid',
    seed: 1010,
    expectedProfile: 'balanced',
    referenceMethod: 'PBF one-way solid coupling',
    tolerances: { maxMassLossPct: 3, obstaclePenetrationPct: 1 },
    referenceBudgets: { targetStepMs: 12.0, targetFrameMs: 33.33, maxMemoryMb: 256 },
    sceneOverrides: {
      bodies: [{ id: 'paddle', name: 'Paddle', mode: 'kinematic', mass: 0, position: [0, 0.5, 0], rotation: [0, 0, 0, 1] }],
      colliders: [{ id: 'col-paddle', bodyId: 'paddle', shape: 'box', size: [0.4, 1, 1.2] }],
      liquids: [{ id: 'tank-water', maxParticles: 3000, viscosity: 0.01, coupling: 'one-way' }]
    }
  }),
  makeFixture({
    id: 'smoke-plume',
    name: 'Smoke Plume',
    category: 'volume',
    seed: 1011,
    expectedProfile: 'balanced',
    referenceMethod: 'Stable Fluids Eulerian MAC grid',
    tolerances: { boundaryLeakPct: 1, divergenceResidualMax: 0.05 },
    referenceBudgets: { targetStepMs: 9.0, targetFrameMs: 33.33, maxMemoryMb: 192 },
    sceneOverrides: {
      volumes: [{ id: 'smoke-domain', kind: 'smoke', resolution: [32, 48, 32], buoyancy: 1.5, vorticity: 0.4 }]
    }
  }),
  makeFixture({
    id: 'fire-smoke-room',
    name: 'Fire & Smoke in a Room',
    category: 'volume',
    seed: 1012,
    expectedProfile: 'balanced',
    referenceMethod: 'Combustion fuel-temperature Eulerian grid',
    tolerances: { boundaryLeakPct: 1, tempRangeClamped: true },
    referenceBudgets: { targetStepMs: 11.0, targetFrameMs: 33.33, maxMemoryMb: 256 },
    sceneOverrides: {
      bodies: [{ id: 'room-walls', name: 'RoomShell', mode: 'static', mass: 0, position: [0, 0, 0], rotation: [0, 0, 0, 1] }],
      colliders: [{ id: 'col-room', bodyId: 'room-walls', shape: 'triangleMesh' }],
      volumes: [{ id: 'fire-domain', kind: 'fire', resolution: [32, 32, 32], combustion: true, cooling: 0.15 }]
    }
  }),
  makeFixture({
    id: 'fractured-wall',
    name: 'Fractured Wall',
    category: 'fracture',
    seed: 1013,
    expectedProfile: 'balanced',
    referenceMethod: 'Seeded Voronoi fracture + fragment budget',
    tolerances: { maxMassLossPct: 1, maxFragmentOverflow: 0 },
    referenceBudgets: { targetStepMs: 6.0, targetFrameMs: 33.33, maxMemoryMb: 128 },
    sceneOverrides: {
      bodies: [
        { id: 'wall', name: 'BrickWall', mode: 'static', mass: 0, position: [0, 1.5, 0], rotation: [0, 0, 0, 1] },
        { id: 'wrecking-ball', name: 'WreckingBall', mode: 'dynamic', mass: 120, position: [0, 1.5, -5], rotation: [0, 0, 0, 1] }
      ],
      fractures: [{ id: 'wall-frac', targetId: 'wall', seed: 1013, fragmentCount: 36, breakThreshold: 80 }]
    }
  }),
  makeFixture({
    id: 'breakable-bridge',
    name: 'Breakable Bridge',
    category: 'fracture',
    seed: 1014,
    expectedProfile: 'balanced',
    referenceMethod: 'Breakable plank bonds + progressive failure',
    tolerances: { deterministicBreakOrder: true, maxConstraintResidualM: 0.03 },
    referenceBudgets: { targetStepMs: 5.0, targetFrameMs: 33.33, maxMemoryMb: 96 },
    sceneOverrides: {
      bodies: Array.from({ length: 8 }, (_, i) => ({
        id: `plank-${i}`, name: `Plank ${i}`, mode: i === 0 || i === 7 ? 'static' : 'dynamic',
        mass: i === 0 || i === 7 ? 0 : 12, position: [i * 1.1, 2, 0], rotation: [0, 0, 0, 1]
      })),
      constraints: Array.from({ length: 7 }, (_, i) => ({
        id: `bond-${i}`, kind: 'fixed', bodyA: `plank-${i}`, bodyB: `plank-${i + 1}`, breakForce: 150
      })),
      fractures: [{ id: 'bridge-frac', targetId: 'plank-3', seed: 1014, fragmentCount: 16, breakThreshold: 150 }]
    }
  }),
  makeFixture({
    id: 'suspension-vehicle',
    name: 'Suspension Vehicle',
    category: 'vehicle',
    seed: 1015,
    expectedProfile: 'balanced',
    referenceMethod: '4-wheel raycast suspension + slip traction',
    tolerances: { maxRolloverDeg: 35, slopeClimbDeg: 20, brakeStopDistM: 12 },
    referenceBudgets: { targetStepMs: 3.0, targetFrameMs: 16.67, maxMemoryMb: 80 },
    sceneOverrides: {
      bodies: [{ id: 'chassis', name: 'Chassis', mode: 'dynamic', mass: 1200, position: [0, 1, 0], rotation: [0, 0, 0, 1] }],
      vehicles: [{ id: 'buggy', chassisId: 'chassis', wheels: ['fl', 'fr', 'rl', 'rr'], suspensionStiffness: 35000 }]
    }
  }),
  makeFixture({
    id: 'humanoid-ragdoll',
    name: 'Humanoid Ragdoll',
    category: 'ragdoll',
    seed: 1016,
    expectedProfile: 'balanced',
    referenceMethod: '15-bone R15-style coneTwist ragdoll',
    tolerances: { maxJointLimitErrorRad: 0.05, bindPosePreserved: true },
    referenceBudgets: { targetStepMs: 3.5, targetFrameMs: 16.67, maxMemoryMb: 80 },
    sceneOverrides: {
      ragdolls: [{ id: 'hero-ragdoll', boneCount: 15, preset: 'r15', massKg: 70 }]
    }
  }),
  makeFixture({
    id: 'multi-limb-creature-ragdoll',
    name: 'Multi-Limb Creature Ragdoll',
    category: 'ragdoll',
    seed: 1017,
    expectedProfile: 'balanced',
    referenceMethod: '28-bone spider/horror creature ragdoll',
    tolerances: { maxJointLimitErrorRad: 0.06, selfCollisionFiltered: true },
    referenceBudgets: { targetStepMs: 5.0, targetFrameMs: 33.33, maxMemoryMb: 96 },
    sceneOverrides: {
      ragdolls: [{ id: 'spider-ragdoll', boneCount: 28, preset: 'multi-limb', massKg: 110 }]
    }
  }),
  makeFixture({
    id: 'animated-to-physics-transition',
    name: 'Animated-to-Physics Transition',
    category: 'ragdoll',
    seed: 1018,
    expectedProfile: 'balanced',
    referenceMethod: 'Gap 6 single-writer pose handoff',
    tolerances: { positionContinuityM: 0.02, quatContinuityDotMin: 0.99, competingWriters: 0 },
    referenceBudgets: { targetStepMs: 3.5, targetFrameMs: 16.67, maxMemoryMb: 80 },
    sceneOverrides: {
      ragdolls: [{ id: 'blend-ragdoll', boneCount: 15, handoffMode: 'blend', blendSec: 0.25 }],
      bakeTargets: [{ id: 'blend-track', targetKind: 'skeleton', writer: 'blended' }]
    }
  }),
  makeFixture({
    id: 'mixed-horror-scene',
    name: 'Mixed Horror Scene',
    category: 'mixed',
    seed: 1019,
    expectedProfile: 'high',
    referenceMethod: 'Combined rigid + cloth + fracture + volume + ragdoll',
    tolerances: { maxPenetrationM: 0.03, maxMassLossPct: 3, droppedStepsMax: 2 },
    referenceBudgets: { targetStepMs: 14.0, targetFrameMs: 33.33, maxMemoryMb: 512 },
    sceneOverrides: {
      ...makeCrateStack(),
      cloths: [{ id: 'shroud', vertexCount: 600, preset: 'silk' }],
      volumes: [{ id: 'mist', kind: 'smoke', resolution: [32, 32, 32] }],
      fractures: [{ id: 'door-shatter', targetId: 'crate-0', seed: 1019, fragmentCount: 24 }],
      ragdolls: [{ id: 'monster-ragdoll', boneCount: 20, massKg: 95 }]
    }
  }),
  makeFixture({
    id: 'baked-cinematic',
    name: 'Baked Cinematic',
    category: 'baking',
    seed: 1020,
    expectedProfile: 'offline-bake',
    referenceMethod: 'Offline high-quality sim → object/vertex-cache/mesh-sequence/flipbook',
    tolerances: { maxBakeErrorM: 0.01, maxQuatErrorDeg: 0.5, topologySafe: true },
    referenceBudgets: { targetStepMs: 120.0, targetFrameMs: 250.0, maxMemoryMb: 1536 },
    sceneOverrides: {
      ...makeCrateStack(),
      liquids: [{ id: 'cine-splash', maxParticles: 20000, viscosity: 0.01 }],
      volumes: [{ id: 'cine-fire', kind: 'fire', resolution: [64, 64, 64] }],
      fractures: [{ id: 'cine-wall', targetId: 'crate-2', seed: 1020, fragmentCount: 64 }],
      bakeTargets: [
        { id: 'crates-bake', targetKind: 'object' },
        { id: 'splash-bake', targetKind: 'mesh-sequence', topologyChanging: true },
        { id: 'fire-bake', targetKind: 'flipbook', topologyChanging: true }
      ]
    }
  })
]);

export function getBenchmarkFixture(id) {
  return GAP7_BENCHMARK_FIXTURES.find((f) => f.id === id) ?? null;
}

export function validateBenchmarkFixture(fixture) {
  if (!fixture || typeof fixture !== 'object') return false;
  const expectedHash = computeFixtureHash({ id: fixture.id, seed: fixture.seed, scene: fixture.scene });
  if (fixture.assetHash !== expectedHash) return false;
  return validatePhysicsScene(fixture.scene).ok;
}
