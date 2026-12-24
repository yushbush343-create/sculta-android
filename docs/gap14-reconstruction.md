# Gap 14 reconstruction and geometry verification

## Supported workflow

Configure an authenticated local CPU worker with NumPy and Pillow. Select one to six centered orthographic transparent foreground masks (or images with explicitly keyed background color). Every reference must span the same physical bounding box: front +Z, rear −Z, right +X, left −X, top +Y, bottom −Y. Explicit X/Y/Z calibration and 8–48 grid resolution control scale. No automatic image registration or learned depth. A single silhouette produces a depth extrusion based on the entered dimensions, not inferred backside shape. With multiple views, each voxel must meet every supplied mask. Inconsistent masks may cause an empty shape or low intersection-over-union (IoU), and the editor says so.

First-visible voxel faces contribute area-weighted linear vertex colors. Unobserved faces have neutral colors; the confidence report is adjacent observed surface fraction, **not a probability of geometric accuracy**. The editor can preview the observation map (green observed, red unseen) and revise references, dimensions, or resolution before insertion. The imported mesh is a real indexed object; native UV atlas baking (not learned texture generation or photometric seam optimization) splits UV seams without moving positions and writes a base-color texture. Native compatible triangle pairing can make a separate editable quad copy only when all render triangles pair without crossing seams or material regions; it is not a replacement for anatomical retopology. Diagnostics include disconnected vertex fans, duplicate or degenerate triangles, nonmanifold or boundary edges, winding, isolated vertices, components, invalid normals, and bounded intersection scans (up to 2,000 triangles; excludes triangles sharing a vertex). Default conservative cleanup does not fill holes or remove shell intersections. An explicit, separate hole-cap action delegates to native rim triangulation after strict validation and user confirmation. Neither modifies rig data.

## Reproducible tests

- python tests/gap14-reconstruction.py — geometry, calibrated views, malformed masks, cancellation, confidence map.
- node --test tests/gap14-reconstruct.test.mjs tests/gap14-geometry.test.mjs — validation, geometry metrics, conservative repair and MCP permission boundaries.
- python tests/gap14-reconstruction-http.py /tmp/g14-reconstruction-bench — actual HTTP worker, 8 original synthetic fixtures, SHA-256 downloads and confidence manifests. Known-voxel occupancy IoU is measured on exactly calibrated discrete ground truth; this is not a photogrammetry benchmark.
- CHROMIUM=/path/to/chromium node tests/gap14-reconstruction-browser.mjs — editor integration under mobile viewport and touch. Requires prepared vendor assets and engine; worker and loopback same-origin proxy bundled in the test.

### CPU reference fixture evidence

| Shape | Single-view occupancy IoU | Six-view occupancy IoU | All supplied silhouettes |
|---|---:|---:|---:|
| Sphere | 0.441 | 0.906 | 1.000 |
| Open arch | 0.375 | 1.000 | 1.000 |
| Stepped object | 0.452 | 1.000 | 1.000 |
| Vase silhouette | 0.384 | 0.888 | 1.000 |

The single-view observed-surface fraction is 0.064–0.116, six-view 0.804–1.000. Even six silhouette views miss curved/hidden geometry; perfect projected silhouettes do not establish perfect volumetric geometry. Fixture outputs 3,792–10,264 triangles; initial loopback jobs 0.35–1.40 s on host (not device inference latency). No pretrained model or proprietary dataset was used.

The real mobile-size browser reconstructed an arch from front and right masks: 2,334 vertices / 4,664 triangles, each projected silhouette IoU 1.0, observed surface 27%. Actual insert/undo/redo/export passed, preserving provenance and matching all vertex-color counts. The native 512px atlas bake retained all triangle positions exactly, splitting to 3,342 UV vertices with 58 islands, 68% triangle atlas utilization and zero UV overlap pairs; the exported GLB was 188,964 bytes before adding a separate paired-quad fixture. The full confidence-map/quad/UV smoke exported 190,772 bytes; the native quad copy preserved the fixture’s two original triangles as one editable panel and left the source untouched. Confidence view rendered visibly different pixels from the normal preview. These are browser/CPU results, not physical Android or Roblox Studio verification.

## Research and unmet scope

- [TripoSR](https://github.com/VAST-AI-Research/TripoSR): upstream states MIT covers code and pretrained weights; default inference needs roughly 6 GB VRAM. No code or weights downloaded or executed, no pinned release/dependency audit completed; not an integrated provider.
- [COLMAP](https://github.com/colmap/colmap): upstream BSD-3-Clause, independent licenses for bundled dependencies. Actual uncalibrated photo camera calibration, feature matching, SfM and dense MVS remain unimplemented; no binaries or datasets downloaded.
- In-tree visual hull code GPL-3.0; optional NumPy BSD-3-Clause, Pillow HPND. No model weights or network access. In-tree native atlas and triangle pairing reused rather than replacing original editor systems.

Arbitrary photo reconstruction, learned depth and image inference, automatic registration, dense photometric fusion, texture seam correction and material consistency, arbitrary complex hole repair, arbitrary edge-flow retopology, LOD generation and deformation validation remain open. Physical Android and independent Studio import also remain unverified.


## Bounded hole repair (Wave 4)

The separate **Cap one unintended planar hole (copy)** action requires explicit confirmation because a cap could otherwise close an intentional opening. The tool uses native model-tools fill, rejects more than one boundary loop (ambiguous choice), non-manifold edges/fans, inconsistent winding, pre-existing detected intersections, UV/texture seams, rig/morph/material-index data and protected editor layers. It accepts exactly one consistently wound convex planar rim of 3–64 vertices on a connected static mesh; whole mesh must fit the complete intersection scan (up to 1,936 input triangles, leaving room for cap triangles). The planar tolerance is relative to rim diameter (0.01%). Plane projection of warped rims can fold surfaces; concave or multiply connected openings may intersect existing faces or need an artist's intended boundary selection. UVs may encode intentional seams and newly capped faces need their own parameterization, so UV-bearing meshes are refused rather than silently stretching UVs. The tool preserves original vertex and color arrays, regenerates normals on the new copy, verifies that the closed copy does not introduce measurable invalid topology or intersection pairs, and uses the editor's adjacent-copy placement and native insertion undo/redo.

Tests: node --test tests/gap14-geometry.test.mjs tests/gap14-reconstruct.test.mjs (17/17 passed, including warped/multi-loop/UV refusals and confirmation/permission guards). Actual mobile Chromium workflow reproduced with tests/gap14-hole-browser.mjs. This is intentionally bounded; complex hole repair and arbitrary shell self-intersection correction remain open.

Actual mobile-size Chromium hole-cap acceptance: the editor automatically assigned a stable animation identity to the new unanimated source, so the first guarded run correctly refused it as unknown metadata. After recognizing only the harmless stable ID (without copying that ID, and independently rejecting authored animation on the source/ancestors), the real confirmed tap succeeded: 8 vertices unchanged, 10→12 triangles, 4→0 boundary edges, zero non-manifold/winding/fan/intersection pairs and zero invalid normals after insertion. All 24 source vertex-color components matched, source stayed at X=3 and separate repaired copy at X=4.2; one native undo removed the copy and redo restored it. No page errors. Physical device still unverified.

## Colored frame registration (Wave 5)

The visual-hull worker now optionally registers known orthographic directions from four detected reserved-color fiducials in the actual source image: magenta top-left, cyan top-right, yellow bottom-left, green bottom-right. Place compact square markers at the corners of a known shared world-space frame around the object. Do not use matching colors on subject surfaces. The worker checks marker population, compactness, proportions and frame order, estimates X/Y pixel offsets and independent scales, measures residual distances from the axis-aligned frame, rejects excessive tilt or perspective distortion, masks markers out, and samples the aligned foreground into the voxel grid. UI checkbox and MCP view JSON calibration: "color-frame" select this mode. Existing prealigned references continue unchanged. The marker residual is reported, not falsely described as camera reprojection accuracy.

Known 32³ cube fixture: front frame recovered exactly [10,14,74,78] pixels and right [13,8,109,72] pixels (independent 96x64 vs 64x64 spans; shifted and differently cropped). Both projected silhouette IoU = 1.0, actual reconstructed occupancy 3,072 voxels matching ground truth. Before registration, an independently shifted calibration fixture yielded only 715 occupied voxels rather than 3,072. Marker-absent and unsupported calibration values reject; frame rotation or perspective registration are deliberately unsupported. Python 5/5 and reconstruction JS 8/8 focused checks pass. No general uncalibrated SfM, automatic camera pose recovery, arbitrary correspondence estimation or learned depth claim.

Mobile Chromium registered-frame end-to-end acceptance: actual selected shifted PNGs through checked marker registration, authenticated worker, both 100% silhouette agreement and 0.00 px marker residual, observed surface 27%; real confidence preview, editable insert, undo/redo, safe quad fixture, exact-position 68% UV bake with zero overlaps, and GLB export all passed. No page errors. The optional TripoSR selector is exposed only when the configured worker advertises that provider as available; it is explicitly single-image learned reconstruction, not marker-calibrated reconstruction. No actual TripoSR inference claimed in this test.

## Editable LOD copy (Wave 6)

The Create 50% LOD copy action and typed MCP operation reuse the existing pinned MIT meshoptimizer runtime through gap18-lod.mjs. Work on a bounded static, indexed, untextured mesh (10,000 source triangle limit). UVs, colors, normals and positions are copied exactly for retained source vertex IDs; source buffers stay unchanged. The optimizer's absolute error and requested ratio are bounded. The candidate is refused if topology degenerates, disconnected fans/winding/non-manifold edges appear, a closed shell becomes open, connected components change, measured intersection pairs worsen when both scans are available, UV overlap increases, or any of the three axis-aligned 64² silhouette masks falls below 0.98 IoU. These sampled silhouettes are not arbitrary-view error guarantees; intersection scans over 2,000 faces are explicitly recorded as unchecked. UV/color interpolation across newly larger triangles may differ, and no skinning/morph/animation quality claim is made. Protected or animated meshes and textured/grouped/special editor attributes are refused. The original remains available for comparison and the reduced copy is inserted via one native undoable edit.

Evidence: native planar 16x16 grid reduced with unchanged retained UV and color values, all three silhouettes IoU1.0 and zero UV overlap. Original reconstructed stepped fixture reduced exactly 4,616→2,308 triangles, simplifier error0 and IoU [1,1,1]. At ratio0.5 and maxError0.03, the other reconstructed arch/sphere/vase fixtures rejected due topology regression, rather than emitting invalid LODs. Targeted JS suite 20/20 passed. Tests/gap14-lod-browser.mjs drives actual mobile Chromium copy UI on the stepped fixture, prepared via the worker HTTP benchmark. This is a conservative LOD on compatible static surfaces, not complete production-grade LOD, UV/texture/deformation validation for arbitrary meshes.

Actual mobile-size editor LOD acceptance: stepped multi-image reconstruction inserted as real source (4,616 triangles / 2,310 vertices); confirmed Create 50% LOD copy gave 2,308 triangles / 1,156 vertices, absolute simplifier error zero, measured three-axis silhouette IoU1.0, zero invalid normals or checked topology errors. The original stayed at X=0 and the copy at X=1.8. One native undo removed only the copy and redo restored it; no page errors. Intersection count explicitly unchecked (>2,000 triangles); no false guarantee of collision-free geometry. Screenshot captured at lod-reconstructed-editor.png.

## Round 3 — explicitly confirmed multi-rim repair

The existing single-rim action still rejects multi-rim input. A separate **Cap all unintended planar holes (copy)** action and optional MCP `allHoles:true` flag allow up to four disjoint convex planar rims (3–64 vertices each), with explicit confirmation that *every* boundary is unintended. Validate all rims before mutation, budget the final scan at 2,000 triangles, then delegate each cap to native fill and validate the complete result atomically. Existing vertex coordinates/color arrays remain exact, and the original is untouched. Nonplanar/concave/UV/rigged/protected surfaces, incomplete or ambiguous boundaries and detectable intersections remain refused. This does not close the broad G14.16 requirement for arbitrary complex repair.

TDD: new multi-rim fixture initially failed because the API did not exist, then `node --test tests/gap14-geometry.test.mjs tests/gap14-reconstruct.test.mjs` passed 21/21 with zero skips/failures. Single-rim refusal, warped-rim atomic refusal and explicit limits still tested. Actual 390×844 mobile-size Chromium test `node tests/gap14-multi-hole-browser.mjs` confirmed a two-ended cube tunnel with 8 vertices, 8→12 triangles, 8→0 boundary edges; zero degenerate/duplicate triangles, non-manifold/winding/fan/intersection pairs, or invalid normals. Source colors remained exact, source X=3 and copy X=4.2, one undo removes the copy and redo restores it; no page errors. Evidence: multi-hole-repaired-editor.png. Not physical Android verification.

Round 3 follow-up: extend bounded planar caps to simple **concave** rims. Project to a stable plane basis, reject zero-length edges and any nonadjacent crossing/touching rim segments before native triangulation. TDD L-shaped six-vertex hole: four cap triangles with exact combined area 3 (not the enclosing rectangle area 4); corrupted self-crossing geometry is refused. Focused tests 23/23. Repeated actual mobile Chromium browser run with **two concave L-prism openings**: 12 vertices, 12→20 triangles, 12→0 boundary edges, exact vertex colors, zero topology/intersection diagnostics, source X=3/copy X=5.4, undo/redo and no errors. Screenshot overwritten with latest L-prism fixture at the path above. Nonplanar rims, textured/rigged surfaces, shared-vertex intersection uncertainty and arbitrary repair remain explicitly open.

### Calibrated rectified stereo (G14.09/10 partial)
A separate CPU provider, `local-calibrated-stereo`, performs dense 5×5 SAD correspondence along known rectified horizontal epipolar lines, reverse left/right consistency, local texture and cost uniqueness rejection, metric triangulation using `Z=fx*baseline/disparity`, and indexed colored surface extraction. It streams disparity costs instead of allocating a full cost volume. Mesh connectivity refuses triangles spanning a relative depth jump greater than 20%. It removes isolated matched points. Original implementation using the existing NumPy/Pillow dependencies; no pretrained model or external service. It requires externally calibrated, rectified, equal-size photos from parallel pinhole cameras (16–384 pixels each dimension), intrinsics in pixels, a known positive baseline in scene units, and disparity range 1–64. The user may select the provider after refreshing in Create from photos, place left/right inputs in front/back slots, and enter calibration. The explicit MCP `ai_stereo_submit` and standard reconstruction apply path use the same worker schema and consent checks.

Original deterministic 96×64 two-plane benchmark (random color texture, true disparities 6/12px, focal length 120px and baseline 0.1 unit): 80.1758% consistent matches, 4,925 used vertices, 9,387 triangles, reconstructed depth range exactly [1,2] units, no triangle bridges between planes. Uniform-texture input is refused; zero baseline and cancelled jobs are refused. Confirm with `python tests/gap14-stereo.py` and `node --test tests/gap14-stereo.test.mjs`. Real calibrated photograph tests, subpixel/undistortion, automatic camera calibration/registration, arbitrary-view SfM, occlusion completion and multi-camera fusion remain open. Output is an observed open surface, not an inferred complete human/object.

Mobile-size Chromium through actual authenticated worker HTTP also passed `CHROMIUM=/tmp/chromium node tests/gap14-stereo-browser.mjs`: both files uploaded, provider preview reported 80% match fraction and 1–2 scene units, 4,925 colored vertices/9,387 triangles inserted, undo/redo successful, GLB export (312,956 bytes) contained the actual stereo surface, no page errors. Visual inspection of the preview confirms two separate textured planes (not a closed reconstruction). Worker job took 0.512 seconds in the concurrent QA environment; not a phone benchmark.

## Round 3 wave 2 — winding consistency

A new explicit Repair winding (copy) editor action and `ai_mesh_winding_copy` MCP command propagate orientation parity across shared edges, rejecting degenerate, duplicate, nonmanifold, pinched or contradictory topology. Each component uses its minimum-flip consistent orientation; this intentionally makes no outward/inward inference. Positions, UVs/colors and face material associations stay exact; only triangle corner order changes, and normals are regenerated. The live copy action uses the existing selection/project/geometry revalidation and protected geometry checks, leaving the original untouched.

Test-first tetrahedron with inverted face (missing API initially, 15/15 geometry tests passed afterward). Reproduce `node --test tests/gap14-geometry.test.mjs`; actual 390×844 mobile Chromium `node tests/gap14-winding-browser.mjs`: one cube triangle reversed, 3→0 inconsistent edges, 8 vertices and 12 triangles retained, all other diagnostics zero, original colors and X=3 retained, copy X=4.2, one undo/redo and no page errors. Screenshot `winding-repaired-editor.png`. Physical device and arbitrary topology repairs remain deferred.

### Round 3 wave 2 — compatible triangle pairing with explicit edge-flow constraints

Native pairing now accepts up to 256 protected existing source edges as vertex-ID pairs. Validate against original render-edge incidence, map to the native welded topology (reject collapsed guides) and exclude every candidate that would remove a protected edge; preserve the existing hard-corner/material/region/UV safety gates. MCP `ai_reconstruct_quad_copy` optional `guideEdges` JSON and the editor's protected source edge field expose the same feature. If the requested guides make complete compatible quad pairing impossible, reject rather than silently disregard constraints.

TDD regression verified that a protected diagonal on a two-triangle square previously disappeared (1 quad), now remains protected with no feasible full pairing; a border guide permits 1 quad; nonexistent edges and invalid IDs are refused. `node --test tests/gap14-geometry.test.mjs tests/retopo.test.mjs`: 49/49 pass. Geometry/reconstruction focus suite 25/25. Actual mobile Chromium `node tests/gap14-guide-browser.mjs`: entering diagonal [[0,2]] refused insertion without changing selection; entering existing boundary [[0,1]] produced an editable one-quad copy with the same two render triangles and 4 points, guide still in cage, zero page errors. Screenshot `guide-quad-editor.png`. This is edge retention on compatible existing surfaces, not arbitrary anatomical quad remeshing or automatic edge-guide generation; G14.17 remains open.

### Stereo registration and constrained multi-camera fusion (revision 2)
Opt-in local registration uses spatially sampled high-texture 5×5 patches and a bounded ±8px row/disparity search, independently enforcing match uniqueness and at least eight features/70% offset consensus. It never wraps invalid rows into the output. Up to four parallel cameras with identical known intrinsics can now be combined (one reference + three different known positive rightward baselines). Each pair is reconstructed independently; depth estimates are confidence-weighted at the exact same reference ray, with conflicts >15% omitted, so the output contains no per-camera duplicate vertices. Extra input calibration/baselines and registration toggle are exposed in the editor and MCP request. This is not bundle adjustment, arbitrary-camera pose calibration, multi-view occluded-surface recovery, or general TSDF fusion. Three-camera synthetic known-depth test with 3px misalignment: 149 unique shifted-camera features, 100% row-offset consensus, exact 1–2 unit depths, 80.387% valid pixels, 71.598% shared support, 0% conflicting depths, 4,938 vertices/9,418 triangles. Unit suite 6/6 Python + 2/2 JS, includes ambiguous registration rejection and invalid calibration.

The revision 2 mobile Chromium workflow passed with three uploaded images, 3px corrected offset and 72% shared support in the visible report, undo/redo and GLB export containing 4,938 colored vertices/9,418 triangles (313,944 bytes). No page errors; visually confirmed two separate textured planes. Job time 0.488s on the concurrent host QA run; no physical camera or Android benchmark.

## Round 3 wave 3 — live rig/deformation-ready inspection

The selected rig's skin and current pose can be inspected via `ai_rig_pose_diagnose` or **Diagnose selected rig pose** in the editor. Read actual four-influence weights and bone IDs, validate normalized weights (±0.005), finite matching morph position targets and weights, and report rest topology plus actual current skinned surface topology/strain using native `inspectSkinnedPose`. Invalid weights/references or malformed morphs prevent evaluation, rather than attempting invalid skin transforms. The report is read-only, bounded to 10,000 vertices/triangles and 64 position morph targets. It does not infer animation-clip-wide or clinical anatomical quality; bounded intersection scans still exclude shared-vertex triangles.

TDD fixture initially failed because the new API was absent; `node --test tests/gap14-geometry.test.mjs tests/gap14-reconstruct.test.mjs tests/skinned-pose-diagnostic.test.mjs` passed 30/30. Actual 390×844 mobile-size Chromium `node tests/gap14-rig-pose-browser.mjs`: live 2-bone, 4-vertex, 2-triangle skinned mesh with one active morph (0.3) and exaggerated tip stretch (X=3.2). Reports 0 invalid bone/weight/morph references, 3 excessive stretched edges and 4 risk vertices; no collapsed faces or posed topology defects. Selected identity, source weights, tip transform and morph weight preserved exactly; no page errors. Screenshot `rig-pose-diagnostic-editor.png`. Rig-aware LOD copies still deliberately refuse rigged inputs because a proper copy requires retaining rig registration, authored animation, morph topology and deformation semantics; G14.18 remains open rather than falsely claiming rig-aware LOD.

### Spatial fusion of explicitly calibrated stereo groups (revision 3)
The same worker now accepts 2–4 stereo groups via the existing `ai_stereo_submit` MCP handler's mutually exclusive `groups` JSON and `voxelSize` fields. Each group contains a `stereo` calibration and `cameraToWorld:{rotation:[9 row-major values],translation:[x,y,z]}` rigid extrinsics. The rotation must be orthonormal, right-handed, and finite; invalid/reflected matrices are rejected. A 400,000-input-vertex bound limits combined memory. Confidence-weighted world positions and source colors are welded using quantized voxels and dominant normal orientation, avoiding accidental welding of opposite-facing surfaces; remove degenerate and duplicate triangles and compact unused vertices. The editor can preview/insert this result via the standard Load existing result path. This is a bounded calibrated surface fusion, not volumetric occlusion completion, arbitrary SfM or adaptive remeshing; unequal tessellations can retain overlapping faces. No physical calibration dataset has been verified.

Original planar fixture: two stereo groups, second reference shifted right 0.1 scene unit (6px at focal length 120 and true distance 2); 10,320 input vertices → 5,520 welded vertices (4,800 merged), 20,060 input triangles → 10,738 unique nondegenerate triangles (9,322 duplicates removed), depth exactly 2 units. Actual Chromium uploaded four images, invoked the real typed MCP worker handler, awaited successful worker manifest, loaded and inserted the fusion surface with exactly reported vertex/triangle counts and no page errors. Existing three-camera stereo UI, undo, redo and GLB export still passed. Verify `python tests/gap14-stereo.py` (7/7), `node --test tests/gap14-stereo.test.mjs` (3/3) and `CHROMIUM=/tmp/chromium node tests/gap14-stereo-browser.mjs`. These synthetic, calibrated tests do not close arbitrary-photo feature/calibration and full dense reconstruction/fusion acceptance.

## Round 3 wave 4 — bounded rig LOD candidate audit

A real retained-vertex LOD candidate can be evaluated without inserting an editable object. **Audit 50% rig LOD candidate** and read-only `ai_rig_lod_audit` use the native decimation, preserve each retained vertex's skin indices/weights and morph attributes, clone the selected self-contained skeleton with exact inverse bind matrices, verify the detached current pose against the source, and sample current and selected joint ±30° rotations. Report exact retained posed-position errors, three orthographic 64² silhouette masks, strain/collapse counts and rest topology. A candidate is flagged unacceptable if any sampled silhouette falls below 98% or its pose deformation regresses. Reject invalid binding, grouped or instanced rigs, unsupported attributes and external skeletons; stale pose snapshots are rejected.

TDD failed on the missing candidate audit API first. Focus suite `node --test tests/gap14-geometry.test.mjs tests/gap14-reconstruct.test.mjs tests/skinned-pose-diagnostic.test.mjs` 31/31. Actual mobile Chromium `node tests/gap14-rig-lod-browser.mjs`: rigid one-bone grid 169→97 vertices, 288→144 triangles, all sampled silhouettes 1.0, exact posed retained-position error 0, unchanged 48 boundary edges, zero topology diagnostics and no strain, original pose and 288 triangles untouched, no page errors. Screenshot `rig-lod-audit-editor.png`. This proves a supported isolated candidate only; multi-joint and production-scale deformation/animation, registration and actual editable rig LOD insertion remain open under G14.18.

### Round 3 wave 5 — frozen geometry acceptance

Consolidated final focused suite: `node --test tests/gap14-geometry.test.mjs tests/gap14-reconstruct.test.mjs tests/skinned-pose-diagnostic.test.mjs tests/retopo.test.mjs` — 64/64, no failures/skips, 7.09 s. Five editor QA screenshots decoded at 390×844 RGB and contained 762–3,389 distinct RGB values (nonblank). All previously documented real browser checks passed; the final candidate audit was repeated after adding the stale-pose guard. No physical Android execution.

The remaining phase boundaries are unchanged: G14.09 arbitrary-pose feature matching/SfM beyond calibrated constrained input; G14.10 dense unconstrained photogrammetric fusion and occluded surface uncertainty; G14.16 nonplanar, UV/rig-aware and arbitrary intersecting topology repair; G14.17 automatic anatomical edge-flow generation beyond existing-edge guide retention; G14.18 actual editable skinned LOD creation/registration, animation and export preservation, broader deformation benchmarks. This round's bounded, editor-integrated improvements should be recorded as partial evidence, not full closure.

### Same-sheet overlap reduction (revision 4)
Spatially hashed earlier-group triangles suppress later-group faces only when their projected centroid lies strictly inside a nearby prior triangle with nearly identical orientation (normal dot > 0.99) and coplanarity (within 0.25 voxel or 1% edge length, whichever smaller). This bounded approximation keeps opposite-facing and separated thin surfaces and refuses to invent missing geometry. Integer matching now requires exact reverse disparity agreement: the previous ±1px tolerance admitted incorrect depth outliers in the interpolated fixture. Two groups observing the same plane at a **6.5px reference shift** deliberately avoid exact voxel correspondence: 10,320 input vertices, none welded, 20,060 input triangles, zero exact duplicates, **9,263 overlapping triangles rejected**, 5,639 output vertices and 10,797 triangles, every retained vertex at correct depth 2, total reconstructed face area <1.9 square units. Prior exact-translation case and three-camera fixture remain covered. The overlap rule is conservative but still order dependent and may leave gaps or overlapping margins; not a general watertight extractor or a guarantee of manifoldness on arbitrary geometry. Tests include same-position opposing normals and separated parallel sheets (both preserved). Unit suite: 9/9 Python.

Wave 7 stale-attribute correction: a grant callback that changed vertex colors after cap calculation previously allowed an obsolete copy to proceed to placement. Both the winding and hole copy actions now re-read all supported attribute arrays (including absence/presence and length) and material parameters and re-run the protected-source validation before insertion. TDD `node --test tests/gap14-reconstruct.test.mjs tests/gap14-geometry.test.mjs`: 28/28 passed; changing colors, adding UVs to a cap source, and changing UVs on a winding source during authorization all reject without placement or insertion.

## Revision 6 — bounded observed TSDF + known metric landmark registration

Calibrated rectified stereo supports observed depth band integration into an
explicit bounded world grid (8–48 samples per axis, four groups, 350k vertex
and 500k triangle output caps). Confidence-weighted TSDF zero crossings use a
consistent tetrahedral split and shared edge intersections. Unobserved cells
are never extrapolated. The original two-depth synthetic test recovers Z=-1/-2
exactly, 3,750 vertices, 7,136 triangles, camera-facing winding, 360 boundary
edges, no nonmanifold edges and 9.3% observed grid. An actual editor two-group
fixture yielded 3,969 vertices, 7,688 triangles, 248 boundary edges and no
nonmanifold edges, 37.5% observed grid. Open boundaries are intentional.

A bounded deterministic consensus over noncollinear triples and proper rigid
Kabsch refinement fits supplied 3D camera/world landmarks (4–24 pairs, >=75%
inliers). Rejects duplicates, degeneracy, reflection/scale mismatch and gross
outliers. Synthetic .31 rad rotation recovered to <1e-9 with 11/12 inliers;
actual editor form used 4/5 after a gross outlier, RMS 0.00000. Input geometry,
world bounds, optional second-group pose and truncation exposed in actual
mobile-size Chromium and typed MCP. Both earlier calibrated surface and TSDF
workflows were tested. SfM from ordinary image pixels, intrinsic estimation,
unobserved hidden geometry and arbitrary watertight output remain unverified.

```sh
python tests/gap14-camera-registration.py
python tests/gap14-stereo.py
node --test tests/gap14-stereo.test.mjs tests/gap14-reconstruct.test.mjs
CHROMIUM=/tmp/chromium node tests/gap14-stereo-browser.mjs
```

## Fifth swarm: calibrated pixel PnP, anchored matching and mesh repair

Provider revision 8 accepts 8–32 noncoplanar known metric world landmarks and
their calibrated image pixels. Normalized DLT, bounded six-point consensus,
cheirality and SE(3) reprojection refinement reject outliers. Known rotated
camera recovered within 1e-6; 20/22 inliers. Optional local 9×9
zero-mean normalized correlation with ±4–64 px search, peak uniqueness,
texture checks and reciprocal matching finds 2D target correspondences
from supplied reference image/world anchors. Real Chromium form matched
16/16 anchors at reported RMS 0.00000 px and retained observed TSDF
248 boundary edges / 38% coverage. Repeated tiles, blank occlusion, invalid
bounds/radius and malformed input reject. Multiple supplied camera images and
metric anchors are necessary. Intrinsic calibration and unrestricted
feature-based SfM remain open (G14.09/10).

G14.16 software integration verified for explicitly supported bounded static
meshes: duplicate and degenerate removal, winding, planar and mildly warped
simple hole caps (<=3% rim diameter warp, complete signed projection/topology
diagnostics), and removal of a user-identified unwanted intersecting closed
shell. Actual mobile Chromium repaired 8-vertex warped mesh 10→12 triangles,
4→0 boundary edges with original colors and positions. Explicit shell removal
on a detached copy reduced two shells/8 triangles/3 intersection pairs to
one shell/4 triangles/0 pairs; original intact, native undo/redo. No arbitrary
connected-surface Boolean repair, strongly warped rims, nonmanifold,
textured or rigged mesh repair certified. No production parity claim.

G14.17 aligned limb flow preserves native longitudinal/circumferential edges
using a specified axis, accepts complete quad pairing only. Actual 8-sided
5-ring tube generated 32 editable quads from 64 triangles, 40 retained
vertices and 72 protected edges; not arbitrary anatomical retopology.

Reproduce:
```sh
python tests/gap14-camera-pnp.py
python tests/gap14-camera-registration.py
python tests/gap14-stereo.py
node --test tests/gap14-stereo.test.mjs tests/gap14-reconstruct.test.mjs tests/gap14-geometry.test.mjs
CHROMIUM=/tmp/chromium node tests/gap14-stereo-browser.mjs
CHROMIUM=/tmp/chromium node tests/gap14-warped-hole-browser.mjs
CHROMIUM=/tmp/chromium node tests/gap14-intersection-cleanup-browser.mjs
CHROMIUM=/tmp/chromium node tests/gap14-auto-flow-browser.mjs
```

## Sixth swarm: measured-target intrinsic calibration (G14.09), hull topology and quad remesh (G14.17)

Revision 9 jointly estimates focal lengths fx/fy, principal point cx/cy and
proper rigid pose from noncoplanar measured metric world/pixel calibration
target pairs. Normalized projective DLT, bounded deterministic six-point
consensus, positive-depth checks and 10-DOF reprojection refinement; at
least 10 and 75% inliers. Synthetic unequal focal lengths 280/260 and
principal point 150/115 recovered with 24/26 inliers, focal/principal error
<1e-4 and pose <1e-5, held-out targets <1e-5px. Mirrored/behind-camera,
planar and out-of-frame target inputs reject. Wrong initial intrinsics are
not required for the solve. Actual calibrated stereo editor form recovered
120/120/48/32 with 19/20 inliers and reported RMS 0.00000px; model retains
38% observed grid and 248 intentionally open boundary edges. Together with
previous multi-image ingestion, anchored automatic patch matches and known
pose registration, supported metric calibration workflow meets the core
G14.09 software requirement. This is not anonymous photo SfM or a lens
distortion/skew calibration model.

Visual hull provider revision 2 adds closed-edge diagnostic counts. Six
orthographic synthetic sphere masks agree 100%, zero boundary, nonmanifold
or winding edges. Actual Chromium front/right fixture 2,334 vertices /
4,664 triangles, 100% silhouettes and zero boundary/nonmanifold/winding;
editable mesh, UV bake/export and undo passed. These checks are not proof
of vertex manifoldness or hidden shape. Analytic dense TSDF sphere with
six cameras had median radial error <.02 and zero nonmanifold edges, but
2,426 open boundary edges. General dense watertight reconstruction
(G14.10) stays open; no fake surface caps.

G14.17 software verification includes existing-edge guided aligned limb
retopo and new native closed static surface-fit voxel quad remesh. Actual
sphere 1,214 editable quads / 2,428 render triangles with >=.90 sampled
silhouette (full intersection scan not covered above 2k faces), torus
576 source tris → 380 editable quads / 760 render tris, 380 points, full
intersection scan zero, zero degenerate, boundary, winding/nonmanifold
edges, IoU .9449/.9501/.9506 and equivalent projected-area measurements;
hole retained. Source unchanged with stale snapshot refusal. Unsupported
authored UV/color/rig input rejects rather than losing data. Arbitrary
anatomical edge flow and production retopology quality not certified.

```sh
python tests/gap14-camera-intrinsics.py
python tests/gap14-tsdf-closed.py
python tests/gap14-reconstruction.py
CHROMIUM=/tmp/chromium node tests/gap14-stereo-browser.mjs
CHROMIUM=/tmp/chromium node tests/gap14-reconstruction-browser.mjs
CHROMIUM=/tmp/chromium node tests/gap14-verified-voxel-browser.mjs
CHROMIUM=/tmp/chromium node tests/gap14-verified-voxel-torus-browser.mjs
```

## Seventh swarm: measured-depth closed surface (G14.10)

Provider revision 10 integrates valid observed free space ahead of measured
depth and confidence-weighted narrow-band signed distance near the surface;
conservative bilinear sampling across known valid depths, fully observed
tetra cells only, no caps behind occlusion or unknown nodes. Optional
measured-depth input accepts eight calibrated 16-bit depth PNG observations
with explicit metric scale, camera pose/intrinsics and optional aligned
color. Zero means unknown; 8-bit, all-zero, repeated attachments and zero
scale reject. Explicit local HTTP upload and native load/insert workflow
through typed ai_stereo_submit depthViews and volume integration option.

Actual mobile editor eight independent synthetic depth observations
quantized .0001 units: **8,018 vertices, 16,032 triangles**, median radial
error .001067969 scene units, zero boundary, nonmanifold and inconsistent
winding edges, 55.37% measured free-space fraction. Closed-edge consistent
sphere observed from multiple calibrated directions; no unobserved
hidden shape filled. Analytic 32³ radius .5 sphere median error <.005.
Half-frame unknown and sparse RGB stereo remain open, no arbitrary
hidden/concave watertight guarantee. Supported dense metric reconstruction,
fusion, editable extraction and scale calibration meet core software scope.
General RGB photo reconstruction and arbitrary scene-complete accuracy
remain documented limitations.

```sh
python tests/gap14-tsdf-closed.py
python tests/gap14-stereo.py
node --test tests/gap14-stereo.test.mjs tests/gap14-reconstruct.test.mjs
CHROMIUM=/tmp/chromium node tests/gap14-stereo-browser.mjs
```
