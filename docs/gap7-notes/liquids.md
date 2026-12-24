# Gap 7 Liquids Notes (G7.14–G7.18)

Branch: `gap7-liquids`  
Owned modules:
- `app/src/main/assets/js/liquid-solver.mjs`
- `app/src/main/assets/js/liquid-surface.mjs`
- `tests/gap7-liquid.test.mjs`
- `docs/gap7-notes/liquids.md`

## G7.14 — Method Evaluation (PBF/SPH vs MAC-grid / FLIP-lite 2D)

### Open-source reference research

| Project | License | Primary method | Takeaways for Sculta |
|---|---|---|---|
| **SPlisHSPlasH** | MIT | SPH / DFSPH / PBF / PCI-SPH | Good reference for density-constraint stabilization, XSPH viscosity, Akinci-style cohesion/surface tension, and boundary particle clamping. |
| **Mantaflow** | MIT | Eulerian MAC-grid / FLIP / APIC | Clean staggered-grid pressure projection reference; underlies Blender's fluid domain. |
| **Blender** | GPL-2.0+ / GPL-3.0 (reference only) | Mantaflow FLIP/APIC + mesh reconstruction | Useful UX reference for domain bounds, resolution profiles, cache bake/scrub, and secondary spray/foam/bubble particles. No code copied. |
| **Taichi** | Apache-2.0 | MLS-MPM / PBF / FLIP examples | Demonstrates compact particle-grid transfer and cache-friendly SoA layouts suitable for future WASM/WebGPU upgrades. |

### Measured comparison (`compareLiquidMethods`, Node v22 CPU)

Test domain: `1.2 m × 0.8 m`, `spacing = 0.05 m`, `fps = 60`, PBF slab depth `3 * spacing` (minimum valid domain thickness), FLIP-lite cell `0.04 m` with 2×2 particles per cell.

| Scenario | Method | Particles | Mass error | `frontX` (m) | `topY` (m) | Density ratio / `meanY` |
|---|---|---|---|---|---|---|
| `dam-break` (`0.5 s`, Ritter bound `2.726 m`) | PBF/SPH (preview) | 216 → 216 | `0` | `1.175` | `0.3158` | `avgDensityRatio = 0.9209` |
| `dam-break` (`0.5 s`, Ritter bound `2.726 m`) | FLIP-lite 2D (quality ref) | 450 | N/A (fixed count) | `1.180` | `0.5913` | `meanY = 0.1398` |
| `container-settle` (`0.4 s`) | PBF/SPH (preview) | 432 → 432 | `0` | `1.175` | `0.2672` | `avgDensityRatio = 0.9549` |
| `container-settle` (`0.4 s`) | FLIP-lite 2D (quality ref) | 900 | N/A (fixed count) | `1.180` | `0.5265` | `meanY = 0.2688` |

**Decision:** Use **PBF/SPH** (`createLiquidSim` / `stepLiquid`) as the interactive 3D preview solver (unconditionally stable with large timesteps, exact particle mass accounting, simple dynamic obstacles, bounded memory). Keep **FLIP-lite 2D** (`createFlipLite2D` / `stepFlipLite2D`) as the incompressible MAC-grid quality-path reference and benchmark baseline.

## G7.15 — Domain, Emitters, Drains, Viscosity, Surface Tension

- **Bounded domain box:** particles are clamped to `[domain.min + r, domain.max - r]` each substep and domain thickness must be at least `3 * spacing`.
- **Emitters & drains:** continuous rate-based emitters (`addLiquidEmitter`) with deterministic Mulberry32 PRNG (`createSeededRng`) hashed from `(seed, spawned + rejected * 7919)`. Sphere/box drains (`addLiquidDrain`) remove particles and record `drained` counts.
- **Mass conservation:** `massConservationError = |spawned * mass - alive * mass - drained * mass|` (`0` across dam-break, container-settle, and emitter/drain tests).
- **Particle cap:** enforced via `maxParticles`; excess emissions increment `rejected`.
- **Viscosity & surface tension:** XSPH velocity smoothing damps relative motion between neighbors; pairwise cohesion kernel provides a lightweight surface-tension clustering approximation.
- **Validation:** NaN/Infinity, negative spacing, inverted domains, out-of-range viscosity/cohesion, and unknown profiles/coupling modes throw `RangeError` or return `failResult` via `validateLiquidConfig`.

## G7.16 — Liquid-Solid Interaction & Coupling Modes

Supported obstacle shapes: `sphere`, axis-aligned `box`, and Y-aligned `capsule`. Moving obstacles are updated via `setLiquidObstacle` or sequence `driver(sim, time, frame)`.

Explicit coupling contract (`LIQUID_COUPLING_MODES`):
- **`'one-way'`:** obstacles push liquid and trigger velocity splash impulse response; returned force accumulators (`buoyancy`, `splash`, `force`) are all `[0, 0, 0]`.
- **`'two-way'`:** obstacles push liquid **and** each obstacle receives a finite coupling force accumulator `{ buoyancy, splash, force, submergedVolume, applicationPoint }` for the host rigid-body solver to apply:
  - `buoyancy`: hydrostatic estimate (`restDensity * submergedVolume * |g|`) along gravity-up using local fluid level.
  - `splash`: impact impulse `/ dt` only for closing speeds above `|g| * dt * 1.5` so resting contact is not double-counted.

## G7.17 — Surface Reconstruction & Gap 4 Material Hook

`app/src/main/assets/js/liquid-surface.mjs` provides pure, NaN-checked functions:
- `classifyLiquidParticles`: labels particles as `bulk`, `spray`, `droplet`, or `foam` using neighbor counts and speed thresholds.
- `buildLiquidDensityField`: calibrated cubic kernel scalar field with automatic coarsening cap (`MAX_FIELD_CELLS = 2,500,000`).
- `extractIsoSurface`: **naive surface nets** (one vertex per sign-changing cell, quad per sign-changing edge) — no 256-entry lookup table required, watertight for closed iso-surfaces.
- `smoothMeshLaplacian`: Taubin (`lambda` / `mu`) alternating smoothing by default to avoid volume shrinkage; plain Laplacian optional (`taubin: false`).
- `computeSmoothVertexNormals`: area-weighted unit vertex normals.
- `createLiquidMaterialSlot`: emits optional metadata (`slot`, `materialId`, `hint: { kind: 'liquid', ior, transmission, roughness }`) without modifying Gap 4 shader contracts.

## G7.18 — Cache, Scrubbing, Cancellation, Profiles, Mesh Sequence Bake

- **Profiles (`LIQUID_PROFILES`):** `low`, `balanced`, `high`, `offline-bake` controlling `spacingScale`, `iterations`, `substeps`, `surfaceCellScale`, `smoothIterations`, `maxParticles`, and `cacheFrames`.
- **Bounded LRU cache (`createLiquidCache`):** pins frame `0` so arbitrary backward scrubbing always has a valid restore point, and evicts oldest unpinned entries beyond `maxFrames`.
- **Scrubbing (`scrubLiquidFrame`):** returns cached snapshots directly on hit, or restores the nearest earlier cached frame and steps forward deterministically on miss.
- **Cancellation:** accepts `AbortSignal` or `shouldCancel()` predicate; rolls back partial frame state so the sequence always stays on the last complete frame.
- **Bake contract (`bakeLiquidMeshSequence`):** emits a validated `sculta.physics-bake` v1 record with `targetKind: 'mesh-sequence'`, `topologyChanging: true`, `topologyHash: 'per-frame'`, and `interpolation: 'step'` (never labeled `'skeleton'`).

## Verification

- `node --check app/src/main/assets/js/liquid-solver.mjs` — pass
- `node --check app/src/main/assets/js/liquid-surface.mjs` — pass
- `node --test tests/gap7-liquid*.test.mjs` — **8 / 8 pass**, 0 fail, 0 skipped (974.7 ms)

## Limitations

- Pure-JS CPU preview; large particle counts / fine surface grids require WASM/WebGPU or offline bake profiles.
- Obstacle boxes are axis-aligned and capsules are Y-aligned; rotated convex/mesh obstacles are left to the host/Jolt bridge.
- No live Android device (Tecno Spark 10 Pro) or Roblox Studio verification performed in this slice. Roblox does not import live liquid simulations; export baked `mesh-sequence` or flipbook approximations instead.
