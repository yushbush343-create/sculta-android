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

## Orthographic visibility-aware photo projection (third swarm)

Texture panel now accepts up to six matching mesh-local orthographic photos (+/-X, +/-Y, +/-Z). The shared UV rasterizer constructs a separate depth buffer for every photo, rejects back-facing and hidden samples, and blends visible photographs using squared face/view incidence and input alpha. Unobserved surface texels retain the procedural base rather than inventing photo measurements. Ambiguous overlapping UV interiors retain the base as well; bounded two-pixel gutter dilation only extends photo colors into unused atlas space. Paired UV seam RGB measurements are reported both before and after projection. Original selected material and geometry remain intact until explicit Apply, then the existing material transaction and Undo apply. Standalone PBR material library accepts the new method and saves the actual encoded map PNGs; noncolor maps are still procedural estimates. The UI refuses stale geometry/UV versions before applying.

Limits: tightly cropped matching orthographic cameras only, no perspective calibration, pose estimation, exposure matching, de-lighting, physical BRDF recovery or arbitrary UV seam optimization. Depth visibility is approximate at photo raster resolution; projection supports up to 30,000 triangles, 1–6 input images (editor downsampled to max 512), 128/256/512 UV pixels, bounded raster work, finite UVs in [0,1]. Does not replace learned reconstruction, texture compression benchmarks or end-to-end photographic asset acceptance.

```sh
node --test tests/gap14-photo-projection.test.mjs tests/gap14-materials.test.mjs tests/gap14-material-library.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-photo-projection-touch.py
```
Node projection fixtures cover self-occlusion, opposite-facing charts, overlap rejection, two-view blend and transparent reference handling.

Actual mobile-size Chromium verification passed: two stacked triangular UV charts yielded 11,781 projected texels, 11,679 unobserved texels, 1,126 gutter texels, zero overlapping texels, exact visible input color [240,20,10,255] and retained procedural hidden sample [169,102,69,255]. Applied through live selected-mesh material transaction and saved standalone map asset. Focused Node tests passed 14/14. No physical device or learned material inference was exercised.

## Calibrated pinhole photo projection and smooth-chart seam treatment

The same photo panel now accepts JSON indexed by photo side, e.g. `{"+Z":{"position":[0.5,0.5,3],"right":[1,0,0],"up":[0,1,0],"forward":[0,0,-1],"fx":1.5,"fy":1.5,"cx":0.5,"cy":0.5}}`. Camera extrinsics are mesh-local orthonormal right/up/forward vectors with right × up = −forward; intrinsics normalized to image extents (top-left origin). An omitted calibration retains orthographic mode. Calibrated images reject off-frame/behind-camera samples, use squared local view incidence, and use bounded BVH ray-segment triangle tests for visibility, not approximate raster depth. Lens distortion and calibration estimation remain unsupported.

Optional equalization pairs exact matching geometric edges on adjacent smooth charts (normal dot ≥0.9), samples corresponding edges, and averages only texels observed by a valid camera in **both** charts. Occluded, overlapping, and sharp-crease chart samples are not equalized. Reports paired seam/affected texel counts; existing seam diagnostics show before/after RGB data, without claiming all intentional boundaries should match. Original inputs and hidden base samples preserved. Focused Node suite 16/16, including calibrated occlusion, validation and observed smooth chart equalization. Run `CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-photo-perspective-touch.py` for actual editor fixture.
Actual calibrated perspective mobile Chromium PASS: 11,781 projected, 11,679 hidden retained, 1,126 gutter pixels, exact visible RGB and unchanged hidden procedural RGB; applied live material and saved standalone PBR maps. This stacked fixture has no paired smooth seam; seam treatment was verified by the separate Node fixture.

## Explicit material slots and optional native ETC preview asset

An explicit material slot index now permits authoring and reusing standalone materials on a mesh with multiple material groups. The selected slot must exist and be referenced by a nonempty geometry group. Other material instances (including transparent protected slots), geometry, UVs, attributes, and group ranges remain identical. The original material array is restored by one Undo. Painting/transparent/displaced material protections still apply to the targeted slot. Async preview captures the exact selected slot and material identity before image/worker/library loading and rejects a changed slot. Photo projection remains single-atlas-only rather than misleadingly projecting arbitrary independent material UV atlases.

Optional **Save native ETC color preview** uses the existing Android NativeBridge.compressSurface and bounded 128/256 opaque RGB ETC mip-chain request. On success the immutable asset stores a separate `pbr-base-etc` binary blob with SHA-256, format, color space, orientation and dimensions, alongside all six full-quality PNG maps. The same SLA1 package securely round-trips the derivative; dimensions and byte ranges of every mip validated on save/load. It is preview cache data only, never substituted for authored PNGs or used for scalar/normal maps. A 256 square chain is 43,704 bytes (versus 262,144 bytes raw RGBA base level); no physical encoder latency or measured GPU residency claim. The desktop UI explicitly reports fallback when the native bridge is unavailable, saving all six original maps. Native ETC decoding/rendering on physical Android remains deferred.

```sh
node --test tests/gap14-materials.test.mjs tests/gap14-material-library.test.mjs tests/gap14-photo-projection.test.mjs tests/gap12-package.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-material-multislot-touch.py
```

24/24 focused Node tests passed (ETC package fixture uses synthetic block payload solely for transport/validation, not image quality). Actual mobile-sized Chromium passed 324,555-byte six-PNG package import/export, exact preview after saved asset decode, multi-material slot application, preservation of original other transparent slot and geometry identity and one-step Undo. Native ETC unavailable fallback was verified.

## G14.11 calibrated two-camera workflow verification

Actual mobile-sized Chromium editor blended two calibrated pinhole views with separate red/blue gradients on a UV-split coplanar surface. Pixel [44,20,38,255] proves contributions from both. Coverage: 23,460 projected surface texels, 0 unobserved, 0 overlaps, 2,248 padded. One paired smooth edge, 361 corrected texels and 252 observed corresponding-edge measurements: RGB mean absolute channel difference reduced from **0.318783 to 0.041005** (87.1%). Equalization now rolls back if total measured observed-pair difference increases. Whole-chart bilinear seam diagnostics on the initial procedural base versus final projection reported mean 24.1836→0.1968, max 34.9610→0.5208. Separate earlier stacked fixture established hidden surfaces remain untouched. These are synthetic controlled camera fixtures, not claims of arbitrary photogrammetric reconstruction.

The actual editor exported its projected five-slot material as GLB. Independent Blender 4.3.2 import passed: 1 mesh, four 256×256 embedded images (one sRGB and three Non-Color), linked Base Color, Metallic, Roughness and Normal. Supports G14.11's texture projection, visibility-aware blend and measured smooth-seam correction for explicitly calibrated/orthographic camera sets. Arbitrary camera pose reconstruction, specular removal, learned PBR, multi-material photo atlases and hardware verification remain outside this demonstrated scope.

```sh
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-photo-blend-touch.py
blender -b -t 1 --python tests/gap14-materials-blender.py -- /tmp/g14/photo-qa/calibrated-pbr.glb
```

## Fourth swarm: integrated existing-material bake and ETC verification (G14.22)

Software integration is verified for bounded, opaque standard single-material UV0
meshes. The live Texture panel bakes base color (including vertex color and
linear tint), roughness G, metalness B, normal RGB (renormalized), AO R and
intensity into editable PNG assets at 256/512 resolution; height is neutral
and explicitly not inferred. Unsupported transformed or alternate UV maps,
physical extension materials, transparent/emissive/displacement and multi-slot
bakes are refused instead of silently flattening them. The original geometry,
material and history are unchanged until explicit reviewed application.
The asset library persists/reloads the bake; actual Chromium project reopen
and apply passed. Independent Blender 4.3.2 opened the exported 12,620-byte
GLB with four 256x256 images and correct sRGB/non-color links for base color,
metal, roughness and normal.

The optional ETC color fidelity panel reads back both compressed and original
color using real isolated WebGL. Four nonuniform synthetic RGB quadrants
decoded exactly (16,384 texels, MAE and RMSE zero, 10,936 compressed bytes vs
65,536 raw RGBA). An unrelated valid ETC payload is rejected (MAE/RMSE 253);
invalid buffers and oversized images refuse before rendering. Library reload
and original texture identity were verified. This was SwiftShader's ETC
extension, not physical Mali encoding or performance. Six PNG source maps
remain authoritative. Physical native compression and broader bake materials
remain limitations; neural texture inference (G14.19) remains open.

Reproduce:
```sh
node --test tests/gap14-materials.test.mjs tests/gap14-material-library.test.mjs tests/gap14-material-bake.test.mjs tests/gap14-etc-preview.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-material-bake-touch.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-etc-library-touch.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-etc-preview-browser.py
```

## Fifth swarm: geometry-space prompt/reference material paths

An editable surface-space procedural/reference PBR bake evaluates geometric
positions and triplanar normals rather than independently stamping UV charts.
Paired geometric seam bands, chart gutters, bounded UV coverage and tangent
normal normalization preserve coherent maps. Actual curved hinge editor
fixture: 23,460 covered, 2,248 padded, 1,585 corrected seam texels, zero
overlaps; mean RGB seam delta .055827, max .226562, mean/max decoded normal
length error .001475/.004680. Final integrated Chromium project save/reopen
preserved five native map slots; 292,340-byte GLB and independent Blender
import of linked PBR maps in earlier fixture. Scale-independent equality
from 1e-9 to 1e9 and Float32 max-scale normalization tested; overflowing
extents rejected. This is procedural prompt/reference generation, not
learned texture inference; G14.19 remains open.

```sh
node --test tests/gap14-surface-texture.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-surface-texture-touch.py
```

## Sixth swarm: geometry-aware and calibrated-photo masked generation

Actual curved surface prompt/reference regional update preserves every
protected texel in all six PBR maps. Restrictive corresponding-chart seam
mask never expands the authored selection. Mobile Chromium: 53,536 channel
changes inside, zero outside, 18,409 changed texels, 691 restricted seam
samples, same seam RGB mean .055827 and max .22656; normal length error
max .00468, project reopen and GLB passed. Real calibrated two-view
photo mask: 9,599 projected +382 gutter, 9,981 changed texels, 29,943 RGB
channel changes inside, zero outside and zero differences across all
five noncolor maps, seam mean .062826/max .199222 unchanged. Stale
geometry/material/camera and invalid mask dimensions reject; ETC sidecar
invalidated after changed source pixels. Real GLB 318,532 bytes. These
are bounded real procedural and photo workflows; SDXL not configured,
no learned inference; G14.19 remains open.

```sh
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-surface-mask-touch.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-photo-mask-touch.py
node --test tests/gap14-surface-mask.test.mjs tests/gap14-photo-mask.test.mjs
```

## Seventh swarm: artistic reference relief

Explicit bounded 0–1 source luminance relief slider (default 0 unchanged)
produces coherent height, tangent normals, AO and roughness changes
without changing base color or metallic classification. Not a physical
measurement or learned estimate. Reference RGBA interpolation now
premultiplies alpha: hidden RGB in zero-alpha pixels cannot bleed into
visible PBR. Two sources differing only hidden RGB produce exactly equal
six-map output. Strong luminance/alpha gradient fixture has normal
length error <.015 and normal z>=.5. Actual curved alpha-hole fixture
preserves color/metal when toggling relief, seam mean .132976/max .390628,
max normal length error .004362, 261,172-byte GLB and 350,091-byte project
reopened. Neural material provider remains unavailable; G14.19 stays open.

```sh
node --test tests/gap14-reference-relief.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-reference-relief-touch.py
```

### Ninth swarm learned-path quality checks

The SDXL provider rejects hardlinks and unverified optional component files and
checks the effective positive and negative prompt token counts in both pinned
CLIP tokenizers rather than allowing silent truncation. The editor binds the
exact original prompt, effective provider settings, published license, seed,
job and immutable asset metadata to a verified PNG. It rejects CRC mismatches,
unknown critical image chunks and nonconsecutive IDATs. A separate estimated PBR
family selector supports novel prompts without changing the text sent to the
worker; non-color maps remain identified as estimates. Actual mobile Chromium
uses a synthetic worker image to exercise 512-square six-map generation and
five editable PBR slots. The SDXL weights, positive isolation probe and model
license acceptance remain unavailable on this host; no learned output claimed.
