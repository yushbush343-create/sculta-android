# Gap 18 — Performance and architecture (12 phases)
- [ ] 18-01 Establish reproducible CPU/GPU, memory, frame-time, battery and thermal baselines; capability detection.
- [ ] 18-02 GPU compute abstraction and supported kernels for geometry, sculpting and simulation; CPU fallback and parity tests.
- [ ] 18-03 Out-of-core geometry with chunked storage, cache eviction and transactional edits.
- [ ] 18-04 Large-scene streaming, spatial indexing, visibility and asynchronous loading.
- [x] ~~18-05 Automatic LOD generation, error metrics, seam preservation and editable source retention.~~ (software verified; documented static/preview scope)
- [x] ~~18-06 Multithreaded job scheduler, cancellation, worker pools and deterministic results.~~ (software verified; documented static/preview scope)
- [ ] 18-07 Profile JS/WASM/WebView boundary; batch calls, avoid redundant copies and move measured bottlenecks to suitable native or worker code.
- [x] ~~18-08 Geometry instancing across editing, selection, overrides and export.~~ (software verified; documented static/preview scope)
- [ ] 18-09 Texture compression, mip streaming, memory budgets and resource lifetime tracking.
- [x] ~~18-10 Adaptive rendering quality with user override, stable hysteresis and predictable preview/export separation.~~ (software verified; documented static/preview scope)
- [ ] 18-11 Thermal and battery profiling, long-session leak tests and graceful degradation.
- [ ] 18-12 Physical Mali and low-end Android stability, background/resume, context loss and low-memory recovery.

Candidates: https://github.com/gfx-rs/wgpu, https://github.com/KhronosGroup/Vulkan-Samples, https://github.com/google/filament, https://github.com/zeux/meshoptimizer, https://github.com/BinomialLLC/basis_universal, https://github.com/AcademySoftwareFoundation/openvdb, https://github.com/rayon-rs/rayon, https://github.com/google/perfetto. Do not assume WebGPU, Vulkan compute or shared-memory WASM availability. Detect capabilities and measure fallback performance.

Branch: gap15-19; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Original owner roadmap retained. Status: implementation and verification in progress. No physical or external app claim without evidence.

## Verification
See [Gap 18 implementation evidence](gap18-evidence.md) for exact commands, actual browser verification, metrics and explicit limitations. **4/12 software-verified**; 18-04 includes opt-in asynchronous spatial preview pages with measured draw reduction, but file-backed scene loading remains open; 18-09 now includes real adaptive static-color preview mip residency and WebGL allocation eviction, but broader channels/compressed mip streaming and actual device verification remain open; 18-03 now includes actual transactional storage-backed paged vertex translation with native undo/redo, exact GLB verification and fenced recovery of expired temporary storage, but full out-of-core topology/render editing is still open. Remaining phases require broader software integration or physical-device verification. No Android device run claimed.
