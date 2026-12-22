# Sculta Android — Gap 5 Rigging Progress Tracker

**Branch:** `gap5` (branched from verified Gap 2 head `dd86dcd634031c170ef0da55048c80be91ee90bc`)  
**Started:** 2026-12-22  
**Status legend:** `verified` · `partial` · `failed` · `blocked` · `untested`

## Recorded branch heads at startup (2026-12-22)

| Branch | Audited head in prompt | Live head fetched | Notes |
|---|---|---|---|
| `gap2` | `dd86dcd634031c170ef0da55048c80be91ee90bc` | `dd86dcd634031c170ef0da55048c80be91ee90bc` | Common ancestor / base of `gap5` |
| `gap3` | `76e42995cb14bfdea65a7c9fdad5f21a16c86a14` | `76e42995cb14bfdea65a7c9fdad5f21a16c86a14` | Matches audit |
| `gap4` | `640848cfa660ba058fe8df45e84765c39fa947d8` | `4e1cf0106c665b85fa7c875b13de81afcb65c46a` | **Drift noted:** gap4 advanced beyond audited commit |
| `gap5` | missing (404) | created locally from `dd86dcd6` | Pushing every coordinator milestone |

`merge-base(origin/gap3, origin/gap4)` = `dd86dcd634031c170ef0da55048c80be91ee90bc`. Neither `gap3`, `gap4`, nor `main` is modified by Gap 5 work.

## Baseline environment & verification record

- **Node:** `v22.23.5`
- **Engine / WASM:** Prepared via `./scripts/prepare-engine.sh` from `yushbush343-create/sculta-androidrust@00e82449f6bc806a746f0d839e329c84250fed1c` (`sculta.wasm` 1,681,115 bytes, Three.js 0.180.0, manifold-3d 4.0.0, meshoptimizer 0.23.0, jolt-physics). Generated `engine/` and `vendor/` directories remain untracked and excluded from commits.
- **Baseline `npm run check`:** **1,013 / 1,013 passing**, 0 failed, 0 skipped, 57.1 s (matches Gap 2 record).
- **Playwright / Chromium:** Python Playwright available; `/usr/bin/google-chrome` present.
- **Android SDK / Gradle:** JDK 21, Gradle 8.8, Android SDK build-tools `33.0.2`, `34.0.0`, `35.0.0` and platforms `android-34`, `android-35`, `android-36`. Offline Gradle build failed because `com.android.application:8.7.3` is not cached locally yet (to be probed online during APK integration).
- **Blender:** Not preinstalled (to check during independent viewer verification; mark `blocked` if unavailable).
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
| 1 | 🔴 | Advanced automatic rigging for arbitrary characters | `untested` | G5.02 / G5.03 |
| 2 | 🔴 | Automatic rigging for nonhuman creatures | `untested` | G5.03 |
| 3 | 🔴 | Custom skeleton generation | `untested` | G5.04 |
| 4 | 🔴 | Bone constraints and joint limits | `untested` | G5.09 |
| 5 | 🔴 | Facial rigging | `untested` | G5.11 |
| 6 | 🔴 | Corrective deformation systems | `untested` | G5.10 |
| 7 | 🟠 | Inverse and forward kinematics | `untested` | G5.08 |
| 8 | 🟠 | Automatic skin weighting | `untested` | G5.06 |
| 9 | 🟠 | Weight-painting precision | `untested` | G5.07 |
| 10 | 🟠 | Animation retargeting | `untested` | G5.12 |
| 11 | 🟠 | Custom skeleton compatibility | `untested` | G5.04 / G5.12 / G5.14 |
| 12 | 🔴 | Multiple arms, legs, tails and appendages | `untested` | G5.05 |
| 13 | 🔴 | Joint deformation correction | `untested` | G5.10 |
| 14 | 🔴 | Volume-preserving skinning | `untested` | G5.10 |
| 15 | 🔴 | Automatic rig validation | `untested` | G5.14 |
| 16 | 🔴 | Roblox-compatible bone and weight optimization | `untested` | G5.13 |
| 17 | 🟡 | Rig import verification in Roblox Studio | `blocked` | Studio unavailable in remote Linux VM |
| 18 | — | Rigid segmented rigging for blocky assets | `untested` | G5.01 |

## 15-phase roadmap

| Phase | Deliverable | Owner | Status | Evidence / Commit |
|---|---|---|---|---|
| G5.01 | Rigid blocky character rigging | `binding` | `untested` | — |
| G5.02 | Automatic humanoid rigging | `binding` | `untested` | — |
| G5.03 | Automatic monster and nonhuman rigging | `binding` | `untested` | — |
| G5.04 | Custom skeleton generation | `skeleton` | `untested` | — |
| G5.05 | Multi-limb and appendage rigging | `skeleton` | `untested` | — |
| G5.06 | Automatic skin weighting | `binding` | `untested` | — |
| G5.07 | Weight painting precision | `binding` | `untested` | — |
| G5.08 | Inverse and forward kinematics | `skeleton` | `untested` | — |
| G5.09 | Bone constraints and joint limits | `skeleton` | `untested` | — |
| G5.10 | Corrective deformation and volume-preserving skinning | `deform` | `untested` | — |
| G5.11 | Facial rigging | `deform` | `untested` | — |
| G5.12 | Animation retargeting | `deform` | `untested` | — |
| G5.13 | Roblox bone and weight optimization | `deform` | `untested` | — |
| G5.14 | Rig validation and reversible repairs | `deform` | `untested` | — |
| G5.15 | Real Roblox rig import & combined production validation | `coordinator` | `untested` | Generic fixture e2e & APK pending; Studio/phone/Gap3+4 remain blocked |

## Shared-file ownership table

| Area / Owner | Existing files owned | New files owned |
|---|---|---|
| `coordinator` | `project-core.mjs`, `package.json`, `index.html`, `styles.css`, `app.mjs`, `viewport.mjs`, `workspaces.mjs`, `mcp-tools.mjs`, `mcp-relay/**`, `docs/gap5.md` | `rig-contract.mjs`, `tests/rig-contract.test.mjs`, `tests/fixtures/gap5-fixtures.mjs`, `tests/gap5-*-touch.py` |
| `skeleton` (`gap5-skeleton`) | `rigging-core.mjs` (narrow adapters only), `ik.mjs`, `limb.mjs`, `limb-editor.mjs`, `limb-handles.mjs` | `skeleton-edit.mjs`, `constraints.mjs`, `ik-solvers.mjs`, `rig-skeleton-panel.mjs`, `tests/gap5-skeleton*.test.mjs`, `docs/gap5-notes/skeleton.md` |
| `binding` (`gap5-binding`) | `autorig.mjs`, `weights.mjs`, `r15.mjs`, `r15-editor.mjs` (adapters only) | `rigid-bind.mjs`, `creature-autorig.mjs`, `auto-weights.mjs`, `weight-tools.mjs`, `rig-binding-panel.mjs`, `tests/gap5-binding*.test.mjs`, `docs/gap5-notes/binding.md` |
| `deform` (`gap5-deform`) | `facial.mjs`, `preflight.mjs`, `skinned-clip-audit.mjs`, `skinned-pose-diagnostic.mjs`, `fbx-export-core.mjs`, `binary-fbx.mjs`, `studio.mjs` (extend existing only) | `deform-correctives.mjs`, `face-rig.mjs`, `retarget.mjs`, `roblox-optimize.mjs`, `rig-validate.mjs`, `rig-deform-panel.mjs`, `tests/gap5-deform*.test.mjs`, `docs/gap5-notes/deform.md` |

## Third-party source and license registry

_Entries will be added from worker research notes (`docs/gap5-notes/*.md`) after coordinator review._

| Component / Source | Version / Ref | License | Commercial Roblox Export OK? | Benchmark & Rationale |
|---|---|---|---|---|
| Sculta Rust fork (`sculta-androidrust`) | `00e82449f6bc806a746f0d839e329c84250fed1c` | Existing repo contract | Existing | Pinned engine WASM |
| Three.js | `0.180.0` | MIT | Yes | Existing vendored editor renderer |

## Integration checklist (Gap 3 / Gap 4 overlap notes)

- `project-core.mjs` was untouched by both `gap3` and `gap4` at startup; v5 migration keeps v1–v4 saves clean.
- `rigging-core.mjs`, `limb*.mjs`, `facial.mjs`, `binary-fbx.mjs`, `studio.mjs`, `preflight.mjs` are modified on `gap3` — keep edits narrow and attributable.
- `index.html`, `styles.css`, `app.mjs`, `mcp-tools.mjs`, `mcp-relay/lib/tools.mjs` are shared — use dedicated Rig panel container IDs (`gap5-rig-*`).
- Final three-gap merge remains explicitly deferred until owner approval.

## Milestone log

- **Foundation (pending commit):** Created `gap5` from `dd86dcd6`, prepared engine/WASM, verified 1,013/1,013 baseline, added `rig-contract.mjs`, bumped `project-core.mjs` to v5 with optional per-rig `extension`, created 10 procedural fixtures in `tests/fixtures/gap5-fixtures.mjs`, added `tests/rig-contract.test.mjs`, and initialized `docs/gap5.md`.
