# Gap 8 volume notes (G8.21 to G8.25)

Files: `vfx-volume.mjs`, `vfx-volume-render.mjs`, `vfx-volume-worker.mjs`, `vfx-volume-client.mjs`; tests `gap8-volume.test.mjs`,
`gap8-volume-render.test.mjs`, `gap8-volume-worker.test.mjs`, `gap8-volume-gl.py`, `gap8-volume-compare.mjs`.
The phase text was not in the round 2 task, so the lead must check these statuses against its gates (above all, whether a phone check is one).

| Phase | Status | Evidence and what remains |
|---|---|---|
| G8.21 representation | COMPLETE, unless its gates name a phone | Bounded grids, estimates, debug views; boxes can now be turned (`rotation`, Euler XYZ). Node tests, exact-pixel tests |
| G8.22 smoke | IN PROGRESS until the wiring below is in | Worker solver tested in Node and in Chromium under the app's CSP, on a patched copy of the runtime. Comparison below |
| G8.23 fire and explosions | IN PROGRESS until the wiring below is in | Flame reads clearly in the app on the patched copy; without the wiring it is not hidden by objects correctly |
| G8.24 clouds and fog | COMPLETE, unless its gates name a phone | Both presets looked at in the app; fog is no longer an opaque slab, clouds have lumps |
| G8.25 rendering | BLOCKED on a phone | Shader exact in Mesa, seen in Chromium software WebGL with scene depth on the patched copy. No real GPU timing, no context-loss run |

## Wiring needed in `vfx-runtime.mjs` (lead)
1. `import { dispatchVolumeEvents } from './vfx-volume.mjs'; import { createWorkerVolume } from './vfx-volume-client.mjs';`
2. `const volumes = asset.volumes.map(v => createWorkerVolume(v));` (not `.map(createWorkerVolume)`: the index would become the options)
3. `if (dt > 0 && !volumes.some(v => v.behind > .15)) {` holds the whole effect until the worker has started and when it cannot keep up. Without it
   a one-shot blast appears after its sprites are gone (seen in Chromium).
4. `if (draw.stats().needsDepth || volumeDraw?.stats().visible) {` and, after `draw.setDepthTexture(depth.texture);`, `volumeDraw?.setDepthTexture(depth.texture);`

Also: add both new files to the `node --check` list in `package.json`. Steps 1 to 3 and step 4 work independently of each other.
Optional: `for (const v of volumes) for (const e of sim.emitters) v.applyShocks(e.pool)` pushes particles with the shock front, but only the first
pool per answer is pushed by a worker volume, so call it for one emitter or ask for a change.

## Library requests (`vfx-presets.mjs`)
- `dense-smoke`: the volume is white beside dark sprites. Give it `color: [.16, .16, .17]`.
- `fireball`: the sprite shell (`emissive: 9`) is white and covers the volume for the first half second; lower it.
- `clouds`: "Drifting clouds" has no `wind` on its volume, so it stands still.

## What changed in round 2
- Flame: the blackbody colours were sRGB values used as linear light, and glow added up along the ray, so a deep flame went white, then looked like pale smoke.
  Now the ramp is linear, and hot gas absorbs as well as glows, so a fireball settles at its own orange. The blast grows larger, cools slower and leaves darker soot.
  The round 1 pictures were also taken about 3.7 s after the start, when this one-shot effect is over.
- Detail: one tileable noise texture (128 kB) bends and carves the gas, at every level but `flat`. It replaces the arithmetic hash noise, so the D. Hoskins entry
  is not needed in `docs/gap8-sources.md`.
- Shadow steps are short near the point and long far away; rising gas fades out before the top of the box; the shock glow no longer shows the box walls.
- New defaults, so saved effects without these fields look different: smoke turbulence, explosion cooling/colour/extinction, fog extinction/patchiness/fade, cloud and fog noise scale.

## Smoke before and after
`ROOT=<assets> node tests/gap8-volume-compare.mjs /tmp/br/run.mjs out.png`: headless Chromium, software WebGL, 256x256, 3 s of smoke.
The machine was busy (load about 30 on 4 cores), so timings are inflated. Compare rows with each other only; draw time on a real GPU is unknown.

| | solve ms per 1/30 s | draw ms | picture cover front / side |
|---|---|---|---|
| before (`fluid-core.mjs`) high / medium / low | 14.4 / 3.7 / 0.6 | 8.5 / 6.4 / 4.9 | .04 / 0, .04 / 0, .11 / 0 |
| after flat | 0.3 | 185 | .19 / .33 |
| after low | 8.0 | 259 | .06 / .06 |
| after medium | 18.4 | 406 | .07 / .07 |
| after high | 70 | 672 | .07 / .08 |

Better: it has a side view, lighting, self-shadow and depth. Worse: from the front the old 96-cell 2D grid shows crisper curls than any 3D level, for less time.
The new smoke costs far more to draw. `flat` looks right only from the front; from the side it is a slab.

## Checks
- Test first: with the new tests and no worker files, 22 pass and 3 fail (missing module, missing uniforms).
- `node --test tests/gap8-*.test.mjs`: 277 pass, 0 fail. `npm run check` was not run.
- `xvfb-run -a python3 tests/gap8-volume-gl.py app/src/main/assets/vendor/three/build/three.module.js`: 16 of 16, turned boxes included.
- Real app and panel, medium quality, patched runtime copy: dense-smoke, fireball, clouds, ground-fog and combat-combo looked at; one worker each, no script or shader errors.

## Still to do on a phone
Install the APK, open the VFX panel, play the five presets above at low, medium and high; record frame time, heat, the worker starting in the WebView, and return from background (context loss).

## Missing or approximate
- No GPU solver. One worker per volume (at most 4). Every answer allocates a new buffer (up to 128 kB, 30 times a second).
- A worker volume has no solver fields on the page, so `debugSlice()` needs a `createVolume()` volume. If the worker fails, the volume replays to the same time on the page, without triggers and wind changes.
- Lift turns with a turned box. `effectBounds` in the runtime ignores `rotation`.
- The solver removes outward velocity, so blast growth is a separate advection and does not push neighbouring gas.
- `seek` replays from the start when going back; `trigger` and `setWind` are not replayed.
- Volumes do not follow a moving parent, and overlapping ones blend by box order. Only the strongest shock glows. Colliders are not passed on.
- Logarithmic or reversed depth is not supported. Depth lookup assumes the effect is drawn at `setSize` resolution.

## Reuse
`volume-solver.mjs` and `volume-render.mjs` unchanged; `TierGovernor` from `budget-core.mjs`; module workers as in `effects-film.mjs`.
Independently written from published methods, no third-party code copied: slab ray/box test, Beer-Lambert, Henyey-Greenstein, scattering octaves (Wrenninge 2013),
interleaved gradient noise (Jimenez 2014), Sedov-Taylor shock radius.

## Gap 8 swarm: volume depth and visible flame regression

The old setter changed the depth texture uniform after the runtime synced its volumes, but left the material's side/depth-test mode unchanged until a second sync. This caused first-frame or fallback clipping. The setter now updates every existing material atomically; the camera-inside decision uses a small absolute geometric tolerance instead of 2% of the box size. No new dependencies or third-party code are introduced.

- Red-before-fix: `node --test tests/gap8-volume-render.test.mjs` failed the immediate depth-mode test; after the fix, `node --test tests/gap8-volume*.test.mjs` passed 30/30, no skips, with prepared Three.js dependency.
- `CHROMIUM_EXECUTABLE_PATH=/tmp/g8/bin/chromium python tests/gap8-volume-browser.py /tmp/g8/volume-shot`: actual headless Chromium/ANGLE SwiftShader WebGL drawing, homogeneous fog, 160x160. Half-inside opaque occluder alpha 101/255 vs 162/255 unblocked matches analytic Beer–Lambert (one vs two metres). A fully foreground blocker gives 0; a background blocker stays at 162; reversing the camera gives 85 at the expected 0.8m depth. Removing depth immediately restores ordinary mesh depth testing. A forced `WEBGL_lose_context` recovery retains exactly the same sampled RGB/alpha before and after without reinstalling the volume renderer.
- In the same actual shader path, isolated low-quality explosion in a 4m box produced 2,669 warm flame pixels (red>125 and red>1.6×blue) at .25s, 1,567 at .5s and zero at 1.2s after cooling. Continuous fire produced 372 such pixels at 1s and 200 at 2s. PNGs can be reproduced with the command above. These are actual rendered pixels, not generated concept art or simulated color arithmetic. The combustion shader already draws a visible orange fireball and sustained fire; combined-preset sprite ordering/occlusion still needs editor review.
- This verifies desktop software rendering and synthetic context recovery, not Android background recovery, camera log-depth, real GPU timing, or Tecno thermal behavior. Keep physical-device acceptance open.

### Cross-emitter shock delivery
The shock solver was never dispatched to live emitter pools, and the worker's single `fresh` flag meant testing direct application against more than one pool would consume the shock on the first. It also lost earlier swept radii when several replies arrived between render frames. The dispatcher now visits all CPU pools, consuming swept intervals once per pool; the worker retains swept front intervals across replies (bounded to 4,096), drops consumed history after dispatch, and clears intervals on reset/seek. GPU readback pools are deliberately excluded since editing a readback is not an actual GPU impulse; backend selection must fall back to CPU for active shock effects until a GPU impulse kernel exists. Worker shock delivery is asynchronous; sub-frame impulse accuracy for moving particles and scrub replay remain approximate.

Regression reproductions initially showed two zero impulses: one on a 2m stationary particle in each of two emitters, another on a 1m particle when five worker replies arrived before a dispatch (the final regression also waits until the shock expires). After the fix both emitters receive exactly +5 velocity (no repeated impulse on duplicate dispatch) and the delayed dispatch receives +7.5, as authored. No device timing implied.

Visibility audit: the current host already uses `createPacer(document)` and does not call runtime frames while paused or hidden. Its lifecycle clears the previous frame timestamp on resume. Pending worker work may finish, but no new simulation advancement is sent until frame playback resumes; forced GL context loss/recovery was tested above. Physical Android backgrounding and thermal verification remain pending.

## G8.25 follow-up: remove unchanged uploads and repeated lighting work

The renderer now compares quantized RG8 volume data before requesting a GPU upload (local solver reuses a second packing buffer to retain the last texture bytes for WebGL context recovery). Worker replies omit entirely empty unchanged fields of the same dimensions; the worker reuses its all-zero packing scratch, preserving time/events and still transferring dimension changes/new gas. Nonempty worker fields still transfer normally to avoid maintaining a duplicate active field in the worker.

The raymarch previously recalculated three Henyey-Greenstein phase terms per smoky sample, although direction and anisotropy are constant across one ray. These now run once per ray. Four lighting exponentials per smoky sample are reduced to one by reusing exp(-tau/4) and its squared powers. The same attenuation, ray steps and shadow steps remain; hardware compilers may already optimize some of this arithmetic, so this is a source operation count, not a measured GPU speedup.

- TDD: two cases failed before the change: 11 texture uploads/worker versions instead of 1 for ten ticks before an authored blast. Afterward each stays at 1; ignition and quality change still update the grid, and reset delivers empty gas. For a 20³ grid, ten empty ticks avoid 160,000 bytes of potential transfer/upload requests per volume (Three may additionally skip uploads while invisible).
- `node --test tests/gap8-volume*.test.mjs`: 34 passed, no failures/skips with Three installed.
- `CHROMIUM_EXECUTABLE_PATH=/tmp/g8/bin/chromium python tests/gap8-volume-browser.py /tmp/evidence`: both baseline 7e0aa96 and optimized tree pass. All nine recorded RGBA images (160x160, eight fire/explosion frames and half-occluded fog) are byte-for-byte identical after PNG decode; no pixel changes. Forced WebGL context loss/restoration retained identical sampled pixels, including half-blocked alpha 101 and unblocked alpha 162.
- No physical Mali/Tecno GPU timing, battery or thermal measurements; this phase remains hardware-gated.
### G8.25 CPU pressure projection fast path
The pressure solver now scans once for obstacles before its Poisson iterations. Unobstructed boxes (all current Gap8 simulated volumes) use the exact same stencil and Float32 update order without evaluating six per-neighbour mask substitutions for every cell in every iteration. Obstacle-containing grids continue using the original solver unchanged. Both Jacobi and Gauss-Seidel work in 2D and 3D, all boundary modes. No simulation settings, convergence iterations, grid resolution or visual quality reduced.

- 24 baseline state-hash fixtures exercise both Poisson solvers, three boundary modes, 2D/3D, with/without an obstacle. Seven full Float32 fields including ghost voxels match the original b93d59b exactly after 20 ticks. New test and existing Gap7 solver tests: 10/10 pass.
- Interleaved desktop Node 36 ticks each, first 10 warmups, 2m cubic boxes. Baseline vs optimized medians (p95), milliseconds per simulation tick: smoke Low 21.259→19.752 (37.755→36.537), fire Medium 156.377→104.411 (471.806→351.881), explosion High 307.362→217.335 (642.830→413.741). All final field hashes identical. Shared host load was high; measured improvements of 7%, 33%, 29% are from this run, not sustained phone results. Medium and High still exceed a 33ms tick on this machine.
- Reproduce via `node tests/gap8-volume-pressure-benchmark.mjs /path/to/b93d59b-checkout`. Alternative fused advection prototype was not included because its timings were inconsistent across smoke/fire/explosion, despite numerical parity.
