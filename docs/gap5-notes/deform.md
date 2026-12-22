# Gap 5 Worker Notes — `deform` (`gap5-deform`)

Owned phases: **G5.14**, **G5.12**, **G5.10**, **G5.13**, **G5.11**.
Shared contract: `app/src/main/assets/js/rig-contract.mjs` (read-only).

## `node --check` targets added

- `app/src/main/assets/js/rig-validate.mjs`
- `app/src/main/assets/js/retarget.mjs`
- `app/src/main/assets/js/deform-correctives.mjs`

---

## G5.14 — Rig validation and reversible repairs

### Free / Open-Source Alternatives Researched

| Source | Version / Ref | License | Commercial Roblox Export OK? | Comparison vs. Sculta |
|---|---|---|---|---|
| [KhronosGroup/glTF-Validator](https://github.com/KhronosGroup/glTF-Validator) | `2.0.0-dev.3.10` (Dart/JS/CLI) | Apache-2.0 | Yes | Validates glTF/GLB binary schema, `ACCESSOR_INVALID_IBM`, non-unit quaternions, `NODE_SKIN_NO_SCENE`, and `MESH_PRIMITIVE_JOINTS_WEIGHTS_MISMATCH`. Does **not** validate authoring hierarchies before export, constraint cycles, or emit pure reversible repairs. |
| [ozz-animation](https://github.com/guillaumeblanc/ozz-animation) | `0.17.0` (`744eb9d`) | MIT | Yes (check `LICENSE` text in repo; GitHub API flags `NOASSERTION`) | `SkeletonBuilder` enforces single-tree acyclic hierarchy, joint naming, and offline validation for C++ SoA runtime archives. No JS/WebView runtime repair suggestions or Roblox target profiles. |
| [Godot Engine (`Skeleton3D` / `Skin`)](https://github.com/godotengine/godot) | `4.8-stable` (Dec 2026) | MIT | Yes | Runtime bone parent checks, inverse-bind/rest-pose storage, and retarget/modifier validation inside C++ engine. Tightly coupled to Godot scene tree; no standalone pure `(doc) => newDoc` repair API. |
| [Blender](https://github.com/blender/blender) | 4.3+ / 5.x LTS | GPL-3.0-or-later | Exported assets OK; GPL code not embedded in app | Rich armature editing and FBX/glTF exporters, but desktop GPL runtime cannot be bundled inside Sculta Android. Useful as independent desktop verification target. |

### Comparison vs. Existing Sculta Code (`preflight.mjs`)

- Existing `preflight.mjs` validates live `THREE.SkinnedMesh` scenes just before export (triangles, UV bounds, 4-slot weights, root offset, frozen transforms) and returns string arrays (`errors`, `warnings`) with **no machine-readable issue codes, no reversible repairs, no constraint-cycle detection, no track sorting/deduping repairs, no >4-slot simultaneous normalization repair, and no pose-deformation scan**.
- New `rig-validate.mjs` operates directly on pure document snapshots (`{ rig, mesh, binding, extension, tracks, inverseBindMatrices }`), emits contract `makeIssue` objects with pure `repair: { id, label, apply(doc) }` functions, supports `previewRepair` / `applyRepair` / `applyAllSafeRepairs`, checks constraint dependency cycles, checks inverse-bind matrix drift, checks excessive deformation on posed frames, and enforces target profiles (`generic`, `glb`, `roblox`, `r15`, `fbx`, `binaryfbx`).
- Existing `preflight.mjs` remains unchanged and passing for G5.14; target-profile alignment with `preflight.mjs` will be done during G5.13.

### Verification Evidence (G5.14)

- Test suite: `tests/gap5-deform-validate.test.mjs` (**10/10 passing**).
- Coverage: all 10 Gap 5 procedural fixtures, multi-root wrap repair, duplicate IDs, self-parent, missing parent, hierarchy cycle, non-unit/zero quaternion, zero/NaN scale, inverse-bind mismatch, >4-influence simultaneous collapse+normalize, OOB/negative/NaN/unassigned weights, broken/duplicate/unsorted tracks, constraint dependency cycles, 150° tentacle bend deformation report, Roblox root offset & root-weight transfer, `project-core.mjs` v5 round-trip + v4 legacy migration, 200 seeded randomized corrupted-doc convergence fuzz cases, malformed input guards.
- Pure snapshot-safety verified on both `applyRepair` and `buildDocSnapshot`/`restoreDocSnapshot`.

---

## G5.12 — Animation retargeting

### Free / Open-Source Alternatives Researched

| Source | Version / Ref | License | Commercial Roblox Export OK? | Comparison vs. Sculta |
|---|---|---|---|---|
| [Godot Engine (`SkeletonProfile` / `BoneMap`)](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/retargeting_3d_skeletons.html) | `4.8-stable` (Dec 2026) | MIT | Yes | Canonical bone-rest conjugation prevents cross-DCC rotation drift (Blender vs Maya). Tightly coupled to Godot editor scene importer; no standalone JS API. |
| [ozz-animation](https://github.com/guillaumeblanc/ozz-animation) | `0.17.0` (`744eb9d`) | MIT | Yes | Adds `MotionExtraction` and `MotionBlendingJob` (root motion extraction/blending) plus model-space rest-pose utilities. C++ runtime archives only; no automatic alias/landmark bone mapper. |
| [Three.js (`SkeletonUtils`)](https://github.com/mrdoob/three.js) | `0.180.0` | MIT | Yes | Provides `retarget` / `retargetClip` for `THREE.SkinnedMesh`, but `examples/jsm/utils/SkeletonUtils.js` is not vendored in Sculta's Android assets to keep APK slim. |
| [Unity Mecanim Root Motion spec](https://docs.unity3d.com/560/Documentation/Manual/RootMotion.html) | Reference docs | Proprietary (concept only) | N/A | Standardizes `Bake Into Pose` (in-place XZ lock) vs root-scaled trajectory policies adopted in Sculta `retarget.mjs`. |

### Implementation & Verification Evidence (G5.12)

- Module: `app/src/main/assets/js/retarget.mjs` (pure world-space delta conjugation `ΔR = R_s,pose^w · inv(R_s,rest^w)`, `R_t,pose^w = ΔR · R_t,rest^w`).
- Multi-stage mapping: explicit override → exact stable ID → lowercase name → canonical anatomical alias + numbered appendage chain (`tailN`, `wingN`, `segN`, digits) → normalized landmark proximity fallback.
- Root policies: `scaled`, `inPlace`, `preserveSource`, `none`; optional `lockFloorY` anti-sink clamp.
- Test suite: `tests/gap5-deform-retarget.test.mjs` (**5/5 passing**). Verified exact rest-pose preservation under rotated rest orientations, source clip immutability, root policies, missing intermediate bones, appendage chains, endpoint/foot-sliding preview metrics, and live-vs-baked comparison (`maxAngleDeg < 1.5°`, `maxPosError < 0.02`).

---

## G5.10 — Corrective deformation and volume-preserving skinning

### Free / Open-Source Alternatives Researched

| Source | Version / Ref | License | Commercial Roblox Export OK? | Comparison vs. Sculta |
|---|---|---|---|---|
| [Dual Quaternion Skinning (Kavan et al.)](https://www.researchgate.net/publication/231181130_Geometric_skinning_with_approximate_dual_quaternion_blending) | SIGGRAPH / TOG 2008 | Academic algorithm (clean-room impl) | Preview/bake OK (Roblox uses LBS runtime) | Eliminates LBS candy-wrapper collapse on twists; can bulge on extreme bends (addressed via hybrid LBS/DQS blend). |
| [Optimized Centers of Rotation (Le & Hodgins)](https://studios.disneyresearch.com/wp-content/uploads/2020/04/Real-time-Skeletal-Skinning-with-Optimized-Centers-of-Rotation.pdf) | TOG 2016 | Academic paper | Preview/bake OK | Precomputes per-vertex CoR from skin weights; also notes adding half-angle twist helper bones matches standard LBS exporters without modifying shader pipelines. |
| [Blender Armature Preserve Volume / Corrective Smooth](https://github.com/blender/blender) | 4.3+ / 5.x LTS | GPL-3.0-or-later | Exported assets OK; GPL code not embedded | Desktop DQS + Laplacian corrective smooth; cannot run inside Sculta Android APK. |
| [Sculta `skinned-pose-diagnostic.mjs` / `limb.mjs`](../../app/src/main/assets/js/skinned-pose-diagnostic.mjs) | Gap 2 base | Repo license | Yes | Existing code checks edge stretch/compression and collapsed faces on `THREE.SkinnedMesh` LBS only; no DQS evaluator, signed volume ratio, or generic half-angle follower generator. |

### Multi-Angle Deformation Benchmark (`deform-correctives.mjs`, 12×12 capped cylinder limb)

| Motion | Angle | LBS Vol | LBS Stretch | LBS Thick | LBS Inv | DQS Vol | DQS Stretch | DQS Thick | DQS Inv | Hybrid (0.5) Vol |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Bend (X) | 60° | 0.956 | 1.417 | 0.933 | 0 | 0.996 | 1.350 | 1.000 | 0 | 0.976 |
| Bend (X) | 90° | 0.912 | 1.614 | 0.859 | 0 | 0.991 | 1.534 | 0.999 | 4 | 0.949 |
| Bend (X) | 120° | 0.868 | 1.747 | 0.772 | 18 | 0.985 | 1.699 | 0.999 | 18 | 0.920 |
| Bend (X) | 130° | 0.855 | 1.774 | 0.743 | 49 | 0.982 | 1.747 | 0.998 | 48 | 0.910 |
| Bend (X) | 150° | 0.836 | 1.798 | 0.692 | 60 | 0.976 | 1.840 | 0.998 | 57 | 0.892 |
| Twist (Y) | 60° | 0.923 | — | 0.882 | — | 1.005 | — | 1.000 | — | 0.963 |
| Twist (Y) | 90° | 0.841 | — | 0.745 | — | 1.006 | — | 1.000 | — | 0.918 |
| Twist (Y) | 120° | 0.756 | — | 0.577 | — | 1.005 | — | 1.000 | — | 0.865 |
| Twist (Y) | 130° | 0.732 | — | 0.519 | — | 1.005 | — | 1.000 | — | 0.848 |
| Twist (Y) | 150° | 0.693 | — | 0.413 | — | 1.003 | — | 1.000 | — | 0.815 |

### Verification Evidence (G5.10)

- Test suite: `tests/gap5-deform-correctives.test.mjs` (**5/5 passing**).
- Pure half-angle follower bone (`addHalfAngleFollower`) persists in `extension.correctives` (validated by `validateRigExtension`) and bakes directly to standard skeletal tracks (`bakeCorrectiveTracks`) for glTF/FBX/Roblox export without a competing exporter.
