# Gap 14 materials and visual review

## Actual local implementation

- The six material families are bounded original semantic recipes, not a transformer or a learned generator. Supported adjectives alter weathering, tint, roughness, gloss and darkness. Unsupported prompts are rejected. Resolution 128, 256 or 512; two-dimensional periodic fields share a height source and unit tangent normals. Opposing boundary pixels are equal. Optional reference pixels are mirrored into a periodic tile; optional grayscale UV-region masks blend map channels and normalize blended normals.
- Five applied PBR textures are real authored Canvases: base color sRGB, roughness/metalness/normal/AO non-color data. Apply is an authorized single surface-swap editor history entry, with stale material/selection checks. The height image is a separately exportable optional estimate, not a displacement modifier. Existing UVs are retained: users unwrap first. Existing paint layers, transparent/displaced surfaces, locked objects and grouped/instanced targets are refused rather than silently overwritten. Wave 1 initially stored the complete textured scene as a material-kind asset; Wave 4 supersedes this with a standalone material package (see below). Authored texture storage is not proof of compressed-device runtime.
- Review uses real selected scene geometry, lighting and nine fixed-camera offscreen WebGL captures (front, rear, right, left, top, bottom, three-quarter, wireframe and normal). It does not permanently alter camera or renderer state. Wireframe/normal previews use temporary materials restored after rendering. Bounded cleanup computes detached geometry candidates, accepts only measurable improvements in degenerate/duplicate triangle, isolated vertex or invalid-normal counts without worsening checked topology/intersection counts; rejects stale targets, evaluates stop conditions and requires an explicit apply action. Before/after previews are offered, not an automatic aesthetic score.
- The numerical geometry diagnostics report index-space topology and therefore UV seams may appear as boundaries. Complex geometry and unsupported restoration are deliberately left to native tools.

## Model research and provenance

An optional worker adapter `ai-worker/providers/texture_sdxl.py` targets the published [SDXL 1.0 base model card](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0) at exact revision `462165984030d82259a11f4367a4eed129e94a7b`. The model's license is CreativeML Open RAIL++-M, with use restrictions and distinct from the Apache-2.0 [Diffusers source license](https://github.com/huggingface/diffusers/blob/main/LICENSE). No model weights, training dataset, or source code have been incorporated into Sculta. The consumer must review the separate model terms before enabling; provider refuses unless `SCULTA_SDXL_LICENSE_ACCEPTED=1` and exact local files are present. The adapter pins dependency versions, checks public Hugging Face LFS SHA-256 and file sizes on every weight file, uses explicit local pipeline/tokenizer classes and safetensors, and never downloads models or enables arbitrary model code. Requires CUDA and a >6.9 GB local fp16 snapshot. The model supplies a diffuse image candidate only; estimated PBR channels remain explicitly labeled procedural. No CUDA, Torch or SDXL snapshot was available in this QA environment; neural image inference, quality and VRAM are unverified.

Vision critique candidates require a separate model-weight and device audit. No learned vision critique has been implemented or claimed here. Existing deterministic geometry diagnostics and the visible comparison UI are operational independently.

## Reproducible checks

```sh
node --test tests/gap14-materials.test.mjs
python tests/gap14-material-provider.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-materials-touch.py
blender -b -t 1 --python tests/gap14-materials-blender.py -- /tmp/g14/material-qa/pbr.glb
```

Seven focused Node tests passed, covering deterministic requests, exact periodic boundaries, normal normalization, reference/mask influence, one-edit material transaction and permission denial, rejection on stale geometry, bounded improvement and remote-consent rejection. Actual 390×844 Chromium touch session generated and applied weathered copper, dark oak, rough stone and cotton PBR maps, one history entry each; three successive undo operations restored the previous materials. GLB export was 217,880 bytes with four embedded images (metallic/roughness combined) and recipe extras. The 291,822-byte project saved and reopened with all five material maps restored. The actual review contact sheet is 768×768 with all nine views visibly nonblank (1,579–18,065 nonbackground pixels each). Independent Blender 4.3.2 import passed with one mesh, four 256×256 images (one sRGB, three Non-Color), and linked Base Color, Metallic, Roughness and Normal inputs. Three Python provider capability/input tests passed (no inference). Test execution uses desktop software WebGL, not a physical Android GPU.

Remaining: learned diffuse inference, reference seam correction beyond periodic mirroring, multi-material/UV-island-aware production treatment, physical-device texture compression/memory, VLM critique, broad mesh and production-quality review. Do not mark the neural or aesthetic portions complete based solely on procedural tests.

## Wave 3: turntable and explicit intent

The Inspect panel also renders a silent, lossless animated PNG turntable. Fixed orthographic orbit samples vary yaw only; default 12 frames at 8 fps, square 128 px; the implementation supports 8–24 frames, 128–384 px, and 6/8/12 fps. It uses the existing native APNG encoder rather than a new codec. Progress is emitted after each encoded frame and cancellation yields between frames. Selection, geometry identity/revisions, world transform and playback are checked before/after every render; no authored transform, camera, texture, or history mutation is required. The user may save the APNG. It is neither an MP4 nor an audio result.

Explicit JSON intent checks accept dimensions in world units with fractional tolerance, maximum triangles and required PBR texture slots (including correct color space). The report returns expected/actual dimensions, per-axis relative deviations, triangle excess, missing/wrong-color-space slots, pass/fail and a null overall pass for no constraints. Free text is retained as user intent and is not interpreted as an aesthetic claim. The focused Node suite increased to 8/8.

Actual Chromium verification:
```sh
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-turntable-touch.py
```
The mobile-size touch UI produced a 22,239-byte APNG with 12 distinct decoded 128×128 frames at 125 ms per frame (8 fps). Camera position, orbit target, selected object and history were identical before and after. Cancellation after one actual rendered frame returned AbortError. The test does not certify physical mobile performance.

## Wave 4: standalone reusable material library

The Texture panel now saves the prepared set independently of scene geometry: six content-addressed PNG blobs with exact `pbr-base`, `pbr-roughness`, `pbr-metallic`, `pbr-normal`, `pbr-ao` and `pbr-height` roles. Uses the existing transactional IndexedDB asset library, immutable revision, quota, SHA-256 verification and portable SLA1 asset package. Each map is limited to 4 MiB, 128/256/512 square dimensions, and a valid PNG signature; each recovered blob is rehashed before decoding and validated again after decode. No unrelated project/model content is included. Old assembly and motion roles remain unchanged.

Refresh the **Saved standalone PBR materials** list in the AI Texture panel and preview a selected saved asset on another UV-mapped object, then apply one undoable change. The general asset library retains its metadata, pinned revisions, package export/import, integrity and revision controls; non-applicable assembly open/insert/new-scene-revision controls are suppressed only for standalone PBR assets. Imported material PNGs remain inert files until explicitly selected and decoded, never interpreted as executable instructions.

Focused Node regression: 14/14 (new exact map recovery and corrupt hash rejection; original material/inspection, Gap12 motion and link tests). Eight additional original Gap12 package and Roblox interoperability tests passed.

```sh
node --test tests/gap14-materials.test.mjs tests/gap14-material-library.test.mjs tests/gap12-host.test.mjs tests/gap12-links.test.mjs
node --test tests/gap12-package.test.mjs tests/gap12-roblox.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-material-library-touch.py
```

Actual mobile-size Chromium touch verification passed: authored and stored six map roles, exported a 324,555-byte portable standalone asset package, imported into independent IndexedDB storage, recovered 256×256 material metadata, reselected saved wood preview with exact canvas PNG equality after asynchronous decode, applied live material in one history step and undid it. No scene payload was included. The initial immediate comparison raced async loading; the verified test waits for the exact expected decoded canvas, rather than loosening equality.

## Wave 5: UV continuity and protected regional edits

The material panel now measures paired UV seams by exact position-matching geometric triangle edges (including duplicated seam vertices) and sampling RGB/base color, roughness, metalness, AO and height on both corresponding UV segments. The measured report includes paired edges, seams, boundaries, ambiguous non-manifold edges, sample count and per-channel maximum/mean 0–255 difference. Tangent-space normal comparisons are deliberately omitted because separate UV islands have different tangent frames. No automatic assertion is made that all seams must match: intentional chart boundaries and multi-material surfaces are distinct cases. This is a measured UV continuity diagnostic, not a learned view-consistent reconstruction.

The optional **Preserve tile boundaries** mask control takes the smaller corresponding weight on opposing texture borders (including all four corner copies), never increases any protected mask pixel and leaves all interior weights unchanged. Combined with periodic generated maps this prevents mask-induced tile discontinuities. Tests prove exact boundary agreement after regeneration, zero change to protected corners, and detection of deliberate UV seam color mismatch.

SDXL provider hardening now validates all 13 required tokenizer/config files at exact published Git blob object IDs and byte counts, from the Hugging Face model revision metadata. It verifies the Git blob envelope (SHA-1 as used in upstream Git object IDs) separately from large safetensor SHA-256 checks and rejects symlinks beneath the configured materialized snapshot. Provider QA 4/4 (licensed opt-in, absent weights, config tampering/symlink, invalid input); actual CUDA inference remains deferred, and snapshot parent storage is trusted.

```sh
node --test tests/gap14-materials.test.mjs
python tests/gap14-material-provider.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-material-seams-touch.py
```

Actual mobile-sized Chromium touch verification passed: regenerated a 128×128 interior region of a 256×256 authored map; **48,874 channel values changed inside the mask, zero values changed outside, and maximum opposing-edge difference was zero**. Measured paired UV seams via the new editor button, applied the result and rendered actual front/right views (1,000 and 500 nonbackground pixels respectively), preserving identical authored material-map identity across cameras. These are supported deterministic tileable materials, not novel view-dependent neural synthesis. Node focused suite 9/9.

## Wave 6: render-gated cleanup transaction

Both the actual Inspect UI and reviewed MCP cleanup now invoke the same bounded `reviewCleanup` transaction: inspect topology, propose detached candidate(s), measure defect counts and regression guards, render original and corrected geometry using the same original-camera framing, compare seven flat unlit white silhouette passes (separate from the original PBR material review renders), and reject any view exceeding 5% symmetric-difference-over-union. Wireframe and normal views remain visual diagnostics rather than part of the silhouette gate because deleting duplicate triangles or fixing normals can intentionally change them. The renderer yields between frames, checks selection and cancellation, and preserves original geometry; a stale, cancelled, nonimproving or render-regressing result never commits. User approval inserts a detached repaired copy beside the original using the existing retopology copy placement and insertion history; undo removes that copy without restoring invalid source topology. The original is never mutated. This is a conservative visible-shape preservation guard, not a geometric Hausdorff guarantee or semantic aesthetic judgment.

Focused Node suite 10/10, including forced bad-render rejection, cancellation preservation and approved improvement commit.

```sh
node --test tests/gap14-materials.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-inspect-cleanup-touch.py
```

Actual editor test passed with a six-triangle tetrahedral fixture including one duplicate and one repeated-index degenerate face: corrected copy has four triangles, zero duplicate/degenerate/non-manifold defects, and all seven silhouette deviations are exactly **0** (5% rejection threshold unchanged). The original six-triangle mesh remained intact; the clean-copy review stopped without creating another edit, Undo removed the new copy, and cancellation after an actual original render preserved source geometry. Two defects surfaced in live QA and were corrected: native surface-swap Undo cannot rebuild corrupted repeated-index topology, so the approved action now inserts a separate corrected copy; the adaptive viewport pixel ratio incorrectly scaled a manually set offscreen viewport, so the fixed-size physical viewport provided by the render target is now used. The final actual Chromium run passes both improvements.
