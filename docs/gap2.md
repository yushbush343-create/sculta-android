# Gap 2 — Sculpting roadmap

Canonical progress tracker. Work exclusively on `gap2`; update this file in every verified development commit. Strike through only completed milestones. Reference algorithms are not production acceptance.

## 25 phases

- [x] 1. ~~Source audit~~
- [x] 2. ~~Baseline regression tests~~
- [x] 3. ~~Strict connectivity foundation~~
- [ ] 4. Spatial acceleration — Android validation pending
- [x] 5. ~~Reference edge split and collapse~~
- [x] 6. ~~Reference edge flip and relaxation~~
- [ ] 7. Brush-local adaptive tessellation — experimental worker and editor path verified; broader compatibility, performance and device gates remain open
- [ ] 8. Topology validation, undo and redo — verified supported editor history, stale/malformed geometry and eviction gates; broader integration/device acceptance pending
- [ ] 9. Sparse volumetric representation — bounded storage and closed-mesh reference sampling verified; accelerated sampling and editor integration pending
- [ ] 10. Surface reconstruction — independent output and opt-in editor worker verified; native device and broader production acceptance pending
- [ ] 11. Adaptive resolution and attribute reprojection — masks, face sets, RGB/RGBA and one UV0 base texture and budget-based global grid selection verified; broader materials and local adaptive resolution pending
- [ ] 12. Chunk processing — bounded signed blocks and live progress verified; broader streaming pending
- [ ] 13. Parallel operations
- [ ] 14. Memory and GPU buffers
- [ ] 15. Unified advanced brush engine
- [ ] 16. 30-brush library
- [ ] 17. Custom brush editor
- [ ] 18. Multires subdivision
- [ ] 19. Nondestructive sculpt layers
- [ ] 20. Anatomical templates and guides
- [ ] 21. Anatomical deformation
- [ ] 22. Automatic quad retopology
- [ ] 23. Retopology correction and animation validation
- [ ] 24. Mask, symmetry, deformation, stylus and palm rejection reliability
- [ ] 25. Integration, APK and physical Android testing

## Detailed verification history and outstanding tasks

Base: 691b725. Colab local development; synchronize every verified commit to gap2 only.

- [x] ~~Audit initial sculpt modules and prepare pinned dependencies.~~
- [x] ~~Establish baseline: 543/543 tests.~~
- [x] ~~Add initial connectivity regression tests (5).~~
- [x] ~~Implement initial strict directed-edge connectivity and validation.~~
- [ ] Integrate connectivity with dynamic topology operations and validate large meshes.
- [x] ~~Initial spatial grid and dirty vertex relocation (standalone).~~
- [x] ~~Optional spatial grid in brush core, cancellation and history.~~
- [x] ~~Wire stroke-local index into viewport (>=4096 vertices); avoid full position copy for indexed non-smooth Float32 brushes.~~
- [x] ~~Initial CPU benchmark: 30 dabs at 50k/250k/1m vertices, identical results. Scan 145/509/2331 ms, indexed 5.12/4.14/3.24 ms, setup 76/338/1190 ms.~~
- [x] ~~Reduce index construction allocation: direct insertion, no full dirty-update staging. CPU setup 25/99/407 ms at 50k/250k/1m vertices.~~
- [x] ~~Reuse active spatial index across strokes with attribute version and buffer invalidation. 1m vertex synthetic cache: 426 ms cold, 0.25 ms for 1000 cache acquisitions.~~
- [x] ~~Audit direct viewport position writes, component transforms, history, layers, multires and wardrobe: observed writes mark position versions or replace attributes. Clear cache on sculpt exit; reject multiple unseen version increments.~~
- [ ] Verify viewport frame time and touch on Android (device acceptance remains open).
- [x] ~~Transactional reference edge split: interior/boundary, winding, mask interpolation and strict connectivity validation.~~
- [x] ~~Transactional reference edge collapse: link condition, conservative boundary protection, face normal checks, compaction and mask interpolation.~~
- [x] ~~Reference interior edge flip with duplicate-edge and face orientation guards; tangential relaxation with fixed boundary, mask weighting and backtracking.~~
- [x] ~~Reference brush-local split/collapse selection: midpoint radius, target-length hysteresis, mask protection and operation budget.~~
- [x] ~~Reference quality-driven local flips: improve minimum normalized triangle quality, preserve masks and region bounds.~~
- [x] ~~Reference topology snapshot history: atomic validation, exact undo/redo, isolated buffers and bounded entry count.~~
- [x] ~~Byte-bounded reference history: 64 MiB default retained typed-array budget, oldest snapshot eviction and atomic oversized-mesh rejection.~~
- [x] ~~Reuse validated connectivity across adaptive split/collapse/flip candidates; one initial build plus one per accepted operation (additional builds possible for rejected outputs).~~
- [x] ~~Local half-edge flip cache foundation: six affected half-edges and adjacent twins updated without full rebuild; equivalence and rejection tested.~~
- [x] ~~Integrate local flip cache into adaptive quality pass: one initial full connectivity build across multiple accepted flips; reference equivalence tested.~~
- [x] ~~Incremental edge split cache foundation: boundary/interior patches, midpoint mask interpolation and half-edge equivalence.~~
- [x] ~~Integrate incremental splits into adaptive tessellation: six successful splits tested with one full connectivity build.~~
- [x] ~~Collapse safety prerequisites: reject newly orphaned vertices and protect masked incident faces in adaptive collapse.~~
- [x] ~~Stable face storage primitive: persistent unaffected face IDs, local incidence updates and atomic malformed patch rejection.~~
- [x] ~~Reuse collapse validation for rejected candidates in each adaptive iteration: masked 64-vertex fixture returns no edits with 2 builds instead of 32.~~
- [x] ~~Assert intended collapse rejection reasons for boundary, missing edge, duplicate face, orphaned vertex and inverted geometry.~~
- [x] ~~Validate staged face patches locally, rejecting duplicate faces, winding conflicts, non-manifold edges and disconnected vertex fans before changing stable IDs.~~
- [x] ~~Stable vertex retirement: reject referenced or already retired vertices; prevent retired IDs from entering new faces.~~
- [x] ~~Stable local edge collapse: preserves unaffected IDs, retires only the removed vertex, matches reference output and rejects unsafe edits atomically.~~
- [x] ~~Use one stable topology for mixed adaptive split/collapse batches and grow vertex storage geometrically; verify equivalence to reference, mask protection and one initial build.~~
- [x] ~~Seed adaptive candidates with one edge scan, then refresh only edges incident to changed faces. Verify deterministic selection and mixed-topology equivalence.~~
- [x] ~~Colab CPU benchmark: ten operations, identical output against full rescans; medians 23.2→12.7 ms at 1,024 vertices, 91.4→53.1 ms at 4,096, and 221.0→126.8 ms at 9,216. This is a whole offline pass, not a frame-time or Android benchmark.~~
- [x] ~~Byte-bounded topology delta history: store changed typed-array blocks only, with exact undo/redo across changed index lengths and mask creation; preserve the legacy snapshot implementation for current callers.~~
- [x] ~~Bounded background topology worker and single-job client: transfer owned copies, reject oversized jobs, cancel and isolate stale results.~~
- [x] ~~Experimental Sculpt action: refine around the last stroke in a worker, use delta undo/redo, and preserve the mask and mesh on saved project reopen. Verified in Chromium with touch, cancel and a UV rejection.~~
- [x] ~~Defer rebuilding component adjacency after adaptive geometry changes until a dependent tool requests it; test the rebuilt face count.~~
- [x] ~~Run larger Chromium touch cases (5,041 and 9,409 vertices): four collapses, mask preserved, exact undo/redo, cancel and save/reopen.~~
- [ ] Profile the remaining stalls before broader rollout. On the Colab Chromium/software-rendering fixture, 5,041 vertices measured 289 ms median click-to-result and 199 ms median worst frame gap across three runs (prior: 290/208 ms). This does not establish a meaningful speedup or Tecno performance. At 9,409 vertices, one run measured 414/244 ms. Keep the opt-in and vertex limit.
- [x] ~~Add optional browser profiler for committing topology buffers, mask refresh, undo recording, and viewport apply.~~ Run the touch script with `SCULTA_ADAPTIVE_PROFILE=1 SCULTA_ADAPTIVE_SEGMENTS=96`. Initial software-renderer observation: viewport apply 62–187 ms, of which buffer replacement measured 20–62 ms across two runs; history recording stayed at or below 0.1 ms and mask updates at or below 1.5 ms. Timings are nested, not additive. Identify the remaining apply and render stalls before increasing budgets.
- [x] ~~Prepare normals and bounds in the adaptive worker and transfer them for forward display; eliminate the remaining unused synchronous adjacency rebuild. Chromium verifies rendering data against Three.js and no forward normal recomputation.~~
- [x] ~~Colab profiling on 9,409 vertices: three software-renderer touch runs measured median 35.9 ms mesh apply, 376 ms click-to-result, and 223 ms worst frame gap. Worker-only staging with the unused rebuild still present measured 175.4/431/291 ms in three runs. Not a Tecno benchmark; undo still prepares render buffers on demand.~~
- [x] ~~Keep adaptive output within the worker’s 20,000-vertex/40,000-triangle limits. Skip splits that would overflow; safe collapses may free room for a later split. Test unchanged capped input and mixed edits at the cap.~~
- [x] ~~Cancel an active refine job immediately when sculpt mode/symmetry changes or another sculpt edit commits. Verify mode and mask interruption with real Chromium worker jobs, retaining the user’s new mask and exact geometry.~~
- [x] ~~Preserve normalized per-vertex RGB through stable topology splits and collapses, worker transfers, and exact delta undo/redo. Legacy reference operations still reject attributes they cannot preserve.~~
- [x] ~~Expose normalized RGB preservation in Sculpt for indexed vertex-painted meshes. Chromium checks masks and RGB across refine, exact undo/redo and project reopen; stale worker output cannot overwrite a newer color version.~~
- [x] ~~Stable topology UV foundation: interpolate chart interiors, protect open/seam vertices, refuse inverted or degenerate UV triangles, and preserve UVs in worker buffers and history. Test two coincident chart boundaries with mirrored UVs.~~
- [x] ~~Expose single-chart-set UV0 refinement for static textured meshes. Chromium verified protected open chart boundaries and exact undo/redo/reopen on textured fixtures. Blender reopened a Sculta export with 40 faces, UV0, RGB and an embedded base color texture.~~
- [x] ~~Preserve vertex RGBA and interpolate alpha through split and collapse, worker transfer, viewport history and saved projects. Chromium verified 25- and 5,041-vertex textured RGBA fixtures; the exported GLB retained float alpha 0.25–0.75 exactly, and Blender reopened UV0 and alpha within its byte-color precision.~~
- [x] ~~Validate one-axis mirror correspondence by position, involution, and reflection-corrected face winding; reject missing/ambiguous counterparts and asymmetric triangulation rather than choosing a side.~~
- [x] ~~Stage both off-plane mirrored splits before editing either side, verify mirrored result winding and attributes, and keep the original mesh/IDs when the counterpart is protected.~~
- [x] ~~Stage mirrored off-plane collapses atomically, reject overlapping neighborhoods, and test opposite-side masking, stable face IDs, geometry and alpha.~~
- [x] ~~Schedule mirrored split/collapse pairs around a brush point, refresh only changed candidates, and enforce budgets for two edits at once. Tests cover consecutive splits, collapse, a protected counterpart and insufficient capacity.~~
- [x] ~~Route explicit one-axis mirror jobs through the adaptive worker and preserve combined operation/mesh caps and render buffers.~~
- [x] ~~Expose one-axis adaptive symmetry in Sculpt for validated symmetric meshes. The worker uses the brush’s local mirror plane. Chromium touch verified paired geometry, exact undo/redo and project reopen, and refused asymmetric geometry and multiple axes.~~
- [x] ~~Separate edge density from brush footprint: offer Fine, Balanced and Coarse targets, preserve the existing default, and distinguish a blocked capacity from no safe edits. Chromium verified Fine enables a paired edit without changing brush radius.~~
- [x] ~~Reuse the validated stable topology for input mirror pairing, keeping strict final validation after edits. Chromium verified 5,202- and 9,522-vertex mirrored cases with exact undo/reopen. Repro: `SCULTA_MIRROR_SEGMENTS=69` on the mirror touch script. Median click-to-result over three software-renderer runs fell from 635 ms to 506 ms, with four vertices removed in both. This is not a Tecno measurement.~~
- [x] ~~Require two-axis mirror maps to commute; schedule a four-edge orbit atomically without raising the budget. Test four matching splits/collapses, masked fourth partner, and insufficient operation/mesh caps.~~
- [x] ~~Expose two-axis adaptive refine without raising the four-operation cap. Chromium verified paired splits/collapses on 100- and 4,900-vertex fixtures with exact undo/redo and reopen. Three axes and asymmetric geometry are rejected without changing the mesh.~~
- [x] ~~Cap each live adaptive undo delta at 1 MiB of typed-array payload, counting both edit directions and every attribute. Refuse the edit before changing the mesh. Chromium’s 19,600-vertex simulated oversized-delta test verifies the refusal is atomic; ordinary dense refine still passes.~~
- [x] ~~Preserve UV0 and UV1 independently through refine, worker transfer, delta undo, save and export, while checking both chart orientations and protecting boundaries. Chromium verified textured refinements on 25 and 5,041 vertices; Blender reopened the GLB with its embedded texture using the second UV map. Reject tertiary UV sets.~~
- [x] ~~Validate worker replies before applying topology: enforce operation groups/caps, bounded triangle indices, finite buffers, matching mask and paint/UV attributes, and render-buffer shape. Chromium verifies a malformed result cannot change geometry.~~
- [x] ~~Disambiguate coincident mirrored seam vertices only when their reflected, oriented incident faces yield unique matches. Bound fan comparisons, reject indistinguishable charts, and verify a live UV seam fixture retains both seam edges and UVs after paired refine and reopening.~~
- [x] ~~Verify one chronological undo/redo sequence across refine, another brush stroke, mask inversion, and an Object-mode move. Chromium restored exact geometry, UVs, RGBA, masks and transform order on 25- and 5,041-vertex meshes. Repro: `SCULTA_ADAPTIVE_MIXED=1`.~~
- [x] ~~Add session-only opt-in refine after a completed brush stroke. Default stays manual; automatic jobs use the same worker, mask and stale-result checks but skip above 2,000 vertices or 4,000 triangles. Unchecking cancels pending automatic work without discarding the stroke or interrupting manual jobs. Chromium verified cancellation, separate brush/refine undo entries, and skipping the 19,600-vertex case without disabling manual refine.~~
- [x] ~~Restore an actually absent sculpt mask when undoing or cancelling its first edit; ignore Clear on an unmasked mesh. Chromium verified brush paint, invert, touch cancellation, and exact refine/mask undo and redo in order. Repro: `SCULTA_ADAPTIVE_FIRST_MASK=1`.~~
- [x] ~~Check the source buffer type/length and both directions of changed blocks before applying a topology history delta. Chromium verified that stale undo does not change geometry or consume history, and normal undo/redo and reopen still work with UV0/UV1 and RGBA. Repro: `SCULTA_ADAPTIVE_STALE_UNDO=1`.~~
- [x] ~~Exercise live worker validation on imported duplicate faces, inconsistent winding, a non-manifold edge, and a disconnected fan. Phone-size Chromium matched each distinct diagnosis, preserved the brush result, added no bogus refine history, and undid the brush normally. Repro: `SCULTA_ADAPTIVE_DEFECTS=1`.~~
- [x] ~~Borrow packed UV/color and 32-bit index arrays during viewport capture; the worker still transfers only owned copies. Preserve unpacking of normalized/interleaved inputs. At 19,600 vertices, Cloud CPU capture removed 1,090,904 bytes of redundant copies and measured about 0.40 ms → below 0.01 ms per capture; this is not whole refine or an Android benchmark. Repro: `node scripts/profile-adaptive-capture.mjs`. Textured 5,041-vertex Chromium refine, undo/redo and reopen passed.~~
- [x] ~~Pack shared interleaved GLB positions/normals on Sculpt entry without modifying source UVs or shared bytes. Chromium imported a real strided GLB and verified a brush stroke, UV-preserving refinement, exact undo/redo and project reopening. Repro: `SCULTA_ADAPTIVE_INTERLEAVED=1`.~~
- [x] ~~Refine around up to eight sampled dabs from the completed stroke, not just the endpoint. Keep a shared edit budget, protected masks and atomic mirror groups; do not fill gaps between samples. Chromium touch verified an earlier part of a drag refined and exact undo/redo. On a 9,409-vertex Cloud CPU fixture, one versus eight sampled neighborhoods took 82.4 versus 95.4 ms median for four edits, with one connectivity build each. Not a device or frame benchmark. Repro: `SCULTA_ADAPTIVE_STROKE=1`.~~
- [x] ~~Reject out-of-box edge midpoints before exact brush-sphere checks without changing eligible edges. A same-process A/B at 9,409 vertices preserved identical output and examined edge count; eight-dab median 86.6→77.2 ms and total distance calls 233,020→25,695, including 4,035 exact dab checks after the change. Single-dab 79.5→76.8 ms. CPU-only; no Android inference. Repro: `node scripts/profile-adaptive-stroke.mjs`.~~
- [x] ~~Guard in-session adaptive history against accidental index drift outside saved delta blocks using a compact whole-index fingerprint. Undo refuses stale connectivity without consuming history. Chromium covered a 5,041-vertex textured mesh, and unit regressions covered undo and redo with unchanged-block drift. Repro: `SCULTA_ADAPTIVE_STALE_UNDO=1 SCULTA_ADAPTIVE_STALE_INDEX=1 SCULTA_ADAPTIVE_SEGMENTS=70`.~~
- [x] ~~Stop chronological undo at the newest edit evicted by bounded viewport, sculpt, texture, weight, or cage history; never rewind an earlier tool through a missing edit. Chromium verified the undo-limit message, unchanged scene, and surviving redo. A three-seed textured topology corpus also verified exact retained undo/redo, byte bounds and manifold output. Repro: `SCULTA_ADAPTIVE_HISTORY_CAP=1`.~~
- [ ] Verify native Android behavior and expand beyond two UV sets or two mirror axes only with safety coverage.
- [ ] Extend viewport refinement beyond the supported indexed static meshes, up to two UV sets, and supported one/two-axis symmetry; keep unverified attribute and animation combinations guarded.
- [x] ~~Add sparse 8³ Float32 signed-distance storage with a chunk budget, atomic bounded batch writes, consistent negative coordinates, deterministic iteration, and release of empty chunks. Unknown samples remain distinct from zero. The radius-48 test sphere stored 58,310 known samples in 1,460,224 field-buffer bytes versus 3,881,196 for a full 99³ grid; temporary input was 932,960 bytes and median write time was 8.8 ms on Cloud CPU. Repro: `node scripts/profile-sparse-volume.mjs`.~~
- [x] ~~Build a bounded reference sparse field from a closed triangle mesh. Verify signed face/edge/corner distances, scale and origin mapping, a nested cavity, and rejection of open meshes and over-budget work. Sign classification follows [generalized winding numbers](https://igl.ethz.ch/projects/winding-number/). Input self-intersections are not screened; not wired to the editor.~~
- [x] ~~Reconstruct bounded watertight reference surfaces from sparse fields using a [tetrahedral cell decomposition](https://globals.ieice.org/en_transactions/information/10.1587/e74-d_1_214/_p). Weld shared intersections, handle grid-aligned zeros without inventing solids from unattached zero plateaus, and reject incomplete bands and output limits. Blender 4.3.2 reopened the reference hollow cube OBJ with 232 vertices, 456 triangles, two closed components, no non-manifold edges, and signed volume 212 versus analytic 208. Repro: `node scripts/profile-sparse-reconstruction.mjs /tmp/example.obj`. No editor integration yet.~~
- [x] ~~Add an explicit Sparse preview method in Voxel remesh with Standard still the default. For one closed mesh, the worker welds exact temporary seams, projects masks and face sets, and optionally compensates volume. Chromium verified cancellation, budget refusal before mutation, apply, exact undo/redo, and project reopening. Repro: `node tests/sparse-remesh-touch.cjs` with Playwright. UVs, textures, weights and extra materials are not retained; native Android remains open.~~
- [x] ~~Reject remesh Apply if masks or face-set IDs changed after capture. Chromium verified a stale mask preview cannot overwrite the newer mask; a fresh preview still applies, undoes, redoes, and reopens. The Standard fusion regression also verifies changed face-set IDs are refused.~~
- [x] ~~Reproject sparse-preview RGB/RGBA and masks in the same nearest-triangle pass. Chromium verified all four channels through apply, stale-color refusal, exact undo/redo, reopening, and GLB VEC4 export. Blender reopened the 3,072-triangle GLB and recovered alpha 0.251–0.749 within byte-color precision. UV/material reprojection is not included.~~
- [x] ~~Retain one eligible UV0 base texture in Sparse preview with chart-aware corner projection, separate render vertices at UV seams, and shared welded-surface normals. Chromium verified UV0 texture retention, stale UV refusal and project/GLB reopening. Blender validated an embedded 48×8 atlas, 1,734 render vertices and a watertight 1,538-vertex welded mesh. UV1 textures, extra maps and arbitrary material layouts remain unsupported.~~
- [x] ~~Offer Sparse Auto grid selection: try 40, 24, then 16 cells and keep the finest result within actual mesh/work limits. Retry only typed capacity failures, not invalid geometry. Chromium verified a 4,000-triangle budget selects 16 cells without changing the source during preview. This is global grid selection, not spatially adaptive resolution.~~
- [x] ~~Process sign classification in isolated 8³ block snapshots and report bounded worker progress for triangle sampling, block signing, reconstruction, and projection. Unit tests compared output with and without progress and proved snapshots cannot mutate the field. Chromium observed actual block counts; cancellation and source-preservation checks still pass. Work is still serial within the remesh worker.~~
- [ ] Sparse adaptive voxel remeshing and attribute reprojection.
- [ ] High-resolution sculpting and memory benchmarks.
- [ ] Advanced brushes and custom brush creation.
- [ ] Sculpt layers and multiresolution.
- [ ] Anatomy tools.
- [ ] Automatic retopology and animation validation.
- [ ] Mask, symmetry, deformation, stylus and palm rejection reliability.
- [x] ~~Build debug APK from `993dcd03d69ea97ff0369602c4d60c39484f083c` with Gradle 8.9, JDK 17 and SDK/Build Tools 35. Verify 4 Android JVM tests, signature, alignment, launcher and all 131 bundled assets.~~
- [x] ~~Keep a side-by-side QA APK with the same assets and application ID `dev.sculta.mobile.gap2qa`.~~ APK SHA-256: `4ae0ce38b6c17f18fdf156aea528ccf5147810c05dce159456cec45dfcd2258e`; QA-only label and app ID are not repo modifications.
- [x] ~~Check browser regression workflows for surface modeling, masked sculpt layers, project save/reopen, rigging and animated FBX; independently reopen the FBX in Blender and verify 17 bones and animation.~~
- [x] ~~Package updated QA build from `50fbedd5fe04506e6c7fe48bde5ff0cc21485c50` (versionCode 8).~~ Same side-by-side app ID and signer as the previous QA build; label, version and app ID are QA-only overrides. APK SHA-256 `07a665258a30e87ab85ab44f433e54fa12fb622ac6a08e4c879cd05b070e7fdd`. Verify four Android JVM tests, signature, alignment and all 132 packaged assets. A 100-vertex saved fixture with UV1 texture and RGBA passed two-axis refine, exact undo/redo and reopening in Chromium.
- [x] ~~Build and verify side-by-side Android QA v9 from `c834584e3dcd0e2f3783c6089fbec769a1ee896c` with opt-in brush-release refine and the topology history guards.~~ Fresh Android JVM run: 4/4. Verified signer matches v8, alignment, launcher, and all 132 assets byte-for-byte. APK SHA-256: `d9fb47c1e47dfc8f59f895efe48d1ec82d0602afba076d548ad26253967b9af5`. App ID and label are QA-only; no physical Android launch claimed.
- [x] ~~Build Android QA v10 from `66070b5067336f0503ba9742da18dd02597aa934` with Sparse preview, safe Apply and RGBA transfer.~~ Fresh four Android JVM tests passed; v9-compatible signer, alignment, launcher and all 136 assets verified. APK SHA-256: `aac76f148e63f13940190bf91e87502bad0a0bcecdfa961154fb77ebadb2bcb7`. Side-by-side app ID; source color fixture verified in Chromium.
- [ ] Install and exercise adaptive refine, Sparse preview, file picker, performance and launch on the physical Tecno. No device was attached.

Current verification: 666/666 Node tests; experimental adaptive refine is integrated for supported static meshes; on-device acceptance and larger-mesh budgets remain open. Generated assets excluded from commits.

