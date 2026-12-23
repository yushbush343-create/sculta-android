# Sculta Android — Gap 7 Physics & Simulation Progress Tracker

**Branch:** `gap7` (branched from verified merged Gaps 1–5 head `1d1d51619330e31e879926472e38d7889c2f0826`)  
**Started:** 2026-12-23  
**Status legend:** `verified` · `partial` · `failed` · `blocked` · `untested`

## Branch ancestry & parallel boundaries

| Branch | SHA | Notes |
|---|---|---|
| `merged-gap1-5` | `1d1d51619330e31e879926472e38d7889c2f0826` | Verified common ancestor / base of `gap7` |
| `gap6` | `b9555a4d54f2c21913afcb736da09982345ff857` | Concurrent animation branch (read-only; untouched) |
| `main` | `7f83c831f60110c18762905cd44aa5d2648b7431` | Untouched |
| `gap7` | active | Coordinator pushes verified milestones |

`merge-base(origin/merged-gap1-5, origin/gap6)` = `1d1d51619330e31e879926472e38d7889c2f0826`.

## G7.01 — Baseline audit

- **Existing dependencies (`merged-gap1-5`):** `jolt-physics@^1.1.2`, `three@0.180.0`, `three-mesh-bvh@0.10.1`.
- **Existing physics/simulation modules (preserved intact):**
  - `physics-core.mjs` (180 lines) — Jolt rigid-body wrapper (`box`, `sphere`, `capsule`; `fixed`, `point`, `hinge`, `distance`; limits: 256 bodies, 128 constraints, 1800 frames).
  - `fluid-core.mjs` (164 lines) — basic smoke grid helper (`TIERS`, `createSmoke`, `Governor`).
  - `particles-core.mjs` (231 lines) — emitter & curve sampling.
  - `clothing.mjs` (210 lines) & `wardrobe-collider.mjs` (187 lines) — Gap 3 garment cloth & self-collision.
  - `springs.mjs` (221 lines) — secondary motion springs for hair/cloth/tails/wings.
  - `effects-core.mjs` (40 lines) — effects recipe encoding.
- **Engine / WASM:** `sculta.wasm` (`00e82449`, 1,681,115 B), Three.js `0.180.0`, manifold-3d `4.0.0`, meshoptimizer `0.23.0`, jolt-physics `1.1.2`.
- **Baseline `npm run check` (`1d1d516`):** **1,322 / 1,325 pass**, 0 failed, 3 skipped, 320.2 s (`BASELINE_EXIT=0`, Node `v22.23.5`).
- **Focused `physics-contract.test.mjs` + `project-core.test.mjs`:** **29 / 29 pass**, 0 failed, 0 skipped.
- **Tools available:** Node `v22.23.5`, Python Playwright + `/usr/bin/google-chrome`, Blender `4.0.2`, Android SDK `33.0.2/34.0.0/35.0.0`, Gradle `8.8`. Unavailable: Roblox Studio, physical Tecno Spark 10 Pro.

## Shared contracts (`physics-contract.mjs` + `project-core.mjs`)

- Schema: `sculta.physics-scene` v1 (optional additive `physicsScene` field in `project-core.mjs` keeping `VERSION = 5`, matching `gap6`'s `graphDraft` pattern so future Gap 6+7 integration merges cleanly).
- Bake contract: `sculta.physics-bake` v1 (`object`, `skeleton`, `vertex-cache`, `mesh-sequence`, `flipbook`; explicitly rejects `topologyChanging: true` labeled as `'skeleton'`).
- Conventions: right-handed Y-up, meters (`m`), seconds (`s`), fixed dt `1/60`s, bounded catch-up, deterministic Mulberry32 PRNG, quaternion `[x,y,z,w]`, single transform writer per target (`simulation` vs `animation`).

## Original 10 mandatory requirements

| # | Priority | Requirement | Status | Mapped Phases |
|---|---|---|---|---|
| 1 | 🔴 | Complete multi-object physics scene editor | `untested` | G7.04–G7.06 |
| 2 | 🔴 | Soft-body simulation | `untested` | G7.08–G7.10 |
| 3 | 🔴 | Realistic liquid simulation | `untested` | G7.14–G7.18 |
| 4 | 🔴 | Volumetric smoke and fire | `untested` | G7.19–G7.23 |
| 5 | 🔴 | Destruction and fracture simulation | `untested` | G7.24–G7.25 |
| 6 | 🔴 | Vehicle and ragdoll physics | `untested` | G7.26–G7.28 |
| 7 | 🟠 | Rigid-body constraints and collision editing | `untested` | G7.06–G7.07 |
| 8 | 🟠 | Cloth simulation and collision handling | `untested` | G7.11–G7.13 |
| 9 | 🟠 | Physics baking into editable animation | `untested` | G7.29–G7.31 |
| 10 | 🟡 | Sustained Android physics performance | `blocked` | G7.32, G7.34–G7.35 (physical Tecno Spark 10 Pro unavailable) |

## 35-phase roadmap & 10-agent ownership

### A. Foundations and scene editor
- [ ] G7.01 — Audit existing physics/sim architecture & pin baseline (`coordinator`) — `partial`
- [ ] G7.02 — Compare candidate engines (`rigid`, Sonnet 5.5 Med) — `untested`
- [ ] G7.03 — Physics scene & bake contract + v5 additive persistence (`coordinator`) — `partial`
- [ ] G7.04 — Multi-object rigid bodies (`rigid`, Sonnet 5.5 Med) — `untested`
- [ ] G7.05 — Touch-friendly physics scene editor UI/MCP (`perf-qa`, Helium Med) — `untested`
- [ ] G7.06 — Collider editing & dynamic concave rejection (`rigid`, Sonnet 5.5 Med) — `untested`
- [ ] G7.07 — Constraints (7 types, motors, limits, break) (`constraints`, Sonnet 5.5 Med) — `untested`

### B. Soft bodies and cloth
- [ ] G7.08 — XPBD/PBD/FEM comparison & solver (`softbody`, Sonnet 5.5 Med) — `untested`
- [ ] G7.09 — Soft-body deformation & volume preservation (`softbody`, Sonnet 5.5 Med) — `untested`
- [ ] G7.10 — Soft-body collision, self-collision, pinning, coupling (`softbody`, Sonnet 5.5 Med) — `untested`
- [ ] G7.11 — Cloth authoring & presets (`cloth`, Helium Med) — `untested`
- [ ] G7.12 — Cloth self-collision & Gap 3 wardrobe comparison (`cloth`, Helium Med) — `untested`
- [ ] G7.13 — Deformable caching, LOD & topology-safe bake (`cloth`, Helium Med) — `untested`

### C. Liquids
- [ ] G7.14 — FLIP/APIC vs SPH/PBF vs grid evaluation (`liquids`, Sonnet 5.5 Med) — `untested`
- [ ] G7.15 — Liquid domain, emitters, drains, viscosity, tension (`liquids`, Sonnet 5.5 Med) — `untested`
- [ ] G7.16 — Liquid-solid coupling & moving obstacles (`liquids`, Sonnet 5.5 Med) — `untested`
- [ ] G7.17 — Surface reconstruction, normals, foam, Gap 4 hook (`liquids`, Sonnet 5.5 Med) — `untested`
- [ ] G7.18 — Liquid cache, scrubbing, cancel & mesh sequence (`liquids`, Sonnet 5.5 Med) — `untested`

### D. Volumetric smoke and fire
- [ ] G7.19 — Grid/sparse gas solver evaluation (`volumes`, Helium Med) — `untested`
- [ ] G7.20 — Smoke emitters, buoyancy, vorticity, wind, obstacles (`volumes`, Helium Med) — `untested`
- [ ] G7.21 — Fire fuel, temperature, combustion, cooling, smoke (`volumes`, Helium Med) — `untested`
- [ ] G7.22 — Volume rendering, lighting, shadows, adaptive preview (`volumes`, Helium Med) — `untested`
- [ ] G7.23 — Volume cache, offline bake & flipbook export (`volumes`, Helium Med) — `untested`

### E. Destruction, vehicles and ragdolls
- [ ] G7.24 — Seeded Voronoi/half-space fracture (`fracture`, Helium Med) — `untested`
- [ ] G7.25 — Breakable bonds, impact, progressive failure, budgets (`fracture`, Helium Med) — `untested`
- [ ] G7.26 — Vehicle chassis, wheels, suspension, steering, traction (`constraints`, Sonnet 5.5 Med) — `untested`
- [ ] G7.27 — Ragdoll generation from skeletons (`ragdoll`, Helium Med) — `untested`
- [ ] G7.28 — Animated-to-ragdoll transitions & Gap 6 adapter (`ragdoll`, Helium Med) — `untested`

### F. Baking, integration and production validation
- [ ] G7.29 — Rigid & ragdoll track baking (`baking`, Sonnet 5.5 Med) — `untested`
- [ ] G7.30 — Deformable/fracture/liquid/volume bake caches (`baking`, Sonnet 5.5 Med) — `untested`
- [ ] G7.31 — Editor, project, undo, MCP & export integration (`coordinator`) — `untested`
- [ ] G7.32 — Android CPU/GPU profiles, pooling, broadphase (`perf-qa`, Helium Med) — `untested`
- [ ] G7.33 — Roblox export workflows & preflight (`baking`, Sonnet 5.5 Med) — `untested`
- [ ] G7.34 — 20-fixture §9 production benchmark suite (`perf-qa`, Helium Med) — `untested`
- [ ] G7.35 — Final acceptance audit, Blender QA, APK, device/Studio status (`coordinator`) — `untested`

## Gap 6 coordination notes

- Gap 6 (`b9555a4`) modifies `project-core.mjs` with additive `graphDraft` (keeping `VERSION = 5`), plus `animation-core.mjs`, `viewport.mjs`, `app.mjs`, `index.html`, `styles.css`.
- Gap 7 keeps `VERSION = 5`, uses additive `physicsScene`, and puts its UI inside `#gap7-physics-panel` with a dedicated `gap7-physics-host.mjs` bridge to minimize merge conflicts.

## Third-party source and license registry

_Populated from worker notes (`docs/gap7-notes/*.md`) after coordinator review._

## Milestone log

- **Foundation (pending commit):** Branched `gap7` from `1d1d516`, installed `jolt-physics` + reused pinned WASM/Three.js, created `physics-contract.mjs`, added optional `physicsScene` to `project-core.mjs` v5, added `tests/physics-contract.test.mjs`, initialized `docs/gap7.md`.
