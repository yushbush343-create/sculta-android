# G8.29 Roblox, .sculta package and flipbook baking (round 2)

Status: **IN PROGRESS. Everything that can run on this machine passes; the Roblox Studio gate is BLOCKED (no Studio).** This replaces the G8.29 parts of `production.md`.

| Part | State | Evidence |
|---|---|---|
| `.sculta` effect package | VERIFIED | all 20 legacy presets round trip byte for byte; package v2 adds referenced original sprite records, with integrity and header checks |
| Flipbook baking | VERIFIED in headless Chromium (software WebGL2) | 11 sources baked, 8 of the sheets looked at; PNG decoded by the browser and by Pillow |
| Mapping, Luau script, report | VERIFIED as text in Node | 20 actual generated scripts parsed by LuaTeX Lua parser; official Luau compiler and Roblox runtime remain untested |
| Export ZIP | VERIFIED | 3 ZIPs from the browser opened with Python, CRCs correct |
| Studio import | BLOCKED | steps below |
| Bake time and memory on a phone | BLOCKED | 5 to 37 s per sheet here on a software GPU; says nothing about a phone |

Tests: `node --test tests/gap8-roblox-bake.test.mjs tests/gap8-production-roblox.test.mjs`. First run: `ERR_MODULE_NOT_FOUND` for `vfx-bake.mjs`.
Browser: `ROOT=$PWD/app/src/main/assets node tests/gap8-roblox-browser.mjs /tmp/br/run.mjs /tmp/out` (about 2 minutes; bakes, ZIP, progress, cancel, no shader errors).
One line of `gap8-production-roblox.test.mjs` changed: its flipbook test used a texture type that cannot have a flipbook.

## Roblox rules used (Roblox/creator-docs, read 2026-12-23)
- `ParticleFlipbookTextureCompatible`: "Flipbook playback requires a 1024×1024 texture", otherwise playback is disabled. `FlipbookIncompatible`: the size
  must be an exact multiple of the layout. So every sheet is 1024 px with 2, 4 or 8 cells per side; 512 and 2048 are gone.
- At most 30 frames per second. Loops that need up to 33 play up to 10% slower instead of dropping from 64 to 16 pictures.
- `FlipbookBlendFrames` is now written.

## How it works
- `bakeDescriptor` runs the effect without drawing and frames where the particles really go. The script uses the same result, so size and place match the picture.
- `renderFlipbook` draws with the viewport's runtime on its own small canvas, orthographic, along -Z. Loops start after whole warm-up cycles and their last
  quarter is blended into what came before the first picture. Measured last-to-first change against a normal step: 44 vs 39 (campfire), 4.7 vs 5.0 (smoke), 6.2 vs 6.0 (portal).
- PNGs hold straight alpha and coloured clear pixels, so filtering draws no dark edge. Additive light becomes alpha, for `LightEmission` 1.
- `materialImage` writes the picture behind a material; its flipbook is redrawn on a 2, 4 or 8 grid.
- `bakeRobloxPackage` makes the ZIP. Volumes are baked by default; pass `flipbooks: ['emitter:id']` for more. `exportRoblox(asset).bakes` lists the emitters worth baking.

## Wiring needed (lead)
1. `vfx-host.mjs`, Roblox button: `bakeRobloxPackage({THREE, asset: store.asset, like: getViewport()?.renderer, signal, onProgress})`, then save
   `<id>.zip` as `application/zip`; pause the preview while it runs, show progress and a Cancel, then show `report.losses`. Import `vfx-bake.mjs` lazily.
2. `app.mjs`: the `save` callback given to `bindVfxPanel` encodes text; let it also take a `Uint8Array`.
3. `vfx-host.mjs`, `index.html`: "Save effect" with `packVfx(store.asset)` and "Open effect" with `store.set(unpackVfx(bytes), 'import')`. Projects also use
   `.sculta`, so use this separate button, not the project picker.
4. MCP `sculta_vfx_roblox` works unchanged (script, report, and now `images`); optional: accept `flipbooks`.

## Studio check (BLOCKED here)
1. Export `fireball` and `campfire` (with `flipbooks: ['emitter:flames']`) and unzip.
2. Studio: import the PNGs with the Asset Manager, wait for moderation, copy the ids.
3. ModuleScript in ReplicatedStorage: paste `Effect.txt`, put the ids in `IMAGES`. The script editor must show no error: this is also the Luau syntax check.
4. LocalScript in StarterPlayerScripts: `require(game.ReplicatedStorage.ModuleScript).new(workspace, CFrame.new(0, 5, 0)):play()`; press Play. Output must be clean.
5. On each flipbook emitter `FlipbookIncompatible` must be empty. Check the size beside a 1 stud part, no dark edges, no gap when a loop restarts.
6. Check the assumptions: 0.28 m per stud, rotation direction, Disc axis with a sideways `EmissionDirection`, `Squash` strength, drag with acceleration, light range cap of 60.
7. Repeat in the Device Emulator and on a phone; exporting with `target: 'mobile'` caps the rate at 100.

## Known limits
- A flipbook is one flat picture from the front. Sub-pixel sparks almost vanish in 128 px cells; the report then says to keep them as particles.
- `volume:` pictures stop at the volume's box, as in the preview: the fireball's shock ring is cut square.
- Ground fog and clouds bake to 64 nearly equal pictures (3.2 per second); only the first 20 s of longer effects are baked.
- Package v2 embeds original sprite records. Roblox ZIP includes imported textures when decoded sheets are passed; nondivisible flipbook grids need reauthoring. Imported pictures are resized by cell-preserving nearest sampling, not filtered or antialiased. Premultiplied art is converted to straight alpha (color below zero alpha cannot be recovered).
- When a flipbook restarts, a one-frame gap or overlap is possible.

## Reuse
`streamPNG` (surface-stream), `bundle` (surface-roblox), `createRuntime`, `generateTexture`, `createTimelinePlayer`. The rest is independently written; no third-party code copied.

## Package v2 and imported sprite regression

- `packVfx(asset, sheetRecords)` stores normalized asset and only its referenced original sprite-sheet records. V1 `packVfx(asset)` remains byte-compatible; `unpackVfxPackage(bytes)` reads either version and returns `{asset, sheetRecords}`. `unpackVfx(bytes)` continues returning only the asset. V2 refuses missing or duplicate files, invalid encoded image headers, malformed grids and inconsistent material settings; the checksum covers asset and sprite records. Decoding and checking actual pixels before replacing editor state remains the responsibility of the host. Legacy v1 has no embedded sheets and cannot restore those textures automatically.
- `bakeRobloxPackage({..., sheets, sheetRecords})` embeds the editable effect and rasterizes supplied imported images to Roblox-size square PNGs. The same decoded sheets are available in baked previews. A flipbook grid must divide 1024 in both dimensions; incompatible sheets are reported missing instead of exporting a false-compatible image.
- Tests: `node --test tests/gap8-roblox-sheet-package.test.mjs tests/gap8-production-roblox.test.mjs tests/gap8-roblox-bake.test.mjs`: 26 passed, zero failures/skips. A distinct-color imported 2x2 fixture verified all four output cells at 1024px.
- Generated all 20 preset scripts and validated their **actual unmodified** syntax using LuaTeX's Lua parser (`luatex --luaonly check.lua script.lua`, checker: `assert(loadfile(arg[1]))`). Generated script now uses ordinary Lua assignment in place of Luau compound assignment. This is not official Luau compilation, property validation, or Studio execution; those remain open.

## Second swarm

Near-adjacent lifetime key times now retain exact numeric time instead of rounding to five decimal places; the red regression reproduced 0 and 0.000001 becoming duplicate zero-time keys. 27/27 targeted export/bake tests passed. Official Luau 0.751 (Ubuntu release) compiled 40 desktop/mobile preset scripts, not a Roblox Studio runtime. Studio connector returned HTTP 402; no scene edits or paid service.

24 actual browser ZIPs: all 20 default preset bakes, 3 custom bakes and imported sprite. 65 RGBA PNGs decoded (17 1024, 46 128, 2 256), all nonblank; ZIP CRC and report counts pass; exact packaged scripts compile with official Luau. Imported 4-cell colour sampling and v2 sheet record verified. Run `python tests/gap8-roblox-zip-audit.py --compiler /path/to/luau-compile ZIP_DIRECTORY` after browser export. Live Studio still blocked.

## Emitter timing correction
The CPU uses the nominal effect timeline for rate tracks and triggers, but allows authored nonlooping emitters to finish after that duration. Their delays and durations extend the emitter cycle period. Exported modules now use separate clocks too, with emitter delay/duration/burst timing quantized to the CPU's fixed 60 Hz ticks. In a nonlooping effect, looping emitters stop at nominal duration while delayed one-shot emitters finish by the extended horizon; timeline rate values remain at their final value. Looping effects replay delayed one-shots on the extended emitter period, independent of the nominal timeline repetition. This is wall-clock Roblox scheduling rather than exact fixed-step particle physics; frame stalls and native emission timing remain approximate.
Regression: 1 s nominal duration, looping emitter (0.5 s cycle) and delayed one-shot (1.5 s delay, 0.5 s duration): CPU and actual exported Luau under a deterministic mocked scheduler emit early at 0/0.5 s, late at 1.5 s, and in loop mode repeat late at 3.5 s rather than terminating early. Official Luau compiles and executes both mocked variants; no Roblox API or rendering was emulated.
