# Gap 4 · Materials and texturing

**22/30 verified.** The foundation is Gap 2 at `dd86dcd634031c170ef0da55048c80be91ee90bc` (25/25 recorded). All development here targets `gap4`. The owner authorized using the Gap 4 brief alone. The companion prompt was unavailable.

## Original requirements

- [x] ~~🔴 Full shader node editor.~~ (typed material graph with six PBR outputs)
- [ ] 🔴 Procedural material generation.
- [x] ~~🔴 UDIM and multi-tile texture workflows.~~ (up to four occupied tiles per material)
- [x] ~~🔴 Substance Painter-style smart materials.~~ (static single-tile surfaces with reapplication)
- [x] ~~🟠 Advanced texture baking.~~ (supported static surfaces, same-order cages)
- [x] ~~🟠 Texture layers, blending modes and masks.~~
- [x] ~~🟠 Automatic UV unwrapping and island packing.~~ (static texture-editor scope)
- [ ] 🟠 Realistic skin, hair, glass and fabric shaders.
- [ ] 🟠 High-resolution texture memory management.

## Roadmap and acceptance criteria

### A. Foundation and shader nodes
- [x] ~~Phase 1 — Audit existing material, rendering, UV and texture systems.~~ Inventory code paths, data limits, risks, and a reproducible end-to-end fixture.
- [x] ~~Phase 2 — Research and benchmark mature open-source material systems.~~ Screen licenses and alternatives, inspect typed graphs and benchmark original host systems.
- [x] ~~Phase 3 — Implement an extensible shader node graph architecture.~~ Verify typed reusable graph data, bounded evaluation, deterministic edits, migration and project round trips.
- [x] ~~Phase 4 — Implement a complete visual shader node editor.~~ Exercise touch and keyboard wiring, disconnect, move, pan, zoom, inspect, preview, history and recovery.
- [x] ~~Phase 5 — Implement shader compilation, graph validation and error handling.~~ Compile connected shaders, verify output, graph diagnostics, resource limits and clean cancellation.
- [x] ~~Phase 6 — Implement reusable node groups, custom nodes and material presets.~~ Create, save, reload and reuse parameterized subgraphs and custom operations across projects.

Support mathematical operations, color processing, texture sampling, procedural noise, coordinate transformations, mixing, masks and PBR shading. Support connections, previews, undo/redo, serialization and reusable graphs.

### B. Procedural materials
- [x] ~~Phase 7 — Procedural noise, patterns and texture generators.~~ Check seeded coherent noise, cells, patterns, transformed coordinates and adjustable scales.
- [ ] Phase 8 — Realistic PBR material generation. Compare lit multi-map surfaces under fixed lights with reference materials and verify linear values.
- [x] ~~Phase 9 — Blocky, pixelated, retro and stylized material generation.~~ Inspect pixel grid alignment, palette, blocks and retro shading across resolutions and exports.
- [ ] Phase 10 — Procedural wood, metal, concrete, stone, plastic and organic materials. Inspect six material families up close, including independent controls and response under changing light.
- [x] ~~Phase 11 — Seamless texture generation and procedural variations.~~ Measure boundary continuity, repeated slabs and cross-resolution agreement for each tileable generator.
- [x] ~~Phase 12 — Reference-image-assisted material and texture creation.~~ Derive editable maps and palettes from licensed or user references, verify color handling and provenance.

Support adjustable parameters, deterministic seeds, reusable presets and resolution-independent generation where practical.

### C. Smart materials and texture painting
- [x] ~~Phase 13 — Substance Painter-style smart material architecture.~~ Serialize editable stacks with explicit mesh inputs, dependencies and invalidation after topology edits.
- [x] ~~Phase 14 — Geometry-aware dirt, rust, scratches, edge wear and weathering.~~ Validate spatial response to curvature, orientation and AO on both recessed and exposed surfaces.
- [x] ~~Phase 15 — Texture painting, projection painting and brush controls.~~ Test brush pressure, falloff, seam projection, occlusion, cancellation and stroke replay.
- [x] ~~Phase 16 — Texture layers, groups, blending modes and masks.~~ Check group order, blend arithmetic, alpha, masks, undo, save and reload against pixel fixtures.
- [x] ~~Phase 17 — Procedural masks, generators and non-destructive filters.~~ Edit and reorder procedural masks and reversible filters without altering source pixels.
- [x] ~~Phase 18 — Multi-channel painting and material editing.~~ Paint synchronized channels and verify independent color spaces, undo and persistence.

Smart materials must react to geometry, curvature, orientation and ambient occlusion. Random noise overlays alone are not realistic weathering.

### D. UVs, UDIM and texture baking
- [x] ~~Phase 19 — Automatic UV unwrapping and seam management.~~ Test seam add/remove, unwrap quality, shared geometry contract and subdivision retention.
- [x] ~~Phase 20 — UV island packing, texel density and distortion correction.~~ Measure utilization, overlap, padding, density and stretch on irregular meshes.
- [x] ~~Phase 21 — UDIM and multi-tile texture workflows.~~ Edit, save and reopen multiple real tiles, preserve source UVs and compare atlas and split exports.
- [x] ~~Phase 22 — Normal, ambient occlusion, curvature, position and thickness baking.~~ Compare all five fields against known shapes, verify tangent convention and edge padding.
- [x] ~~Phase 23 — High-poly to low-poly texture baking.~~ Check correspondence, high-to-low detail and missing hits on aligned and offset pairs.
- [x] ~~Phase 24 — Baking validation, cage controls, padding and artifact correction.~~ Exercise custom cages, skew and miss warnings, dilation, repair, undo and stale cancellation.

Preserve full UDIM authoring. Provide Roblox-compatible atlas conversion, material splitting or baking where necessary. Coordinate shared UV and baking implementations with Gap 3.

### E. Advanced shaders and optimization
- [ ] Phase 25 — Realistic skin and organic surface shaders. Inspect under multiple lights, skin and creature references and baked fallback on supported meshes.
- [ ] Phase 26 — Realistic hair, glass, fabric and advanced surface shaders. Check anisotropy, transmission and fabric response, portable fallback and source fidelity.
- [ ] Phase 27 — High-resolution texture processing and memory management. Prove all eight sizes on supported hardware or external workers with bounded tile residency and cancellation.
- [ ] Phase 28 — Android GPU optimization, adaptive previews and texture caching. Measure frame time, adaptive quality, cache bounds, cleanup and compressed mip behavior.

Provide baked or simplified Roblox-compatible representations of advanced shaders without removing original authoring capabilities.

### F. Integration and validation
- [ ] Phase 29 — Complete editor, MCP, project storage and Roblox material export integration. Round-trip projects, drive tools via MCP and compare exported static objects in Studio.
- [ ] Phase 30 — Production asset validation, visual benchmarks, regression testing and Android performance verification. Validate all named assets and device tiers with visual comparisons, regression, profiler and APK records.

## Baseline audit and integration boundary

* `material-core.mjs` supports five presets, tint, emission, opacity and metallic/roughness. Glass uses transparency. The viewport uses Three.js with material, solid, rendered and clay views. Render settings cover lighting, shadows, exposure and blur. PNG output is limited to 2048 and animated PNG to 120 frames.
* `texture-editor.mjs` targets static indexed meshes of at most 30k triangles with one material. UV paint uses 256/512/1024 surfaces with 6/6/3 layers, five blends and bounded raster undo. Base and emission use sRGB. Roughness, metalness, AO and tangent normals are data maps. `uv.mjs` tracks paintings by base texture. Project snapshots store these in scultaPaint. GLB carries baked maps. Older projects have no graph.
* `material-nodes.mjs` and `bake.mjs` provide an eight-step scalar recipe with limited backward links, two ramp colors and a local library. Keep those controls and recipes. MCP already exposes material properties and base paint. A typed graph needs named inputs, shared sources and explicit output types.
* Existing seam cuts, dominant-axis projection, shelf packing and density/overlap checks cover one tile. Aligned high-to-low bake supports 100k source triangles, normal/AO/unsigned curvature, a 90% hit threshold, 2px dilation and up to four samples through 512. These are baselines for phases 19–24.
* Gap 3 at `afd610d` changes the viewport, UV projection, character UVs, app and MCP. Keep graph processing independent of mesh ownership. Use existing paintings and material channel boundaries. Coordinate any changes to shared UV, subdivision, renderer, baking, character and export code before integration. Do not merge the concurrent branch.

## Research and provenance

The runtime already ships Three r180. Keep its PBR renderer and glTF exporter and feed them ordinary maps. The MIT grant covers commercial use, modification and redistribution with the copyright and permission notice. Local imports are rewritten during preparation. See [notices](../THIRD_PARTY_NOTICES.md). No candidate engine, dataset, AI weights, shader source or texture was added to the runtime.

Blender's node tree separates socket links from default values. MaterialX standard library definitions (add, multiply and mix) give inputs explicit types. Material Maker uses a visual graph over Godot. Adopt named, typed, validated ports and reusable descriptions. Avoid running user code or requiring a native DCC or a second rendering engine inside WebView. Compare compile time separately from evaluation. Babylon and Filament need renderer integration, while FastNoiseLite is a smaller noise candidate. Evaluate true periodicity before choosing a noise library. For UVs compare xatlas chart generation and packing against current cuts on identical inputs. For painting compare grouped compositing with Krita and Pixelorama. Evaluate tiled image processing and KTX2/Basis against peak decoded memory, including WASM overhead.

The following links pin the material reviewed. These are screening results. GPL host tools stay separate. MPL, GPL, bundled code and mixed licenses require per-file review. Apache distributions need license and applicable notices, change marking and patent review. MIT and BSD require retaining notices. Recheck maintenance, exact revision, mobile performance, modification and commercial redistribution rights before any adoption. After two failed repair approaches revisit the architecture and alternatives before patching again.

| Source | License screening | Role |
|---|---|---|
| [blender/blender 32f5fdce](https://github.com/blender/blender/blob/32f5fdce0a0a571a39198edf8d7b5d719bf59f2c/COPYING) | GPL | Host benchmark |
| [RodZill4/material-maker 8ab66fa7](https://github.com/RodZill4/material-maker/blob/8ab66fa760e241a125cfcacf54a204778d349f51/LICENSE.md) | MIT | Research only |
| [mrdoob/three.js 0af9729d](https://github.com/mrdoob/three.js/blob/0af9729d0c143a86a1d725d6e2c3ad83301f3f34/LICENSE) | MIT | Existing runtime |
| [AcademySoftwareFoundation/MaterialX 270b5cf2](https://github.com/AcademySoftwareFoundation/MaterialX/blob/270b5cf2ae2be24a3b6ef4b0569f1c93038dda1d/LICENSE) | Apache-2.0 | Host benchmark |
| [godotengine/godot 01c78350](https://github.com/godotengine/godot/blob/01c78350fd434358c7b3535f085c0edd66b308d3/LICENSE.txt) | MIT | Research only |
| [BabylonJS/Babylon.js 90e1a051](https://github.com/BabylonJS/Babylon.js/blob/90e1a05123ea2bc5b8ef1bbe03f82c5718ffdb87/license.md) | Apache-2.0 | Research only |
| [google/filament 3cd45c52](https://github.com/google/filament/blob/3cd45c525741b83078ae0559b2ec213b70f60462/LICENSE) | Apache-2.0 | Research only |
| [armory3d/armorpaint c592c21d](https://github.com/armory3d/armorpaint/tree/c592c21da588054d8c99e048add7541536c133dc) | Unconfirmed, blocked | Research only |
| [KDE/krita eac2e5e3](https://github.com/KDE/krita/blob/eac2e5e383a17305d84fa41ab6096540acd820dd/COPYING) | GPLv3 text | Research only |
| [GNOME/gimp 4280a63c](https://github.com/GNOME/gimp/blob/4280a63c53a09e07a515d644498687e9f9293929/COPYING) | GPLv3 text | Research only |
| [njbrown/texturelab 9c9665f1](https://github.com/njbrown/texturelab/blob/9c9665f1a4afa10d9b1982871728b94d1076e0c2/LICENSE) | GPL-3.0-or-later | Research only |
| [Orama-Interactive/Pixelorama 632eaccd](https://github.com/Orama-Interactive/Pixelorama/blob/632eaccd63e831745116fd6c43545b3a22178b18/LICENSE) | MIT | Research only |
| [jpcy/xatlas f700c779](https://github.com/jpcy/xatlas/blob/f700c7790aaa030e794b52ba7791a05c085faf0c/LICENSE) | MIT | Research only |
| [libigl/libigl b2f437c6](https://github.com/libigl/libigl/blob/b2f437c666da33cd33908b0726d72a37bf79d3ab/LICENSE.MPL2) | MPL-2.0, modules vary | Research only |
| [microsoft/UVAtlas 3a7eaedb](https://github.com/microsoft/UVAtlas/blob/3a7eaedb26dec6c1a5b5321692b6da2a6902cd4c/LICENSE) | MIT | Research only |
| [AcademySoftwareFoundation/OpenImageIO 62a072cf](https://github.com/AcademySoftwareFoundation/OpenImageIO/blob/62a072cfb90b65490f594d1dd359b06a5ca14368/LICENSE.md) | Apache-2.0 | Research only |
| [AcademySoftwareFoundation/OpenColorIO 056325d8](https://github.com/AcademySoftwareFoundation/OpenColorIO/blob/056325d88424627381572baa039c297ec9411de3/LICENSE) | BSD | Research only |
| [opencv/opencv 0d32c5d6](https://github.com/opencv/opencv/blob/0d32c5d693dcb7fc148f417f12b5d3d5dc388ca4/LICENSE) | Apache-2.0 | Research only |
| [BinomialLLC/basis_universal c9891ef6](https://github.com/BinomialLLC/basis_universal/blob/c9891ef68870d5e9e46b4ba73a9d7be960e2a019/LICENSE) | Apache-2.0 | Research only |
| [KhronosGroup/KTX-Software 7078dfdf](https://github.com/KhronosGroup/KTX-Software/blob/7078dfdfd92dc96cfed93ee26b0197b6477cec73/LICENSE.md) | Mixed, see file | Research only |
| [Auburn/FastNoiseLite 785f37a9](https://github.com/Auburn/FastNoiseLite/blob/785f37a9ad76e283586a379675085f2063ae03f7/LICENSE) | MIT | Research only |
| [photopea/UPNG.js 88f504b6](https://github.com/photopea/UPNG.js/blob/88f504b6577b726975f593caa38ba85d327c7c1f/LICENSE) | MIT | Research only |

[OpenMesh](https://www.graphics.rwth-aachen.de/software/openmesh/) needs a pinned distribution review before use. [Poly Haven](https://polyhaven.com/license) and [ambientCG](https://docs.ambientcg.com/license/) identify CC0 assets. Verify individual files and keep provenance separate from API, logo and site terms.

## Verification record

* Gap 2 baseline using Node 22.24.0, prepared Three r180 and matching Rust fork `00e82449f6bc806a746f0d839e329c84250fed1c`. `npm run check` passed 1,013/1,013. Locked offline release tests passed 458/458 across core, lang, CLI, MCP, server and print. Neither suite skipped a case.
* `python tests/bake-touch.py` and `blender -b -t 2 --python-exit-code 1 --python tests/bake-blender.py` with isolated output paths exercised the sculpted box, node recipes, history, bake and GLB. Chromium simulated a 390×844 touch screen. Blender 4.3.2 checked UVs, connected tangent normals, 65,536 opaque samples and 720 seam/padding samples.
* `node scripts/gap4/baseline.mjs` measured legacy checker/noise generation over seven repeats after warmup. Medians in ms for 128/256/512/1024 were 1.48/3.93/14.42/74.63. The last RGBA8 allocation is 4 MiB. Three's static 12-triangle box JSON glTF export took 0.306 ms median over 11 runs.
* `blender -b -t 2 --python-exit-code 1 --python scripts/gap4/reference.py` and `python scripts/gap4/reference.py` with optional MaterialX 1.39.4 measured host construction and checking of 24 alternating multiply/add nodes with 23 links after one warmup. Blender 4.3.2 took 4.4308 ms median and MaterialX 0.3671 ms over 11 runs. Validation, teardown and runtime overhead differ. These are host measurements only. Rendering quality, device performance and parity remain unverified.

### Typed shader editor

* Open UV / PBR paint on a static mesh, unwrap or load its UVs, then open **Shader graph**. Drag headers, pan the board, fit or zoom. Focus a header and use arrow keys to nudge. Tap a source and then a destination socket, or select a node and use Connect and the named input. The full-size inspector also supports keyboard selection and disconnect. Tap a preview to enlarge. Apply writes the chosen output to that channel's active layer. Closing discards draft edits. Each graph has a 32-edit session history. Paint undo also restores the associated graph. Legacy recipes keep their own UI and storage.
* Version 1 uses up to 64 nodes and named scalar, UV and linear color sockets. Validate every component, including detached branches, reject missing or cyclic connections and compile only the requested output to GLSL ES 3.00. Emit each reachable operation once. Imported values cannot supply source code. The sidecar uses the existing scultaPaint project path. Portable GLB contains baked maps and no graph. No shared Gap 3 renderer or UV code changed.
* The WebGL 2 evaluator holds one linked program, a 256² drawing surface and one optional source texture. Centered height differences respect top-left UVs and tangent +Y. Output uses sRGB for color and emission, linear bytes for scalar and normal maps. Full-layer output remains limited to 1024² with cancellable tile rendering. A 1024 RGBA8 staging buffer uses 4 MiB plus a 256 KiB tile. This excludes GPU and paint history. Tile addressing up to 8192 alone does not provide 8K authoring.
* `node scripts/gap4/graph-benchmark.mjs` took 0.259 ms median for Math24 construction, checks and GLSL emission on this host. The Blender and MaterialX references differ in validation and lifecycle costs. No conclusion about renderer speed follows from this measurement.
* `python tests/surface-graph-gpu.py` compiled 24 operations in Chromium SwiftShader. The linear half mix encoded to 188, raw half to 128. Reference corners, flat and signed X/Y normals, periodic offset tiles, seed repeatability and cancellation passed. Two 512² noise-to-color runs including readback took 39 and 123 ms under different host loads.
* `python tests/surface-graph-touch.py` first found an unbound Connect button. The corrected 390×844 workflow verified actual drag/keyboard moves, zoom, type errors, wiring, disconnect, graph history, cancel, layer undo/redo, project reopen and GLB. The inspected preview showed the wave pattern and readable inspector. At fit zoom individual graph labels are small. Use zoom or the full-size selector for precision. The initial wood-like pattern still looks regular, with no natural knots.
* `blender -b -t 2 --python-exit-code 1 --python tests/surface-graph-blender.py` verified the exported 12-triangle mesh, UV bounds and linked base and tangent normal maps. Both had 65,536 opaque pixels. Maximum absolute squared normal length error was 0.00926. This verifies the export fixture only.
* After the editor changes, `npm run check` passed 1,018/1,018 without skips. The legacy Chromium bake and Blender seam checks passed again. Gradle 8.9 offline with `--rerun-tasks --no-build-cache :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease` ran 79 tasks and passed all 6 JVM tests. Both packages passed archive integrity, 4-byte alignment, launcher and byte checks for 162 assets. The debug APK (version code 7) passed apksigner v2 verification. SHA-256 `b1615d1299f2c172c18f0dfab9d58920083417bd81db839a81b2edd4e5e98a34`. Release is unsigned. No Android runtime or Studio result.
* Phase 4 remains open until the Image input is accessible from the editor. Phase 6 needs reusable custom groups. No lighting or realism verdict follows from these flat map checks.

### Reusable shader groups, presets and image input

* In **Library**, save a whole graph or select an operation and save its connected upstream branch as a custom node. Insert it into another graph and connect its typed inputs. The instance exposes editable parameters. Expand restores primitive operations with links intact. Each project embeds its instances independently of the originating device library.
* Groups contain 1–16 ordinary operations without recursive definitions. The full expanded shader still fits 64 nodes. The local library holds 32 named items up to 1 MiB total, blocks duplicate names and skips malformed entries. Shader strings, plugins and network references are never executed.
* Import a photo as Base color using the existing material texture picker, or use original paint. The Image operation samples a frozen copy of the existing Base color composite, at most 512². The project keeps the PNG so adjustments do not repeatedly tint prior output. Presets bind to the destination graph's reference. This is a single reference, without arbitrary external file paths.
* Chromium 390×844 tested saving the Walnut material, wrapping three operations as Veins, editing the instance seed, restoring the original, rendering a tinted reference and matching the exact preview after project reload. A screenshot exposed a clipped toolbar introduced by Library. The corrected grid fits the 390 px viewport and a width assertion guards it. Blender rechecked both maps after tinting. `node --test tests/surface-{graph,library}.test.mjs` passed 8/8, including lossless expansion, corrupt entries, external links, nested groups and limits. The GPU checks passed again. `npm run check` passed 1,021/1,021 with zero skips.

### Procedural materials and compound history

* The library now contains 16 editable studio graphs including two timber finishes, brushed and oxidized steel, concrete, slate, molded plastic, pebbled leather, woven linen, brick, creature scales, four limited-palette styles and a base-image graph. Parameterized generators expose scale, seed and wear. Library → Set seed changes stochastic inputs reproducibly. Data ramps control roughness, AO and metalness independently. The oxide example is procedural. Geometry-dependent corrosion is a separate gate.
* **Lit preview** uses Three's standard material on a separate sphere with a compact analytic studio environment and adjustable lighting. The single-surface preview uses 256² maps. **All connected maps** stages outputs before replacing any pixels. Undo restores the graph, frozen image, former factors and maps, including the absence of newly created channels. History accounts for every channel. If later extra layers depend on a channel, undo currently blocks removal of that channel. Compound staging at 1024² can cost 24 MiB for six RGBA8 outputs plus snapshots, canvases, textures and encoded project data.
* [Perlin, Improving Noise](https://mrl.cs.nyu.edu/~perlin/paper445.pdf) motivates quintic interpolation. [Worley, A cellular texture basis function](https://doi.org/10.1145/237170.237267) supplies the nearest-site concept. These implementations use wrapping value lattices and a bounded cell neighborhood. They do not embed external noise source or textures. Charts based on arbitrary user rotations and photographs need individual seam checks.
* `python tests/surface-materials.py` rendered five 256² outputs for each of 16 graphs in Chromium SwiftShader. Slate initially differed at a whole-tile offset due to distortion before wrapping. Wrapping coordinates first produced byte-identical repeats at (+1, −1) for all 80 maps. Every procedural base changed with seed and scale. The four pixel presets kept at most five colors and identical grid alignment at 128 and 256. Pixel board and block edges are intentional discontinuities. An arbitrary source photo can repeat with a visible seam.
* One loaded host run took a median of 636.55 ms for five sequential maps including shader compilation and readback, excluding the repeatability checks. Median normal time was 289 ms. The oxidized steel normal alone took 1,305 ms. This is a CPU-backed browser and a single pass per material. Investigate shader compile stalls and reuse of intermediate heights before dense authoring. No handset timing follows from these numbers.
* `python tests/surface-light.py` uses the editor's sample renderer with 35° and −65° directional and environment rotations. All 16 results responded to the change. Inspection identified initially indistinct pixel boards, identical masonry rows and near-circular timber rings. Dedicated board and bevel fields, independent course IDs and warped growth rings improved the swatches. The brushed steel highlights track the light. Leather is coarse, scales are regular, and concrete pores still repeat too evenly for a production verdict.
* The optional `SCULTA_WOOD_REFERENCE` comparison used [Poly Haven wood_table_001](https://polyhaven.com/a/wood_table_001), [CC0](https://polyhaven.com/license), as a host-only reference. Use [1k JPG metadata](https://api.polyhaven.com/files/wood_table_001), naming Diffuse, nor_gl, Rough and AO files wood-diff.jpg, wood-normal.jpg, wood-rough.jpg and wood-ao.jpg. Verified each download against its published digest. SHA-256 in that order was `460dd08d240f4a1f02982415048c3c5c200f385db212da18dc7e2df68bf4d0be`, `9bf7ddf5721e225c20290f1772ae37f9bdfd49658f6d458259eb794e2149d3cf`, `a2ca9ae89dfe7b8e2e5e92f0aa43467845417de8a50205b5852ef0d57c7624f9` and `44bac849eff9e893f932086f0953acb57adc0e57a97a04db4af8b2e3c87c6b67`. No reference is bundled. The 256² rosewood and 1024² table sample share light and camera settings. Mean roughness bytes were 63.06 and 59.8 respectively. The generated sample has less fine grain and more regular arches. Different source resolutions and species prevent parity claims.
* `npm run check` passed 1,022/1,022. The GPU test exercised all 38 registered operations. Mobile-size Chromium verified five-channel steel apply, exact color and metallic replay across editor close, removal of added channels on undo, light controls and GLB. Blender 4.3.2 confirmed linked PBR inputs, tangent data, packed linear G roughness 0.2471–0.4745 and B metalness 1. The legacy bake and 720 seam/padding checks passed. Gap 3 was inspected read-only at `76e4299`. Its character changes are separate.
* Gradle 8.9 offline `--no-build-cache --rerun-tasks -Pgap4QaVersionCode=46 :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease` ran 79 tasks. `SCULTA_GAP4_QA=46 python scripts/gap4/check-apk.py` verified 6/6 JVM tests, both manifests, launcher, alignment, ZIP integrity, 165 assets and the debug signature. QA 46 is deliberately side by side as **Sculta Materials QA**, package `dev.sculta.mobile.gap4`, so testing cannot replace the active character build or its local projects. Standard builds keep the existing application ID. Debug SHA-256 `7b70df4879137c0b1138230b6b96999e3592bec16858509d75ec0aae7bd2b68a`. Unsigned release SHA-256 `82bb07ebd62cf888ebde4d78365e4a6cab9cb4c750f40dffb2ec8cca805f2ddf`.
* Phases 7, 9 and 11 pass their generator checks. Keep Phase 8 and 10 realism review open, along with Phase 12 reference palette derivation. Production asset benchmarks, device performance and Studio imports remain separate.

### Reference-assisted materials

* **Load image texture** into Base color before opening the texture editor. Use the Base image to PBR preset for tint, luminance, editable height response, roughness and cavity ranges. Add a Palette node or select a Color ramp and choose **Pick from base** to transfer colors to procedural fields. Palette extraction considers at most 512² pixels and 32,768 color bins. Alpha-weighted median cuts and linear channel means preserve the swatches without retaining the source in a palette-only graph.
* Research included [Heckbert, Color image quantization for frame buffer display](https://doi.org/10.1145/800064.801294) and [OpenCV's color quantization example](https://docs.opencv.org/4.x/d1/d5c/tutorial_py_kmeans_opencv.html). Deterministic cuts avoid adding an OpenCV runtime or iterative random initialization. Author references stay in their own projects. Lighting and pigments can be confused by a luminance heuristic. It cannot recover physical height or metalness from one photo.
* `python tests/surface-reference.py` supplied original five-band artwork through the Android image callback in Chromium. It recovered black, blue, red, green and white in linear luminance order. Undo/redo restored the original parameters. The preset preserved exact base pixels and produced linear roughness bytes 217, 208, 192, 135, 102 at the test centers, identical after project reload. A transparent input is rejected. A one-color source is stable. GPU coverage is now 39 operations. `npm run check` passed 1,024 of 1,024 with no skips. QA 46 predates the palette picker.

### Mesh-driven material layers

* Library → **Smart · Weathered paint** combines dirt, oxidized metal, exposed edge metal, scratches and dust in five ordered, editable mixes. It also routes masks to roughness, height, occlusion and metallic response. Rewire a mix, change an amount or save the graph. Applying bakes the connected channels to their active layers. A graph saves the operations. The target supplies fresh geometry when the graph opens, including after reload. Reapply after geometry changes to refresh the raster.
* The design reuses the existing captured triangle tree, unsigned curvature estimate and eight-ray AO baker through their public functions. A separate UV raster interpolates transformed normals to measure world up. Mesh, matrix, position, index, normal and UV revisions invalidate the open binding. The first geometry consumer builds one linear RGBA8 field texture at up to 256², released on close. Its channels are normal change, unoccluded ray fraction, world-up remapped to 0–1 and coverage. Reject overlapping/out-of-tile UVs. Shared UV, baking, character and viewport implementations remain unchanged.
* `node --test tests/surface-fields.test.mjs` covered an exposed panel, flipped panel, sharp box edge, occluded strip, stale mesh, abort, overlap rejection and stack serialization. The first slope pass incorrectly inherited already-dilated alpha. Rebuilding coverage fixed the two-texel orientation border. `python tests/surface-graph-gpu.py` compiled 47 operations and verified that changing geometry alone more than doubled integrated response in each of the five designated mask tests. `npm run check` passed 1,028/1,028, no skips.
* `python tests/surface-weather.py` applied the graph to an unwrapped box through 390×844 touch Chromium. Cancel left pixels unchanged. Undo, redo and project reopen matched exactly, including recomputed preview and the edited dust parameter. Visual inspection showed a dusty upper face, bright worn edges, patchy rust and fine scores. `blender -b -t 2 --python-exit-code 1 --python tests/surface-weather-blender.py` confirmed linked PBR inputs and brighter top triangle center RGB means 0.514/0.601 versus 0.311/0.331 on the underside. No general weathering realism claim follows from the box.
* Limits include unsigned curvature, object-only occlusion, constant world up, one target, one UV tile and a 256² geometry mask. Scratches and corrosion grain follow UVs and can change direction across cuts. The studio sphere is a map inspection view. Confirm placement on the actual object. Neither this graph nor the palette picker is included in QA 46.

### Projection brushes and interruption recovery

* **Paint brush settings** adds flow, spacing, optional pen response and camera visibility to existing radius, hardness, local mirror and seam-aware projection. Erase removes the active layer's alpha. An eraser button on a pen also subtracts. Zero and unavailable pressure default to full size. Touch and mouse stay independent of pressure.
* The optional visibility filter reuses a local-space triangle tree. It checks the nearest stamp point on each candidate face against the camera ray and rejects rear faces and nearer blockers. The legacy sphere projection remains selectable. This is a per-face visibility approximation. It cannot mask every texel on a partly obscured triangle. Spacing interpolates up to 12 surface steps and avoids long chords through the model.
* A window capture listener initially treated a brush input losing focus as the window losing focus. The strengthened first-stamp test caught this. Limit blur cancellation to the window itself and check pending capture ownership on movement and release, including when the browser emits no lost-capture event. Closing during a stroke restores the pre-stroke pixels.
* `python tests/texture-brush-touch.py` reproduced missing pen response and lost-capture residue. After correction, Chromium pen input at 0.25 and 1 produced center RGB (250,205,212) and (237,56,86) on white. Radius, rollback, eraser and undo passed. A front-facing layer 0.02 behind another received zero projected texels. `python tests/pbr-touch.py` with isolated output confirmed both sides of a UV seam were painted, five secondary channels reopened and GLB packed G/B bytes 55/196.
* `npm run check` passed 1,030/1,030, no skips. No physical stylus verification.

### Layer groups, masks, reversible filters and linked painting

* **Layers, masks and filters** supports names, duplication, removal, stack moves, grouping with the layer below, group visibility/opacity and ungrouping. Composite each group into a transparent buffer before applying opacity once. Keep the original five blend modes. Group boundaries are explicit. Ungroup before moving between groups. Single-level grouping and the original six layers per channel at 256/512 or three at 1024 are the current limits.
* Hide and Reveal paint an alpha mask on the active layer. A thresholded noise, cell, checker or wave field multiplies that alpha. Inversion operates on the combined result. The 256² procedural mask is cached independently of the source layer. Brightness, contrast and saturation operate on color and emission through Canvas filters. Filters and masks survive project reload and can be removed without losing the unfiltered pixels. GLB receives flattened texture results.
* Layer undo holds reversible metadata, detached layers or old masks as needed. Ordering and property changes retain no copies of source pixels. Keep at most 32 commands with the existing pixel budget, retaining the most recent operation if it alone exceeds that budget. Painted masks require an additional RGBA8 canvas, up to 4 MiB for one 1024² mask. Scratch canvases, cached generators and GPU copies are additional costs.
* **Paint brush settings** in Base color can link any combination of roughness, metalness, AO, normal and emission. All channels use the same footprint and one history command. Hidden destination layers are rejected. The secondary composites refresh on release. Project layers carry the resulting pixels. Link controls are editing preferences.
* `python tests/texture-stack-touch.py` exercised a 390×844 layer stack, opacity of a group with two overlapping opaque marks, deletion/reorder undo, painted mask reopen, generated mask inversion, saturation removal and exact pixel restoration. The inspected panel fit the mobile viewport. `python tests/texture-linked-touch.py` verified six-channel painting, single undo/redo, GLB and project reload. Center bytes were RGB 237/56/86, roughness 61, metalness 184, AO 131, normal 128/192/238 and emission 255/141/55. Pen, closed history, smart materials, reference and shader touch regressions also passed.
* `npm run check` passed 1,032/1,032, zero skips. The legacy PBR workflow preserved packed RGB 0/55/196 and the high-to-low bake passed independent Blender checks again. Repeat the clean QA build above with version 47. All 79 tasks ran, 6 JVM tests passed, and 171 assets matched in both variants. The verified QA 47 debug APK has SHA-256 `3ffe3d95b5d4091a7c8f2d28bbffe1744472b81fc2f6dbc6df018db0d904bf8f`. Unsigned release SHA-256 `4650e197b3087cfc7f7220897bf01099e00f2a8530a4bcb5d5028db19bcce1ff`. No Studio or physical Android run.

### 19–20 · Static indexed UV editing and independent comparison

* In UV / PBR Paint, choose a layout, then Seams and UV quality. Mark sharp edges by angle in local coordinates, toggle cuts manually or clear them, then unwrap. Existing authored cuts survive automatic marking. Measure layout reports summed UV area, overlap pairs, worst singular value ratio, outer border and density. Correct stretch + pack fits a positive-determinant transform to the area-weighted surface metric per island, rejects a worse peak or mean and normalizes density. It tries edge-aligned and mixed horizontal and vertical shelves with the existing two-pixel padding. Same UV changes as other packing commands apply to painted textures. Unwrap before painting.
* The original UV helper, shared viewport, subdivision, AO and character implementations remain unmodified. Against Gap 3 at 76e4299 the optional projection argument is not needed. The adapter uses the four-argument unwrap, positional edge IDs and per-corner installUV contract. The static editor's 30k triangle and overlap work limits remain. Extreme charts may need another cut. This corrects affine shear and scale, not arbitrary intrinsic curvature. No claim about live Gap 3 character workflows.
* Reference driver uses upstream xatlas.h and xatlas.cpp at the MIT revision in the registry, outside the APK. Compile with `g++ -std=c++11 -O2 -pthread -I"$ATLAS" scripts/gap4/xatlas-reference.cpp "$ATLAS/xatlas.cpp" -o /tmp/atlas-check` then `node scripts/gap4/uv-compare.mjs /tmp/atlas-check`. Its chart/pack separation informed the comparison. It can rotate charts and optimize irregular shapes but estimates resolution. Sculta needs an exact square and preservation of artist seams. Same indexed positions, target 512, padding parameter 2. Coverage is triangle area divided by actual output area. Box (3×2×1 rotated 0.44 rad) 53.44% original → 59.22% with uniform orientations → 83.92% mixed, peak stretch 1.1053 → 1.000001 or less. xatlas 81.00% at 506×490, 1.0070. Rotated L 37.71% → 73.83% vs xatlas 74.71% at 517². Zero overlaps throughout. Node warm median over 20 after one warmup 0.75/0.24 ms, xatlas single native invocation 15.46/13.49 ms including initialization. Different startup conditions preclude a speed ranking. These two fixtures do not establish general packing superiority.
* `node --test tests/uv-quality.test.mjs` 4/4 including mirrored shear, seam removal, 6 charts after subdivision, preserved area, zero overlaps and collapsed input refusal. `python tests/uv-quality-touch.py` on touch Chromium saved and reopened the identical six-island wireframe with all 12 sharp edges. Inspected the red perimeter cuts and uncut diagonals. `blender -b -t 2 --python-exit-code 1 --python tests/uv-quality-blender.py` on its GLB measured 79.9434% coverage at 256², 2 px border, 48.79999–48.80001 px/unit. Layer-stack and linked paint editor checks passed. `npm run check` 1,036/1,036 with no skips.


### 21 · Independent sparse UDIM paint and static conversion

* [Blender BKE_image_get_tile_from_pos](https://github.com/blender/blender/blob/32f5fdce0a0a571a39198edf8d7b5d719bf59f2c/source/blender/blenkernel/intern/image.cc#L864) documents ten columns, 1001 + column + 10 × row. Independent JS adapter, no Blender code in Sculta. OBJ uses V up, glTF and the editor use V down. Store integer face addresses and original local coordinates separately from atlas geometry, including exact tile boundaries. Validate the packed UVs on reopening to detect stale geometry. Static mesh and project size limits still apply.
* Use current UVs on an imported tiled layout or unwrap at 256 or 512 px, select an island and use UDIM tiles → Move selected island → Edit tile. A new tile copies the source stack, existing destinations keep their own artwork. Each occupied tile has its own six channels, layer groups, masks, filter settings and shader graph. Save PNG includes the tile number. Sculta projects retain independent source pages. Split materials GLB creates one static object and material per tile. Tiled OBJ writes local geometry and source coordinates for use with numbered PNGs. Scene GLB uses a compact 2×2 atlas with two replicated border pixels on each side of each tile. The atlas occupies 6.19 MiB at 256 or 24.38 MiB at 512 across six RGBA8 canvases, before mipmaps, layers and undo. No empty row textures for non-adjacent tile IDs.
* Bounded mobile scope is four occupied pages per material in 1001–1999. A face spanning a boundary requires a UV split first. Keep one island on each page. Page changes reset paint history, edits within a page support undo/redo. Imported shared images seed each page. Tile sets are stored in the project, external numbered image sequences are not automatically discovered. GLB carries converted textures and the OBJ export is geometry plus UVs. No Roblox Studio result inferred.
* In the first editor screenshot a slow checkpoint for a previous scene wrongly flagged a restored scene as unsaved. A delayed snapshot regression reproduced the warning. The checkpoint scheduler now waits during texture transactions and discards stale-scene errors while still reporting genuine failures. The scheduler portion of app.mjs has no Gap 3 changes at 76e4299. Shared export, renderer, geometry, UV and baking modules remain unchanged.
* `node --test tests/udim.test.mjs` checked glTF boundary handling, moves, compact slot inversion, free slots, stale layouts, size and crossing limits. `python tests/udim-touch.py` edited tiles 1001 and 1011 on a cube, added a second layer, painted, undid, redid, switched, exported and reopened the exact two images. Inspected the restored viewport and the warning-free replacement screenshot. `blender -b -t 2 --python-exit-code 1 --python tests/udim-blender.py` compared the OBJ to both GLBs. All 12 triangles and 36 UV corners matched per conversion, with two blue and two red triangle centers on the intended pages. The second tile's offset survived. `python tests/texture-checkpoint-touch.py` reproduced the prior warning, verified its removal and injected a real failure to verify reporting. Graph, UV, stack and linked paint touch checks also passed.
* An initial run under parallel browser load failed the unrelated wall-clock fluid grid ratio assertion. Three isolated `node --test tests/fluid.test.mjs` runs passed 7/7 and the unmodified full rerun passed 1,039/1,039, no skips. No relaxation or change to fluid tests. Offline Gradle QA 48 repeated all 79 tasks. 6 JVM tests passed. Manifest, launcher, alignment, debug signature and 174 matching packaged assets verified. Debug SHA-256 `c7001010d3ab3134bb9200abb0a266637378b2981325e96da407fd62cfcb032f`, unsigned release `88fa60dd0f1fe161802b61e0fa9bec473863459962cc4e7c71042868d834ac3d`. No physical-device or Studio run.


### 22–24 · Data maps, high-to-low projection and cage validation

* Reviewed [Blender's cage and barycentric transfer](https://github.com/blender/blender/blob/32f5fdce0a0a571a39198edf8d7b5d719bf59f2c/source/blender/render/intern/bake.cc#L175). Blender is a separate GPL reference. No copied source or bundled binaries. The existing frozen source BVH and AO, curvature and nearest-normal bakes stay unchanged. The new adapter adds bounded, directed ray projection for static targets. Its source is the existing Capture bake source snapshot, independent of later scene changes. Capture projection cage saves optional ordered world-space corners for this session.
* Bake surface detail → choose Cage normal on the normal layer or a separate position, signed height/displacement or thickness data map. The three linear RGBA8 project maps retain bounds, source diagonal, displacement scale and counts per tile. They have independent preview, undo, redo and PNG export. Position spans world bounds per axis, constant axes encode 128. Height uses 0.5 + signed distance/(2 × scale), where scale is the larger ray reach or one diagonal for a custom cage. Differences below 1e−8 diagonals encode exactly 128 to eliminate neutral-plane noise. Thickness traces inward along the interpolated source normal to the first opposing surface, normalized by diagonal. This is a directional estimate for closed orientable solids. Open sheets, nested shells and inconsistent normals can give no exit or a misleading thickness.
* Projection casts from outside to inside along the interpolated target normal or the matching cage segment. The UI reports hits, misses, repaired pixels, padding and samples skewed over 30°. Inward, flipped, overlong or over-60° sampled cage directions fail. Identical face order is required. The checks cannot establish semantic correspondence between arbitrary meshes. Misses above 10% fail before layer writes. Up to 2 px of explicit repair fills missed pixels from valid neighbors. Independent 0–16 px outside padding never fills interior misses. Four-sample mode tracks ownership across shared diagonal edges and renormalizes normals. The work limit is 8 million raster candidates, up to 1024² or 512² at four samples. Stop, mesh/transform changes, a replaced source or an expired editor prevent stale writes. Thickness and other data fields are project/PNG authoring channels, not standard GLB material slots.
* `node --test tests/bake-projection.test.mjs` passed 6/6. Fixtures cover a calibrated slab, offset and frozen rippled relief, custom and incorrect cages, skew, miss threshold and repair, exact gutters, staleness, supersample ownership, neutral height and cancelled operations. `python tests/bake-projection-touch.py` used 390×844 touch Chromium with a 3×2×1 block and 3.2×2.2×1.2 cage, 256². Inspected gradients, three thickness levels and flat mid-gray height. All had 36,451 valid pixels, zero misses and 3,928 padded. The cage reported 26,935 skewed samples. Observed action-to-result including UI was 562/294/415 ms for position/thickness/height and 567 ms for a four-sample normal. Project reopening restored exact PNG data after cancellation and history checks.
* `python tests/bake-relief-touch.py` sculpted three strokes at 0.8 strength on a 768-triangle subdivided box and projected the frozen result onto its 12-triangle original. At 10% outside reach 208 missing pixels made a visible diamond. Undid, increased to 20%, rebaked and inspected the complete lobe. 39,772 hit, 0 missed, 3,932 padded. Undo and redo preserved the exact image. `blender -b -t 2 --python-exit-code 1 --python tests/bake-projection-blender.py` checked both runs. 2,016 analytic interior samples agreed with expected position (max 0.498 byte), thickness and neutral displacement. Blender BVHTree ray casts against the actual exported high mesh at 2,281 low UV samples gave peak 0.512 byte and mean 0.4784 byte worst-component normal error. Existing nearest-surface editor transfer and Blender checks passed 720 seam/padding samples. The UDIM touch workflow passed again. These are fixture-specific tests, not bake quality equivalence on arbitrary production assets.
* `npm run check` 1,045/1,045 passed with zero skips. QA 49 ran 79 offline Gradle tasks and 6 JVM tests. Launcher, package, alignment, signed debug and 175 matching assets verified. SHA-256 debug `1fd422db85a4f1eb9cc3fd983b023114321e293a57913ed8404d8aa6d21e6ac8`, unsigned release `de1319eb6f4a7f4c0d27464b50b29a90795bb4068105e2ceb81fcd7d8e3b0477`. No device benchmark.


### 26 · Physical material transfer and preview, visual gate open

* Reviewed the Khronos glTF [anisotropy, sheen, transmission, IOR and volume extension specifications](https://github.com/KhronosGroup/glTF/tree/5fee79829eb718a9a62c5913de82ef0b02f81f05/extensions/2.0/Khronos) and the corresponding exporter, loader and shader support in pinned Three r180. Shader graphs now accept optional, range-checked optical inputs on the PBR surface node. Older v1 graphs need no migration. The Physical library has glass, chestnut fibers, woven silk, satin, rubber and bone. A checker backdrop makes glass refraction observable. **All connected maps** applies the optical finish material-wide, across all tiles. A single channel applies pixels only. Graph and material histories include the new values. The isolated sample and live object use MeshPhysicalMaterial on demand. No shared renderer changes.
* Regular GLB exports retain supported KHR_materials extensions. Save simple PBR copy makes an independent static GLB with metallic/roughness maps, an alpha approximation for transmission and a roughness adjustment for fibers. This copy cannot reproduce anisotropy, refraction or sheen. No Studio compatibility claim.
* Initial fiber results showed periodic dark spots. Interpolating seeded bundles removed the spots but left regular broad stripes. Reviewed [PBRT v4 hair scattering](https://github.com/mmp/pbrt-v4/blob/b606ad9939ba076952c99e3a1a3e0a5d10f37fd9/src/pbrt/bxdfs.cpp#L274) (Apache 2.0, conceptual reference only). It treats scattering along actual fibers using absorption and multiple reflection paths. The mobile material uses a cheaper directional microfacet lobe over three independently drifting scales of optical density. No PBRT or Khronos source was bundled. A fixed 256² cross-fiber high-frequency peak/mean diagnostic fell from 7.55 to 4.31 to 2.15. Mean byte differences across and along fibers were 8.98 and 1.00. This measures periodicity, not realism. Inspected both lights and the untinted control. Glass refracts the background, silk has a distinct rim and repeated weave, chestnut still shows pronounced bands over the curved test ball. Keep realistic hair and integration with actual groomed strands open. Phase 25 remains open for human and creature reference comparisons. Gap 3's skin and character materials remain untouched.
* `python tests/surface-optics.py` exercised all six presets at two light angles, repeated UV offsets, and same-angle controls. Changing the anisotropy angle affected 68,902 pixels, switching off sheen on silk affected 69,202. `python tests/surface-physical-touch.py` tested glass, hair and silk with 390×844 touch, graph parameter edits, lit previews, exact map undo/redo, project reopen, full and portable files. `blender -b -t 2 --python-exit-code 1 --python tests/surface-physical-blender.py` verified linked PBR inputs on the six GLBs. Glass transmission 0.94, IOR 1.61, hair anisotropy 0.88 and silk anisotropy 0.38 with sheen. Portable files omitted these lobes. Checked glass alpha 0.2292 in the GLB.
* `npm run check` 1,047/1,047 passed, no skips. The existing graph touch and linked paint checks passed. The GPU probe exercised 48 registered operations. This is a verified implementation batch. The remaining visual gate keeps the total at 22/30.


## Production gates

### Material quality requirements

Realistic: wood, metal, concrete, stone, brick, glass, plastic, leather, rubber, fabric, skin, hair, bone and organic creature surfaces.

Stylized: blocky, pixel-art, voxel, hand-painted, cartoon, retro horror, low-resolution and stylized PBR materials.

Horror: rotten wood, corrosion, cracked walls, aged wallpaper, dirt, dust, mold, decay, torn fabric, damaged surfaces, creature skin, scars, wrinkles and supernatural effects.

Every material must offer meaningful customization and variation.

### Texture channels

Support base color, normal, roughness, metalness, ambient occlusion, height, displacement, opacity, emission, curvature, thickness, position and material identification masks. Handle color spaces and channel packing correctly. Preserve advanced channels internally even when Roblox cannot directly consume them.

### High-resolution workflows

Support 64, 128, 256, 512, 1024, 2048, 4096 and 8192 square texture resolutions where hardware or external processing permits. Implement streaming, tiled processing, lazy loading, caching, mipmaps, GPU-compatible compression, adaptive previews, memory budgets, background processing and cleanup. Do not keep every high-resolution texture in GPU memory. Authoring resolution is not necessarily suitable for Roblox export.

### MCP and AI integration

Expose material creation, node creation/connections, parameter editing, procedural textures, layers, painting, masks, smart materials, UV generation, baking, optimization, preview rendering, inspection and Roblox export through MCP. Provide structured validation and useful errors. AI must inspect actual rendered results and iteratively improve them.

### Mandatory benchmark assets

- [ ] Blocky wooden crate with pixelated textures.
- [ ] Retro horror wall with aged wallpaper.
- [ ] Realistic wooden wardrobe.
- [ ] Realistic metal flashlight.
- [ ] Rusted investigation equipment.
- [ ] Weathered concrete wall.
- [ ] Realistic glass window.
- [ ] Torn fabric.
- [ ] Realistic leather.
- [ ] Organic monster skin.
- [ ] Realistic human skin.
- [ ] Hair material.
- [ ] Multi-material mechanical object.
- [ ] UDIM-textured model.
- [ ] High-poly to low-poly baked object.
- [ ] Complete textured horror creature when Gap 3 integration is available.

Record renders, texture maps, graphs, UV layouts, memory, processing time, rendering performance, export results and Roblox appearance. Compare against professional references and original foundations.

### Android performance

Target Tecno Spark 10 Pro, Android 13, Helio G88, Mali-G52 MC2, 8 GB RAM. Provide Low, Medium, High, Maximum and Custom settings. Measure FPS, texture memory, compilation and baking times, responsiveness, thermals and stability. Use optional external processing for desktop-scale workloads. Distinguish physical-device testing from emulator and browser testing.

### Interchange and device checklist

- [ ] Validate color/alpha, tangent +Y normals with tangents, roughness and metalness against [SurfaceAppearance](https://create.roblox.com/docs/reference/engine/classes/SurfaceAppearance) and [glTF 2.0](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html). Verify linear G roughness/B metalness packing, red occlusion, sRGB color and emission. Bake custom shading for Studio and keep the source graph.
- [ ] Verify atlas, split and native authoring assets side by side in Roblox Studio. Studio is unavailable on this host.
- [ ] Verify debug and release packages, signature, alignment, launcher, assets, cancellation, save/reload and memory recovery. Physical Tecno measurements remain deferred and open.
