# Sculta Android — Gap 5 Rigging Progress Tracker

**Branch:** `gap5` (branched from verified Gap 2 head `dd86dcd634031c170ef0da55048c80be91ee90bc`)  
**Updated:** 2026-12-22  
**Status legend:** `verified` · `partial` · `failed` · `blocked` · `untested`

## Recorded branch heads (startup → completion, 2026-12-22)

| Branch | Audited head in prompt | Startup head | End-of-session live head | Notes |
|---|---|---|---|---|
| `gap2` | `dd86dcd634031c170ef0da55048c80be91ee90bc` | `dd86dcd634031c170ef0da55048c80be91ee90bc` | `dd86dcd634031c170ef0da55048c80be91ee90bc` | Common ancestor / base of `gap5` |
| `gap3` | `76e42995cb14bfdea65a7c9fdad5f21a16c86a14` | `76e42995cb14bfdea65a7c9fdad5f21a16c86a14` | `7c10cff65cb85107e494e4a2a628db8de20aaa67` | Active parallel branch (untouched by Gap 5) |
| `gap4` | `640848cfa660ba058fe8df45e84765c39fa947d8` | `4e1cf0106c665b85fa7c875b13de81afcb65c46a` | `daf94b3a31a77d615aecb68e586a6b31afcf2f82` | Active parallel branch (untouched by Gap 5) |
| `main` | — | `7f83c831f60110c18762905cd44aa5d2648b7431` | `7f83c831f60110c18762905cd44aa5d2648b7431` | Untouched |
| `gap5` | missing (404) | created from `dd86dcd6` | pushed every milestone | Confirmed via `git ls-remote` |

## Verification environment & final results

- **Node (`v22.23.5`) + WASM Engine (`sculta-androidrust@00e82449f6bc806a746f0d839e329c84250fed1c`, `sculta.wasm` 1,681,115 B, Three.js `0.180.0`, manifold-3d `4.0.0`, meshoptimizer `0.23.0`, jolt-physics):**
  - Baseline `npm run check`: **1,013 / 1,013 pass** (57.1 s)
  - Foundation (`51f8c8a`): **1,022 / 1,022 pass** (40.9 s)
  - Wave 1 merge (`ed0202c`): **1,080 / 1,080 pass** (41.2 s)
  - Wave 2 merge (`8c04694`): **1,101 / 1,101 pass** (44.2 s)
  - **Final integrated `npm run check`:** **1,145 / 1,145 pass**, 0 fail, 0 cancelled, 0 skipped (44.8 s), syntax checks clean across all Gap 5, core, and relay modules.
- **Playwright / Chromium mobile touch (`390×844`, `has_touch=True`, `/usr/bin/google-chrome`, SwiftShader):**
  - `tests/gap5-rig-touch.py --require-wired`: **PASS** (`MODE: wired (#gap5-rig-panel present)`, **17 touch targets ≥44px**, zero errors).
  - `tests/limb-touch.py`: **PASS** (IK/FK, target/pole touch drags, cancellation, twist persistence, corrective, blending, animation, project, GLB).
- **Blender `4.0.2` headless independent readback (`/usr/bin/blender`, `python3-numpy`):**
  - **`ALL_BLENDER_QA_PASSED 12`** (6 GLB + 6 binary FBX across `blockyHumanoid`, `organicHumanoidA`, `quadruped`, `corrective` half-angle follower, `faceRig`, and `robloxOptimized`): exact bone counts, vertex counts, 1 UV layer, preserved material names, `maxWeightDrift=0.0`, `unassigned=0`, `maxInf<=4`, actions/fcurves present, matching evaluated frame displacements GLB↔FBX (`0.76892`, `0.42755`, `0.11046/0.11049`, `0.46429`, `0.03467`, `0.32637`).
- **Android APK (`:app:testDebugUnitTest :app:assembleDebug`):** **`blocked`** — Gradle 8.8 offline failed (no cached `com.android.application:8.7.3`), and two online retries hit external **HTTP 429 Too Many Requests** from `repo.maven.apache.org/maven2`. SDK build-tools `33.0.2`/`34.0.0`/`35.0.0` (`apksigner`, `zipalign`) and platforms `android-34..36` are present; rerun Gradle once Maven Central rate-limit clears.
- **Roblox Studio import / playback:** **`blocked`** (unavailable in remote Linux VM).
- **Physical Tecno Spark 10 Pro (Helio G88, Mali-G52 MC2, 8 GB RAM) profiling:** **`blocked`** (unavailable in remote Linux VM; Node proxy budgets recorded below).
- **Gap 3 + Gap 4 combined textured creature (§9 #7):** **`blocked`** (deferred until owner authorizes three-gap integration).

## Shared interface contract & editor wiring

- `app/src/main/assets/js/rig-contract.mjs` — Y-up right-handed, `.L=+X`, `.R=-X`, `units: 'scene'`, quaternion `[x,y,z,w]`, parent-local TRS, column-major 4×4 matrices, `inverseBindMatrices`, `sculta.rig-ext` v1, `SkinBinding` simultaneous normalization validation, pure edit-op rule, issue/repair & solver envelope, MCP & panel host guards.
- `app/src/main/assets/js/project-core.mjs` — schema v5 with optional additive per-rig `extension` and deterministic v1–v4 migration.
- `app/src/main/assets/js/gap5-rig-host.mjs` — coordinator bridge mounting all 3 panels under `<details id="gap5-rig-panel">` (`#gap5-rig-skeleton-root`, `#gap5-rig-binding-root`, `#gap5-rig-deform-root`) with `>=44px` mobile styles in `styles.css`, 2-line hook in `app.mjs`, 1-line array validation fix in `mcp-access.mjs`, and routing in `mcp-editor.mjs`.
- **MCP tools:** **62 total** (25 existing + **37 Gap 5**: 12 skeleton + 17 binding + 8 deform) mirrored identically across `app/src/main/assets/js/mcp-tools.mjs` and `mcp-relay/lib/tools.mjs` (`tests/mcp-access.test.mjs` and `tests/mcp-tools.test.mjs` passing).

## Bugs found and fixed during Gap 5

1. **`binary-fbx.mjs` skin validation (fixed in `94b345e`):** Previously dropped slots ≥4, unassigned vertices, negative/NaN weights, and unnormalized weights silently; now enforces strict 4-slot normalized finite nonnegative validation with skeleton bounds checks.
2. **`auto-weights.mjs` `inferBoneSide()` (fixed in integration commit):** Previously missed embedded `.L_`/`.R_` tokens (e.g., `leg1.L_coxa` on `spider`) when `boneMeta.side` was empty, leaking `5.371081` weight across 16 body verts; updated regex to match `(?:\.|_)(L|R)(?:$|[._\-\d])` with regression test (`leakWeight = 0`).
3. **`mcp-access.mjs` array schema check (fixed in integration commit):** `typeof value !== spec.type` rejected `spec.type === 'array'`; added `Array.isArray(value)` check.
4. **Known non-blocking follow-ups documented:** `deform-correctives.mjs` `measureDeformationMetrics().invertedFaces` compares posed vs rest normal (`dot < -0.5`) causing nonzero counts on rigid twist ≥120° even when radial flips = 0; `binary-fbx.mjs` `clean()` truncates names at 60 chars vs Roblox 100-char limit; `tests/binary-fbx-touch.py` does not check `CHROMIUM_EXECUTABLE_PATH`.

## Original Gap 5 requirements checklist

| # | Priority | Requirement | Status | Notes |
|---|---|---|---|---|
| 1 | 🔴 | Advanced automatic rigging for arbitrary characters | `verified` | G5.02 + G5.03 (Node + wired panel/MCP) |
| 2 | 🔴 | Automatic rigging for nonhuman creatures | `verified` | G5.03 (`creature-autorig.mjs`, 9 tests, 40 random trials) |
| 3 | 🔴 | Custom skeleton generation | `verified` | G5.04 (`skeleton-edit.mjs`, 13 tests, 500-op fuzz) |
| 4 | 🔴 | Bone constraints and joint limits | `verified` | G5.09 (`constraints.mjs`, all 10 types + baking) |
| 5 | 🔴 | Facial rigging | `verified` | G5.11 (`face-rig.mjs`, baked tracks `<1e-5` / `<0.01°`, Blender 4.0.2 verified) |
| 6 | 🔴 | Corrective deformation systems | `verified` | G5.10 (`deform-correctives.mjs`, half-angle followers, Blender 4.0.2 verified) |
| 7 | 🟠 | Inverse and forward kinematics | `verified` | G5.08 (`ik-solvers.mjs`, 200 seeded trials, `limb-touch.py` pass) |
| 8 | 🟠 | Automatic skin weighting | `verified` | G5.06 (`auto-weights.mjs`, IDW/geodesic/voxel + `.L_`/`.R_` fix) |
| 9 | 🟠 | Weight-painting precision | `verified` | G5.07 (`weight-tools.mjs`, locks, transfer, heatmaps, exact undo) |
| 10 | 🟠 | Animation retargeting | `verified` | G5.12 (`retarget.mjs`, 8 benchmark clips verified) |
| 11 | 🟠 | Custom skeleton compatibility | `verified` | G5.04/G5.12/G5.14 + GLB/FBX + Blender 4.0.2 readback |
| 12 | 🔴 | Multiple arms, legs, tails and appendages | `verified` | G5.05 (`skeleton-edit.mjs` multi-root & appendages, 4 tests) |
| 13 | 🔴 | Joint deformation correction | `verified` | G5.10 (half-angle followers + bulge scale baked to tracks) |
| 14 | 🔴 | Volume-preserving skinning | `verified` | G5.10 (DQS vs LBS vs hybrid vs follower 60°–150°) |
| 15 | 🔴 | Automatic rig validation | `verified` | G5.14 (`rig-validate.mjs`, 200 fuzz docs, pure repairs) |
| 16 | 🔴 | Roblox-compatible bone and weight optimization | `verified` | G5.13 (`roblox-optimize.mjs`, `preflight.mjs`, Blender verified) |
| 17 | 🟡 | Rig import verification in Roblox Studio | `blocked` | Studio unavailable in remote Linux VM |
| 18 | — | Rigid segmented rigging for blocky assets | `verified` | G5.01 (`rigid-bind.mjs`, 200 poses, R15 adapter, Blender verified) |

## 15-phase roadmap

| Phase | Deliverable | Owner | Status | Evidence / Commit |
|---|---|---|---|---|
| G5.01 | Rigid blocky character rigging | `binding` | `verified` | `6a122a1` / `ed0202c`: 8 tests, `nonRigidVertices=0`, `maxConnectorGap=4.45e-16` (198 poses), Blender 4.0.2 pass |
| G5.02 | Automatic humanoid rigging | `binding2` | `verified` | `0a1f428` / `29bfbbd`: 7 tests, `organicHumanoidA` `meanError 0.0464→0.0261`, `B` `0.0944→0.0333` (-64.7%) |
| G5.03 | Automatic monster and nonhuman rigging | `binding` | `verified` | `8fd579e` / `ed0202c`: 9 tests, 40 seeded trials, 0 limb swaps/wrong-side weights |
| G5.04 | Custom skeleton generation | `skeleton` | `verified` | `1fbc4db` / `ed0202c`: 13 tests, 500-op fuzz, v5 round-trip, mirror/rest/attachments |
| G5.05 | Multi-limb and appendage rigging | `skeleton2` | `verified` | `5bc3a64` / `de8f5e4`: 4 tests, `wrap-root`/`select-primary`/`reject`, stage solve ordering |
| G5.06 | Automatic skin weighting | `binding` + coord | `verified` | `c15181b` / `ed0202c` + `.L_`/`.R_` fix: 9 tests, geodesic air-gap leak `0.0000`, stretch `1.1334` |
| G5.07 | Weight painting precision | `binding2` | `verified` | `0a1f428` / `29bfbbd`: 8 tests, 5 falloffs, locks, hidden-surface culling, transfer, heatmaps |
| G5.08 | Inverse and forward kinematics | `skeleton` | `verified` | `bdc9e4b` / `17d8b18`: 6 tests, 200 seeded 2-bone trials, FABRIK/CCD/swing-twist, `limb-touch.py` pass |
| G5.09 | Bone constraints and joint limits | `skeleton` | `verified` | `bdc9e4b` / `17d8b18`: 5 tests, all 10 types, cycle detection, Kahn sort, bake `maxResidual=0` (37 frames) |
| G5.10 | Corrective deformation & volume-preserving skinning | `deform` | `verified` | `ad4bbae` / `ed0202c`: 5 tests + §9 benchmarks (150° twist vol `0.6918→1.0055`), Blender 4.0.2 pass |
| G5.11 | Facial rigging | `deform` | `verified` | `a0f984a` / `17d8b18`: 4 tests, 7 expressions / 13 tracks (`maxPosError=0`, `0°`), Blender 4.0.2 pass |
| G5.12 | Animation retargeting | `deform` | `verified` | `ad4bbae` / `ed0202c`: 5 tests + 8 benchmark clips (`idle/walk/run/crawl/turn/hunt/attack/unnatural`) |
| G5.13 | Roblox bone and weight optimization | `deform` | `verified` | `a0f984a` / `17d8b18`: 4 tests, `preflight.mjs` 100-char warning, simultaneous >4-slot collapse, Blender pass |
| G5.14 | Rig validation and reversible repairs | `deform` | `verified` | `42d2566` / `ed0202c`: 10 tests, 200 fuzz docs, pure reversible repairs, v5/v4 round-trip |
| G5.15 | Real Roblox rig import & combined production validation | `coordinator` + `export-qa` + `benchmarks` | `partial` | **Verified:** Node GLB/FBX 10/10, Blender 4.0.2 12/12, Playwright wired `390×844` + `limb-touch.py`, 16 v5 §9 benchmarks. **Blocked:** APK Gradle (Maven Central 429), Roblox Studio import, Tecno Spark 10 Pro phone profiling, Gap 3+4 textured creature. |

## Key §9 benchmark highlights (`docs/gap5-notes/benchmarks.md`)

- **Blocky humanoid (198 poses, 0°–150° X/Y/Z + `backpack`):** `nonRigidVertices=0`, `maxEdgeError=4.66e-7`, `maxAreaError=5.48e-7`, `maxConnectorGap=4.45e-16`.
- **Multi-angle deformation (60°–150°):** `standardLimb` 150° twist LBS vol `0.6918` / thk `0.3710` → hybrid `0.8151` / `0.6696` → `fol_lbs` `0.9191` / `0.8493` → DQS `1.0053` / `1.0000` → `fol_dqs` `1.0055` / `1.0000` (stretch `1.3086 → 1.2498`). Live-vs-baked follower `maxVertDiff = 0`.
- **Motion retarget (`organicHumanoidA → B`, 30 Hz):** `idle` (`0.0092°`), `walk` (`0°`), `run` (`1.1831°`), `crawl` (`0.0004°`), `turn` (`0°`), `hunt` (`0.2084°`), `attack` (`0.1161°`), `unnatural` (`2.1674°`).
- **Node Helio G88 proxy budgets:** 8 rigged mesh projects `28.9–236.2 KiB` JSON, save/reopen `0.88–11.29 ms`, avg LBS/DQS solve `0.08–5.32 ms`, `≤26` bones, `4` influences.

## Third-party source and license registry

| Component / Source | Version / Ref | License | Commercial Roblox Export OK? | Benchmark & Rationale |
|---|---|---|---|---|
| Sculta Rust fork (`sculta-androidrust`) | `00e82449f6bc806a746f0d839e329c84250fed1c` | Repo contract | Existing | Pinned engine WASM |
| Three.js | `0.180.0` (vendored) | MIT | Yes | Editor renderer, `Skeleton`, `SkinnedMesh`, glTF interchange |
| ozz-animation | `0.15–0.17` ref | MIT | Yes (ref) | Runtime skeleton & root motion architecture |
| Godot Engine (`Skeleton3D` / `BoneMap`) | `4.3–4.8` ref | MIT | Yes (ref) | Rest/pose separation, ordered modifiers, canonical rest conjugation |
| Pinocchio | `4.1.0` ref | BSD-2-Clause | Yes (ref) | Kinematics/column-major frame rigor |
| Aristidou & Lasenby FABRIK / Allen Chou Swing-Twist | 2011 / 2018 papers | Academic / public math | Yes | Clean-room JS cone-clamped IK & singularity-safe decomposition |
| Kavan et al. DQS / Le & Hodgins CoR | TOG 2008 / 2016 | Academic papers | Preview/bake OK | Clean-room JS DQS/hybrid & half-angle followers |
| Khronos glTF 2.0 & glTF-Validator | `2.0` / `2.0.0-dev.3.10` | CC-BY 4.0 / Apache-2.0 | Yes | Skinning spec & independent validation target |
| meshoptimizer | `0.23.0` (repo engine) | MIT | Yes | Attribute-preserving mesh optimization |
| libigl BBW / Geometry Central Heat Method | `2.x` / MIT ref | MPL-2.0 / MIT | Yes (ref) | Inspires surface geodesic + heat diffusion |
| Geodesic Voxel Binding (Dionne & de Lasa 2013) | Paper | Academic ref | Yes (clean-room) | Per-shell sparse voxel scoping |
| Blender / Rigify / Bone Heat | `4.0.2` installed (QA); `4.x/5.x` ref | GPL-2.0/3.0-or-later | Assets OK; code not embedded | Headless GLB/FBX readback QA & behavioral ref |
| mGear | MIT ref | MIT | Yes (ref) | Multi-limb / appendage component naming |
| UniRig | SIGGRAPH 2025 | MIT | Yes (optional external) | Too heavy (PyTorch/GPU) for offline Helio G88 WebView |
| MakeHuman / MPFB2 | `2.0.17` (`afb9f53`) | Assets CC0 1.0; code GPL | Assets OK (excl. MHX) | Gap 3 reference; clean fixtures used on Gap 5 |
| robust-weight-transfer | Ref | MIT | Yes (ref) | Cross-topology weight transfer reference |
| Roblox Creator Docs (R15 / Modeling / Dynamic Heads) | Live 2026 spec | Platform docs | Yes | Limits enforced in `roblox-optimize.mjs` & `preflight.mjs` |

## Integration checklist (Gap 3 / Gap 4 overlap notes)

- `project-core.mjs` — untouched on startup `gap3`/`gap4`; v5 migration preserves v1–v4 saves.
- `preflight.mjs` (+1 line), `binary-fbx.mjs` (+23/-5 validation fix), `autorig.mjs` (additive G5.02), `app.mjs` (+2 lines), `index.html` (`#gap5-rig-panel`), `styles.css` (scoped block), `mcp-access.mjs` (+1 line array check), `mcp-editor.mjs` (+3 lines), `mcp-tools.mjs` + `mcp-relay/lib/tools.mjs` (37 Gap 5 tool defs).
- Re-check overlaps against live `gap3` (`7c10cff6`) and `gap4` (`daf94b3a`) inside a clean disposable integration branch only after owner approval. Never merge to `main` automatically.

## Milestone log

- **`51f8c8a` (Foundation, pushed):** Branched `gap5` from `dd86dcd6`, prepared engine/WASM, `rig-contract.mjs`, `project-core.mjs` v5, 10 fixtures. `npm run check`: 1,022/1,022.
- **`ed0202c` (Wave 1 merge):** Merged `gap5-skeleton` (`1fbc4db`), `gap5-binding` (`6a122a1`, `8fd579e`, `c15181b`), `gap5-deform` (`42d2566`, `ad4bbae`). `npm run check`: 1,080/1,080.
- **`17d8b18` / `8c04694` (Wave 2 merge, pushed):** Merged `gap5-skeleton` (`bdc9e4b`), `gap5-deform` (`a0f984a`). `npm run check`: 1,101/1,101.
- **`de8f5e4` / `29bfbbd` / `e153740` (4-worker Wave 3 merge):** Merged `skeleton2` (`5bc3a64`, G5.05 + panel), `binding2` (`0a1f428`, G5.07 + G5.02 + panel), `benchmarks` (`e4a3990`, 16 v5 §9 benchmarks), `export-qa` (`94b345e`, `binary-fbx.mjs` fix, Blender 4.0.2 12/12, touch harness).
- **Final integration commit (this update):** Wired `#gap5-rig-panel`, `gap5-rig-host.mjs`, 37 Gap 5 MCP tools (app + relay), `auto-weights.mjs` `.L_`/`.R_` fix, `mcp-access.mjs` array fix, updated `mcp-tools.test.mjs` & `gap5-binding-g506.test.mjs`, ran wired Playwright `390×844` + `limb-touch.py`, finalized `docs/gap5.md`. `npm run check`: **1,145 / 1,145 pass**.
