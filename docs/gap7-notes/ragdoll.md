# Sculta Gap 7 — Ragdoll Physics Notes (G7.27, G7.28)

**Owned module:** `app/src/main/assets/js/ragdoll-core.mjs`  
**Tests:** `tests/gap7-ragdoll.test.mjs`  
**Branch:** `gap7-ragdoll`

## Scope

- **G7.27 — Ragdoll generation from skeletons:** Converts any Gap 5 rig into a validated `sculta.ragdoll` v1 descriptor with rigid bodies, fitted `capsule`/`box` colliders, normalized anatomical mass distribution, diagonal inertia tensors, parent-child `coneTwist`/`hinge` joint limits, and adjacent-bone collision filters. Preserves stable bone IDs, `parentId` links, and bind/rest TRS transforms verbatim.
- **G7.28 — Animated-to-ragdoll transitions & Gap 6 adapter:** Provides an explicit single-transform-writer state machine (`animation` → `blending` → `simulation` → `recovering` → `animation`), pose matching from consecutive world poses, backward-Euler stabilized PD active-ragdoll drives, slerp pose blending, a mock Gap 6 timeline adapter (`createTimelineAdapter`), pure snapshot/restore for undo/redo, and baked skeletal output compliant with `sculta.physics-bake` v1 (`targetKind: 'skeleton'`, `topologyChanging: false`).

## Open-source research (≥3 sources)

| Source | License | URL | Design patterns referenced |
|---|---|---|---|
| **Jolt Physics (`Ragdoll` / `RagdollSettings`)** | MIT | https://github.com/jrouwe/JoltPhysics · https://github.com/jrouwe/JoltPhysics.js | Skeleton-indexed rigid-body arrays (`RagdollSettings`), parent-child constraint frames, explicit `GroupFilter` / pair exclusion tables for adjacent bones, and separating authored ragdoll definitions from runtime `Ragdoll` instances. Already bundled in Sculta via `jolt-physics@^1.1.2`. |
| **Godot Engine (`PhysicalBone3D` / `PhysicalBoneSimulator3D`)** | MIT | https://github.com/godotengine/godot | Clear separation between skeleton hierarchy and physical bone simulator (`PhysicalBoneSimulator3D` introduced in 4.3), `influence` / blend-weight handoff between clip animation and physics, and driving active ragdolls through the simulator rather than mutating bone transforms directly from two writers. |
| **Bullet Physics (`btConeTwistConstraint`)** | zlib | https://github.com/bulletphysics/bullet3 | Swing-twist decomposition separating axial twist (`twistSpan`) from cone swing (`swingSpan1`, `swingSpan2`) for multi-DOF biological joints (shoulders, hips, spine, neck, wings, tails), paired with 1-DOF hinge limits for knees, elbows, and spider femurs. |
| **ozz-animation (`Skeleton`, `LocalToModelJob`)** | MIT | https://github.com/guillaumeblanc/ozz-animation | Parent-local TRS storage for sampling/blending and explicit local-to-model FK traversal (`localPoseToWorldPose` / `worldPoseToLocalPose`), guaranteeing hemisphere-continuous quaternion tracks for blending and baking. |

No third-party source code was copied; all math and validation live in clean ES modules reusing Sculta's `physics-contract.mjs` and `rig-contract.mjs`.

## Single-transform-writer contract

| State | Active writer (`getBoneWriterOwnership`) | `blendWeight` | Allowed next states |
|---|---|---|---|
| `animation` | `'animation'` | `0` | `blending`, `simulation` |
| `blending` | `'blended'` | `(0, 1)` | `simulation`, `recovering`, `animation` |
| `simulation` | `'simulation'` | `1` | `recovering`, `animation` |
| `recovering` | `'blended'` | `(0, 1)` | `animation`, `simulation`, `blending` |

`assertSingleTransformWriter(ownershipMap, boneIds)` runs on every controller step and rejects arrays or invalid writer strings, preventing simultaneous `'animation'` and `'simulation'` writes on any bone.

## Numerical stability note (PD active ragdoll)

Initial active-ragdoll testing with explicit Euler (`omega += torque / I * dt`) overshot on light spine segments (`pdStiffness = 180`, `inertia ≈ 0.08`). `defaultSimStep` now uses backward-Euler stabilization:

```text
denom = inertia + kd * dt + kp * dt^2
omega += (torque * dt) / denom
```

Combined with `maxTorque` clamping and shortest-arc quaternion error (`q_err = q_target * conj(q_current)`, negated if `w < 0`), light bones (spider legs, wings, tail tips) remain stable and track target orientation smoothly without oscillation.

## Multi-creature ragdoll metrics (`totalMass = 70`, `seed = 1337`)

| Creature | Bodies | Joints | `coneTwist` | `hinge` | Capsules | Boxes | Excluded pairs | Total mass |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `organicHumanoidA` | 17 | 16 | 12 | 4 | 12 | 5 | 16 | 70.00 |
| `organicHumanoidB` | 17 | 16 | 12 | 4 | 12 | 5 | 16 | 70.00 |
| `quadruped` | 19 | 18 | 14 | 4 | 14 | 5 | 18 | 70.00 |
| `spider` | 26 | 25 | 17 | 8 | 16 | 10 | 31 | 70.00 |
| `sixArmedMonster` | 26 | 25 | 19 | 6 | 17 | 9 | 26 | 70.00 |
| `wingedTailedCreature` | 15 | 14 | 14 | 0 | 14 | 1 | 14 | 70.00 |

## Verification

- `node --check app/src/main/assets/js/ragdoll-core.mjs` — pass
- `node --check tests/gap7-ragdoll.test.mjs` — pass
- `node --test tests/gap7-ragdoll*.test.mjs` — **10 / 10 pass**, 0 fail, 0 skipped (~644 ms)

## Limitations & integration notes

- `createRagdollController` includes a deterministic fallback simulation step (gravity, floor contact, friction, restitution, PBD distance projection, backward-Euler PD drive) for Node tests and previews; callers can inject a Jolt WASM `simStep` callback during central integration (`G7.31`).
- Physical Android performance benchmarking (Tecno Spark 10 Pro) and Roblox Studio import verification remain open for coordinator acceptance (`G7.35`).
