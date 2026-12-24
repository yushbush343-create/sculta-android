# Gap 14 reconstruction and geometry verification

## Supported workflow

Configure an authenticated local CPU worker with NumPy and Pillow. Select one to six centered orthographic transparent foreground masks (or images with explicitly keyed background color). Every reference must span the same physical bounding box: front +Z, rear −Z, right +X, left −X, top +Y, bottom −Y. Explicit X/Y/Z calibration and 8–48 grid resolution control scale. No automatic image registration or learned depth. A single silhouette produces a depth extrusion based on the entered dimensions, not inferred backside shape. With multiple views, each voxel must meet every supplied mask. Inconsistent masks may cause an empty shape or low intersection-over-union (IoU), and the editor says so.

First-visible voxel faces contribute area-weighted linear vertex colors. Unobserved faces have neutral colors; the confidence report is adjacent observed surface fraction, **not a probability of geometric accuracy**. The editor can preview the observation map (green observed, red unseen) and revise references, dimensions, or resolution before insertion. The imported mesh is a real indexed object; native UV atlas baking (not learned texture generation or photometric seam optimization) splits UV seams without moving positions and writes a base-color texture. Native compatible triangle pairing can make a separate editable quad copy only when all render triangles pair without crossing seams or material regions; it is not a replacement for anatomical retopology. Diagnostics include disconnected vertex fans, duplicate or degenerate triangles, nonmanifold or boundary edges, winding, isolated vertices, components, invalid normals, and bounded intersection scans (up to 2,000 triangles; excludes triangles sharing a vertex). Conservative repair never fills holes, removes shell intersections, or modifies rig data.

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

Arbitrary photo reconstruction, learned depth and image inference, automatic registration, dense photometric fusion, texture seam correction and material consistency, hole repair, arbitrary edge-flow retopology, LOD generation and deformation validation remain open. Physical Android and independent Studio import also remain unverified.
