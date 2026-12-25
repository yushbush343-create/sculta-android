# G14.40 Android: emulator evidence

These are emulator results (x86_64, API 34, software GPU swiftshader, GitHub-hosted runner with KVM). Nothing here is a physical-device result.

## Run

- Workflow `.github/workflows/gap14-emulator.yml`, run 51781065382 on commit 6b238fbd: passed.
- QA APK from `scripts/gap14-qa-apk.sh` (not the Gradle build), SHA-256 `5f91fe22f76664b3c9c8301ebde5c22fdfaa946d28b3af4145ca147af1c2af7f`, throwaway signing key.
- Harness `scripts/gap14-device-smoke.py --interact --minutes 4`.

| Check | Result |
|---|---|
| Signed isolated APK, install, cold launch (`am start` 4641 ms) | pass |
| Editor interactive (`Local engine ready`) | pass |
| Touch drag orbits the viewport | pass, 31% of sampled viewport pixels changed |
| Tap on viewport | sent, no crash (selection not asserted) |
| Top view button | pass, 14% of screen changed |
| Typed edit and Save local | pass |
| Landscape and portrait, same process, edit kept | pass |
| Home and resume, edit kept | pass |
| `am kill` in background, relaunch, draft recovered and builds | pass |
| 4 minutes of orbit swipes | app PSS 87 to 93 MB, WebView renderer 110 to 117 MB, thermal status 0 |
| Log scan for app crash, ANR, script errors | clean |

Screens: `docs/gap14-evidence/android/emulator-screens.png`. Data: `report.json`, `samples.json` beside it. Memory rose about 5 to 7 MB in the first two minutes and was flat after; four minutes cannot rule out a slow leak.

## "App isn't responding" while scrolling: diagnosed, partly ours

Diagnostic runs 51785442188 and 51788072669 (temporary workflow, since removed; artifacts kept 7 days) scrolled the editor page up to 126 times, then pulled `/data/anr` with `adb root`.

Where it was blocked (emulator GPU pipe, `qemu_pipe_read` under the GLES encoder):

- Run with UI dumps: main thread in `ThreadedRenderer.syncAndDrawFrame`, waiting on `RenderThread`, which sat in `glBufferDataSyncAEMU_enc` -> `qemu_pipe_read` from WebView drawing.
- Run with plain swipes: ANR at swipe 19. Load 15 on 2 vCPUs, 61% kernel; `RenderThread` waiting in ART and `Chrome_InProcGpuThread` runnable. The main thread had waited 12 s in total for a CPU.
- Unchanged app, plain swipes: `Chrome_InProcGpuThread` again in `qemu_pipe_read`.

So it is not caused by uiautomator: a user who only scrolls can hit it on this emulator. No stack showed our Java code (bridge methods or file writes) on the main thread.

What was ours: the 3D view kept drawing every frame after it had scrolled off screen, using 31 to 54% of a core on the WebGL thread. It now skips the draw while off screen (`viewport.mjs`, test `tests/gap14-offscreen-draw.test.mjs`), which measures 0%.

| Plain scroll, valid runs | ANR |
|---|---|
| Without the skip | 3 of 5 |
| With the skip | 0 of 3 |

The CPU saving is measured. The ANR difference rests on few runs and does not prove the skip ends it. Whether a real GPU can stall this way is unknown: scroll the whole page on the phone. Two further runs were discarded because Android killed the app during boot when the Google fonts provider it used restarted; that can also fail a normal CI run.

Frame stats (`gfxinfo`, median about 80 to 130 ms) come from the software GPU and say nothing about phone performance.

## Gradle build (cloud sandbox)

Official build with Gradle 8.9, AGP 8.7.3, JDK 21, SDK platform 35, build-tools 35.0.0 (command-line tools 17093898), engine from `sculta-androidrust` 00e82449: `gradle --no-daemon :app:testDebugUnitTest :app:assembleDebug` BUILD SUCCESSFUL.

- Unit tests: 25 run, 0 failures, 0 errors, 0 skipped. `npm run check`: 3147 tests, 3145 pass, 0 fail.
- `app-debug.apk`: 14,151,701 bytes, SHA-256 `e6ac6fdd71fabbfadb0048181c8baf2177b97ceec04146a8cefe7ee54e257ace`, `apksigner verify`: v2 scheme verified, sandbox debug certificate.
- Gradle here reported some Maven Central jars as missing (plain curl got 200; cause not established). The passing build read Central through `maven-central.storage-download.googleapis.com` using a local init script outside the repo. TLS checks stayed on. CI's `android-apk.yml` uses JDK 17 and was not run on this branch.

## Not verified

Physical touch feel, pinch and multitouch, stylus, real GPU frame rate, thermals, native file picker. The phone command sequence is in `docs/gap14-android-acceptance.md`, "Scripted phone run".
