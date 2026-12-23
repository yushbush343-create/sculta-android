# Gap 17 — Mobile interface and usability (12 phases)
- [x] ~~17-01 Audit every existing workspace on small screens; inventory scrolling, unreachable controls and touch failures.~~ (software verified; documented supported scope)
- [x] ~~17-02 Responsive professional modeling workspace with viewport-first layout, collapsible panels and safe areas.~~ (software verified; documented supported scope)
- [x] ~~17-03 Customizable workspaces, docking, tool layouts and persistent presets.~~ (software verified; documented supported scope)
- [ ] 17-04 Gesture mapping, conflict detection, reset and per-tool customization.
- [x] ~~17-05 Contextual menus, radial menus and quick actions with accessible alternatives.~~ (software verified; documented supported scope)
- [x] ~~17-06 Replace excessive scrolling with searchable command palette, favorites and categorized tools.~~ (software verified; documented supported scope)
- [x] ~~17-07 Small-screen control density, adjustable hit targets, precision controls and numeric entry.~~ (software verified; documented supported scope)
- [x] ~~17-08 Tablet and landscape layouts, split panes and orientation state preservation.~~ (software verified; documented supported scope)
- [ ] 17-09 Keyboard, mouse and stylus support, pressure, hover and palm rejection where supported.
- [x] ~~17-10 Tool discoverability, contextual help, onboarding and non-destructive tutorials.~~ (software verified; documented supported scope)
- [ ] 17-11 TalkBack labels, focus order, contrast, scalable text and non-gesture alternatives; physical accessibility verification.
- [x] ~~17-12 Complex editing touch accuracy tests for sculpting, vertices, rigging, nodes and timeline; screenshot/video evidence.~~ (software verified; documented supported scope)

Candidates: https://github.com/ocornut/imgui, https://github.com/egui/egui, https://github.com/hammerjs/hammer.js, https://github.com/floating-ui/floating-ui, https://github.com/radix-ui/primitives, https://github.com/xyflow/xyflow, https://github.com/shadcn-ui/ui. Evaluate existing UI stack first; do not rewrite the entire interface merely to adopt a library.

Branch: gap15-19; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Original owner roadmap retained. Status: implementation and verification in progress. No physical or external app claim without evidence.

## Status and evidence
**9/12 software-verified.** Actual mobile-sized touch, saved workspace presets, panel order, docking layouts, radial menus, guided workflow and representative modeling/sculpt/rig/node/timeline tests. Per-tool custom gesture coverage, physical pen/mouse/accessibility remain open. See [detailed implementation and QA](gap17-evidence.md).
