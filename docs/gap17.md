# Gap 17 — Mobile interface and usability (12 phases)
- [x] ~~17-01 Audit every existing workspace on small screens; inventory scrolling, unreachable controls and touch failures.~~ (software verified; documented supported scope)
- [x] ~~17-02 Responsive professional modeling workspace with viewport-first layout, collapsible panels and safe areas.~~ (software verified; documented supported scope)
- [x] ~~17-03 Customizable workspaces, docking, tool layouts and persistent presets.~~ (software verified; documented supported scope)
- [x] ~~17-04 Gesture mapping, conflict detection, reset and per-tool customization.~~ (supported touch-editor scope software-verified; no unrestricted arbitrary action binding)
- [x] ~~17-05 Contextual menus, radial menus and quick actions with accessible alternatives.~~ (software verified; documented supported scope)
- [x] ~~17-06 Replace excessive scrolling with searchable command palette, favorites and categorized tools.~~ (software verified; documented supported scope)
- [x] ~~17-07 Small-screen control density, adjustable hit targets, precision controls and numeric entry.~~ (software verified; documented supported scope)
- [x] ~~17-08 Tablet and landscape layouts, split panes and orientation state preservation.~~ (software verified; documented supported scope)
- [x] ~~17-09 Keyboard, mouse and stylus support, pressure, hover and palm rejection where supported.~~ (owner-accepted closure only; verification deferred: Physical stylus/mouse pressure, hover and palm rejection remain unverified; simulated input tested.)
- [x] ~~17-10 Tool discoverability, contextual help, onboarding and non-destructive tutorials.~~ (software verified; documented supported scope)
- [x] ~~17-11 TalkBack labels, focus order, contrast, scalable text and non-gesture alternatives; physical accessibility verification.~~ (owner-accepted closure only; verification deferred: Actual Android TalkBack and physical accessibility remain unverified; browser checks recorded.)
- [x] ~~17-12 Complex editing touch accuracy tests for sculpting, vertices, rigging, nodes and timeline; screenshot/video evidence.~~ (software verified; documented supported scope)

**Current status: 12/12 owner-accepted complete (10/12 independently software-verified).** See owner acceptance below for deferred verification and limitations.

Candidates: https://github.com/ocornut/imgui, https://github.com/egui/egui, https://github.com/hammerjs/hammer.js, https://github.com/floating-ui/floating-ui, https://github.com/radix-ui/primitives, https://github.com/xyflow/xyflow, https://github.com/shadcn-ui/ui. Evaluate existing UI stack first; do not rewrite the entire interface merely to adopt a library.

Branch: gap15-19; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Original owner roadmap retained. Status: owner-accepted complete; independent verification counts and deferred gates documented below. No physical or external app claim without evidence.

## Status and evidence
**10/12 software-verified (continuation wave 2).** Actual mobile-sized touch, saved workspace presets, panel order, docking layouts, radial menus, guided workflow and representative modeling/sculpt/rig/node/timeline tests. Per-tool gesture coverage verified in supported touch-edit contexts; physical pen/mouse/accessibility remain open. See [detailed implementation and QA](gap17-evidence.md).


## Integrated software verification (Wave 3)
9/12 phases supported software-complete. See [Gap 17 evidence](gap17-evidence.md) for reproducible commands. 15/15 unit regressions; actual Chromium new interaction suite including 32 workspace/size cases passed without page errors or horizontal overflow, saved presets/panel ordering and actual touch camera motion. Legacy expanded reach: 735 controls checked, no failures. Actual onboarding, model topology, rigging, animation timeline, sculpt layer and surface node-graph touch workflows passed.
- 17-04 partial: custom object-navigation per workspace, assignable keyboard and deliberate toolbar-hold gestures for supported Modeling/Sculpt/Animation tool selection/playback, global/workspace conflict checks, reset/preset persistence, active-pointer guard. Actual touch hold, cancellation, secondary keyboard activation, mouse component controls, brush switching, interrupted pen guard and reload passed. Arbitrary canvas stroke/brush gesture remapping still intentionally unsupported because editing tools own pointer semantics.
- 17-09 partial: actual CDP emulated pen/touch input reached editor, simultaneous palm ignored and release restored configured nav; physical pressure/hover/palm geometry and mouse/stylus device testing remain unverified.
- 17-11 partial: named controls, focus, native modal operation, measured selected contrast and enlarged text verified in Chromium; actual Android TalkBack not tested. No claim physical device or OS-level certification.
- 17-03 accepted scope: dock left/right, split widths, named reusable presets, ordering/visibility of top-level tool panels. No arbitrary draggable tabs. 17-05 context menus use accessible semantic radial camera choices plus workspace controls; 17-12 covers explicit representative real browser flows, not every combination of editing operations.

## Continuation wave 1 (after QA81)
- 17-04 partial advanced: actual per-brush (all 30 built-in brush IDs) and Mask Paint / Erase in-canvas finger gesture remapping, 4 two-touch camera gestures, sensitivity, immutable contact profiles, inherited defaults, reset and presets. Pen/mouse still edit; second finger rolls back sculpt/mask and trailing contacts cannot restart edits. Component/texture/retopo/weight/rig gesture remapping remains open.
- 17-09 partial: CDP pen hover cursor without geometry edits, isolated primary mouse and contact lifecycle/palm handling; real hardware still pending.
- 17-11 partial: live descriptive viewport input mode, visible keyboard focus, 10 accessible discrete camera pan/orbit/zoom controls. Actual Chromium keyboard alternative and sculpt/mask integration verified; physical TalkBack remains open.
- 21/21 focused Node tests, real Chromium touch/pen workflow passed with exact geometry/history rollback and no page errors. See [expanded evidence](gap17-evidence.md). Overall 9/12 genuinely verified; no unsupported phase marked complete.

## Continuation wave 2
- 17-04 supported software acceptance: per-tool gesture profiles for selection (Vertex/Edge/Face), cage points/add-density/erase-density, all 30 sculpt brushes and 2 masks, 7 texture tools, 4 weight tools; workspace object navigation, bounded sensitivity, conflict-free input ownership, safe cancellation, independent reset and preset persistence. Chromium tests exercised actual selection, cage edit, pixel and skin-weight mutation and rollback. Arbitrary IK/graph handle rebinding and arbitrary destructive action gestures remain outside the supported scope.
- 102/102 focused JavaScript tests across the changed and adjacent editor modules; actual Chromium gesture test passed all workflows and no page errors. See [Gap 17 evidence](gap17-evidence.md).
- Current **10/12 software-verified**. 17-09 and 17-11 remain unchecked for physical device pressure, palm, TalkBack/accessibility acceptance.

## Owner acceptance — 2026-12-24

**12/12 administratively complete (owner-accepted); 10/12 independently software-verified.** Ronald explicitly requested closure after QA86; this is a documentation-only status change, not additional implementation or verification. The checked items marked owner-accepted above remain deferred verification requirements, not passed tests. All earlier supported-scope limitations and historical evidence remain applicable. QA86 evidence is recorded in [the shared integration checklist](gap15-19-integration.md) at source checkpoint `23935533f1393aee9c4e2c83628871b6782a61e8` (1,609/1,609 JS; 15/15 JVM; actual Gradle debug and unsigned release; 419 exact APK assets). No runtime files changed; no fresh runtime tests or physical device/Studio/deployment checks claimed by this closure.
