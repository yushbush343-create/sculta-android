# Sculta Gap 7 — Fracture & Destruction Notes (G7.24, G7.25)

**Worker:** `fracture`  
**Branch:** `gap7-fracture`  
**Owned files:**
- `app/src/main/assets/js/fracture-core.mjs`
- `tests/gap7-fracture.test.mjs`
- `docs/gap7-notes/fracture.md`

## Open-Source Research Comparison

| Source | Version / Ref | License | Algorithm | Commercial / Redistribution Notes | Comparison vs `fracture-core.mjs` |
|---|---|---|---|---|---|
| **Blender Cell Fracture** | Blender 4.x (`object_fracture_cell` add-on) | GPL-2.0-or-later | 3D Voronoi cell generation clipped against source object via Boolean modifier | Copyleft (GPL); reference only — do **not** vendor code into Sculta APK | Inspired interior material slot separation, seed determinism, and mass-from-volume calculation |
| **Voro++** | `v0.4.6` ([math.lbl.gov/voro++](https://math.lbl.gov/voro++/download/)) | Modified BSD (LBNL/DOE) | Cell-based 3D Voronoi half-space plane clipping per particle | Permissive BSD; C++ library (requires WASM build + bindings if vendored) | `fracture-core.mjs` implements the same convex half-space perpendicular-bisector clipping principle directly in pure JS with zero extra dependencies |
| **CGAL** | 5.x/6.x (`Polygon_mesh_processing` corefinement & Nef polyhedra) | GPL-3.0-or-later (selected packages LGPL-3.0+) | Exact predicates/constructions on triangulated surface meshes & Nef complexes | Heavy C++/GMP toolchain and GPL risk for corefinement/Nef; reference only | Useful for exact degenerate edge handling reference; overkill for mobile Android interactive budgets |
| **manifold-3d** | `4.0.0` (already present in Sculta engine assets) | Apache-2.0 | Guaranteed-manifold triangle mesh CSG booleans via WASM | Permissive Apache-2.0; already audited in repo | Recommended future path for **non-convex** source meshes via CSG intersection against Voronoi cells |

## Implementation Summary

### G7.24 — Deterministic Seeded Voronoi Fracture Authoring
- `fractureMesh(sourceMesh, opts)` clips a closed, outward-wound convex mesh against exact perpendicular-bisector half-spaces from Mulberry32-seeded Voronoi sites (`createSeededRng` from `physics-contract.mjs`).
- Each cut plane generates an outward CCW-wound cap polygon using an orthonormal tangent basis `(tangentU, tangentV)` with:
  - separate `interiorMaterialId` (distinct from exterior `materialId` and exposed via `faceMaterialIds` + `materialGroups`),
  - finite planar UVs scaled by `uvScale`,
  - exact `neighborSeed` tagging for zero-ambiguity bond area extraction.
- Polygons with >3 vertices are fanned from their interior centroid so collinear vertices along triangulated coplanar quad diagonals never produce zero-area skipped triangles or T-junction open edges.
- `measureMeshTopology` verifies `openEdges === 0`, `nonManifoldEdges === 0`, `directedMismatch === 0`, signed volume, surface area, and centroid using `AREA_EPS = 1e-15` so valid microscopic corner slivers stay watertight.
- Each fragment is recentered around its exact tetrahedral volume centroid (`position` holds the world-space offset so `localPos + position === originalWorldPos`), with mass proportional to `fragVolume / sourceVolume` and diagonal AABB inertia tensor.
- Rejects `null`, empty, non-finite (`NaN`/`Infinity`), out-of-bounds index, inverted-winding (negative signed volume), and invalid parameter inputs using `failResult` + `makePhysicsIssue`.

### G7.25 — Breakable Bond Graph, Progressive Failure & Budgets
- `buildFractureGraph(fragments, bonds)` builds the active adjacency graph from canonical shared-face bonds (`strength = cohesion * contactArea`, `damage` in `[0, 1]`, `broken`, `breakTime`).
- `createFractureSimulation(config)` initializes a pure JSON-serializable `sculta.fracture-sim` v1 state with strict `budgets` (`maxFragments`, `maxDepth`, `minFragmentVolume`).
- `applyImpactImpulse(state, impact)` is snapshot-safe (does not mutate input state):
  - attenuates impact over `radius`, accumulates progressive bond damage, breaks bonds at threshold,
  - recomputes anchored connected components (`static` while connected to an anchored fragment, `dynamic` once detached),
  - transfers linear and angular impulse to dynamic fragments and wakes them,
  - optionally triggers progressive secondary fracture on high-energy impacts using deterministic child seeds while strictly enforcing `maxFragments`, `maxDepth`, and `minFragmentVolume` (emitting `budget-capped` events instead of growing uncontrollably).
- `stepFractureSimulation(state, dt)` integrates debris with semi-implicit Euler, damping, quaternion normalization (`xyzw`), oriented AABB ground collision (`restitution`, `friction`), and velocity-threshold sleeping.
- `createFractureBakeContract(state, opts)` emits a validated `sculta.physics-bake` v1 descriptor via `createBakeSampleContract({ targetKind: 'mesh-sequence', topologyChanging: true, ... })`.

## Verification Evidence

- **`node --check` target:** `app/src/main/assets/js/fracture-core.mjs` — clean.
- **Unit tests:** `node --test tests/gap7-fracture*.test.mjs` — **8 / 8 pass**, 0 fail, 0 skipped (~583 ms).
- **20-seed stress benchmark** (`4 × 2 × 0.5 m` wall, `12` cells/seed, `density = 2400 kg/m³`, `cohesion = 30`):
  - `totalFrags`: `240`
  - `totalWatertight`: `240` (**100.0%**)
  - `totalBonds`: `530`
  - `maxVolErr`: `8.881784197001252e-16 m³`
  - `maxMassErr`: `1.8189894035458565e-12 kg`
  - `avgFractureMs`: `11.84 ms` (Node pure JS, no WASM)

## Limitations & Follow-Up

- **Convex clipping scope:** The pure-JS half-space clipper assumes convex closed input meshes (boxes, slabs, walls, pillars, convex hulls). Non-convex concave meshes should intersect Voronoi cells via the existing `manifold-3d` WASM module during coordinator integration.
- **Debris-vs-debris collision:** Lightweight `stepFractureSimulation` handles ground plane bounce, damping, and sleeping for deterministic Node/preview replay; full fragment-vs-fragment rigid contacts route through the Jolt rigid-body solver during Gap 7 integration.
- **Roblox export:** Roblox Studio does not natively execute Sculta's fracture graph or progressive bond solver. Export pre-fractured static fragment meshes with collision proxies or a `mesh-sequence` bake summary; mark live dynamic fracture unsupported in export preflight.
- **Physical Android / Studio checks:** Not run in this worker slice (tracked by coordinator in `docs/gap7.md`).
