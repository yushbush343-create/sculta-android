# Gap 5 Worker Notes — `deform` (`gap5-deform`)

Owned phases: **G5.14**, **G5.12**, **G5.10**, **G5.13**, **G5.11**.
Shared contract: `app/src/main/assets/js/rig-contract.mjs` (read-only).

## `node --check` targets added

- `app/src/main/assets/js/rig-validate.mjs`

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
