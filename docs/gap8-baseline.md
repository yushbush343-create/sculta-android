# Gap 8 baseline (G8.01)

Taken on 2026-12-23 from the code on branch `gap8` and its base `1d1d516`. Machine: 4 virtual CPUs, Node 22.24, no GPU, no phone.

## What existed before gap 8
| Module | What it does | Limits in the code | Used by |
|---|---|---|---|
| `particles-core.mjs` | Seeded emitters, life curves, bursts, trails, presets | 16 emitters, 2,000 per emitter, 5,000 in all | `effects-core`, `effects-film` |
| `fluid-core.mjs` | 2D smoke grid, frame-time governor, sprite fallback | 8 to 128 cells, 1 to 40 iterations | `effects-core`, `effects-film` |
| `effects-core.mjs`, `effects.mjs`, `effects-film.mjs`, `effects-worker.mjs` | The "effects" recipe and panel (`fx-*`): physics, particles, smoke, light, sound, saved as `workspace.effects` | Drawn on a 2D canvas over a rendered frame and exported as AVI. Not live in the 3D viewport | `app.mjs`, `project-core.mjs` |
| `budget-core.mjs` | `TierGovernor`: steps quality down on slow frames | | `fluid-core`, `vfx-volume`, `vfx-quality` |

`volume-solver.mjs` and `volume-render.mjs` (2D and 3D gas) were not in the base; they were copied unchanged from gap 7.

**Decision:** the old recipe keeps its own modules and its own saved field. Gap 8 adds `vfx-*.mjs` and `workspace.vfx`, so existing projects open unchanged.
Reused: `TierGovernor`, `bezierProgress` and the gap 7 solver. Not extended: `particles-core`, which allocates per particle and stops at 5,000.

## Smoke today (gap 8)
`vfx-volume.mjs` runs smoke, fire and explosions on the gap 7 solver at 30 ticks per second on the **main thread**. Clouds and fog are a baked
noise field. Grids are 20, 28 or 40 cells on the longest side, with a one-cell-deep `flat` fallback. `vfx-volume-render.mjs` ray-marches them in WebGL2.
Measured tick times are in `docs/gap8-notes/volume.md`.

## Render backends
| Backend | State |
|---|---|
| three.js r180 `WebGLRenderer` (WebGL2) | The only drawing path in the viewport. Antialiased, pixel ratio up to 1.75, ACES tone mapping |
| CPU particle simulation (`vfx-sim`) | What the app runs |
| GPU particle simulation (`vfx-gpu`, WebGL2 transform feedback) | Built, falls back to the CPU; not used by the viewport on this commit |
| WebGPU | Not used and not assumed anywhere |

The app is an Android WebView, minSdk 26, targetSdk 34.

## Regression results
| Code | Command | Result |
|---|---|---|
| Base `1d1d516`, engine linked | `npm run check` | 1325 tests, 1325 pass, 0 fail (20 min on the busy machine) |
| `gap8` at `c3d116e` | `npm run check` | 1609 tests, 1609 pass, 0 fail, 154 s (lead's run) |
| `gap8` with this round's timeline and quality files, not yet wired | all `tests/gap8-*.test.mjs`, MCP tools, project core, animation editor | 341 tests, 341 pass. The other suites do not import the changed files and were not repeated |

Without the prepared engine and three.js, 119 of the older tests fail for that reason alone. Run `./scripts/prepare-engine.sh` before comparing.

## Budgets
Targets chosen for gap 8, to be corrected by the phone figures. "Script" is simulation plus upload.

| Budget | Target | How to measure | Now |
|---|---|---|---|
| Script, 5,000 particles with light forces | 4 ms median on the phone | benchmark below | 1.3 ms on this machine; phone BLOCKED |
| Whole frame, Medium profile | 33 ms at the 95th percentile on the phone | `createPacer().stats()` | BLOCKED |
| Volume tick, Low | 12 ms on the phone | `volume.stats().tickMs` | BLOCKED; desktop in `volume.md` |
| Particles alive | 25,000 per emitter, 50,000 per effect | `LIMITS` in `vfx-contract.mjs` | enforced and tested |
| Scrub cache | 32 MB | `cache.bytes` | enforced and tested |
| Work per call after a stall | 15 particle ticks, 4 volume ticks | tests | enforced and tested |
| Hidden page | 0 ticks | pacer test, simulated `visibilitychange` | passes; real Android background BLOCKED |
| Panel controls | 44 x 44 px, no sideways scroll at 390 px | browser script | passes for the timeline panel |

### Frame times: desktop, software GL, not a phone
390x844, one billboard emitter, High profile, 60 measured frames per row. Median / 95th percentile in ms. "Script" is simulation, upload and draw
setup. "Whole frame" adds drawing by **SwiftShader on the CPU**, so it says nothing about a phone GPU. The machine was busy with other
jobs (load 30 to 40 on 4 cores), so treat the 95th percentiles as noise. Light is drag and wind; heavy adds turbulence and a vortex.

| Forces | Particles | Script | Whole frame (software GL) |
|---|---|---|---|
| light | 1,000 | 0.4 / 1.1 | 76 / 169 |
| light | 5,000 | 1.3 / 7.3 | 357 / 502 |
| light | 10,000 | 2.2 / 12.8 | 748 / 927 |
| light | 25,000 | 9.1 / 13.5 | 1150 / 1477 |
| heavy | 1,000 | 0.5 / 1.1 | 57 / 116 |
| heavy | 5,000 | 2.0 / 5.9 | 267 / 467 |
| heavy | 10,000 | 6.0 / 17.5 | 533 / 693 |
| heavy | 25,000 | 16.0 / 55.4 | 1192 / 1725 |

## Device figures: BLOCKED
No phone is attached. On the Tecno Spark 10 Pro, with an APK of this branch:
1. Open Particles & VFX, turn "Lower it when slow" off, and play Magical aura, Snow, Campfire and Volumetric fireball at Low, Medium and High for 60 s each.
2. Record median and 95th-percentile frame time with `chrome://inspect` (Performance panel), and memory with `adb shell dumpsys meminfo` on the app.
3. Press Home for 30 s, return, and check that the effect continues where it stopped.
4. Put the figures in the budget table. Then set the 12 ms and 25 ms limits in `createPacer` and a memory limit for `fitProfile` from them.
