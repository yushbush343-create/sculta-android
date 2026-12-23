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
See [cross-module QA](gap15-19-evidence.md). I-01 local contracts; I-02 actual mobile-sized browser rigged multi-material edit, undo/redo, save/reopen and independent Blender/Godot verification; I-05 actual declarative addon approval, custom material node/operator, macro, undo, permission denial and rollback. No general arbitrary-code runtime. I-03 remote service/account verification, I-04 complete out-of-core scene streaming (real 121 object preview/source fidelity verified), I-06 physical Android and final release acceptance remain open.

## QA79–81 milestone record
QA79 frozen source Git 4a41f1739a544ef261b2612d00f53516fd30a00c: 107/107 focused tests, 389 exact assets, version 79 debug signature/alignment. Baseline untouched source npm check 1325/1325 with packaged 0.4.6. Source-pinned WASM from 00e82449f6bc806a746f0d839e329c84250fed1c Rust1.89.0 SHA256 2b1749738a68ca5adbb2387d2f282001b04d333cb765005693d6cea9a22d4b58. QA79 full 1429/1432 with three invalid synthetic GLB tests; corrected real minimal fixtures and async wait while retaining rejection/rollback assertions; targeted 3/3 passed. QA80 Git 191f80ef5ced498233a59778420dca2f2329d562 with 132/132 focused, 394 exact assets, 10/10 JVM; SHA256 2470004645545b2647b9e826793d910c799b2a2a9dc037927f0933a311735812.
QA81 Wave6: opaque authoring settings retained with source hash, bounded inert schema, explicit FBX camera/light/metadata loss warnings, exact editor save/reopen. **38/64 software-verified** (8/12 Gap15, 8/12 Gap16, 9/12 Gap17, 4/12 Gap18, 6/10 Gap19, 3/6 shared). Final targeted 142/142 including updated old staged-load and skin-limit regressions, no failures/skips. QA81 SHA256 78f90954c881b4e9e22f8e3e038ce34f3efb73f6b4dad9dd915f09d8dac70be1, 394 exact packaged assets, 10/10 JVM, signed v2/v3 and aligned. Manual official SDK35 AAPT2/Javac17/D8 (no Gradle release claim on this build); physical Android/Studio not connected. Native debug source baseline speed assertions fail when unoptimized on this host (8–11 s vs 5 s). Rust1.100.1 optimized test profile unchanged overlap assertion passes 0.360s/0.092s. Canonical release suite in progress, no fork change or disabled tests. Final full JS regression on QA80 runtime in progress; QA81 narrow changes verified as above.
