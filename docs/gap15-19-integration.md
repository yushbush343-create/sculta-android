# Gap 15–19 shared integration checklist

Branch: gap15-19; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Independent gaps 6–14 are not merged. No other branches modified.

- [x] ~~I-01 Freeze shared scene IDs, schema versions, transactions, asset references, job interfaces and permission contracts.~~ (supported software workflow verified; limitations documented)
- [x] ~~I-02 Import a rigged multi-material scene, edit on mobile, save/reopen, undo/redo and export; verify external round trip.~~ (supported software workflow verified; limitations documented)
- [ ] I-03 Synchronize linked assets and projects across clients; test conflicts, offline edits, version restore and crash recovery.
- [ ] I-04 Stream a large procedural scene, edit instanced objects, use LOD and export original fidelity; benchmark resource usage.
- [x] ~~I-05 Install a sandboxed addon, add a custom node/operator, run a macro, undo it and verify permission denial and rollback.~~ (supported software workflow verified; limitations documented)
- [ ] I-06 Full regression, physical Android QA, release APK build, documentation and evidence audit. Do not mark physical-device or external-app tests passed without actual execution.

## Execution
Six agents: interchange, scene/project, mobile UX, performance, extensibility, contracts/security/QA. Root owns integration and build. Original 58 gap phases + 6 integration requirements = 64. Tests and software capabilities distinguish from device and deployed services.

## Integration evidence
See [cross-module QA](gap15-19-evidence.md). I-01 local contracts; I-02 actual mobile-sized browser rigged multi-material edit, undo/redo, save/reopen and independent Blender/Godot verification; I-05 actual declarative addon approval, custom material node/operator, macro, undo, permission denial and rollback. No general arbitrary-code runtime. I-03 remote service/account verification, I-04 complete out-of-core scene streaming, I-06 physical Android and final release acceptance remain open.

## Wave 1–3 frozen QA79 checkpoint
Baseline independently tested from untouched base using package engine 0.4.6: 1,325/1,325, zero failures/skips. Pinned fork 00e82449f6bc806a746f0d839e329c84250fed1c rebuilt with Rust 1.89.0, WASM SHA256 2b1749738a68ca5adbb2387d2f282001b04d333cb765005693d6cea9a22d4b58. Frozen focused JS 107/107, zero failures/skips. Official SDK35 tools (manual AAPT2/Javac17/D8, not Gradle) debug QA79 389 exact packaged assets, 10/10 Android JVM, v2/v3 signature and alignment verified, app ID dev.sculta.mobile.gap1519. APK SHA256 21faec0f6743f1ff2e351fc8a7228c50b50f4ac905a1ef42a1de51481f330105. Full pinned regression still running; source-native Rust1.89 debug extreme-chain watchdog abort, no test modified. Retry with official Rust1.100.1 underway. No phone/runtime claim.
