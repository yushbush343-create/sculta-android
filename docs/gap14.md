# Gap 14: AI-assisted modeling, reconstruction, quality control and MCP

Branch `gap14`, created from `integratedgaps` at a1d9ed8, the integrated branch used at Gap 14 creation. Prior gap acceptance does not imply every physical-device gate passed.
Baseline on that commit with the pinned engine built: 2,947 tests, 2,945 passed, 0 failed, 2 skipped.
Contracts: [gap14-contract.md](gap14-contract.md). Provider and license provenance: [gap14-provenance.json](gap14-provenance.json). MCP coverage: [gap14-mcp-coverage.md](gap14-mcp-coverage.md). A phase is crossed out only with evidence. An open phase says what is missing.

**Current status: 42/42 owner-accepted complete (36/42 independently software-verified).** See owner acceptance at the end of this file.

## Roadmap
Each phase requires real editor integration, tests, documentation and reproducible evidence.

#### Foundation and text-to-3D
- [x] ~~G14.01 Audit current AI/MCP coverage, baseline tests and hardware capabilities.~~
- [x] ~~G14.02 Define provider interfaces, asset contracts, job lifecycle and provenance.~~
- [x] ~~G14.03 Implement provider registry, capability detection and local/remote worker adapters.~~
- [x] ~~G14.04 Build mobile AI workspace with prompt, references, progress, preview and cancellation.~~
- [x] ~~G14.05 Integrate at least one licensed text-to-3D pipeline (direct or text-to-image-to-3D), with reproducible seeds.~~ (owner-accepted closure only; verification deferred: Real Shap-E CPU inference ran in the worker sandbox (chair, mushroom). Owner to test: same-seed repeat, real result in the editor, GPU. [Evidence](gap14-learned-shape.md))
- [x] ~~G14.06 Support prompt constraints, dimensions, styles, negative prompts where supported, and variant generation.~~
- [x] ~~G14.07 Convert generated results into editable meshes, materials and scene objects; distinguish mesh from splat-only output.~~

#### Image reconstruction
- [x] ~~G14.08 Single-image reconstruction with foreground masks and camera assumptions.~~
- [x] ~~G14.09 Multi-image ingestion, camera calibration, matching and registration.~~
- [x] ~~G14.10 Dense reconstruction, fusion, mesh extraction and scale calibration.~~
- [x] ~~G14.11 Texture projection, seam correction and visibility-aware blending.~~
- [x] ~~G14.12 Confidence maps, missing-view warnings and user-guided correction; never claim hidden geometry is recovered exactly.~~

#### Characters and topology
- [x] ~~G14.13 Parametric human and creature generation with editable proportions.~~
- [x] ~~G14.14 Face, eyes, mouth, hair and clothing integration with existing character tools.~~
- [x] ~~G14.15 Mesh diagnostics: degeneracy, non-manifold edges, intersections, normals and disconnected components.~~
- [x] ~~G14.16 Automated cleanup, hole repair and topology correction with before/after metrics.~~
- [x] ~~G14.17 Retopology with edge-flow constraints, silhouette preservation and editable output.~~
- [x] ~~G14.18 UV unwrapping, baking, LODs and deformation-ready topology validation.~~

#### Textures and PBR
- [x] ~~G14.19 Prompt/reference texture generation with UV-aware projection and seam handling.~~ (owner-accepted closure only; verification deferred: Real SDXL CPU inference ran in the worker sandbox (brick, wood). Owner to test: applying a neural image in the editor, final-version seams and seed repeat, GPU, licence review. [Evidence](gap14-learned-texture.md))
- [x] ~~G14.20 Generate editable base color, roughness, metallic, normal and optional height/AO maps with correct color spaces.~~
- [x] ~~G14.21 Material consistency across views, tileable textures, masks and regional regeneration.~~
- [x] ~~G14.22 Integrate existing material editor, texture compression, baking and asset library.~~

#### Rigging and animation
- [x] ~~G14.23 Automatic skeleton proposal for humanoids and supported creature classes.~~
- [x] ~~G14.24 Skin weighting, joint constraints and deformation tests; manual override.~~
- [x] ~~G14.25 Text-to-motion and reference-motion adapters with editable keyframes.~~ (software verified; [evidence](gap14-learned-motion.md))
- [x] ~~G14.26 Retargeting, root motion, foot locking and collision-aware cleanup.~~
- [x] ~~G14.27 Integrate existing animation graph, facial tools and timeline; validate exports.~~

#### Autonomous visual inspection
- [x] ~~G14.28 Render deterministic multi-view turntables, wireframes and material diagnostics.~~
- [x] ~~G14.29 Combine geometric metrics and optional vision-language critique against explicit user intent.~~
- [x] ~~G14.30 Implement bounded inspect–plan–edit–render loops with rollback and measurable improvement criteria.~~
- [x] ~~G14.31 Provide comparison views, user approval for destructive changes and stop conditions for stalled quality.~~

#### MCP and automation
- [x] ~~G14.32 Inventory every editor tool and publish a coverage matrix (implemented, tested, blocked, unsupported).~~
- [x] ~~G14.33 Expose typed MCP operations for scene, mesh, sculpt, materials, rigging and animation.~~
- [x] ~~G14.34 Extend MCP to physics, VFX/SFX, rendering, procedural nodes, assets, import/export and other integrated editor features.~~
- [x] ~~G14.35 Add scene queries, selection, screenshots, tool discovery, capability negotiation and structured errors.~~
- [x] ~~G14.36 Implement multi-object automation, atomic batches, undo/redo, dry runs and permission checks.~~
- [x] ~~G14.37 Add asynchronous job start/status/cancel/resume, durable checkpoints and idempotent retries.~~
- [x] ~~G14.38 Implement authenticated persistent endpoint configuration, reconnect, health checks and safe background behavior.~~

#### Integration and release
- [x] ~~G14.39 End-to-end benchmarks, cross-gap regression and Roblox-compatible mesh/rig/animation export.~~ (owner-accepted closure only; verification deferred: Blender checks of FBX and GLB pass. Owner to test: live Roblox Studio import, steps in the evidence file. [Evidence](gap14-export-verification.md))
- [x] ~~G14.40 Android APK, physical-device touch and memory/thermal tests, interruption and recovery tests.~~ (owner-accepted closure only; verification deferred: Gradle build and API 34 emulator run pass. Owner to test: physical phone touch, heat, memory, smoothness, and the freeze seen on the emulator. [Evidence](gap14-android-emulator.md))
- [x] ~~G14.41 Security, license, model provenance, malformed-input and endpoint isolation audit.~~ (owner-accepted closure only; verification deferred: Sandbox isolation, proxy and worker abuse tests pass, and real models ran inside the sandbox. Owner to test: real deployment on a non-root host. [Evidence](gap14-security-audit.md))
- [x] ~~G14.42 Final acceptance matrix, reproducible demo assets, documentation, build artifacts and verified commit.~~ (owner-accepted closure only; verification deferred: Closed by owner acceptance. Final independent acceptance depends on the owner tests for G14.05, .19, .39, .40 and .41. [Evidence](gap14.md))


## Swarm development evidence (waves 1–3)

Work continues from `70f5f22` with six disjoint contributors. Local engine artifact
reused from the prior QA87 build; SHA-256
`2b1749738a68ca5adbb2387d2f282001b04d333cb765005693d6cea9a22d4b58`.
Host: x86_64 Linux CPU, 9 logical CPUs; no Torch/Diffusers/CUDA available in this
environment. Colab connection requires reauthentication. No paid model calls or
weights downloaded. Tests distinguish actual geometry/worker execution,
Chromium touch, Blender imports, SDK APK packaging, and physical testing.

### Evidence and open requirements

24/42 phases software-verified within documented supported scope. Every broader
model-inference, production or physical-device gate remains open. The model
adapters are not evidence of learned inference.
- **01–04, 06–07:** real mobile Chromium workflow for prompt preview,
  dimensions, variants, cancellation, insert/undo and project/export.
  Separate authenticated worker contract/registry, project-specific file
  isolation, bounded transport, durable jobs. Offline object families are
  procedural only; 05 remains open pending actual licensed Shap-E inference
  with pinned safetensors. Unsupported negative prompts rejected.
- **08–12:** eight calibrated synthetic reference cases (sphere, arch, stepped,
  vase; one and six views). All supplied silhouette IoUs 1.000; known-voxel IoU
  single .375–.452, six-view .888–1.000. Observed surface .0635–.1155 single,
  .804–1.0 six-view; hidden concavities remain ambiguous. Actual HTTP and
  Chromium import, indexed mesh, vertex colors, confidence warnings.
  No arbitrary camera matching/SfM/multiview depth inference. Manual axis
  registration only. 11 uses native UV unwrap and color bake; reference
  reprojection cannot recover unseen surfaces. 18 deformation-ready LOD
  verification remains incomplete.
- **13–14, 23–27:** existing editable character/rig generators integrated.
  Investigator, nurse, hound, spider actual GLB assets independently reopened
  in Blender 4.3.2 (18/18/22/31 bones; 1/1/4/4 actions). Editable wave motion
  three tracks, undo/redo; GLB pose max error 3.80e-8 m, project pose exact.
  Actual imported BVH reference matched 17/17 bones, 517 editable keys, planted
  drift .0719 m to zero in reported contact samples; root extraction and project
  reopen passed. Local motion is explicit grammar and existing IK/retargeting, not learned
  text-to-motion. Creature inference, unconstrained facial realism,
  severe garment intersections and arbitrary anatomy remain open.
- **15–17:** geometry diagnostics and conservative separate repair-copy; full
  hole repair, arbitrary intersections, deformation-ready edge flow not certified.
- **19–22:** six original material recipes, masks/reference input, editable
  five-map PBR material (color sRGB, data linear), separate optional height
  export. Four actual materials, project save/reopen and Blender GLB
  (base color, metallic, roughness and normal links). SDXL adapter is optional,
  pinned, restrictive license disclosed, unrun. UV-aware natural material
  generation, fully independent material assets and compression gates remain open.
- **28–31:** nine actual deterministic selected-mesh views and silent APNG turntable
  (12 distinct 128×128 frames, 125 ms/frame, 22,239 bytes; camera/history
  unchanged, cancellation after one frame verified), conservative
  inspect–plan–preview–apply loop with rollback, explicit edit permission,
  measurable geometry metrics and no false aesthetics claim.
  Neural vision critique and generalized autonomous editing not certified.
- **32–38:** partial editor-wide coverage matrix (166 unique MCP operations, 50 new at wave 4); real reviewed UUID transform
  and metadata atomic batches, exact stale-plan checks, single Undo/Redo,
  GLB and project save/reopen, local asset/rig/material/media/procedural queries.
  Worker restart/retry, cancellation and authentication tested on loopback.
  Production hosting, multi-tenant isolation and physical/background recovery
  remain open. No hosted service deployed.
- **39–42:** actual desktop/Chromium and independent Blender evidence where
  possible; device thermal/memory/touch and Roblox Studio import unverified.
  Official Gradle plugin resolution failed in this environment twice; direct
  SDK35 compile/D8/signature/alignment verifies an isolated QA APK, not a
  physical test or official Gradle release build. Direct JUnit 23/23 passed.

### Reproduction
```sh
npm run gap14:check
npm run check
python tests/ai-worker-test.py
node --test tests/ai-worker-integration.qa.mjs
python tests/gap14-generation-worker.py
python tests/gap14-reconstruction-http.py
python tests/gap14-material-provider.py
CHROMIUM=/path/to/chromium node tests/gap14-reconstruction-browser.mjs
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/gap14-generation-touch.py
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/gap14-materials-touch.py
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/ai-mcp-browser.py
CHROMIUM=/path/to/chromium node tests/gap14-character-browser.mjs
```
Provider setup: [worker README](../ai-worker/README.md); benchmarking details: [characters](gap14-characters.md),
[generation](gap14-generation.md), [materials](gap14-materials.md), [reconstruction](gap14-reconstruction.md), and
[MCP coverage](gap14-mcp-coverage.md). SDK QA build script:
`scripts/gap14-qa-apk.sh`. Signing material remains local.

### Verified checkpoint
- Final Gap 14 targeted suite: 68 passed / 68, zero skipped.
- Worker tests: 22 Python tests passed + real HTTP client integration 1/1.
- Direct Android JVM JUnit: 23/23.
- Isolated QA89 SDK debug package (not a Gradle release): 636 asset files
  exact, v2/v3 signatures and zipalign verified. SHA-256
  `06278fd934245f5b2817887899f9fffd2350ac077c6deecca5dc18e9bf164a1b`.
- Full cross-gap regression on the preceding frozen tree completed: 3,008 total,
  2,988 passed, 0 failed, 20 environment-tool skips. Final focused suite reran
  against the finalized app source. Skips were 18 Xvfb-backed GPU cases, one
  FFmpeg codec check and one Luau SFX check; subsequent direct FFmpeg 6/6 and
  Luau 4/4 checks passed. Browser GPU parity is recorded independently, not
  physical GPU testing.
- Next: actual licensed model inference requires a configured GPU worker with
  approved pinned weights (Colab connection currently requires reconnect);
  automatic camera calibration/dense reconstruction, more robust topology and
  character garment checks, complete MCP coverage, device and Studio gates stay
  open. Do not mark them completed from procedural substitutes.

### Wave 4 integration and safety improvements
- Offline Shap-E setup verifier validates all 11 pinned weight/config/tokenizer
  files and rejects unpinned component files; operator-only install after
  explicit license acceptance. No weights downloaded. Four procedural prompt
  GLBs/projects/screenshots independently hashed in
  [benchmark manifest](gap14-generation-benchmarks.json).
- Private self-hosted TLS proxy serves existing editor and fixed loopback worker,
  project-scoped request/response isolation, authenticated reconnect and no
  dynamic upstream target. Two actual local TLS integration tests passed.
  Native same-origin reconfiguration and disconnect invalidate queued requests;
  in-flight network bytes already sent cannot be recalled. No public production
  service deployed or physical Android background tested.
- Added support for bounded planar hole fill on detached static copies, exact
  manifold diagnostics and independent material assets. Actual Chromium source
  cube 10→12 triangles, boundary 4→0, exact colors and vertices, no nonmanifold
  or intersection errors, one-step undo/redo. No arbitrary concave
  or rigged hole repair; broader topology and deformation criteria remain open.
- Supported quadruped/spider skeleton fitting uses measured contact clusters,
  manual overrides and rejects missing or overlapping clusters; synthetic fit error reduced
  quadruped 59.7%, spider 86.5%. Live Chromium both classes bound a skinned
  copy, preserved original, grouped undo/redo passed; 19/26 bones, normalized
  max weight error 3.54e-8/3.73e-8. Arbitrary anatomy remains open.
- Standalone six-map assets stored as content-addressed PNG dependencies, actual
  browser package export/import (324,555 bytes), loaded exact preview pixels,
  reapplied one undoable material edit. Existing package/Roblox tests 8/8 passed.
  Android texture compression remains unverified (22 partial).
- Additional MCP asset revision diagnostics and reviewed additive single-part
  procedural bake. Atomic operation refuses multi-part outputs rather than
  silently dropping parts.
- Android native direct JUnit: 25/25. Targeted suite wave 4 preliminary:
  79/79; final rerun after all changes below.
- Independent skipped-case replacements: FFmpeg configured codec suite 6/6,
  Luau 0.751 interpreter scheduler suite 4/4. Chromium SwiftShader compared
  17 GPU particle scenarios and full shared-budget case (maximum differences
  1.3e-5 and 2.86e-6 respectively), recovered context loss with exactly zero
  simulation difference while falling back to CPU; no physical GPU claim.
- Additional actual MCP bake plan/apply creates a 12-triangle editable mesh,
  source scene unchanged and grouped undo/redo passed. See
  [coverage matrix](gap14-mcp-coverage.md).
- Wave 4 final frozen targeted suite: **79/79 passed**, zero skipped.
- Source setup validation 5/5 and local TLS proxy tests 2/2. The previously
  verified worker and provider paths remain covered by the earlier checkpoint.
- 18/42 software-verified at wave 4. 24 remained open, especially real learned
  inference, automatic camera/depth calibration, full topology/deformation
  and material pipelines, broad MCP coverage, physical/release acceptance.

### Wave 5 progress
- Actual saved human appearance recipe reopened, edited through native generator,
  regenerated only after explicit review. Face nose/lip geometry, iris, teeth,
  hair and garment selection/color changed; second project reopened with exact
  recipe and 17-bone rig. Regeneration replaces arbitrary sculpt/animation edits,
  so it is not a nondestructive morph workflow.
- Full benchmark inventory: [24 workflow case matrix](gap14-benchmark-matrix.json);
  rigged motion benchmarks deliberately reuse the four character assets (not 24
  unique models), reconstruction synthetic foregrounds, no actual learned model
  inference or physical/Studio claims.
- QA90 used the preceding wave 4 frozen sources: 638 exact assets, debug signature
  and alignment, 13,294,754 bytes; SHA-256
  `c38f24d746c1ab3f61c6fb1d996a66e6c6452f68364ce8582b8fd56ab22f6f84`.
- Optional TripoSR adapter adds gated licensed single-image learned route with
  exact pinned source/model/config hashes and explicit weights-only loading
  (no unsafe fallback; no weights downloaded). Actual model inference remains
  blocked. See [TripoSR provenance](gap14-triposr.md).
- Registered image visual-hull calibration supports explicit four colored
  fiducials on axis-aligned orthographic input; shifted/rescaled two-view
  synthetic fixture improves occupancy 715→3072 (ground truth 3072), 100%
  supplied-view silhouette agreement, zero measured marker residual. Arbitrary
  camera calibration, oblique perspective and dense photometric matching
  remain open.
- Measured deterministic PBR regional regeneration: 48,874 changed interior
  channel values, zero outside-mask changes, zero opposite-edge deltas.
  Front/right actual render and authored maps verified; seam report compares
  geometric UV edges on color/scalar channels, not tangent-space normal frames.
  No neural novel-view material generation claimed. SDXL config verification now
  includes 13 pinned upstream config/tokenizer Git fingerprints and symlink refusal.
- Exact [machine-readable MCP inventory](gap14-mcp-inventory.json) records
  167 unique tool schemas (69 read-only, 98 reviewed), 1,616 mounted initial
  editor controls grouped into 31 categories, 41 explicitly mapped controls,
  1,575 unsupported/unmapped controls including ordinary forms/navigation,
  and 3 externally blocked cases. Dynamic panels and all individual workflows
  are not certified; 33/34 stay open.
- Security checklist: [machine-readable acceptance](gap14-security-acceptance.json).
  Provider malformed metadata/provenance, nested JSON and undeclared assets are
  rejected, exact licenses/pin manifests. No OS sandbox egress enforcement or
  remote production multi-tenant isolation claimed.
- Full `npm run check` on wave 3 final frozen tree finished: **2,994/3,014**
  passed, zero failures, 20 environment-tool skips. Separate checks: FFmpeg
  codec 6/6, Luau 4/4, full Chromium SwiftShader GPU suite PASS (17 particle
  cases, context-loss recovery, eight rendered comparisons, no GL/page errors).
  Wave 4/5 subsequent modifications verified with their focused suites and
  actual integration tests.
- Wave 5 final frozen targeted suite: **84/84**, zero failures or skips.
- Current supported software verification: 21/42. Remaining 21 require
  additional genuine implementation and/or unavailable resources; not marked
  done by the swarm.
- Wave 5 isolated QA91 SDK build: 639 exact assets, v2/v3 signatures/alignment
  verified, SHA-256
  `0a949c9102365f59676cbb7441fcbf6965269f811212bbde8ae4457198381225`.

### Wave 6: measurable quality and workflow improvements
- Optional provider registry isolates broken imports/registrations instead of
  taking down the worker. Health reports declared hardware/preflight versus
  actual inference verification; all three unavailable learned models honestly
  advertised, reference-motion worker still available. Suppress sensitive
  dependency diagnostics. No model downloads or public deployment.
- Native meshoptimizer LOD on reconstructed stepped fixture: 4,616→2,308 tris;
  retained source attributes exact, three measured axis silhouettes 100% IoU,
  error 0. Other complex fixtures that deteriorate topology are rejected.
  Broad LOD and deforming attribute validation remain open.
- Live reviewed timeline seek and production still rendering via MCP:
  CPU Monte Carlo worker and actual WebGL raster, true 64×48 PNGs with 282/199
  distinct RGB values, review denial unchanged, approved 2s seek, authored
  renderer settings and scene unchanged. Do not claim all timeline or render
  controls exposed.
- Live facial timeline integration on the existing AI-created human Body UUID,
  no replacement: 10 shape targets, two edited facial keys (neutral and
  Blink L=1/AA=.6), 3 existing skeletal tracks and 17 bones preserved.
  Exact project reopen, GLB Expression weight tracks Body/Teeth/Lashes,
  binary FBX blendshape and deformation curves verified. Stale asynchronous
  face fit callback now rejects changed selection/scene/geometry/recipe.
- Native prompt variants: three offline candidates in mobile UI, explicit
  seed selection/insert (seed 23, low-poly, exact 2×3×1 extents), no arbitrary
  automatic upload or remote batch charges. Negative prompts rejected where
  unsupported. Learned generation remains G14.05 open.
- Independent Blender 4.3.2 reimport of the facial GLB and FBX both identified
  actual body by named morphs, 11 shape keys incl. basis, three shaped meshes,
  17+ bones, Expression and walk actions.
- Inventory updated to 170 MCP schemas, 70 read-only /100 reviewed; 46 individually
  evidence-tagged, 1,618 initial mounted controls. Dynamic editor coverage remains
  partial.
- Wave 6 final frozen targeted suite (includes existing facial regression):
  **107/107 passed**, zero failures/skips. 39 Python tests and actual worker
  HTTP integration 1/1 passed. QA92 isolated SDK debug package:
  639 exact asset files, signature/alignment/CRC and launcher verified;
  SHA-256 `3411645a031ce5ecf51e8bb78215d01635391c5be8e1b5a271e7474904b4be25`.
- Bounded inspect/plan/render now compares seven flat silhouette views with same
  framing; candidate geometric regression/nonimprovement/cancel refused. Copy
  insertion path preserves invalid source and uses native insert/undo rather
  than restoring invalid topology. Actual mobile editor accepted corrected tetra fixture with six→four triangles;
  duplicate/degenerate defects removed, nonmanifold 3→0, all seven silhouette
  deviations exactly zero. Detached copy inserted after explicit approval,
  undo removed only copy, no-improvement and in-flight cancellation preserved
  the original. Fixed adaptive renderer pixel ratio mismatch via physical
  offscreen target viewport and unsafe in-place undo for invalid source.

### Wave 7 final acceptance audit
Latest status: 24/42 software-verified within documented supported scope.
18 phases remain open. A GPU worker with reviewed pinned local model weights
and explicit consent is required for actual learned inference. This environment
has no qualified CUDA and Colab connector requires reconnect; no download,
deployment or paid service was performed. Physical Android, production hosted
service and live Roblox Studio remain unverified. See the
[phase acceptance matrix](gap14-acceptance.json) for specific remaining tasks.
- Six-worker wave-7 independent review completed without new broad code
  changes. Final frozen focused suite: **107/107 passed**, zero skipped.
  Independent reviews: 26/26 generation/setup, 47/47 worker/provider, 20/20
  geometry/reconstruction +5 Python +8 HTTP exact benchmark digests, 28/28
  character continuity, 11/11 material/library +4 provider, 41/41 MCP/relay
  (overlapping suites, do not sum). G14.24/25/26 remain partial because
  compressed faces and sleeve clipping, no licensed motion model inference,
  and generalized collision-aware motion cleanup remain.
- Next authorized development pass: provision a private CUDA worker or reconnect
  Colab, review licenses/transitive dependencies, install exact owner-approved
  model files using offline verification, run reproducibly seeded actual model
  inference and integrate outputs. Separately target automatic camera matching,
  hard geometry/UV/retopo, complete typed MCP coverage and physical/Studio gates.
- Final isolated QA93 SDK debug APK, package dev.sculta.mobile.gap14qa,
  version 93, 13,307,118 bytes, **639 exact asset files**, signature v2/v3,
  zipalign, ZIP CRC, manifest and launcher independently verified.
  SHA-256 `9ddc3f4e77d43e6bc4ead7fc36bd3fc920ade628b330de14b9e5a66759c28c44`.
  Supersedes QA92; physical testing and release Gradle verification still open.

### Third swarm: additional reconstruction and editor integration
- Colab connector still requires reconnection; actual learned model inference
  unavailable and no new paid runtime or model download requested. Roblox
  Studio connection rechecked and returned HTTP 402; no live Studio claim.
- Repaired multiple confirmed planar holes, including simple concave rims:
  actual Chromium L-prism 12→20 triangles, 12→0 boundary edges, exact colors,
  topology/intersection checks clear, separate copy and undo/redo. Nonplanar,
  protected attributes and arbitrary intersection cleanup remain open.
- Actual calibrated rectified stereo worker: synthetic two-depth fixture
  recovered depth 1 and 2 exactly, 80.1758% matched pixels, 4925 vertices,
  9387 triangles; Chromium real mesh insertion, undo/redo and GLB export
  312,956 bytes. No arbitrary-camera/depth fusion claim.
- Actual multi-photo orthographic UV projection: visible-depth/facing weighted
  blends, overlap rejection, hidden texels preserve originals, 11,781 projected,
  11,679 retained, 1,126 gutter. Chromium native application and standalone
  PBR saving. Perspective/de-lighting and learned textures remain open.
- Authoring now honors native editable joint limits before committing actual
  animation keys (not just clamped display). Investigator shoulder limited
  to 20°, elbow locked 0°, reference BVH matched 17 bones/517 keys; reports
  explicitly label pre-limit foot contact metrics.
- New reviewed MCP actual component selection and native modeling plan/apply;
  13 original model operations, mobile face selection and refinement, stale
  rejection and grouped undo/redo. Full editor coverage remains partial.
- Learned provider boundary is fail-closed by default with Linux namespace
  sandbox, bounded mounts/resources, process timeout and cancellation. This
  environment cannot launch bubblewrap namespaces; no positive isolation or
  real inference claim.
- Winding correction on copied inverted cube: 3→0 inconsistent edges, triangle
  and vertex counts unchanged, exact color, native undo/redo. Guide-aware
  retopo remains bounded and is not arbitrary anatomy.
- Added actual post-limit sampled contact audit and optional strict drift/
  floor-clearance bounds. Forced hip/knee lock increases planted drift from
  .011882 to .650065 scene units and floor proxy violation .001998 to .115040;
  rejection occurs before mutation. In-place motion reports separate sliding
  and floor estimates; obstacle/self/cloth collision cannot be inferred.
- Native sculpt-layer MCP operations include explicit query, stale digest,
  reviewed actual operations (13), undo/redo and read-only rejection in
  Chromium.
- Calibrated pinhole photo projection now uses explicit camera extrinsics,
  intrinsics, BVH ray-triangle occlusion and smooth observed-only seam
  equalization. Actual perspective Chromium fixture applies projected PBR
  and keeps 11,679 hidden texels unchanged. Arbitrary camera/lens
  estimation and learned material decomposition remain open.
- Guide-aware native quad pairing retains user-specified real source
  edges; invalid guides or constraints that prevent complete pairing
  are rejected. Actual native editable quad browser test and 49/49
  geometry/retopo regression.
- Sandbox also verifies namespace inode separation and lack of route;
  512MiB private temporary filesystem and bounded file/job limits.
  Local CPU providers remain available while learned providers explicitly
  fail closed. Positive GPU containment is still unavailable on this host.
- Three rectified camera fusion and sparse vertical alignment: recovered shifted
  pair by exactly 3px from 149 features with 100% consensus, 72% shared support,
  0% conflicting depths. Canonical reference rays prevent duplicate surfaces;
  4,938 vertices/9,418 triangles, GLB 313,944 B, actual Chromium undo/redo.
  Same-intrinsics calibrated cameras only; no general SfM.
- Optional sampled skeletal collisions against explicit static box body/collider
  transforms, world-space parent pose included. Actual shoulder obstacle
  fixture 242 hits/121 samples; rejection preserved prior keys, removing check
  allowed 17-bone/517-key reference retarget. AABB expansion conservative for
  rotated boxes; not continuous, cloth, self or dynamic collision.
- Two calibrated stereo groups / four camera images with right-handed
  rigid extrinsics, confidence-weighted voxel weld and duplicate removal:
  synthetic translated plane 10,320→5,520 vertices and 20,060→10,738
  triangles, 4,800 vertices welded and 9,322 duplicate faces removed;
  exact reconstructed Z=2. Actual typed MCP submission, worker and live
  editor insertion/export verified. Overlap of different tessellations
  and arbitrary SfM remain open.
- Multi-material standalone PBR reapplication in actual Chromium:
  exact 324,555-byte portable package roundtrip, edit one slot, protected
  transparent other slot and geometry unchanged, undo restores array.
  Native ETC1 RGB mip sidecar optional, six original PNGs retained;
  synthetic compressed bytes 43,704 vs raw base 262,144. Desktop fallback
  tested; physical Android encoder/GPU cache unverified.
- Explicit static obstacle proxy cleanup can relocate a whole root path
  within an approved world-space bound, retests sampled segments and
  rejects impossible correction. Investigator 242→0 sampled hits,
  actual authored pelvis shift .25 within 1-unit bound, other joint
  tracks preserved. No time-local path planning, continuous/self/cloth
  collision claim.
- Native reviewed asset favorite/pin/rollback, immutable new revision
  and exact expected head, permission callback checked within IndexedDB
  transaction; revocation rolls back. Native single-slot PBR material
  edits with stale guard and undo/redo, actual Chromium.
- Calibrated two-camera texture blend in actual editor: distinct red/blue
  views yielded [44,20,38,255], 23,460 projected texels, 361 smooth seam
  texels and 252 observed corresponding seam pairs; mean seam delta
  .318783→.041005 (87.1% reduced), all-UV RGB seam report
  24.1836→.1968. Revert automatically if measured seam worsens.
  G14.11 supported calibrated projection/seam correction verified;
  arbitrary camera estimation and learned de-lighting remain separate.
- Supported G14.26 bounded static collision cleanup verified combined with
  actual travelling BVH: initial 6→0 sampled intersections, .25 world-unit
  horizontal root relocation; final planted drift .01188182 and clearance
  .00199843 unchanged within 1e-7, explicit .02/.01 bounds preserved.
  General continuous mesh/self/cloth/dynamic collision and time-local
  path planning are not claimed.
- Independent Blender 4.3.2 imported the calibrated blended material GLB
  as one mesh with four 256² images (base sRGB, three Non-Color) and linked
  Base Color/Metallic/Roughness/Normal inputs. G14.22 remains open for
  physical compression and GPU sidecar rendering.
- Detached rig-aware LOD *audit* (not live insertion): remaps exact retained
  skin/morph attributes, detached cloned bone transforms, validates current
  live pose and samples ±30°; actual one-bone fixture 288→144 triangles,
  169→97 vertices, three sampled silhouettes all 1.0, retained posed error
  0, original rotation .2/288 faces unchanged. No editable rig/animation
  copy or arbitrary topology guarantee.
- Added native object animation keyframe plan/apply/delete, real exact mobile
  seek, permission decline, stale token and native undo/redo. 13 reviewed
  MCP tools added across the component/layer/asset/material/timeline work.
- Additional benchmark artifact hashes: [third-swarm manifest](gap14-additional-benchmarks.json).
- Native geometry and motion workflows verified only on the recorded bounded
  fixtures; no generalized production parity or physical device claim.
- Fresh MCP catalogue: 187 exact schemas, 77 read-only and 110 reviewed,
  59 individually evidence-tagged; 1,649 mounted controls, 75 mapped.
  Dynamic UI and exhaustive native operations remain explicitly partial.
- Final geometry audit: 64/64 focused regressions; five real screenshots
  nonblank/decode valid and fresh rig LOD audit again exact pose/IoU.
- Conservative same-sheet suppression: half-pixel-offset planar fixture
  retained exact depth 2, removed 9,263 overlapping triangles (20,060→10,797),
  5,639 vertices. Opposite-facing/separated sheets retained; centroid test
  can leave margins/gaps, not watertight. Latest calibrated pair/group actual
  Chromium passed again.
- Third-swarm frozen targeted regression: 144/144 passed 0 skipped; native
  JUnit on unchanged Android platform code 25/25. QA94 direct SDK build
  641 exact assets, signature/zipalign/CRC/launcher verified, new isolated
  QA2 package (dev.sculta.mobile.gap14qa2) uses a new signer rather than
  attempting to overwrite QA93. SHA-256
  `554c9c17e7b5ed2e5d60e635d45db006aea886b4d8396ebfffb5a8df93b405ac`.
- Current supported scope: **26/42** software-verified, 16 open. Newly
  verified phases: calibrated texture blending/seams (11) and actual
  retargeting/contact/static collision cleanup (26). No model downloads.

### Third-swarm independent audits (waves 6–7)
- Exact 829f8f0 geometry/retopo audit 64/64; reconstruction Python 14/14,
  JS 12/12 and actual multi-camera/fusion rechecks passed.
- Worker/sandbox/TLS/stereo/job security audit 41/41. Learned providers remain
  unavailable with explicit fail-closed status; no credentials/weights committed.
- Exact motion/creature/Gap6 continuity audit 58/58; static obstacle scope
  excludes animated parent transforms, now explicitly rejected.
- Native MCP audit 50/50, five real mobile Chromium rechecks including
  asset transactions, object keyframe, components, sculpt-layer and material
  edits. Runtime/relay/inventory exact 187 schemas, broad 33/34 partial.
- Independent PBR/legacy texture audit reproduced uncapped indexed vertex
  allocation; bounded count/chart dimensions/finite extent validated and
  regression added (44/44).
- Exact preceding 964d494 immutable full regression re-run: 3018 passed of
  3038; zero failures, 20 environment-tool skips. Final third-swarm full
  suite started separately from frozen source to avoid concurrent descriptor
  edits.
- Final audit guard patches: hole/winding copy revalidates exact current
  supported position/UV/color/normal presence, lengths and data, plus
  protected material state after grant; stale edits refused (28/28
  geometry/recon). Static collision audit refuses authored/imported animated
  root ancestors instead of using an invalid single transform snapshot
  (20/20 targeted). Projection input now bounds indexed vertex arrays and
  finite geometry extent (19/19, actual calibrated two-view rerun unchanged).
- All seven additional waves finished. Final guard-patched focused suite:
  147/147, zero failures, zero skipped; 50 Python tests plus actual HTTP
  integration 1/1 from unchanged worker; 25/25 Android JVM tests.
  Final source tests include exact relay parity. Previous exact full baseline
  succeeded; full third-swarm implementation suite running in immutable
  snapshot. No unsupported full completion claim.
- Remaining 16 phases are tracked in [acceptance matrix](gap14-acceptance.json).
  Learned inference remains dependent on a reconnected Colab/suitable GPU
  and approved weights; positive sandbox deployment, physical Android,
  actual Roblox Studio and generalized algorithms remain outstanding.
- Final isolated QA95 SDK package supersedes QA94 (same QA2 signer and package);
  641 exact assets, signature/zipalign/CRC/launcher verified. SHA-256
  `46f5daa25e380228a9d14da55146cdd00c9c46b77c885f6f5249b4526ab79a2d`.

## Fourth swarm (seven waves): checkpoint after de2544f

**27/42 software-verified.** G14.22 closes for the supported material-editor,
baking, asset-library and ETC preview integration. Physical ETC encoder/GPU
performance and unsupported complex materials remain documented limitations.
The broader phases remain open; no owner or production acceptance inferred.
Six contributors worked independently, then reviewed resource caps, stale
inputs and actual browser behavior before integration.

- G14.09/10: calibrated metric landmark pose registration handles outliers;
  observed bounded TSDF fusion with explicit world bounds, two-depth fixture
  and live editor form; no arbitrary photo SfM or hidden/watertight claims.
- G14.16/18: native mixed-weight registered rig LOD copy, 288→144 triangles,
  exact retained weights and editable animation; actual project reopen,
  native undo/redo and independent Blender two-armature/two-action import.
  Nonmanifold repairs and oversized/malformed inputs refuse. Complex rigs open.
- G14.22: selected PBR material bake, asset reuse, GLB and Blender; actual
  nonuniform ETC readback 16,384 pixels with zero error, invalid/stale refusal.
- G14.24: sampled neighboring pose safeguards, actual native corrective
  reduced compressed faces 16→15, no other strain metric worse; project and
  Blender shape key preserved. Invalid input cannot delete a prior corrective.
- G14.33/34: nine additional typed MCP tools (196 total), 71 individually
  evidenced. Native reviewed strokes, pose, keyframes, paused bounded rigid
  simulation steps and rig copy. Exact relay parity and 390x844 browser tests.
- G14.39/41: offline artifact auditor rejects external references, malformed
  GLB/accessors including sparse morph indices, truncated/oversize PNGs;
  actual generation, character, corrective, LOD, material and stereo files
  validated. Shap-E linked model paths rejected; provider audit added.
- Authorized Colab Tesla T4 produced a real CUDA tensor result, 15,360 MiB.
  Host denies required namespace isolation; pinned dependency environment not
  installed. No model downloads or real learned inference. Test runtime
  released. Never bypass fail-closed worker isolation.

Verification on the fourth swarm:
- Frozen exact app source `npm run check`: **3,064 passed / 3,084 total,
  zero failures, 20 environment skips** (existing Xvfb, codec and Luau gates;
  not claimed executed in this run). Base de2544f: 3,048/3,068 zero failures.
- `npm run gap14:check`: **134/134**; 13 Python modules **71 tests** after
  sparse-accessor audit test; direct JUnit **25/25**.
- Actual Chromium final stroke/rig/rig-LOD/physics/stereo workflows passed.
  Four procedural assets generated, exported and reopened; four rigged
  assets generated and independently imported in Blender 4.3.2.
- SDK35 isolated debug QA96, package `dev.sculta.mobile.gap14qa3`:
  643 packaged asset files byte-identical, v2/v3 signature, zipalign,
  manifest and CRC checks passed. SHA-256
  `129043b03f8550e78cde345dfd5c07c438e86410ffec60fbc45362d26e8fe53c`.
  This new QA track cannot upgrade QA2. No physical phone or official
  Gradle release asserted. Pinned engine recovered from QA95; Rust
  sources unchanged and not rebuilt in this swarm.

Read linked [reconstruction](gap14-reconstruction.md), [materials](gap14-materials.md),
[characters](gap14-characters.md), [MCP inventory](gap14-mcp-coverage.md) and
[generation](gap14-generation.md) for exact supported scopes and commands.
Remaining 15 phases in the acceptance matrix: 05, 09, 10, 16–19, 24, 25,
33, 34, 39–42. Next: improve arbitrary topology/registration and broader
editor MCP, then learned model and production validation with a compatible
isolated runtime, physical Android and Studio.

## Fifth swarm (seven waves): checkpoint after 386386a

**29/42 software-verified.** G14.16 and G14.24 now meet the core documented
software functionality for supported inputs; specific unsupported cases
remain recorded in linked evidence. No general production or parity claim.
Six agents implemented, tested, and cross-reviewed; exact final app source
was frozen before the full regression.

- G14.09/10: calibrated pixel-to-world PnP and reciprocal local patch
  matching with measured metric reference anchors. Actual editor 16/16
  matches, RMS 0.00000px, observed TSDF boundaries preserved. No arbitrary
  camera calibration or hidden geometry.
- G14.16: native ordinary cleanup, mildly warped hole caps and explicit
  removal of unwanted intersecting closed shell; actual 3→0 intersections,
  source intact, native undo/redo. Arbitrary connected/rigged/textured
  repair unsupported. G14.17 auto aligned limb flow 32 editable quads,
  72 existing edges protected; arbitrary anatomy remains.
- G14.19: curved surface-space UV/reference PBR, gutter and seam correction;
  actual 1,585 corrected seam pixels, project reopen, 5 texture maps.
  No neural inference.
- G14.24: actual manual quadruped and spider weight touches, exact undo/redo,
  normalized weights, 120→35° clamp, keyed deformations and project reopen.
  Automatic isolated bind refinement reduces spider stretch 56→45 and
  compressed faces 14→9 at extreme sampled angle, remaining two collapsed
  faces not hidden. Quadruped no safe improvement, source unchanged.
- G14.33/34: 208 native typed MCP operations, 85 individually evidenced.
  Reviewed VFX emitter and animation keys, skin weight brush, UV atlas,
  and existing SFX metadata; no generated/played audio in QA.
- G14.39: four actual generated binary FBX assets independently imported in
  Blender 4.3.2. Investigator, nurse, hound and spider respectively 18,18,22,31
  bones; selected clips 1.066667,2,1.2,.433333 s with correct duration,
  max normalized weight error 4.52e-8, no nonfinite deformed vertices in
  three sampled frames; actions and movement present. Live Studio remains
  unverified. Reproduce with
  `CHROMIUM=/tmp/chromium GAP14_QA_DIR=/tmp/g14/character-qa node tests/gap14-character-assets-browser.mjs`
  then `GAP14_QA_DIR=/tmp/g14/character-qa blender -b --factory-startup -P tests/gap14-character-fbx-blender.py`.
  The offline artifact auditor checks FBX signature/version/size/hash,
  not structural validity; Blender provides independent structure evidence.
- G14.41: private worker data cannot overlap mounted runtime/worker paths;
  namespace probe requires loopback-only network and all four changed
  namespace inodes. Content-addressed inputs rehashed on submit, resume,
  and execution; actual corrupt-file regression passes. Provider readiness
  reports explicit blockers without credentials. Positive isolation,
  learned inference, production hosting and hardware checks still open.

Verification:
- Frozen app source `FFMPEG=/usr/bin/ffmpeg LUAU=/path/to/luau npm run check`:
  **3,081 passed / 3,099 total, zero failures, 18 Xvfb/driver skips**.
  Actual Chromium SwiftShader independent GPU parity test passed all 17
  simulation cases, preview/context-loss/fallback, no page or GL errors.
  FFmpeg codec 6/6 and standalone Luau 4/4. Not physical hardware evidence.
- `npm run gap14:check`: **149/149**. 14 Python modules **80/80**.
  Direct Android JUnit **25/25**. Actual final browser geometry, creature,
  stereo, surface material and four MCP workflows passed.
- APK QA97 direct SDK35 isolated debug, package `dev.sculta.mobile.gap14qa4`;
  **645 packaged assets byte-identical**, ZIP CRC/alignment, v2/v3 signature
  and manifest verified. SHA256
  `406cfc5c6eebcacf587df8957dd9af6fb527830cc4c76567b1f3ea401af0e8b1`.
  New isolated QA track (cannot upgrade QA3 with a different signer). No
  official Gradle release, physical phone or Roblox Studio verified. Rust
  source unchanged, engine recovered from QA96, no fresh Rust rebuild.

Remaining 13 phases: 05, 09, 10, 17–19, 25, 33, 34, 39–42.
Actual neural inference still requires an approved compatible isolated worker;
Colab T4 reservation was released in previous swarm. No new paid compute or
weight downloads. See acceptance matrix and per-domain documented caveats.

## Sixth swarm (seven waves): checkpoint after a4fc202

**32/42 software-verified.** G14.09, G14.17 and G14.18 meet supported
software scope with actual native editor and independent evidence. General
unanchored photos, complex character retopology, morph/follower rigs and
production-scale full animation review remain limitations, not claimed.
Six independent contributors implemented, reviewed and froze runtime
changes before full regression.

- G14.09: measured noncoplanar calibration target recovers unknown focal/
  principal point and proper pose. Actual mobile form 19/20 inliers and
  reported zero reprojection RMS; known anchors and local automatic
  matching completed. G14.10 observed TSDF and separate closed-edge
  visual hull still do not prove general dense watertight reconstruction.
- G14.17: native surface-fit closed static quad remesh, actual sphere
  1,214 quads, torus 380 editable quads, min silhouette IoU .9449 and
  zero detected intersections on torus. Existing aligned/guide edges
  and original source preserved; arbitrary anatomy still unsupported.
- G14.18: native mixed-weight registered LOD 288→144 triangles, 13
  sampled poses incl both authored clips, IoU 1 and zero retained
  position error. Undo/reopen, Blender imports separate rigs and six
  animation actions; complex morph/follower cases rejected.
- G14.19: actual geometry-aware and calibrated photo regional texture
  updates, zero unmasked changes, noncolor PBR untouched, seam error
  unchanged. No neural inference.
- G14.25: neutral proper rotation-matrix reference conversion to editable
  keyframes, root translation, quaternion continuity, strict JSON and
  cancellation; actual retarget, project, GLB/FBX Blender import. Kimodo
  candidate research only, no learned runtime/weights.
- G14.33/34: 218 exact typed tools, 95 individually evidenced; native
  queue/compositor/procedural edits, portable asset history import/export
  and native voxel quad output. Comprehensive dynamic tools remain open.
- G14.39: four procedural editable project roundtrips + four character
  GLB and FBX exports independently reimported in Blender; all selected
  action durations match and sampled geometry finite. Live Studio
  connector still reports payment required; no live Studio session tested.
- G14.41: corrupt durable record isolation, server-side published output
  hash recheck, source/license manifest checks, ephemeral authenticated
  loopback deployment smoke. Namespace unavailable; learned fail-closed
  verified only, actual inference and production deployment open.

Final verification:
- Frozen exact runtime/test source `FFMPEG=/usr/bin/ffmpeg LUAU=/path/to/luau npm run check`:
  **3,093 passed / 3,111 total; zero failures, 18 Xvfb/driver skips**.
  SwiftShader actual Chromium GPU parity separately passed 17 cases,
  render/context loss and fallback, no GL/page errors. No physical GPU claim.
- `npm run gap14:check`: **161/161**. 17 Python modules **93/93**,
  actual worker client integration **1/1**, direct JUnit **25/25**.
- Final live Chromium geometry, multiview intrinsic form, masked PBR,
  queue/compositor, asset package, procedural edit passed. Independent
  artifact audit verified local mesh/image/project hashes/FBX signatures.
- Attempted official Gradle 8.9 JVM/debug/release on base; failed resolving
  Android Gradle Plugin 8.7.3 in configured Google/Maven repositories (no
  successful Gradle release). SDK35 QA98 isolated debug
  `dev.sculta.mobile.gap14qa5`: 645 byte-identical assets, v2/v3 signature,
  zip alignment, manifest and ZIP CRC verified. SHA256
  `6731c3272560b9492e3f57d5e0038b53fb94e780c7f80af3c45d80fe9c2f03a5`.
  New signer QA track cannot upgrade earlier QA4. Physical Android,
  official release and Studio not verified. Rust source unchanged, pinned
  engine reused from QA97, no fresh Rust rebuild.

Remaining ten phases: 05, 10, 19, 25, 33, 34, 39–42. No new paid resources
or model downloads; positive isolated licensed model worker is still a
prerequisite for real learned model acceptance. Existing documented
unsupported cases remain.

## Seventh swarm (seven waves): checkpoint after 096d594

**35/42 software-verified.** G14.10, G14.33, G14.34 complete within the
supported core documented scope; no hidden-surface, all-controls, learned
or production parity claim. Six agents implemented and reviewed concrete
requirements. Seven remaining gates are listed below.

- G14.10: measured-depth fusion from eight calibrated 16-bit metric
  depth images, true closed observed sphere 8,018 vertices / 16,032
  triangles, zero edge/winding defects, median radial error .001068;
  actual worker job and native editable mesh insertion. Sparse ordinary
  RGB/unknown-depth surfaces remain open and are not fabricated.
- G14.19: artistic reference relief + premultiplied alpha fix, bounded
  gradients and native PBR project/export. No learned model.
- G14.25: strict offline numeric external NPZ converter (no pickle),
  source proof and editable 17-track stationary action sequence,
  actual GLB/FBX Blender import. No learned-generated motion.
- G14.33/34: 227 exact tools, 104 individually evidenced; native face
  edits, static modifiers, IK, export preflight, actual rigid-body solver
  collision edits add nine. All named core domains have verified supported
  typed workflows; 1,591 initial controls still unmapped/unsupported
  including forms/navigation. Arbitrary dynamic operations not certified.
- G14.39: integrated native project/rig LOD/animation export benchmark,
  selected-clip Roblox preflight zero blocking cases, warns about root
  influence/no UV/frozen transforms. Actual Blender reimports 288/144
  triangles with 2 independent rigs, max normalized-weight error 2.98e-8,
  correct one-second selected action. Sampled world mean GLB/FBX delta
  error 6.85e-9 m, max vertex deviation 5.28e-8 m. Preflight now checks
  declared 2,048-stud dimensions and 2,048px texture sizes, normalized
  packed weights. See [actual evidence](gap14-integrated-export-evidence.json).
  Real Studio import and learned benchmark remain unverified.
- G14.41: private owner-only worker root/files/jobs, loopback-only plain
  worker listener behind authorized TLS proxy, complete learned registry
  required for fail-closed smoke audit. No positive OS isolation or
  actual production learned deployment.

Verification:
- Frozen runtime source `FFMPEG=/usr/bin/ffmpeg LUAU=/path/to/luau npm run check`:
  **3,105 passed / 3,123 total, zero failures, 18 Xvfb/driver skips**.
  Actual independent Chromium SwiftShader parity passed the legacy GPU
  scenarios/preview/context loss/fallback without GL errors.
- `npm run gap14:check`: **171/171**. 18 Python modules **102/102**,
  actual worker client **1/1**, direct Android JUnit **25/25**.
- Five final mobile MCP workflows + reference relief passed. Four actual
  procedural project exports reopened independently in Blender.
- Integrated export reproduction:
  `GAP14_QA_DIR=/tmp/g14/r7-geometry CHROMIUM=/tmp/chromium node tests/gap14-integrated-export-browser.mjs`
  then `blender --background --factory-startup --python-exit-code 1 -P tests/gap14-integrated-export-blender.py -- /tmp/g14/r7-geometry`.
- Independent SDK35 QA99 debug package `dev.sculta.mobile.gap14qa6`,
  645 byte-identical assets, CRC, v2/v3 signatures, zip alignment and manifest
  verified. SHA256 `49aa26414d149ab4dd0ff959ce785acc1f996d284e3b4d46ce679b1141bbf353`.
  Isolated new QA track cannot upgrade QA5. No physical Android or official
  Gradle release claimed; prior AGP8.7.3 resolution still blocked. Rust
  sources unchanged, pinned engine reused from QA98.

Remaining seven phases: 05, 19, 25 (actual learned models), 39
(Studio/full learned benchmark), 40 (physical/release), 41 (positive
isolation, model license and production deployment), 42 (final acceptance).
No new paid compute or model snapshot download. No bypass of sandbox.

Final measured-depth browser regression additionally corrected a test-only
race: existing TSDF objects receive unique names, so exact name matching
could select the preceding 3,969-vertex mesh. The final test uses non-force
enabled controls, new object UUID, expected vertex count and exact measured
depth provider provenance. Rerun passed 8,018/16,032 and zero edge defects.
No production changes following the frozen full suite.

## Eighth swarm (seven waves): checkpoint after 9b200a3

**35/42 software-verified; seven remaining gates are unchanged.** Six
agents focused on concrete external/learned/release blockers rather than
relabeling procedural functionality as neural. No new model weights,
credentials or GPU charges. The current cloud host lacks CUDA/dependencies
and required positive namespace isolation; prior Colab T4 was released.
No compatible free isolated learned runtime or connected physical device
was found. Roblox connector again returned HTTP 402; no purchase,
publishing or live Studio verification attempted.

- G14.05/41: restart recovery now checks successful saved result manifest
  against original provider/seed/prompt and bounded exact artifact hashes,
  shape and file constraints. Root-cause altered provenance regression
  fixed: result becomes interrupted and manifest cleared, original request
  can resume. Offline Shap-E evidence checker compares distinct same-seed
  and alternate-seed artifacts (pinned revision, seed, settings, mesh
  indices/finite geometry/hash). It explicitly emits inferenceVerified
  false, since supplied files cannot establish actual model execution.
  See ai-worker README for operator procedure and tests.
- G14.19: pinned SDXL artifact validates job/prompt/provider/revision/seed,
  manifest byte length, SHA256, exact 512² noninterlaced RGB/RGBA8 PNG,
  bounded chunks, no duplicate IHDR/APNG/trailing bytes; opacity, color
  variation and edge quality requirements. Actual browser synthetic
  provider fixture only: geometry-aware local PBR UV triplanar bake
  93,840 covered, 3,167 seam corrected, mean seam RGB .005723/max .026873,
  six maps; scene geometry not uploaded. Source/stale guards. Neither
  provenance nor fixture proves learned inference.
- G14.25: strict operator review for external Kimodo numeric data pins
  candidate HF revision e9312641d25d2458a0441475b10adb09eb8b32d1,
  listed model.safetensors digest
  fdcef624140a12c0a4840192ce0b75cafb4e73228a893da3864b4a990d3e919e
  (public metadata only, no bytes downloaded); explicit owner rights,
  runtime/source/artifact/skeleton digest claims and 77-joint 30fps bounded
  data. Permanently records external-claim-not-inference-verified and
  learnedInferenceVerified false. Synthetic 77-joint data (not real SOMA
  anatomy) converted to native editable motion (14/17 semantic roles,
  47 keys) and actual GLB/FBX independently imported in Blender 4.3.2:
  18 bones, Timeline/walk 170 curves each. No Kimodo model run.
- G14.39: 13 deterministic reconstruction cases with timed/hashes and
  quantitative metrics. Single→multi occupancy IoU sphere .4405→.9056,
  arch .375→1, stepped .4516→1, vase .3837→.8884. Stereo depth error 0
  synthetic; automatic 3px registration, unknown intrinsic error
  2.27e-13px (24/26 inliers). Closed measured sphere radial median
  .00106798/p95 .00652968/max .0129364, partial view stays open.
  Local provider 1.159s total, process peak RSS 70,048KiB (not phone).
  Actual 8,018-vertex native project save/reopen preserved exact
  positions, indices, colors and provenance with re-export; independent
  Blender 8,018/16,032/24,048 vertices/triangles/edges, zero boundary or
  nonmanifold edges. Project1,824,809B, re-export GLB1,366,616B.
- Four supported generated static assets packaged into 41 Roblox mesh
  parts ≤500 triangles each, 18,056 total exact; independent Blender
  bounds error zero studs and exact per-part geometry. Deterministic
  packages, explicit no asset IDs and no blocking native preflight;
  house nonmanifold seam warning remains. Found actual vase/lantern
  orphan vertices causing zero normals; compact generated mesh indices
  preserving UV/color/material correspondence, vase3528→3526,
  lantern756→748 vertices, exact triangles and corrected warning.
  Actual browser generation/preview/insertion/undo and Blender package
  reopen passed. Live Studio remains unverified.
- G14.40: actual Gradle 8.9 with JDK17, Java trusted HTTPS GET/HEAD 200
  on Google Maven and Maven Central; plugin marker and direct official
  module AGP8.7.3 still unresolved by Gradle after three attempts
  (temporary trusted store, no verification bypass, direct module mapping
  in disposable copy only). No Gradle debug/release/lint claim. Added
  [Android acceptance](gap14-android-acceptance.md) and opt-in device smoke
  harness; explicit authorized serial and allow-install isolated QA
  package, no uninstall or clear-data. No connected hardware or usable
  emulator. Host safeguard tests pass, not phone checks.

Reproduce offline:
```sh
python tests/gap14-learned-evidence.py
python tests/gap14-kimodo-proof.py
python scripts/gap14-review-kimodo-motion.py --candidate
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-neural-artifact-touch.py
python tests/gap14-reconstruction-benchmark.py /tmp/g14/reconstruction-benchmark
CHROMIUM=/tmp/chromium node tests/gap14-stereo-browser.mjs
node tests/gap14-roblox-package-export.mjs /tmp/g14/roblox-packages
blender -b --python-exit-code 1 -P tests/gap14-roblox-package-blender.py -- /tmp/g14/roblox-packages
python tests/gap14-device-smoke-tool.test.py
```

The last seven acceptance phases are 05, 19, 25, 39, 40, 41, 42. Actual
learned inference requires an operator-controlled isolated host with
approved model snapshots/dependency licenses; physical phone and live
Roblox Studio plus production deployment remain external verification.

Final verification:
- Frozen runtime source `FFMPEG=/usr/bin/ffmpeg LUAU=/path/to/luau npm run check`:
  **3,108 passed / 3,126 total, zero failures, 18 Xvfb/driver skips**.
  Actual Chromium SwiftShader GPU parity independently passed 17 cases,
  preview/context loss and fallback, zero GL/page errors.
- `npm run gap14:check`: **174/174**; 21 Python modules **109/109**;
  actual worker client integration **1/1**; direct Android JUnit **25/25**.
  Final synthetic-provider browser, all four compact static generation/
  project roundtrip/Blender imports, measured sphere roundtrip and
  independent Blender verifier passed. Frozen source identical; only
  independent Blender verification script added after full run (run
  directly and passed). Machine-readable
  [reconstruction and offline Roblox evidence](gap14-external-verification-evidence.json).
- SDK35 QA100 isolated debug, `dev.sculta.mobile.gap14qa7`:
  **646** byte-identical assets, CRC, v2/v3 signature and zip alignment,
  manifest verified. SHA256
  `938639d652845a78377e686d6933f60f49fc6dc85c4ea0cd504c5cea383afff6`.
  Different QA signer/track cannot upgrade QA6. No official Gradle
  release or physical hardware claimed. Rust source unchanged, pinned
  engine reused from QA99, no fresh Rust rebuild.

## Ninth swarm — focused G14.05, G14.19, G14.25 (five waves, six agents)

Still **35/42 independently software-verified**. Starting remote commit
`e4e8d087d9f1abb2710b874c694cfa86dcb1c872`. This batch fixes concrete learned-path
bugs and verifies the editor's handling of model-shaped artifacts; no
neural-model inference was available. No model weights installed, no paid calls,
and no weakening of the learned provider isolation policy.

- 05: Shap-E preserves the renderer's already-linear RGB, compacts referenced
  geometry and color alignment before exact dimension fitting; rejects invalid
  surfaces, overlong effective tokenizer inputs and malformed evidence. Setup
  materializes eleven pinned files rather than using linked cache snapshots.
  Preview/direct apply bind job, provider, model, seed, request/settings and
  immutable digest; actual HTTP + mobile Chromium synthetic six-vertex/eight-face
  octahedron tested wrong-seed rejection before transfer, one insert and exact
  saved/reopened positions, indices, colors and provenance (33,163 bytes).
- 19: SDXL verifies exact component files, rejects hardlinks and checks both
  tokenizers' positive and negative budgets. The PNG boundary checks digest,
  CRC, critical chunk types, consecutive IDAT, exact prompt/settings/license;
  separate PBR family permits novel prompts without altering sent text. Job
  cancellation after a delayed submit now cancels the accepted ID. Actual mobile
  Chromium synthetic response produced six maps, five applied 512-square maps;
  calibrated surface bake covered 93,840 pixels with 3,167 seam corrections;
  mean/max seam delta .0057227/.0268734. No geometry uploaded. Non-color
  maps remain estimates, not learned PBR.
- 25: strict worker reference JSON, immutable byte binding, stale project/rig
  guards, and native retarget/Undo. Added a separately selected external
  SprongMotion BVH importer with 22 source joints and centimetre conversion;
  synthetic 10-frame native editor fixture (20 fps nominal) applied 17 tracks,
  34 keys, .45 s; Undo restored zero and Redo 17. No learned output claimed.
  [SprongMotion candidate](gap14-sprongmotion-candidate.md) has 33,337,824-byte
  pinned GGUF metadata, declared Apache-2.0, and a statically inspected published
  runtime archive. Both official WASM binaries matched published archive/actual
  file hashes but declare 2 GiB max memory; the structural 256 MiB preflight
  rejects them and **never authorizes execution**. No model load or WASM
  instantiation. Secure native worker still requires positive isolation, and
  any separate future WASM worker requires independently reviewed, bounded build.
- Shared transport: status/cancel/resume validate returned job IDs, precise
  expected asset metadata rejects swapped manifest before allocation, and learned
  mesh, motion and texture independently verify downloaded bytes. Provider audit
  reports unexpected component files instead of a misleading all-pins-good report.

Actual commands: `npm run check`, `node --test tests/gap14-generation.test.mjs
 tests/gap14-materials.test.mjs tests/gap14-motion-artifact.test.mjs
 tests/gap14-neural-artifact.test.mjs tests/gap14-sprong-motion.test.mjs
 tests/gap14-sprong-wasm-preflight.test.mjs tests/ai-jobs.test.mjs`, and 19
`tests/gap14-*.py` unittest modules (101/101). Actual browser: run
`CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python` with each of
`tests/gap14-shap-e-artifact-browser.py`, `tests/gap14-neural-family-touch.py`,
`tests/gap14-neural-artifact-touch.py`, `tests/gap14-sprong-touch.py` (four passed).
JVM: 25/25 host tests. SDK35 direct signed QA101 isolated track
`dev.sculta.mobile.gap14qa8`, 13,377,379 bytes, 647 packaged assets exactly
matched, SHA-256 `8dbe7df160496fe512e7e5e5a0f27dbe96635b69d0b6e2b290ca89072d3cfa5d`.
New QA signing track is a separate installation, not an upgrade to QA100.
Official Gradle and physical Android unchanged (not verified).

Remaining: Colab connector requires reauthentication; previous Colab NVIDIA
runtime also failed positive namespace test. Current host fails bubblewrap
namespace probe, no GPU/model deps/snapshots, SDXL license opt-in absent.
Actual learned seed-repeat/alternate generation, visual quality and real device
performance are not established. Do not cross out these three phases yet.

Final combined JavaScript full check: 3,147 tests, 3,129 pass, 0 failures,
18 driver-dependent skips. Separate actual Chromium SwiftShader GPU parity,
context-loss/fallback and rendering suite (`tests/gap8-gpu-browser.mjs`) passed,
with no GL or page errors. All four focused actual editor workflows passed on
this final source; no physical GPU benchmark inferred from SwiftShader.

## Owner acceptance, 2026-12-25

**42/42 administratively complete (owner-accepted); 36/42 independently software-verified.** The owner stopped further agent work and chose to do the remaining tests personally. G14.05, G14.19, G14.39, G14.40, G14.41 and G14.42 are marked by owner acceptance, not by a passed test.

G14.25 was verified in this round: a pinned Apache-2.0 text-to-motion model ran in the worker sandbox and its result became editable keyframes.

Merged-code check: `npm run check` 3,150 tests, 3,148 passed, 0 failed, 2 skipped. The Python worker, provider, sandbox and security suites passed. The Android build and emulator run were made on `claude/gap14-android`, not on the merged code.

### Owner test list
- [ ] Phone: run the "Scripted phone run" in [gap14-android-acceptance.md](gap14-android-acceptance.md), then check pinch, stylus, file picker, heat and smoothness by hand. Watch for "app isn't responding" while scrolling.
- [ ] Roblox Studio: follow "Studio steps" in [gap14-export-verification.md](gap14-export-verification.md).
- [ ] Text-to-3D: run one prompt twice with the same seed, then open the result in the editor.
- [ ] Texture: read the Open RAIL++-M terms, generate a texture and apply it to a model with UV seams.
- [ ] Worker: deploy as a non-root user and run `ai-worker/deployment_audit.py`.
