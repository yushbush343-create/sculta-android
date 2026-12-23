# Gap 7 — Volumetric Smoke & Fire Notes (`volumes`)

**Phases:** G7.19, G7.20, G7.21, G7.22, G7.23  
**Branch:** `gap7-volumes`  
**Owned files:**
- `app/src/main/assets/js/volume-solver.mjs`
- `app/src/main/assets/js/volume-render.mjs`
- `tests/gap7-volume-solver.test.mjs`
- `tests/gap7-volume-render.test.mjs`
- `docs/gap7-notes/volumes.md`

---

## 1. Open-source & academic research (≥3 sources)

| Source | License / Status | Key contribution / takeaway | Adopted / Referenced |
|---|---|---|---|
| **Mantaflow** (`thunil/mantaflow`, [github.com/thunil/mantaflow](https://github.com/thunil/mantaflow)) | MIT (research codebase; core fluid solver algorithms) | Modular Eulerian gas/smoke/fire grid pipeline: buoyancy, vorticity confinement, obstacle flags, pressure projection, combustion (`fuel` -> `heat`/`smoke`). | Algorithm reference for G7.19–G7.21 (clean-room JS implementation, zero copied code). |
| **OpenVDB** (`AcademySoftwareFoundation/openvdb`, [github.com/AcademySoftwareFoundation/openvdb](https://github.com/AcademySoftwareFoundation/openvdb)) | Apache-2.0 | Sparse hierarchical B+ tree volume storage (`float`/`vec3` grids), narrow-band/active-tile compression, industry interchange format for offline VFX caches. | Target format reference in `createOfflineBakeDescriptor()` (`targetFormat: 'openvdb-reference'`). Not bundled in Android APK (C++ dependency + memory overhead unnecessary for mobile preview grids). |
| **Blender (Mantaflow integration)** (`blender/blender`, [github.com/blender/blender](https://github.com/blender/blender)) | GPL-2.0-or-later (reference only — **not copied**) | Domain bounds, adaptive resolution tiers, fuel/temperature/flame ignition workflow, cache baking & scrubbing UX, and explicit separation of bake cache from live viewport preview. | Workflow/UX reference only. Zero GPL code imported. |
| **Stam (1999) — *Stable Fluids*** & **Fedkiw, Stam & Jensen (2001) — *Visual Simulation of Smoke*** | Academic papers | Unconditionally stable semi-Lagrangian advection + Poisson pressure projection + vorticity confinement (`f_conf = ε h (N × ω)`). | Implemented in `volume-solver.mjs` with both 2D scalar curl and 3D vector curl plus Gauss-Seidel/Jacobi pressure projection. |

---

## 2. G7.19 — Gas solver evaluation & comparison vs `fluid-core.mjs`

We evaluated three grid architectures for mobile Android WebView / Node execution without native C++ dependencies:

1. **Dense collocated Eulerian grid (implemented in `volume-solver.mjs`):**
   - Best fit for Sculta's mobile preview budgets (`16×20×1` low 2D, `24×32×16` balanced 3D, `32×48×24` high 3D) with preallocated `Float32Array` / `Uint8Array` buffers and zero per-step allocations.
   - Supports both **2D** (`nz = 1`) and **3D** (`nz > 1`) domains, **Gauss-Seidel** (default, faster convergence) and **Jacobi** (parallel-friendly reference) pressure projection, obstacle voxel masks with Neumann pressure BCs, and CFL-driven substepping (`cflFactor: 0.9`, `maxSubsteps: 8`, velocity clamp `maxSpeed`).
2. **Staggered MAC grid:**
   - Better pressure-velocity decoupling (less checkerboard oscillation) at higher indexing complexity for 3D obstacle faces and velocity advection. Worth considering for a future desktop/WASM offline solver; not required for mobile preview grids where Gauss-Seidel + vorticity confinement yields clean plumes.
3. **Sparse grid / OpenVDB:**
   - Superior memory scaling for large sparse domains (e.g., `128³+`), but higher pointer/hash overhead per cell on small mobile JS grids. Represented via `createOfflineBakeDescriptor()` for desktop/offline baking.

### Baseline comparison (`fluid-core.mjs` preserved untouched)

Measured on Node `v22.23.5` (single-threaded CPU, `dt = 1/30 s`, 16 iterations, `24×24` 2D grid, identical smoke blob & parameters):

| Solver | Grid | Solver | ms/step | Mean div (`1/s`)* | Max div (`1/s`) | Height rise (20 steps) | Boundary leakage |
|---|---|---|---|---|---|---|---|
| `fluid-core.mjs` (baseline) | `24×24` (2D) | Gauss-Seidel | 2.15 | 0.00050 *(unscaled: `×24 ≈ 0.0120`)* | n/a | +0.0389 | n/a |
| `volume-solver.mjs` | `24×24×1` (2D) | Gauss-Seidel | 2.20 | **0.00526** | 0.07460 | +0.0361 | **0** |
| `volume-solver.mjs` | `16×20×16` (3D) | Gauss-Seidel | 19.54 | **0.01737** | 0.96290 | rises | **0** |
| `volume-solver.mjs` | `16×20×16` (3D) | Jacobi | 22.04 | **0.02373** | 1.01916 | rises | **0** |

*\*Note: `fluid-core.mjs`'s `divergence()` omits the `1/h` grid-spacing multiplier (`N = 24`). In physical `1/s` units, `volume-solver.mjs` (0.00526) achieves lower divergence at virtually identical step time (2.20 ms vs 2.15 ms).*

---

## 3. G7.20 — Smoke simulation

Implemented in `volume-solver.mjs`:
- **Emitters:** `addSmokeEmitter()` (position, radius, densityRate, velocity, seeded Mulberry32 noise jitter, start/end time).
- **Buoyancy:** `F_y = (buoyancy * density + thermalBuoyancy * (T - T_amb) - smokeWeight * density) * dt`.
- **Vorticity confinement:** 2D scalar curl (`nz = 1`) and 3D vector curl (`nz > 1`) preserving swirling turbulence lost to semi-Lagrangian dissipation.
- **Dissipation:** Exponential decay `exp(-dissipation * dt)` on density.
- **Obstacle voxel masks:** `addBoxObstacle()`, `addSphereObstacle()`, `setObstacleMask(Uint8Array)`, `clearObstacles()`. Solid cells zero velocity, clear density/fuel, and enforce Neumann BCs during pressure projection.
- **Directional wind:** `setWind([wx, wy, wz])` applied with exponential drag `1 - exp(-windDrag * dt)`.
- **Verified behavior (`tests/gap7-volume-solver.test.mjs`):**
  - Free rising puff (`24×32×1`, 30 steps): rises cleanly (`Δy > 0.12`).
  - Box obstacle deflection (`[0.35, 0.42]–[0.65, 0.55]`, 45 steps): `insideSolidDensity === 0`, side deflection mass `= 2.79` (flows cleanly around both sides).
  - Closed domain boundary leakage: **`0`**.

---

## 4. G7.21 — Fire & combustion approximations

Explicit physical approximations (documented as stylized/real-time approximations, **not** compressible Navier-Stokes reacting flow):
- **Ignition & combustion:** Single-step threshold reaction in cells where `fuel > 1e-6 && temperature >= ignitionTemp`:
  - `burn = min(fuel, burnRate * dt * (0.5 + 0.5 * clamp((T - T_ign) / max(T_ign, 0.1), 0, 2)) * fuel)`
  - Consumes `fuel -= burn`, emits heat `T += burn * heatRelease`, emits soot/smoke `density += burn * smokeYield`.
  - Below `ignitionTemp`, `totalFuelBurned === 0`.
- **No compressibility / shockwave solver:** Thermal expansion divergence is omitted for mobile stability under incompressible projection.
- **Cooling:** Linearized exponential decay `T = T_amb + (T - T_amb) * exp(-coolingRate * dt)` (replaces full radiative `T⁴` transfer).
- **Blackbody ramp:** `blackbodyColor(temp)` uses the Tanner Helland Planckian color fit mapping normalized temperature to `[r, g, b]` in `[0, 1]` with quadratic intensity scaling.

---

## 5. G7.22 — Volume rendering & adaptive preview

Implemented in `app/src/main/assets/js/volume-render.mjs`:
- **3D raymarch (`renderVolumePreview`):** Perspective rays intersected against normalized `[0, 1]³` domain, trilinear field sampling, Beer-Lambert absorption (`1 - exp(-extinction * d * stepLen)`), Henyey-Greenstein anisotropic scattering (`phaseHG(cosTheta, g)`), directional shadow march along `lightDir`, and blackbody fire emission with Reinhard tone mapping.
- **2D slice preview (`renderSlice`):** Fast axis-aligned (`x`/`y`/`z`) rendering for `composite`, `density`, `temperature`, `fuel`, `pressure`, and `solid` diagnostic views.
- **Adaptive resolution profiles:** `low` (`64×64`, 16 ray steps, 4 shadow steps), `balanced` (`96×96`, 28/6), `high` (`128×128`, 48/10), `offline-bake` (`256×256`, 96/16), `custom`.

### Measured CPU render timings (Node `v22.23.5`, `16×20×16` 3D volume)

| Profile / Mode | Output | Ray / Shadow steps | Total samples | Shadow samples | CPU render time | Cost class |
|---|---|---|---|---|---|---|
| `low` (3D raymarch) | `48×48` | 16 / 4 | 18,864 | 2,644 | **25.90 ms** | `mobile-low` |
| `balanced` (3D raymarch) | `64×64` | 28 / 6 | 58,576 | 12,678 | **36.71 ms** | `mobile-balanced` |
| `2d-composite` (`renderSlice`) | `64×64` | 1 / 0 | 4,096 | 0 | **6.70 ms** | `mobile-low` |

*These are Node CPU measurements (not physical Tecno Spark 10 Pro GPU shader timings).*

---

## 6. G7.23 — Caching, offline bake descriptor & flipbook export

- **`VolumeCache`:** Bounded by both `maxFrames` and `maxBytes` with FIFO eviction, exact & nearest-frame `scrub(frameIndex)`, hit/miss/eviction stats, and schema validation rejecting malformed snapshots.
- **`bakeVolumeSequence(solver, opts)`:** Supports `AbortSignal` and `shouldCancel(frame)` cancellation without corrupting cache state, plus `onProgress` callbacks.
- **`createOfflineBakeDescriptor(solver, opts)`:** Emits a JSON-serializable `sculta.volume-offline-bake` v1 descriptor targeting desktop/remote OpenVDB/Mantaflow high-res baking (`liveVolumetric: false`, `requiresOfflineHost: true`).
- **`packFlipbookSheet(frames, opts)` & `createVolumeFlipbookContract(opts)`:**
  - Packs RGBA rendered frames into sprite sheets with Roblox `ParticleEmitter` metadata (`Grid2x2`, `Grid4x4`, `Grid8x8`, or `Custom`).
  - Emits validated `sculta.physics-bake` v1 contract with `targetKind: 'flipbook'`, `topologyChanging: false`.
  - Explicitly flags **`isBakedApproximation: true`** and **`liveVolumetric: false`** so downstream UI/export preflight never misrepresents a baked sprite sheet as live 3D volumetrics.

---

## 7. Known limitations & next steps

- **Not physically verified on Tecno Spark 10 Pro or Roblox Studio** (unavailable in this environment).
- **CPU renderer only** in this slice; a WebGL2/GLSL 3D-texture raymarch adapter for live viewport preview can consume `getStateView()` during G7.31/G7.32 integration.
- **No direct `.vdb` binary encoder** in JS (emits structured descriptor for offline OpenVDB/Mantaflow host).
- **No two-way rigid-body impulse coupling** (obstacles are one-way voxel masks from rigid/static geometry).
- **Shared files untouched:** `index.html`, `styles.css`, `app.mjs`, `viewport.mjs`, `physics-contract.mjs`, `fluid-core.mjs`, `project-core.mjs`, `package.json`, `docs/gap7.md`, `docs/THIRD_PARTY.md`.
