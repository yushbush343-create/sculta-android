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
