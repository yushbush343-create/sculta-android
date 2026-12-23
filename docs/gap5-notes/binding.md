# Gap 5 Binding Worker Notes (`gap5-binding`)

Owner: `binding`  
Phases: G5.01, G5.03, G5.06, G5.07, G5.02  
Contract: `app/src/main/assets/js/rig-contract.mjs` (`sculta.rig-ext` v1)

## New `node --check` targets

- `app/src/main/assets/js/rigid-bind.mjs`
- `app/src/main/assets/js/creature-autorig.mjs`
- `app/src/main/assets/js/auto-weights.mjs`
- `app/src/main/assets/js/weight-tools.mjs`
- `app/src/main/assets/js/rig-binding-panel.mjs`
- `app/src/main/assets/js/autorig.mjs` (narrow extension, existing signatures preserved)

---

## G5.01 — Rigid blocky character rigging

### Module
- `app/src/main/assets/js/rigid-bind.mjs` (pure JS, zero external dependencies, zero Three.js imports)
- Tests: `tests/gap5-binding-g501.test.mjs` (8 tests including 200 seeded randomized pose trials and R15 `Harbor`/`Summit` adapter checks)

### Research & free/OSS alternatives (≥ 3 compared)

| Source / Reference | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Weaknesses vs Sculta |
|---|---|---|---|---|
| **Roblox Creator Docs — Character Bodies / R15** (`create.roblox.com/docs/avatar/character-bodies/specifications`) | Live 2026 spec | Documentation / platform spec | Yes (official target spec) | Defines 15 rigid parts, `Motor6D`/joint hierarchy, 19 attachments, triangle budgets (10,742 total), and 4-influence skinning. Does not supply a general multi-segment rigid editor or non-R15 blocky rigging pipeline. |
| **Three.js `SkinnedMesh` & `Skeleton`** (`github.com/mrdoob/three.js`) | `0.180.0` (vendored) | MIT | Yes | Clean GPU skinning with `skinIndex`/`skinWeight` attributes and shared `Skeleton`. Lacks segment detection, collision-intent metadata, pure undo-safe editing ops, and automated pose-integrity/gap verification. |
| **Khronos glTF 2.0 Skinning Specification** (`github.com/KhronosGroup/glTF`) | `2.0` | CC-BY 4.0 / open spec | Yes | Standardizes `JOINTS_0`/`WEIGHTS_0`, non-negative weights summing to 1, and inverse bind matrices. Rigid parts simply set `[1, 0, 0, 0]`. Does not model connectors or collision intent without extensions. |
| **Blender Rigid Bone Parenting / Weight Lock** (`github.com/blender/blender`) | `4.x / 5.x` reference | GPL-2.0-or-later | Assets exported yes; code cannot be embedded in MIT/non-GPL app | Supports both `OBJECT` bone parenting and weight=1.0 vertex groups with rich modifiers. Too heavy and GPL-restricted for embedding directly in Android WebView; used only as behavioral reference. |

### Benchmark / comparison against existing Sculta code
- Existing `r15.mjs` only builds/validates two fixed 15-part R15 starters (`Harbor` and `Summit`) with hardcoded geometry and no general segment-to-bone binding, split/merge, pivot/connector/collision metadata, or pose-integrity audit across arbitrary angles.
- `rigid-bind.mjs` generalizes rigid 1.0 binding to **any** segmented blocky rig (including accessories like `backpack`), detects connected shells automatically, stores pivot/connector/collision/proportions inside `sculta.rig-ext` v1 (`boneMeta[boneId].attachment`), runs pure `(doc, args) => Result<newDoc>` ops for exact undo/redo, and adapts existing `r15.mjs` starters via `r15ToRigidDoc(root)` without modifying `r15.mjs`.
- Verification metrics (all passing):
  - `blockyHumanoid` (7 segments, 0–180° on X/Y/Z): `nonRigidVertices = 0`, `maxEdgeError < 1e-4`, `maxAreaError < 1e-4`, `maxConnectorGap < 1e-4`.
  - 200 seeded random rigid poses (±180°): exact intra-segment edge preservation `< 1e-4`.
  - R15 `Harbor` & `Summit` (15 parts each, 0–120° on X/Z): `nonRigidVertices = 0`, `maxEdgeError < 1e-4`.
  - `project-core.mjs` v5 round-trip preserves rigid `boneMeta` and collision intent; v4 migration strips extension cleanly.

### Open items
- Visual touch/Playwright verification of rigid blocky controls awaits coordinator wiring `rig-binding-panel.mjs` into `index.html`/`app.mjs`.
- Physical Roblox Studio import check remains blocked in remote Linux VM.

---

## G5.03 — Automatic monster and nonhuman rigging

### Module
- `app/src/main/assets/js/creature-autorig.mjs` (pure JS, imports `rig-contract.mjs`, `rigging-core.mjs`, `rigid-bind.mjs`)
- Tests: `tests/gap5-binding-g503.test.mjs` (9 tests covering quadruped, spider, humanoidMonster + jaw/tail, sixArmedMonster, wingedTailed, tentacle, auto-detection + flat-mesh fallback, pure branch override/rebuild ops, defect injection for limb swaps & wrong-side weights, `project-core.mjs` v5 round-trip, 40 seeded random scale/offset trials, malformed inputs)

### Research & free/OSS alternatives (≥ 3 compared)

| Source / Reference | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Weaknesses vs Sculta |
|---|---|---|---|---|
| **Pinocchio** (`Baran & Popović, SIGGRAPH 2007`; `github.com/pmolodo/Pinocchio`) | SIGGRAPH 2007 C++ reference | MIT-like / academic notice (verify fork terms) | Exported rigs yes; C++ desktop tool | Classic template-embedding + heat-diffusion weighting for quadrupeds and bipeds. Struggles with multi-shell spiders, wings, and 6-armed monsters without custom templates. Too heavy/unbounded for WebView directly; Sculta adapts the template + branch-aware distance idea cleanly in JS. |
| **UniRig** (`VAST-AI-Research/UniRig`, SIGGRAPH 2025) | `2025` | MIT | Yes (commercial use allowed) | Autoregressive neural skeleton + Bone-Point cross-attention skinning for arbitrary creatures, tails, wings, ears. Requires GPU/PyTorch model inference — unsuitable for offline Helio G88 Android WebView; documented as an optional external/desktop boundary candidate. |
| **RigNet** (`zhan-xu.github.io/rig-net`, SIGGRAPH 2020) | `2020` | GPLv3 (or separate commercial license) | Assets ambiguous / code GPLv3 restricted | Graph-neural skeleton prediction for diverse creatures. GPLv3 prohibits embedding directly in Sculta; heavy desktop GPU dependency. |
| **Blender Rigify** (`github.com/blender/blender`, quadruped/bird/basic metarigs) | `4.x / 5.x` | GPL-2.0-or-later | Exported assets yes; code GPL | Mature meta-rig templates for quadrupeds, birds, cats, sharks. Cannot embed GPL Python addon; used only for naming/hierarchy design reference. |

### Benchmark / comparison against existing Sculta code
- Existing `autorig.mjs` only supports upright T/A-pose **17-bone humanoids** (`HUMANOID`) and fails on quadrupeds, spiders, winged creatures, six-armed monsters, and tentacles.
- `creature-autorig.mjs` adds 6 parametric creature templates (`quadruped`, `spider`, `humanoidMonster`, `sixArmedMonster`, `wingedTailed`, `tentacle`), connected-shell PCA branch inference (`inferCreatureBranches`), automatic template classification with low-confidence manual fallback (`CREATURE_FALLBACK_USED`), strict side-gated skin weighting (`.L` = `+X`, `.R` = `-X` per `rig-contract.mjs`), pure undo-safe branch override/rebuild ops, and `verifyCreatureRig` auditing.
- Verification metrics (all passing):
  - All 5 nonhuman fixtures + `humanoidMonster` (with jaw & 3-segment tail): `disconnectedBones = 0`, `limbSwaps = 0`, `wrongSideVertices = 0`.
  - 40 seeded random scale/translation trials across all 5 templates: 0 defects, 0 wrong-side leakage.
  - Defect-injection tests confirm `verifyCreatureRig` catches both injected wrong-side weights and swapped limb coordinates.

### Open items
- Single-shell continuous meshes currently use template bounds + side-gated distance weighting; medial-axis / Reeb-graph skeletonization for arbitrary unsegmented sculpted monsters is deferred as an enhancement (or external UniRig bridge).
- Touch/Playwright verification awaits `rig-binding-panel.mjs` wiring.

---

## G5.06 — Automatic skin weighting

### Module
- `app/src/main/assets/js/auto-weights.mjs` (pure JS, imports `rig-contract.mjs`, `rigid-bind.mjs`)
- Tests: `tests/gap5-binding-g506.test.mjs` (8 tests: all 3 methods across organic/quadruped/tentacle, 8-influence simultaneous normalization, narrow air-gap cross-limb leakage test without side-gate, rigid region preservation, benchmark harness against reference + 90° bend target, detached shell + unindexed fallback, pure undo-safe op, 30 seeded random jittered meshes)

### Research & free/OSS alternatives (≥ 3 compared)

| Source / Reference | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Weaknesses vs Sculta |
|---|---|---|---|---|
| **libigl — Bounded Biharmonic Weights (BBW)** (`github.com/libigl/libigl`) | `2.x` C++ | MPL-2.0 | Yes (MPL-2.0 file-level copyleft) | Gold-standard smooth, bounded, non-negative variational weights on tet meshes. Requires tetrahedralization + sparse QP solver — heavy for mobile JS runtime; best reserved for optional native/WASM upgrade. |
| **Geometry Central — Heat Method** (`github.com/nmwsharp/geometry-central`) | MIT C++ | MIT | Yes | Fast sparse linear heat-flow geodesic distance (`Crane et al. 2013/2017`). Inspires Sculta's pure-JS surface geodesic + Laplacian heat smoothing approach without C++/Eigen build overhead. |
| **Blender Bone Heat / Bone Glow** (`github.com/blender/blender`, `Wareham & Atkinson 2008`) | `4.x / 5.x` reference | GPL-2.0-or-later | Exported assets yes; code GPL | Good organic falloff but famously fails ("Bone Heat Weighting failed") on non-manifold, intersecting, or detached meshes. Sculta explicitly provides per-shell geodesic + fallback recovery to eliminate bind failures. |
| **Geodesic Voxel Binding** (`Dionne & de Lasa, 2013`) | Paper / algorithm | Academic paper (algorithmic reference) | Yes (independent implementation) | Handles degenerate/multi-shell geometry via voxel grid diffusion. Sculta adds **per-shell sparse voxel scoping** to eliminate coarse-grid aliasing across narrow inter-limb air gaps. |

### Benchmark comparison (same fixture, same rig, same 90° bend)

Fixture: `organicHumanoidA` (534 vertices, 17 bones, `elbow.L` bent 90° about Z):

| Method | Time (ms) | Fallbacks | Midline Leak (`sideGate:true`) | Air-Gap Leak (`sideGate:false`, 0.03 gap) | Mean L1 vs Fixture Ref | Worst Edge Stretch @ 90° |
|---|---:|---:|---:|---:|---:|---:|
| `idw` (existing baseline family) | 19.7 | 0 | 0 | 6.2848 | 0.8264 | 1.2975 |
| `geodesic` (Dijkstra + 6-iter heat) | 53.3 | 0 | 0 | **0.0000** | 0.9464 | **1.1334** |
| `voxel` (per-shell sparse 3D) | 55.4 | 0 | 0 | **0.0000** | 0.9334 | 1.3435 |

- **Note on `meanL1Error`:** The fixture's built-in `smoothChainBinding` reference uses point-distance IDW (`1/(d+0.04)^2`) rather than segment-distance power-4, so `idw` naturally scores closest to the fixture baseline, while **`geodesic` achieves the lowest deformation stretch (1.1334 vs 1.2975)** and **zero air-gap leakage even without side-gating**.
- Simultaneous normalization across all slots verified for both 4-slot and 8-slot bindings.

### Open items
- Large high-poly meshes (> 20k verts) should benchmark Worker offload / sparse typed-array adjacency on Helio G88 hardware.
- Full cotangent-Laplacian + BBW/WASM solver remains an optional future upgrade.

---

## G5.07 — Weight painting precision

### Module
- `app/src/main/assets/js/weight-tools.mjs` (pure JS, imports `rig-contract.mjs` and reuses `vertexNeighbors`/`fallbackWeightBone` from `weights.mjs` without altering existing `weights.mjs` API or behavior)
- Tests: `tests/gap5-binding-g507.test.mjs` (8 tests: 5 falloff curves, pure add/subtract/replace + bone locks + protected verts, hidden-surface culling under touch viewDir, end-to-end `paintWeightsOp` front-face + depth culling and locked small-bone packing preservation, smooth/normalize/spatial X-mirror both directions + destination lock respect, barycentric `nearestFace` + `nearestVertex` transfer across different topologies, per-vertex/per-bone inspection + `thermal`/`viridis` heatmaps, malformed input rejection)

### Research & free/OSS alternatives (≥ 3 compared)

| Source / Reference | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Weaknesses vs Sculta |
|---|---|---|---|---|
| **Blender Weight Paint & Data Transfer** (`github.com/blender/blender`) | `4.x / 5.x` | GPL-2.0-or-later | Exported assets yes; code GPL | Auto-normalize, vertex group locks, X-mirror, front-face projection, and `Nearest Face Interpolated` transfer. GPL prevents embedding; Sculta implements pure-JS equivalents cleanly. |
| **Robust Weight Transfer** (`sentfromspacevr/robust-weight-transfer`, SIGGRAPH Asia 2023) | `2023+` | GPL-3.0 | Exported assets yes; code GPL-3.0 | Adds normal-difference & max-distance filtering + weight inpainting over nearest-face transfer. Useful reference for future clothed-character transfer enhancements. |
| **Existing Sculta `weights.mjs`** (`app/src/main/assets/js/weights.mjs`) | Gap 2 baseline | Repo MIT/project license | Yes | Fast dense float32 add/subtract/replace, smooth, mirror, normalize, poseReport. Lacked bone locks, falloff curve choices, hidden-surface culling, barycentric cross-topology transfer, pure snapshot-safe `SkinBinding` ops, and heatmap RGB generation. |

### Comparison against existing Sculta `weights.mjs`
- Existing `weights.mjs` remains 100% intact (all 15 existing `tests/weights.test.mjs` tests pass unchanged).
- `weight-tools.mjs` adds: 5 falloff curves (`cosine`, `linear`, `smoothstep`, `sharp`, `constant`), touch projection with backface + depth culling (`filterVisibleVertices`), bone-level locks (`lockedBones`, preserved during top-K packing in `denseToBinding` and respected in `mirrorWeightsOp`), vertex protection (`protectedVertices`), spatial X-mirroring across `.L`/`.R` and `Left`/`Right` bone pairs with snapshot-safe reads, barycentric `nearestFace` cross-topology transfer with source validation, per-vertex/bone inspection, and `thermal`/`viridis` influence heatmaps.
- All editing ops return new `SkinBinding` records via pure `(doc, args) => Result<newDoc>` signatures for exact snapshot undo/redo.

### Open items
- Spatial BVH / grid acceleration for `transferWeightsOp` on meshes > 10k triangles (currently exact brute-force triangle scan).
- Viewport heatmap shader binding awaits coordinator panel hook wiring.

---

## G5.02 — Automatic humanoid rigging

### Module
- `app/src/main/assets/js/autorig.mjs` (narrow additive extensions preserving all legacy exports: `HUMANOID`, `templateJoints`, `inferJoints`, `startRigSession`, `validateSkeleton`, etc.)
- Tests: `tests/gap5-binding-g502.test.mjs` (7 tests: A/B organic humanoids with confidence scores & extension, optional fingers/toe/clavicles + `bindHumanoidSession` contract checks, clothing/accessory outlier robustness, asymmetric body detection without forced mirror symmetry, pure `editHumanoidLandmarkOp` with mirror/children & undo safety, `benchmarkHumanoidFixtures` reporting `meanError`/`meanErrorRatio`/`maxError`/`correctionsNeeded`/`lowConfidenceCount`/`durationMs`, legacy `inferJoints` + malformed input rejection)

### Research & free/OSS alternatives (≥ 3 compared)

| Source / Reference | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Weaknesses vs Sculta |
|---|---|---|---|---|
| **MakeHuman / MPFB2** (`github.com/makehumancommunity/mpfb2`) | `2.x` | AGPL-3.0 (code) / CC0 (base assets) | Exported assets yes (CC0 base); AGPL code cannot be embedded | Parametric human body/skeleton templates including fingers, toes, and clavicles. Good anatomical reference, but AGPL + Blender addon runtime prevent embedding in Android WebView. |
| **Blender Rigify Human Meta-Rig** (`github.com/blender/blender`) | `4.x / 5.x` | GPL-2.0-or-later | Exported assets yes; code GPL | Industry-standard 65+ bone human template with spine, clavicles, fingers, toes, and facial bones. GPL/Blender-only; Sculta mirrors the clean naming/parenting conventions in pure JS. |
| **Pinocchio** (`Baran & Popović, SIGGRAPH 2007`; `github.com/pmolodo/Pinocchio`) | SIGGRAPH 2007 C++ | Academic / MIT-like notice | Exported rigs yes | Classic geometric template fitting + distance/heat attachment. Heavy C++ mesh embedding step; Sculta adapts percentile outlier filtering + silhouette + asymmetric proximal/distal arm regression directly on vertex arrays in ~3–10 ms. |
| **Existing Sculta `autorig.mjs`** (`app/src/main/assets/js/autorig.mjs`) | Gap 2 baseline | Repo MIT/project license | Yes | Fast T/A-pose 17-joint silhouette fitting. Lacked confidence scores, outlier clipping for hats/backpacks, optional fingers/toe/clavicles, asymmetric per-side arm/torso fitting, pure undo-safe landmark edits, and benchmark metrics. |

### Benchmark comparison (before vs after asymmetric & outlier refinement)

Command: `inferHumanoidLandmarks(mesh.positions, { pose: 'auto', asymmetric: true })` via `benchmarkHumanoidFixtures`:

| Fixture | Version | Pose | Mean Error | Mean Error / Height | Max Error | Corrections Needed (> 0.08) | Low-Conf Count | Time (ms) |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `organicHumanoidA` (1.74m, symmetric T-pose) | Before | `t` | 0.0464 | — | 0.0784 | 0 | 2 | 8.573 |
| `organicHumanoidA` (1.74m, symmetric T-pose) | **After** | `t` | **0.0261** | **0.0150** | **0.0696** | **0** | 3 | 10.108 |
| `organicHumanoidB` (2.12m, `asymX=0.04`, `armDrop=0.08`) | Before | `t` | 0.0944 | — | 0.1876 | 10 | 2 | 2.185 |
| `organicHumanoidB` (2.12m, `asymX=0.04`, `armDrop=0.08`) | **After** | `t` | **0.0333** | **0.0157** | **0.0871** | **3** | 1 | 2.940 |

- Widening Y outlier padding (`0.04 → 0.06`) preserved real head caps on tall characters while still clipping far-above hat plumes (`+0.55m`) and bulky backpacks (`-0.55m`).
- Torso-band centerline estimation + proximal/distal arm slope regression + shoulder-relative `chest`/`spine`/`neck` anchoring cut `organicHumanoidB` mean error by **64.7%** (`0.0944 → 0.0333`) and corrections needed from `10 → 3`.

### Open items
- Finger joint estimation is currently hand-axis parametric (low confidence `0.48–0.55` triggers manual preview warning); volumetric finger-web detection requires high-res hand topology.
- Visual landmark preview/drag gizmos in the viewport await coordinator panel hook wiring.

---

## Integration panel & MCP hooks (`rig-binding-panel.mjs`)

- Exports `BINDING_MCP_TOOLS` (17 tools, validated via `validateMcpToolDefs`, all `sculta_*` names) and `registerBindingPanel(host)` (guarded via `assertPanelHost`, mounts unique `gap5-rig-binding-*` DOM IDs with `minHeight: 44px` and `minWidth: 44px` on all buttons and selects, disposes cleanly):
  - G5.01: `sculta_rig_bind_rigid`, `sculta_rig_set_segment_pivot`, `sculta_rig_set_segment_collision`, `sculta_rig_verify_rigid`
  - G5.02: `sculta_rig_autorig_humanoid`, `sculta_rig_edit_landmark`
  - G5.03: `sculta_rig_autorig_creature`, `sculta_rig_override_branch`
  - G5.06: `sculta_rig_auto_weights`, `sculta_rig_benchmark_weights`
  - G5.07: `sculta_weight_paint`, `sculta_weight_smooth`, `sculta_weight_mirror`, `sculta_weight_normalize`, `sculta_weight_lock_bone`, `sculta_weight_transfer`, `sculta_weight_inspect`
- Tests: `tests/gap5-binding-panel.test.mjs` (4 tests covering schema validation, `assertPanelHost` guard, end-to-end handler execution + malformed rejection, and mounted DOM unique IDs / ≥44px touch targets / `dispose()`).
