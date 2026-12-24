# Gap 14: AI-assisted modeling, reconstruction, quality control and MCP

Branch `gap14`, created from `integratedgaps` at a1d9ed8, the integrated branch used at Gap 14 creation. Prior gap acceptance does not imply every physical-device gate passed.
Baseline on that commit with the pinned engine built: 2,947 tests, 2,945 passed, 0 failed, 2 skipped.
Contracts: [gap14-contract.md](gap14-contract.md). Provider and license provenance: [gap14-provenance.json](gap14-provenance.json). MCP coverage: [gap14-mcp-coverage.md](gap14-mcp-coverage.md). A phase is crossed out only with evidence. An open phase says what is missing.

## Roadmap
Each phase requires real editor integration, tests, documentation and reproducible evidence.

#### Foundation and text-to-3D
- [x] ~~G14.01 Audit current AI/MCP coverage, baseline tests and hardware capabilities.~~
- [x] ~~G14.02 Define provider interfaces, asset contracts, job lifecycle and provenance.~~
- [x] ~~G14.03 Implement provider registry, capability detection and local/remote worker adapters.~~
- [x] ~~G14.04 Build mobile AI workspace with prompt, references, progress, preview and cancellation.~~
- [ ] G14.05 Integrate at least one licensed text-to-3D pipeline (direct or text-to-image-to-3D), with reproducible seeds.
- [ ] G14.06 Support prompt constraints, dimensions, styles, negative prompts where supported, and variant generation.
- [x] ~~G14.07 Convert generated results into editable meshes, materials and scene objects; distinguish mesh from splat-only output.~~

#### Image reconstruction
- [x] ~~G14.08 Single-image reconstruction with foreground masks and camera assumptions.~~
- [ ] G14.09 Multi-image ingestion, camera calibration, matching and registration.
- [ ] G14.10 Dense reconstruction, fusion, mesh extraction and scale calibration.
- [ ] G14.11 Texture projection, seam correction and visibility-aware blending.
- [x] ~~G14.12 Confidence maps, missing-view warnings and user-guided correction; never claim hidden geometry is recovered exactly.~~

#### Characters and topology
- [x] ~~G14.13 Parametric human and creature generation with editable proportions.~~
- [ ] G14.14 Face, eyes, mouth, hair and clothing integration with existing character tools.
- [x] ~~G14.15 Mesh diagnostics: degeneracy, non-manifold edges, intersections, normals and disconnected components.~~
- [ ] G14.16 Automated cleanup, hole repair and topology correction with before/after metrics.
- [ ] G14.17 Retopology with edge-flow constraints, silhouette preservation and editable output.
- [ ] G14.18 UV unwrapping, baking, LODs and deformation-ready topology validation.

#### Textures and PBR
- [ ] G14.19 Prompt/reference texture generation with UV-aware projection and seam handling.
- [x] ~~G14.20 Generate editable base color, roughness, metallic, normal and optional height/AO maps with correct color spaces.~~
- [ ] G14.21 Material consistency across views, tileable textures, masks and regional regeneration.
- [ ] G14.22 Integrate existing material editor, texture compression, baking and asset library.

#### Rigging and animation
- [x] ~~G14.23 Automatic skeleton proposal for humanoids and supported creature classes.~~
- [ ] G14.24 Skin weighting, joint constraints and deformation tests; manual override.
- [ ] G14.25 Text-to-motion and reference-motion adapters with editable keyframes.
- [ ] G14.26 Retargeting, root motion, foot locking and collision-aware cleanup.
- [ ] G14.27 Integrate existing animation graph, facial tools and timeline; validate exports.

#### Autonomous visual inspection
- [x] ~~G14.28 Render deterministic multi-view turntables, wireframes and material diagnostics.~~
- [x] ~~G14.29 Combine geometric metrics and optional vision-language critique against explicit user intent.~~
- [ ] G14.30 Implement bounded inspect–plan–edit–render loops with rollback and measurable improvement criteria.
- [x] ~~G14.31 Provide comparison views, user approval for destructive changes and stop conditions for stalled quality.~~

#### MCP and automation
- [ ] G14.32 Inventory every editor tool and publish a coverage matrix (implemented, tested, blocked, unsupported).
- [ ] G14.33 Expose typed MCP operations for scene, mesh, sculpt, materials, rigging and animation.
- [ ] G14.34 Extend MCP to physics, VFX/SFX, rendering, procedural nodes, assets, import/export and other integrated editor features.
- [x] ~~G14.35 Add scene queries, selection, screenshots, tool discovery, capability negotiation and structured errors.~~
- [x] ~~G14.36 Implement multi-object automation, atomic batches, undo/redo, dry runs and permission checks.~~
- [x] ~~G14.37 Add asynchronous job start/status/cancel/resume, durable checkpoints and idempotent retries.~~
- [x] ~~G14.38 Implement authenticated persistent endpoint configuration, reconnect, health checks and safe background behavior.~~

#### Integration and release
- [ ] G14.39 End-to-end benchmarks, cross-gap regression and Roblox-compatible mesh/rig/animation export.
- [ ] G14.40 Android APK, physical-device touch and memory/thermal tests, interruption and recovery tests.
- [ ] G14.41 Security, license, model provenance, malformed-input and endpoint isolation audit.
- [ ] G14.42 Final acceptance matrix, reproducible demo assets, documentation, build artifacts and verified commit.


## Swarm development evidence (waves 1–3)

Work continues from `70f5f22` with six disjoint contributors. Local engine artifact
reused from the prior QA87 build; SHA-256
`2b1749738a68ca5adbb2387d2f282001b04d333cb765005693d6cea9a22d4b58`.
Host: x86_64 Linux CPU, 9 logical CPUs; no Torch/Diffusers/CUDA available in this
environment. Colab connection requires reauthentication. No paid model calls or
weights downloaded. Tests distinguish actual geometry/worker execution,
Chromium touch, Blender imports, SDK APK packaging, and physical testing.

### Evidence and open requirements

18/42 phases software-verified within documented supported scope. Every broader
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
- 18/42 software-verified phases. 24 remain open, especially real learned
  inference, automatic camera/depth calibration, full topology/deformation
  and material pipelines, broad MCP coverage, physical/release acceptance.
