# Gap 15 — Import and export (12 phases)
- [x] ~~15-01 Inventory formats and define canonical scene/interchange schema, stable IDs, units, axes, color spaces and capability matrix.~~ (software verified; documented supported scope)
- [x] ~~15-02 Blender .blend interoperability through supported Blender conversion bridge; preserve source and metadata, document native versus external conversion.~~ (software verified; documented supported scope)
- [x] ~~15-03 USD composition: layers, references, variants, payloads and transforms.~~ (software verified; documented supported scope)
- [x] ~~15-04 USDZ packaging, texture resolution and validation.~~ (software verified; documented supported scope)
- [x] ~~15-05 Alembic geometry, animation and simulation caches with streaming playback.~~ (software verified for bounded, desktop-converted polygon mesh samples including topology changes; original ABC retained; read-only frame playback and static frame export)
- [ ] 15-06 FBX meshes, materials, cameras, lights, morphs, rigs and animation feature coverage.
- [ ] 15-07 Skeletal interchange: bind poses, inverse binds, weights, retargeting, root motion and interpolation.
- [x] ~~15-08 Advanced materials, PBR maps, UV sets, texture color spaces and explicit shader fallback.~~ (software verified; documented supported scope)
- [x] ~~15-09 Large multi-object import with progress, cancellation, bounded memory and atomic rollback.~~ (software verified; documented supported scope)
- [x] ~~15-10 Preserve unsupported modifiers and procedural data as opaque versioned payloads, source references and optional baked geometry; report losses.~~ (software verified; bounded inert metadata with explicit omissions and original source reference)
- [x] ~~15-11 Secure parsers, malformed input tests, path traversal and archive bomb protection.~~ (software verified; documented supported scope)
- [ ] 15-12 External round trips with Blender, Godot and Roblox Studio where supported; compare transforms, geometry, materials and animation numerically and visually. Never claim exact fidelity for unsupported formats.

Candidates: https://github.com/blender/blender, https://github.com/AcademySoftwareFoundation/OpenUSD, https://github.com/alembic/alembic, https://github.com/ufbx/ufbx, https://github.com/assimp/assimp, https://github.com/KhronosGroup/glTF, https://github.com/donmccurdy/glTF-Transform, https://github.com/mrdoob/three.js. Verify each license and actual import/export coverage.

Branch: gap15-19; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Original owner roadmap retained. Status: implementation and verification in progress. No physical or external app claim without evidence.

## Status and evidence
**8/12 software-verified.** Desktop conversion scope for Blender and OpenUSD; native GLB/OBJ/STL preflight and representative PBR, worker validation with cancellation/rollback. Alembic, full FBX/rig coverage, full procedural reconstruction and Studio remain open. Versioned opaque metadata is retained, not interpreted; pointer/external properties explicitly omitted. See [detailed implementation and QA](gap15-evidence.md).

## Continuation — native binary FBX scene attributes

15-06 now supports perspective and orthographic cameras plus point, directional and spot lights in the actual native binary exporter, including animated camera transforms, nested child transforms, projection, cone and numeric color/intensity. Independent Blender Y-up/Z-up tests and mobile-size Chromium import/project reopen/export pass. Native ASCII FBX remains unchanged; photometric light fidelity, dynamic independent aim, advanced material/UV support and broad external Studio coverage remain open. See [camera/light continuation evidence](gap15-camera-light.md). **8/12 software-verified; no full-phase completion claimed.**

Native binary FBX now retains four contiguous UV channels and scalar metallic, roughness, opacity and normal strength approximations. UV dimensions and coordinates are validated in preflight and actual writer. Blender independently recovered four UV layers and numeric PBR values on a fixture; advanced maps and shader semantics remain open. See [material/UV continuation](gap15-material-uv.md).

Trusted desktop Alembic fixed-topology bridge now bakes bounded sampled geometry to native editable GLB morph clips with source reference, exact integer-frame replay and explicit topology-change refusal. [Alembic evidence](gap15-alembic-evidence.md). 15-05 remains open for native streaming/general simulation caches.
Wave 3: packed metallic/roughness data now exports as independent embedded scalar maps with factors baked and explicit linear UV0 validation. Actual browser canvas/native FBX and official Blender verified five maps, Non-Color linked sockets and per-pixel accuracy. See [wave 3 evidence](gap15-material-uv.md#wave-3--embedded-linear-roughnessmetallic-maps); advanced shader/UV semantics remain open.

Wave 4: cross-axis root motion retarget now corrects translations as well as orientations, rejects malformed/stale maps and bounds costly bakes before sampling. Native same-scene editable-rig MCP transfer replaces the earlier disconnected starter-document route; source is retained and explicit target replacement is reviewed. Independent Blender baked target vertex max error 4.77e-7 m. See [retarget evidence](gap15-retarget.md); actual Chromium same-scene approve/deny/rollback/project reopen and both GLB/FBX export passed; Blender independently verified source/target Timeline 0/27.5/55° (worst 1.1e-5°). External arbitrary rig and retarget metadata not claimed.

Wave 5: actual mobile Chromium multi-UV/PBR editor save/reopen and FBX export now passes; independent Blender recovered all four UV sets exactly and scalar PBR values to 2.38e-8. Retarget preserves authored off-grid holds and bounded cubic oversampling, tested at 0.437 s step transition and cubic max live-vs-baked error 0.000270 m; 30/30 focused tests. Physical Android/Studio and broader production fidelity remain deferred.

## Continuation QA — Alembic streamed mesh samples

**9/12 software-verified**, pending 15-06/07/12. Native isolated preview now streams bounded converted frame slices of changing-topology and fixed polygon Alembic caches. Actual Chromium touch and independent Blender verified five-frame cache including 32→128 triangles, per-frame maximum world-position error 1.3328e-7m, byte-identical selected GLB export, native pause and unchanged editable scene. See [indexed stream cache evidence](gap15-stream-cache.md); prior morph-only limitation above applies to the earlier checkpoint. Raw native ABC parsing, arbitrary volume/particle/curve simulation, external shader reconstruction and Android physical playback speed remain unsupported/unverified.
