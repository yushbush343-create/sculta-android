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
