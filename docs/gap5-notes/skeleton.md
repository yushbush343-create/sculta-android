# Gap 5 Skeleton Worker Notes (`gap5-skeleton`)

Worktree: `/home/antigravity/yushbush343-create/sculta-gap5-skeleton`  
Branch: `gap5-skeleton` (local commits only; coordinator merges into `gap5`).

## Owned phases

- **G5.04** — Custom skeleton generation (`skeleton-edit.mjs`)
- **G5.05** — Multi-limb and appendage rigging (planned)
- **G5.09** — Bone constraints and joint limits (planned)
- **G5.08** — Inverse and forward kinematics (planned)

## New `node --check` targets

- `app/src/main/assets/js/skeleton-edit.mjs`

*(Additional modules `constraints.mjs`, `ik-solvers.mjs`, `rig-skeleton-panel.mjs` will be added here as completed.)*

## G5.04 — Custom skeleton generation

### Free / OSS alternatives researched

| Source | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Comparison vs Existing Sculta |
|---|---|---|---|---|
| [Blender](https://github.com/blender/blender) | 5.2 LTS / 5.3.x | GPL-2.0-or-later (repo mirror GPL-3.0-or-later) | Output assets OK; code cannot be embedded into non-GPL apps | Full Edit/Pose bone separation, `.L`/`.R` mirror symmetry, constraint stack, rest-pose apply. Reference only due to GPL and desktop footprint. |
| [ozz-animation](https://github.com/guillaumeblanc/ozz-animation) | 0.15.0 (0.16.0 dev) | MIT | Yes | Separates mutable offline `RawSkeleton` from immutable depth-first runtime `Skeleton` with parent-index array and separate rest/bind pose semantics. Good architectural model; Sculta uses pure JS snapshots instead of C++ SoA buffers. |
| [Three.js](https://github.com/mrdoob/three.js) | 0.180.0 (vendored) | MIT | Yes | Already drives Sculta's editor renderer (`Skeleton`, `Bone`, `SkinnedMesh`, `boneInverses`). Lacks pure immutable undo-safe bone editing ops, mirroring, animation retarget-delta on rest edits, and constraint cleanup. |
| [Godot Engine](https://github.com/godotengine/godot) | 4.3–4.4+ | MIT | Yes | `Skeleton3D` stores rest pose separately from pose transforms; `SkeletonModifier3D` replaces the removed 4.0 `SkeletonModificationStack3D`. Useful design reference for rest/pose separation and modifier evaluation order. |
| [Pinocchio](https://github.com/stack-of-tasks/pinocchio) | 4.1.0 | BSD-2-Clause | Yes | High-precision articulated kinematics, closed-loop constraints, and analytical Jacobians in C++/Python. Too heavy to embed directly on Android WebView; Sculta adopts its column-major/frame-composition rigor in pure JS. |

### Comparison against existing Sculta code

- Existing `rigging-core.mjs` only validates and creates rigs (`createRig`), normalizes weights (`normalizeSkinWeights`), validates/samples bone tracks, and builds linear vertical chains (`createVerticalRig`). It had no pure bone CRUD, reparenting with world-pose preservation, duplication, YZ-plane mirroring, attachment points, rest-pose editing with animation delta preservation, or bone-deletion weight/extension cleanup.
- `skeleton-edit.mjs` layers pure `(doc, args) => Result(newDoc)` operations on top of `rigging-core.mjs` and `rig-contract.mjs` without altering `rigging-core.mjs` (avoiding merge conflicts with `gap3`).
- The 256-bone bound (`RIG_CONVENTIONS.internalMaxBones`) is enforced strictly as an **internal app bound**, explicitly noted in error messages as *not* a Roblox platform limit.

### Key design decisions

- Pure snapshot-safe document shape: `{ rig, tracks, extension, binding }` with `okResult(newDoc, issues)` / `failResult(issues)`. Input docs and typed arrays are never mutated.
- Proper-rotation YZ mirroring: `mirrorPointX([x,y,z]) = [-x,y,z]`, `mirrorQuatYZ([x,y,z,w]) = [x,-y,-z,w]` (positive determinant, no negative scales). Mirror root uses world-space reflection then localizes into target parent frame so rotated centerline parents stay exact; descendants use exact local reflection (diagonal reflection commutes with diagonal scales).
- `reparentBone` preserves world rest matrices and remaps bone keyframes by sampling both old and new parents at each keyframe time `t`.
- `deleteBone` supports `'reparent-children'`, `'delete-subtree'`, and `'fail'`; protects root bone; cleans `boneMeta`, `constraints`, `faceRig`, and `correctives`; and remaps removed bone weights to surviving parent ancestors normalized across all slots simultaneously.
- `setRestPose` supports `preserveChildrenWorld` and `animationPolicy: 'keep-local' | 'retarget-delta'` using exact matrix delta compensation (`oldRest^-1 * newRest`).
- `exportSkeletonSnapshot` outputs `project-core.mjs` v5-compatible `{ bones, tracks, extension }` plus `worldRest`, `inverseBind`, and resolved `attachments`.

### Verification & open items

- Unit/fuzz tests: `tests/gap5-skeleton-edit.test.mjs` (13/13 passing, including 500-op seeded randomized fuzz, `project-core.mjs` v5 round-trip, legacy v4 migration, and all 10 Gap 5 procedural archetypes).
- Open items: UI panel & MCP wiring (`rig-skeleton-panel.mjs`), live Three.js viewport editing bridge, multi-limb/appendage strategies (G5.05), 10-type constraint solver (G5.09), enhanced IK/FK solvers (G5.08).
