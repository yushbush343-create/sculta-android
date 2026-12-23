# Gap 8: particles and visual effects

Branch `gap8`, based on `merged-gap1-5` at `1d1d516`. `gap6` and `gap7` are not merged. Module contract: `docs/gap8-contract.md`.
Sources and licences: `docs/gap8-sources.md`. Per-area detail, commands and gaps: `docs/gap8-notes/`.

**Phases complete: 22 of 30** on this machine (Node, and headless Chromium with software WebGL2). No physical phone or Studio check; a manual debug APK was compiled and verified statically.

| Phase | Status | Still missing |
|---|---|---|
| 01 | BLOCKED | device baseline figures (docs/gap8-baseline.md has the desktop ones) |
| 02 | COMPLETE | |
| 03 | COMPLETE | |
| 04 | COMPLETE | |
| 05 | BLOCKED | touch and screen reader on a phone |
| 06 | COMPLETE | |
| 07 | COMPLETE | |
| 08 | COMPLETE | |
| 09 | BLOCKED | benchmark on a real GPU |
| 10 | COMPLETE | |
| 11 | COMPLETE | |
| 12 | COMPLETE | |
| 13 | COMPLETE | |
| 14 | COMPLETE | |
| 15 | BLOCKED | frame time on a phone; mesh collision at 25k is over a frame |
| 16 | COMPLETE | |
| 17 | COMPLETE | |
| 18 | COMPLETE | |
| 19 | COMPLETE | |
| 20 | COMPLETE | |
| 21 | COMPLETE | |
| 22 | COMPLETE | |
| 23 | COMPLETE | |
| 24 | COMPLETE | |
| 25 | BLOCKED | phone GPU timing; desktop context recovery verified |
| 26 | COMPLETE | |
| 27 | COMPLETE | |
| 28 | BLOCKED | phone frame times and Android background; preview cadence cap implemented |
| 29 | BLOCKED | Roblox Studio import and actual Luau runtime; standard Lua syntax checked |
| 30 | BLOCKED | standard Gradle APK build, pinned Rust rebuild, Tecno Spark 10 Pro, Roblox Studio |

## Test record
`npm run check` after `./scripts/prepare-engine.sh`: see the latest commit message.
Per-area evidence is in `docs/gap8-notes/`; screenshots in `docs/gap8-evidence/`.

## Follow-up from 5add26e (2026-12-24 PHT)
- ~~14: prevent moved local-emitter tunnelling~~. Swept pre-move origins preserved across repeated edits. 122 collision/simulation checks passed. Dense 25k particle mesh collision is still slow (Phase 15); candidate checks fell 8.2%, not a real-device FPS result.
- ~~16: measure partial volume occlusion~~. Actual Chromium shader alpha was 101/255 for a half-blocked fog column, 162/255 unobstructed, 0 for foreground blockade; five particle render modes also passed occlusion at 24 views.
- ~~18: graph material drivers and screen distortion~~. Six typed output sinks now drive the live shader; graph tint/alpha values reproduced on seek. Bounded scene-colour capture excludes effect geometry, has zero-strength identity and restores renderer state. Actual screen distortion changed mean red channel by 120.32 on the striped test scene. No physical GPU result.
- ~~26: retain imported sheets and render library thumbnails~~. Versioned packages and library revisions preserve original bytes and flipbook settings; real bounded renderer generates 96px thumbnails. Browser save/reload, apply, export and file-picker import verified. Storage quota and physical Android picker remain limitations.
- ~~27: author editable benchmark graphs and improve visibility~~. All 20 built-ins have a connected editable primary-emitter lifecycle graph; opacity edits affect actual particle simulation and existing motion is preserved. All 20 rendered and visually inspected. Secondary emitters retain native settings, and graph-authored effects fall back to CPU until a GPU graph evaluator exists. Snow, rain, arcs, sparks, and volumetric fire improved; see [all 20 renders](gap8-evidence/round3/all-presets.jpg).
- Other fixes: actual trail age/fade and alpha-cutout depth; worker shock delivery across every CPU emitter, including delayed worker replies; CPU backend API compatibility; 30/60fps VFX preview-update pacing; standalone effect and Roblox sprite preservation. Standard Lua parser accepted all 20 generated scripts, but this is not a Studio import.

## Verification
- Run `npm run check` after preparing the engine. This environment used packaged sculta-3d 0.4.6, SHA-256 ecc2059dc9b40a2a5a0be4de0147a12227dbd45405714ecfccac6bb23f4513d3, not a fresh pinned Rust build.
- `node --test tests/gap8-*.test.mjs` (17 headless driver cases skipped when the Xvfb/OpenGL harness is unavailable). The native WebGL2 path is separately exercised in Chromium SwiftShader.
- Set PLAYWRIGHT and CHROMIUM to installed executables/modules. Run `node tests/gap8-render-browser.mjs /tmp/evidence`, `BROWSER=$PWD/tests/gap8-browser-kit.mjs ROOT=$PWD/app/src/main/assets node tests/gap8-gpu-browser.mjs /tmp/evidence`, and `node tests/gap8-library-browser.mjs`. For volume tests set CHROMIUM_EXECUTABLE_PATH and run `python tests/gap8-volume-browser.py /tmp/evidence`.
- Full Node regression: 1,743 tests, 1,726 passed, zero failed, 17 driver skips; actual Chromium SwiftShader parity harness passed separately (17 simulation scenarios, shared pool, backend fallback, context loss and pixel comparisons; no GL/page errors). Renderer harness passed with no shader or script errors. Full 390x844 touch editor passed, including invalid and valid sprite import, save/reopen and timeline/colliders. Library browser and partial-depth volume browser passed.
- Native VFX activity pause/resume now combines user pause, document visibility and native activity suspension. 31 focused quality/sync/transport checks passed; mobile-size Chromium freeze/resume and user pause verified. Android Java compilation succeeded.
- Android SDK35, JDK17 manual AAPT2/Javac/D8 build: all 8 pure JVM tests passed, 804/804 packaged asset bytes matched, CRC/signatures v2/v3/zip alignment and launcher passed. QA APK SHA-256: `389e46a6e97bd742b669208222e4dd4aea31f068387caf912c76419506f8a72f`. Official Gradle 8.9 failed resolving AGP 8.7.3 through this environment's Java network connection; no pinned Rust rebuild and no optional cloudflared JNI. Fresh debug signature may not upgrade an existing installation. This is not an official Gradle build or launch test.
- Desktop/Chromium simulated touch and software WebGL only; no physical GPU, Android launch/phone or Studio verification. No new dependencies or third-party artwork.

## Next
1. Complete APK compilation and native checks with the pinned Rust engine.
2. Run the remaining phone-specific gates (01, 05, 09, 15, 25, 28), including thermal and frame-time measurements.
3. Verify actual Roblox Studio package imports (29), then final integrated QA (30).
