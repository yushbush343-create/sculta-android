# Gap 8 notes: materials

| Phase | Status | Files |
|---|---|---|
| G8.18 materials, flipbooks, importer | IN PROGRESS: the shader is checked in software WebGL2; material graph outputs implemented; full editor and device integration require separate verification | `vfx-materials.mjs`, `vfx-assets.mjs`, `tests/gap8-materials.test.mjs`, `tests/gap8-materials-assets.test.mjs` |
| Reuse audit | Done as far as public pages allow | `sources.md` |

Command: `node --test tests/gap8-materials*.test.mjs`

- First run, before the modules existed: both files failed with `ERR_MODULE_NOT_FOUND`.
- Last run: 21 tests, 21 pass, 0 fail (Node 22.24).
- Round 2, `tests/gap8-render-browser.mjs` (see `render.md`): the shader compiles in headless Chromium and its pixels match `evaluateMaterial`: 52 flipbook frames within 0.5/255, scroll, scale and offset within 0.02,
  lifetime colour, alpha and glow within 0.4/255. Orientation, cell bleeding, colour ramp, dissolve (only removes, whole at 0, gone at 1, glowing edge), distortion and the three blend modes also pass. Not run on a phone.
- The seven procedural textures and two flipbooks were also written to a picture and looked at. A 64-frame, 128-pixel smoke sheet took about 0.5 s on the build machine; no phone was timed.

## For the renderer

- `createMaterialTextures(THREE, material, sheets)` returns `{uniforms, across, dispose}`. With `across`, define `VFX_ACROSS` on trails, ribbons and beams so a round sprite draws as a line. Add the uniforms to the shader and set `vfxTime` each frame.
- Add `VFX_MATERIAL_GLSL` to a GLSL ES 3.00 fragment shader and call `vfxMaterial(uv, age01, rand)`. `uv` has v pointing up. `rand` must stay the same for a particle's whole life; take it from the pool `id`.
- The result is straight colour for `alpha` and `additive`, and colour times alpha for `premultiplied`. Multiply in the pool colour afterwards. For premultiplied blending, multiply rgb by the pool alpha too.
- Screen distortion: call `resolveDistortion(material, {sceneColor})`. If it answers `screen`, define `VFX_SCREEN_DISTORTION` and offset the scene-colour lookup by `vfxBend(uv, age01, rand)`. If not, the particle's own picture is bent and `reason` says why.
- A material's `over.alpha` defaults to a constant 1, because the emitter already fades particles.
- `evaluateMaterial(def, age01, time, rand)` gives the same values on the CPU. Pass a normalized material; a plain one is normalized again on every call.

## Importer

`importSpriteSheet(bytes, {id, cols, rows, frames, order, colorSpace, blend, alpha, fps, licence}, {decode})` resolves to `{ok, sheet, diagnostics: [{severity, code, message}]}`. It reads the PNG, JPEG or WebP header before decoding, so damaged and oversized files stop early. Column and bottom-up sheets are rewritten in reading order. `sheetMaterial(sheet)` makes a material from the result.

## Reuse

Independently implemented. The noise follows the hash and lattice method of Sculta's own `surface-graph.mjs`, which keeps its copy private. No third-party code or art was copied.

## Missing

- **Graph animation update:** emitter graphs now have six typed material sinks under Output: tint and alpha multiply the lifetime colours, dissolve adds a clamped amount, UV offset adds XY to the existing scroll, distortion multiplies the configured strength, and extra emission adds a bounded amount. Values can be driven by time, exposed parameters, gradients, curves or procedural noise. Particle-local attributes, particle random and Delay nodes are rejected for this emitter-wide stage. A disabled sink leaves the base material unchanged. Material outputs are evaluated by `plan.material(time, dt)` without advancing particles or feedback. Multiple writes resolve in the graph's scheduled order. The renderer needs its own uniforms per emitter so materials shared by several emitters do not share graph output.
- Tests: `node --test tests/gap8-materials*.test.mjs tests/gap8-graph*.test.mjs` — 44 passed; no failures or skips (Node 24.24). This covers graph validation, serialization, independent plans, exposed parameter updates, neutral reset, clamped shader parameter preparation and CPU material evaluation. Per-particle graph uniforms are not implemented; lifetime curves remain available for per-particle effects. A material must be selected on the emitter for these sinks to affect rendering. Existing round trail cross-section sampling fixes its U coordinate. Shader/browser and host-view integration are independently verified by the renderer/runtime owners.
- Screen distortion is not drawn: the renderer has no scene-colour texture, so `resolveDistortion` falls back to bending the picture and says why. Nothing has run on a phone.
- The default browser decoder (`createImageBitmap` and a canvas) is untested. A canvas loses colour under fully clear pixels, so glowing premultiplied art needs another decoder.
- PNG checksums are not verified; the decoder is left to catch that damage.
- Sheet pixels are not saved with an effect. The host has to store them and pass them as `sheets`.
- Atlas files with frames of different sizes (TexturePacker, Aseprite) are not read. Only even grids are.
- Lifetime curves reach the shader as 64 steps, so a sharper jump is softened.

## Integrated follow-up (supersedes the screen and sheet-storage gaps above)

The live renderer now captures scene color only when a screen-distortion material needs it. Capture is bounded to 1024 pixels on the long edge, excludes particle and volume objects, restores renderer state, and falls back to sprite distortion if no scene target is available. Chromium actual colors: zero-strength identity, 120.32 mean red-channel change when bending a striped background, 125.08 change when animated, no feedback. Live material graph tint and alpha measured [62,32,19] at 0.25s and [186,95,58] at 0.75s; seeking back exactly reproduced the first sample. Original sprite records are now persisted with the editor effect/library and carried through the package. Physical GPU and device importer remain unverified.
