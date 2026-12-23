# Rendering (G8.10, G8.16, G8.17, G8.19)

Files: `vfx-render.mjs`, `vfx-render-geometry.mjs`, `vfx-render-shaders.mjs`, `tests/gap8-render.test.mjs`, `tests/gap8-render-browser.mjs`.

- `node --test tests/gap8-render.test.mjs`: round 2 tests written first (17 pass, 4 fail), now 21 pass, 0 fail.
- `PLAYWRIGHT=<playwright> CHROMIUM=<chrome> node tests/gap8-render-browser.mjs [folder]`: 25 checks with the real shaders and three.js r180 in headless Chromium,
  software WebGL2 (SwiftShader), reading pixels back. First run: 6 failed (two real faults: beams collapsing to their taper, and the lifetime table; the other four were mistakes in the checks). Now all pass, no shader warnings.
  With `PRESETS=electric-arcs:.55,rain:2 TAG=x-` it saves pictures of presets instead.

| Phase | Status | Evidence in software WebGL2 |
| --- | --- | --- |
| G8.10 instancing, billboards, meshes, reuse, culling | COMPLETE | one draw call per emitter for all five shapes; none off-screen; culling agrees with an unculled draw over 81 camera turns; no GPU objects made per frame or left after disposal; no readback; two-pixel floor keeps specks steady |
| G8.16 depth occlusion, soft particles | IN PROGRESS | all five modes hidden exactly behind a box from 24 cameras; fade within 2% of the formula at 0.1 to 0.6 m, perspective, orthographic and near 0.001 / far 10000; slanted wall from three angles; four presets through the real runtime. Remaining: volumes get no scene depth until the wiring below is done |
| G8.17 blending, sorting, emissive, lighting | COMPLETE | alpha, additive and premultiplied levels match the formulas within 2/255; order right from both sides within and between emitters; emissive and lit spheres measured |
| G8.19 trails, ribbons, beams | COMPLETE | same width from 8 sides; taper; unbroken line with round sprites; fades to nothing after death; bounded history |

COMPLETE covers the gates in the phase text. Phone speed and Mali shader compile are gates of G8.28 and G8.30 and are NOT checked: on the phone, open each preset, look for a status-line error, and note frame time.

## Round 2 changes
- Arcs and sparks were grey because additive light was faded after the tone curve: a hot colour was already white, and white times a small alpha is grey. It now fades before the curve.
- On strips, `glow` and `spark` pictures were stretched along the whole strip, so only the middle was bright. The material now reports `across`, and the strip is drawn as a line (`VFX_ACROSS`).
- Trails keep shrinking and fading after their particle dies, using its last look. A new particle takes the slot first when none is free. Trails already invisible at death do not come back.
- Beams get two extra points so they taper over the last tenth only. Ribbon and beam `u` follows length, not point number.
- Anything thinner than two pixels is drawn two pixels wide and dimmed by the same factor.

One-off scratch check (not in the repo): with a local copy of the real three.js r180 and the sim and materials branches, all five modes built and synced for
120 steps, attributes were finite, and the frustum test agreed with `THREE.Frustum` on 20,000 random spheres. Median `sync()` time for 10,000 sorted
particles on this desktop Xeon, CPU side only: billboard 2.2 ms, ribbon 2.2 ms, trail 5.4 ms (4,096 trails drawn).

## API
- `createVfxRenderer({THREE, scene, materials, depthTexture})` -> `{root, sync(sim, camera, time), setSize(w, h), setDepthTexture(texture), setLight({direction, color, ambient}), stats(), dispose()}`.
  `setSize` takes drawing-buffer pixels. The scene itself must have no transform.
- `createSceneDepth({THREE, renderer, width, height})` -> `{texture, render(scene, camera, hide), setSize(w, h), dispose()}`.
- `materials` = `{glsl: VFX_MATERIAL_GLSL, get(id) -> createMaterialTextures(...) result | null}`. Return the same object until the material changes; a new
  object rebuilds that emitter. The host disposes it. A missing material falls back to a soft dot. The emitter's `render.blend` wins over the material's.

## For the lead
- Per frame: `sync`, then, if `stats().needsDepth`, `depth.render(scene, camera, [fx.root])`, then the normal draw. Without a depth texture
  and `setSize`, soft particles draw hard-edged. Ordinary depth testing always handles occlusion.
- The depth pass draws the solid scene a second time. The viewport's near plane of 0.001 leaves little depth precision far away; raise it if fades band.
- `sim.emitters[i]` does not expose its moved world position. Beams start at `emitter.origin` if the sim adds it (world `[x, y, z]`), else at `def.transform.position`.
- Emitters are read from `pool`, so a GPU backend must keep CPU pools filled; a GPU-buffer path does not exist here.

## Behaviour
- Beam: one strip from the emitter through its particles, newest to oldest. Ribbon: the same without the emitter point.
- Trail: at most 32,768 points per emitter. Extra trails are not drawn and are counted in `stats().droppedTrails`. History is sampled at 30 Hz of simulation
  time and cleared on a rewind or a gap over 1 s; a trail first seen mid-life starts with a straight tail from its velocity.
- Additive emitters skip sorting. Sorting is within an emitter; whole emitters are ordered by the centre of their bounds, so interpenetrating ones can be wrong.

## Wiring for the lead (`vfx-runtime.mjs`, `frame`)
```js
if (draw.stats().needsDepth || volumes.length) {
  depth ??= createSceneDepth({ THREE, renderer, width, height });
  draw.setDepthTexture(depth.texture);
  volumeDraw?.setDepthTexture(depth.texture);
  depth.render(scene, camera, [draw.root]);
}
```
Tried in a scratch copy: ground fog and dense smoke draw without shader errors and are hidden by a wall in front. A volume cut halfway by an object was not measured. Volumes are see-through, so the depth pass already leaves them out.

## Missing
- `stretch` applies to billboards only. No shadows, no scene lights (use `setLight`).
- Positions are not interpolated between simulation steps.
- Cut-out depth pass limitation resolved in Round 3 below.
- For the preset owner: rain and snow are still faint (alpha blending of a thin, dim sprite), and the main arc is a straight line, because all its particles start at the far end; spread them along the path in birth order for a jagged bolt.

## Reuse
`sampleCurve` and `sampleGradient` from the contract, and the material chunk from `vfx-materials.mjs` through injection. The radix sort, camera-facing strips,
view-aligned billboards and depth-difference fade are standard techniques, implemented independently here. No third-party code copied.

## Round 3 (desktop, gap8 5add26e baseline)
- Regression: low frame rates aged a trail by one 30 Hz sample per draw regardless of elapsed time (a 0.6 s redraw gap left a 16-point trail alive). Fixed sampled-clock accumulation, bounded reconstruction of intermediate points, and elapsed sample expiry. Trail opacity now fades along its taper and reaches exactly zero at the tail, in addition to death fade.
- A depth texture first attached after frame synchronization now updates the live uniforms immediately. Existing runtime order no longer leaves the first soft-particle frame without depth.
- Alpha-tested opaque geometry uses a depth material preserving source alpha map, map, alpha-test/hash, opacity and side; real holes no longer fade particles. Temporary material swaps and resources are restored/disposed.
- Premultiplied source colours are restored to straight colour before nonlinear output transfer and multiplied at composition, correcting overly bright partial-opacity sprites. Alpha and premultiplied tests now agree.
- Material drivers use the shared helper from the material module, with independent per-emitter uniforms. Renderer consumes emitter.materialDriver from the runtime, never mutates shared graph driver values.
- No third-party code added; uses existing Three.js MeshDepthMaterial and the existing injected material interface.
- Node tests written first: 21 pass / 2 fail for trail regressions, then 23 pass / 2 fail for depth bind and local drivers, then 25 pass / 1 fail for cutout materials. All 26 pass after corrections. Actual Chromium shader checks: cutout [218,43], alpha and premultiplied identical [105,86,75], glow ribbon/trail 240/216 and spark ribbon/trail 228/169; live trail head/mid/expired opacity [227,149,0]. All four targeted checks pass after final taper adjustment.
- Physical-device render performance and exact sorting of overlapping emitter bounds still unverified. No blanket GPU/mobile claim.

## Screen colour refraction (G8.18)
- Real scene capture once per frame only when visible screen-distortion material is drawn. Source target excludes VFX and volume meshes; no read/write feedback. Long dimension capped at 1024, linear filtering, half-float attachment if supported (8-bit fallback can clip HDR), reusable resize/dispose. A runtime unable to supply capture falls back to particle UV distortion.
- Shift is bounded to 10% of view dimensions and masked by the sprite's life/dissolve/opacity; screen mode replaces the particle tint with refracted scene colour. Refraction uses a scene-only snapshot, so other effects and multiple overlapping refractions do not recursively distort one another. Transparent scene geometry is captured, but a foreground object's own depth can still create boundary sampling artifacts. Full postprocessing/refraction ordering and physical Android performance remain unverified. Low quality may show softened edges from reduced scene target resolution.
- Chromium software WebGL: striped geometry behind a particle, same pixels at zero strength, mean channel difference 120.32 at strength .8; animated change 125.08; repeated frame diff 0; outside particle diff 0. Node lifecycle checks 28/28.
- Real runtime graph `time→materialAlpha` and materialTint sink rendered an actual pixel [62,32,19] at 0.25 s, [186,95,58] at 0.75 s, and exactly [62,32,19] after seeking back to 0.25 s, using the editor runtime and actual simulation.
