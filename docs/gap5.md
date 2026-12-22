# Sculta Android — Gap 5 Rigging Progress Tracker

**Branch:** `gap5` (branched from verified Gap 2 head `dd86dcd634031c170ef0da55048c80be91ee90bc`)  
**Updated:** 2026-12-22  
**Status legend:** `verified` · `partial` · `failed` · `blocked` · `untested`

## Recorded branch heads at startup (2026-12-22)

| Branch | Audited head in prompt | Live head fetched | Notes |
|---|---|---|---|
| `gap2` | `dd86dcd634031c170ef0da55048c80be91ee90bc` | `dd86dcd634031c170ef0da55048c80be91ee90bc` | Common ancestor / base of `gap5` |
| `gap3` | `76e42995cb14bfdea65a7c9fdad5f21a16c86a14` | `76e42995cb14bfdea65a7c9fdad5f21a16c86a14` | Matches audit |
| `gap4` | `640848cfa660ba058fe8df45e84765c39fa947d8` | `4e1cf0106c665b85fa7c875b13de81afcb65c46a` | **Drift noted:** gap4 advanced beyond audited commit |
| `gap5` | missing (404) | active on `origin/gap5` | Pushing every coordinator milestone |

`merge-base(origin/gap3, origin/gap4)` = `dd86dcd634031c170ef0da55048c80be91ee90bc`. Neither `gap3`, `gap4`, nor `main` is modified by Gap 5 work.

## Baseline environment & verification record

- **Node:** `v22.23.5`
- **Engine / WASM:** Prepared via `./scripts/prepare-engine.sh` from `yushbush343-create/sculta-androidrust@00e82449f6bc806a746f0d839e329c84250fed1c` (`sculta.wasm` 1,681,115 bytes, Three.js 0.180.0, manifold-3d 4.0.0, meshoptimizer 0.23.0, jolt-physics). Generated `engine/` and `vendor/` directories remain untracked and excluded from commits.
- **Baseline `npm run check`:** **1,013 / 1,013 passing**, 0 failed, 0 skipped, 57.1 s.
- **Foundation `npm run check` (`51f8c8a`):** **1,022 / 1,022 passing**, 0 failed, 0 skipped, 40.9 s.
- **Wave 1 `npm run check` (`ed0202c`):** **1,080 / 1,080 passing**, 0 failed, 0 skipped, 41.2 s.
- **Wave 2 `npm run check` (`17d8b18`):** **1,101 / 1,101 passing**, 0 failed, 0 skipped, 44.2 s.
- **Playwright / Chromium:** Python Playwright available; `/usr/bin/google-chrome` present.
- **Android SDK / Gradle:** JDK 21, Gradle 8.8, Android SDK build-tools `33.0.2`, `34.0.0`, `35.0.0` (`apksigner` & `zipalign` verified in `35.0.0`), platforms `android-34`, `android-35`, `android-36`. Offline Gradle failed (`com.android.application:8.7.3` not cached); online APK build scheduled during integration.
- **Blender:** Not preinstalled (checked during G5.15; keep `blocked` if unavailable).
- **Roblox Studio / Tecno Spark 10 Pro:** Unavailable in this remote Linux VM — checks explicitly tracked as `blocked`.

## Shared interface contract

- Module: `app/src/main/assets/js/rig-contract.mjs` (coordinator-owned; workers import, never edit)
- Conventions: right-handed Y-up, `.L` = `+X`, `.R` = `-X`, `units: 'scene'`, quaternion `[x, y, z, w]`, parent-local TRS, column-major 4×4 matrices, inverse bind = `inverse(world rest)`.
- Extension schema: `sculta.rig-ext` v1 (`boneMeta`, `constraints`, `controls`, `landmarks`, `faceRig`, `correctives`, `retargetMaps`, `targetProfile`).
- Project persistence: `project-core.mjs` bumped to schema v5 with optional additive per-rig `extension` field. Versions 1–4 migrate deterministically with no extension.
- SkinBinding: `{ vertexCount, influencesPerVertex, boneIds, indices: Uint16Array|Uint32Array, weights: Float32Array }`, normalized across all slots simultaneously (never normalize two sets independently).
- Pure edit-op rule: `(doc, args) => newDoc` for snapshot-safe undo/redo.
- Worker integration hooks: `export const <AREA>_MCP_TOOLS = [...]` and `export function register<Area>Panel(host)`.

## Original Gap 5 requirements checklist

| # | Priority | Requirement | Status | Notes |
|---|---|---|---|---|
| 1 | 🔴 | Advanced automatic rigging for arbitrary characters | `partial` | G5.03 verified in Node; G5.02 + UI/touch in progress |
| 2 | 🔴 | Automatic rigging for nonhuman creatures | `partial` | G5.03 (`creature-autorig.mjs`, 9 tests); UI/touch pending |
| 3 | 🔴 | Custom skeleton generation | `partial` | G5.04 (`skeleton-edit.mjs`, 13 tests, 500-op fuzz); UI/touch pending |
| 4 | 🔴 | Bone constraints and joint limits | `partial` | G5.09 (`constraints.mjs`, all 10 types + baking, 5 tests); UI/touch pending |
| 5 | 🔴 | Facial rigging | `partial` | G5.11 (`face-rig.mjs`, 4 tests); Gap 3 integration & UI/touch pending |
| 6 | 🔴 | Corrective deformation systems | `partial` | G5.10 (`deform-correctives.mjs`, 5 tests); UI/touch pending |
| 7 | 🟠 | Inverse and forward kinematics | `partial` | G5.08 (`ik-solvers.mjs`, 6 tests, 200 seeded trials); UI/touch pending |
| 8 | 🟠 | Automatic skin weighting | `partial` | G5.06 (`auto-weights.mjs`, IDW/geodesic/voxel, 8 tests); UI/touch pending |
| 9 | 🟠 | Weight-painting precision | `untested` | G5.07 in progress (`binding2`) |
| 10 | 🟠 | Animation retargeting | `partial` | G5.12 (`retarget.mjs`, 5 tests); benchmark clips & UI/touch pending |
| 11 | 🟠 | Custom skeleton compatibility | `partial` | G5.04/G5.12/G5.14 core verified; export readback & UI pending |
| 12 | 🔴 | Multiple arms, legs, tails and appendages | `untested` | G5.05 in progress (`skeleton2`) |
| 13 | 🔴 | Joint deformation correction | `partial` | G5.10 (`deform-correctives.mjs`, half-angle followers); UI pending |
| 14 | 🔴 | Volume-preserving skinning | `partial` | G5.10 (DQS vs LBS vs hybrid benchmarked 60°–150°); UI pending |
| 15 | 🔴 | Automatic rig validation | `partial` | G5.14 (`rig-validate.mjs`, 10 tests, 200 fuzz); UI/touch pending |
| 16 | 🔴 | Roblox-compatible bone and weight optimization | `partial` | G5.13 (`roblox-optimize.mjs`, 4 tests, `preflight.mjs` alignment); UI pending |
| 17 | 🟡 | Rig import verification in Roblox Studio | `blocked` | Studio unavailable in remote Linux VM |
| 18 | — | Rigid segmented rigging for blocky assets | `partial` | G5.01 (`rigid-bind.mjs`, 8 tests, 200 poses, R15 adapter); UI/touch pending |

*(Phases become `verified` once core solver tests, shared UI/MCP wiring, touch harness, and export readback are all green.)*

## 15-phase roadmap

| Phase | Deliverable | Owner | Status | Evidence / Commit |
|---|---|---|---|---|
| G5.01 | Rigid blocky character rigging | `binding` → `binding2` | `partial` | `6a122a1` / `ed0202c`: `rigid-bind.mjs` (8 tests, `nonRigidVertices=0`, R15 Harbor/Summit); UI/touch pending |
| G5.02 | Automatic humanoid rigging | `binding2` | `untested` | WIP in `sculta-gap5-binding` |
| G5.03 | Automatic monster and nonhuman rigging | `binding` → `binding2` | `partial` | `8fd579e` / `ed0202c`: `creature-autorig.mjs` (9 tests, 40 random trials, 0 swaps/wrong-side); UI/touch pending |
| G5.04 | Custom skeleton generation | `skeleton` → `skeleton2` | `partial` | `1fbc4db` / `ed0202c`: `skeleton-edit.mjs` (13 tests, 500-op fuzz, v5 round-trip); UI/touch pending |
| G5.05 | Multi-limb and appendage rigging | `skeleton2` | `untested` | WIP in `sculta-gap5-skeleton` |
| G5.06 | Automatic skin weighting | `binding` → `binding2` | `partial` | `c15181b` / `ed0202c`: `auto-weights.mjs` (8 tests, geodesic air-gap leak `0.0000`, stretch `1.1334`); UI/touch pending |
| G5.07 | Weight painting precision | `binding2` | `untested` | WIP in `sculta-gap5-binding` |
| G5.08 | Inverse and forward kinematics | `skeleton` → `skeleton2` | `partial` | `bdc9e4b` / `17d8b18`: `ik-solvers.mjs` (6 tests, 200 seeded trials, FABRIK/CCD/2-bone/IK-FK); UI/touch pending |
| G5.09 | Bone constraints and joint limits | `skeleton` → `skeleton2` | `partial` | `bdc9e4b` / `17d8b18`: `constraints.mjs` (5 tests, all 10 types, cycle detection, bake); UI/touch pending |
| G5.10 | Corrective deformation and volume-preserving skinning | `deform` | `partial` | `ad4bbae` / `ed0202c`: `deform-correctives.mjs` (5 tests, 150° twist vol 0.693→1.003); UI/touch pending |
| G5.11 | Facial rigging | `deform` | `partial` | `a0f984a` / `17d8b18`: `face-rig.mjs` (4 tests, live vs baked `<1e-5` pos, `<0.01°`); UI/touch & Gap 3 pending |
| G5.12 | Animation retargeting | `deform` | `partial` | `ad4bbae` / `ed0202c`: `retarget.mjs` (5 tests, live vs baked `<1.5°` / `<0.02`); benchmark clips pending |
| G5.13 | Roblox bone and weight optimization | `deform` | `partial` | `a0f984a` / `17d8b18`: `roblox-optimize.mjs` (4 tests) + `preflight.mjs` 100-char warning; UI/touch pending |
| G5.14 | Rig validation and reversible repairs | `deform` | `partial` | `42d2566` / `ed0202c`: `rig-validate.mjs` (10 tests, 200 fuzz docs, pure repairs); UI/touch pending |
| G5.15 | Real Roblox rig import & combined production validation | `coordinator` + `export-qa` + `benchmarks` | `untested` | Generic fixture e2e, GLB/FBX readback, touch & APK in progress; Studio/phone/Gap3+4 remain `blocked` |

## Shared-file ownership table

| Area / Owner | Existing files owned | New files owned |
|---|---|---|
| `coordinator` | `project-core.mjs`, `package.json`, `index.html`, `styles.css`, `app.mjs`, `viewport.mjs`, `workspaces.mjs`, `mcp-tools.mjs`, `mcp-relay/**`, `docs/gap5.md` | `rig-contract.mjs`, `tests/rig-contract.test.mjs`, `tests/fixtures/gap5-fixtures.mjs` |
| `skeleton2` (`gap5-skeleton`) | `rigging-core.mjs` (narrow adapters only), `ik.mjs`, `limb.mjs`, `limb-editor.mjs`, `limb-handles.mjs` | `skeleton-edit.mjs`, `ik-solvers.mjs`, `constraints.mjs`, `rig-skeleton-panel.mjs`, `tests/gap5-skeleton*.test.mjs`, `docs/gap5-notes/skeleton.md` |
| `binding2` (`gap5-binding`) | `autorig.mjs`, `weights.mjs`, `r15.mjs`, `r15-editor.mjs` (adapters only) | `rigid-bind.mjs`, `creature-autorig.mjs`, `auto-weights.mjs`, `weight-tools.mjs`, `rig-binding-panel.mjs`, `tests/gap5-binding*.test.mjs`, `docs/gap5-notes/binding.md` |
| `benchmarks` (`gap5-benchmarks`) | none | `tests/fixtures/gap5-benchmark-projects.mjs`, `tests/gap5-benchmarks.test.mjs`, `docs/gap5-notes/benchmarks.md` |
| `export-qa` (`gap5-export`) | `fbx-export-core.mjs`, `binary-fbx.mjs`, `studio.mjs`, `skinned-clip-audit.mjs` (narrow extensions only) | `tests/gap5-export-roundtrip.test.mjs`, `tests/gap5-rig-touch.py`, `docs/gap5-notes/export-qa.md` |
| `deform` (merged & unloaded) | `preflight.mjs` (+1 line) | `rig-validate.mjs`, `retarget.mjs`, `deform-correctives.mjs`, `roblox-optimize.mjs`, `face-rig.mjs`, `rig-deform-panel.mjs`, `tests/gap5-deform*.test.mjs`, `docs/gap5-notes/deform.md` |

## Third-party source and license registry

| Component / Source | Version / Ref | License | Commercial Roblox Export OK? | Benchmark & Rationale |
|---|---|---|---|---|
| Sculta Rust fork (`sculta-androidrust`) | `00e82449f6bc806a746f0d839e329c84250fed1c` | Existing repo contract | Existing | Pinned engine WASM |
| Three.js | `0.180.0` (vendored) | MIT | Yes | Editor renderer, `Skeleton`, `SkinnedMesh`, glTF interchange |
| ozz-animation | `0.15–0.17` reference | MIT | Yes (reference) | Immutable runtime skeleton & root motion design reference |
| Godot Engine (`Skeleton3D` / `BoneMap`) | `4.3–4.8` reference | MIT | Yes (reference) | Rest/pose separation, ordered modifiers, canonical rest conjugation |
| Pinocchio | `4.1.0` reference | BSD-2-Clause | Yes (reference) | Kinematics/column-major frame rigor; too heavy to embed on WebView |
| Aristidou & Lasenby FABRIK / Allen Chou Swing-Twist | Papers (2011, 2018) | Academic / public math | Yes | Clean-room JS implementation for cone-clamped IK & singularity-safe decomposition |
| Kavan et al. DQS / Le & Hodgins CoR | TOG 2008 / 2016 | Academic papers | Preview/bake OK | Clean-room JS DQS/hybrid & half-angle follower bones |
| Khronos glTF 2.0 & glTF-Validator | `2.0` / `2.0.0-dev.3.10` | CC-BY 4.0 / Apache-2.0 | Yes | Skinning spec & independent validation target |
| meshoptimizer | `0.23.0` (repo engine) | MIT | Yes | Attribute-preserving mesh optimization |
| libigl BBW / Geometry Central Heat Method | `2.x` / MIT ref | MPL-2.0 / MIT | Yes (ref) | Inspires surface geodesic + heat diffusion without C++/Eigen overhead |
| Geodesic Voxel Binding (Dionne & de Lasa 2013) | Paper | Academic ref | Yes (clean-room) | Per-shell sparse voxel scoping eliminates cross-gap aliasing |
| Blender / Rigify / Bone Heat | `4.x / 5.x` ref | GPL-2.0/3.0-or-later | Assets OK; code not embedded | Behavioral reference only |
| UniRig | SIGGRAPH 2025 | MIT | Yes (optional external) | Too heavy (PyTorch/GPU) for offline Helio G88 WebView |
| MakeHuman / MPFB2 | `2.0.17` (`afb9f53`) | Assets CC0 1.0; code GPL | Assets OK (excl. MHX) | Gap 3 reference; separate clean fixtures used on Gap 5 |
| Roblox Creator Docs (R15 / Modeling / Dynamic Heads) | Live 2026 spec | Official platform docs | Yes | Limits cited in `roblox-optimize.mjs` & `preflight.mjs` |

## Integration checklist (Gap 3 / Gap 4 overlap notes)

- `project-core.mjs` untouched on both `gap3` and `gap4`; v5 migration keeps v1–v4 saves clean.
- `preflight.mjs` has a 1-line Roblox 100-char bone name warning (coordinate carefully when merging `gap3`).
- `rigging-core.mjs`, `limb*.mjs`, `facial.mjs`, `binary-fbx.mjs`, `studio.mjs` are modified on `gap3` — keep edits narrow and attributable.
- `index.html`, `styles.css`, `app.mjs`, `mcp-tools.mjs`, `mcp-relay/lib/tools.mjs` are wired under dedicated `#gap5-rig-panel` / `gap5-rig-*` IDs.
- Final three-gap merge remains explicitly deferred until owner approval.

## Milestone log

- **`51f8c8a` (Foundation, pushed):** Branched `gap5` from `dd86dcd6`, prepared engine/WASM, verified 1,013/1,013 baseline, added `rig-contract.mjs`, bumped `project-core.mjs` to v5, added 10 fixtures, initialized `docs/gap5.md`. `npm run check`: 1,022/1,022 pass.
- **`ed0202c` (Wave 1 merge):** Merged `gap5-skeleton` (`1fbc4db`, G5.04), `gap5-binding` (`6a122a1` G5.01, `8fd579e` G5.03, `c15181b` G5.06), and `gap5-deform` (`42d2566` G5.14, `ad4bbae` G5.12+G5.10). Added 7 `node --check` targets. `npm run check`: 1,080/1,080 pass.
- **`17d8b18` (Wave 2 merge):** Merged `gap5-skeleton` (`bdc9e4b`, G5.08+G5.09) and `gap5-deform` (`a0f984a`, G5.13+G5.11+`rig-deform-panel.mjs`+`preflight.mjs`). Added 5 `node --check` targets.
