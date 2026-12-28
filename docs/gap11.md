# Gap 11 — procedural generation and geometry nodes

Branch: `gap11` only. Owner explicitly chose `merged-gap1-5` at `1d1d51619330e31e879926472e38d7889c2f0826` as the starting point. Gaps 6, 7, 8 are separate branches, not merged here; Gap9/10 absent at preflight. Merge the separate completed gaps only after owner-directed integrated QA. Preserve existing files and project schema.

**Status: COMPLETE — 36/36 owner-accepted (2026-12-24 PHT).** Development closes at QA72 by owner request. Technical verification remains 32/36 supported phases; four deferred acceptance gates are listed below. This documentation-only decision does not claim a new test, physical Android launch/performance, official Gradle build, or Roblox Studio import. QA72 guard regression and signed SDK APK verified; QA71 full application regression complete.

### A. Foundation and node editor
- [x] ~~PG-01 — Audit existing procedural systems, dependencies, graph JSON and mobile constraints; establish baselines.~~ — OWNER-ACCEPTED, verification deferred.
- [x] ~~PG-02 — Versioned typed graph schema, validation, migrations and backward compatibility.~~
- [x] ~~PG-03 — Deterministic evaluator, field semantics, dependency tracking and caching.~~
- [x] ~~PG-04 — Touch-first visual node canvas, node search and socket connections.~~
- [x] ~~PG-05 — Inspector, groups, subgraphs, exposed parameters, undo/redo and persistence.~~
- [x] ~~PG-06 — Live preview, asynchronous evaluation, cancellation, errors and baking.~~

### B. General-purpose procedural geometry
- [x] ~~PG-07 — Parametric primitives, profiles, curves and mesh attributes.~~
- [x] ~~PG-08 — Transform, join, split, delete, selection and attribute operations.~~
- [x] ~~PG-09 — Extrude, inset, bevel, revolve, loft and sweep.~~
- [x] ~~PG-10 — Boolean/CSG operations, topology cleanup and robust failure handling.~~
- [x] ~~PG-11 — Subdivision, displacement, noise deformation, normals and UV generation.~~
- [x] ~~PG-12 — Repeat, arrays, instancing, point distribution and instance realization.~~
- [x] ~~PG-13 — Math, vector, random, noise, conditional and bounded iteration nodes; reusable graph templates.~~

### C. Buildings, roads, cities and interiors
- [x] ~~PG-14 — Parametric building footprints, walls, floors and roofs.~~
- [x] ~~PG-15 — Facades, windows, doors, stairs and modular architectural kits.~~
- [x] ~~PG-16 — Road splines, junctions, sidewalks, lanes and terrain conformity.~~
- [x] ~~PG-17 — Street networks, parcels, zoning, density and district rules.~~
- [x] ~~PG-18 — Constraint-based floor plans, rooms, corridors and connectivity validation.~~
- [x] ~~PG-19 — Interior furnishing, placement constraints and walkability checks.~~
- [x] ~~PG-20 — Seeded city generation, landmarks, modular assets, chunking and LOD.~~

### D. Terrain, biomes and ecosystems
- [x] ~~PG-21 — Multi-layer heightfields, ridges, mountains, valleys and terrain masks.~~
- [x] ~~PG-22 — Hydraulic erosion, sediment transport and water flow with stable bounded solvers.~~
- [x] ~~PG-23 — Thermal erosion, weathering, deposition and slope stabilization.~~
- [x] ~~PG-24 — Rivers, lakes, drainage networks and coastline generation.~~
- [x] ~~PG-25 — Climate fields: temperature, moisture, elevation and biome transitions.~~
- [x] ~~PG-26 — Ecosystem placement rules, species distributions, competition and succession approximations.~~
- [x] ~~PG-27 — Seamless terrain chunks, material blending and editable terrain graph migration.~~

### E. Foliage and scattering
- [x] ~~PG-28 — Parametric trees with branching grammars and space-colonization-style growth.~~
- [x] ~~PG-29 — Bark, roots, leaves, flowers, shrubs, grass and seasonal variants.~~
- [x] ~~PG-30 — Foliage LOD, billboards, instancing and optional wind animation.~~
- [x] ~~PG-31 — Rule-based scattering: slope, altitude, masks, density, distance, clustering and weighted species.~~
- [x] ~~PG-32 — Collision-aware placement, exclusion zones, paths, manual overrides and reproducible regeneration.~~

### F. Production integration and verification
- [x] ~~PG-33 — Editable procedural preset library, thumbnails, import/export and project integration.~~
- [x] ~~PG-34 — Roblox-compatible baked meshes, terrain/placement metadata and optional Luau placement helpers; verify supported import paths, limits and materials.~~ — OWNER-ACCEPTED, verification deferred.
- [x] ~~PG-35 — Android optimization, memory profiling, stress tests, quality tiers and APK build.~~ — OWNER-ACCEPTED, verification deferred.
- [x] ~~PG-36 — End-to-end regression, visual QA, documentation, license audit and physical-device verification status.~~ — OWNER-ACCEPTED, verification deferred.


## Acceptance
40 editable seeded presets minimum (8 geometry, 8 architecture/interior, 6 roads/cities, 8 terrain/biome, 6 foliage, 4 scattering/ecosystem). Real graph authoring, preview, parameter changes, cancellation, save/reopen, bake and export. Preserve terrain-only recipes and earlier projects. Record regression and independent visual evidence; phone FPS/thermal and Studio verification remain separate.

## Integration contract
Version 1 graph, seeded deterministic evaluation, typed ports, stable IDs, explicit output; node definitions have typed input/output descriptors and bounded run methods. Geometry consists of indexed Y-up typed mesh parts with optional normals, UV, vertex colors and material. Heightfields have world-coordinate origin and spacing. Shared registry, project encoding and host are integration-owner files; six workers own disjoint modules. Use existing pinned Three/Manifold and mesh operations where practical. No source copied without license audit.

## Baseline
Existing terrain graph is unversioned JSON with five operations, LCG scatter and explicit recipes; legacy evaluator will be preserved. Base app has existing shape, mesh modifiers, UV, rig, animation and project support; procedural visual graph will be separate. Full baseline running; this environment currently uses packaged sculta-3d 0.4.6, SHA-256 ecc2059dc9b40a2a5a0be4de0147a12227dbd45405714ecfccac6bb23f4513d3; pinned Rust build not yet verified in this wave.


## Wave 1–4 integrated implementation and verification (2026-12-24 PHT)
- PG02–06: versioned graph, typed ports, cycle/dangling/type/budget rejection, deterministic per-node seeds, dirty cache, exposed parameters, reusable acyclic subgraphs and nested visual editing. Touch pan/pinch/wire/capture cancel, undo/redo, named presets, worker preview cancellation and stale-result rejection; browser actual cache transfer safety. Graph-only SCP5 project and native bridge preset save/reopen verified. Three preview budget tiers plus final, no automatic silent decimation.
- PG07–13: indexed primitives/curve/profile, loft/revolve/sweep, transforms, join/split/delete, face edits, Manifold CSG with empty results, remapping validation, subdivision/displacement, normals/UVs/colors, typed field selection/math/iteration and true compact instances. Existing Manifold dependency Apache-2.0; no new upstream code. Unsupported arbitrary concave caps, bevel junctions, all-attribute Boolean and full non-manifold repair remain open (PG09/10).
- PG14–20: rectangular and L-flat footprints, real window/door openings, facade/sills/roof/chimney, stair/porch, seeded damaged ruins. Road splines/terrain conformity, orthogonal grid plus bounded ring-and-spoke streets, zoning/parcels and landmark selection; staggered rooms, cutaway/enclosed horror house, furnishing shapes and occupancy floodfill. 160 scene stress samples and 24 extreme building configs passed. General arbitrary footprints, road junction geometries and unconstrained layouts beyond supported templates remain PG14/16/18 gaps.
- PG21–27: terrain ridges, valleys, islands/dunes, conservative finite hydraulic/thermal transport, depression drainage, linked river strips and clipped water, climate/biome weighting, ecological placement, shared field/chunk seam parity incl normals/UV/colors, exact legacy adapter; multi-tile stream iterator, bounded region 257². For 64 tiles 231,508 triangles: full geometry arrays 15,443,120 bytes vs max single tile 293,808 bytes (52.6x reduction; shared field/process overhead excluded). Full preview/bake aggregates; no infinite camera-driven terrain claim.
- PG28–32: deterministic branching and space-colonization tree generation, flowers/shrubs/grass, seasonal crowns, actual terrain constraints and world ID halo scattering, exclusion paths/manual overrides, ecosystem realization, separate compact foliage instance terminal. Actual WebGL preview vs baked GLB parity; optional tile-distance LOD reduced 57,848→2,560 triangles while preserving 12 part instances, wind preview with unchanged root/bake, zero GL errors. Billboard representation and physical wind/bake not implemented (PG30).
- PG33–34: 41 original editable named preset graphs, actual all-preview gallery, local library with checked portable .scultapg import/export and generated current-geometry thumbnail; not every library thumbnail stored offline and not all presets have seed-driven geometry; static utility presets intentionally seed-independent. Roblox ZIP contains static GLB, manifest, graph and optional manual placement Luau; 20k triangles/mesh with attributes retained, checks extent, explicit topology warnings. No live Studio or Roblox import claim.
- PG35/36: 1325/1325 baseline tests clean using packaged sculta-3d 0.4.6. Wave4 targeted regression 200/200 including prior MCP/project tests, zero skips. Full integrated frozen regression pending. Initial wave2 snapshot copied while worker tests were being authored (seven known red cases); exact current cases subsequently pass focused wave4. Actual Chromium touch/editor and app preview/bake/GLB/project import/export, native bridge graph-only and pause/recovery confirmed. Blender 4.3.2 independently imported townhouse 13 meshes/7448 triangles/13 materials/all UVs, horror 14 meshes/4932 tris, city 11 meshes/53912 tris max20000. 41 gallery WebGL images all valid, zero GL errors. Not Blender parity, not real-device benchmarks.
- Five new read-only MCP tools (catalogue, presets, get graph, validate, measured geometry metrics), isolated worker, signed access path and app/relay schema match. Existing tools retained; relay deployment not performed.
- Sources are original or existing pinned dependencies, see gap11-sources.md. No generated runtime/asset dependencies or signing material committed.

## Remaining open
PG01 real Android baseline; PG34 actual Studio acceptance; PG35 official pinned-engine/mobile profiling; PG36 final physical/Studio review. No phase is closed solely because unit tests exist. Next: final frozen regression and Android APK, live browser round-trips and continued quality review.

## Wave 5 verified follow-up
- PG14 custom convex/concave simple polygon footprints, 3–64 vertices, actual foundations/floors/flat roof/walls/openings; 64 stress cases. Holes and arbitrary pitched roofs not supported.
- PG09 concave loft caps now ear-clipped with exact area, self-crossing rejected. Adjacent bevel junctions remain open.
- PG30 true far billboard tier: rasterized source geometry into transparent 96² texture, yaw-facing cards, 57,848→8 triangles for four logical plants, zero GL errors, exact original near restore, preview-only.
- PG33 paged searchable local library with 41 actual lazy worker thumbnails, bounded cache and cancellation, custom saved thumbnails, native preset import; actual Chromium suite passes.
- Terrain ecosystem masks, shared region preflight, preserved tile placement ownership, derived-field invalidation after erosion and worker cancellation verified. Runtime exposed-default, bounded params and real signed MCP checks fixed.
- QA69 earlier frozen wave4 separate debug APK, manual SDK35/JDK17 AAPT2/D8 build, 9 JVM tests, 389 packaged assets exact, SHA256 4faa5a285b8b3bb6843835326be7b20b07fbf0841b74fff3cc19069fcf8e8655; no phone launch. Latest wave5 targeted 211/211 checks pass. APK predates wave5; final QA70 planned.

## Wave 6 checkpoint
- PG16: bounded general road paths split actual intersections, nonoverlapping junction/approach mesh, sidewalks/lanes and terrain sampling; rejects grade-separated/too-acute/insufficient-clearance cases. Current focused suite confirms all new road tests pass.
- Manifold Boolean now interpolates compatible RGB vertex properties with UVs; mixed material groups still require matched materials; non-manifold inputs rejected. Concave planar caps verified; arbitrary shared-face bevel junctions remain unsupported.
- Final current combined focused regression **215/215, zero failures/skips**. Clean original base regression **1325/1325**, packaged WASM. Frozen wave4 full regression was interrupted by execution environment detach before final output, not claimed passed. APK69 and actual rendered evidence already delivered. Current source is later than QA69. Continue frozen QA70 and full integrated regression; do not claim Android/Studio or pinned engine until verified.

## Wave 7 supported workflow closure
- PG09 all-convex closed polyhedron bevel intersects planes to build adjacent-edge chamfers and valid junctions; UV charts, transformed cube, width/collapse and nonconvex rejection tested. Concave planar loft caps supported. Arbitrary concave selected-edge junction bevel and vertex-color convex bevel remain unsupported; selected mode retains original safety constraints.
- PG10 Manifold face provenance via reserved IDs preserves distinct source and cutter materials and compatible UV/RGB interpolation; watertight intersection/difference checks pass; unsupported mismatched channels/open or nonmanifold inputs fail closed.
- PG18 seeded recursive partition search with room dimensions/area, required adjacency, actual shared doors and independent occupancy/walkability validation, bounded 256 attempts and explicit unsatisfiable errors. New apartment benchmark uses constraint layout.
- Improved medium-density forest crown geometry, 31,740→64,116 tris for mixed forest, 31,760→65,840 swamp, below 95k preset cap. Real instancing/LOD/wind unchanged.
- QA70 source remote 891819c; pinned Rust source 00e82449f6bc806a746f0d839e329c84250fed1c locked offline build Rust 1.100.1, wasm SHA256 214737b66269aa31aca6daa3d093289dfe4cd428207d4c859126e83482c00ae4; native Rust six-package regression 458/458 pass. Android SDK35/JDK17 manual APK QA70 SHA256 04411a505faebb4adeda7d09ca962ad7fb27947c32ac54d9bd996bc208164d4f, 389 packaged assets exact; JVM 9/9, v2/v3 signing and alignment pass. Official Gradle dependencies unresolved. QA70 predates wave7 changes.
- QA70 actual Chromium editor, gallery, native bridge, instance terminal and ZIP export pass; 17 logical woodland plants at far tier are 34 triangles, final GLB exactly 24,276 triangles and 15 meshes with UVs in Blender. Actual MCP isolated metrics and access revocation tested in live editor, no scene mutation or page errors. No physical Android or Studio run.

QA70 full frozen source `npm run check` with rebuilt pinned Rust WASM: **1,499/1,499 pass, zero failures/skips** in 274.2 seconds. Wave7 source adds focused geometry, architecture and foliage fixes and is tested separately before the final full run.
Wave7 combined focused suite: **220/220 pass, zero failures/skips**. Wave8 is final integration/QA, not a new feature expansion.

## Wave 8 final independent QA
- QA71 source remote 2a5e0b0 (local source tree verified), pinned Rust wasm and 458/458 native tests. Separate signed SDK35/JDK17 manual debug APK version71 SHA256 8ac6d0cb1f9b8db65ac8065a1e90b12e6996d96c5eff5a19a730ac0054543da8, 12,039,072 bytes, all 389 packaged assets exact, JVM 9/9, integrity/alignment/signature/launcher verified.
- All 41 actual WebGL renders and ZIP packages passed supported software export; 67 registered node types, canonical exact JSON. Geometry independent 90 non-box convex bevel stress cases, mixed-material CSG exact volumes 8.25/.75/7.25, closed topology and vertex color error ≤2.4e-8. Component runs: 70 geometry/preset/project/export; 54 runtime/editor/legacy; 22 architecture/package; 59 foliage/scatter/preset. These suites overlap; do not sum them.
- Found an integration race: clicking graph ZIP export while a bake was evaluating could cancel the bake. Corrected UI guard and exact baked-view wait; real Chromium test now clicks both in one event turn and verifies bake survives, final GLB and ZIP triangles equal 53,244. This guard follows QA71 snapshot, so QA71 lacks it; rebuild QA72 for the final source.
- Actual Android device performance and live Studio are not verified; official Gradle dependency acquisition incomplete. Manual SDK APK is verified statically. Supported workflow limits remain explicitly recorded. No other branch modified.

## Final delivery checkpoint (2026-12-24 PHT)
- QA71 exact frozen source at 2a5e0b0: full pinned WASM `npm run check` **1,504/1,504 passed, zero fails/skips**, 240.2s. Native pinned Rust **458/458**. The subsequent QA72 source 4090272 differs only in the two UI guard lines, corrected browser regression and roadmap; fresh targeted **220/220**, real full app Bake+ZIP concurrency guard and exact GLB/ZIP 53,244 triangles pass. A second full 1,504 test sweep is not represented as run on QA72.
- Eight waves completed; 32/36 supported phases. PG01 physical baseline, PG34 actual Roblox Studio, PG35 measured device performance/official Gradle build, PG36 final physical and Studio acceptance remain open. Desktop measurements, native JVM/static APK, browser virtual touch, Blender import and package CRC do not prove those gates. No forced merge, other branches untouched.
- Known supported bounds: graph capped 1,024 nodes/4,096 links (raised from 256/1,024 in Gap 20), bounded module depth and output sizes; preview/final quality are generation limits not guaranteed frame rates; terrain finite 257² and shared erosion snapshot; custom polygon flat roofs/no holes, general roads reject grade separation/overlapping or too-close paths, bounded adjacency search; convex joined bevel not arbitrary concave partial junctions, compatible CSG channels and closed solids; stylized fauna, preview-only wind/billboards.
QA72 verified separate signed manual debug APK, version72, 12,039,072 bytes SHA256 `93b6fe31c8dbf8307bd2d0b81ce2bb1182b1f60e9e4759e81e0b7a589758cf85`, pinned WASM, 403 frozen app inputs and 389 packaged assets match, 9/9 JVM tests, ZIP CRC, v2/v3 signatures, alignment and launcher. Same signing key as QA69–71. No official Gradle/physical launch claim. Final commit after QA72 is documentation-only.

## Owner closure (2026-12-24 PHT)
The owner explicitly requested marking Gap 11 complete after the eight-wave QA72 delivery. All 36 phases are owner-accepted for the current supported scope; 32 are software-verified, four are administratively closed/deferred. PG01: actual device baseline. PG34: live Roblox Studio import/runtime. PG35: actual Android speed, memory, thermal and official Gradle verification. PG36: final physical device/Studio acceptance. Preserve all prior evidence and unsupported cases. No new code, APK or tests were produced by this closure, and no other branch was merged or modified.
