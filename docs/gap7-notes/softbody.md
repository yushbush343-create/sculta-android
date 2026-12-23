# Gap 7 Soft-Body Solver Notes (G7.08–G7.10)

Owned module: `app/src/main/assets/js/softbody-solver.mjs`
Tests: `tests/gap7-softbody.test.mjs` (19/19 passing)

## G7.08 — Solver Comparison

| Criterion | Small-Steps XPBD (chosen) | Co-rotational FEM | Explicit Mass-Spring (baseline) |
| --- | --- | --- | --- |
| Stability | Unconditionally stable for high stiffness via compliance `α = c / h²` and substepping; inversion clamped | High accuracy at small strain; requires implicit Newton/CG solve and SVD/polar decomposition per tet | Conditionally stable; stiff springs explode without small timesteps |
| Typical substeps (60 Hz frame) | 6–10 substeps, 1 iteration each | 1–2 implicit steps (costly inner linear solves) | 40+ substeps for comparable stiffness |
| Volume preservation | Native tetrahedral signed-volume constraint (`C = V/V₀ - 1`) | Native via material constitutive law (Neo-Hookean / StVK) | None unless extra ad-hoc volume springs added |
| Mobile cost (JS/WASM) | Low: O(N + E + T) Gauss-Seidel passes, zero step-loop heap allocations | High: polar decomposition + sparse matrix assembly/solve per step | Low per substep, high total due to substep count |
| Authoring / determinism | Intuitive compliance, damping, pin groups; deterministic Float64 stepping | Physical Young's modulus / Poisson's ratio | Hard to tune stiffness without instability |

### Open-Source & Reference Licenses

| Project / Reference | License | Usage in Sculta |
| --- | --- | --- |
| `InteractiveComputerGraphics/PositionBasedDynamics` | MIT | Algorithm reference for XPBD distance, bending, and tetrahedral volume constraints |
| Jolt Physics XPBD soft bodies | MIT | Reference for compliance scaling, small-steps integration, and collider coupling |
| Blender Soft Body / Cloth | GPL-2.0+ / GPL-3.0 | Conceptual reference only (no code copied) |
| Taichi (examples / XPBD) | Apache-2.0 | Conceptual reference only (no code copied) |
| Macklin, Müller & Chentanez (2016/2019) | Academic papers | Small-steps XPBD formulation (`h = dt / substeps`, velocity derived from `Δx / h`) |

## Architecture & API (`softbody-solver.mjs`)

- Pure ES module, no DOM, imports `assertPhysicsScene`, `snapshotScene`, `PHYSICS_CONVENTIONS` from `physics-contract.mjs`.
- **Creation & mesh helpers:** `createTetLattice(nx, ny, nz, size, origin)` builds a conforming 6-tet Kuhn lattice; `createSoftBody(desc)` orients tetrahedra to positive rest volume, drops degenerates, deduplicates edges, extracts surface-hinge bending pairs, and preallocates the spatial-hash buffers and scratch array so the step loop does not allocate.
- **Stepping:** `stepSoftBody(body, dt)` rejects non-finite/out-of-range `dt`, runs `substeps` of small-steps XPBD (or `massspring` benchmark baseline), and guards against non-finite divergence by reverting to the last safe state and setting `body.diverged = true`.
- **Validation:** `normalizeSoftBodyParams()` validates all numeric ranges and vectors and rejects `NaN`/`Infinity` and unknown keys.
- **Snapshot & reset:** `snapshotSoftBody`, `restoreSoftBody`, `resetSoftBody` (exact state replay).
- **Scene edit ops (pure, immutable):** `addSoftBodyRecord`, `updateSoftBodyParams`, `removeSoftBodyRecord` using `snapshotScene` + `assertPhysicsScene`.

## G7.09 — Deformation, Volume Preservation & Benchmarks

- **Constraints:** unique edge distance (`edgeCompliance`), bending hinge distance (`bendCompliance`), and **rest-volume-normalized** tetrahedral signed-volume constraint:
  - `C = V / V₀ - 1` with gradients scaled by `1 / (6 V₀)` so `volumeCompliance` is dimensionless and independent of mesh scale.
  - **Inversion detection & clamping:** when `V < inversionRatio * V₀`, compliance drops to `0` and `C = V / V₀ - inversionRatio` forces immediate recovery.
- **Bounce benchmark** (`3×3×3` Kuhn tet lattice, `0.6 m` cube dropped from `0.8 m`, `240` measured frames + `480` settle frames, `dt = 1/60 s`):

| Solver | Substeps | `minVolDrift` | `maxVolDrift` | `maxEnergyGain` | `settledVolDrift` | `minTetRatio` | `inverted` | `minY` | `finite` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `xpbd` | 8 | -0.00909 | 0.00003 | -0.03647 | -0.00048 | 0.91705 | 0 | 0.02 | true |
| `massspring` | 40 | -0.09137 | 0.01955 | -0.00754 | -0.00787 | 0.26141 | 0 | 0.02 | true |

- **Squash + release benchmark** (`3×3×3` lattice, `33.3%` vertical compression then release in zero gravity, `90` squash frames + `300` recovery frames):

| Solver | Substeps | `squashedVolDrift` | `squashedMinRatio` | `inverted` | `maxStrain` | `recoveredVolDrift` | `recoveredMaxStrain` | `recoveredMinRatio` | `recoveredShapeErr`* | `finite` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `xpbd` | 8 | -0.35811 | 0.25133 | 0 | 0.67311 | 0.00000 | 0.00000 | 1.00000 | 0.53661 | true |
| `massspring` | 40 | -0.90033 | -1.10389 | 71 | 0.87757 | -0.90263 | 0.25255 | -1.09729 | 0.29755 | true |

\*`recoveredShapeErr` uses translation-only centroid alignment; after release in zero gravity the XPBD cube tumbles rigidly while recovering its exact rest shape (`recoveredVolDrift = 0`, `recoveredMaxStrain = 0`, `recoveredMinRatio = 1`, zero inverted tets).

## G7.10 — Collisions, Self-Collision, Pinning & Rigid Coupling

- **Analytic colliders:** `plane`, `sphere`, axis-aligned `box`, and `capsule` with Coulomb-limited tangential friction on relative displacement.
- **Spatial-hash self-collision:** preallocated power-of-two counting-sort hash table with query-stamp deduplication; rest-neighbors within `2 * selfCollisionRadius` are excluded so intact regions do not self-repel.
- **Pinning:** `definePinGroup`, `pinVertices`, and kinematic `movePinGroup` (zero inverse mass for pinned vertices; exact preservation verified on a hanging creature limb).
- **Rigid body coupling:** `createRigid({ mode: 'oneway' | 'twoway' })`. One-way rigids are kinematic; two-way rigids integrate gravity, exchange normal/friction impulses with soft-body particles, and can rest stably on a soft cube.

## Verification & Limitations

- Verified in Node v22:
  - `node --check app/src/main/assets/js/softbody-solver.mjs`
  - `node --check tests/gap7-softbody.test.mjs`
  - `node --expose-gc --test tests/gap7-softbody*.test.mjs` → **19 / 19 pass**, 0 fail, 0 skipped.
- Limitations:
  - Pure CPU Node tests; WebView/physical Android GPU performance on Tecno Spark 10 Pro is not measured in this slice.
  - Self-collision uses particle-radius spheres (sufficient for node separation; triangle-vs-edge CCD is deferred).
  - Scene/viewport/MCP wiring is handled at integration time by the coordinator.
