# Gap 19 — Extensibility (10 phases)
- [x] ~~19-01 Versioned public SDK, documented lifecycle, capability negotiation and compatibility policy.~~ (software verified; documented supported scope)
- [x] ~~19-02 Plugin manifest, package format, dependency resolution and integrity verification.~~ (software verified; documented supported scope)
- [x] ~~19-03 Third-party addon install, update, disable, uninstall and rollback with user consent.~~ (software verified; documented supported scope)
- [ ] 19-04 Blender-style scripting API for scene, mesh, material, animation, asset and project operations; not a promise of bpy compatibility.
- [x] ~~19-05 Custom tools/operators, contextual UI, undo transactions and validation.~~ (software verified; documented supported scope)
- [ ] 19-06 Custom geometry, material, VFX and SFX nodes with typed ports and serialization.
- [x] ~~19-07 User-defined macros, recording, replay, cancellation and dry-run preview.~~ (software verified; documented supported scope)
- [ ] 19-08 Permission model, isolation, resource quotas, explicit file/network access and revocation; no arbitrary privileged code.
- [x] ~~19-09 SDK documentation, templates and at least ten working example addons covering tools, nodes, import/export and macros.~~ (software verified; documented supported scope)
- [ ] 19-10 Adversarial plugin tests, crash containment, API compatibility and Android installation workflow.

Candidates: https://github.com/blender/blender, https://github.com/godotengine/godot, https://github.com/bytecodealliance/wasmtime, https://github.com/extism/extism, https://github.com/quickjs-ng/quickjs, https://github.com/luau-lang/luau. Evaluate Android support, sandbox guarantees and distribution policy. Do not treat an embedded interpreter as a security boundary without testing.

Branch: gap15-19; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Original owner roadmap retained. Status: implementation and verification in progress. No physical or external app claim without evidence.

## Wave 1–3 implementation and evidence
See [SDK contract, provenance and tests](gap19-evidence.md). Local data-only SDK with a live addon panel, explicit review/permission grants, bounded packages and exact dependencies, disable/update/rollback, actual existing file choosers, preview and atomic native undo, native geometry repair operators, scoped UI macro recording, shader group library contributions and 13 working original packages. SDK/host focused suite 18/18; cross-module suite adds 3 passing tests. Actual Chromium mobile workflow passed through project roundtrip and shader rendering; synthetic native callback is not physical Android. Broad scripting and geometry/VFX/SFX custom node types remain incomplete. Explicit filesystem chooser supported, arbitrary network/code deliberately denied; physical Android installation unverified.

## Status and evidence
**6/10 software-verified.** Scoped declarative SDK with consent, version/dependency checking, atomic native operators, actual UI macro recording, and 16 working examples. Broad scripting, general geometry/VFX/SFX node domains, explicit network capability and physical install remain open. See [detailed implementation and QA](gap19-evidence.md).

Wave5: scoped metadata API and typed terrain geometry nodes now operate through real Gap16/Landscape editor. 16 original example packages and 22/22 SDK/host/terrain tests; 25/25 including cross-module. Actual Chromium rename/hide native undo and terrain insertion/preview/graph undo passed. 19-04 and 19-06 remain partial for broader scripting, animation/assets and general/VFX/SFX node domains.

QA82 continuation: bounded object-motion addon recipes now create native editable transform tracks with independent animation permission, target/parent/playhead binding, undo/redo, GLB and native project persistence. 17 original examples, 31/31 focused/cross-module tests. Actual mobile Chromium timeline and numeric GLB verification (0.4-unit lift over 1.5s) and old addon workflows passed. No overwrite of authored animation; scoped object tracks only. 19-04 remains partial, 19-06/08/10 open. See [QA evidence](gap19-evidence.md).

QA83 continuation: bounded typed mesh DAG node contributions and permission-reviewed native mesh insertion now support real indexed primitives, transform chains, join, PBR settings and UVs. 18 examples; 37/37 focused regression, actual Chromium 545-vertex/668-triangle editor insertion and project/GLB/undo verification passed. No Boolean union or all-domain claims; 19-04/06/08/10 still open. See [QA evidence](gap19-evidence.md).

QA84 continuation: explicit `asset.save` permission saves selected static mesh/material as new actual local IndexedDB GLB asset using user-entered Library attribution, reviewed context and cancellable add-only writes. 20 example addons, 40/40 focused regression. Actual Chromium 21,260-byte mesh and 36,620-byte material storage, duplicate refusal, stale attribution refusal, native Library insertion/Undo and reload all passed. 19-04 still partial for broad script/project/asset workflows; 19-06/08/10 remain open. See [QA evidence](gap19-evidence.md).

Final security review: registry revocation now actively aborts in-flight asset transactions, pending async consent review is invalidated on pause/cancel, and animation undo preserves unrelated tracks. 43/43 focused/cross-module serial tests. 6/10 software-verified; four broader requirements remain open.

Continuation: scoped typed numeric VFX and SFX nodes now integrate with the native saved Motion & Effects recipe and ordered viewport undo; SFX edits only metadata of an existing user-imported WAV, never audio bytes or synthesis. 22 examples, 48/48 focused tests passed. Real browser fixture prepared; local run stalled and integrated rerun pending. 19-06 broadened across all four typed domains but remains open for full authoring/verification.

Continuation: optional network.open mediates an exact reviewed static HTTPS documentation URL in an external browser, with separate per-run confirmation and independent native Java validation; no addon network requests/response access, no CSP relaxation. 23 examples, 51/51 focused JS + 1/1 JVM test passed. No external network was contacted. 19-08 still partial for broader scoped network sandbox; 19-10 open.

Continuation: project.version operator saves actual checksum-verified local version history using user-reviewed note, project revision and cancellable existing archive transaction. 24 examples; 62/62 scoped JS regression including Gap16 storage. Browser fixture prepared for integrated rerun. All six scripting domains now have supported declarative operations, but 19-04 stays partial for broader scripting; 19-06/08/10 open.
