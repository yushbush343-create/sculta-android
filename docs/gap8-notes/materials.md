# Gap 8 notes: materials

| Phase | Status | Files |
|---|---|---|
| G8.18 materials, flipbooks, importer | IN PROGRESS: the shader is checked in software WebGL2; material graph integration is missing | `vfx-materials.mjs`, `vfx-assets.mjs`, `tests/gap8-materials.test.mjs`, `tests/gap8-materials-assets.test.mjs` |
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

- Material graph integration: effect graphs cannot drive a material's dissolve, scroll or colour; only its own lifetime curves do.
- Screen distortion is not drawn: the renderer has no scene-colour texture, so `resolveDistortion` falls back to bending the picture and says why. Nothing has run on a phone.
- The default browser decoder (`createImageBitmap` and a canvas) is untested. A canvas loses colour under fully clear pixels, so glowing premultiplied art needs another decoder.
- PNG checksums are not verified; the decoder is left to catch that damage.
- Sheet pixels are not saved with an effect. The host has to store them and pass them as `sheets`.
- Atlas files with frames of different sizes (TexturePacker, Aseprite) are not read. Only even grids are.
- Lifetime curves reach the shader as 64 steps, so a sharper jump is softened.
