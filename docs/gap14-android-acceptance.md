# Gap 14 Android acceptance handoff

Physical Android verification is separate from local Chromium, SDK compilation, static APK inspection, and independent Blender/Roblox artifact checks. No physical device was connected during the cloud run.

## Prerequisites

- A trusted wired or wireless ADB connection to an explicitly selected Android 8.0+ device (or your own local emulator, identified separately).
- Official platform-tools (adb), build-tools (aapt, apksigner), the exact isolated Gap 14 QA APK and its published SHA-256.
- Do not install over a different signing identity. Do not uninstall an existing app to make the test pass; preserve its projects. This harness only accepts dev.sculta.mobile.gap14qa* package IDs, never the ordinary app.

Run adb devices -l, then:
    python3 scripts/gap14-device-smoke.py --apk Sculta-Gap14-QA.apk --serial YOUR_AUTHORIZED_SERIAL --allow-install --output ./gap14-device-evidence

The command verifies APK signature/package identity before opt-in installation/update, then captures cold-launch and home/resume screenshots, resumed activity/PID evidence, process-scoped logcat, and process memory. A missing/unavailable device must fail, never be treated as a successful test. It does not clear app data or system logs and does not change rotation or device-wide settings. The JSON result's passed-adb-launch-lifecycle means exactly that, not completion of the checklist below.

### Scripted phone run (one sequence)

Enable Developer options and USB debugging, unlock the phone, keep it portrait and on the home screen. Download the `gap14-emulator-evidence` artifact of the latest passing "Gap14 emulator smoke" run (it holds `sculta-gap14qa.apk`), then from this repo with platform-tools and build-tools 35 on PATH:

    adb devices -l
    python3 scripts/gap14-device-smoke.py --apk sculta-gap14qa.apk --serial YOUR_SERIAL --allow-install --interact --minutes 15 --output gap14-phone-evidence

`--interact` drives real touch input, types a comment into the QA app's model script, rotates the screen (your rotation settings are restored), kills the backgrounded app and checks the draft returns, then samples memory, battery temperature and thermal status for the given minutes. Do not touch the phone while it runs. Send back the whole `gap14-phone-evidence` folder. Each CI run signs with a new throwaway key, so if an older CI-built QA app is installed the install fails; uninstall only that `gap14qa` app after saving anything in it.

Still by hand on the phone: pinch and two-finger pan, stylus, sculpt feel, file picker export, frame smoothness, heat in the hand.

## Device acceptance (execute and record on actual Android)

Record APK hash, package/version code, Android/WebView version, physical/emulator distinction, device/SoC/GPU/ABI, start battery and device temperature where available, test start/end times, screenshots and screen recording. Do not infer GPU performance from JavaScript timings or an emulator's host GPU.

1. **Startup/lifecycle:** install/update exact APK; cold-launch; verify editor is interactive and existing projects remain intact. Rotate portrait/landscape in ordinary user interface, Home/resume, and relaunch after OS background eviction. Examine application process logs for exceptions, crashes and ANR. Confirm unfinished native jobs cancel on pause and stale work does not revive on resume.
2. **Editor interaction:** create/import real geometry; select separate objects, touch orbit and pinch, perform a component edit and sculpt trajectory, undo/redo, save and reopen. Verify masks, materials, texture atlases, active rig and animation track data persist. Include interrupted sculpt/weight strokes, pointer cancellation and external file-picker transitions. Verify stylus pressure and palm rejection on supported physical stylus hardware, or explicitly record absent hardware.
3. **Gap 14 visual QA:** run local text recipe generation, measured multiview reconstruction from calibration fixtures, PBR projection, rigging/weighting, local motion/foot-contact audit, and bounded inspect-plan-edit loops. Confirm actual viewport output, not only tool response summaries; compare before/after. Optional neural providers require separately authorized models/dependencies; unavailable models must report blocked capability, not successful generation.
4. **Native file workflows:** export and reimport GLB/FBX and Sculta project through the Android picker; verify filenames, data sizes, exact editable state and animation/texture consistency. Exercise cancelled picker and denied permission paths without discarding current work. Validate package import/export and revision history with local fixtures only.
5. **MCP:** verify read-only default, phone review approve/reject, expired token, revoked consent and interrupted operation; inspect real tool result and viewport state. Verify configured authenticated endpoint reconnect only when explicitly available. Do not share credentials or start public tunnels solely for testing.
6. **Performance:** record frame pacing, latency, memory and thermals for representative real geometry and animation/VFX scenes. Use reproducible scene sizes and settings. Run for a stated sustained interval, record sampling/measurement method and actual result, keep device-specific measurements separate from desktop. No claim of acceptable limits without measured acceptance criteria.
7. **Export interoperability:** verify exact exported file from Android in a separate supported importer; actual Roblox Studio import and playback is a distinct test. Record any unsupported format/cases, don't infer Studio compatibility from file syntax or Blender import alone.

## Reporting

A failed or blocked item includes the exact reproduction, relevant logs, and what additional authorized hardware or environment is required. Report separately: actual device launch/lifecycle, editor workflow results, physical stylus/GPU/thermal measurements, native file picker, and Studio import. No absent hardware, unrun workflow, or blocked dependency may be marked passed.

### QA101 isolated build

Ninth focused learned-pipeline swarm: SDK35 command-line signed debug build
`dev.sculta.mobile.gap14qa8`, version 101, 13,377,379 bytes; 647 byte-identical
assets, SHA-256 `8dbe7df160496fe512e7e5e5a0f27dbe96635b69d0b6e2b290ca89072d3cfa5d`.
JVM 25/25. This is a separate QA install, not an update to QA100 or official
Gradle build. Four desktop Chromium touch/worker artifact workflows passed;
physical device, measured GPU inference and live Roblox Studio remain unverified.
