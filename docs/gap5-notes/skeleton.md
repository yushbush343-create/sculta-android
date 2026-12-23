# Gap 5 Skeleton Worker Notes (`gap5-skeleton`)

Worktree: `/home/antigravity/yushbush343-create/sculta-gap5-skeleton`  
Branch: `gap5-skeleton` (local commits only; coordinator merges into `gap5`).

## Owned phases

- **G5.04** — Custom skeleton generation (`skeleton-edit.mjs`, committed `1fbc4db`)
- **G5.05** — Multi-limb and appendage rigging (`skeleton-edit.mjs`: `APPENDAGE_KINDS`, `resolveMultiRoot`, `addAppendage`, `computeAppendageSolveOrder`)
- **G5.09** — Bone constraints and joint limits (`constraints.mjs`, committed `bdc9e4b`)
- **G5.08** — Inverse and forward kinematics (`ik-solvers.mjs`, committed `bdc9e4b`)
- **UI/MCP Panel** — `rig-skeleton-panel.mjs` (`SKELETON_MCP_TOOLS` + `registerSkeletonPanel`)

## New `node --check` targets

- `app/src/main/assets/js/skeleton-edit.mjs`
- `app/src/main/assets/js/ik-solvers.mjs`
- `app/src/main/assets/js/constraints.mjs`
- `app/src/main/assets/js/rig-skeleton-panel.mjs`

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

## G5.08 — Inverse and forward kinematics (`ik-solvers.mjs`)

### Free / OSS alternatives researched

| Source | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Comparison vs Existing Sculta |
|---|---|---|---|---|
| [Aristidou & Lasenby FABRIK](https://arxiv.org/abs/1108.0574) (paper / Caliko ref) | 2011 / 2016 model constraints | Academic algorithm (MIT impls available) | Yes | Fast iterative convergence, avoids matrix inversions, robust near singularities. Existing `ik.mjs` already implements unconstrained FABRIK with sphere-intersection fold fallback. `ik-solvers.mjs` extends it with per-joint cone constraints, `pinRoot`, reachability diagnostics, and moving-parent world-space solving. |
| [Three.js](https://github.com/mrdoob/three.js) `CCDIKSolver` | r180 (vendored omits jsm addons) | MIT | Yes | Good reference for damped Cyclic Coordinate Descent with joint min/max clamps. Because Sculta only vendors `three.core.js`/`three.module.js`, `ik-solvers.mjs` provides a zero-dependency pure JS CCD solver supporting damping, `maxStepAngle`, and cone limits. |
| [Allen Chou / Norel Swing-Twist Decomposition](https://allenchou.net/2018/05/game-math-swing-twist-interpolation-sterp/) | 2018 formula | Public math technique | Yes | Non-trigonometric projection decomposing quaternion `q = swing * twist` with explicit 180° pure-swing singularity handling. Avoids Euler gimbal artifacts in limb limits. |
| [Godot Engine](https://github.com/godotengine/godot) | 4.3–4.4+ | MIT | Yes | `SkeletonModifier3D` stack replaces the removed 4.0 `SkeletonModificationStack3D` (which suffered IK lockups in issue #69752). Guides Sculta's separation of pure FK pose evaluation from ordered IK/constraint modifiers. |

### Comparison against existing Sculta code

- Existing `ik.mjs` provides solid pure-array `solveTwoBone`, `solveChain` (FABRIK + fold fallback), `limitCone`, and 2-bone `createLimbControl`/`switchMode`. Existing signatures and tests remain untouched.
- `ik-solvers.mjs` layers: `swingTwistDecompose` + `clampSwingTwist`, `clampConeDirection`, target-space conversion (`world`/`parent`/`local`/`bone`), `solveTwoBoneIK` (with end orientation, pole continuity when collinear, and `too_far`/`too_close`/`limited` feedback), constrained `solveFABRIK`, damped `solveCCD`, `solveRigChainIK` (arbitrary moving/rotated/scaled parents), and pure pose-preserving `createIKFKSwitchState`/`switchIKFK` with `influence` slerp blending.

### Verification

- `tests/gap5-skeleton-ik.test.mjs`: 6/6 passing (swing-twist + 180° singularity, cone clamping + antiparallel, two-bone singularities/end-orientation/pole-continuity, varying-length FABRIK & CCD with cones, moving-parent rig chain + no-pop FK→IK→FK switching + tentacle FABRIK, 200 seeded random two-bone trials).

## G5.09 — Bone constraints and joint limits (`constraints.mjs`)

### Free / OSS alternatives researched

| Source | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Comparison vs Existing Sculta |
|---|---|---|---|---|
| [Blender](https://github.com/blender/blender) Bone Constraints | 5.2 LTS / 5.3.x | GPL-2.0-or-later | Output baked animations OK; GPL code not embeddable | Complete reference for Copy Transforms, Child Of (`parent`), Damped Track (`aim`), Stretch To (volume-preserving `1/sqrt(s)`), Limit Rotation (shear removal), and top-to-bottom stack ordering. |
| [Godot Engine](https://github.com/godotengine/godot) `SkeletonModifier3D` | 4.3–4.4+ | MIT | Yes | Clear ordered modifier evaluation pass with deterministic execution order across bones. |
| [Pinocchio](https://github.com/stack-of-tasks/pinocchio) | 4.1.0 | BSD-2-Clause | Yes | Reference for closed-loop/dependency graph rigor; Sculta enforces acyclic dependency graphs via Kahn's topological sort + DFS cycle extraction with clear diagnostics. |

### Comparison against existing Sculta code

- Before G5.09, Sculta had no generalized constraint evaluator (`rig-contract.mjs` defined `CONSTRAINT_TYPES` with 10 types, and `limb.mjs` handled ad-hoc twist/cone clamps only).
- `constraints.mjs` implements **all 10 contract constraint types** (`hinge`, `swingTwist`, `cone`, `rotationLimit`, `translationLimit`, `aim`, `copyTransform`, `parent`, `ik`, `stretchTo`), exact `eulerXYZFromQuat` inverse of `rig-contract.mjs`, DFS cycle detection, deterministic Kahn topological solve ordering (priority → hierarchy depth → stack index), simultaneous stacked controls, influence blending in `[0, 1]`, multi-pass option, and `bakeConstraintsToTracks` with live-vs-baked residual reporting.

### Verification

- `tests/gap5-skeleton-constraints.test.mjs`: 5/5 passing (Euler round-trip, all 10 types, stacked copy+limit with influence blend, cycle detection & topological ordering, baking + live-vs-baked parity + `project-core.mjs` v5 round-trip).

## G5.05 — Multi-limb and appendage rigging (`skeleton-edit.mjs`)

### Free / OSS alternatives researched

| Source | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Comparison vs Existing Sculta |
|---|---|---|---|---|
| [Blender Rigify](https://github.com/blender/blender/tree/main/scripts/addons_core/rigify) | Blender 4.x / 5.x bundled | GPL-2.0-or-later | Output rigs/animations OK; GPL code cannot be embedded | Modular metarig building blocks (`limbs.arm`, `limbs.leg`, `spines.basic_tail`, `skin.basic_chain`, `limbs.super_limb`) for arbitrary multi-limb creatures. Reference architecture only due to GPL/Python runtime. |
| [mGear Framework](https://github.com/mgear-dev/mgear4) | 4.x | MIT | Yes (Maya plugin; algorithms portable) | Component-based multi-limb/appendage assembly with explicit parent-before-child evaluation order and symmetry mirroring. Good blueprint for tagged appendage chains and deterministic solve stages; Maya runtime itself is not embeddable on Android. |
| [Godot Engine](https://github.com/godotengine/godot) `Skeleton3D` / `SkeletonModifier3D` | 4.3–4.4+ | MIT | Yes | Deterministic ordered modifier pass across branched hierarchies; enforces single-tree `Skeleton3D` semantics (multi-root imports require explicit root resolution). Matches Sculta's `resolveMultiRoot` strategies (`wrap-root`, `select-primary`, `reject`). |
| [ozz-animation](https://github.com/guillaumeblanc/ozz-animation) | 0.15.0 | MIT | Yes | Depth-first contiguous runtime joint array guarantees parent-before-child evaluation without recursion or dynamic allocations. Sculta mirrors this invariant via `computeAppendageSolveOrder`. |

### Comparison against existing Sculta code

- Before G5.05, `skeleton-edit.mjs` only supported manual single-bone or linear `createBranchChain` edits on an already single-root rig. There was no multi-root candidate resolution (`wrap-root` / `select-primary` / `reject`), no typed appendage builder with default constraints (`arm`, `leg`, `tail`, `wing`, `jaw`, `tentacle`, `spine`, `horn`, `chain`), and no deterministic stage-grouped solve ordering (`root` → `core` → `limbs` → `appendages`).
- G5.05 exports `APPENDAGE_KINDS`, `resolveMultiRoot`, `addAppendage`, and `computeAppendageSolveOrder` directly from `app/src/main/assets/js/skeleton-edit.mjs` (matching `tests/gap5-skeleton-appendages.test.mjs` imports and avoiding circular imports with `constraints.mjs`).

### Key design decisions

- **`resolveMultiRoot(rawBones, options)`:** Explicitly handles `wrap-root` (inserts wrapper root, preserves original root world poses even under rotated/translated `rootTransform`), `select-primary` (reparents secondary roots while preserving exact world pose), and `reject` (returns `MULTI_ROOT_REJECTED` listing all candidate roots). Rejects cycles, missing parents, duplicate IDs, and internal 256-bone overflow (explicitly noted as an internal app bound, not a Roblox limit).
- **`addAppendage(doc, options)`:** Pure `(doc, options) => Result(newDoc)` supporting variable `segmentLengths` or uniform `length / segments`, `worldStart` / `localStart` / default offsets, arbitrary rotated parents via `transformDirection(parentWorldInv, worldDir)`, YZ-plane mirroring (`.L` ↔ `.R`) including reflected `cone`/`swingTwist` constraint axes, cycle-free default constraints using exact `constraints.mjs` parameter names (`hinge`: `min`/`max`, `cone`: `boneAxis`/`maxAngle`, `swingTwist`: `axis`/`maxSwing`/`minTwist`/`maxTwist`), and optional nested caller constraints.
- **`computeAppendageSolveOrder(doc)`:** Uses Kahn's topological sort prioritized by `(stageRank, depth, id)` where `stageRank` orders `root (0) → core (1) → limbs (2) → appendages (3)`. Strictly guarantees parent-before-child order and groups contiguous appendage subtrees into `appendages`.

### Verification

- `tests/gap5-skeleton-appendages.test.mjs`: 4/4 passing (multi-root strategies + rotated wrap-root + cycle/missing-parent rejection, extra arms/legs/jaw/tail/tentacles/wing with mirror & constraints, nested appendage + mirrored cone axis reflection + strict parent-before-child ordering + doc immutability, `project-core.mjs` v5 round-trip, invalid input rejection).

## UI & MCP integration (`rig-skeleton-panel.mjs`)

- Exports `SKELETON_MCP_TOOLS` (12 tools, validated at module load via `validateMcpToolDefs`) and `registerSkeletonPanel(host)` (guarded via `assertPanelHost`).
- Tool names: `sculta_skeleton_create_bone`, `sculta_skeleton_rename_bone`, `sculta_skeleton_reparent_bone`, `sculta_skeleton_duplicate_bone`, `sculta_skeleton_mirror_bone`, `sculta_skeleton_delete_bone`, `sculta_skeleton_add_appendage`, `sculta_skeleton_resolve_multi_root`, `sculta_skeleton_solve_ik`, `sculta_skeleton_evaluate_constraints`, `sculta_skeleton_bake_constraints`, `sculta_skeleton_solve_order`.
- Panel IDs uniquely prefixed with `gap5-rig-skeleton-*`; all interactive controls (`button`, `input`, `select`) enforce `minHeight: 44px` and `minWidth: 44px` mobile touch targets with `role="status"` feedback.
- `tests/gap5-skeleton-panel.test.mjs`: 2/2 passing (MCP validation + pure handler execution, host guard + unique IDs + 44px touch targets + click flows + `dispose()`).
- Open items: coordinator wiring into shared `app.mjs`/`mcp-tools.mjs`/`package.json` `node --check`, Playwright mobile touch check under `#gap5-rig-panel`, and real Roblox Studio/Android device checks (blocked in remote Linux VM).
