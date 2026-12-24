# Gap 8: particles and visual effects

Branch `gap8`, based on `merged-gap1-5` at `1d1d516`. `gap6` and `gap7` are not merged. Module contract: `docs/gap8-contract.md`.
Sources and licences: `docs/gap8-sources.md`. Per-area detail, commands and gaps: `docs/gap8-notes/`.

**Owner acceptance (2026-12-24 PHT): Gap 8 development closed at QA68 — VFX 30/30 and SFX 30/30 owner-accepted.** This is a scope/acceptance decision, not a new test result. The owner asked to mark Gap 8 done and defer phone verification. Technical evidence remains VFX 22/30 and SFX 23/30 software-complete; remaining requirements are accepted as deferred/known limitations, not verified or implemented by this documentation change. Physical Android/Tecno and live Roblox Studio have not been run. No merge or other branch change is authorized.

**Software-verified phases: 22/30.** The eight remaining phases have owner-accepted closure with their original technical gates preserved below. QA68 official debug/release builds and full regression were completed (see [SFX verification](gap8-sfx.md)); 1,886 tests passed, zero failures, 18 headless driver skips. No physical phone or Studio check.

| Phase | Status | Still missing |
|---|---|---|
| 01 | OWNER-ACCEPTED (deferred) | device baseline figures (docs/gap8-baseline.md has the desktop ones) |
| 02 | COMPLETE | |
| 03 | COMPLETE | |
| 04 | COMPLETE | |
| 05 | OWNER-ACCEPTED (deferred) | touch and screen reader on a phone |
| 06 | COMPLETE | |
| 07 | COMPLETE | |
| 08 | COMPLETE | |
| 09 | OWNER-ACCEPTED (deferred) | benchmark on a real GPU; native additive direct drawing integrated |
| 10 | COMPLETE | |
| 11 | COMPLETE | |
| 12 | COMPLETE | |
| 13 | COMPLETE | |
| 14 | COMPLETE | |
| 15 | OWNER-ACCEPTED (deferred) | frame time on a phone; dense mesh collision still over budget |
| 16 | COMPLETE | |
| 17 | COMPLETE | |
| 18 | COMPLETE | |
| 19 | COMPLETE | |
| 20 | COMPLETE | |
| 21 | COMPLETE | |
| 22 | COMPLETE | |
| 23 | COMPLETE | |
| 24 | COMPLETE | |
| 25 | OWNER-ACCEPTED (deferred) | phone GPU timing; desktop context recovery verified |
| 26 | COMPLETE | |
| 27 | COMPLETE | |
| 28 | OWNER-ACCEPTED (deferred) | phone frame times and Android background; preview cadence cap implemented |
| 29 | OWNER-ACCEPTED (deferred) | live Roblox Studio import/runtime; official Luau compilation checked |
| 30 | OWNER-ACCEPTED (deferred) | physical Android launch/validation, Tecno Spark 10 Pro, Roblox Studio |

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

## Second swarm follow-up from 829f79d
- G8.05: recovered interrupted graph and curve pointer capture, blocked concurrent curve/timeline editing, and added keyboard focus panning and selected socket states. Desktop touch and keyboard verified; native TalkBack remains open. [Physical device checklist](gap8-notes/physical-device-checklist.md).
- G8.09: native direct draw from transform-feedback state for eligible additive untextured billboards. No simulation readbacks in 25,000-particle Chromium render fixture; pixel mean difference <0.000069, expiry and both ping-pong buffers verified. Transparency/transmission and other blend modes fall back to existing renderer; forced context loss and recovery checked. Scrub cache now uses CPU and frees its private simulation on dispose. GPU driver and device FPS remain open.
- G8.15: skip redundant static sweeps once remaining motion is exactly zero, retaining moving-collider sweeps. 25,000 resting particles over 20,000 triangles: checks 225,804 to 112,902, identical Float32 positions/velocities, median 99.7 to 82.9 ms (shared desktop; p95 noisy, still exceeds target).
- G8.25: hoist ray-invariant scattering and replace four attenuation exponentials with one; avoid unchanged 3D texture uploads and repeated empty worker packets. 34 volume tests passed and nine sampled RGBA images identical; delayed example uploads 11 to 1 (160 KB less potential transfer).
- G8.29: preserve near-adjacent curve key times; verify 40 preset desktop/mobile scripts using official Luau 0.751. Actual Studio unavailable, connector returned payment required.
- G8.30: rebuilt pinned Rust fork `00e82449f6bc806a746f0d839e329c84250fed1c` with locked release WASM target, Rust 1.100.1; SHA-256 `861a416d416d20b38bacb713a7bfacbde32ab78c38db6d205b40ac0034f28f75`. No new external source copied.
- Backend controls: persistent Auto/CPU/GPU preference, precise fallback reason and 44px mobile touch target; reset renderer state before capability probing to avoid deleted-program errors. Actual Chromium 390×844 CPU→GPU→reload→graph fallback passed. Auto stays conservative; native graphs remain CPU.
- Combined volume context loss: stale GL deletion warnings reproduced and removed by dropping renderer backing resources while the old context is lost. Preserved CPU particle histories and worker fields. Paused fireball at .35s rendered 3,510 warm pixels, zero RGBA difference after restore, no GL errors. Native GPU tests verify CPU fallback, transparency fallback, two ping-pong buffers and zero simulation readbacks.
- All seven editor pages inspected in the real Chromium accessibility tree, zero unnamed visible interactive controls; keyboard wiring passed. A concurrent full-app touch retry crashed Chromium under heavy load before sprite testing; prior touch verification and separate real imported sprite test passed. Do not confuse this with Android TalkBack.
- 24 actual WebGL-exported Roblox ZIPs (20 default presets, three custom bakes and one imported sprite) passed CRC, report, 65 nonblank PNG decodes and exact packaged-script official Luau compilation. Imported 2×2 sheet retained all four cell colours and original record. Run `python tests/gap8-roblox-zip-audit.py --compiler /path/to/luau-compile ZIP_DIRECTORY`.
- QA62 (manual debug, separate app ID `dev.sculta.mobile.gap8qa`): Android35 AAPT2/JDK17/D8, correct launcher/API26-34, all 410 asset bytes match, zip integrity and v2/v3 signatures/alignment pass; 8/8 JVM tests. APK 12,171,720 bytes, SHA-256 `ecf7723855785e60ac0b996906f15473ef44fd51cf61735d4c82da3fdd369d3b`. Standard Gradle 8.9 official AGP metadata fetch progressed but did not finish; manual debug APK is not an official release and lacks optional cloudflared JNI. Physical-device launch and Studio execution remain unverified.
- Regression record: pinned-engine full run 1,753 tests, 1,735 passed, 17 Xvfb/driver skips, one pre-existing Gap 5 timed constraint-bake benchmark exceeded its threshold under concurrent load; the exact unchanged benchmark passed when rerun alone. Gap 8 focused run 397 passes, 17 driver skips; follow-up quality/cache/transport/live material checks 34/34. Chromium native renderer cases and combined context recovery were rerun after integration and passed. A fresh full final-source regression was started; do not count it as passed until complete.

## Native GPU context follow-up
- Full pinned-engine regression at af97920: 1,753 tests, 1,736 passed, zero failures, 17 Xvfb driver skips. The existing timed benchmark passed in this clean full run.
- Extended production GPU browser run found a stale second ping-pong geometry after context loss, GL error 1282 on restoration. Both native geometries are now released during context loss before generic traversal, preserving non-native particle histories and falling back to CPU. Focused exact 5,000-particle production case: same 4,291 live particles and all sampled pixels as CPU, zero GL errors, no stale disposal warnings. Renderer/material tests 30/30 passed. Full GPU harness rerun in progress.
- G8.15 follow-up: optimized the single exactly coincident burst without altering candidate counts or particle velocities. 25k test reduced cosine evaluations 200,000→6,250, 123 collision/simulation tests passed. Paired desktop median 43.9→3.3 ms; no phone FPS claim.
- Third swarm: extended strict native GPU lowering for the five-node preset opacity graph only; six compatible presets use native shader execution when GPU is selected, unsupported graphs still use CPU. Real Chromium alpha max error 2.98e-8 on playback, parameter edit and seek; 25k native direct render, transparency and context fallback pass (zero GL errors). General graph GPU execution remains open.
- Pressure solve obstacle-free specialization preserves all seven Float32 fields across 24 baseline fixtures. Interleaved desktop medians: smoke 21.259→19.752 ms, fire 156.377→104.411 ms, explosion 307.362→217.335 ms. 44/44 integrated volume/Gap7 solver tests and nine exact WebGL RGBA image comparisons passed. No physical-device timing claim.
- Full production GPU browser harness after the native geometry context repair passed, including 17 parity scenarios, shared budget, previews and context-loss fallbacks. No GL or page errors. Full integrated touch 390x844 with invalid/valid sprite sheet, all editors and persistence passed. Actual project Export/Import callbacks restored complete graph and original sprite data (Android bridge simulated, not real native picker).
- Roblox export clock: non-looping delayed emitters now finish at extended horizon, repeating one-shot emitters use the correct emission period and looping emitters keep nominal timeline cutoff. 29/29 export regression checks and 40 official Luau scripts compile. Actual generated Luau executed with mock scheduler matches CPU birth lists (3 and 11 events). Studio remains unverified.
- Preview device diagnostics record bounded JS work, display RAF gap and preview update cadence even with auto disabled, p50/p95 in milliseconds. These are not GPU FPS. 33 production quality/sync/transport tests passed. Hardware measurements remain open.
- Edge-case audit: GPU graph inspector edits now share the transactional setter with simulation, reset and context fallback. Float32-collapsed curve times safely select CPU; stale disposed plans cannot mutate state. 21/21 GPU unit checks passed. Explicit Roblox delayed-emitter bakes now extend source horizon up to 20s, reject beyond that and report invalid graph repair rather than offering an impossible bake. 32/32 export tests passed. Native pause cancels graph and curve pointer edits even without WebView pointercancel; targeted regression passed. Full integrated desktop touch passed before this follow-up; Android event simulation is not phone verification.
- Selected-buffer memory estimate now includes duplicate GPU feedback and staging, draw buffers, strip geometry/history; advisory only, excludes driver/object overhead. Synthetic native activity interruption in Chromium passed; latest full app save/reopen verification included actual Export and Import callbacks. Gap 8 focused batch 402 passes, 0 failures, 18 driver skips before audit additions; final full rerun underway.
- QA63 manual debug snapshot: pinned engine, separate app ID, 420 source files match, 410 packaged assets match, CRC, signature/alignment and launcher verified. SHA-256 `b17b4a6efe053832450e97c82c9e67b08598b3fcc83e43ac2d8b7db6547c0da5`. This is not physical launch or thermal verification. Standard Gradle progressed into Android resource/Java compilation; final build results pending.

## Standard Android build verified
Gradle 8.9/AGP 8.7.3, JDK 17, SDK/build-tools 35 and pinned Rust engine: final frozen source succeeded with `:app:testDebugUnitTest :app:assembleDebug :app:assembleRelease`, including release lint (79 tasks, 2m16s; 8 JVM tests passed, no failures/skips). Initial memory-heavy daemon failed; cached official Maven mirror retry succeeded without lowering test or lint requirements. Standard debug: SHA-256 `8dc12a9b6cb32d59b5f793576f28be8ac8ee6d58049afb8e185340dbfcbcd212` signed v2 and aligned. Standard release **unsigned** SHA-256 `7ad75c5088c1fd0474fa88c6d69a9f684a59a9eb75f743eeae491ad363b4d9cf`, package and alignment verified. Both match all 410 APK asset bytes and pinned WASM. QA63 separate debug package is the safe device-test install. Neither an Android device nor live Roblox Studio was connected.

## Final regression and remaining acceptance gates
Final complete `npm run check` on the QA63 source with pinned Rust WASM: 1,767 tests, 1,749 passed, zero failures, 18 Xvfb/driver skips. The real Chromium SwiftShader GPU browser harness passed CPU/GPU parity, native graph and direct drawing, resource ownership, transparency and context recovery; the native opacity driver fixture is among the cases independently verified in Chromium. No physical GPU performance was measured. Standard Gradle debug/release and release lint completed successfully as recorded above. All remaining roadmap gates are left open: 01 device baseline, 05 device touch/TalkBack, 09 real GPU benchmark, 15 dense collision performance, 25 real GPU volume performance, 28 device sustained speed/thermal/background, 29 live Studio import/runtime, 30 final physical integration. QA63 is the separate test APK. No physical testing claimed.

## Synchronized sound effects extension (owner request; 22/30 unchanged)
- ~~Add editable SFX cues and original sound recipes~~: 20 procedural mono sounds, 20 distinct authored preset scores, up to 32 cues per effect. Sounds page supports add/copy/delete, timing, gain, pitch, enabled state, undo/redo, selected audition and source PCM16 WAV export. Old effects remain silent, project/effect/library serialization preserves cue data. Importing a preset preserves its actual cue seconds, extends duration if necessary, and rejects oversized cue lists transactionally.
- ~~Connect sound to the live preview~~: opt-in Web Audio, master volume, bounded 16 voices and 2 MiB/12-entry decoded cache, compressor, fixed 60Hz cue crossings, no retroactive trigger during seeking/baking; pause/reset/seek/native suspension/hidden panel/context loss stop voices. Overdue cues within a single preview update play together; extreme bursts can evict earlier voices. No sample-accurate or real Android sound claim.
- ~~Package audio for Roblox~~: each distinct original WAV included once, generated Luau uses owner-uploaded audio IDs and positional Sound objects at effect origin; blank IDs stay silent, playback and cancellation mocked in actual standalone Luau. Roblox upload/moderation/experience permissions and live runtime remain unverified; one-shot effect end cuts tails and overlapping repeated instances restart the same cue. No external audio or third-party source files reused.
- Evidence: 30/30 SFX Node tests with standalone Luau; actual mobile-sized Chromium Web Audio (one context only after opt-in, five nonzero starts, five stops, no active voices after mute, native interruption and visibility; source WAV decoded header). All 20 raw source waves decode in FFmpeg (peak .77), all mixed authored scores peak <=.65 at 8kHz before compression. Four actual Chromium Roblox exports (campfire, electric arcs, rain, fireball): 13 PNGs, 9 WAVs, 16 cue manifest, ZIP CRC, official Luau compile and no browser errors. No speaker listening, Android or Studio device claim.
- Reproduce: `LUAU=/path/to/luau node --test tests/gap8-sfx-*.test.mjs`; `PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node tests/gap8-sfx-browser.mjs`. Source recipes are in `vfx-sfx-synth.mjs`.
- Scope: procedural sound cues and playback/export, not a full DAW, microphone/imported samples, arbitrary sound graph or sample-accurate audiovisual render. The original eight acceptance gates remain open.
- Mobile project round-trip: actual 390×844 editor touch, 44px controls and names, preset merge, undo/redo, effect package and actual project export/reimport via simulated native bridge pass. Long cue names now wrap within the sound row.
- QA64 separate debug APK built with pinned WASM, all 414 packaged asset bytes matched frozen sources, CRC, signature v2/v3 and alignment passed, SHA-256 `4a571fbf57d48a7a3e045e4a43662acb54503282a1089f87ac0f721044860176`. Official Gradle 8.9 / AGP 8.7.3 debug and unsigned release builds plus release lint succeeded (79 tasks). Minor sound-row wrap fix after QA64 snapshot will be included in the next APK. No physical launch.
- Further SFX roadmap (owner's expanded specification): [30-phase sound creation suite](gap8-sfx.md).

## Additional sound studio waves
See [Gap 8 SFX checklist](gap8-sfx.md) for the separate professional audio roadmap (20/30 software-complete after the two additional waves). No changes to the original 22/30 VFX acceptance count. QA67 includes actual offline Jolt contact audio, spatial WebAudio, audio-reactive graph parameters, mixer automation, character markers and conditional Ogg export. Physical Android and Studio gates remain open.
