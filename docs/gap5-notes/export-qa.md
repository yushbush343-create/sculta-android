# Gap 5 Export QA Notes (`export-qa` / `gap5-export`)

**Branch:** `gap5-export` (base `8c04694`)  
**Date:** 2026-12-22  
**Owned files touched:**
- `app/src/main/assets/js/binary-fbx.mjs` (narrow skin-weight validation fix)
- `tests/gap5-export-roundtrip.test.mjs` (new independent GLB 2.0 + binary FBX 7.4 + ASCII FBX round-trip test suite)
- `tests/gap5-rig-touch.py` (new Playwright 390×844 touch harness supporting wired and smoke modes)
- `docs/gap5-notes/export-qa.md` (this report)

No shared files (`index.html`, `styles.css`, `app.mjs`, `viewport.mjs`, `workspaces.mjs`, `mcp-tools.mjs`, `project-core.mjs`, `rig-contract.mjs`, `package.json`, `docs/gap5.md`) were edited. No competing FBX exporter was added.

## Defect found and fixed in `app/src/main/assets/js/binary-fbx.mjs`

Before the fix, `binaryFbx()` accepted malformed `SkinnedMesh` bindings with silent data loss or raw `TypeError` crashes:

| Malformed input | Before fix | After fix |
|---|---|---|
| `>4` influences (`itemSize: 8`) | Silently succeeded (dropped slots 4–7) | Throws `FBX skinning requires exactly four skinIndex/skinWeight slots per vertex.` |
| Unassigned vertex (`weight sum = 0`) | Silently succeeded | Throws `Unassigned FBX skin vertex <i>.` |
| Negative weight (`-0.5`) | Silently succeeded (dropped slot) | Throws `Invalid or negative FBX skin weight at vertex <i>.` |
| Non-finite weight (`NaN`/`Infinity`) | Silently succeeded (dropped slot) | Throws `Invalid or negative FBX skin weight at vertex <i>.` |
| Unnormalized weights (`sum = 0.5`) | Silently succeeded | Throws `Unnormalized FBX skin weights at vertex <i>.` (tol `1e-3`) |
| Out-of-range bone index (`9`) | Raw `TypeError: Cannot read properties of undefined` | Throws `Out-of-range FBX bone index 9 at vertex <i>.` |
| Missing `skinIndex`/`skinWeight` | Raw `TypeError: Cannot read properties of undefined` | Throws `FBX skinning requires exactly four skinIndex/skinWeight slots per vertex.` |

**Follow-up note (not changed here):** `binary-fbx.mjs` `clean()` truncates model/bone names to 60 characters, whereas `roblox-optimize.mjs` and `preflight.mjs` allow up to 100 characters for Roblox `EditableMesh`. Documented rather than changed to keep the diff strictly narrow.

## G5.15 independent GLB 2.0 + binary FBX 7.4 round-trip (`tests/gap5-export-roundtrip.test.mjs`)

**Command:** `node --test tests/gap5-export-roundtrip.test.mjs` — **10 / 10 passing, 0 failed, 0.84 s**

Every archetype was exported via Three.js `GLTFExporter` (binary GLB) and `binaryFbx` (FBX 7.4), then read back with:
1. Standalone independent GLB 2.0 chunk/JSON/accessor parser (verifying magic `0x46546C67`, version `2`, chunk alignment/bounds, joint hierarchy, `worldRest * IBM ≈ I`, 4-slot normalized nonnegative finite weights, `TEXCOORD_0`, PBR material preservation, animation tracks, and live-vs-exported LBS vertex parity).
2. `preflight.mjs` `verifyBytes()` + Three.js `GLTFLoader.parseAsync()` + `skinned-clip-audit.mjs` `auditImportedPoseClip()`.
3. Standalone independent binary FBX 7.4 node/property parser (verifying `Kaydara FBX Binary  \0\x1a\0`, version `7400`, `Definitions.Count`, zero dangling `Connections`, `LimbNode` hierarchy/names, `BindPose` `NbPoseNodes`, `Cluster` weight normalization across all clusters, `TransformLink * Transform ≈ TransformAssociateModel`, strictly increasing `KeyTime`, finite `KeyValueFloat`, `LayerElementUV`, and live-vs-exported posed vertex parity).

| Archetype | GLB bytes | GLB `maxIbmErr` | GLB `maxWeightDrift` | GLB `poseErr` | FBX bytes | FBX `maxBindErr` | FBX `maxWeightDrift` | FBX `poseErr` | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `blockyHumanoid` (rigid + `pack`) | 12,400 | `4.77e-8` | `0` | `1.20e-7` | 55,680 | `0` | `0` | `1.79e-8` (Y) / `8.94e-9` (Z 0.5×) | `maxInf=1`, `packDelta=0.266` |
| `organicHumanoidA` (smooth 4-slot) | 51,384 | `5.72e-8` | `3.35e-8` | `1.11e-7` | 134,336 | `0` | `3.35e-8` | `1.27e-8` | `17` bones, `534` verts, `auditImportedPoseClip` OK |
| `quadruped` (multi-limb + tail) | 42,640 | `2.86e-8` | `3.73e-8` | `7.26e-8` | 126,208 | `0` | `3.73e-8` | `3.75e-8` | `19` bones, `394` verts, `36` FBX curves |
| `corrective` (half-angle follower) | 51,732 | `5.72e-8` | `3.73e-8` | `1.14e-7` | 128,048 | `0` | `3.73e-8` | `1.07e-8` | `elbow.L_half` baked, `bulgeScale=1.104` |
| `faceRig` (baked bone tracks) | 25,812 | `3.58e-9` | `1.49e-8` | `5.37e-9` | 138,240 | `0` | `1.49e-8` | `2.53e-9` | `13` animated face bones, `117` FBX curves |
| `robloxOptimized` (6→4 + prune + root clear) | 48,620 | `5.72e-8` | `3.73e-8` | `1.09e-7` | 118,240 | `0` | `3.73e-8` | `9.65e-9` | `18→17` bones, `preflight(..., 'roblox')` 0 errors |
| `siblingRestRot` (non-identity rest quat, Z-up 0.5×) | — | — | — | `5.46e-8` | 12,416 | `0` | — | `2.37e-9` | Confirms `ZYX ↔ eEulerXYZ` parity |

ASCII FBX (`fbx-export-core.mjs`) round-trip verified header, `Definitions` counts, `LayerElementUV` V-flip (`1 - v`), `Connections`, and rejection of empty meshes / invalid UVs / out-of-range indices.

## Headless Blender 4.0.2 import readback

- **Blender:** `4.0.2` (`/usr/bin/blender`), installed `python3-numpy 1.26.4+ds-6ubuntu1` (required by both `io_scene_gltf2` and `io_scene_fbx` in system Blender).
- **Exports directory (scratch, untracked):** `/home/antigravity/.gemini/jetski/brain/2d504b8da17f6911df11c5759ee8bb5a/scratch/gap5-exports`
- **Command:** `/usr/bin/blender --background --python-exit-code 1 --python-expr "<import all 6 GLB + 6 binary FBX, check bones, verts, UVs, materials, vertex-group weight normalization, actions/fcurves, and evaluated mesh displacement between frame start and mid>"`
- **Result:** **`ALL_BLENDER_QA_PASSED 12`** (exit code 0, zero unassigned vertices, zero weight drift).

| Archetype | Format | Bones | Verts | UV layers | Material | Weight drift | Unassigned | Max inf | Actions / FCurves | Max frame disp |
|---|---|---:|---:|---:|---|---:|---:|---:|---:|---:|
| `blockyHumanoid` | GLB | 12/12 | 56 | 1 | `blockyHumanoid_Mat` | 0.0 | 0 | 1 | 1 / 30 | 0.76892 |
| `blockyHumanoid` | FBX | 12/12 | 56 | 1 | `blockyHumanoid_Mat` | 0.0 | 0 | 1 | 1 / 30 | 0.76892 |
| `organicHumanoidA` | GLB | 17/17 | 534 | 1 | `organicHumanoidA_Mat` | 0.0 | 0 | 4 | 1 / 20 | 0.42755 |
| `organicHumanoidA` | FBX | 17/17 | 534 | 1 | `organicHumanoidA_Mat` | 0.0 | 0 | 4 | 1 / 20 | 0.42755 |
| `quadruped` | GLB | 19/19 | 394 | 1 | `quadruped_Mat` | 0.0 | 0 | 4 | 1 / 20 | 0.11046 |
| `quadruped` | FBX | 19/19 | 394 | 1 | `quadruped_Mat` | 0.0 | 0 | 4 | 1 / 20 | 0.11049 |
| `corrective` | GLB | 18/18 | 534 | 1 | `organicHumanoidA_Mat` | 0.0 | 0 | 4 | 1 / 20 | 0.46429 |
| `corrective` | FBX | 18/18 | 534 | 1 | `organicHumanoidA_Mat` | 0.0 | 0 | 4 | 1 / 20 | 0.46429 |
| `faceRig` | GLB | 14/14 | 40 | 1 | `faceRig_Mat` | 0.0 | 0 | 4 | 1 / 130 | 0.03467 |
| `faceRig` | FBX | 14/14 | 40 | 1 | `faceRig_Mat` | 0.0 | 0 | 4 | 1 / 130 | 0.03467 |
| `robloxOptimized` | GLB | 17/17 | 534 | 1 | `organicHumanoidA_Mat` | 0.0 | 0 | 4 | 1 / 10 | 0.32637 |
| `robloxOptimized` | FBX | 17/17 | 534 | 1 | `organicHumanoidA_Mat` | 0.0 | 0 | 4 | 1 / 10 | 0.32637 |

## Playwright mobile touch harness (`390×844`, `has_touch=True`, SwiftShader)

- **Browser:** `/usr/bin/google-chrome` with Python Playwright.
- **Baseline `tests/limb-touch.py`:**
  - Command: `CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome python3 tests/limb-touch.py`
  - Result: **PASS** (`PASS IK FK, target and pole touch drags and cancellation, twist persistence, corrective, blending, animation, project and GLB`).
- **New `tests/gap5-rig-touch.py`:**
  - Command: `python3 tests/gap5-rig-touch.py`
  - Result: **PASS** (smoke mode while `#gap5-rig-panel` is not yet wired into `index.html`):
    - Mounted `registerDeformPanel()` inside `#gap5-rig-panel` / `#gap5-rig-deform-root`.
    - Verified all 4 touch targets are `44px` tall.
    - Tapped `Validate Rig`, `Audit Roblox` (`Prunable: 1`), and `Optimize for Roblox` (`4 → 3 bones`).
    - Verified in-browser `GLTFExporter` + `binaryFbx` export readback (`bones=3`, `glb=2824B`, `fbx=14112B`).
    - Zero `pageerror`s and zero asset/JS console errors (filters only static-server `<meta>` `frame-ancestors` CSP notice and `/favicon.ico` 404).
- **Note on `tests/binary-fbx-touch.py`:** Untouched (outside owned files); it calls `shutil.which('chromium')` without falling back to `CHROMIUM_EXECUTABLE_PATH` or `/usr/bin/google-chrome`.

## Verification (`npm run check`)

- **Command:** `npm run check`
- **Result:** **1,111 / 1,111 passing, 0 failed, 0 skipped** (71.6 s), including `node --check app/src/main/assets/js/binary-fbx.mjs` run separately.

## Open / blocked items

1. **Roblox Studio import verification** — `blocked` (Studio unavailable on Linux VM).
2. **Physical Android device (Tecno Spark 10 Pro / Helio G88 WebView) verification** — `blocked` (no physical device attached).
3. **Wired-mode touch pass (`python3 tests/gap5-rig-touch.py --require-wired`)** — pending coordinator integration of `#gap5-rig-panel`, `#gap5-rig-skeleton-root`, `#gap5-rig-binding-root`, and `#gap5-rig-deform-root` into `index.html` / `app.mjs`.
4. **ASCII FBX Blender import** — Blender 4.0.2 natively imports binary FBX only; ASCII FBX was verified by independent text/structure + UV V-flip checks and `verifyBytes(..., 'fbx')`.
5. **61–100 char bone names in `binary-fbx.mjs`** — `clean()` truncates at 60 chars vs Roblox `EditableMesh` 100-char limit (candidate follow-up during integration).
6. **Gap 3 + Gap 4 textured creature export** — deferred until three-gap integration.
