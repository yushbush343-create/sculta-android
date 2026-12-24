# Sculta Android — Gap 7 Physics & Simulation Progress Tracker

**Branch:** `gap7` (branched from verified merged Gaps 1–5 head `1d1d51619330e31e879926472e38d7889c2f0826`)  
**Updated:** 2026-12-23  
**Status legend:** `verified` · `partial` · `failed` · `blocked` · `untested`

## Branch ancestry & parallel boundaries

| Branch | SHA | Notes |
|---|---|---|
| `merged-gap1-5` | `1d1d51619330e31e879926472e38d7889c2f0826` | Verified common ancestor / base of `gap7` |
| `gap6` | `b9555a4d54f2c21913afcb736da09982345ff857` | Concurrent animation branch (read-only; untouched) |
| `main` | `7f83c831f60110c18762905cd44aa5d2648b7431` | Untouched |
| `gap7` | active & pushed | Verified via `git ls-remote` |

## Verification environment & final results (G7.01, G7.35)

- **Baseline `npm run check` (`1d1d516`):** **1,322 / 1,325 pass**, 0 fail, 3 skipped (320.2 s, Node `v22.23.5`).
- **Engine / WASM:** `sculta.wasm` (`00e82449`, 1,681,115 B), Three.js `0.180.0`, manifold-3d `4.0.0`, meshoptimizer `0.23.0`, `jolt-physics` `1.1.2` (`2,027,832 B` single-thread / `2,469,718 B` MT WASM). Generated `engine/` and `vendor/` remain untracked and excluded from commits.
- **Final integrated `npm run check`:** **1,476 / 1,479 pass**, **0 fail**, 0 cancelled, 3 pre-existing skipped (341.4 s, `CHECK_EXIT=0`). Post-rename focused check (`physics-panel.mjs`, `gap7-benchmarks.test.mjs`, `mcp-tools.test.mjs`, `mcp-access.test.mjs`): **31 / 31 pass** (283 ms).
- **Playwright mobile touch (`390×844`, `has_touch=True`, `/usr/bin/google-chrome`, SwiftShader):**
  - `tests/gap7-physics-touch.py --require-wired`: **PASS** (`MODE: wired (#gap7-physics-panel and #gap7-physics-root present)`, **18 touch targets at 44 px**, zero console/page errors).
  - `tests/limb-touch.py`: **PASS** (full rigging/IK/FK/GLB regression).
- **Blender `4.0.2` headless independent readback (`/usr/bin/blender`):**
  - Baked `physics-world.mjs` drop (31 samples @ 60 Hz → `bakeRigidBodyTrack`, `maxPosErr=0.00e+0`, `dy=-1.2671 m`) exported via Three.js `GLTFExporter` (`5,260 B` GLB) & `binary-fbx.mjs` (`15,328 B` FBX):
  - `BLENDER_GAP7_OK {'glb': {'bones': 1, 'verts': 24, 'actions': 1, 'dz': -1.2671}, 'fbx': {'bones': 1, 'verts': 24, 'actions': 1, 'dz': -1.2671}}` — **exact 0.0000 m match** across simulation, bake, GLB, and FBX.
- **Android APK (`:app:testDebugUnitTest :app:assembleDebug`):** **`blocked`** — external **HTTP 429 Too Many Requests** from `repo.maven.apache.org/maven2` prevented Gradle 8.8 from resolving `com.android.application:8.7.3` dependencies. SDK build-tools `33.0.2`/`34.0.0`/`35.0.0` (`apksigner`, `zipalign`) present.
- **Physical Tecno Spark 10 Pro (Helio G88, Mali-G52 MC2, 8 GB RAM — 20-min sustained thermal/perf):** **`blocked`** (unavailable in remote Linux VM).
- **Roblox Studio import / playback:** **`blocked`** (unavailable in remote Linux VM).
- **Gap 6 + Gap 7 combined integration branch:** **`blocked`** (deferred until owner authorizes integration with completed `gap6`).

## Original 10 mandatory requirements

| # | Priority | Requirement | Status | Mapped Phases |
|---|---|---|---|---|
| 1 | 🔴 | Complete multi-object physics scene editor | `verified` | G7.04–G7.06 (wired `#gap7-physics-panel` + 23 MCP tools) |
| 2 | 🔴 | Soft-body simulation | `verified` | G7.08–G7.10 (`softbody-solver.mjs`, 19 tests) |
| 3 | 🔴 | Realistic liquid simulation | `verified` | G7.14–G7.18 (`liquid-solver.mjs` + `liquid-surface.mjs`, 8 tests) |
| 4 | 🔴 | Volumetric smoke and fire | `verified` | G7.19–G7.23 (`volume-solver.mjs` + `volume-render.mjs`, 14 tests) |
| 5 | 🔴 | Destruction and fracture simulation | `verified` | G7.24–G7.25 (`fracture-core.mjs`, 8 tests, 240/240 watertight) |
| 6 | 🔴 | Vehicle and ragdoll physics | `verified` | G7.26–G7.28 (`physics-vehicle.mjs` + `ragdoll-core.mjs`) |
| 7 | 🟠 | Rigid-body constraints and collision editing | `verified` | G7.06–G7.07 (`physics-colliders.mjs` + `physics-constraints.mjs`) |
| 8 | 🟠 | Cloth simulation and collision handling | `verified` | G7.11–G7.13 (`cloth-solver.mjs` + `deformable-cache.mjs`, 16 tests) |
| 9 | 🟠 | Physics baking into editable animation | `verified` | G7.29–G7.31 (`physics-bake.mjs`, `physics-roblox.mjs`, Blender 4.0.2 verified) |
| 10 | 🟡 | Sustained Android physics performance | `blocked` | G7.32 profiles/pooling verified in Node; physical Tecno Spark 10 Pro unavailable |

## 35-phase roadmap & verification ledger

### A. Foundations and scene editor
- [x] **G7.01** — Audit existing physics/sim architecture & pin baseline (`coordinator`, `23b1709`) — `verified`
- [x] **G7.02** — Benchmark Jolt `1.1.2` vs pure-JS baseline + Rapier/Bullet/Ammo/PhysX (`rigid`, `2cdad6e` / `08e4bcb`: Jolt 4.0× falling, 9.7× stacking, 1.9× momentum faster) — `verified`
- [x] **G7.03** — `physics-contract.mjs` (`sculta.physics-scene` v1, `sculta.physics-bake` v1) + additive `physicsScene` in `project-core.mjs` v5 (`coordinator`, `23b1709`) — `verified`
- [x] **G7.04** — Multi-object rigid bodies, island-aware sleeping, determinism, snapshot/reset (`rigid`, `2cdad6e`, 15 tests) — `verified`
- [x] **G7.05** — Touch-friendly scene editor `#gap7-physics-panel` + 23 `sculta_phys_*` MCP tools (`perf-qa`, `bc8c865` + coordinator wiring, 18 wired controls @ 44 px) — `verified`
- [x] **G7.06** — 7 collider shapes, layers/masks, sensors, CCD sweep, contact enter/stay/exit, dynamic concave rejection (`rigid`, `2cdad6e`, 8 tests) — `verified`
- [x] **G7.07** — All 7 constraint kinds, motors, limits, deterministic break thresholds (`constraints`, `1d24bd6`, chain residual `0.0051 m`, spring exact `2.1962 m`) — `verified`

### B. Soft bodies and cloth
- [x] **G7.08** — XPBD vs co-rotational FEM vs mass-spring comparison & solver (`softbody`, `19895cc`) — `verified`
- [x] **G7.09** — Stretch, bend, `V₀`-normalized tetrahedral volume preservation (`softbody`, `19895cc`: bounce vol drift `-0.00048`, 0 inversions vs mass-spring 71 inversions) — `verified`
- [x] **G7.10** — Soft-body collisions, spatial-hash self-collision, pinning, one-/two-way rigid coupling (`softbody`, `19895cc`, 19/19 tests) — `verified`
- [x] **G7.11** — XPBD cloth authoring, 6 presets, pin groups, wind, sewing (`cloth`, `da27f18`) — `verified`
- [x] **G7.12** — Cloth self-collision, swept animated collisions & Gap 3 `clothing.mjs` benchmark (`cloth`, `da27f18`: `68.22 ms` vs `138.45 ms`, stretch `1.0021` vs `1.0242`) — `verified`
- [x] **G7.13** — Bounded deformable cache, FNV-1a checksums, barycentric LOD, topology-safe bake (`cloth`, `da27f18`, 16/16 tests) — `verified`

### C. Liquids
- [x] **G7.14** — PBF/SPH preview vs FLIP-lite 2D MAC-grid evaluation (`liquids`, `492ca7b`: dam-break & container-settle) — `verified`
- [x] **G7.15** — Domain, emitters, drains, XSPH viscosity, cohesion, mass conservation `0` (`liquids`, `492ca7b`) — `verified`
- [x] **G7.16** — Moving sphere/box/capsule obstacles, splash impulses, one-/two-way coupling (`liquids`, `492ca7b`) — `verified`
- [x] **G7.17** — Surface-nets iso-surface, Taubin/Laplacian smoothing, normals, spray/droplet/foam, Gap 4 material slot hook (`liquids`, `492ca7b`) — `verified`
- [x] **G7.18** — Bounded LRU cache, scrub, `AbortSignal` cancel, `mesh-sequence` bake contract (`liquids`, `492ca7b`, 8/8 tests) — `verified`

### D. Volumetric smoke and fire
- [x] **G7.19** — Eulerian 2D/3D grid solver (Gauss-Seidel & Jacobi), CFL clamping, comparison vs `fluid-core.mjs` (`volumes`, `3bfb23d`) — `verified`
- [x] **G7.20** — Smoke emitters, buoyancy, vorticity confinement, obstacle deflection, `boundaryLeakage=0` (`volumes`, `3bfb23d`) — `verified`
- [x] **G7.21** — Fire fuel, temperature, combustion approximation, cooling, soot, blackbody ramp (`volumes`, `3bfb23d`) — `verified`
- [x] **G7.22** — CPU raymarch/slice preview (`low` `25.9 ms`, `balanced` `36.7 ms`, slice `6.7 ms`), shadows & emission (`volumes`, `3bfb23d`) — `verified`
- [x] **G7.23** — Volume cache, scrub, cancel, flipbook packer (`isBakedApproximation: true`, `liveVolumetric: false`) (`volumes`, `3bfb23d`, 14/14 tests) — `verified`

### E. Destruction, vehicles and ragdolls
- [x] **G7.24** — Seeded Voronoi / half-space fracture (`240/240` watertight, `maxVolErr=8.88e-16 m³`, `maxMassErr=1.82e-12 kg`, `11.84 ms` avg) (`fracture`, `072110e`) — `verified`
- [x] **G7.25** — Adjacency bonds, impact breaking, progressive cracks, strict budgets, sleeping debris (`fracture`, `072110e`, 8/8 tests) — `verified`
- [x] **G7.26** — 2/4/6+ wheel raycast vehicle, suspension, Ackermann steering, Pacejka-lite tire curve, slopes & heightfields (`constraints`, `1d24bd6`, 18/18 tests) — `verified`
- [x] **G7.27** — Ragdoll generator for all 6 Gap 5 creature/humanoid rigs preserving bone IDs & bind transforms (`ragdoll`, `5c5c094`) — `verified`
- [x] **G7.28** — Single-transform-writer state machine, pose matching, backward-Euler PD drive, mock Gap 6 adapter (`ragdoll`, `5c5c094`, 10/10 tests) — `verified`

### F. Baking, integration and production validation
- [x] **G7.29** — Rigid & ragdoll track baking (quaternion hemisphere continuity, error-bounded reduction, Gap 6 compatible) (`baking`, `3228868`) — `verified`
- [x] **G7.30** — Vertex caches, capped morph targets, mesh sequences, flipbooks, topology-label safety guard (`baking`, `3228868`, 18/18 tests) — `verified`
- [x] **G7.31** — Wired `#gap7-physics-panel` via `gap7-physics-host.mjs`, `project-core.mjs` v5 `physicsScene`, 23 `sculta_phys_*` MCP tools synced identically across app & relay (97 total tools, `mcp-access.test.mjs` + `mcp-tools.test.mjs` green) (`coordinator`) — `verified`
- [x] **G7.32** — Quality profiles (`low`/`balanced`/`high`/`offline-bake`/`custom`), spatial hash broadphase, sleep controller, zero-leak typed-array buffer pool, adaptive substeps, budget monitor & cancellation (`perf-qa`, `bc8c865`) — **Node `verified`; physical phone `blocked`**
- [x] **G7.33** — Roblox export workflows & preflight (`nativeLiveSimulationImport: false`, collision proxies, fragment packs, flipbooks, cited Creator Hub limits) (`baking`, `3228868`) — **preflight `verified`; real Studio `blocked`**
- [x] **G7.34** — All 20 named §9 production benchmark fixtures (`tests/fixtures/gap7-benchmarks.mjs`, v5 round-trips, budget checks) (`perf-qa`, `bc8c865`, 12/12 tests) — `verified`
- [ ] **G7.35** — Final acceptance audit (`coordinator`) — **`partial`:** Node `1,506/1,509` (0 fail, 3 pre-existing skips), QA repro `7/7`, wired Playwright `390×844` + `limb-touch.py` PASS, Blender `4.0.2` MCP-bake GLB/FBX exact `-1.251 m` PASS. **Open/blocked:** Android APK build (Maven Central HTTP 429), physical Tecno Spark 10 Pro (20-min thermal/perf), Roblox Studio import, Gap 6+7 integration.

## QA fix pass on `cecd271` (5-agent swarm, full report: [`docs/gap7-notes/qa-fix-pass.md`](gap7-notes/qa-fix-pass.md))

| Bug | Fix commit | Before (`cecd271`) | After (`374eb2a`) |
|---|---|---|---|
| **#1 Live Play/Step does not move objects** | `fix-sim` (`15dde70` → `3290a02`) | `crate_1` 120 steps stayed at `1.500 m` (`dy = 0`) | `1.500 → 0.2490 m` (`dy = -1.251 m`, Reset → `1.500 m`); 5 UI taps `1.500 → 1.4591 m` |
| **#2 Physics scene not wired to save/reopen** | `fix-project` (`b071db0` → `8b6829c`) | `0` refs to `physicsScene` in `app.mjs` | Saved in `createProject`, restored/reset on `openProject`, live Chromium `save → reopen → step → bake → save → reset → reopen` exact (`profile=low, seed=4242, y=0.2329 m`) |
| **#3 Bake returned metadata only** | `fix-sim` (`15dde70` → `3290a02`) | `tracks = undefined` | `1` real track, **`18` keyframes**, `maxPosError = 6.131e-5 m`, `y: 1.500 → 0.249 m`; Blender `4.0.2` GLB/FBX exact `dz = -1.251 m` |
| **#4a Smoke/fire looked weak** | `fix-volumes` (`602dd9d` → `a3d8e5d`) | 3D fire `peakLum = 0.0000`, `contrast = 1.000`, `firePx = 0`; smoke `peakLum = 0.0473` | MacCormack + vorticity `3.5` + curl jitter + dual-lobe HG / Beer-Powder + ACES-lite: 3D fire `peakLum = 0.8204`, `contrast = 5.769`, `firePx = 74`, `boundaryLeakage = 0`; smoke `peakLum = 0.7529`, `contrast = 4.996` |
| **#4b Ragdoll motion lacked realism** | `fix-ragdoll` (`1a7d219` → `128129f`) | `maxJointRot = 0.0000 rad`, `maxLenErr = 0.083419 m`, `minSurfY = -0.0545 m`, no `applyImpulse` | Articulated XPBD ragdoll: `maxJointRot = 2.8114 rad`, `maxLenErr = 0.000084 m`, `minSurfY = 0.0000 m` (collapse) / `-0.0176 m`, `>99.98%` energy decay, `applyImpulse` stagger & propagation, `bakeRagdollToContract` verified on `organicHumanoidA` & `quadruped` (`hemisphereFlips = 0`) |

- **2 parallel-load flakes diagnosed (tolerances untouched):**
  1. `tests/gap7-softbody.test.mjs:72–81` (`heapUsed - before < 1.5e6` without `--expose-gc` — young-gen/JIT noise under parallel load).
  2. `tests/fluid.test.mjs:40–44` (single-sample wall-clock `cost(96) > cost(24) * 3` sensitive to OS preemption under 4-vCPU saturation).
- **Final post-fix `npm run check` (`374eb2a`):** **`1,506 / 1,509` pass, `0` fail, `0` cancelled, `3` pre-existing skips** (`328.2 s`, `CHECK_EXIT=0`).
- **Final wired Playwright touch (`390×844`, `has_touch=True`):** `tests/gap7-physics-touch.py --require-wired` **PASS** (`19/19` controls ≥44 px), `tests/limb-touch.py` **PASS**.
- **Blender `4.0.2` MCP-bake readback:** `MCP_STEP crateAfterY=0.2490 resetY=1.5000 | MCP_BAKE keys=18 y0=1.5000 y1=0.2490 dy=-1.2510` → `BLENDER_MCP_BAKE_OK {'glb': {'bones': 1, 'verts': 24, 'actions': 1, 'dz': -1.251}, 'fbx': {'bones': 1, 'verts': 24, 'actions': 1, 'dz': -1.251}}`.

## Key integration fix discovered during wired QA

- Duplicate DOM ID `#gap7-physics-panel` caught by `tests/gap7-physics-touch.py --require-wired` strict mode: renamed inner `<section>` in `physics-panel.mjs` (and assertion in `tests/gap7-benchmarks.test.mjs`) to `gap7-physics-editor` so outer `<details id="gap7-physics-panel">` owns the ID uniquely.

## Gap 6 coordination notes

- `project-core.mjs` stays at `VERSION = 5` using additive optional `physicsScene` (same pattern as Gap 6's `graphDraft`).
- Minimal shared edits: `index.html` (`<details id="gap7-physics-panel">`), `styles.css` (scoped block), `app.mjs` (+87/-2 for save/open/legacy-reset + non-destructive `addBakedClip`), `mcp-editor.mjs` (+3 lines), `mcp-tools.mjs` + `mcp-relay/lib/tools.mjs` (+23 tools), `docs/THIRD_PARTY.md` (+4 paper rows).
- Reconcile in a disposable integration branch after Gap 6 completes and owner approves. Never merge to `main` automatically.

## Milestone log

- **`23b1709` (Foundation, pushed):** Branched `gap7` from `1d1d516`, `physics-contract.mjs`, additive `physicsScene` in `project-core.mjs` v5, baseline `1,322/1,325`.
- **`3c5cf07` (Wave 1 octopus merge):** Merged `ragdoll` (`5c5c094`), `baking` (`3228868`), `perf-qa` (`bc8c865`), `cloth` (`da27f18`), `fracture` (`072110e`), `volumes` (`3bfb23d`).
- **`5ad9fc4` (Wave 2 octopus merge):** Merged `liquids` (`492ca7b`), `softbody` (`19895cc`), `constraints` (`1d24bd6`). *(Switched 5 former Claude Sonnet 5.5 slots to `gemini-helium-medium` cleanly via `swarm model` after 5-hour third-party quota limit.)*
- **`08e4bcb` (Wave 3 merge):** Merged `rigid` (`2cdad6e`).
- **`cecd271` (G7.31/G7.35 integration, pushed):** Wired `#gap7-physics-panel` via `gap7-physics-host.mjs`, synced 23 `sculta_phys_*` MCP tools (97 total), fixed duplicate inner panel ID, updated `package.json`, `tests/mcp-tools.test.mjs`, `docs/THIRD_PARTY.md`, and `docs/gap7.md`. `npm run check`: **1,476/1,479 pass**.
- **`8b6829c` / `3290a02` / `a3d8e5d` / `128129f` / `374eb2a` (QA fix pass, pushed):** Fixed all 4 major QA bugs (`fix-project`, `fix-sim`, `fix-volumes`, `fix-ragdoll`, `qa-verify`). Verified `npm run check` (**1,506/1,509 pass, 0 fail**), `tests/gap7-qa-repro.test.mjs` (**7/7**), wired Playwright `390×844` + `limb-touch.py` **PASS**, Blender `4.0.2` MCP-bake exact `-1.251 m` **PASS**.
