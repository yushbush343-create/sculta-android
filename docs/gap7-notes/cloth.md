# Gap 7 Cloth & Deformable Cache Notes (G7.11–G7.13)

**Branch:** `gap7-cloth`  
**Owned modules:**
- `app/src/main/assets/js/cloth-solver.mjs` (G7.11, G7.12)
- `app/src/main/assets/js/deformable-cache.mjs` (G7.13)
- `tests/gap7-cloth.test.mjs`

Existing Gap 3 `clothing.mjs` and `wardrobe-collider.mjs` are preserved untouched and interoperable via `fromGap3Garment()` / `toGap3Garment()`.

## Open-source research & licensing

| Source | Version / Ref | License | Algorithm / Notes | Commercial & Roblox Status |
|---|---|---|---|---|
| [InteractiveComputerGraphics/PositionBasedDynamics](https://github.com/InteractiveComputerGraphics/PositionBasedDynamics) | `master` (XPBD reference; Bender, Müller, Macklin) | **MIT** | Canonical XPBD constraint formulation (`alpha = compliance / dt^2`, Lagrange multiplier `lambda`), stretch/shear/bend distance constraints, spatial-hash self-collision | Commercial redistribution allowed with notice. Concept/math adopted in pure JS; no C++ source bundled. Roblox does not import XPBD solvers natively; export baked skeletal/proxy motion or static/draped meshes. |
| [jrouwe/JoltPhysics](https://github.com/jrouwe/JoltPhysics) (`SoftBody`) | `jolt-physics@^1.1.2` (repo dep) / docs `5.0.0` | **MIT** | Multi-core XPBD soft-body/cloth architecture (`SoftBodySharedSettings`, `SoftBodyMotionProperties`, `SoftBodyShape`), skinning constraints, capsule/convex/mesh collision | Commercial redistribution allowed with notice. Already a repo dependency for rigid bodies; pure-JS `cloth-solver.mjs` avoids WASM heap marshalling overhead for small/medium garments on mobile. |
| [Blender Cloth Modifier](https://github.com/blender/blender) | `4.0.2` (local VM Blender) | **GNU GPL v3+** | Authoring reference for material presets (tension/compression/shear/bending), sewing springs, vertex pin groups, collision thickness, and point-cache baking | **GPL reference only — no code copied into Sculta.** Workflows and parameter taxonomy inspired G7.11 authoring API. Exported meshes/caches are user assets free of GPL. |
| Sculta Gap 3 (`clothing.mjs` / `wardrobe-collider.mjs`) | `merged-gap1-5` (`1d1d516`) | Repo-internal | Verlet cloth with 5 fabric presets, capsule push-out, 2-hop spatial grid self-collision, BVH skinned-mesh wardrobe collider | Preserved intact. Used as baseline benchmark and interop target. |

## Implementation summary

### G7.11 — Cloth authoring (`cloth-solver.mjs`)
- **Pure XPBD solver** using `physics-contract.mjs` conventions (right-handed Y-up, meters, seconds, deterministic Mulberry32 PRNG). Zero Three.js dependency.
- **6 material presets** (`CLOTH_PRESETS`): `silk`, `cotton`, `denim`, `leather`, `canvas`, `flag` with density, stretch/shear/bend stiffness & compliance, damping, thickness, friction, airDrag, restitution.
- **Named pin groups** (`pinGroups: { top, left, ... }`) and flat `pinned` list with inverse mass `0`.
- **Gravity + aerodynamic wind**: directional wind + sinusoidal gust (`gustStrength`, `gustFrequency`) + seeded turbulence (`seed`).
- **Sewing & attachment constraints**: seam vertex-pair distance constraints (`{ a, b, restLength, stiffness, active }`) and anchor attachments.
- **Validation & snapshot safety**: rejects `NaN`/`Infinity`, out-of-range indices/overrides, non-positive `dt`, and negative radii. `snapshotClothState()` / `restoreClothState()` produce JSON-serializable state for undo/reset.

### G7.12 — Self-collision & animated character collisions (`cloth-solver.mjs`)
- **Spatial-hash self-collision**: O(N) cell grid (`cellSize = max(thickness * 2, 1e-4)`), excluding both 2-hop topological neighbors AND vertex pairs within `restExclusionDistance`.
- **Animated colliders**: `sphere`, `capsule`, and `mesh` (triangle mesh) with `prevCenter` / `prevA` / `prevB` / `prevPositions` interpolation across substeps.
- **Substepped swept contact**: moving `mesh` colliders check signed plane-crossing between `prevSubU` and `subU` to prevent high-speed surfaces from tunneling through thin cloth.
- **Gap 3 interop**: `fromGap3Garment(garment, opts)` and `toGap3Garment(state)` interoperate with `clothing.mjs` `fitGarment`, `clipping`, and `maxStretch`.

### G7.13 — Deformable cache, LOD & bake (`deformable-cache.mjs`)
- **Bounded frame cache** (`createDeformableCache`): enforces `maxFrames` and `maxBytes` with configurable `lru` or `fifo` eviction, rejecting `NaN`/`Infinity`, wrong vertex counts, and mismatched `topologyHash`.
- **Arbitrary scrubbing** (`sampleCacheFrame`): forward/backward scrubbing, linear or step interpolation, boundary clamping, optional per-read FNV-1a checksum check.
- **Corruption detection** (`verifyCacheIntegrity`): verifies topology hash, monotonic timestamps, finite coordinates, byte tracking, and per-frame FNV-1a checksums.
- **Mesh correspondence & LOD transfer**: `createMeshCorrespondence()` uses fast identity mapping for matching topology hashes or `createBarycentricTransferMap()` / `applyBarycentricTransfer()` to transfer deformation from a low-res proxy to a high-res mesh while preserving UVs, `materialIds`, and `indices`.
- **Bake contract export** (`exportClothVertexCache` / `validateDeformableBake`): emits `sculta.physics-bake` v1 with `targetKind: 'vertex-cache'`, `topologyChanging: false`, verified `topologyHash`, preserved UVs/materialIds, and per-frame checksums.

## Gap 3 vs Gap 7 benchmark (measured on Node v22.23.5)

Fixture: 6×7 cloth grid (56 vertices, 84 triangles), cotton preset, capsule collider `{ a: [0, 0.2, 0.03], b: [0, 0.8, 0.03], radius: 0.12 }`, 60 steps at `dt = 1/60s`, self-collision enabled, 4 constraint iterations.

| Solver | Total Time (60 steps) | Clipped Verts | Self-Collision Pairs | Max Stretch Ratio |
|---|---:|---:|---:|---:|
| Gap 3 `clothing.mjs` (Verlet, 1×4 iters) | `138.45 ms` | `0` | `0` | `1.0242` |
| Gap 7 `cloth-solver.mjs` (XPBD, 2×4 iters) | `68.22 ms` | `0` | `0` | `1.0021` |

Gap 7 XPBD ran **~2.0× faster** on the same fixture while reducing max stretch error (`maxStretch - 1`) from `2.42%` to `0.21%` (**~11.5× tighter**).

## Limitations & Roblox export notes

- Cloth `mesh` colliders currently perform linear triangle iteration without a BVH; high-poly animated body colliders should prefer capsule/sphere proxies or be coupled with Gap 3's `wardrobe-collider.mjs` BVH.
- Physical Android (Tecno Spark 10 Pro / Helio G88) thermal and frame-time profiling is pending integration (G7.32/G7.34–G7.35).
- Roblox Studio does not natively import arbitrary vertex caches or live XPBD cloth simulations; `vertex-cache` bakes are intended for Sculta preview/editing, draped static export, or downstream bone/cage-approximation tooling.

## Verification

```text
node --check app/src/main/assets/js/cloth-solver.mjs
node --check app/src/main/assets/js/deformable-cache.mjs
node --check tests/gap7-cloth.test.mjs
node --test tests/gap7-cloth*.test.mjs
→ 16 / 16 pass, 0 fail, 0 skipped (1008.2 ms)
```
