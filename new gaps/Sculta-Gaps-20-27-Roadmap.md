# Sculta Android | Master roadmap for Gaps 20–27

**Status — Gap 20 in progress.** See [diagnostics, acceptance gaps and device checklist](Gap20-verification.md). The reference snapshot is [gap14 at a6c3d425](https://github.com/yushbush343-create/sculta-android/tree/a6c3d4254862342104929e95f5a2720231121662). Recheck current limits on the chosen development head before changing code.

**First production milestone.** Fit a shirt and jacket to three body shapes. Animate each through six poses. Locate a bad sleeve binding, repair only that region, undo and redo, reopen offline, then compare the exported character in Blender and Roblox Studio. Keep a report of any data lost or baked.

| Gap | Deliverable | Depends on |
|---|---|---|
| 20 | Audit, repair tools, hard-limit upgrades and independent verification | Integrated baseline |
| 21 | Advanced modeling, topology and anatomy | Geometry and pose diagnostics |
| 22 | Clothing, hair and deformation | Stable body landmarks and rig |
| 23 | Animation, capture and speech | Rig, pose and timing checks |
| 24 | Rendering, materials and cinematics | Color, cache and timeline checks |
| 25 | Environments, procedural tools and physics | Chunk storage and simulation tests |
| 26 | Roblox and game delivery | Export comparisons and test characters |
| 27 | AI, collaboration and AR | Reversible operations, permissions and version history |

## How to use this checklist

- Audit each existing feature as **verified**, **partial**, **limited**, **broken**, **missing** or **externally blocked**. Record the supported scope. Preserve earlier owner acceptance separately from independent verification.
- Start with a reproducible failure or acceptance fixture. Set tolerances before implementation. Extend the existing editor, preserve old projects and measure changes against the same input.
- Every repair needs a before/after preview, protected-region checks, cancel, one undoable transaction, redo and save/reopen. Expose applicable operations through validated MCP tools with the same approval rules.
- For each completed item record commit, fixture, commands, expected and actual values, visual evidence, timing, memory, known exclusions and reviewer. Only then change the checkbox to checked and strike through the text.
- Use separate evidence for Node, Rust/WASM, mobile Chromium, Blender, APK, emulator, physical Android and Studio. Keep unavailable checks open. Never infer real-device performance from desktop tests.
- All numerical upgrades below are proposed benchmark targets. Preserve safe defaults, cancellation, graceful fallback and full-quality export. Do not raise a limit without testing memory pressure and recovery.

## Gap 20 — Consolidation and automatic repair

### 01–16 | Diagnostic systems

Item 01 remains open. Checked items have fixture-specific limits. Item 15 compares live scene revisions. Item 16 has a reproducible static visual benchmark. See [evidence and exclusions](Gap20-verification.md#follow-up-to-1bf2460).

- [x] **G20.01 Comprehensive tool audit.** Map every editor command and MCP operation to its implementation, supported inputs, failure modes, owner and test. Flag actions that appear to succeed without changing the intended output.
- [x] ~~**G20.02 Mesh diagnostics and automatic repair.** Locate duplicate vertices, degenerate faces, nonmanifold edges, inverted normals and self-intersections. Preserve intentional openings, separate shells and UV seams.~~ Refuse duplicate removal when stored vertex data differs. [Verified scope and limits](Gap20-verification.md)
- [x] ~~**G20.03 Topology and edge-flow analysis.** Overlay poles, collapsed loops, stretched triangles and joint flow. Compare neutral and bent meshes.~~ Show joint influence transitions separately on posed triangle meshes. [Verified scope and limits](Gap20-verification.md)
- [x] ~~**G20.04 Pose Stress Tester.** Sample squat, shoulder lift, elbow bend, wrist twist, neck turn and walking. Report offending vertex IDs, frame, penetration depth and stretch.~~ [Verified scope](Gap20-verification.md#live-validation-of-pose-animation-and-review)
- [x] ~~**G20.05 Smart Weight Repair.** Detect missing, unnormalized and wrong-limb influences. Compare region-restricted transfer with nearest-skin transfer on crossed arms. Keep locked weights exact.~~ [Verified scope](Gap20-verification.md#weights-and-static-layer-fitting)
- [x] ~~**G20.06 Clothing intersection repair.** Separate skin, inner and outer garments. Correct only selected penetrations. Measure remaining depth and seam movement.~~ [Verified scope](Gap20-verification.md#weights-and-static-layer-fitting)
- [x] ~~**G20.07 UV and texture diagnostics.** Visualize orientation, overlaps, stretch, density, missing maps, mip bleed and tangent errors. Preserve intentional mirrors.~~ [Verified scope](Gap20-verification.md#uv-inspection-and-physics-guards)
- [x] ~~**G20.08 Animation quality inspector.** Locate foot slide, root duplication, quaternion flips, invalid targets, unintended holds and loop discontinuities.~~ [Verified scope](Gap20-verification.md#live-validation-of-pose-animation-and-review)
- [x] ~~**G20.09 Physics stability diagnostics.** Catch exploding constraints, tunneling, invalid numbers and runaway cache growth. Restore the last valid state.~~ [Verified scope](Gap20-verification.md#rigid-world-rollback)
- [x] ~~**G20.10 Export Fidelity Inspector.** Compare GLB and FBX reimports against source transforms, joints, morphs, UVs, maps and sampled motion. Label each field preserved, baked, omitted or unverified.~~ [Verified scope](Gap20-verification.md#delivery-checks)
- [x] ~~**G20.11 Roblox compatibility validator.** Apply category-specific limits, check attachments, scale, root weights, naming and cages. Link failures to affected objects.~~ [Verified scope](Gap20-verification.md#delivery-checks)
- [x] ~~**G20.12 Scene Performance Analyzer.** Attribute frame time and resident bytes to geometry, maps, effects, rigs and history. Separate measured costs from estimates.~~ [Verified scope](Gap20-verification.md#items-01-12-13-14-and-17)
- [x] ~~**G20.13 Project Dependency Manager, integrity and recovery.** Collect textures, audio, caches and linked assets into a portable package. Reopen on a clean offline installation. Detect corrupt chunks, missing dependencies, stale links and failed migrations. Recover a prior intact revision after an interrupted write.~~ [Verified scope](Gap20-verification.md#items-01-12-13-14-and-17)
- [x] ~~**G20.14 AI Change Preview.** Show changed objects, fields, geometry, costs and affected frames. Reject stale previews and prove denied edits have no side effects.~~ [Verified scope](Gap20-verification.md#items-01-12-13-14-and-17)
- [x] ~~**G20.15 Unified quality dashboard.** Combine diagnostics with automatic 3D model quality scoring and built-in asset version comparison. Show raw measurements, confidence and untested categories. Never hide a blocking failure behind an average.~~
- [x] ~~**G20.16 Automated regression and visual benchmarks.** Pin fixture hashes, lighting, camera, output settings and software versions. Compare before/after stills and normal-speed and slow-motion playback.~~ [Fixture and results](Gap20-verification.md#reproduction)

### 17–31 | Expand existing limits safely

- [x] ~~**G20.17 Simulation recording duration.** Replace the model recorder’s eight-second window with disk-backed chunks. Scrub and recover a 60-second take.~~ [Verified scope](Gap20-verification.md#items-01-12-13-14-and-17)
- [x] ~~**G20.18 Capture rate.** Evaluate 24, 30 and 60 fps output against 12 fps. Separate simulation steps, preview rate and recorded rate. Check timestamps and drift.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.19 Simulation geometry.** Profile below and above 300,000 triangles. Use proxies, local updates and measured allocation budgets. Compare final shape error.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.20 Flipbook duration.** Test 3,000 or more frames against the 300-frame baseline using reusable drawings and lazy loading. Measure seek latency.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.21 Flipbook layers.** Migrate the three fixed layers to named, reorderable groups. Verify legacy drawing order and masking.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.22 Flipbook audio tracks.** Mix dialogue, effects and ambience with independent trims, levels, mute and waveform alignment.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.23 Flipbook audio duration.** Stream past the 60-second, 16 kHz baseline. Preserve source quality and measure drift after seeking and export.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.24 Quick Motion library.** Preserve the six original loops. Add reusable parameterized motion presets with previews and migration.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.25 Rigged motion.** Replace rejection with an explicit bone or controller workflow. Preserve the bind pose and avoid double root motion.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.26 Ragdoll scale.** Stress beyond 40 limbs using adaptive solving and explicit joint budgets. Check limits, contacts and pose continuity.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.27 Ragdoll duration.** Record past ten seconds, including animation-to-physics transitions and restart recovery.~~ [Verified scope](Gap20-verification.md#items-18-to-27)
- [x] ~~**G20.28 Procedural node capacity.** Benchmark graphs above 256 nodes. Re-evaluate only invalidated dependencies.~~ [Verified scope](Gap20-verification.md#large-geometry-graphs)
- [x] ~~**G20.29 Graph connectivity.** Test beyond 1,024 links. Reject cycles, excessive fan-out and invalid sockets without losing the graph.~~ [Verified scope](Gap20-verification.md#large-geometry-graphs)
- [x] ~~**G20.30 Terrain resolution.** Move beyond the documented 257×257 grid with tiled refinement. Check borders, erosion continuity and camera movement.~~ [Evidence](Gap20-verification-codex.md)
- [ ] **G20.31 Project size.** Measure current limits by import, save and export path. Add chunked storage with hashes, resumable transfers and storage-full rollback.

### 32–49 | Resolve earlier partial implementations

Gap 20 owns existing workflow defects. Gaps 21–27 own advanced additions. Each item needs an audit result, a verified repair or evidence that the current implementation already passes, and explicit remaining limitations.

- [x] ~~**G20.32 Sculpting.** Exercise dense strokes, adaptive topology, masks and multiresolution. Compare UVs, color, face sets and history after a topology change.~~ [Evidence](Gap20-verification-codex.md)
- [x] ~~**G20.33 Retopology.** Check silhouette, landmarks, joint loops and deformation after transfer.~~ [Evidence](Gap20-verification-codex.md)
- [x] **G20.34 Character generation.** Review multiple identities, varied builds, hands, feet and facial close-ups under matched lighting. [Measured scope](Gap20-verification.md#g2034-to-g2038-people)
- [x] **G20.35 Muscles.** Measure volume loss, attachment drift and skin sliding in representative poses. [Measured scope](Gap20-verification.md#g2034-to-g2038-people)
- [x] **G20.36 Hair.** Test guide editing, hairline gaps, scalp penetration, collision and motion under head rotation. [Measured scope](Gap20-verification.md#g2034-to-g2038-people)
- [x] **G20.37 Clothing.** Check layered garments, fast motion, body morph changes and seam integrity. [Measured scope](Gap20-verification.md#g2034-to-g2038-people)
- [x] **G20.38 Rigging.** Verify bind/rest alignment, inverse binds, IK/FK transitions and corrective order after reopen. [Measured scope](Gap20-verification.md#g2034-to-g2038-people)
- [x] **G20.39 Animation.** Check interrupted blends, NLA strips, time curves, events, scrub direction and audio timing. [Measured scope](Gap20-verification.md#g2039-to-g2042-and-g2045-motion-and-physics)
- [x] **G20.40 Lip synchronization.** Separate amplitude guides, imported mouth cues and actual phoneme recognition. Compare closures and vowel timing with labeled speech. [Measured scope](Gap20-verification.md#g2039-to-g2042-and-g2045-motion-and-physics)
- [x] **G20.41 Motion capture.** Test axes, units, missing joints, spikes, gaps, mapping overrides and foot contacts across proportions. [Measured scope](Gap20-verification.md#g2039-to-g2042-and-g2045-motion-and-physics)
- [x] **G20.42 Procedural animation.** Measure stride, balance, foot locking and ground contact on slopes and stairs. [Measured scope](Gap20-verification.md#g2039-to-g2042-and-g2045-motion-and-physics)
- [x] ~~**G20.43 Rendering.** Compare lighting, noise, denoising, shadows, skin scattering and transparent materials with matched references.~~ [Evidence](Gap20-verification-codex.md)
- [x] ~~**G20.44 Geometry nodes.** Verify nested modules, saved inputs, instance realization, simulation state and bake consistency.~~ [Evidence](Gap20-verification-codex.md)
- [x] **G20.45 Physics.** Check collision accuracy, solver convergence, torn topology, deterministic replay and cache invalidation. [Measured scope](Gap20-verification.md#g2039-to-g2042-and-g2045-motion-and-physics)
- [x] ~~**G20.46 Compositing.** Validate depth, alpha edges, color transforms, render passes and tracked masks.~~ [Evidence](Gap20-verification-codex.md)
- [ ] **G20.47 AI generation.** Repeat seeded requests and inspect geometry, texture seams, editability and reproducibility. Record model and dataset permissions.
- [x] ~~**G20.48 Import/export.** Exercise supported native and desktop bridge paths. Report conversions and unsupported content before writing a file.~~ [Evidence](Gap20-verification-codex.md)
- [x] ~~**G20.49 Collaboration.** Simulate disconnect, independent edits, same-field conflict and reconnect. Keep both revisions recoverable.~~ [Evidence](Gap20-verification-codex.md)

### 50–60 | Independent verification and release

- [ ] **G20.50 Physical performance.** On the Tecno Spark 10 Pro, record 20-minute sessions with frame-time percentiles, peak memory, battery, thermal behavior and interruptions. Physical testing remains deferred until authorized.
- [ ] **G20.51 Input.** [Partial evidence] Verify pressure, hover, cancellation, palm rejection and mouse controls on compatible hardware. Include finger-only alternatives.
- [ ] **G20.52 Accessibility.** [Partial evidence] Test TalkBack, focus order, scaled text, contrast and alternatives to drag-only gestures.
- [ ] **G20.53 Studio.** Import actual rigid props, animated rigs, layered wearables and facial assets. Record Studio warnings, playback and screenshots.
- [ ] **G20.54 Learned 3D.** Reproduce two runs with a pinned model, seed and prompt. Inspect resulting topology and local editing.
- [ ] **G20.55 Learned texture.** Verify model terms and generated output rights. Apply results to a seam-heavy UV fixture and inspect each map.
- [ ] **G20.56 Worker deployment.** [Partial evidence] Verify non-root isolation, denied access, quotas, cancellation and cleanup on an authorized deployment.
- [ ] **G20.57 Cloud synchronization.** [Partial evidence] Test production authentication, permissions, revision conflicts, backup restoration and offline recovery.
- [ ] **G20.58 Video encoding.** Verify physical Android AVC/AAC encoding, long HD disk streaming, sync and interrupted export recovery.
- [ ] **G20.59 Independent visual review.** [Partial evidence] Compare matched Blender and specialist-tool references. Publish failures, measurements and unresolved cases alongside successful examples.
- [ ] **G20.60 Release gate.** [Partial evidence] Run all applicable suites and editor workflows. Build debug and release. Check signing status, alignment, launcher, packaged assets, SHA-256 and upgrade compatibility. Keep blocked gates visible.

## Gaps 21–27 | Specialized delivery plans

### Gap 21 — Advanced modeling and anatomy

- [ ] **21.01 Anatomical Retopology.** Draw protected loops and landmarks around eyes, mouth, shoulders, elbows, hips and joints. Compare animated deformation against the source.
- [ ] **21.02 Character anatomy.** Coordinate skeletal dimensions, soft tissue, face identity and extremities. Validate realistic and stylized ranges without breaking UVs or rigs.
- [ ] **21.03 Muscle and Fascia System.** Couple attachment points, contraction, bulging and skin sliding. Compare posed volume and visible artifacts.
- [ ] **21.04 Precision CAD.** Prototype constrained sketches, editable solids and STEP interchange. Demonstrate a parameterized hole pattern, conflict reporting and dimensional round trip.

### Gap 22 — Clothing and hair

- [ ] **22.01 Garment Pattern Studio.** Draft panels, seam pairs, darts and allowances. Sew and fit a shirt, trousers and jacket on three builds.
- [ ] **22.02 Layered clothing.** Preserve seams, clearance and order during body changes and cloth simulation. Supply cage inputs to Gap 26.
- [ ] **22.03 Advanced Hair Studio.** Add editable guides, parting, clumps, braids, regional growth, collisions and scalable strand rendering. Inspect close-ups and fast movement.

### Gap 23 — Animation and motion capture

- [ ] **23.01 Video Motion Capture.** Calibrate camera, estimate poses, handle occlusion, filter confidence and retarget to different skeletons. Measure landmark error and planted-foot drift.
- [ ] **23.02 Facial Performance Capture.** Map camera observations to gaze, asymmetric expressions, jaw and lips. Compare held-out expressions and preserve manual correction.
- [ ] **23.03 Rig-Safe Quick Motion.** Extend Gap 20 with layered controller presets, editable pivots, phase offsets, falloff and synchronized chains.
- [ ] **23.04 Automatic character animation from written instructions.** Preview an editable sequence of actions, resolve ambiguity and support partial regeneration.
- [ ] **23.05 Speech and motion.** Align phonemes offline, blend speech with emotion and expose timing corrections. Test silence, noise, rapid speech and multiple speakers.
- [ ] **23.06 Locomotion.** Add contact-aware transitions and terrain adaptation for humans, quadrupeds and creatures. Compare across speeds and turns.

### Gap 24 — Rendering and cinematic production

- [ ] **24.01 Camera Matchmove.** Track features, solve lens and camera motion, show reprojection error and reject insufficient parallax.
- [ ] **24.02 Advanced Compositor.** Add object and material mattes, depth, tracked masks, color-managed passes and nondestructive grading.
- [ ] **24.03 Smart Material Generator.** Combine curvature, orientation, cavity and weathering across linked PBR channels. Inspect seams and mip levels.
- [ ] **24.04 Advanced Flipbook.** Build an exposure sheet with shared cels, masks, group animation, onion skinning and audio snapping on the Gap 20 storage model.
- [ ] **24.05 Automatic scene lighting recommendations.** Preview and edit suggested lights. Compare clipping, subject separation and cost before applying.
- [ ] **24.06 Rendering quality.** Evaluate denoising, indirect light, skin and hair shading against matched references. Keep full-quality output independent of preview settings.

### Gap 25 — Procedural environments and physics

- [ ] **25.01 Procedural Environment Studio.** Connect roads, rivers, vegetation, erosion and terrain with seeded edits. Verify tile borders and repeatability.
- [ ] **25.02 Simulation Cache Manager.** Browse takes, dependencies, invalidation, disk quotas and selective rebaking. Recover interrupted recordings.
- [ ] **25.03 Procedural building interiors.** Generate rooms, stairs, openings and courtyards. Verify connectivity and collision clearance.
- [ ] **25.04 Interactive destruction and breakable environments.** Combine fracture, constraints, debris, damage events and replayable caches. Compare live and baked motion.

### Gap 26 — Roblox and game development

- [ ] **26.01 Roblox Cage Studio.** Author paired inner and outer cages with correspondence, inversion, attachment and clearance checks. Test two layers on three bodies in Studio.
- [ ] **26.02 Automatic asset optimization for different devices.** Generate LODs, texture variants and collision proxies while preserving seams and deformation. Measure quality against original assets.
- [ ] **26.03 Integrated game-ready asset testing.** Validate scale, naming, influences, draw calls, texture budgets, clips and target-specific restrictions. Separate local prediction from actual engine evidence.
- [ ] **26.04 Delivery packages.** Bundle source, baked clips, maps, conversion report and target instructions. Verify delivery on a second installation.

### Gap 27 — AI and collaboration

- [ ] **27.01 Live collaborative modeling.** Provide presence, permissions, object ownership, review notes and three-way conflict resolution. Test simultaneous edits and offline reconnect.
- [ ] **27.02 AI-generated geometry node graphs.** Generate typed editable graphs with deterministic seeds, parameter controls and resource bounds.
- [ ] **27.03 Voice-controlled modeling.** Distinguish commands from dictation. Preview destructive requests, reject ambiguity and provide accessible alternatives.
- [ ] **27.04 AR-based object placement and measurement.** Track scale and anchors, expose uncertainty, measure against known objects and provide a non-AR fallback.
- [ ] **27.05 Production AI operations.** Combine visual change review, project permissions, local fallback, cancellation and audit history across collaboration sessions.

## Research register

Evaluate candidates on identical scenes. Record pinned revision, code license, separate model and asset rights, redistribution conditions, maintenance, binary size, memory, speed and offline behavior. No dependency is preapproved.

| Candidate | Gaps | Decision experiment |
|---|---|---|
| [Open CASCADE](https://dev.opencascade.org/) | 21 | Solid modeling, STEP precision and mobile versus worker cost |
| [OpenCV](https://docs.opencv.org/4.x/d9/d0c/group__calib3d.html) | 23, 24, 27 | Camera calibration, tracking error and live latency |
| [OpenColorIO](https://opencolorio.org/) | 24 | Match a color chart and highlights against a desktop reference |
| [OpenUSD](https://openusd.org/release/intro.html) | 20, 26, 27 | Assembly layers, variants, dependency reporting and baked fallback |
| [KTX2 / Basis Universal](https://www.khronos.org/ktx/) | 20, 24, 26 | Compare ETC1S, UASTC and PNG quality, decode time and GPU memory |
| [Meshoptimizer](https://meshoptimizer.org/) | 20, 21, 26 | Reuse existing integration and compare silhouette, skinning and UV damage by LOD |
| [Blender Geometry Nodes](https://github.com/blender/blender/tree/main/source/blender/nodes/geometry) | 21, 25, 27 | Compare repeat, simulation and bake behavior on matched graphs |
| [Blender Grease Pencil](https://github.com/blender/blender/tree/main/source/blender/editors/grease_pencil) | 24 | Compare editable strokes, layer groups, timing and output |
| [Android stylus APIs](https://developer.android.com/develop/ui/views/touch-and-input/stylus-input/advanced-stylus-features) | 20, 22, 24 | Measure cancellation, pressure accuracy, latency and palm rejection |
| [Roblox layered accessories](https://create.roblox.com/docs/art/accessories/layered-clothing) | 20, 22, 26 | Verify cage order and clothing fit inside Studio |

## Verification record template

| Item | Status and supported scope | SHA and test command | Fixture and baseline | Observed result | Evidence link | Remaining issue and next action |
|---|---|---|---|---|---|---|
| G20.01 | Done | See the pull request | 1,855 controls and 262 MCP operations | [Control sweep](Gap20-verification.md#g2001-control-sweep), [40 readbacks](Gap20-verification.md#editor-control-readback) | [17 targeted checks passed](Gap20-verification.md#targeted-checks-for-the-17-unchanged-replies) | 72 controls have no test, grouped in the sweep notes |
| G20.34 to 38 | Done | See the pull request | People, muscles, hair, clothing, rigs | [Measured scope](Gap20-verification.md#g2034-to-g2038-people) | `tests/gap20-people.test.mjs` | Jacket sleeves fold roughly with arms straight up; skirts and long jackets stay stiff in a deep squat |
| G20.39 to 42, 45 | Done | See the pull request | Animation, lip sync, motion capture, walking, physics | [Measured scope](Gap20-verification.md#g2039-to-g2042-and-g2045-motion-and-physics) | `tests/gap20-motion.test.mjs`, `tests/gap6-nla-graph-touch.py` | On 30 by 30 cm stairs at 1.4 m/s or faster the shins still cut a step. No phone or Studio check. |
