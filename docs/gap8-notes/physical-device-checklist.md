# Gap 8 physical-device evidence checklist (G8.01/G8.05)

This checklist is pending. Desktop Chromium does not prove Android touch, TalkBack or device performance. Begin with an APK built from the exact GitHub revision under review. Record the APK's SHA-256, version name/code, commit, device manufacturer/model, OS/WebView version, battery condition and temperature. Keep screenshots/screen recordings and raw timing logs next to the report.

## Before testing
1. Plug in the Tecno Spark 10 Pro (or an explicitly approved equivalent) and enable USB debugging. Run `adb devices -l`; require an authorized physical serial, not an emulator.
2. Use `adb -s SERIAL shell getprop ro.product.model`, `adb -s SERIAL shell getprop ro.build.version.release`, `adb -s SERIAL shell dumpsys webviewupdate`, and `adb -s SERIAL shell dumpsys battery`. Record exact outputs.
3. Inspect APK application ID and version with the Android SDK's aapt tooling; installation must not replace an unrelated release or erase existing projects. Do not uninstall or clear app data to make a test pass.
4. Open Sculta, enter the 3D viewport, open Particles & VFX. Use a disposable project, not an existing user project.

## G8.05 touch and assistive technology
Run first with TalkBack off, then with TalkBack on. Test portrait and landscape. Mark individual rows pass/fail with expected vs observed and recording timestamp. Use native TalkBack settings rather than assuming desktop accessibility data matches Android.

| Test | Expected |
|---|---|
| Tabs, section headings, fields and material picker | All controls reachable with swipes; button name and current state read correctly. Double-tap activates once. No horizontal scrolling or hidden focus. |
| Add particle, curve, set size and math nodes | Search and tap each result; names and descriptions intelligible, no duplicate action. |
| Node board tap/drag wiring | Tap output then compatible input; alternate drag path also creates one link. Invalid type reports understandable error without modifying the graph. |
| TalkBack node wiring | Navigate to output socket by swipe, activate; TalkBack announces pressed/selected state and instructions. Navigate to matching input even when clipped; visible board pans to focus. Activate; single wire added and pending state cleared. |
| Pinch/pan and selection | TalkBack off: two-finger pinch zooms, one-finger background drag pans, lasso/copy/delete work. TalkBack on: confirm supported explore-by-touch and alternatives (Fit, zoom buttons, multi-select, keyboard if available). |
| Interrupt gesture | Begin node drag or curve/timeline drag, interrupt via OS notification shade or Home/return. No edit from cancellation; next intentional gesture works; undo/redo remains coherent. |
| Curve/gradient and timeline | Select point/key using named field as alternative to direct dragging. Edit time/value with TalkBack and keyboard. Undo restores original. |
| Sprite import | Import a known 4-column × 2-row PNG with valid frame settings; invalid 3-row settings must fail. Confirm Android picker, original image and settings survive save/reopen. |
| Native export/import | Save effect file and package; reopen via Android picker. Import user effect containing its own sprite sheet. Validate visual match, revisions and thumbnails. |
| Navigation | TalkBack exit of board and panel returns to ordinary app controls; Android Back does not silently discard pending changes. |

If TalkBack prevents direct gesture access, pass only when the workflow has a functional accessible alternative. List gaps separately, even if general touch works.

## G8.01 device baseline
Use the exact same preset/quality, count and duration as desktop comparison. Tests should include Magical Aura, Snow, Campfire and Volumetric Fireball at Low, Medium and High (60 s each); separate auto-quality runs. Capture three repeats from stable temperature, then a 10-minute sustained run. Keep display refresh/device power mode fixed.

- Record median/p95 whole-frame time from debug WebView performance trace where supported; record simulation cost separately, not from a desktop benchmark. Keep GPU driver/backend status in the report.
- Capture `adb -s SERIAL shell dumpsys meminfo PACKAGE` before and after each preset (total PSS, native and EGL/GL allocations if reported).
- Record battery and thermal information from `adb -s SERIAL shell dumpsys battery` and `adb -s SERIAL shell dumpsys thermalservice`, if exposed. If a metric is unavailable, state unavailable.
- Record actual player continuity after 30 s backgrounding (Home, then reopen); no stale frames or increasing memory on repeated effect starts/stops.
- Complete the original budget table in `docs/gap8-baseline.md` using raw numerical measurements, including 5,000 light-force particles and medium profile whole-frame p95.

## Acceptance record
| Run | Device and commit | Actual measured result | Pass/fail | Evidence |
|---|---|---|---|---|
| Physical device detection | No attached Android device in Cloud QA (adb returned empty serial list) | Pending real hardware | BLOCKED | adb devices -l |
| TalkBack | Pending | Not executed | BLOCKED | — |
| Baseline | Pending | Not executed | BLOCKED | — |

Do not mark the phases complete based on this checklist or APK compilation alone.

## Desktop accessibility preflight (wave 2)
The integrated app passed `ROOT=/path/to/assets PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node tests/gap8-accessibility-browser.mjs` at 390×844 with actual Chromium AX-tree inspection. Every visible interactive control in the tested editor pages had a name: Emitters 52, Nodes 30, Materials 22, Volumes 24, Colliders 24, Timeline 23, Effect 27. A real keyboard Enter workflow connected particle age output to a curve input, updated the aria-pressed wire state and left all 52 resulting controls named. This does not verify the Android TalkBack experience. The concurrent full app touch run with a sprite fixture was interrupted at the Effect page by a Chromium target crash under severe shared host load; it did not reach the sprite steps. Do not report that run as passing.

## Latest integrated rerun (b93d59b plus active integrated render/runtime fixes)
- Full production app at 390×844, real desktop Chromium software WebGL2, full touch harness passed with zero skipped steps: graph tap and drag wiring, invalid types, subgraphs, timeline, emitter/collider/material fields, invalid 3-row sprite sheet, valid 4×2 sprite import and assignment, preservation on reopen, volumes and no horizontal overflow or new page errors. Use `KIT=./gap8-browser-kit.mjs SHEET=/path/to/balls.png PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node tests/gap8-editor-app.mjs /path/to/screenshots`.
- Independent production Export button and Import callback also passed: `ROOT=/path/to/assets SHEET=/path/to/balls.png PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node tests/gap8-project-vfx-browser.mjs`. The file bridge was simulated only; the actual project creation, parsing, export and interactive viewport restore code ran. A two-node one-link graph and exact original sprite image bytes/options were restored after clearing the live project.
- The earlier interrupted desktop rerun is now superseded by the complete passing desktop run. No actual Android file picker, touch hardware, or TalkBack test occurred. Keep G8.05 open against those remaining criteria.

## Phase 28 preview measurement notes
The preview quality governor's rolling statistics historically recorded no samples when automatic quality was disabled. New independent bounded timing diagnostics measure all selected preview frames even in fixed-quality mode: **VFX JS work** (elapsed CPU-side update/submit time), **display RAF gap** (interval between JavaScript frame callbacks), and **preview update gap** (interval between selected preview callbacks, including frame cap). These are not GPU execution-time measurements. Test command: `node --test tests/gap8-production-quality.test.mjs tests/gap8-production-transport.test.mjs` — 15/15 passed, no skipped tests. Synthetic 60Hz timestamps with a 30Hz cap correctly yield 60 work samples, 119 display intervals (16.67ms), and 59 preview intervals (33.33ms); native background interval does not contaminate statistics. A rolling 240-sample view is not a whole-test measurement: save full Chrome performance traces for sustained comparisons and report their true duration.

The original memory estimate is a preliminary model, not a measured PSS, and it excludes some allocations from GPU feedback, render targets and trail geometry. Do not set a claimed hard device limit using that estimate. Collect actual memory and thermal data according to the checklist. The Android activity sends pause/resume events and the VFX lifecycle honors them; a real interrupted touch is nevertheless required to see whether native pointer cancellation occurs on the device.

Subsequent verified improvements: estimated known VFX buffer storage now includes both GPU feedback buffers, commands/readback, CPU/GPU draw copies, render scratch, capped strip buffers/indices and trail state (not measured PSS or driver memory). Quality/transport suite now 16/16. Native Android pause cancels unfinished pointer board/curve gestures via the existing rollback handlers: 35/35 editor tests and real Chromium synthetic native-pause touch regression passed. The actual Android event and hardware path still require the phone test above.
