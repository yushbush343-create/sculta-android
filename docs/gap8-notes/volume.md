# Gap 8 volume notes (G8.21 to G8.25)

Files: `vfx-volume.mjs`, `vfx-volume-render.mjs`, `tests/gap8-volume.test.mjs`, `tests/gap8-volume-render.test.mjs`, `tests/gap8-volume-gl.py`.

| Phase | Status | What is there |
|---|---|---|
| G8.21 | VERIFIED in Node | Bounded grids fitted to the box with cubic cells, high/medium/low/flat levels plus overrides, `estimateVolume`, `debugSlice`, shader debug views and box outline |
| G8.22 | VERIFIED in Node | Smoke on the gap 7 solver, fixed 1/30 s tick, seek, live quality change. Fallbacks: one-cell-deep `flat` grid, then `fallbackEmitter` sprites |
| G8.23 | VERIFIED in Node | Fire, blasts with radial expansion, shock front, `ignite`/`shock`/`burnout` events, `trigger` from particle events |
| G8.24 | VERIFIED in Node | Clouds and fog from tileable noise, coverage, height falloff, wind drift. Scattering is in the shader |
| G8.25 | IN PROGRESS | Shader compiles and its pixels match exact absorption in Mesa software GL. Not run in a browser or on a phone |

## Checks
- Test-first run before the modules existed: 2 files, 0 pass, 2 fail (`ERR_MODULE_NOT_FOUND`).
- `node --test tests/gap8-volume*.test.mjs`: 23 tests, 22 pass, 0 fail, 1 skipped (it needs three installed).
- The skipped test passes with a three r180 build already on this machine mapped to `three` (5 of 5 in the render file).
- `xvfb-run -a python3 tests/gap8-volume-gl.py <three.module.min.js> [picture-folder]`: 14 of 14 checks. Mesa 25.2.8 llvmpipe, GLSL ES 3.00.
  Centre-pixel alpha is within 0.004 of `1 - exp(-extinction * length)` for full depth, depth stop, surface in front, orthographic and camera inside.
  The harness writes its own copy of the three.js shader prefix, and leaves out tone mapping and colour space.
- Chromium: no browser binary on this machine (Playwright is installed without browsers), so no WebGL2 run.

Desktop Node timing per 1/30 s tick (4-core cloud machine, median; NOT a phone measurement):

| | high | medium | low | flat |
|---|---|---|---|---|
| smoke | 23 ms | 7.2 ms | 2.3 ms | 0.3 ms |
| explosion | 50 ms | 15 ms | 5.3 ms | 0.4 ms |
| cloud | 1.8 ms | 0.7 ms | 0.2 ms | 0.03 ms |

A high explosion is slower than real time even here, so use it for baking. The default is `low`. Feed `stats().tickMs` to `createVolumeGovernor`.

## Host use
Each frame: `volume.step(dt)`, `dispatchVolumeEvents(volume, sim)`, `volume.applyShocks(pool)`, then `renderer.sync(volumes, camera)`.
Pass a scene depth texture that is not attached to the current target, and `setSize` in drawing-buffer pixels. Without a depth texture the box is depth-tested as a whole.

## Reuse
- `volume-solver.mjs` and `volume-render.mjs` unchanged: solver, blackbody ramp, slice view and CPU preview. `TierGovernor` from `budget-core.mjs`.
- Independently written from published methods, no third-party code copied: slab ray/box test, Beer-Lambert, Henyey-Greenstein phase, scattering octaves (Wrenninge 2013), interleaved gradient noise (Jimenez 2014), Sedov-Taylor shock radius.
- Hash constants in the shader follow the well-known "hash without sine" form (D. Hoskins, MIT); the lead should list it in `docs/gap8-sources.md`.

## Missing or approximate
- Browser, WebGL context loss and phone checks. No GPU solver and no worker: the solver runs on the calling thread.
- The solver removes outward velocity, so blast growth is a separate advection of the gas and does not push neighbouring gas.
- `seek` replays ticks from the start when going back; `trigger` and `setWind` calls are not replayed.
- Volumes are axis-aligned and do not follow a moving parent. Overlapping volumes blend by box order. Only the strongest shock glows.
- Logarithmic or reversed depth buffers are not supported. `applyShocks` expects world-space particles.
- Colliders from the effect are not passed on; `volume.solver` exposes the obstacle calls.
