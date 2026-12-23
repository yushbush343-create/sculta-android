# Gap 7 Worker Notes — `perf-qa` (G7.05, G7.32, G7.34)

**Branch:** `gap7-perf-qa`  
**Worktree:** `/home/antigravity/yushbush343-create/sculta-gap7-perf-qa`  
**Phases owned:** G7.05 (UI panel/MCP), G7.32 (Android perf/profiles/pooling/broadphase), G7.34 (20-fixture §9 production benchmarks)

## Owned files

- `app/src/main/assets/js/physics-perf.mjs`
- `app/src/main/assets/js/physics-panel.mjs`
- `tests/fixtures/gap7-benchmarks.mjs`
- `tests/gap7-benchmarks.test.mjs`
- `tests/gap7-physics-touch.py`
- `docs/gap7-notes/perf-qa.md`

No shared files (`index.html`, `styles.css`, `app.mjs`, `viewport.mjs`, `mcp-*`, `project-core.mjs`, `physics-contract.mjs`, `package.json`, `docs/gap7.md`, `docs/THIRD_PARTY.md`) were modified.

## G7.32 — Quality profiles & runtime primitives (`physics-perf.mjs`)

Target device: **Tecno Spark 10 Pro** (Android 13, MediaTek Helio G88, Mali-G52 MC2, 8 GB RAM).  
All profiles enforce `allowExportDowngrade: false` so export quality is never silently reduced.

| Profile | Bodies | Constraints | Soft Verts | Cloth Verts | Liquid Particles | Volume Voxels | Fragments | Max Substeps | Solver Iters | Target Frame (ms) | Target Step (ms) | Target Mem (MB) | Live Volumetrics |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `low` | 64 | 32 | 512 | 600 | 1,500 | 32,768 (32³) | 48 | 2 | 4 | 33.33 | 8.0 | 256 | no |
| `balanced` | 128 | 64 | 1,536 | 1,600 | 4,000 | 65,536 | 96 | 4 | 8 | 33.33 | 12.0 | 512 | yes |
| `high` | 256 | 128 | 4,096 | 4,096 | 12,000 | 262,144 (64³) | 256 | 6 | 12 | 16.67 | 10.0 | 1,024 | yes |
| `offline-bake` | 1,024 | 512 | 16,384 | 16,384 | 100,000 | 2,097,152 (128³) | 1,024 | 8 | 20 | 250.0 | 200.0 | 2,048 | yes |
| `custom` | 128 | 64 | 1,536 | 1,600 | 4,000 | 65,536 | 96 | 4 | 8 | 33.33 | 12.0 | 512 | yes |

Primitives implemented (standalone, importing only `./physics-contract.mjs`):
- `resolveProfile`, `measureSceneComplexity`, `checkSceneBudget`
- `createSpatialHash(cellSize)` — deterministic 3D grid broadphase with reusable bucket arrays, `upsert`, `remove`, `clear`, `queryPairs`, `queryAabb`, `stats`
- `createSleepController(opts)` — per-body idle timer for dynamic bodies, `update`, `isSleeping`, `wake`, `wakeAll`, `reset`
- `createBufferPool(opts)` — `Float32Array`/`Uint32Array` power-of-two bucket pool with zero-leak tracking, double-release/foreign-buffer guards, optional zero-on-release
- `createAdaptiveSubstepTuner(opts)` — EMA-smoothed substep cap wrapping `advanceFixedSteps`
- `createBudgetMonitor(profile, opts)` — computes `p50FrameMs`, `p95FrameMs`, `p50StepMs`, `p95StepMs`, `droppedSteps`, `peakMemoryMb`, `overBudget`, `warnings`
- `createCancelToken`, `runCancelableSteps` — cooperative cancellation returning `lastSafeSnapshot` without corrupting caller scenes

## G7.05 — Standalone physics scene editor panel & MCP (`physics-panel.mjs`)

- Exports `registerPhysicsPanel(host)` guarded with `assertPhysicsPanelHost(host)`.
  - Unique DOM IDs prefixed with `gap7-physics-*`.
  - Every button, select, and input enforces `minHeight: 44px` (verified in Chromium touch harness: 18/18 visible controls at 44px).
  - Selection & multi-select, body inspector (mode, mass, apply), profile picker, play/pause/step/reset, undo/redo, debug viz toggle, validate/budget buttons, `role="status"` live region, `dispose()`.
  - Works in both browser DOM and headless Node mock hosts.
- Exports `PHYSICS_MCP_TOOLS` (23 tools, frozen, validated at module load with `validatePhysicsMcpTools`):
  1. `sculta_phys_scene_inspect`
  2. `sculta_phys_add_body`
  3. `sculta_phys_update_body`
  4. `sculta_phys_remove_body` (approval-gated)
  5. `sculta_phys_add_collider` (rejects dynamic concave `triangleMesh`)
  6. `sculta_phys_update_collider`
  7. `sculta_phys_remove_collider` (approval-gated)
  8. `sculta_phys_add_constraint`
  9. `sculta_phys_update_constraint`
  10. `sculta_phys_remove_constraint` (approval-gated)
  11. `sculta_phys_add_emitter` (`liquid`, `smoke`, `fire`)
  12. `sculta_phys_add_fracture` (bounded fragment budget 2–1024)
  13. `sculta_phys_set_settings`
  14. `sculta_phys_play`
  15. `sculta_phys_pause`
  16. `sculta_phys_step` (clamped 1–240)
  17. `sculta_phys_reset` (approval-gated)
  18. `sculta_phys_undo`
  19. `sculta_phys_redo`
  20. `sculta_phys_bake` (approval-gated; rejects `topologyChanging: true` labeled as `skeleton`)
  21. `sculta_phys_cache_inspect`
  22. `sculta_phys_benchmark`
  23. `sculta_phys_export` (warns when exporting live liquids/volumes to Roblox)

## G7.34 — 20 §9 benchmark fixtures (`tests/fixtures/gap7-benchmarks.mjs`)

All 20 named §9 scenes are defined with deterministic seeds, pure-JS 64-bit FNV-1a `assetHash`, reference method, quantitative tolerances, reference budgets, and valid `sculta.physics-scene` v1 documents verified via `project-core.mjs` v5 round-trip:

1. `stacked-crates` (seed 1001, `balanced`)
2. `swinging-door-chain` (seed 1002, `balanced`)
3. `compound-collider-course` (seed 1003, `balanced`)
4. `deformable-creature-limb` (seed 1004, `balanced`)
5. `bouncing-soft-object` (seed 1005, `balanced`)
6. `cloth-flag` (seed 1006, `balanced`)
7. `garment-moving-humanoid` (seed 1007, `balanced`)
8. `dam-break` (seed 1008, `balanced`)
9. `viscous-pour` (seed 1009, `balanced`)
10. `moving-liquid-obstacle` (seed 1010, `balanced`)
11. `smoke-plume` (seed 1011, `balanced`)
12. `fire-smoke-room` (seed 1012, `balanced`)
13. `fractured-wall` (seed 1013, `balanced`)
14. `breakable-bridge` (seed 1014, `balanced`)
15. `suspension-vehicle` (seed 1015, `balanced`)
16. `humanoid-ragdoll` (seed 1016, `balanced`)
17. `multi-limb-creature-ragdoll` (seed 1017, `balanced`)
18. `animated-to-physics-transition` (seed 1018, `balanced`)
19. `mixed-horror-scene` (seed 1019, `high`)
20. `baked-cinematic` (seed 1020, `offline-bake`)

## Verification commands & results

- `node --check app/src/main/assets/js/physics-perf.mjs` — PASS
- `node --check app/src/main/assets/js/physics-panel.mjs` — PASS
- `node --check tests/fixtures/gap7-benchmarks.mjs` — PASS
- `node --check tests/gap7-benchmarks.test.mjs` — PASS
- `node --test tests/gap7-benchmarks.test.mjs` — **12/12 pass**, 0 fail, 0 skipped
- `python3 tests/gap7-physics-touch.py` — **PASS** (smoke mode, 390×844 `has_touch=True`, SwiftShader, 18 visible controls verified at 44px, zero page/console errors)

## Limitations / open items

- Physical **Tecno Spark 10 Pro** (Helio G88, Mali-G52 MC2) is unavailable in this environment; 20-minute sustained thermal/battery/frame-time measurements remain `blocked`. Profile numbers are baseline targets, not measured phone telemetry.
- **Roblox Studio** is unavailable for import validation of exported proxies/tracks/flipbooks.
- `tests/gap7-physics-touch.py --require-wired` requires coordinator wiring of `#gap7-physics-panel` and `#gap7-physics-root` into `index.html` / `app.mjs`.
