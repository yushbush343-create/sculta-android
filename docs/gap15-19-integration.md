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

## Wave 4–5 QA80
37/64 supported software requirements verified: Gap15 7/12, Gap16 8/12, Gap17 9/12, Gap18 4/12, Gap19 6/10, shared 3/6. Actual Chromium: 17.96MB cancellable GLB preflight (button/native pause, unchanged scene/storage), 2,000 mesh hierarchy limited to 64 rows, independent render/export of 121 objects (21,440 triangles), exact source geometry after LOD and instancing, GPU hybrid normal computation parity with maximum component error 5.96e-8, secure scene/terrain addon edits and 16 original packages, local same-origin two-editor-tab metadata sync. No cloud or hardware acceleration speed claim.
QA80 official SDK35 manual debug build signed v2/v3, 394 exact packaged asset files including pinned engine, alignment passed. SHA256 2470004645545b2647b9e826793d910c799b2a2a9dc037927f0933a311735812 (12,051,810 bytes). Android JVM 10/10. Focused verification 132/132 and separately staged restore + secondary weights 3/3. QA79 full run had three fixture failures because synthetic GLB bytes were invalid for newly enforced validation; replaced invalid fixtures with actual valid GLB and preserved semantic stale-load/animation target assertions. Full final run in progress. Existing Rust native debug performance test 8–11s vs 5s threshold even isolated; geometry assertions pass. Canonical optimized release rerun in progress; no fork changes or lowered thresholds.
