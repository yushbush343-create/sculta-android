# Rendering (G8.10, G8.16, G8.17, G8.19)

Files: `vfx-render.mjs`, `vfx-render-geometry.mjs`, `vfx-render-shaders.mjs`, `tests/gap8-render.test.mjs`.
Test command: `node --test tests/gap8-render.test.mjs`. First run, before any implementation: 0 pass, 1 file failed (`ERR_MODULE_NOT_FOUND vfx-render.mjs`).
Final run: 17 tests, 17 pass, 0 fail, against a small fake THREE.

No shader has been compiled and nothing has been looked at: no browser, GPU or phone was available. Each phase is therefore IN PROGRESS, not VERIFIED.

| Phase | Status | Checked in Node | Not checked |
| --- | --- | --- | --- |
| G8.10 instancing, billboards, meshes, reuse, culling | IN PROGRESS | one draw per emitter, same buffers across frames, partial uploads, off-screen emitters skipped, no leaked resources | shader compile, picture, GPU time |
| G8.16 depth occlusion, soft particles | IN PROGRESS | uniforms, depth pass filtering and restore after an error | occlusion and fade on screen, depth precision |
| G8.17 blending, sorting, emissive, lighting | IN PROGRESS | order, stability, blend factors, defines, uniforms | colours on screen |
| G8.19 trails, ribbons, beams | IN PROGRESS | camera facing, taper, UVs, bounded history, id swaps, seek | picture |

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

## Missing
- Trails vanish with their particle instead of fading out. `stretch` applies to billboards only. No shadows, no scene lights (use `setLight`).
- Screen distortion is not provided, so materials fall back to bending their own picture.
- Positions are not interpolated between simulation steps.

## Reuse
`sampleCurve` and `sampleGradient` from the contract, and the material chunk from `vfx-materials.mjs` through injection. The radix sort, camera-facing strips,
view-aligned billboards and depth-difference fade are standard techniques, implemented independently here. No third-party code copied.
