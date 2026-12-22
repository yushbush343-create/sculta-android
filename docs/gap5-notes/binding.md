# Gap 5 Binding Worker Notes (`gap5-binding`)

Owner: `binding`  
Phases: G5.01, G5.03, G5.06, G5.07, G5.02  
Contract: `app/src/main/assets/js/rig-contract.mjs` (`sculta.rig-ext` v1)

## New `node --check` targets

- `app/src/main/assets/js/rigid-bind.mjs`

---

## G5.01 — Rigid blocky character rigging

### Module
- `app/src/main/assets/js/rigid-bind.mjs` (pure JS, zero external dependencies, zero Three.js imports)
- Tests: `tests/gap5-binding-g501.test.mjs` (8 tests including 200 seeded randomized pose trials and R15 `Harbor`/`Summit` adapter checks)

### Research & free/OSS alternatives (≥ 3 compared)

| Source / Reference | Version / Ref | License | Commercial Roblox Export OK? | Strengths & Weaknesses vs Sculta |
|---|---|---|---|---|
| **Roblox Creator Docs — Character Bodies / R15** (`create.roblox.com/docs/avatar/character-bodies/specifications`) | Live 2026 spec | Documentation / platform spec | Yes (official target spec) | Defines 15 rigid parts, `Motor6D`/joint hierarchy, 19 attachments, triangle budgets (10,742 total), and 4-influence skinning. Does not supply a general multi-segment rigid editor or non-R15 blocky rigging pipeline. |
| **Three.js `SkinnedMesh` & `Skeleton`** (`github.com/mrdoob/three.js`) | `0.180.0` (vendored) | MIT | Yes | Clean GPU skinning with `skinIndex`/`skinWeight` attributes and shared `Skeleton`. Lacks segment detection, collision-intent metadata, pure undo-safe editing ops, and automated pose-integrity/gap verification. |
| **Khronos glTF 2.0 Skinning Specification** (`github.com/KhronosGroup/glTF`) | `2.0` | CC-BY 4.0 / open spec | Yes | Standardizes `JOINTS_0`/`WEIGHTS_0`, non-negative weights summing to 1, and inverse bind matrices. Rigid parts simply set `[1, 0, 0, 0]`. Does not model connectors or collision intent without extensions. |
| **Blender Rigid Bone Parenting / Weight Lock** (`github.com/blender/blender`) | `4.x / 5.x` reference | GPL-2.0-or-later | Assets exported yes; code cannot be embedded in MIT/non-GPL app | Supports both `OBJECT` bone parenting and weight=1.0 vertex groups with rich modifiers. Too heavy and GPL-restricted for embedding directly in Android WebView; used only as behavioral reference. |

### Benchmark / comparison against existing Sculta code
- Existing `r15.mjs` only builds/validates two fixed 15-part R15 starters (`Harbor` and `Summit`) with hardcoded geometry and no general segment-to-bone binding, split/merge, pivot/connector/collision metadata, or pose-integrity audit across arbitrary angles.
- `rigid-bind.mjs` generalizes rigid 1.0 binding to **any** segmented blocky rig (including accessories like `backpack`), detects connected shells automatically, stores pivot/connector/collision/proportions inside `sculta.rig-ext` v1 (`boneMeta[boneId].attachment`), runs pure `(doc, args) => Result<newDoc>` ops for exact undo/redo, and adapts existing `r15.mjs` starters via `r15ToRigidDoc(root)` without modifying `r15.mjs`.
- Verification metrics (all passing):
  - `blockyHumanoid` (7 segments, 0–180° on X/Y/Z): `nonRigidVertices = 0`, `maxEdgeError < 1e-4`, `maxAreaError < 1e-4`, `maxConnectorGap < 1e-4`.
  - 200 seeded random rigid poses (±180°): exact intra-segment edge preservation `< 1e-4`.
  - R15 `Harbor` & `Summit` (15 parts each, 0–120° on X/Z): `nonRigidVertices = 0`, `maxEdgeError < 1e-4`.
  - `project-core.mjs` v5 round-trip preserves rigid `boneMeta` and collision intent; v4 migration strips extension cleanly.

### Open items
- Visual touch/Playwright verification of rigid blocky controls awaits coordinator wiring `rig-binding-panel.mjs` into `index.html`/`app.mjs`.
- Physical Roblox Studio import check remains blocked in remote Linux VM.
