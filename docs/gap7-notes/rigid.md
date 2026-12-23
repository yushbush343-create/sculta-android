# Gap 7 Rigid-Body Notes (G7.02, G7.04, G7.06)

## G7.02 — Engine Comparison & Selection

### Candidate rigid-body engines

| Engine | Version | License | WASM / Binary Size | Memory / Runtime | Stability & Features | Commercial / Roblox Export Status |
|---|---|---|---|---|---|---|
| **Jolt Physics** (`jolt-physics`) | `1.1.2` (already bundled) | MIT | `2,027,832 B` (single-thread `.wasm`), `2,469,718 B` (multithread `.wasm`) | Deterministic fixed-step heap, low GC, native island sleeping | Production AAA (Horizon Forbidden West, Godot Jolt); 7 constraint types, CCD, convex hull, compound, static triangle mesh, soft-body/vehicle support | MIT permits commercial use and redistribution. Roblox does not import live Jolt scenes; baked transforms/keyframes export normally. |
| **Rapier** (`@dimforge/rapier3d`) | `0.14.x` (not installed) | Apache-2.0 | ~1.5–2.2 MB WASM (varies by `compat` / `simd` build) | Good, Rust/WASM arena; optional deterministic cross-platform feature | Strong impulse solver, CCD, joints, sensors, character controller, good TS API | Apache-2.0 permits commercial use with attribution/NOTICE. No native Roblox live physics import; bake required. |
| **Bullet / Ammo.js** (`ammo.js`) | Bullet `2.82`/3.x (Emscripten) | zlib | ~1.5–2.1 MB WASM / ~650 KB asm.js | Higher JS-WASM glue overhead; manual `destroy()` required | Mature broad feature set (BT shapes, soft body, vehicles), older Emscripten builds are less maintained and harder to tree-shake | zlib permits commercial use. No native Roblox live physics import; bake required. |
| **PhysX** (`physx-js-webidl`) | `5.x` (NVIDIA) | BSD-3-Clause | ~3–5 MB+ WASM | Larger binary & init footprint; best tuned for native desktop/GPU | Industry-standard solver, articulation/ragdoll/vehicle/cloth stacks, GPU acceleration unavailable in mobile WebView | BSD-3-Clause permits commercial use. No native Roblox live physics import; bake required. |

### Benchmark: Jolt Physics 1.1.2 vs Pure-JS Impulse Baseline

Run via `node --test tests/gap7-rigid-bench.test.mjs` on Node `v22.23.5` (single-thread `jolt-physics/wasm-compat` vs `physics-world.mjs`):

| Fixture | Jolt 1.1.2 (ms) | Pure-JS Baseline (ms) | Speedup (Jolt) | Accuracy / Drift |
|---|---:|---:|---:|---|
| Falling (20 boxes × 180 steps = 3 s) | `43.76` | `174.76` | `4.0×` | Jolt `y=0.4866`, JS `y=0.4986` (target `0.5000`) |
| Stacking (5-box stack × 300 steps = 5 s) | `3.01` | `29.09` | `9.7×` | Jolt `top=4.4969`, JS `top=4.4907` (target `4.5000`) |
| Momentum conservation (2 elastic spheres × 240 steps, 0 g) | `2.19` | `4.26` | `1.9×` | Jolt drift `4.77e-7` (f32), JS drift `1.07e-14` (f64) |

Note: Pure-JS baseline runs in IEEE-754 float64, which explains its lower momentum drift; Jolt runs in float32 inside WASM and is 2–10× faster on multi-body fixtures.

### Decision

- **Primary backend: Jolt Physics `1.1.2`** — already installed and verified in `merged-gap1-5` (`physics-core.mjs`), MIT licensed, smallest incremental bundle cost (0 B added dependency), strong stacking/sleeping stability, and 2–10× faster than JS on multi-body scenes.
- **Headless fallback / reference: pure-JS impulse solver (`physics-world.mjs`)** — zero WASM startup latency, exact float64 determinism, full snapshot/restore/reset of solver state (including warm-start impulses and RNG draw count), and pure `(doc, args) => okResult/failResult` scene editing without touching `physics-core.mjs`.

## G7.04 — Multi-Object Rigid Bodies (`physics-world.mjs`)

- Supports `static`, `kinematic`, and `dynamic` modes with validation of `mass`, `inertia` (auto-derived solid box/sphere principal moments or explicit override), `gravityScale`, `linearDamping`, `angularDamping`, `friction`, `restitution`, `group`/`mask` collision filtering, and `allowSleep`.
- Deterministic stepping via `advanceFixedSteps` and `createSeededRng` from `physics-contract.mjs`.
- Solver uses deterministic ID-sorted broadphase, warm-started sequential impulses with symmetric Gauss-Seidel sweeps (bottom-up then top-down), multi-pass mass-weighted position correction (`slop = 0.001 m`), and **island-aware sleeping** (connected contact components sleep together so lower bodies never sleep out from under awake stacks).
- Exact `snapshot()`, `restore()`, and `reset()` including warm-start impulses, accumulator, step count, and PRNG draw index.
- Pure scene edit ops (`addRigidBody`, `updateRigidBody`, `removeRigidBody`, `worldFromScene`) reject `NaN`/`Infinity`, invalid ranges, duplicate/missing IDs, and mode changes to `dynamic`/`kinematic` when a body owns a concave `triangleMesh` collider.
- Verified with `physics-core.mjs` preserved intact.

## G7.06 — Collider Editing (`physics-colliders.mjs`)

- Supports all 7 `COLLIDER_SHAPES`: `box`, `sphere`, `capsule`, `cylinder`, `convexHull`, `compound`, and static `triangleMesh`.
- Rejects `NaN`/`Infinity`, degenerate (coplanar/collinear) convex hulls, out-of-range triangle indices, invalid offsets/rotations, nested compound overflow, and **explicitly rejects concave `triangleMesh` colliders on `dynamic` or `kinematic` bodies** (including nested inside a `compound`) with `makePhysicsIssue('COLLIDER_DYNAMIC_CONCAVE', 'error', ...)`.
- Collision `layer`/`mask` (32-bit unsigned symmetric bitmask check via `canCollide`), `sensor`/trigger flag, and `ccd` flag.
- `reportContacts` emits deterministic sorted pairs (`contact` vs `trigger`, same-body self-contacts skipped) and `enter`/`stay`/`exit` events.
- `ccdSweepCheck` performs a swept sphere-vs-expanded-bounds check returning `{ hit, t, point, collider, tunneling }` while respecting layers and ignoring sensors.
- Pure edit ops: `addCollider`, `updateCollider`, `removeCollider`, `setColliderFilter`, `validateCollider`, `validateColliders`, `hasConcaveCollider`.

## Limitations

- `physics-world.mjs` narrowphase is optimized for `box` and `sphere` shapes (boxes use rotated-box world bounds; spheres spin from friction). Use Jolt (`physics-core.mjs`) for arbitrary rotated box-box contacts, capsules, cylinders, convex hulls, and constraints.
- Roblox export uses baked animations/keyframes; live simulation and collider editing are not natively imported by Roblox Studio.
- No physical Android device (Tecno Spark 10 Pro) telemetry was run for these benchmarks; timings above are Node `v22.23.5` desktop CPU measurements.
