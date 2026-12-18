# Sculta Android — Master Development Roadmap

**Status:** Phase 40 release preparation merged. [Phases 41–50](#planned-phases-4180) have Cloud-tested changes on the feature branch. Phases 51–60 have tested logic modules on branch `51-60`, not yet wired into the UI. Phases 61–80 remain planned. Production signing and device acceptance remain open. The Phase 35 Android character exercise remains open. Dynamic topology remains disabled. Relay deployment, physical phone and Studio checks pending.
**Branch:** `feature/editor-41-50` based on `main`
**Scope:** Android app, its viewport/editor integration, geometry engine integration, and the character-asset pipeline.  
**Planning rule:** Complete and verify one phase before starting the next. Do not treat a feature as complete because its UI exists; it must work on-device, survive save/reopen where applicable, and pass the phase acceptance checks.

This roadmap extends the existing Sculta Mobile work after the current project phases for viewport, mesh editing, modifiers, materials, project persistence, animation timeline, rigging, and animation persistence. It does not claim those earlier phases are all merged or fully device-verified.

---

## 1. Why this roadmap exists

The Retroslop creature exercise exposed a real product gap. Sculta can currently assemble convincing blockouts from procedural primitives, sweeps, booleans, remeshing, and smoothing, but that is not the same workflow as sculpting a production-quality organic character.

The Android app combines a bundled Sculta WASM runtime, a WebView editor and Three.js. The acceptance target is a continuous mobile workflow from sculpting through character animation and independently verified export.

### Important distinction: engine capability vs app capability

The upstream Sculta engine reference already documents useful geometry operations such as voxel `remesh`, Catmull-Clark `subsurf`, `decimate`, `unwrap`, mesh booleans, and strict manifold checks. These are valuable building blocks, but they do not automatically provide a brush-driven sculpting UX, live topology management, paint tools, retopology UI, or a complete character pipeline in the Android app.

We should prefer reusing and exposing proven engine operations where appropriate, but interactive sculpting needs viewport-side geometry interaction and carefully designed mobile performance controls. Do not rewrite an existing engine operation without first checking whether it can be safely exposed through the app.

---

## 2. Target outcome

A user should eventually be able to:

1. Block out an organic creature or character.
2. Sculpt its silhouette and anatomy directly with touch or stylus.
3. Remesh/refine it without losing control of detail or performance.
4. Produce clean topology suitable for deformation.
5. UV unwrap and paint material maps.
6. Build a usable skeleton, paint weights, and animate the character.
7. Export and re-import the asset with geometry, materials, rig, and animation intact in the intended target application.

The goal is a serious mobile modeling and character-creation tool. “Better than Blender” is an aspiration, not a current capability claim or a phase acceptance criterion.

---

## 3. Phased implementation plan

### Phase 10 — Sculpting viewport foundation

**Goal:** Turn the existing viewport into a reliable touch/stylus sculpting surface before adding a large brush library.

**Work**
- Add a dedicated Sculpt mode, separate from Object/Edit modes.
- Raycast screen-space pointer positions against the active mesh and resolve stable surface hit points/normals.
- Support touch drag strokes, stylus pressure when available, multi-touch camera navigation, and a clear gesture priority model.
- Add brush cursor/radius preview, strength, radius, falloff, symmetry toggle, and front/back-face behavior.
- Implement a stroke lifecycle: begin, sample, apply, commit/cancel.
- Store stroke undo data efficiently (changed vertex ranges or reversible deltas), not a full project snapshot for every pointer sample.
- Add per-stroke cancellation, undo/redo integration, and safe handling when the active mesh changes mid-stroke.

**Acceptance criteria**
- A finger or stylus can make a continuous stroke on the intended surface without accidentally orbiting the camera.
- Camera orbit/pan/zoom still works reliably with multi-touch.
- A stroke can be undone, redone, cancelled, saved, and restored without corrupting geometry.
- No unbounded memory growth during a long stroke session.
- Tested on the target Android device, not only desktop browser.

### Phase 11 — Core sculpt brushes and symmetry

**Goal:** Make the first sculpt session useful for shaping anatomy.

**Work**
- Implement Draw, Clay/Clay Strips, Smooth, Inflate, Grab, Flatten, Crease, and Pinch brushes.
- Use predictable brush falloff curves and surface-normal-aware deformation.
- Add X/Y/Z symmetry with a defined mirror plane and stable mirrored hit mapping.
- Add brush presets and per-brush settings; support pressure-to-size and pressure-to-strength mappings.\n  - Implemented: anatomy blockout, clay buildup, surface polish, fine crease, pinch detail, and volume inflate quick-start presets; radius, strength, falloff, and brush remain manually adjustable.
- Add mask painting, invert/clear mask, and protected-region behavior.
- Add face-set or equivalent region grouping for isolating parts of a mesh. (Not yet implemented.)
- Add brush preview and a small, touch-friendly settings panel.

**Acceptance criteria**
- Each brush has documented behavior and deterministic unit tests for representative mesh fixtures.
- Symmetry produces mirrored results within a defined numeric tolerance.
- Masked vertices remain unchanged.
- Brush strokes do not create NaN/invalid coordinates or silently break mesh invariants.
- A user can block out a recognizable head, torso, limbs, and facial forms without writing Sculta-Pipe.

### Phase 12 — Sculpt remeshing and topology density controls

**Goal:** Let users combine forms and maintain workable geometry as they sculpt.

**Work**
- Expose the existing voxel-remesh capability in the app, after verifying the exact WASM API and its limitations.
- Provide voxel size/resolution presets plus an explicit polygon budget and preview estimate.
- Add preserve-volume and attribute-transfer behavior where supported by the engine.
- Add optional adaptive/dynamic topology only after profiling the simpler voxel workflow.
- Keep remesh operations transactional and cancellable where technically possible.
- Preserve or explicitly warn about data that cannot survive remeshing (UVs, masks, face sets, weights, shape keys, material assignments).
- Add mesh statistics and a recovery path if remeshing fails or exceeds memory limits.

**Acceptance criteria**
- Intersecting blockout parts can be fused into one watertight sculpt surface.
- Remesh produces valid manifold geometry on the supported test set.
- Resolution changes are predictable and do not exceed configured mobile memory/triangle budgets.
- The UI explains which attributes are preserved, transferred, or discarded.
- Undo restores the exact pre-remesh mesh and associated project state.

**Important topology note:** Voxel remeshing is appropriate for sculpt cleanup and uniform sculpt density, but its grid-like topology is not final deformation topology. Do not use voxel remesh as a substitute for character retopology.

### Phase 13 — Multiresolution sculpt workflow

**Goal:** Allow broad shape work and fine detail work without forcing one permanently dense mesh.

**Work**
- Add a multiresolution/subdivision-level data model with explicit base mesh and higher-resolution displacement/detail levels.
- Add subdivide, switch level, sculpt at level, and safely lower display detail while navigating.
- Preserve detail when moving between levels; define how edits propagate.
- Integrate subdivision with undo, project snapshots, import/export metadata, and memory management.
- Add mobile-specific limits, warnings, and autosave checkpoints.

**Acceptance criteria**
- A user can sculpt at multiple levels and switch levels without losing previously authored detail.
- Project save/reopen restores all levels and their active state.
- Level changes are deterministic and respect device memory limits.
- The app degrades viewport detail during navigation without modifying the source geometry.

### Phase 14 — Masks, face sets, and sculpt selection tools

**Goal:** Make complex sculpt editing controllable and non-destructive.

**Work**
- Expand masks with lasso/box/brush selection, blur, sharpen, grow/shrink, invert, and clear.
- Add face sets or region IDs with visibility/isolation controls.
- Add hide/reveal and region-based sculpt restrictions.
- Add pose/transform-like sculpt operations for selected regions where safe.
- Define attribute transfer behavior through remesh and multires operations.

**Acceptance criteria**
- Users can isolate a limb, face region, or other surface region and sculpt only that region.
- Hidden/masked regions are not accidentally modified.
- Mask/face-set state persists through save/reopen and supported remesh operations.

### Phase 15 — Retopology and deformation-ready mesh tools

**Goal:** Convert high-density sculpt results into manageable meshes with usable edge flow.

**Work**
- Add manual retopology tools: draw vertices/edges/faces, Poly Build-style surface construction, snapping/shrinkwrap to a sculpt, and X symmetry.
- Add loop/ring selection, edge slide, relax, bridge, merge, and basic quad-flow inspection.
- Evaluate automatic quad remeshing as an optional, separately benchmarked feature; do not promise production-quality automatic retopology.
- Add cage/source visibility and overlay controls.
- Add topology checks for poles, non-manifold edges, stretched faces, density, and symmetry.

**Acceptance criteria**
- A user can manually build a quad-dominant mesh over a sculpt and keep it attached to the source surface.
- Symmetric retopology stays aligned.
- The tool reports topology issues instead of silently producing broken geometry.
- Automatic retopology, if included, is labelled as a starting point requiring review.

### Phase 16 — UV mapping and texture painting

**Goal:** Move beyond flat material colors to character-ready surface maps.

**Work**
- Add UV editor, seam marking, unwrap, pack, island transforms, and checker preview.
- Expose the existing engine unwrap operation only after verifying seam/UV editing requirements; a one-click unwrap alone is not a full UV workflow.
- Add texture layers and paint-on-mesh/2D texture painting.
- Add brush size, falloff, color picker, symmetry, projection modes, and layer visibility/opacity.
- Support base color first, then normal, roughness, metallic, and ambient-occlusion map workflows as technically feasible.
- Add texture resolution controls and mobile memory budgeting.

**Acceptance criteria**
- UV islands are editable and can be saved/reopened.
- Paint strokes land on the intended UV/surface region without visible projection seams in test assets.
- Texture layers and map files survive project round-trip.
- Exported textures are referenced correctly by supported formats.

### Phase 17 — PBR materials and viewport presentation

**Goal:** Make sculpted and painted assets readable under useful lighting.

**Work**
- Upgrade material editing to expose base color, metallic, roughness, normal, alpha, emissive, and texture slots.
- Add a small set of studio HDR/environment lighting presets, key/fill/rim lights, ground plane toggle, and shadow controls.
- Add material preview modes: solid, material, and rendered/preview quality.
- Add optional matcap-style sculpt display for form inspection.
- Profile renderer choices on Android; keep a reliable WebGL 2 fallback. Treat WebGPU as an optional future path, not a hard dependency.

**Acceptance criteria**
- Material values and texture maps display consistently in the viewport and supported exports.
- Lighting presets are deterministic and usable on the target phone.
- Renderer fallback does not break core editing.
- Frame-time and memory budgets are documented for representative scenes.

### Phase 18 — Character topology, rigging, and weight painting

**Goal:** Make the current basic rigging foundation usable for real characters and creatures.

**Work**
- Replace the simple vertical-chain-only workflow with editable skeleton creation: bones, hierarchy, naming, pivots, parenting, and constraints.
- Add humanoid and quadruped starter rigs as templates, not hard-coded assumptions.
- Add vertex weight painting, normalization, mirror weights, smooth/blur, limit influences, and bone heat/nearest-surface or other tested auto-weight method.
- Add bind/unbind, pose mode, joint limits, and deformation preview.
- Add topology/deformation diagnostics at shoulders, hips, elbows, knees, jaw, and tail.
- Preserve rig and weight data in project snapshots.

**Acceptance criteria**
- A character can be rigged with an editable hierarchy and deforms continuously under representative poses.
- Weight painting is visible and editable.
- Mirrored weights are deterministic.
- Save/reopen restores skeleton, weights, bind pose, and animation links.
- Rigging tests include humanoid and quadruped fixtures.

### Phase 19 — Facial controls, morph targets, and animation integration

**Goal:** Support expressive character animation beyond moving separate objects/bones.

**Work**
- Add shape-key/morph-target creation, naming, editing, and weight controls.
- Add facial control presets (jaw open, blink, brow, mouth shapes) built on morph targets or bone controls.
- Integrate morph weights with the existing timeline/keyframe system.
- Add animation clip management, looping, interpolation, and retargeting groundwork.
- Verify glTF skin and morph animation serialization against the official specification and independent loaders.

**Acceptance criteria**
- Morph targets can be created, edited, keyed, saved, restored, and played.
- Skin and morph animation survive GLB export/import in independent test viewers.
- No animation data is silently dropped; unsupported features are reported explicitly.

### Phase 20 — Production export and Roblox validation

**Tecno retest pending.** Save current work. Import the self-contained StudioFixture.glb, accept the scene prompt and tap Build. An existing standalone `StudioFixture = load("StudioFixture.glb")` draft should also work. Check that the character appears and export checks clear. Scrub Wave to 0.5 seconds, check the smile and elbow, save a project, reopen it and export GLB. Check the animation again after import. Compound CAD scripts still require valid solids. Confirm the MCP panel hides its code and Copy code still works.

**Goal:** Deliver a dependable asset pipeline for the user's actual target applications, including Roblox where supported.

**Work**
- Define an export compatibility matrix for GLB, FBX, and Roblox workflows.
- Implement animated export only for formats and feature sets that are genuinely supported by the exporter.
- Validate transforms, units, normals, UVs, materials, texture references, skeleton hierarchy, bone names, weights, animation clips, and morph data.
- Add export warnings for unsupported features and a preflight report.
- Build automated round-trip fixtures and a documented manual Roblox Studio import test.
- Keep static mesh export separate from animated character export; do not label static FBX as animated FBX.

**Acceptance criteria**
- Each supported export format passes automated structural validation.
- A representative animated character can be exported, re-imported, and checked in an independent application.
- Roblox compatibility is claimed only after a documented Roblox Studio test confirms the exact supported feature set.
- The app clearly reports anything that will not survive export.

---

## 4. Cross-phase engineering requirements

These apply to every phase:

- **Touch-first interaction:** controls must work on a phone screen, not just a desktop browser.
- **Baseline performance and stability:** every phase must meet its minimum usable frame-time, memory, and responsiveness requirements on the target Android device. These are engineering acceptance checks, not user-facing performance settings.
- **Safe editing:** transactional operations, undo/redo, cancellation, autosave, and recovery from invalid operations.
- **Project compatibility:** version project data and provide migrations when adding sculpt attributes, texture layers, multires data, weights, or morph targets.
- **Data integrity:** never silently discard mesh attributes. Preserve, migrate, or warn.
- **Test strategy:** unit tests for geometry algorithms; integration tests for viewport interaction and project round-trips; device tests for gestures, performance, and memory; export tests in independent consumers.
- **Incremental architecture:** keep expensive geometry algorithms in the Rust/WASM engine when practical; keep pointer/raycast interaction and viewport feedback in the client; define explicit interfaces between them.
- **No fake completion:** a UI control that does nothing, a static preview, or a successful build alone does not satisfy acceptance criteria.

## 5. Suggested implementation order

1. Phase 10 — Sculpting viewport foundation.
2. Phase 11 — Core brushes and symmetry.
3. Phase 12 — Voxel remesh and density controls.
4. Phase 13 — Multiresolution.
5. Phase 14 — Masks and face sets.
6. Phase 15 — Retopology.
7. Phase 16 — UV and texture painting.
8. Phase 17 — PBR materials and viewport presentation.
9. Phase 18 — Character rigging and weight painting.
10. Phase 19 — Facial controls and morph animation.
11. Phase 20 — Production export and Roblox validation.

This order deliberately separates sculpt topology from animation topology. A high-density sculpt is not automatically a good deforming character mesh.

### Imported animation playback follow-up

The timeline can switch between embedded GLB clips. Each switch stops playback, restores the previous clip’s animated properties and starts the selected clip at zero. Projects remember the clip index and playhead. Older projects default to the first clip. Phase 32 adds editing for linear and stepped imported keys.

**Device checklist** — Open TwoClips.glb as a scene and tap Build. Play Wave (1 second), then choose Lower arm (2 seconds). Check that playback stops at zero and the arm lowers when you press Play. Pause, save and reopen the project. Verify the selected clip and time, export a standard GLB and reimport it to check both clips. Reset and build a box to check that the picker disappears.

### Original deferral — Mobile Performance Settings (overridden for Phase 22)

Do not add a user-facing mobile-performance settings panel or quality-mode toggle during Phases 10–20. Keep the implementation focused on completing the sculpting and character workflow first. After all 11 phases (10–20) have passed their acceptance criteria, add a dedicated, user-toggleable **Mobile Performance** option in Settings. It may expose tested controls such as viewport quality, adaptive detail, mesh/texture budgets, and performance diagnostics. The setting must have clear descriptions, safe defaults, and a reliable way to restore defaults. This deferral does not waive baseline performance, memory-safety, or stability requirements during any phase; features must still be usable on the target phone.

## 6. Research notes and references

The following references informed the roadmap. They describe established workflows and format requirements; they do not imply that Sculta already implements those features.

1. **Blender Manual — Remeshing and Retopology (5.4):** explains voxel remesh for uniform sculpt topology and cleanup, Quad remesh for subdivision workflows, and why automatic remeshing does not generally create final deformation topology.  
   https://docs.blender.org/manual/en/5.4/modeling/meshes/retopology.html
2. **Blender Manual — Multiresolution Modifier:** describes subdividing a mesh and editing subdivision levels in Sculpt Mode.  
   https://docs.blender.org/manual/en/latest/modeling/modifiers/generate/multiresolution.html
3. **Blender Manual — Visibility, Masking & Face Sets:** documents masks, face sets, hiding/isolation, and region-aware sculpting.  
   https://docs.blender.org/manual/en/dev/sculpt_paint/sculpting/introduction/visibility_masking_face_sets.html
4. **Blender Manual — Sculpt Brushes:** reference for brush families and utility/painting workflows.  
   https://docs.blender.org/manual/en/5.3/sculpt_paint/sculpting/brushes/brushes.html
5. **Khronos glTF 2.0 Specification:** defines skins/joint hierarchies, morph targets, and animation channels for node transforms and morph weights.  
   https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
6. **Three.js WebGLRenderer documentation:** documents the WebGL 2 rendering path and renderer options relevant to mobile performance.  
   https://threejs.org/docs/pages/WebGLRenderer
7. **Three.js WebGPURenderer manual:** describes the WebGPU renderer and its WebGL 2 fallback, while noting the renderer's evolving status and compatibility considerations.  
   https://threejs.org/manual/pages/webgpurenderer

### Existing Sculta capabilities to reuse or verify

The Sculta engine's language/format reference documents:
- Core primitives, booleans, sweeps, and mesh transforms.
- Catmull-Clark `subsurf`, `remesh(voxel_size=...)`, and `decimate`.
- `unwrap()` as a UV-generation operation.
- GLB import/export and material factors.

Before implementing each app phase, verify the exact version bundled by Sculta Mobile and the actual WASM/API behavior. The presence of an operator in a language reference is not proof that a complete interactive feature exists in the Android UI.

---

## 7. Master progress tracker

Baseline `c98f79f`. Strikethrough records shipped code or a completed check. The right column remains open until acceptance evidence is recorded. Phone results for early phases come from the development handover.

| Phase | Implemented | Remaining acceptance or extension |
|---|---|---|
| 1 | ~~Interactive viewport~~ | Phone-tested |
| 2 | ~~Mesh and component editing~~ | Phone-tested. Advanced edits in 24 |
| 3 | ~~Bevel and mirror stack~~ | ~~Advanced stack in 25~~ |
| 4 | ~~Materials and textures~~ | Channel painting and baking in 28–29 |
| 5 | ~~Project workflow~~ | Phone-tested |
| 6 | ~~Scene snapshots~~ | Full recovery tests in 21 |
| 7 | ~~Timeline and transform keys~~ | Phone-tested. Curve editing in 32 |
| 8 | ~~Chain rigging~~ | Constraints and retargeting in 31–32 |
| 9 | ~~Animation restoration~~ | Legacy project regression on phone |
| 10 | ~~Sculpt viewport~~ | Phone-tested |
| 11 | ~~Eight brushes, six presets, symmetry and mask painting~~ | Red overlay and protection on device. Face sets delivered in 14 |
| 12 | ~~Voxel remesh and fusion~~ | Peak memory, cancellation and exact undo on phone |
| 13 | ~~Static multiresolution sculpting~~ | Dense-mesh level changes on phone |
| 14 | ~~Mask filters, face sets, isolation and selection~~ | Boundary and transfer tests on phone |
| 15 | ~~Manual retopology cage and snapping~~ | Character edge flow and touch precision |
| 16 | ~~UV tools and layered base color~~ | Seams on device. Additional channels in 28 |
| 17 | ~~PBR previews and texture slots~~ | Mali GPU and memory measurements |
| 18 | ~~Humanoid and quadruped rigs, hierarchy and weights~~ | Real character poses, bind and reload |
| 19 | ~~Facial shapes and named expressions~~ | Facial quality and deformation |
| 20 | ~~Export checks, animated GLB and static FBX~~ | Android file picker and Studio import |
| 20.1 | ~~Standalone GLB with overlapping parts, skin and motion~~ | Rebuild StudioFixture on phone |
| 20.2 | ~~Multi-clip playback and saved selection~~ | Verify TwoClips on phone |

### 20.3 — Verification in progress

- [x] Run JS/WASM and locked Rust suites. Exercise mobile Chromium modeling, masks, remeshing, levels, regions, retopology, textures, materials, rigs, expressions and GLB round-trips.
- [x] Validate the exported fixture in Khronos Validator and Blender and read the static FBX independently.
- [x] Preserve the last open scene after rejected script builds. Preserve the editor draft after an invalid MCP build.
- [ ] Run the detailed checklists below on the Tecno Spark 10 Pro. Record OS, WebView, commit, input asset, gestures, screenshots without credentials, memory, frame intervals and failures.
- [ ] Complete the [Studio import record](EXPORT_AND_STUDIO.md) for static geometry and a real skinned character. Keep the Studio claim open until independently verified.

### 21 — Data safety and MCP security · device and relay acceptance pending

- [x] ~~Replace the phone's connect code, bearer token and registration token together on request. Stop polling and reject queued dispatch from the previous connection.~~
- [x] ~~Bind new relay pairings to device ownership. Report script or viewport source in inspection.~~
- [x] ~~Preserve editable bevel and mirror stacks, selected objects and camera in project snapshots. Support legacy versions 1–4 and an SCP5 binary package for larger snapshots.~~
- [x] ~~Reject damaged binary packages before changing the open scene. Warn before importing GLBs over 12 MiB.~~
- [ ] Verify credential replacement on Android and a deployed relay. Test cancellation, offline rotation, reconnect, old-session denial, fresh pairing and restart. Never record real secrets.
- [x] ~~Rotate three local checkpoints in a single IndexedDB transaction. Preserve the previous single checkpoint on upgrade. Offer another copy after a checksum failure.~~
- [x] ~~Prepare incoming scene geometry, modifiers, masks, paint layers, animation links, rigs and the saved pose before replacing the live viewport. Reject stale loads and preserve undo on validation failure.~~
- [x] ~~Measure the actual project export and check checkpoint size before replacing edited scenes, applying modifiers, remeshing, unbinding and unwrapping. Block unsafe remote builds and allow local cancellation.~~
- [x] ~~Keep bounded undo and redo for the last cage and paint target across editor closure. Check face counts, pixels and redo invalidation in mobile Chromium.~~
- [ ] On Android, compare the project size report with an exported file. Cancel an oversized reset and check the scene, selection and script. Verify Android process death, peak memory during scene swaps and storage exhaustion on device. On the Tecno, try a project with a missing rig target while a modifier is selected. Confirm the previous selection and undo still work, then load a valid rigged project and scrub its animation.
- [x] ~~Order supported viewport, sculpt, mask, cage, texture stroke and weight edits across the toolbar and MCP. Add viewport redo, remesh replay and branch invalidation.~~
- [ ] Test on the Tecno. Invert a mask, move the object, undo twice, redo twice, undo and make a different edit. Confirm Redo clears. Check peak memory with a dense remesh and layered paint strokes. Keep independent buffer limits. Close each editor, undo from the toolbar, reopen and redo. Check the cage face and painted pixels.
- [ ] Verify upgrades, camera framing, selection, large files, low memory and interrupted Android saves. Undo history remains session-local.

### 22 — Mobile Performance · device checks pending

- [x] ~~Implement Battery Saver, Balanced, Quality and Custom profiles, frame caps, resolution, adaptive navigation and shadow controls. Save preferences locally and restore defaults.~~
- [x] ~~Report FPS, preview dimensions, triangle count and estimated texture memory. Lower preview resolution and suspend shadows above either soft budget.~~
- [x] ~~Test the controls with touch input in Chromium. Compare project GLB bytes, reopened mesh and texture data, and PNG size between profiles.~~
- [x] ~~Enable Settings · Mobile Performance with the approved release override.~~ Earlier acceptance checks remain open.
- [ ] Tecno Spark 10 Pro · Android 13 · no device attached in Cloud. Compare frame rate, temperature, battery use and navigation on a dense textured scene. Check Studio shadows, restore defaults, restart, reopen and compare exports. Verify actual GPU memory separately from the RGBA estimate.

### 23 — Workspaces · Android acceptance pending

- [x] ~~Add Modeling, Sculpt, UV, Paint, Rigging, Animation and Rendering views, plus All tools. Save the workspace with the project.~~
- [x] ~~Add full viewport, tool and panel folding, keyboard shortcuts, searchable button navigation and contextual help.~~
- [x] ~~Organize meshes into collapsible groups and lock direct selection. Preserve groups and locks on project reload.~~
- [x] ~~Exercise portrait and landscape layouts, keyboard search, simulated pen input, and project reopening in Chromium.~~
- [ ] Tecno Spark 10 Pro · Android 13 · no device attached in Cloud. Rotate while in full view, check touch and stylus targeting, and use an external keyboard. Group and lock a mesh, tap it in the viewport, reopen the project, then unlock and transform it.

### 24 — Advanced mesh modeling · device acceptance pending

- [x] ~~Add touch multi-selection, axis-plane loop cuts, two-edge knife cuts, interior vertex dissolve, seam-aware merge, boundary edge bridges and hole filling.~~
- [x] ~~Add local grid snapping, proportional XYZ movement and winding repair. Reject invalid topology before recording history.~~
- [x] ~~Verify cut positions, indices, UVs and selection through undo and redo. Reopen a saved cut and import its GLB into Blender 4.3.2.~~
- [ ] Tecno Spark 10 Pro · Android 13 · no device attached to Cloud. Build a box, select an edge and cut at 50%. Check multi-select, knife, undo and redo. Repeat on an open textured mesh. Check seams and patch UVs after bridge, fill, dissolve and merge. Check the grid, falloff and face orientation, then reopen the project. Measure latency and peak memory on dense meshes.

The tools operate on indexed triangles. Loop cut uses a plane through the mesh and Knife connects two edges within a triangle. Quad-ring traversal, freehand strokes and arbitrary self-intersection detection remain outside this implementation.

### 25 — Advanced modifiers · device acceptance pending

- [x] ~~Add triangle subdivision, inward solidify, linear array, solid Boolean, nearest-surface shrinkwrap, UV-aware decimation and iterative smoothing.~~
- [x] ~~Save target snapshots, preserve undo and redo on failed evaluation and isolate geometry shared by scene instances.~~
- [x] ~~Compare GLB output after reordering, undo, redo, project reload and Apply. Check the reordered mesh in Blender.~~
- [ ] Tecno Spark 10 Pro · Android 13 · no device attached in Cloud. Reorder Smooth and Subdivision on a box. Reopen and apply, undo and compare the silhouette. Try two intersecting boxes for Boolean and Shrinkwrap, then move the target to inspect the captured result. Check wall thickness, seams, stability and peak memory on a textured mesh.

Targets are snapshots. The original target remains in the scene and exports. Subdivision splits triangles linearly. Decimation uses a target ratio. Check for self-intersections after thickening or projection.

### 26 — Sculpt layers and advanced brushes · device acceptance pending

- [x] ~~Add four editable displacement layers, opacity, visibility, removal, baking, history and project restoration.~~
- [x] ~~Add Scrape, Rotate, Elastic drag, patterned alphas, a session-local stamp pad, stroke spacing and pen pressure curves.~~
- [x] ~~Test masked and unmasked strokes, cancellation, symmetry, layer history and project recovery in Cloud.~~
- [x] ~~Profile voxel remeshing and a local split with full adjacency and normal rebuilding.~~
- [ ] Tecno Spark 10 Pro · Android 13 · no device attached in Cloud. Mask half a sphere. Test all new brushes on both halves. Try light and firm pen pressure, multi-touch cancellation, stamp drawing, layer blending, project restart, bake and undo. Measure peak memory at four layers and 40,000 vertices.

Run `node scripts/profile-sculpt.mjs` after asset preparation. Cloud Node 22 measurements below show medians in milliseconds after warm-up, with five WASM voxel runs and eleven local split runs per size.

| Triangles | Voxel remesh | One local split |
|---:|---:|---:|
| 3,072 | 20.22 | 9.95 |
| 6,912 | 43.07 | 24.63 |
| 19,200 | 123.74 | 78.76 |

The split benchmark uses the existing triangle knife on a voxel surface. It excludes picking, rendering, mask transfer and history. At 19,200 triangles even this isolated step exceeds 33 ms. Keep dynamic topology off pending incremental adjacency updates, attribute transfer and device measurements.

### Phase 27 — Guided quad cages

- [x] ~~Guide a welded quad cage by local axis and paint loop density.~~ Eight tap-painted bands redistribute a fixed 160 quads on closed, center-visible parts up to 30,000 source triangles. Sampled rays can miss small holes and concavities.
- [x] ~~Compare edge flow under the same joint deformation.~~ A simulated 60° hinge highlights changes over 20%. On a 2 × 4 × 2 box the six-quad manual cage peaked at 38.4% absolute edge strain and the uniform generated cage at 55.8%. The coarse cage has no samples inside the joint. This measures local distortion. Overall skinning quality needs separate evaluation.
- [x] ~~Preview, discard, replace, undo, redo and restore from a project.~~ Chromium touch coverage at 390 × 844. Blender 4.3.2 imported the painted sample with 162 vertices and 160 valid quads.
- [ ] Tecno Spark 10 Pro / Android 13 pending. Verify band feedback, orbit, preview responsiveness, red edges, undo and reopened projects on a limb mesh. No device connected in Cloud.

### Phase 28 — UV packing and layered PBR painting

- [x] ~~Pack islands and detect UV overlaps.~~ Height-sorted shelves, common scale and two pixels of padding per side. The scan excludes collapsed faces and shared edges. Complex folds inside an island may still overlap. Scan after packing.
- [x] ~~Paint roughness, metalness, tangent normals, emission and AO in separate layer stacks.~~ Project files preserve editable layers. GLB flattens the channels. PNG saves the selected composite.
- [x] ~~Check seam projection, color spaces and exported channels.~~ Chromium touched both sides of a split plane and restored the channel layers. Decoded GLB pixels matched the painted values. Blender 4.3.2 read two sRGB and three non-color images at 512 pixels.
- [ ] Tecno Spark 10 Pro / Android 13 pending. Check strokes across curved seams, memory use at 512 and 1024, channel switching, Android file picker and project reload. No physical device connected in Cloud.

### Phase 29 — Surface baking and procedural materials

- [x] ~~Bake normal, AO and curvature maps.~~ Capture a static source in world space, then project onto an aligned target. Bake at 256 or 512 pixels. Curvature writes an unsigned roughness mask. Eight rays approximate local occlusion.
- [x] ~~Build and reuse procedural materials with touch controls.~~ A linear chain of up to eight nodes drives a two-color ramp. Projects retain the latest applied recipe. The device library stores up to 32 custom presets.
- [x] ~~Transfer a detailed sculpt onto a textured low-detail mesh.~~ Chromium captured a 768-triangle subdivided mesh after a sculpt stroke. The 12-triangle target retained the procedural color and baked layers through project reload. Coverage includes cancellation, undo, redo, GLB inspection and Blender import.
- [ ] Tecno Spark 10 Pro / Android 13 pending. Check memory, bake time, cancellation and seam quality at 256 and 512 pixels. Restart the app and check that saved presets remain. No device connected in Cloud.

### Phase 30 — Character bases

- [x] ~~Generate original humanoid, stylized and creature bases.~~ Scout and Pip each have 9,912 triangles and 18 fitted bones. Reef has 8,520 triangles and 20 fitted bones.
- [x] ~~Preview proportions and build hands, feet, eyes, teeth and facial loops.~~ Touch controls cover 75–125% proportions. Each mesh uses separate overlapping parts. The eye and mouth rings are independent islands. The fingers share hand weights.
- [x] ~~Exercise extreme proportions under posing.~~ Geometry tests cover four extreme combinations per base. Chromium created each base, applied a 60° elbow rotation, reopened the project and exported a GLB. Blender checked the weights and evaluated posed triangle areas. This does not rule out interpenetration or visible gaps.
- [ ] Tecno Spark 10 Pro / Android 13 pending. Inspect preview responsiveness, scene replacement cancellation, the static sculpt workflow, wrist and shoulder seams, saved poses and exported colors. No physical device connected in Cloud.

### Phase 31 — Limb controls and corrective deformation

- [x] ~~Match IK and FK, set pole targets, enforce rotation and reach limits, and key the chain.~~ Select an end bone with two parents. Controls use the chain root parent’s frame. Animation uses solved rotations. No world-space pinning or general constraint graph.
- [x] ~~Improve hinge weights and add pose-driven correction.~~ Local weight blending supports undo and redo. One volume corrective per mesh follows the middle joint. It requires a mesh without other morph targets.
- [x] ~~Check limits and stable switching.~~ Tested opposite pole directions, singular targets and repeated pose matches. Fixed unkeyed poses resetting during project load. The regression checks exported joint quaternions. Blender imported a one-second GLB with animated bones and corrective weight changing from 0 to 0.65.
- [ ] Tecno Spark 10 Pro / Android 13 pending. Check drag responsiveness, bent elbows and knees, limb switching and reload on device. Compare the exported animation in Roblox Studio.

### Phase 32 — Animation editing and interchange

- [x] ~~Edit imported and native tracks in a dope sheet and component curve view.~~ Tap to select a key, edit numeric values and times, duplicate, delete or undo one edit. Linear and stepped interpolation are editable. Cubic spline tangents are preserved as read-only.
- [x] ~~Save poses, blend rotations and retarget motion.~~ Local library of 32 poses. Session capture transfers rotation relative to the bind pose onto matching Sculta bone names with compatible axes. Root translation and scale are excluded.
- [x] ~~Compare sampled animation after interchange.~~ Chromium round-tripped project and GLB data. Blender sampled Scout’s original elbow at 0°, 45° and 90° over one second. The edited two-second step and the shorter-armed Pip transfer both sampled at 0° at 0, 1 and 1.5 seconds and 90° at 2 seconds.
- [ ] Tecno Spark 10 Pro / Android 13 pending. Check key selection on dense tracks, library persistence after restart and playback with multiple clips. Verify retargeted motion in Roblox Studio.

### Phase 33 — Facial landmarks and voice guides

- [x] ~~Fit expressions to original faces and manually placed landmarks.~~ Scout, Pip and Reef have eye and mouth landmarks. Reviewed Scout in close-up and adjusted eyelid curvature and jaw travel. Geometry tests cover all three bases.
- [x] ~~Mix expressions, visemes, blinks and corrective shapes.~~ Ten targets include separate blinks, brow lift, grin, frown, AA, EE, OH, MBP and a smile correction. Blink timing spans 230 ms.
- [x] ~~Add optional audio synchronization and check exported motion.~~ Local WAV volume drives AA in a new clip. The other speech shapes are manual. Chromium tested a synthetic guide and project reload. Blender sampled the exported blink, jaw opening and correction. Audio stays in the session.
- [ ] Tecno Spark 10 Pro / Android 13 pending. Verify Android audio selection, audible sync during looping and scrubbing, and touch placement on a custom face. Inspect expression combinations on device.

### Phase 34 — Hair and garments

- [x] ~~Fit hair cards, swept curves and garments.~~ Scout and Pip wear capes. Reef wears a saddle cloth. Other upright meshes use an approximate fit.
- [x] ~~Simulate secondary motion with pins and body collisions.~~ Three ellipsoids approximate the body. Extreme poses can clip. The solver does not handle self-collision.
- [x] ~~Measure repeated playback.~~ Each starter passed 240 simulation steps with moving roots, stable pins and reset. On the Cloud host, 20 one-second cycles after warmup averaged 1.94 ms per solver step. Retained heap grew 107,264 bytes after forced collection. Array buffer size was unchanged. This excludes rendering.
- [x] ~~Check project reload and GLB.~~ Chromium restored the fit and wind. Blender imported Scout, the swept hair and the cape with positive triangle areas. Only Sculta simulates the outfit.
- [ ] Tecno Spark 10 Pro / Android 13 pending. Check touch controls, clipping during turns, repeated playback memory, thermals, project reload and frame rate on the phone.

### Phase 35 — Cameras, lighting and rendering

- [x] ~~Add area lighting and camera controls to the procedural HDR studio.~~ Saved projects retain field of view, framing, lighting, focus, aperture and output settings. HDR needs floating-point color buffers.
- [x] ~~Render high-resolution and transparent stills with depth of field.~~ The long edge can reach 2048 px. Aperture uses 17 samples per frame. Chromium produced an RGBA PNG with opaque geometry and transparent margins.
- [x] ~~Render animation.~~ Looping APNG supports 6, 12 and 24 fps within 120 frames, 512 px and 25 MiB. Browser tests cover cancellation and a completed turn with a simulated cape. Pillow decoded six distinct frames.
- [ ] Complete an original character entirely on Android. On the Tecno Spark 10 Pro, start from a new base, edit proportions and materials, add hair and a cape, rig, animate, light and save. Reopen and render through Android’s document picker. Check alpha, focus, frame pacing, cancellation, thermal behavior and memory at the highest still resolution. A Cloud browser run cannot verify this step.

### Phase 36 — Binary FBX interchange

- [x] ~~Write binary FBX geometry, skeletons, bind poses and animation.~~ Blender and Three.js loaded the 18-bone character. Blender measured 0°, 22.5° and 45° at frames 0, 15 and 30 of Look.
- [x] ~~Package texture images and check materials.~~ The binary exporter embeds base color, normal and emissive PNGs. Blender recovered the test material, UVs and red pixels with external image search disabled. Use GLB for shape targets and full PBR.
- [x] ~~Convert axes and size.~~ Both Y-up and Z-up textured fixtures matched three expected vertex positions during a 90° bend. Blender measured 1.84 m across the half-scale character.
- [x] ~~Select and name animation takes.~~ Export all uniquely named clips or one named clip with an optional export alias. Names in the project are unchanged.
- [ ] Save from the Tecno through the Android picker. Import the file in Roblox Studio, inspect scale and orientation, check embedded images, compare bone weights and sample the clip. Record device memory and export time. The Blender checks do not establish Studio compatibility.

### Phase 37 — R15 starters and checks

- [x] ~~Generate two editable starter rigs.~~ Harbor and Summit use 15 named body parts, one 17-bone skeleton, rigid weights and 19 attachment markers. Select LowerTorso_Geo to animate the rig.
- [x] ~~Select and align attachment helpers.~~ Markers follow their bones. Placement checks use bind space to avoid mistaking an animated arm for a misplaced grip.
- [x] ~~Inspect naming, body scale, triangle counts, weights and facial targets.~~ I-pose bounds assume 0.28 m per stud. Both starters report 17 missing facial poses. No cages are supplied.
- [x] ~~Exercise touch, project reload and export.~~ The Harbor GLB passed Khronos validation without warnings or errors. Blender sampled the animated hand and its grip in GLB and binary FBX.
- [ ] Record physical Android export and actual Studio imports using the [R15 checklist](EXPORT_AND_STUDIO.md#r15-starters). Attachment conversion, face compatibility, caging and Marketplace readiness remain unverified.

### Phase 38 — MCP permissions and editing

- [x] ~~Discover capabilities, scene objects, rig bones and project state.~~ The phone and relay expose matching schemas for 23 tools.
- [x] ~~Review AI edits on the phone.~~ Read only is the startup default. Disabled blocks access to project data. Editing tools support parameter previews, one-time local approval, decline, expiry and disconnect cancellation.
- [x] ~~Share editor commands for modeling, sculpting, UV painting, rigging and animation.~~ Standalone GLB loads now use the same path for MCP and the Build button. Brush commands apply individual dabs.
- [x] ~~Restore the previous project.~~ The phone saves one pre-edit project in memory. The browser test compared mesh transforms across decline, approval and rollback. Ordinary undo and redo remain available for supported editor actions.
- [ ] Deploy the matching relay with approval and refresh the client catalogue. Pair a Tecno with a test project, try blocked reads, decline and approve edits, let a request expire, stop the connection during review, and restore the prior scene. Verify downloads and large-file limits on the actual relay. Cloud browser tests use a simulated Android bridge.

### Phase 39 — Reference-guided vessel creation

- [x] ~~Trace a permitted side silhouette or start with a procedural profile.~~ Urn, bottle and bowl starters share an editable 33-point contour.
- [x] ~~Inspect and repair the contour, undo changes and regenerate from a saved recipe.~~ Check narrow walls, abrupt transitions and small bases before scene replacement.
- [x] ~~Demonstrate creation through export.~~ The touch test draws an original reference, edits a fluted vessel, reopens the project and exports a 32 cm GLB for independent Blender checks.
- [ ] On Tecno Spark 10 Pro with Android 13, test the native picker, large-image limits, touch editing, memory use, project reload and GLB export. Cloud browser tests simulate the Android callback.

### Phase 40 — Stability, accessibility and release preparation

- [x] ~~Quick start with links to the model, workspace selector and export controls.~~
- [x] ~~Keyboard focus indicators, engine status announcements, reduced CSS motion and Escape handling in Find.~~
- [x] ~~Stress exercise at 360 × 800 in Chromium.~~ Repeat workspace switching and Find dismissal 40 times, then rebuild the model ten times.
- [x] ~~Build debug and release APKs, run release lint and verify signing with a disposable key.~~ A mismatched certificate was rejected. All 29 Cloud browser workflows passed.
- [x] ~~Document device checks, backup, signing, upgrade and distribution steps.~~ See the [release checklist](RELEASE.md).
- [ ] Test TalkBack, large text, thermal and memory behavior, project recovery and file access on the Tecno Spark 10 Pro. Complete earlier device and Studio checklists.
- [ ] Confirm the production version, use the owner's signing certificate, and test installation and upgrades. Publishing requires separate approval.

### Planned phases 41–80

Strikethrough marks completed implementation or test work. Phone acceptance is tracked separately. Record test evidence and strike through completed work in this tracker. Keep earlier device checks open until verified. Evaluate proposed libraries for licensing, compatibility and performance on the Tecno Spark 10 Pro before adopting them.

#### 41–50 · Professional modeling foundation

Implementation [2c2ea09](https://github.com/yushbush343-create/sculta-android/commit/2c2ea09). See the [workflow guide](../README.md#phases-4150--editing-a-quad-cage-and-baking-a-material). All ten phases still need a physical Android pass.

- [x] 41. ~~Exercise every workspace in Chromium and fix cancelled brush stamps.~~ Undo, project recovery, mask protection and multi-shell import workflows passed.
  - [ ] Reproduce interrupted Android saves, native picker failures and mask painting on the Tecno. Audit individual controls beyond the automated workflows.
- [x] 42. ~~Convert a quad cage to a new editable scene, keep triangle pairs through project reload and repeat a ring cut.~~
  - [ ] Handle arbitrary imported triangle order and preserve quad identity across operations that reorder faces.
- [x] 43. ~~Quad loop cuts, first-side edge slide, connected multi-face knife, count preview and undo.~~
  - [ ] Add a geometric preview and freehand knife input. The current knife connects picked edges.
- [x] 44. ~~Refine selected faces by edge length, sharing splits and interpolating mask and UV data.~~ Cloud Node measured 262 ms for 9,800 to 39,200 triangles with a constant mask. Peak process RSS was about 140 MiB.
  - [ ] Profile phone memory before enabling stroke-driven dynamic topology. The current operation is explicit and capped at 40,000 triangles and 60,000 vertices.
- [x] 45. ~~Three device-local brush slots with custom stamps, pressure curves, spacing and rotation.~~
  - [ ] Verify physical stylus pressure, cancellation and persistence after Android restarts.
- [x] 46. ~~Generate 40, 160 or 360 quads on suitable convex volumes, paint density bands and inspect joint strain.~~
  - [ ] Check edge flow and deformation on a real character. Automatic layouts for branching or concave anatomy remain open.
- [x] 47. ~~Inspect texel density by island, edit seams and balance density before packing.~~
  - [ ] Measure within-island angle distortion and check curved seams on the phone.
- [x] 48. ~~Five layer blend modes, quadrant painting and PNG tile export on a single atlas.~~
  - [ ] Stress 1024 px multilayer painting under device memory pressure. Independent UDIM tiles remain unsupported.
- [x] 49. ~~Reusable procedural material graphs with rings, numbered mix inputs, preview, presets and project restoration.~~
  - [ ] Check saved graphs across Android restarts. Graphs generate textures and do not compile arbitrary shader code.
- [x] 50. ~~Transfer high-poly detail, bake up to 1024 px, supersample up to 512 px and export valid tangent frames for the regression mesh.~~ Blender 4.3.2 verified 720 seam and padding samples on the box. Khronos GLB validation returned zero warnings and errors.
  - [ ] Check visible seams on curved assets in an independent viewer and measure Android bake time, cancellation and memory.

**Cloud checks** — 287 JavaScript/WASM tests, 458 Rust tests, four Android unit tests and 29 browser workflows passed. Eight affected workflows passed again after export and cage changes. Debug and release builds passed. The debug APK signature and 82 packaged assets were verified. No physical device was connected.

#### 51–60 · Professional character creation

Implementation on branch `51-60`. The ten logic modules are in `app/src/main/assets/js`. The original-character workflow is available in the Animate workspace. Checked sub-items record a verified milestone, not production completion. The open items below still need work or device evidence.

- [ ] 51. **Human anatomy** — Improve base meshes, landmarks and proportional controls across body types. Six body types, seven proportion controls, landmark checks and retargeting (`anatomy.mjs`).
  - [x] ~~Expose six body presets, exact height and individual proportion controls in Original character.~~ Shoulder, waist, hip, leg, arm and neck sliders reset to preset values. Heels meet the floor, and increasing neck length changes the mesh without changing total height. All six presets still bind at the slider limits.
  - [x] ~~Keep already-saved character meshes when the generator changes.~~ Reopening uses saved positions and triangles instead of requiring a new generator to reproduce them.
  - [x] ~~Close the visible shoulder and upper-neck openings on new Original Characters.~~ The shoulder starts inside the torso, and both shoulder bases and the upper neck are capped. Mesh parts are not welded.
  - [ ] Assess the new proportions on the phone. The existing Scout, Pip and Reef base editor is unchanged.
- [ ] 52. **Facial creation** — Ship connected facial topology and confirm deformation. Mirrored features, expression rebasing and loop checks are implemented.
  - [x] ~~Expose the ten face controls for newly created Original Characters and reject face loops with missing or coincident vertices.~~
  - [x] ~~Give generated characters eye and mouth landmarks for Fit expressions.~~ The touch workflow fits ten shapes without tapping landmarks manually.
  - [x] ~~Animate eye and mouth details with fitted expressions and preserve their tracks in GLB.~~ The original head plus seven detail meshes carry the edited facial performance after project reopen. Re-fit expressions to upgrade earlier generated heads.
  - [x] ~~Carry animated facial blend shapes into Binary FBX.~~ The same reopened-project export preserves the 17-bone skin and position shapes on the body and detail meshes. Blender evaluated the blink and open-mouth deformation and matching weights at three frames. Shape normals are not exported.
  - [x] ~~Refine the procedural head and test actual eye/lip rim edges.~~ A denser tapered head gives the width controls room to deform without folding across the centerline. Rim validation checks the edges of generated triangles. Earlier saved geometry is unchanged.
  - [x] ~~Fix expression fitting with narrow eyes and keep closed blink layers behind the skin.~~ Left and right closure use measured depth on the deformed local head. Re-fit expressions to update earlier saved morph geometry.
  - [x] ~~Accept attached eye and lip layers when manually placing landmarks on the selected Original Character.~~ Preserve the generated head-scale hint when refitting narrow eyes.
  - [x] ~~Keep neutral teeth inside the inner lip rim at extreme mouth widths and lip fullness.~~ New characters get the corrected clearance; existing saved meshes are unchanged.
  - [x] ~~Connect a deformable mouth opening to the skin surface.~~ On supported face settings, cheek and mouth rim triangles share indices and the AA shape moves the rim. Existing saves retain their original meshes.
  - [x] ~~Connect the colored lip loops and deformable eyelid rims for supported head settings.~~ Lips carry vertex color on the same indexed skin. Two independent rims close at full blink; eyeball layers, cavity and teeth remain separate by design. Project reopen and GLB/FBX keep the connected deformation.
  - [ ] Expand stitched coverage at extreme slider combinations. The generator falls back to the legacy face if a stitch would fold, and existing project meshes are not regenerated.
- [ ] 53. **Character materials** — Develop skin, eye and teeth materials and compare them under multiple lighting setups. Eight skin tones, three-layer eyes, teeth wear and a five-setup comparison (`character-materials.mjs`).
  - [x] ~~Offer all eight skin tones and five lighting swatches in Original Character.~~
  - [x] ~~Render sclera, iris, pupil, transparent cornea, lips, mouth interior and teeth as separate head-bound meshes.~~ Iris color is editable; Blender verified facial mesh binding and cornea alpha.
  - [x] ~~Use the correct linear base color and compare skin diffusion under real studio lights.~~ Studio has a direct-light skin diffusion control for original characters. The setting saves with the project; GLB and FBX keep standard materials.
  - [x] ~~Refresh skin lighting when an Original Character body is replaced inside the same scene.~~ The live uniform still leaves GLB base colors unchanged.
  - [x] ~~Use rest-mesh surface thickness to control the live skin preview.~~ Inward rays measure local depth; thinner areas get more light wrap. A cached preview texture leaves the model and material exports untouched.
  - [ ] Compare spatial scattering against Blender under matched lights. The preview is local and uses rest geometry, not volumetric transport or pose-dependent thickness. The five palette swatches remain CPU approximations.
- [ ] 54. **Hair grooming** — Edit guides and strand groups and generate mobile-friendly hair cards. Length-preserving guide edits, seeded strands and cards held to a triangle budget (`hair.mjs`).
  - [x] ~~Expose hair color, length, density and curl, and prevent flat/zero-width cards and collapsed guide edits.~~
  - [x] ~~Brush pinned-root guides from front or side and export UV-mapped alpha hair cards.~~ Touch drag, saved UVs and embedded FBX texture were verified.
  - [x] ~~Replace the crown-only roots with scalp-fitted side sweep, brushed back and loose fringe.~~ A textured scalp base fills gaps without adding a material pass. Cards keep stable width orientation, and the whole groom still fits 1,500 triangles. Existing saved hair meshes stay unchanged.
  - [x] ~~Discard a pending guide preview if hairstyle settings change while it loads.~~ Reopening the preview uses the new style.
  - [x] ~~Cancel an unfinished hair guide drag when switching guides or changing the front/side view.~~ Earlier guide edits remain in place.
  - [ ] Measure hair-card overdraw on physical Android.
- [ ] 55. **Clothing and simulation** — Live fabric and contact behavior is browser-verified; complex contact and physical-device verification remain open.
  - [x] ~~Rebuild garment collision against the skinned mesh when binding a previously dressed static character. Chromium verified the change from proxy to posed surface before reopening.~~
  - [x] ~~Fix cloth vertices left inside capsule axes and coincident layers that never separated.~~ Reuse adjacency across simulation iterations. The touch test fitted, previewed and removed an outfit from a generated character.
  - [x] ~~Use the actual posed skinned triangles for local wardrobe contact within the mesh budget.~~ Larger, invalid or static skins use proxies, and the local projection is not a deep-penetration solver.
  - [x] ~~Sample wind on each fixed simulation step.~~ Matching 30 Hz and 60 Hz runs on the same body now produce the same drape.
  - [x] ~~Keep live cloth timing and attachment motion intact when saving a project or exporting GLB.~~ Projects still restore garment settings, not transient simulation state.
  - [x] ~~Use proxy cloth collision when a posed skin has no usable triangles.~~ Surface collision resumes once a valid pose returns.
  - [x] ~~Refresh cloth collision after a same-size edit to the triangle index buffer.~~ Invalid replacements fall back safely instead of leaving stale triangles active.
  - [x] ~~Use all five fabric presets and bounded self-contact in the live cape editor.~~ Named presets change stretch, bend, damping and posed-contact clearance. Old projects keep Legacy behavior. The editor reports when contact uses a simplified proxy.
  - [x] ~~Catch cape particles crossing thin skinned limbs between fixed-step endpoints.~~ A bounded motion sweep detects an entry face even if the endpoint is already outside again. Near misses are unchanged.
  - [ ] Validate extreme poses and continuous triangle-level self-contact, including meshes above 12,000 triangles, 18,000 vertices or 128 bones. Measure frame times on physical Android; proxies are still intentional beyond the current budget.
- [ ] 56. **Automatic rigging** — Infer joint positions, preview the skeleton and allow manual corrections before binding. Silhouette-based joints, mirrored manual moves and binding that refuses an invalid skeleton (`autorig.mjs`).
  - [x] ~~Show the fitted original-character skeleton before binding, accept mirrored joint corrections, and keep the resulting rig editable after Build and project reopen.~~
  - [x] ~~Preview and manually correct the fit on selected imported or edited humanoid meshes before binding.~~ Front/side views show mesh vertices and the actual joint positions. A T-pose silhouette fit and an arms-down starting template are available for single Y-up bodies up to 60,000 vertices. Invalid or stale previews cannot bind.
  - [x] ~~Estimate lowered shoulder, elbow, and wrist positions for separated arms.~~ The editor reports whether it fitted the arms or used the editable fallback; the torso and legs still use the starter template.
  - [x] ~~Fit lateral and depth pivots of clearly separated legs in the arms-down preview.~~ The preview reports whether it fitted the legs or used the editable fallback. Joint heights retain the starter template.
  - [x] ~~Show the Original Character skeleton diagram and reject pending previews when the body settings change.~~ Joint corrections require a preview of the current character.
  - [x] ~~Keep dense toe slices from placing the pelvis and knees near the floor.~~ T-pose fitting searches a plausible pelvis band and falls back on sparse silhouettes. All six Original Character presets place hips and knees at plausible heights; existing saved rigs are unchanged.
  - [x] ~~Keep the arms-down leg fit centered below the pelvis when hands are asymmetric.~~ The fitter uses pelvis samples instead of the full arm span, preserves editable fallback, and keeps knees aligned in the off-center hand test.
  - [x] ~~Infer a bend for clearly separated arms that descend from shoulder to elbow to wrist.~~ Two fitted segments must agree at the elbow and improve substantially on a straight fit; both sides must validate.
  - [ ] Extend arbitrary non-T fitting to crossed, occluded and raised arms. Unclear silhouettes still need an explicit manual correction.
- [ ] 57. **IK/FK and constraints** — The pole-controlled limb path and multi-joint chain controls are live. Device and broader rig cases are not signed off.
  - [x] ~~Handle straight chains and targets on existing joints without dividing by zero or stretching links. Keep live segment lengths unchanged during the solve.~~
  - [x] ~~Restore the existing target/pole controls on generated characters and fix degenerate two-bone solves.~~ Touch switched the generated skeleton between IK and FK.
  - [x] ~~Drag viewport target and pole handles, cancel drags without moving the pose, and keep rest-axis IK twist limits after project reopen.~~ Verified without placing handle geometry into exported scenes.
  - [x] ~~Cancel a viewport IK drag when its rig or chain changes before release.~~ A canceled drag does not clear unrelated edits.
  - [x] ~~Keep hard joint stops when a rest-axis twist limit also applies.~~ Reach can be limited rather than exceeding the configured rotation stop.
  - [x] ~~Connect the chain solver and rest swing cones to the live limb editor.~~ Select two to six adjacent segments per end bone, key the whole chain and reopen the configuration. Two segments retain pole/twist handling; longer chains use an end target and shared cone.
  - [ ] Check multi-joint controls and constraints with imported rigs and extended poses on Android. Deliberate reach limits and zero/non-unit-scale rejections remain.
- [ ] 58. **Weight painting** — Normalize, mirror and smooth influences while previewing difficult poses. Add, subtract and replace brushes, smoothing, mirroring and a stretch and collapse pose report (`weights.mjs`).
  - [x] ~~Keep weights normalized when the supplied root index is fractional. Reject invalid smoothing factors and iteration counts before editing.~~
  - [x] ~~Expose the existing heat-map and brush on generated characters and add an exact target-weight brush.~~
  - [x] ~~Allow an exact 0% brush target and keep skin weights normalized.~~ The editor uses a valid alternate influence for a fully weighted root; an edit that a one-bone rig cannot represent is a no-op.
  - [x] ~~Preserve the pose while previewing rest-pose weight paint.~~ Leaving the tool restores the prior transforms; export ends the temporary preview rather than saving the rest pose.
  - [x] ~~Reuse neighbors across smoothing stamps, read normalized packed weights, and skip no-op brush history.~~ The synthetic 40,000-vertex Node benchmark produced identical weights and dropped median warm smoothing time from about 71 ms to 1.7 ms per stamp. It does not measure raycasting, rendering, or Android performance.
  - [x] ~~Use the same fallback bone selection in dense and live weight painting.~~ A full subtract transfers weight to a valid alternate bone and no-op vertices are not counted.
  - [ ] Check stroke performance and heat-map cost on dense meshes on Android.
- [ ] 59. **Animation and blending** — Add Bézier editing, clip blending and nonlinear sequencing. Bézier handles, masked pose blending and layered strips with speed, repeat and fades (`animation-editor.mjs`).
  - [x] ~~Populate the strip source picker on activation. Both the strip picker and the motion track picker now have same-event regression checks.~~
  - [x] ~~Preserve editable curves in playback and bake the same motion into the original-character export.~~ Sampling keeps authored keys, and held segments switch on the exact next key.
  - [x] ~~Edit and persist outgoing Bézier handles for native object/bone keys in the Dope sheet; bake the same curve on export.~~ Capturing an original character’s motion also finds its imported wave.
  - [x] ~~Compose strips on screen with overlap, speed, repeat, fades, weight and masks without replacing the sources.~~ The baked clip saves, reopens, and exports to GLB.
  - [x] ~~Persist editable strip recipes alongside baked clips.~~ Mixed native and imported source snapshots, timing, weight and masks restore in the composer. Rebaking makes an additional clip; project-only snapshots stay out of standalone exports.
  - [x] ~~Edit imported cubic-spline tangents and keep the same spline through save, reopen, and GLB export.~~ The Dope sheet edits incoming and outgoing slopes per component, previews the updated curve, and supports undo. Key times, values, and other components are unchanged.
  - [x] ~~Keep shifted and retimed stepped keys from baking the previous pose at their boundary.~~ Continuous and cubic sources keep their existing sampling path.
  - [x] ~~Use adjacent representable export times for hold boundaries.~~ Closely spaced stepped keys no longer blur together because of a fixed bake guard interval.
  - [x] ~~Keep native linear, stepped, and Bézier export times unique when two project keys round to the same Float32 time.~~ Export uses the later authored key without rewriting the editable project.
  - [ ] Validate longer, nested and repeated animation workflows against the capability gates. The current sequence caps are intentional until load testing supports a change.
- [ ] 60. **Character production workflow** — Create, rig, animate, save, reopen and export an original character. Phone-size Chromium passes the flow; the Android and Studio acceptance gates are still open.
  - [x] ~~Retain manually corrected bind poses on reopen and preserve skin, rig and curve motion in Binary FBX.~~ Imported the reopened export in Blender; confirmed 17 bones and weight groups, hair parented to the head and the eased wave. Static ASCII FBX is unchanged.
  - [x] ~~Keep character export key times unique at Float32 precision.~~ An authored pose wins if it shares a timestamp with an automatic sample.
  - [x] ~~Save and reopen texture-heavy imported character projects without exhausting the validation stack.~~ The embedded scene keeps the existing size and padding rules. The regression covers the full 12 MiB embedded scene limit.
  - [x] ~~Remove the dope-sheet and weight-paint disclosure races in the full character flow.~~ Opening the dope sheet exposes its tracks in the same event turn. Closing the weights panel releases the temporary pose before Wardrobe can be used.
  - [ ] Repeat using the real Android file picker and WebView on the Tecno. Studio import remains unverified. Use a separate QA install when signer compatibility with the existing app is unknown. No GitHub Actions run on this branch was triggered; the APK workflow can run manually.

**Cloud checks** — With the matching WASM and vendor assets present, `npm run check` passed all 390 tests. The 390 × 844 Chromium touch workflow passed create, cancel, playback, save, reopen and animated FBX export. Blender 4.3.2 independently imported that FBX and verified the arm at three frames. No Android build or phone test was run for this batch.


**51–60 regression audit**

- [x] ~~Close the exposed crown, hand ends, heels and toes on new original characters.~~ Older projects keep their saved triangles and weights.
- [x] ~~Preserve skin weights when mirroring a vertex on the centerline.~~ Reject invalid brush coordinates; bind unweighted vertices to the root on conversion instead of collapsing them.
- [x] ~~Fix fractional-repeat endpoints, zero-weight and fully faded strips, and non-finite timeline inputs.~~ Binary FBX keeps one key per FBX tick, even when authored keys and frame samples coincide.
- [x] ~~Re-run the original-character touch/export workflow and the regression suite.~~ All 398 checks passed. Six previously saved body presets reopened without changing their geometry or weights. Blender opened the touch export with 17 bones, 17 skin groups, and matching wave poses. No physical Android or Roblox Studio testing in this batch.


**51–60 gap pass** — Checked the existing implementation and editor path for each phase. The 390 × 844 touch flow verified creation, appearance controls, mirrored pre-bind correction, editable rig, IK/FK, weight heat map, cloth preview, animated FBX, an authored Bézier key after reopening, and rebuilding from the generated GLB. The reopened GLB timeline kept the eased midpoint. Blender imported the animated FBX with 17 bones, 17 weight groups, head-parented hair, and matching wave poses. All 408 JS/WASM tests passed. No Android APK, physical device checks, or Roblox Studio import were performed.


**51–60 remaining editor pass** — Full npm run check: 418 JS/WASM tests passed. Three Chromium touch workflows exercised a brushed groom, pre-bind correction, landmark-fitted expression setup, editable rig and weight view, a skinned cape, native Bézier keys, direct IK handle dragging/cancellation, saved twist limits, and non-destructive strip composition. Blender verified the reopened character FBX (17 bones and groups, matching wave, seven head-bound facial parts, cornea transparency, and embedded hair texture). Sequence save/reopen and GLB export passed separately. No Android APK, physical-device performance or Roblox Studio import checked.

**51–60 follow-up fixes** — 425 JS/WASM checks. Five phone-size Chromium touch tests covered the imported arms-down rig, fitted facial keys, editable sequence reopen and rebake, IK drag/cancel, and the original character save/reopen/export pipeline. Blender verified the reopened character’s skeleton, skin, eased wave, seven head-bound facial layers, cornea transparency, and embedded hair texture. No APK build, Tecno test, or Roblox Studio import was performed.

**51–60 curve, rig and export checks** — Imported cubic tangents survived a phone-sized touch edit, undo, save/reopen, and exact GLB data check. The arms-down preview fitted an imported body and kept corrected joints after reopening. A Binary FBX exported from the touch workflow opened in Blender with animated facial shapes and the 17-bone skin. No Android APK, physical Android test, or Roblox Studio import was run.

**51–60 head, skin and drape audit** — 437 JS/WASM checks passed. Actual Studio PNGs verified the skin control changes lighting without changing GLB base colors and restores after reopening. The new face geometry keeps animated expressions in both GLB and Binary FBX; Blender verified the latter. No Android APK, physical Android profiling, or Roblox Studio import was performed.

**51–60 hair, blink, and stance audit** — 441 JS/WASM checks. Phone-sized Chromium reopened and rendered all three hairstyles with distinct geometry and saved UVs. Extreme narrow-eye expressions were fitted, keyed, saved, reopened and exported; Blender independently opened the Binary FBX. The imported arms-down rig round-trip retained edited joints. No Android APK, on-device performance test or Roblox Studio import in this batch.

**51–60 cloth, IK, and weights audit** — All 445 JS/WASM checks passed. Phone-sized Chromium exercised appearance, rig controls, the weight brush, cloth playback and project reopen, and animation/export. Physical Android testing, a new APK and Roblox Studio import were not performed.

**51–60 preview and timing audit** — 446 JS/WASM checks. Phone-sized Chromium tested hairstyle and skeleton changes during the first preview load, joint correction, project reopen and strip composition. Blender checked the reopened workflow’s animated FBX. No new APK, physical Android test or Roblox Studio import.

**51–60 lower-body, weight paint, and cloth audit** — 448 JS/WASM checks passed. Phone-sized Chromium verified joint placement, paint/pose return, posed export, outfit save/reopen, and import/custom-rig correction. Blender opened the animated FBX. No Android APK, on-device profiling, or Roblox Studio import was tested.

**51–60 brush, lighting, and close-key audit** — 453 JS/WASM checks. Phone-sized Chromium tested weight painting, undo and posed export, Studio skin lighting, and strip composition and reopen. Blender opened the animated FBX. No new Android APK, on-device profiling, or Roblox Studio import.

**51–60 guide, joint stop, and export timing audit** — 455 JS/WASM checks passed. Phone-sized Chromium covered the interrupted hair drag, joint handles, project reopen, and posed export; Blender imported the animated FBX. No new APK, physical Android test or Roblox Studio import.

**51–60 landmark, cloth topology, and native timing audit** — 458 JS/WASM checks passed. Phone-sized Chromium checked expression fitting and project/export, wardrobe playback and reopen, and the original-character workflow. Blender validated animated face exports. No APK build, physical Android test, or Roblox Studio import.

**51–60 textured character save audit** — All 460 JS/WASM checks passed. Phone-sized Chromium saved and reopened the 53-bone Rafi fixture with eight mesh parts, nine embedded images and its 159-channel pose clip. Blender 4.3.2 compared the re-exported GLB against the source: evaluated vertex positions agreed within 0.000001 scene units at four sampled frames. The extra browser checks covered facial keys, skin lighting, grooming, cloth, custom rigging, IK/FK, strip composition and cubic motion. The separate Original Character workflow still created a rig, edited and reopened its motion, and exported a 17-bone animated Binary FBX that played correctly in Blender 4.3.2. No Android APK or physical phone/Studio test was run.

**51–60 skin, face and rig audit** — All 463 JS/WASM checks passed. Phone-sized Chromium verified actual Studio shading at the same camera and lights, saved/reopened the setting, and checked that the GLB base color and vertex attributes stayed standard. The thin/thick test uses equal-height blocks with different depths; an open surface does not gain diffusion. The neutral lip rim and off-center hand cases have repeatable regression fixtures, alongside the face and custom-rig touch workflows. Blender 4.3.2 verified sampled expression weights and the 17-bone skin in the exported FBX. Live Android performance, production face topology and arbitrary pose inference remain open.

**51–60 audit follow-up** — 468 JS/WASM checks, three repeated phone-size character workflow passes, plus targeted wardrobe, multi-joint IK and facial export checks. Blender 4.3.2 read the animated character and facial FBX outputs. These are local browser and Blender results, not Android, Roblox Studio or GitHub Actions results.

**51–60 connected-face, cloth and bent-arm audit** — 471 JS/WASM checks passed. Browser tests exercised dense bent-arm fitting, facial project reopen, and the full character workflow. Blender 4.3.2 verified the animated character and facial FBX exports. The cloth sweep regression uses a synthetic skinned limb. Physical Android performance, real file picker and Roblox Studio import remain separate acceptance checks.

**51–60 Android QA build** — Source commit `2d151409ea1683b32482ff785be9d5536fdf06b3`; built locally with Gradle 8.9 and SDK Build Tools 35.0.0. Four Android JVM unit tests passed; the signed APK launcher manifest and all 107 bundled assets were verified. The QA application ID is `dev.sculta.mobile.qa5160` so it installs separately from the normal app. APK SHA-256: `9dc931a464811ece96cf8771ef5319ed5bc78204412b2a8527c5a524e050b824`. Tecno runtime, Android document picker and Roblox Studio import are still open.

**Character integration follow-up** — The original failing character test from `7b050da` passed unchanged against this build. The current pipeline test also confirmed that Body.position is available immediately. Blender imported the character and facial animation FBX files and the wardrobe GLB.

- [ ] On the Tecno, fit a cape before Auto-rig, start motion preview and check the contact label. Try a straight multi-joint chain with the target at its root and at intermediate joints. Open the motion and strip panels immediately after restoring the project. Compare the animated export in Roblox Studio.

**51–60 capability gates (open)** — A checked item above marks an implemented milestone, not Blender parity. Use the same named inputs, actions, poses and export settings in Sculta and a pinned Blender build; record Blender results rather than assigning an assumed score. Compare the end-to-end workflow on desktop under equivalent conditions and report Tecno results separately. Record median task time, manual corrections, failed round trips and visual defects from three repeat runs; compare technical output before calling a faster workflow a win.

| Phase | Remaining gate and pass evidence |
| --- | --- |
| 51 · Anatomy | Run all six body presets and min/max proportions through bind, crouch, reach, save and reopen. Compare landmarks and silhouette from front and side; no ground penetration, exposed seams or visibly collapsed joints. |
| 52 · Face | Build connected eyelid/lip loops on a test head. Validate mesh adjacency and inspect full blink, asymmetric blink and open-mouth shapes at three strengths; no holes, intersections or missing shapes on GLB/FBX reopen. Compare against a connected Blender shape-key head, not a separate cosmetic layer. |
| 53 · Materials | Compare three skin tones under key, fill and back lights. Test thin versus thick geometry with the same albedo; the diffusion response should vary with thickness and fall off outside lit areas. Compare to [Blender's Principled skin scattering](https://docs.blender.org/manual/en/latest/render/shader_nodes/shader/principled.html); track real-device cost and verify standard GLB colors stay unchanged. |
| 54 · Hair | Capture three grooms from front/side/back against light and dark backgrounds. Log visible gaps, triangle count, alpha overdraw and frame times on Tecno at repeatable camera distances. Keep edited guide and card UV round trips exact. |
| 55 · Clothing | Run cape and costume through idle, turn, reach and rapid direction change. Report visible penetration and p95 frame time with and without cloth on the same device. Exercise seams and inward/outward faces on imported meshes, not only the original body. |
| 56 · Auto-rig | Test varied proportions in T, A, arms-down, bent and crossed poses. Record endpoint error relative to body height and manual corrections. Low confidence must be visible and keep correction available rather than silently accepting a bad bind. |
| 57 · IK/FK | Compare frames at switches, hard stops, unreachable targets and a nearly straight limb; verify no visible flip/pop and no constraint violation before and after reopening. |
| 58 · Weights | Test rigid and blended 40k-vertex cases; check normalized weights, mirror symmetry, seam deformation, undo and p95 touch-to-heat-map latency on the Tecno. The smoothing microbenchmark does not replace this test. |
| 59 · Animation | Compare native and imported linear/hold/cubic tracks through retiming, masking, overlapping fades and a nested or repeated action. At authored keys and sampled frames, compare transforms before bake and after reopen/export. Measure edits needed to change the sequence without changing source clips. |
| 60 · Delivery | Repeat a small generated and a textured imported character on the real Android picker/WebView: create or import, edit, play, save, reopen and export. Compare maps, joint names, skin weights, clip samples and morphs in an independent viewer, then import supported assets in Roblox Studio. A browser replay is not a device, APK or Studio result. |

#### 61–70 · Physics, effects and rendering

- [ ] 61. **JoltPhysics integration** — ~~Package Jolt locally, run fixed steps in a worker and report step time and WASM heap size.~~ Measure memory and synchronization on Android.
- [x] ~~62. **Rigid body replay** — Edit the selected mesh’s collider, mass, lift, restitution and world joint. Replay the drop against a floor and restore the original pose.~~
- [x] ~~63. **Particle editor** — Choose four reusable presets and edit shape, scale, lifetime, end size and particle limit.~~
- [x] ~~64. **Visual effects** — Combine timed bursts, trails and animated particle colors and glow.~~
- [x] ~~65. **Smoke** — Choose a 32, 64 or 96 cell grid or a cheaper sprite fallback.~~
- [x] ~~66. **Audio timeline** — Import WAV tracks and set start time, gain and pan. Mix against the selected animation range.~~
- [x] ~~67. **Spatial sound** — Attach tracks to the chosen mesh and preview distance attenuation with the camera as listener.~~
- [x] ~~68. **Postprocessing** — Apply bloom, grading and Studio lens blur to output.~~
- [ ] 69. **Lighting and shadows** — ~~Adjust indirect and bounce light and adapt shadow resolution to measured render time.~~ Check thermal behavior and sustained frame costs on the target phone.
- [x] ~~70. **Film export** — Render inclusive frame ranges to indexed MJPEG AVI with stereo PCM. Decode independently and check motion, duration and sound onset.~~

**Scope and verification.** Checkmarks describe the editor workflow tested in Cloud. In Rendering, open Motion & effects. Preview renders offscreen. Replay uses the cached frames and Stop clears them. A project stores one mesh target, one main emitter and up to eight WAV tracks totaling 3 MiB. Recheck the target after changing mesh names or order. Only the chosen body collides with the floor. Smoke and particles are screen composites without depth occlusion. AVI is opaque, up to 512 pixels on the long edge, 120 frames per export, frames 0–359, and 25 MiB. Use a fixed shadow tier for consistent rerenders.

Run `python tests/effects-touch.py` with prepared assets, Playwright, Chromium and FFmpeg. The test uses a simulated Android file bridge, checks project reload, cancellation, preview and replay, then exports frames 3–14 at 12 fps. It checks for 12 visible frames, motion, 24,000 stereo sample pairs and tone onset at 0.25 s within one sample.

**Tecno Spark 10 Pro device checklist**

- [ ] Install the debug APK. Go offline, build a mesh, enable Studio shadows and run a box drop with auto shadows. Record Jolt step time, heap capacity, process memory and frame time before and after ten previews. Check pose restoration after cancel.
- [ ] Try sparks plus all smoke resolutions and the sprite fallback. Check direction, shadow edges and focus. Repeat a long render and check heat, memory and responsiveness.
- [ ] Import two WAV files through Android, pan one and attach the other to the mesh. Save and reopen. Compare replay with the exported AVI in an external player and verify synchronization.

#### 71–80 · Advanced creation and production

- [x] ~~71. **Terrain geometry nodes** — Edit a JSON height graph with noise, hill, reference, scale and addition nodes. Validate all links, output, bounds and cycles before preview.~~
- [x] ~~72. **Procedural environments** — Regenerate landscapes from a seed and adjustable placement rules.~~
- [x] ~~73. **Terrain and vegetation** — Raise or lower terrain by touch or coordinates. Scatter trees with count and spacing controls.~~
- [x] ~~74. **Asset library and presets** — Save, categorize, preview and reuse attributed static meshes, materials and landscape recipes across projects on one device.~~
- [x] ~~75. **AI-assisted terrain modeling** — Use a local image as an editable height layer. Let a connected assistant check a proposed graph and get repair suggestions through sculta_landscape_plan.~~
- [x] ~~76. **MCP automation** — Preview, approve, reject or roll back a sequence of up to 12 transforms on one mesh. Restore the snapshot on failure or revoked access.~~
- [ ] 77. **Roblox Studio production pipeline** — ~~Run R15 structural checks and independent GLB validation. Detect inactive or invalid facial targets and check visible outer cage vertices, indices and UVs.~~ Verify scale, weights, animation, attachments and cages inside Studio. The starter has no cages or facial poses.
- [ ] 78. **Large-scene performance** — ~~Benchmark instancing, culling and resolution changes in Chromium. Batch exported trees by tile. Add on-demand device load readings.~~ Measure device memory, frame time and heat over sustained use.
- [ ] 79. **Mobile interface** — ~~Check landscape widths at 320, 390 and 768 px, large text, coordinate controls and navigation stress. Associate six sliders with their labels.~~ Verify the whole app with Android font scaling and TalkBack.
- [ ] 80. **Production validation** — ~~Compare debug APK signatures and version codes, run project recovery and reopen earlier version 4 samples.~~ Complete the device matrix, signed release upgrade and migration checks. Publishing requires separate approval.

**Asset library.** In Model, Paint or Rendering, select a mesh in Object mode. Enter a unique name, category and attribution. Save mesh copies one static, single-material mesh with its local scale and textures. Save material uses a sphere preview. Search by category, name, type or credit. Insert mesh adds an independent copy at the scene origin. Apply material replaces the selected material. A textured material needs UVs. Both edits support Undo and Redo.

Each entry is limited to 25 MiB and available device storage. Children, rigs, shape keys, instances, animation and procedural edit histories are outside the static mesh format. Save a project for full scene data. Clearing app storage deletes local library entries. Deleting a library entry leaves inserted copies intact.

**Using Landscape.** Open Model → Landscape. A seed and graph define a 12 × 12 terrain surface. Tap the map or use X and Z percentages to add a stroke. Negative heights lower the ground. Undo restores the previous preview. Create landscape prompts before replacing the scene. Save a Sculta project, then use Read scene recipe to edit the original inputs. Manual mesh edits do not flow back into the graph.

Trace a PNG, JPEG or WebP in Vessel, then tap Use traced image in Landscape. This replaces the draft graph with a 16 × 16 brightness layer and editable scale. Only the sampled layer is stored in a recipe. The library holds 32 named presets locally. Clearing app storage removes these presets.

For a connected assistant, call `sculta_landscape_plan` with optional `changes` encoded as JSON. The tool inspects the created landscape or the default terrain. Paste its returned graph into Preview graph and set seed, grid, spacing and count separately. It cannot see unsaved form changes. For `sculta_sequence`, supply a JSON string of transform objects as `steps`. Set `previewOnly` on the outer request to inspect the ordered operations. The phone requires approval for edits. Deploy the updated relay catalogue separately if using an older hosted relay.

**Device checklist**

- [ ] On the Tecno, save a textured mesh and material, restart, insert in another scene and reopen the saved project. Verify attribution, texture appearance and Undo.
- [ ] In Performance tap Sample device load before and after sustained navigation. Compare the last five readings. Mean frame interval is derived from viewport FPS. App process PSS excludes separate renderer processes. Android thermal status is a severity level available from Android 10.
- [ ] On the Tecno, import an image, edit the graph, save a preset, create a landscape and reopen the project offline. Repeat with TalkBack and the largest font setting.
- [ ] Compare 24 and 96 subdivisions with 500 trees. Record process memory, sustained frame times, heat and recovery after backgrounding. Test a sequence rejection and rollback on the paired phone.
- [ ] Export the R15 fixture and check Studio import, rig playback and accessory fit. Follow the release checklist before signing or distributing a build.

### Engineering and release checklist

Keep Android responsible for files, lifecycle, credentials and native integration. Use Rust/WASM for expensive geometry, cancellable workers for long tasks, and Three.js for interactive feedback. Reuse validated commands across the UI and MCP. Each command needs preview where relevant, commit, cancel and reversible edits. Version project changes and provide migration tests.

For each phase, reproduce defects first. Run JS/WASM, locked Rust, Android unit and mobile touch tests. Test invalid inputs, cancellation, undo/redo, save, recovery and legacy loading. Check independent consumers and the Tecno budgets below. Build locally, verify the APK signature and bundled assets, record commit and remaining risks, then strike out only completed deliverables. Apply the development skills in AGENTS.md and keep developer tooling out of the APK.

## 8. Original workflow and device checklists

#### Phase 20 workflow and acceptance

See the [compatibility matrix, automated fixtures and Studio checklist](EXPORT_AND_STUDIO.md). Static ASCII FBX, binary FBX and animated GLB have separate export paths. Roblox Studio import, actual character deformation and physical Android file saving remain open. Keep optional performance controls deferred until all acceptance checks pass.

#### Phase 19 workflow and device checklist

1. Save a copy before creating shapes. Finish topology, UV and sculpt work. Use a centered, Y-up, +Z-facing mesh. For a full character, adjust Center and Height to place the facial region over the head. Presets use proportional falloffs, so inspect the eyes, lips and jaw on the actual character. They do not detect landmarks. Custom offset moves the central region by XYZ percentages of face height.
2. Add a named shape, set its weight and use Replace shape to edit the selected target in place. The limit is 16 targets and one million total target vertices per mesh. Shape keys lock topology. Save the project before replacing a shape because these edits have no dedicated undo.
3. Key Neutral at zero, move the timeline, set slider values, and key the expression. Test scrubbing, Remove key, linear versus stepped interpolation, playback and looping. Key expressions stores all shape weights at the playhead. Loop is a playback preference.
4. Create named facial clips. Copy and paste under a new clip name on the same mesh or another mesh with matching target names. This transfers weights by exact shape name. It does not transfer skeletons. Object and bone tracks are shared across clips. GLB groups keyed expressions with the same clip name across meshes. Unkeyed shapes carry their current weights.
5. Use Sculta project files for editable round-trips. New facial data lives in the project GLB mesh node extras. Existing snapshots without it still open. Standard GLB carries relative position targets, names, weights and animation channels. Script asset import loads geometry. Animated FBX remains unsupported.
6. Run tests/morph-touch.py with Chromium and Playwright. Check exported GLBs with Khronos glTF Validator and Blender. The Cloud smoke test uses a synthetic rigged box. Verify actual facial motion, expression quality, memory and touch controls on the Tecno before sign-off.

#### Phase 18 workflow and device checklist

1. Save before binding. Apply modifiers, then select a single static mesh. Preserve the original Chain workflow or choose Humanoid (18 bones, Y up, T-pose) or Quadruped (20 bones, Y up, facing +Z). Templates use local bounds and inverse-distance weights from the four closest pivots. Thin or adjacent limbs may share unintended influences.
2. Select a bone, open Skeleton & weight painting and edit its name, parent, parent-relative pivot and symmetric XYZ rotation limit. Add child uses the selected bone as parent. Verify cycles are rejected. Editing resets the rest pose and keeps vertex indices linked to the original bones. A keyed bone must retain its pivot and parent.
3. Paint in rest pose. Blue indicates zero and red full influence. Test Add, Reduce, Smooth, radius, strength, max influences per touched vertex, cancellation and weight undo/redo. The spherical brush can reach through thin parts. Mirror copies local +X to −X, matches positions rounded to five decimals and swaps template .L/.R identifiers. Custom bone names do not create mirror pairs.
4. Finish painting, rotate joints, key poses and check playback. Check pose reports invalid weight totals, unused bones and edges outside 0.25–2 times their rest length. Inspect shoulders, elbows, hips, knees, jaw and tail on representative characters. These checks cannot certify anatomical quality.
5. Save and reopen a Sculta project. Verify GLB skin attributes, bind transforms, joint limits and animation links. Test the confirmation for unbinding on a copy. It removes the skeleton, weights and bone tracks. Weight undo is session-only. Verify dense painting, actual character motion, project recovery and performance on the Tecno before sign-off.

#### Phase 17 workflow and device checklist

1. Open Studio lighting & preview. Compare Material, Solid, Clay matcap and Rendered HDR. Switch Neutral, Warm and Cool presets. Adjust key, fill, rim, exposure, ground and shadows. Fit after moving the model to recenter lights and ground. Project snapshots now retain these settings. GLB exports use the underlying material.
2. Choose an unwrapped mesh. Test base color, normal, roughness (green), metalness (blue), emissive and ambient occlusion (red) image slots. The color and emissive maps use sRGB. Data maps use linear samples. Test scalar opacity. Verify slot removal, undo, project reload and GLB import in a second viewer. Paint editing remains base-color only.
3. Test shared materials, mirrored textures, component edits and undo. New extrusion and bevel vertices inherit source UVs. Newly created side faces can require unwrapping. Finish topology changes before painting. Auto-rig replaces the mesh and invalidates earlier topology and sculpt undo entries for it. Save before rigging.
4. Verify auto-rig, bone rotation, keyframes, playback, scene selection and project recovery on the phone. Repeat the red mask and protected geometry test. Verify Android file pickers and MCP on a paired device.

**Proposed device budgets, pending measurement.** On the Tecno Spark 10 Pro, measure 60 seconds of orbit and inspect WebView process memory after warm-up. For a 10k-triangle model with a 512 px color map, target median frame intervals under 33.4 ms and incremental memory below 64 MiB. For a 30k-triangle textured scene with six 1024 px maps and shadows, target median below 50 ms and incremental memory below 192 MiB. Six RGBA8 maps with mipmaps alone cost about 32 MiB on the GPU. Also check repeated preset switches for memory growth. Rendered mode uses a 256 × 128 half-float environment and falls back to direct lights without floating-point color buffers. Shadows use one 512 px map. The existing static preview remains available if WebGL initialization fails.

A short Chromium software-rendering sample of a 12-triangle box at 342 × 298 pixels recorded 16.7 ms median animation-frame intervals across all four modes. This measures browser frame scheduling only. Android GPU time and memory remain unmeasured.

#### Phase 16 workflow and device checklist

1. Save the project before editing. Choose a static, single-material mesh in Object mode with up to 30,000 triangles and no active masks, face sets, multiresolution levels, rigs or modifiers. Finish topology changes before painting.
2. Open **Edit texture** and choose 256, 512 or 1024 pixels. Use current UVs in the unit square or **Unwrap + pack**. The editor groups connected faces by signed dominant axis and packs planar islands into padded rows. This can overlap on complex folds. Inspect the 2D checker and island outlines.
3. Toggle seams along a complete cut, then unwrap again. Select islands to move, rotate or scale. Transforming UVs changes surface placement of existing pixels. Keep the original project to revert layout changes.
4. Add a layer. Paint on the mesh with Surface sphere or UV stamp, and directly on the map. Test mirrored strokes, picking, hardness, opacity, visibility, cancellation and paint history. The spherical brush can reach the opposite side of thin shells. Check seams and fast strokes on the Tecno.
5. Save PNG through the Android picker. Reopen the Sculta project and verify seams, UVs, layers and colors. GLB carries flattened PBR textures. Test in an independent viewer. The editor allows six layers at 256/512 and three at 1024. Canvas estimates exclude GPU allocations and compressed copies. The existing 12 MB embedded scene limit can still reject noisy textures.
6. Phase 28 adds normal, roughness, metalness, emission and AO painting. Verify projection quality on curved meshes and device memory before sign-off.

#### Phase 15 workflow and device checklist

1. Exit sculpting, select a static mesh in Object mode and tap **Build cage**. Tap four corners around a patch and choose **Make face**. **Auto quad** joins each four selected corners. Reuse existing points by tapping them. Drag to orbit.
2. Check **Move point**, **Undo cage** and **Redo cage**. Pick an edge for Loop or Ring, then relax the selection. To slide, pick two edge ends followed by a third corner of the target quad. Bridge takes two edges in perimeter order. Merge keeps the first point.
3. Build one side of a symmetric source, then use **Mirror X** once. This copies across local X and reverses face winding. It does not link later edits. Check unmatched points and use **Shrinkwrap** after changing the sculpt. Projection uses nearest triangles, so inspect thin surfaces. Work in smaller selections above five million point-triangle comparisons.
4. Toggle source, cage and X-ray. Check for stretched faces (longest edge over four times the shortest), interior poles, winding conflicts and unmatched X positions. A third face on an edge must be rejected. These checks cannot certify deformation quality or detect all intersections.
5. Save and reopen a Sculta project, reselect the mesh and verify the cage. Confirm **Save cage OBJ** preserves quads in local coordinates through the Android file picker. Standard model exports omit the cage. Cage history lasts for the editing session. Save before replacing the source mesh.
6. Verify on the Tecno with dense sculpts and monitor touch accuracy, responsiveness and memory. Automatic quad remeshing remains deferred pending separate quality and mobile resource benchmarks.

#### Phase 14 workflow and device checklist

1. Select an indexed mesh, enter Sculpt Mode and choose Mask Paint. Compare Brush with Box and Lasso. Shape tools paint or erase at full strength through both sides by projecting vertices onto the screen. A second finger cancels the outline. Test Mask Erase, Blur, Sharpen, Grow, Shrink, Invert, Clear and undo/redo.
2. Paint a limb and tap **Set from mask**. A triangle joins the new numbered set if its average vertex mask is at least 50%. Unassigned faces have ID zero. Up to 255 numbered sets can coexist. Teal highlights the selected set in Sculpt Mode. Red mask weights continue to protect geometry until cleared.
3. Clear the mask, choose **Isolate**, switch to Sculpt and draw across a boundary. Hidden faces and vertices they share with visible faces must stay fixed. **Restrict sculpt** limits edits to the selected set without hiding other sets. **Hide set** switches to a remaining visible set. **Reveal all** clears visibility and restriction filters. **Clear sets** removes the grouping, with undo available.
4. Move a set along a local axis in steps of up to 2% of the mesh bounding radius, reduced near thin triangles. Shared boundaries stay fixed, so very small sets can have no movable vertices. This is a translation tool, not skeletal posing. Verify undo/redo and touch performance on the Tecno Spark 10 Pro.
5. Save and reopen a Sculta project. Select the same mesh and re-enter Sculpt Mode. Check masks, face IDs, selected set, visibility, restrictions and levels. Standalone geometry exports include the entire active mesh without sculpt metadata or highlights.
6. Subdivision copies each face ID to its four children. Each level then keeps its own sets and masks. Component edits, new modifiers and rig creation require clearing sets first. Remesh a static single-level copy and check both sides of narrow surfaces where nearest-surface transfer can shift assignments.

#### Phase 13 workflow and device checklist

1. Select the default flange and enter Sculpt Mode. Under **Sculpt levels**, tap **Subdivide** twice. The base has 672 triangles, level 1 has 2,688 and level 2 has 10,752. A third split exceeds the per-mesh cap and should be disabled. Midpoint subdivision splits every triangle into four without smoothing the shape.
2. Draw fine detail at level 2. Switch to Base, make a broad edit, then return to level 2. Higher levels inherit the new positions plus their saved local displacement. Edits never propagate downward. Masks interpolate when a level is created and are independent afterward.
3. Undo and redo strokes across levels. Use **Undo stroke** to undo a subdivision when it is the latest sculpt edit. During two-finger navigation the selected mesh displays its base without its overlay. Releasing the gesture restores the active level.
4. Save a Sculta project with level 1 active. Reopen it, select the mesh and verify level 2 still contains the detail. Project snapshots use version 1 of the per-mesh `scultaLevels` data in GLB node extras. Older single-level projects remain supported. Standalone GLB exports contain only the active level.
5. Wait for **Saved locally**, restart the app and use **Recover**. After a pause in level changes or multiresolution strokes, autosave adds a checkpoint. **Save local** also works outside Sculpt mode. Choose among the latest three saves across projects on this installation. A damaged package requires confirming another entry. Run `python tests/checkpoints-touch.py` to check rotation, interrupted writes and upgrades. Undo history is session-local. Keep exported backups.
6. On the Tecno Spark 10 Pro, check touch response, peak memory, mask handling and recovery with low storage. Test the Phase 12 workflow on a separate static mesh.

Use an indexed, unrigged single-material mesh with no live modifiers or morph targets. Supported attributes are position, normal, primary UV and vertex color. Limits are five subdivisions, 40,000 triangles and 60,000 vertices per level, and 60,000 triangles summed across the highest levels of multiresolution meshes. The existing project snapshot size limit still applies. Export and reimport a standalone GLB copy before topology edits, modifiers, remeshing or rigging.

#### Phase 12 device checklist

1. Build a closed solid and select its mesh in Object mode. Open **Voxel remesh**. Compare Coarse, Medium and Fine at 16, 24 and 40 cells along the longest local axis. The box estimate is approximate. **Preview count** computes the actual mesh in a disposable worker.
2. Reset and build two overlapping parts with the script below. Select a part and choose **Fuse all visible meshes**. Cancel a preview and confirm both originals remain. At Medium, a budget of 1,000 should reject the 4,096-triangle result. Set 20,000, preview and apply. Verify one editable surface, then save and reopen a project copy.

```
left = box(2,2,2)
right = box(2,2,2) | move(1,0,0)
```

3. In the original session, verify **Undo remesh** restores part order, transforms, geometry, materials, selection and masks. Undo history is session-local. Test a disconnected pair and confirm rejection leaves the scene intact.
4. On the Tecno Spark 10 Pro check worker loading in Android WebView, cancellation, repeated use and peak memory. Dynamic topology remains deferred until profiling.

The app runs strict WASM union followed by `remesh(voxel_size=...)`. Volume compensation uniformly scales the result about the bounds center. Thin details can vanish. The selected base color transfers. From Phase 14, new vertices interpolate mask weights on the nearest source triangle. New face centers take the closest source triangle’s set ID. A single part retains isolation when the selected label survives. Fusion renumbers sets across inputs and reveals all. Thin details and small sets can vanish. UVs, textures, weights and material assignments do not transfer. Apply modifiers first. Use static, indexed, closed leaf meshes without rigs, animation or morph targets. Limits are eight parts, 40,000 input triangles, 120,000 input vertices, three million estimated scanline visits, 40,000 output triangles and a 30-second preview timeout. These limits do not guarantee a fixed peak process size.

**Deferred after Phase 20:** Add user-facing, toggleable Mobile Performance controls under Settings. Do not make this a deliverable of Phases 10–20.

## 3D modeling follow-up · gap1

- [x] ~~Size a static mesh on a local axis, optionally keeping proportions or volume. Rotate about a local center or face center. Align or snap the pivot along a parent axis.~~
- [x] ~~Create and reopen cubic Bézier and weighted NURBS surface recipes. Insert a revised copy while retaining the original.~~
- [x] ~~Preview and apply topology cleanup with undo. Recapture a Boolean or Shrinkwrap target without rebuilding the full stack manually.~~
- [x] ~~Solve and extrude closed XY sketches with saved dimension rules. Add rectangular UV trimming, custom clamped knots and a tangent extension.~~
- [ ] Arbitrary trim loops, joining independently authored surfaces and persistent multi-object CAD constraints.
- [x] ~~Follow direct target transforms for Boolean and Shrinkwrap. Split branching edges and disconnected vertex fans.~~
- [ ] Multi-level dependencies, updates after target geometry edits, general self-intersection repair and watertight reconstruction.
- [ ] Physical Android verification. Check numeric entry, project reload, undo and redo, large patches and repeated Boolean target edits on the Tecno.

Open **Model → Precision & curved surfaces**. Dimensions are measured in local geometry coordinates including object scale, excluding parent transforms. Locks apply to the current operation. For rotation around an edge-facing side, choose a pivot face axis perpendicular to the rotation axis.

Control points are rows of [x, y, z, weight]. A Bézier patch has 16 unit-weight points. Cubic NURBS accepts square grids from 4 × 4 to 10 × 10 with clamped uniform knots. Choose 2–128 segments per axis. The result is an open triangle mesh. Use Read selected recipe to retrieve the original parameters, then insert a new copy. Later vertex edits do not modify the recipe.

**Clean topology** merges identical positions with matching UVs, drops duplicate and zero-area triangles and removes unused vertices. It can smooth hard edges where duplicate positions share UVs. Use Preview counts only first. For Boolean or Shrinkwrap, choose the desired Target mesh and use Recapture on the modifier card. Enable Follow target transforms for one level of object or precision transforms. Freeze target stops updates. Re-capture after mesh edits. Animation playback does not evaluate live dependencies.

**Sketch workflow.** In Precision & curved surfaces, edit the XY polygon and depth. Points are numbered from zero. Use ["x",0,0] to pin the first X coordinate, ["horizontal",0,1] to match Y coordinates, or ["distance",0,1,3] for a three-unit segment. Solve dimensions updates the draft. Extrude inserts a copy with the solved points and rules. Read selected sketch retrieves them. The solver rejects conflicting or nonconverging input.

**Patch bounds.** Trim values are [U start, U end, V start, V end] in the unit domain. Leave knots null for uniform spacing. For five points along an axis, a custom vector can be [0,0,0,0,0.3,1,1,1,1]. The extension shares the final U column and follows the estimated end tangent.

**Topology.** Split non-manifold junctions separates excess sheets and disconnected fans without deleting faces. It can create open boundaries. Inspect the preview and use Undo if the separation is unwanted. Test on the Tecno with saved projects and recheck exports externally.
