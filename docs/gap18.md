# Gap 18 — Performance and architecture (12 phases)
- [ ] 18-01 Establish reproducible CPU/GPU, memory, frame-time, battery and thermal baselines; capability detection.
- [x] ~~18-02 GPU compute abstraction and supported kernels for geometry, sculpting and simulation; CPU fallback and parity tests.~~ (software verified for normals, protected radial sculpt dabs and authored particle effects; real WebGL context loss and CPU parity; physical GPU performance and general simulation kernels excluded)
- [x] ~~18-03 Out-of-core geometry with chunked storage, cache eviction and transactional edits.~~ (software verified for bounded independently editable static archive pages; arbitrary single-mesh topology remains excluded)
- [x] ~~18-04 Large-scene streaming, spatial indexing, visibility and asynchronous loading.~~ (software verified for supported static spatial archive and bounded read-only neighbor pages)
- [x] ~~18-05 Automatic LOD generation, error metrics, seam preservation and editable source retention.~~ (software verified; documented static/preview scope)
- [x] ~~18-06 Multithreaded job scheduler, cancellation, worker pools and deterministic results.~~ (software verified; documented static/preview scope)
- [x] ~~18-07 Profile JS/WASM/WebView boundary; batch calls, avoid redundant copies and move measured bottlenecks to suitable native or worker code.~~ (software verified: batched engine eval, Jolt getter reduction, precision-safe remesh binary transfer and single native background file job; actual editor and worker tests, device-wide profiling deferred)
- [x] ~~18-08 Geometry instancing across editing, selection, overrides and export.~~ (software verified; documented static/preview scope)
- [x] ~~18-09 Texture compression, mip streaming, memory budgets and resource lifetime tracking.~~ (software verified; adaptive native ETC2-compatible color and six standard texture-slot residency, authored sources preserved)
- [x] ~~18-10 Adaptive rendering quality with user override, stable hysteresis and predictable preview/export separation.~~ (software verified; documented static/preview scope)
- [ ] 18-11 Thermal and battery profiling, long-session leak tests and graceful degradation.
- [ ] 18-12 Physical Mali and low-end Android stability, background/resume, context loss and low-memory recovery.

Candidates: https://github.com/gfx-rs/wgpu, https://github.com/KhronosGroup/Vulkan-Samples, https://github.com/google/filament, https://github.com/zeux/meshoptimizer, https://github.com/BinomialLLC/basis_universal, https://github.com/AcademySoftwareFoundation/openvdb, https://github.com/rayon-rs/rayon, https://github.com/google/perfetto. Do not assume WebGPU, Vulkan compute or shared-memory WASM availability. Detect capabilities and measure fallback performance.

Branch: gap15-19; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Original owner roadmap retained. Status: implementation and verification in progress. No physical or external app claim without evidence.

## Verification
See [Gap 18 implementation evidence](gap18-evidence.md) for exact commands, actual browser verification, metrics and explicit limitations. **9/12 software-verified**; 18-04 includes opt-in asynchronous spatial preview pages and real durable explicitly loaded static geometry archive pages with bounded residency; optional camera-target-driven nearest page loading now verified; nested static groups and bounded textures now supported; bounded simultaneous read-only neighbor pages now verified; rigged/complex scenes remain outside supported archive scope; 18-09 now includes real adaptive static-color preview mip residency and WebGL allocation eviction, now with six-channel and native ETC2 mip residency; lifecycle and resource-budget audit passed; actual device verification remains open; 18-03 now includes actual transactional storage-backed paged vertex translation with native undo/redo, exact GLB verification and fenced recovery of expired temporary storage, plus independently durable editable static scene pages, with broad arbitrary single-mesh topology/render editing outside supported archive scope. Remaining phases require broader software integration or physical-device verification. No Android device run claimed.

## Further continuation W1
18-09 expanded from static color-map preview to six standard texture slots with projected screen-size tier scheduling, fair derivative residency, native ETC2-compatible color/emissive compression and compact streamed mip suffixes. Actual Chromium verified SDK-encoded GPU allocations, independent normal/packed scalar maps, exact GLB/PNG fidelity and selection recovery. See detailed evidence. Resource lifecycle and adversarial budget review continues; no physical Android claim.


## Further continuation W2
18-09 supported software scope now verified after lifecycle/budget audit: real context loss/restoration and native lifecycle event handling, one bounded native encode job with staging accounting, six maps resident under a 256 KiB derivative budget, exact authored geometry/image/material payload after preview/export/context restore. Normal and packed scalar maps are never lossy block-compressed. Full-source CPU memory is intentionally retained; disk/network KTX streaming, arbitrary compressed formats and physical low-memory device results are not claimed. See detailed evidence. Actual independent device gates 18-11/12 remain open.

GPU implementation evidence: [GPU kernels and boundary](gap18-gpu-sculpt.md). Geometry normals, protected native sculpt edits and actual authored effects particle steps verified on WebGL2 with deterministic fallback and context loss. No GPU speed or physical-device claim.

18-07 actual Standard remesh editor preview/apply/undo/redo: exact dyadic normalized mesh uses binary GLB input; non-dyadic mesh uses legacy Float64 OBJ. Both routes verified actual browser, zero volume change, 450 vertices/896 triangles. Pinned WASM benchmark payload saved 71.29%, Jolt getters reduced 50%; no speed guarantee.
