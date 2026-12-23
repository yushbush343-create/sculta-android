# Blender-to-Rust integration research

## Intake gate

Pin source and fixture versions. First reproduce the limitation in the live editor. Inventory the data and dependencies crossing the candidate boundary, including licenses. Choose independent implementation, a file-level port, or FFI only after identifying the simplest integration route. Never treat translation or FFI as a license exemption. Record redistribution obligations and get owner approval before changing Sculta's licensing. Do not bring in third-party assets or model data without separate provenance. The [machine-readable register](blender-porting.json) tracks candidates, not imported components.

Sculta Android has a GPLv3 LICENSE; THIRD_PARTY_NOTICES identifies the packaged Sculta engine as GPL-3.0-or-later. The pinned Android Rust workspace also declares GPL-3.0-or-later. The Blender files reviewed below declare GPL-2.0-or-later. No source or dependency has been copied; a direct reuse proposal still needs a complete file/dependency review and a corresponding-source and notices plan. See the [GNU license FAQ](https://www.gnu.org/licenses/gpl-faq.html#AllCompatibility) for version compatibility context.

## Phase 3 candidate review

Blender reference revision: [ce57101c31525613f70da3cd7d652ff7e63460c4](https://github.com/blender/blender/commit/ce57101c31525613f70da3cd7d652ff7e63460c4). Include review below covers direct dependencies only. A full transitive-license inventory is a prerequisite if a candidate is selected for reuse.

| Candidate | Direct dependencies and route | Acceptance check |
| --- | --- | --- |
| `blenkernel/intern/mesh_fair.cc` | BKE mesh, BLI geometry and containers, Eigen C API. Prefer an independent, bounded CPU kernel with fixed landmarks if measured facial residuals justify smoothing. Don't link Blender or add a solver for a generator defect. | Same inputs in both implementations; retain exact pins, topology, skin weights and morph correspondence; check nonadjacent intersections, bend/blink poses and memory. |
| `blenkernel/intern/mesh_validate.cc`, `geometry/intern/mesh_merge_verts.cc` | BKE mesh/attribute/deform, DNA, dependency graph, BLI array/KD tree/task, logging and fmt. Reuse Sculta's validation; no automatic welding of rigged topology before an attribute-safe mapping is proven. | Reject duplicate/inverted/degenerate faces and accidental boundaries without silently changing rig indexes. |
| `geometry/intern/uv_parametrizer.cc`, `uv_pack.cc` | BLI hull, polyfill, math and packing; Eigen and optional SLIM for parameterization; MEM and BKE global for packing. Measure against existing skin atlas before adding a solver; prefer a narrow original parameterization kernel. | Six presets and extremes: overlaps, area, stretch, density, seams, unchanged welded edit topology, exact GLB/FBX corner correspondence. |
| `blenkernel/intern/subdiv_eval.cc` | BKE mesh/attribute, BLI task, guarded allocation, OpenSubdiv evaluator/topology C APIs. Compare a Rust refinement stencil with independent Blender/OpenSubdiv results before considering a C++ bridge. Preserve the existing static-rest workflow. | Weighted positions, morph offsets, seams and materials refine consistently; verify posed surfaces, history and saved projects with a hard memory limit. |

The Android editor currently generates characters in JavaScript; Kotlin WebView and bridge handle native file workflows, and the relay/MCP calls editor workflows. The shared Rust engine is a separate repository pinned by `scripts/prepare-engine.sh`, exposed through the WASM C ABI. This task authorizes writes only to Android's `gap3`, not the engine repository. Candidate Rust work must have an approved integration path that can be built from this branch before replacing editor behavior. C2Rust targets C, not a drop-in translator for these C++ files; CXX/bindgen/autocxx wouldn't isolate Blender types, runtime dependencies or GPL obligations.

### First narrow fix: crown geometry, not a mesh-fairing port

At Android base `0025931dc864d5f25960b9c8459222e72e1153cc`, the entire last ring lies at maximum head height and a rim vertex owns a long diagonal fan. That geometry causes biased refinement and a visible crown corner. Fix the generator locally with a symmetric rounded end and centered apex. Keep the face grid below the upper scalp intact, share the scalp profile with grooming, retain height, and do not regenerate old saves. No solver, worker, GPU pass, or JS-to-WASM copies are needed for this change; re-measure subdivision counts and check topology before considering generic Rust fairing.

### Refined rig verification before integration

The branch now has a headless original Sculta reference for subdividing skin weights: reuse the live Loop position stencil one joint at a time, then pack four influences at the final level. It is not Blender Catmull–Clark, does not use OpenSubdiv, and does not change editor geometry or the WASM boundary. Measure dense-versus-packed deformation error and keep the workflow disabled until justified. See the reproducible FBX and 17-bone Blender check in the Gap 3 roadmap.

The dense rig audit separates subdivision from weight packing. On the default detailed fixture, four slots produced 35.76 mm of peak shoulder error; eight slots matched the dense reference but double the skin buffers and are not supported by the current editor/export path. Advance the four-slot quality gate or design an explicitly interoperable second weight set before wiring a Rust refinement path. No external source or new dependencies were used.

The same offline dense comparison now covers 96 poses across the six templates. Truncation reaches 47.62 mm in the heavy shoulder and over 40 mm in both compound reaches. Do not enable four-slot refinement from the default character alone, or equate eight-slot numerical parity with verified renderer and file-format support.

Sculta now refuses unsupported additional GLB joint/weight sets instead of silently rendering altered animation. This is a format boundary, not an eight-weight integration. Fitting only the existing four chosen joints reduced typical error but did not reduce the 47.62 mm peak; the next experiment must change the candidate joint set or preserve both weight sets end to end.

The offline pose-aware fit measures a path under the four-weight limit without importing Blender source. Re-selecting joints as well as refitting weights reduced peak held-out error from 47.62 mm to 20.24 mm, with regressions in six poses. Do not ship the exhaustive reference as a runtime port or treat it as visual approval.

The headless refined GLB fixture now proves that two weight sets can survive the existing exporter and independent Blender import. It does not prove Sculta's importer, skinning shaders, pose diagnostics or project persistence support them. Leave the live editor guard until those paths are verified together.

Binary FBX now has an original Sculta path for fully validated two-set weight data, using the existing cluster representation. It is exercised by an offline fixture only; no extra runtime dependency or permission to enable higher-influence editor imports is implied.

The consolidated base-mesh gate uses Sculta's existing half-edge validation rather than bringing in Blender's validation or weld implementation. It requires a single welded surface and the exact intended eyelid and mouth openings. The independent Blender BVH check remains a separate verification step.

Atlas packing now compares three bounded orderings using the existing in-house box packer. This modestly improves area on the six fixtures without moving seam ownership or introducing Blender, Eigen, or SLIM dependencies. It is not a parameterization change.

The closed-lid depth taper uses the existing welded support-row IDs and leaves the fitted closing line unchanged. It does not use Blender shape-key code or a new runtime dependency. The area and visible eye-clearance checks stay independent of the depth regression.

Character atlas projection now suppresses isolated axis switches using indexed adjacency and a conservative projected-area threshold. It uses original Sculta code and does not add a parameterization library. Existing overlap and exported GLB/FBX verification remain the acceptance gates.

The closed-lid closing curve averages the upper and lower rest rim depth at each X using original Sculta code. It imports no Blender source and adds no dependency; Blender 5.3.1 (`bpy`) was used only to re-measure the folds independently.

The mouth transition diagonal relaxation is an original Delaunay edge-flip pass over Sculta's own triangles; it imports no Blender source. Blender 5.3.1 (`bpy`) only re-measured the folds independently.

### Licensing and build audit, 2026-12-21

Sculta Android is GPL-3.0-or-later (`LICENSE`, `THIRD_PARTY_NOTICES.md`); the reviewed Blender files are GPL-2.0-or-later, which can be redistributed under GPLv3. A file-level translation would therefore not require changing Sculta's license, but it must keep Blender's copyright notices, record revision and paths, and ship source under the GPL. Each candidate's transitive dependencies (for example Eigen, MPL-2.0; OpenSubdiv, Apache-2.0) still need their own check before reuse. No Blender source has been copied.

The pinned Rust fork (`sculta-androidrust` at `00e82449f6bc806a746f0d839e329c84250fed1c`) now builds here with `scripts/prepare-engine.sh` (wasm-release, 1,687,683-byte `sculta.wasm`, SHA-256 `ffbb284c7a8acf284ce5f1dc8f138523832a18c09ad1aba6bf4740c8abeb800b`). `npm run check` passed 1,056/1,056 with zero skips against it at `be2993b`. Changing the Rust fork itself is outside this branch's repository scope until the owner approves.

Fairing experiment: smoothing the blink displacement with uniform-Laplacian fairing (rim and outer grid fixed) made the closed lid worse, not better; see the `gap3-fairing` manifest entry. The current area-preserving lid motion stays.

### Joint deformation, 2026-12-21 (`gap3-joint-deformation`)

Blender's armature "Preserve Volume" (`armature_deform.cc`) and Corrective Smooth (`MOD_correctivesmooth.cc`) at `7f422d1ccdcf2aeb5d788bf551621971a39a131a` were read as references only. Neither result can travel in GLB or FBX, which carry linear skinning and morph weights, and both need BKE/DNA. Sculta instead bakes an independent geometric target (slice bend plus a contact layer at the bisector plane) into 24 morph targets per elbow and knee, written in JavaScript. A Delta Mush prototype was rejected: on 12-sided rings 30–80 mm apart it moved the bend region away from the joint. Nothing was imported, so no license change, notice or transitive audit applies. Candidates and licenses: [gap3-joint-research.md](gap3-joint-research.md).
